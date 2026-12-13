import { ACCOUNTS, EXPENSE_CATEGORIES, STEUER_KONTEN, type Kontenrahmen, type Versteuerung } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

// Umzug mit dem Journal der Kanzlei (#2650): Die Kanzlei bucht auf Erfolgskonten, die Haben selbst nie bebucht, etwa
// SKR03 4127 „Geschäftsführergehälter“ oder SKR04 6827 „Abschluss- und Prüfungskosten“. Bei GmbH und UG zählt die Übersicht
// nach Zahlung sie als sonstige Ausgaben; was im Einzelunternehmen schon übernommen ist, nennt der Abgleich. Alle Beträge
// sind erfunden.
describe.skipIf(!testDatabaseUrl)("Erfolgskonten ohne Zeile der EÜR aus dem Import (Postgres)", () => {
  let sql: postgres.Sql;
  let imports: typeof import("../datenimport/index.ts");
  let reports: typeof import("./reports.ts");
  let abgleich: typeof import("./abgleich.ts");
  let database: typeof import("../../db/index.ts");
  const actor = "ohne-zeile-pruefung";
  const OHNE = { SKR03: "4127", SKR04: "6827" } as const;

  beforeAll(async () => {
    sql = await setupTestDb();
    imports = await import("../datenimport/index.ts");
    reports = await import("./reports.ts");
    abgleich = await import("./abgleich.ts");
    database = await import("../../db/index.ts");
  }, 30_000);
  afterAll(async () => {
    await database?.closeDatabase();
    await sql?.end();
  });

  async function reset(kr: Kontenrahmen, mode: Versteuerung, rechtsform: "gmbh" | "ug" | "einzelunternehmen" = "gmbh") {
    await leeren(sql)`truncate company, journal_entries, external_imports, lexoffice_imports, vat_returns, vat_frequencies, cash_entries cascade`;
    await sql`insert into company (id,name,strasse,plz,ort,email,steuernummer,bundesland,iban,versteuerung,kontenrahmen,rechtsform)
      values (1,'Erfundene Umzugs GmbH','Musterweg 1','93047','Regensburg','test@example.com','198/113/10010','BY','DE89370400440532013000',${mode},${kr},${rechtsform})`;
  }

  /** Eine Buchung, wie sie der Import vor #2650 übernahm; heute lehnt er sie im Einzelunternehmen ab */
  async function frueherUebernommen(externalId: string, date: string, soll: string, haben: string, betrag: number) {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', ${actor}, true)`;
      // Wie runExternalImport: Quelle der Buchung ist die Zeile in external_imports
      const [{ id: importId }] = (await tx`select gen_random_uuid() as id`) as unknown as [{ id: string }];
      const [entry] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values (${date}, ${`Erfunden: ${externalId}`}, 'import', ${importId}, 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${entry!.id}, ${soll}, ${betrag}, 0), (${entry!.id}, ${haben}, 0, ${betrag})`;
      await tx`update journal_entries set locked_at = now() where id = ${entry!.id}`;
      await tx`insert into external_imports (id, source, external_id, kind, payload_hash, payload, entry_id)
        values (${importId}, 'kanzlei-alt', ${externalId}, 'journal', 'erfunden', ${JSON.stringify({ externalId })}::jsonb, ${entry!.id})`;
    });
  }

  /** `settles`: die Quellbuchung, die eine Zahlung begleicht */
  const satz = (externalId: string, date: string, soll: string, haben: string, betrag: number, settles?: string) => ({
    kind: "journal" as const,
    externalId,
    date,
    description: `Erfunden: ${externalId}`,
    lines: [
      { account: soll, debit: betrag, credit: 0 },
      { account: haben, debit: 0, credit: betrag },
    ],
    ...(settles ? { settles } : {}),
  });
  const importieren = (kr: Kontenrahmen, source: string, entries: ReturnType<typeof satz>[]) =>
    imports.runExternalImport(actor, { version: 2, source, kontenrahmen: kr, entries, settlements: [] }, async () => new Uint8Array());

  for (const [kr, mode] of [
    ["SKR03", "soll"],
    ["SKR04", "ist"],
  ] as const)
    it(`${kr}/${mode}, GmbH: „${OHNE[kr]} an Bank“ über 1.000 € erhöht die Ausgaben der Übersicht um 1.000 €`, async () => {
      await reset(kr, mode);
      const a = ACCOUNTS[kr];
      await importieren(kr, "kanzlei-jahr", [
        satz("software-mai", "2026-05-04", EXPENSE_CATEGORIES.software[kr], a.bank, 20_000),
        satz("kst-vorauszahlung", "2026-06-10", STEUER_KONTEN[kr].kst, a.bank, 30_000),
      ]);
      const vorher = await reports.euerForYear(2026);
      expect(vorher.totalAusgaben).toBe(20_000);

      await importieren(kr, "kanzlei-gehalt", [satz("gf-gehalt-mai", "2026-05-29", OHNE[kr], a.bank, 100_000)]);
      const nachher = await reports.euerForYear(2026);
      expect(nachher.totalAusgaben).toBe(vorher.totalAusgaben + 100_000);
      expect(nachher.ausgaben.find((l) => l.key === "sonstigeAusgaben")?.amount).toBe(100_000);
      expect(nachher.monthly.ausgaben[4]).toBe(vorher.monthly.ausgaben[4]! + 100_000);
      // Konten mit eigener Zeile wie bisher; die Körperschaftsteuer zählt nicht
      expect(nachher.ausgaben.find((l) => l.key === "ausgabe:software")?.amount).toBe(20_000);

      const { zeilen, hinweise } = await abgleich.euerAbgleich(2026);
      expect(zeilen.filter((z) => z.posten.includes(OHNE[kr]))).toEqual([]);
      expect(hinweise.filter((h) => h.includes(`Konto ${OHNE[kr]}`))).toEqual([
        `Eine übernommene Buchung auf einem Erfolgskonto ohne eigene Zeile der EÜR zählt in den Auswertungen als sonstige Einnahme bzw. Ausgabe: Konto ${OHNE[kr]} (1 Buchung).`,
      ]);
    }, 30_000);

  it("SKR03/soll, GmbH: „4127 an Verbindlichkeiten“ zählt mit der zugeordneten Zahlung im Monat der Zahlung", async () => {
    await reset("SKR03", "soll");
    const a = ACCOUNTS.SKR03;
    await importieren("SKR03", "kanzlei-jahr", [
      satz("gf-op", "2026-05-29", OHNE.SKR03, a.verbindlichkeiten, 100_000),
      satz("gf-zahlung", "2026-06-15", a.verbindlichkeiten, a.bank, 100_000, "gf-op"),
    ]);
    const euer = await reports.euerForYear(2026);
    expect(euer.ausgaben.find((l) => l.key === "sonstigeAusgaben")?.amount).toBe(100_000);
    expect(euer.monthly.ausgaben[5]).toBe(100_000);
  }, 30_000);

  // SKR03 8600 „Sonstige Erlöse betrieblich und regelmäßig“
  it("SKR03/ist, GmbH: eine sonstige Einnahme steht im Monat ihres Datums", async () => {
    await reset("SKR03", "ist");
    await importieren("SKR03", "kanzlei-jahr", [satz("erloes-mai", "2026-05-04", ACCOUNTS.SKR03.bank, "8600", 50_000)]);
    const euer = await reports.euerForYear(2026);
    expect(euer.totalEinnahmen).toBe(50_000);
    expect(euer.monthly.einnahmen[4]).toBe(50_000);
  }, 30_000);

  // Ergebnisverwendung (§ 158 AktG, § 275 Abs. 4 HGB): SKR03 2496 „Einstellungen in die gesetzliche Rücklage“ an 0846
  // „Gesetzliche Rücklage“ (§ 5a Abs. 3 GmbHG), 2870 „Vorabausschüttung“
  it("SKR03/ist, UG: Einstellung in die gesetzliche Rücklage und Vorabausschüttung ändern die Ausgaben nicht", async () => {
    await reset("SKR03", "ist", "ug");
    const a = ACCOUNTS.SKR03;
    await importieren("SKR03", "kanzlei-jahr", [
      satz("software-mai", "2026-05-04", EXPENSE_CATEGORIES.software.SKR03, a.bank, 20_000),
      satz("ruecklage-2026", "2026-06-30", "2496", "0846", 25_000),
      satz("vorab-2026", "2026-07-15", "2870", a.bank, 40_000),
    ]);
    const euer = await reports.euerForYear(2026);
    expect({ ausgaben: euer.totalAusgaben, einnahmen: euer.totalEinnahmen }).toEqual({ ausgaben: 20_000, einnahmen: 0 });
  }, 30_000);

  // Personenkonten (DATEV-Kontenrahmen 2026, S. 36): 70000–99999 Kreditoren, keine Erfolgskonten
  it("SKR04/ist, GmbH: Eingangsrechnung auf Kreditor 70001 und ihre Zahlung zählen die Ausgabe einmal", async () => {
    await reset("SKR04", "ist");
    const a = ACCOUNTS.SKR04;
    await importieren("SKR04", "kanzlei-jahr", [
      satz("er-kreditor", "2026-05-04", EXPENSE_CATEGORIES.software.SKR04, "70001", 20_000),
      satz("zahlung-kreditor", "2026-05-20", "70001", a.bank, 20_000),
    ]);
    const euer = await reports.euerForYear(2026);
    expect({ ausgaben: euer.totalAusgaben, einnahmen: euer.totalEinnahmen }).toEqual({ ausgaben: 20_000, einnahmen: 0 });
  }, 30_000);

  it("Einzelunternehmen: Der Abgleich nennt eine schon übernommene Buchung mit Konto und Quellbuchung", async () => {
    await reset("SKR03", "ist", "einzelunternehmen");
    await frueherUebernommen("abschlusskosten-2026", "2026-03-31", "4957", ACCOUNTS.SKR03.bank, 47_600);

    expect((await reports.euerForYear(2026)).totalAusgaben).toBe(0);
    const { zeilen } = await abgleich.euerAbgleich(2026);
    expect(zeilen.filter((z) => z.posten.includes("Konto 4957"))).toEqual([
      {
        bereich: "euer",
        zeitraum: "2026",
        posten: "Übernommene Buchung abschlusskosten-2026 vom 31.03.2026: Konto 4957 ohne Zeile der EÜR",
        schluessel: expect.stringMatching(/^ohneZeile:[0-9a-f-]{36}:4957$/),
        journal: 47_600,
        quelle: 0,
        gegen: "in der EÜR",
      },
    ]);
  }, 30_000);
});
