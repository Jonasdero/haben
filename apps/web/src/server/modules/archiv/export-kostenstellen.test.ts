import { ACCOUNTS, PAUSCHALE_KONTEN } from "@haben/core";
import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import type { DraftInput } from "../rechnungen/draft-schema.ts";

/*
 * Kostenstellen im Jahresarchiv (#3924): KOST1 und KOST2 im Journal, KOST1 an den Pauschalen und die Liste der Kostenstellen, mit
 * der sich jede Journalzeile allein aus dem Archiv einem Betrieb zuordnen lässt.
 */

const actor = "test-user";

/** Eine CSV des Archivs als Zeilen mit Spaltennamen; die Testdaten enthalten kein Semikolon in einem Feld */
function tabelle(bytes: Uint8Array | undefined): { kopf: string[]; zeilen: Record<string, string>[] } {
  const [kopf, ...zeilen] = new TextDecoder()
    .decode(bytes)
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n")
    .map((z) => z.split(";"));
  return { kopf: kopf!, zeilen: zeilen.map((z) => Object.fromEntries(kopf!.map((name, i) => [name, z[i]!]))) };
}

async function archiv(year: number): Promise<Record<string, Uint8Array>> {
  const { exportYear } = await import("./export.ts");
  const chunks: Uint8Array[] = [];
  for await (const chunk of exportYear(year, new Date("2026-12-01T10:00:00Z"))) chunks.push(chunk);
  return unzipSync(Buffer.concat(chunks));
}

