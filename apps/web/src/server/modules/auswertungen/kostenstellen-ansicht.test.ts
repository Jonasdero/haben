import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Kostenstellenauswertung über mehrere Jahre (Postgres, #3669)", () => {
  let sql: postgres.Sql;
  let ansicht: typeof import("./kostenstellen-ansicht.ts");
  let euerJahre: typeof import("./kostenstellen-bericht.ts").euerJahre;

  beforeAll(async () => {
    sql = await setupTestDb();
    ansicht = await import("./kostenstellen-ansicht.ts");
    euerJahre = (await import("./kostenstellen-bericht.ts")).euerJahre;
    await leeren(sql)`truncate journal_lines, journal_entries, cost_centers, assets, company cascade`;
    await sql`insert into company (id, name, kontenrahmen) values (1, 'Musterwerkstatt', 'SKR04')`;
    await sql.begin(async (tx) => {
      const [e] = await tx<{ id: string }[]>`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2026-02-02', 'Bürobedarf', 'manuell', gen_random_uuid(), 'SKR04') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '6815', 500, 0), (${e!.id}, '1800', 0, 500)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  const euerAusgaben = async (jahre: number[]) => {
    const { euerAusDemJournal } = await import("./euer-quelle.ts");
    const { db } = await import("../../db/index.ts");
    const je = await Promise.all(jahre.map((jahr) => euerAusDemJournal(jahr, db)));
    return je.flatMap((e) => e.ausgaben).reduce((s, z) => s + z.amount, 0);
  };
  const ausgaben = async (suche: Parameters<typeof ansicht.kostenstellenAnsicht>[0]) =>
    (await ansicht.kostenstellenAnsicht(suche, 1)).gruppen.reduce((s, g) => s + g.betrag, 0);
  const frei = (von: string, bis: string) => ({ jahr: 2026, zeitraum: "frei" as const, von, bis, modus: "euer" as const });

  it("rechnet „Alle“ ab dem Jahr vor den ersten Daten: Zahlungen bis 10. Januar zählen dort (§ 11 Abs. 2 Satz 2 EStG)", async () => {
    expect((await euerJahre())[0]).toBe(2025);
    expect(await euerJahre("2025-01-01", "2026-12-31")).toEqual([2025, 2026]);
  });

  it("lässt keine AfA aus Jahren vor der ersten Buchung weg", async () => {
    const { createAsset } = await import("../buchhaltung/assets.ts");
    await createAsset("test", {
      name: "Kamera",
      kind: "sonstiges",
      method: "linear",
      acquisitionDate: "2024-01-10",
      cost: 240_000,
      usefulLifeMonths: 48,
      disposalDate: null,
      note: "",
    } as Parameters<typeof createAsset>[1]);
    expect(await ausgaben(frei("2024-01-01", "2026-12-31"))).toBe(await euerAusgaben([2024, 2025, 2026]));
    expect(await ausgaben({ jahr: 2026, zeitraum: "alle", modus: "euer" })).toBe(await euerAusgaben(await euerJahre()));
    expect((await euerJahre())[0]).toBe(2024);
  });

  it("nennt eine gewählte archivierte Kostenstelle mit Namen, auch ohne Beträge, und zählt alle Kombinationen", async () => {
    await sql`insert into cost_centers (dimension, code, name, created_by, archived_at) values ('kost1', 'ALT', 'Alte Werkstatt', 'test', now())`;
    const daten = await ansicht.kostenstellenAnsicht({ jahr: 2026, kost1: "ALT" }, 1);
    expect(daten.auswahl.kost1).toEqual([{ code: "ALT", name: "Alte Werkstatt", archiviert: true }]);
    expect([daten.gruppen.length, daten.kombinationen]).toEqual([0, 1]);
    const datei = await ansicht.kostenstellenDatei({ jahr: 2026, kost1: "ALT" }, "csv", "2026-12-26");
    if (datei.format !== "csv") throw new Error("CSV erwartet");
    expect(datei.csv).toContain("KOST1;ALT · Alte Werkstatt");
    expect(datei.filename).toBe("Kostenstellen-2026-01-01-bis-2026-12-31-Musterwerkstatt.csv");
  });

  it("bietet das EÜR-Datum über mehrere Jahre nicht an, wenn die Firma bilanziert", async () => {
    await leeren(sql)`truncate company cascade`;
    await sql`insert into company (id, name, kontenrahmen, rechtsform) values (1, 'Muster GmbH', 'SKR04', 'gmbh')`;
    for (const suche of [frei("2025-01-01", "2026-12-31"), { jahr: 2026, zeitraum: "alle" as const, modus: "euer" as const }]) {
      const daten = await ansicht.kostenstellenAnsicht(suche, 1);
      expect([daten.euerMoeglich, daten.modus]).toEqual([false, "buchung"]);
    }
  });

  describe("Randfälle", () => {
    let kostenstellenBericht: typeof import("./kostenstellen-bericht.ts").kostenstellenBericht;
    beforeAll(async () => {
      ({ kostenstellenBericht } = await import("./kostenstellen-bericht.ts"));
    });
    beforeEach(async () => {
      await leeren(sql)`truncate journal_lines, journal_entries, cost_centers, assets, leased_vehicle_years, leased_vehicles, company cascade`;
      await sql`insert into company (id, name, kontenrahmen) values (1, 'Musterwerkstatt', 'SKR04')`;
    });

    const buche = (datum: string, text: string, konto: string, saldo: number, rahmen = "SKR04", kost1: string | null = null) =>
      sql.begin(async (tx) => {
        const bank = rahmen === "SKR04" ? "1800" : "1200";
        const [e] = await tx<{ id: string }[]>`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
          values (${datum}, ${text}, 'manuell', gen_random_uuid(), ${rahmen}) returning id`;
        await tx`insert into journal_lines (entry_id, account, debit, credit, kost1) values
          (${e!.id}, ${konto}, ${Math.max(saldo, 0)}, ${Math.max(-saldo, 0)}, ${kost1}), (${e!.id}, ${bank}, ${Math.max(-saldo, 0)}, ${Math.max(saldo, 0)}, null)`;
        await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
      });

    it("rechnet „Alle“ ab dem Leasingbeginn: die Privatnutzung zählt wie bei Von–bis", async () => {
      await buche("2026-02-02", "Bürobedarf", "6815", 500);
      const { createLeasedVehicle } = await import("../buchhaltung/leased-vehicles.ts");
      await createLeasedVehicle("test", {
        name: "Leasingwagen",
        listPrice: 8_000_000,
        drive: "elektro",
        rate: 25,
        vat: true,
        leaseStart: "2023-07-15",
        openingDate: null,
        leaseEnd: null,
        note: "",
      });
      const ertrag = async (suche: Parameters<typeof ansicht.kostenstellenAnsicht>[0]) =>
        (await ansicht.kostenstellenAnsicht(suche, 1)).gruppen.reduce((s, g) => s + g.ertrag, 0);
      const frei = await ertrag({ jahr: 2026, zeitraum: "frei", von: "2023-01-01", bis: "2026-12-31", modus: "euer" });
      expect(frei).toBeGreaterThan(0);
      expect(await ertrag({ jahr: 2026, zeitraum: "alle", modus: "euer" })).toBe(frei);
    });

    it("bietet das EÜR-Datum nicht an, wenn die Firma mitten im Zeitraum zur Bilanz wechselt", async () => {
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update company set bilanz_ab_jahr = 2026, bilanz_einstieg = 'wechsel' where id = 1`;
      });
      const frei = async (von: string, bis: string) => (await ansicht.kostenstellenAnsicht({ jahr: 2025, zeitraum: "frei", von, bis, modus: "euer" }, 1)).modus;
      expect(await frei("2024-01-01", "2025-12-31")).toBe("euer");
      expect(await frei("2025-07-01", "2026-06-30")).toBe("buchung");
    });

    it("rechnet Von–bis über alle erlaubten Jahre", async () => {
      await buche("2026-02-02", "Bürobedarf", "6815", 500);
      const d = await ansicht.kostenstellenAnsicht({ jahr: 2026, zeitraum: "frei", von: "2000-01-01", bis: "2100-12-31", modus: "euer" }, 1);
      expect(d.gruppen).toEqual([{ kost1: null, kost2: null, betrag: 500, ertrag: 0 }]);
    }, 120_000);

    it("zählt bei Teiljahren über den Jahreswechsel die Grenztage mit", async () => {
      for (const [d, v] of [
        ["2025-06-30", 1],
        ["2025-07-01", 10],
        ["2025-12-31", 100],
        ["2026-01-01", 1000],
        ["2026-06-30", 10_000],
        ["2026-07-01", 100_000],
      ] as const)
        await buche(d, d, "6815", v);
      for (const modus of ["euer", "buchung"] as const) {
        const d = await ansicht.kostenstellenAnsicht({ jahr: 2026, zeitraum: "frei", von: "2025-07-01", bis: "2026-06-30", modus, kost1: "" }, 1);
        expect(d.gruppen[0]!.betrag).toBe(11_110);
        expect(d.buchungen.map((x) => x.datum)).toEqual(["2026-06-30", "2026-01-01", "2025-12-31", "2025-07-01"]);
      }
    });

    it.each(["buchung", "euer"] as const)("blättert nach %s-Datum auf die zweite Seite", async (modus) => {
      for (let i = 0; i < 53; i++) await buche("2026-03-01", `K${i}`, "6815", 1);
      const s = { jahr: 2026, kost1: "", modus };
      const eins = await ansicht.kostenstellenAnsicht(s, 1);
      const zwei = await ansicht.kostenstellenAnsicht(s, 2);
      expect([eins.buchungen.length, eins.weitere, zwei.buchungen.length, zwei.weitere]).toEqual([50, true, 3, false]);
      expect(new Set([...eins.buchungen, ...zwei.buchungen].map((x) => x.text)).size).toBe(53);
    });

    it("bietet nur Kostenstellen mit Beträgen an, auch solche ohne Stammsatz", async () => {
      await sql`insert into cost_centers (dimension, code, name, created_by, archived_at) values ('kost1', 'ALT', 'Alt', 'test', now()), ('kost1', 'LEER', 'Leer', 'test', null)`;
      await buche("2026-02-02", "Import", "6815", 500, "SKR04", "FREMD");
      for (const modus of ["buchung", "euer"] as const) {
        const d = await ansicht.kostenstellenAnsicht({ jahr: 2026, modus }, 1);
        expect(d.auswahl.kost1.map((k) => k.code)).toEqual(["FREMD"]);
      }
    });

    it("liest dieselbe Kontonummer nach dem Wechsel des Kontenrahmens je Rahmen", async () => {
      // 4120: in SKR03 Gehälter, in SKR04 Erlös
      await sql`update company set kontenrahmen = 'SKR03' where id = 1`;
      await buche("2025-02-02", "Gehalt SKR03", "4120", 700, "SKR03", "A");
      await sql`update company set kontenrahmen = 'SKR04' where id = 1`;
      await buche("2026-02-02", "Erlös SKR04", "4120", -900, "SKR04", "A");
      const d = await kostenstellenBericht({ kost1: "A", seite: 1 });
      expect(d.gruppen).toEqual([{ kost1: "A", kost2: null, betrag: 700, ertrag: 900 }]);
      expect(d.buchungen.map((x) => [x.text, x.betrag, x.ertrag])).toEqual([
        ["Erlös SKR04", 0, 900],
        ["Gehalt SKR03", 700, 0],
      ]);
    });

    it("filtert nach EÜR-Datum und zählt alle Kombinationen", async () => {
      await buche("2026-02-02", "Eins", "6815", 500, "SKR04", "A");
      await buche("2026-02-03", "Zwei", "6815", 700, "SKR04", "B");
      const d = await ansicht.kostenstellenAnsicht({ jahr: 2026, modus: "euer", kost1: "A" }, 1);
      expect(d.gruppen).toEqual([{ kost1: "A", kost2: null, betrag: 500, ertrag: 0 }]);
      expect(d.buchungen.map((x) => x.text)).toEqual(["Eins"]);
      expect(d.kombinationen).toBe(2);
    });
  });
});
