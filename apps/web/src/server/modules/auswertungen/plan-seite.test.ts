import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const uhr = vi.hoisted(() => ({ heute: "2027-02-15" }));
vi.mock("../../today.ts", () => ({ today: () => uhr.heute }));

/* Planungsseite (#1611): gespeicherter Plan oder Vorschlag. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Planungsseite (Postgres, #1611)", () => {
  let sql: postgres.Sql;
  let auswertungen: typeof import("./index.ts");
  const VORGABEN = { verteilung: "saisonal", regler: 500, reglerJeKostenart: {} } as const;

  beforeAll(async () => {
    sql = await setupTestDb();
    auswertungen = await import("./index.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(rechtsform: string) {
    await leeren(sql)`truncate business_plan_values, business_plans, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03', ${rechtsform})`;
  }

  beforeEach(async () => {
    uhr.heute = "2027-02-15";
    await firma("einzelunternehmen");
  });

  it("zeigt ohne Angabe das laufende Jahr mit Vorschlag und die planbaren Jahre", async () => {
    expect(await auswertungen.planSeite(undefined, VORGABEN, true)).toEqual({
      jahr: 2027,
      jahre: [2026, 2027, 2028],
      form: "form43",
      planbar: true,
      plan: null,
      vorschlag: { basis: null, zeilen: [], andereGewinnermittlung: false },
    });
  });

  it("zeigt einen gespeicherten Plan statt des Vorschlags", async () => {
    const { id } = await auswertungen.planAnlegen("test-user", 2028, { ...VORGABEN, basis: { von: "2026-01-01", bis: "2026-12-31" }, zeilen: [] });
    expect(await auswertungen.planSeite(2028, VORGABEN, true)).toMatchObject({ jahr: 2028, plan: { id, regler: 500 }, vorschlag: null });
  });

  it("schlägt in einem Jahr, das sich nicht planen lässt, nichts vor", async () => {
    expect(await auswertungen.planSeite(2024, VORGABEN, true)).toMatchObject({ jahr: 2024, planbar: false, plan: null, vorschlag: null });
  });

  it("nimmt für eine GmbH die Zeilen der Form 01", async () => {
    await firma("gmbh");
    expect((await auswertungen.planSeite(2027, VORGABEN, true)).form).toBe("form01");
  });

  it("nennt auch ältere Jahre mit Plan, die sich nicht mehr planen lassen", async () => {
    await auswertungen.planAnlegen("test-user", 2026, { ...VORGABEN, basis: { von: "2026-01-01", bis: "2026-12-31" }, zeilen: [] });
    uhr.heute = "2028-02-15";
    expect((await auswertungen.planSeite(undefined, VORGABEN, true)).jahre).toEqual([2026, 2027, 2028, 2029]);
  });

  it("nennt der Steuerberatung keinen Vorschlag, wohl aber den Plan", async () => {
    expect(await auswertungen.planSeite(2028, VORGABEN, false)).toMatchObject({ plan: null, vorschlag: null });
    const { id } = await auswertungen.planAnlegen("test-user", 2028, { ...VORGABEN, basis: { von: "2026-01-01", bis: "2026-12-31" }, zeilen: [] });
    expect(await auswertungen.planSeite(2028, VORGABEN, false)).toMatchObject({ plan: { id }, vorschlag: null });
  });

  it("zeigt einen Plan aus einem Jahr, das sich nicht mehr planen lässt, in den Zeilen seines Jahres", async () => {
    await firma("gmbh");
    await auswertungen.planAnlegen("test-user", 2026, { ...VORGABEN, basis: { von: "2025-01-01", bis: "2025-12-31" }, zeilen: [] });
    uhr.heute = "2028-02-15";
    expect(await auswertungen.planSeite(2026, VORGABEN, true)).toMatchObject({ jahr: 2026, form: "form01", planbar: false, plan: { jahr: 2026 } });
  });

  it("rechnet den Vorschlag mit den Vorgaben der Seite", async () => {
    const { createManualEntry } = await import("../buchhaltung/manual.ts");
    for (const [datum, betrag] of [
      ["2026-01-10", 100_000],
      ["2026-07-10", 300_000],
    ] as const)
      await createManualEntry(
        "test-user",
        {
          date: datum,
          description: "Miete",
          lines: [
            { account: "4210", debit: betrag, credit: 0 },
            { account: "1890", debit: 0, credit: betrag },
          ],
        },
        uhr.heute,
      );
    // 4.000 € + 5 % = 4.200 €, saisonal ein Viertel im Januar, gleichmäßig ein Zwölftel
    const januar = async (vorgaben: Parameters<typeof auswertungen.planSeite>[1]) =>
      (await auswertungen.planSeite(2027, vorgaben, true)).vorschlag!.zeilen.map((z) => [z.betraege[0], z.betraege.reduce<number>((s, b) => s + b!, 0)]);
    expect(await januar(VORGABEN)).toEqual([[105_000, 420_000]]);
    expect(await januar({ ...VORGABEN, verteilung: "gleichmaessig" })).toEqual([[35_000, 420_000]]);
  });

  it("öffnet bei abweichendem Wirtschaftsjahr das laufende, nicht das Kalenderjahr", async () => {
    await sql`update company set wirtschaftsjahr_beginn = 7`;
    uhr.heute = "2027-10-15";
    expect(await auswertungen.planSeite(undefined, VORGABEN, true)).toMatchObject({ jahr: 2028, jahre: [2027, 2028, 2029] });
  });
});