describe.skipIf(!testDatabaseUrl).each([
  { kontenrahmen: "SKR03", versteuerung: "ist" },
  { kontenrahmen: "SKR04", versteuerung: "soll" },
] as const)("Kostenstellen im Jahresarchiv ($kontenrahmen, $versteuerung, Postgres, #3924)", ({ kontenrahmen, versteuerung }) => {
  let sql: postgres.Sql;
  let mit: Record<string, Uint8Array>;
  let ohne: Record<string, Uint8Array>;
  const erloes = ACCOUNTS[kontenrahmen].erloese[1900];
  const steuer = versteuerung === "ist" ? ACCOUNTS[kontenrahmen].ustNichtFaellig[1900] : ACCOUNTS[kontenrahmen].ust[1900];
  const homeoffice = PAUSCHALE_KONTEN.homeoffice[kontenrahmen].konto;

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate pauschalen, invoices, contacts, journal_lines, journal_entries, cost_centers, betriebe, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, kontenrahmen, versteuerung, rechtsform, taetigkeit)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '0941 1', '198/113/10010', 'BY',
      'DE89370400440532013000', ${kontenrahmen}, ${versteuerung}, 'einzelunternehmen', 'Beratung')`;
    const { createBetrieb, createCostCenter, setBetriebe, setCostCenterArchived } = await import("../kostenstellen/index.ts");
    // Vor dem Einschalten der Betriebe angelegt, also ohne Betrieb
    const alt = await createCostCenter(actor, { dimension: "kost1", code: "ALT", name: "Altbestand" });
    await setBetriebe(actor, true);
    const betriebId = await createBetrieb(actor, { name: "Photovoltaik", einkunftsart: "gewerbe" });
    const kost1Id = await createCostCenter(actor, { dimension: "kost1", code: "01", name: "Dach Süd", betriebId });
    const kost2Id = await createCostCenter(actor, { dimension: "kost2", code: "PROJEKT", name: "Neubau" });

    const contacts = await import("../stammdaten/index.ts");
    const { id: contactId } = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "rechnung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const invoices = await import("../rechnungen/index.ts");
    const rechnung = async (issueDate: string, lines: Partial<DraftInput["lines"][number]>[]) => {
      const draft = await invoices.createDraft(actor, {
        contactId,
        issueDate,
        serviceFrom: null,
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
        lines: lines.map((l) => ({ description: "Leistung", quantity: 1000, unit: "Psch.", taxRate: 1900, ...l })),
      } as DraftInput);
      await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    };
    await rechnung("2025-10-05", [{ unitPrice: 10_000 }]);
    await rechnung("2026-10-05", [{ unitPrice: 60_000, kost1Id, kost2Id }, { unitPrice: 40_000 }]);

    const { createPauschale, reversePauschale } = await import("../buchhaltung/index.ts");
    const heute = "2026-12-01";
    await createPauschale(actor, { art: "homeoffice", month: "2025-05", tage: 1 }, heute);
    const storniert = await createPauschale(actor, { art: "homeoffice", month: "2026-05", tage: 10, kost1Id }, heute);
    await reversePauschale(actor, storniert.id);
    await createPauschale(actor, { art: "homeoffice", month: "2026-06", tage: 5, kost1Id: alt }, heute);
    await createPauschale(actor, { art: "homeoffice", month: "2026-07", tage: 2 }, heute);
    // Archivierte Kostenstellen stehen weiter an alten Buchungen, also auch in der Liste
    await setCostCenterArchived(actor, alt, true);

    mit = await archiv(2026);
    ohne = await archiv(2025);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("Journal: KOST1 und KOST2 an der Erlöszeile, KOST1 auch an der Steuerzeile", () => {
    const { kopf, zeilen } = tabelle(mit["buchungen/journal.csv"]);
    // Hinten, damit ein Einlesen nach Spaltenposition weiter stimmt
    expect(kopf.slice(-3)).toEqual(["Erfasst", "KOST1", "KOST2"]);
    const rechnung = zeilen.filter((z) => z.Quelle === "Rechnung").map((z) => [z.Konto, z.Haben, z.KOST1, z.KOST2]);
    expect(rechnung).toHaveLength(5);
    expect(rechnung).toEqual(
      expect.arrayContaining([
        [erloes, "600,00", "01", "PROJEKT"],
        [erloes, "400,00", "", ""],
        [steuer, "114,00", "01", ""],
        [steuer, "76,00", "", ""],
      ]),
    );
  });

  it("Journal einer GbR: KOST1 und KOST2 nach der Beteiligtennummer, deren Position bleibt", async () => {
    const { bookingFiles } = await import("./export-bookings.ts");
    for await (const file of bookingFiles(2026, true))
      if (file.path === "buchungen/journal.csv") {
        const { kopf, zeilen } = tabelle(file.content as Uint8Array);
        expect(kopf.slice(-4)).toEqual(["Erfasst", "Beteiligtennummer", "KOST1", "KOST2"]);
        // Auch die Werte stehen unter ihrer Spalte (#4034)
        const rechnung = zeilen.filter((z) => z.Quelle === "Rechnung").map((z) => [z.Konto, z.Haben, z.KOST1, z.KOST2]);
        expect(rechnung).toEqual(
          expect.arrayContaining([
            [erloes, "600,00", "01", "PROJEKT"],
            [steuer, "114,00", "01", ""],
          ]),
        );
      }
  });

  it("Pauschalen: KOST1 der Aufwandszeile, auch an der Gegenzeile eines Stornos und nach dem Archivieren der Kostenstelle", () => {
    const { kopf, zeilen } = tabelle(mit["pauschalen/pauschalen.csv"]);
    expect(kopf.slice(-2)).toEqual(["ID", "KOST1"]);
    expect(zeilen.map((z) => [z.Datum, z.Betrag, z.KOST1])).toEqual([
      ["2026-05-31", "60,00", "01"],
      ["2026-05-31", "-60,00", "01"],
      ["2026-06-30", "30,00", "ALT"],
      ["2026-07-31", "12,00", ""],
    ]);
  });

  it("ein Jahr ohne Kostenstellen hat dieselben Spalten, leer", () => {
    for (const [pfad, spalten] of [
      ["buchungen/journal.csv", ["KOST1", "KOST2"]],
      ["pauschalen/pauschalen.csv", ["KOST1"]],
    ] as const) {
      const { kopf, zeilen } = tabelle(ohne[pfad]);
      expect(kopf).toEqual(tabelle(mit[pfad]).kopf);
      expect(zeilen.length).toBeGreaterThan(0);
      for (const zeile of zeilen) for (const spalte of spalten) expect(zeile[spalte], `${pfad}: ${spalte}`).toBe("");
    }
  });

  it("Liste der Kostenstellen: Feld, Kennung, Name und Betrieb, ohne Kennung der Betrieb für Buchungen ohne KOST1", () => {
    const { kopf, zeilen } = tabelle(mit["stammdaten/kostenstellen.csv"]);
    expect(kopf).toEqual(["Feld", "Kennung", "Name", "Betrieb oder Sphäre"]);
    expect(zeilen.map((z) => Object.values(z))).toEqual([
      ["KOST1", "", "Ohne KOST1", "Beratung"],
      ["KOST1", "01", "Dach Süd", "Photovoltaik"],
      ["KOST2", "PROJEKT", "Neubau", ""],
      // Archivierte am Ende, wie in den Einstellungen
      ["KOST1", "ALT", "Altbestand", ""],
    ]);
  });

  it("jede Journalzeile lässt sich allein aus dem Archiv einem Betrieb zuordnen", () => {
    const betriebe = new Map(
      tabelle(mit["stammdaten/kostenstellen.csv"])
        .zeilen.filter((z) => z.Feld === "KOST1")
        .map((z) => [z.Kennung!, z["Betrieb oder Sphäre"]!]),
    );
    const cent = (betrag: string) => Math.round(Number(betrag.replace(",", ".") || 0) * 100);
    const jeBetrieb: Record<string, number> = {};
    for (const z of tabelle(mit["buchungen/journal.csv"]).zeilen) {
      // Wie im LIESMICH: ohne KOST1 oder mit einer KOST1 ohne Betrieb gilt die Zeile ohne Kennung
      const betrieb = betriebe.get(z.KOST1!) || betriebe.get("");
      expect(betrieb, JSON.stringify(z)).toBeTruthy();
      if (z.Konto === erloes || z.Konto === homeoffice) jeBetrieb[betrieb!] = (jeBetrieb[betrieb!] ?? 0) + cent(z.Haben!) - cent(z.Soll!);
    }
    // Photovoltaik: Erlös 600 €, Pauschale storniert; Beratung: Erlös 400 € abzüglich 30 € (ALT) und 12 €
    expect(jeBetrieb).toEqual({ Photovoltaik: 60_000, Beratung: 35_800 });
  });

  it("index.xml beschreibt die neuen Spalten und die Liste als Text, das Liesmich nennt sie", () => {
    const xml = new TextDecoder().decode(mit["index.xml"]);
    const spaltenVon = (pfad: string) => {
      const teil = xml.slice(xml.indexOf(`<URL>${pfad}</URL>`)).split("</Table>")[0]!;
      return [...teil.matchAll(/<VariableColumn>\s*<Name>([^<]*)<\/Name>\s*<(\w+)/g)].map((m) => [m[1], m[2]]);
    };
    // Text, sonst verlöre eine Kennung wie „01“ ihre führende Null
    expect(spaltenVon("buchungen/journal.csv").slice(-2)).toEqual([
      ["KOST1", "AlphaNumeric"],
      ["KOST2", "AlphaNumeric"],
    ]);
    expect(spaltenVon("pauschalen/pauschalen.csv").at(-1)).toEqual(["KOST1", "AlphaNumeric"]);
    expect(spaltenVon("stammdaten/kostenstellen.csv")).toEqual(["Feld", "Kennung", "Name", "Betrieb oder Sphäre"].map((name) => [name, "AlphaNumeric"]));
    const liesmich = new TextDecoder().decode(mit["LIESMICH.txt"]);
    expect(liesmich).toContain("stammdaten/kostenstellen.csv");
    expect(liesmich).toMatch(/KOST1 und KOST2/);
  });
});

describe.skipIf(!testDatabaseUrl)("Sphären in der Liste der Kostenstellen (Postgres, #3924)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate cost_centers, betriebe, company cascade`;
    await sql`insert into company (id, name, kontenrahmen, rechtsform, sphaeren) values (1, 'Testverein gGmbH', 'SKR04', 'gmbh', true)`;
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("nennt die Sphäre mit ihrem Namen; ohne Betriebe gibt es keine Zeile ohne Kennung", async () => {
    expect(tabelle((await archiv(2026))["stammdaten/kostenstellen.csv"]).zeilen).toEqual([]);
    const { createCostCenter } = await import("../kostenstellen/index.ts");
    await createCostCenter(actor, { dimension: "kost1", code: "3", name: "Kita", sphaere: "zweckbetrieb" });
    await createCostCenter(actor, { dimension: "kost1", code: "9", name: "Ungeklärt", sphaere: "sammelposten" });
    expect(tabelle((await archiv(2026))["stammdaten/kostenstellen.csv"]).zeilen.map((z) => Object.values(z))).toEqual([
      ["KOST1", "3", "Kita", "Zweckbetrieb"],
      ["KOST1", "9", "Ungeklärt", "Sammelposten"],
    ]);
  }, 60_000);
});
