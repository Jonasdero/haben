import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, siegelDokument, testDatabaseUrl } from "../../test-db.ts";

const actor = "test-user";
const text = (bytes: Uint8Array | undefined) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

describe.skipIf(!testDatabaseUrl)("GbR-Feststellung und Einlagen (Postgres)", () => {
  let sql: postgres.Sql;
  let stammdaten: typeof import("../stammdaten/index.ts");
  let jahreserklaerung: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let buchhaltung: typeof import("../buchhaltung/index.ts");
  let archiv: typeof import("../archiv/index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    stammdaten = await import("../stammdaten/index.ts");
    jahreserklaerung = await import("./index.ts");
    bank = await import("../bank/index.ts");
    buchhaltung = await import("../buchhaltung/index.ts");
    archiv = await import("../archiv/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate cash_entries, pauschalen, annual_submissions, allocations, journal_entries, bank_accounts, gbr_partners, gbr_shares, company cascade`;
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    // Vollständige Firmendaten: Die Umsatzsteuererklärung soll an der Rechtsform vorbeikommen, nicht an fehlenden Angaben
    await sql`insert into company (id, name, strasse, plz, ort, steuernummer, bundesland, rechtsform, kontenrahmen, versteuerung)
      values (1, 'Testgesellschaft GbR', 'Musterstraße 1', '93047', 'Regensburg', '198/113/10010', 'BY', 'gbr', ${kontenrahmen}, ${versteuerung})`;
    await stammdaten.saveGbrPartner(actor, { number: 1, name: "Testperson A" });
    await stammdaten.saveGbrPartner(actor, { number: 2, name: "Testperson B" });
  }

  for (const [kontenrahmen, versteuerung, privat, erloes] of [
    ["SKR03", "ist", "1800", "8400"],
    ["SKR04", "soll", "2100", "4400"],
  ] as const) {
    it(`verteilt den EÜR-Gewinn ohne Geldeinlage und behält Vorjahresanteile (${kontenrahmen}, ${versteuerung})`, async () => {
      await firma(kontenrahmen, versteuerung);
      await stammdaten.saveGbrShares(actor, 2025, [
        { partnerNumber: 1, weight: 1 },
        { partnerNumber: 2, weight: 2 },
      ]);
      await stammdaten.saveGbrShares(actor, 2026, [
        { partnerNumber: 1, weight: 3 },
        { partnerNumber: 2, weight: 1 },
      ]);
      await buchhaltung.createManualEntry(
        actor,
        {
          date: "2025-09-04",
          description: "Testerlös für die GbR",
          lines: [
            { account: privat, debit: 11_900, credit: 0 },
            { account: erloes, debit: 0, credit: 11_900, taxCode: "USt19" },
          ],
        },
        "2026-01-15",
      );
      const entry = await bank.createCashEntry(actor, { kind: "einlage", date: "2025-09-12", amount: 2_000, partnerNumber: 1 }, "2026-01-15");
      const annual = await jahreserklaerung.annualOverview(2025, "2026-01-15");
      expect(annual.euer.gewinn).toBe(11_900);
      expect(annual.est).toBeNull();
      expect(annual.ust.steuer).toBe(1_900);
      expect(await jahreserklaerung.gbrReport(2025, annual.euer.gewinn)).toMatchObject({
        gewinn: 11_900,
        gewichtSumme: 3,
        ohneZuordnung: { einlagen: 0, entnahmen: 11_900 },
        rows: [
          { number: 1, gewinnanteil: 3_967, einlagen: 2_000 },
          { number: 2, gewinnanteil: 7_933, einlagen: 0 },
        ],
      });
      await bank.reverseCashEntry(actor, entry.id, "2025-09-13");
      expect(await jahreserklaerung.gbrReport(2025, annual.euer.gewinn)).toMatchObject({
        rows: [
          { einlagen: 0, entnahmen: 0 },
          { einlagen: 0, entnahmen: 0 },
        ],
      });
      await expect(jahreserklaerung.checkAnnual("euer", 2025, "2026-01-15")).rejects.toThrow(/Feststellung/);
      // Einen Gewinn für Anlage S oder G gibt es in der GbR nicht; die Anteile stehen in der Feststellung (#2739)
      await expect(jahreserklaerung.meinElsterWerte("est", 2025, "2026-01-15")).rejects.toThrow(/Feststellung/);
      // Die Umsatzsteuererklärung gibt die GbR selbst ab: Die Prüfung läuft durch
      await expect(jahreserklaerung.checkAnnual("ust", 2025, "2026-01-15")).resolves.toMatchObject({ company: { rechtsform: "gbr" } });
    }, 60_000);
  }

  for (const [kontenrahmen, versteuerung, privatsteuern, einlage, einlageUnterkonto] of [
    ["SKR03", "ist", "1810", "1890", "1895"],
    ["SKR04", "soll", "2150", "2180", "2185"],
  ] as const) {
    it(`zählt jedes Privatkonto, nicht nur die Sammelkonten (${kontenrahmen}, ${versteuerung})`, async () => {
      await firma(kontenrahmen, versteuerung);
      await buchhaltung.createManualEntry(
        actor,
        {
          date: "2025-05-10",
          description: "Privatsteuern gegen Einlage",
          lines: [
            { account: privatsteuern, debit: 700, credit: 0 },
            { account: einlage, debit: 0, credit: 500 },
            { account: einlageUnterkonto, debit: 0, credit: 200 },
          ],
        },
        "2026-01-15",
      );
      expect(await jahreserklaerung.gbrReport(2025, 0)).toMatchObject({ ohneZuordnung: { einlagen: 700, entnahmen: 700 } });
    });
  }

  // DATEV „Zuwendungen, Spenden“: SKR03 1840, SKR04 2250 (ACCOUNTS[kr].spenden); beide sind Privatkonten
  for (const [kontenrahmen, versteuerung, spende, einlage] of [
    ["SKR03", "ist", "1840", "1890"],
    ["SKR04", "soll", "2250", "2180"],
  ] as const) {
    it(`zählt die Spende als Entnahme wie die Gegenbuchung als Einlage (${kontenrahmen} ${spende})`, async () => {
      await firma(kontenrahmen, versteuerung);
      await buchhaltung.createManualEntry(
        actor,
        {
          date: "2025-05-10",
          description: "Spende, privat bezahlt",
          lines: [
            { account: spende, debit: 5_000, credit: 0 },
            { account: einlage, debit: 0, credit: 5_000 },
          ],
        },
        "2026-01-15",
      );
      expect((await jahreserklaerung.gbrReport(2025, 0)).ohneZuordnung).toEqual({ einlagen: 5_000, entnahmen: 5_000 });
    });
  }

  it("lehnt Pauschalen ab und bucht nichts", async () => {
    await firma("SKR04", "soll");
    await expect(buchhaltung.createPauschale(actor, { art: "homeoffice", month: "2025-09", tage: 5 }, "2026-01-15")).rejects.toThrow(
      /Pauschalen gibt es nur im Einzelunternehmen/,
    );
    expect(await sql`select id from journal_entries`).toEqual([]);
  });

  it("erfordert einen Gesellschafter für private Bankzuordnungen und führt Stornos auf demselben Partnerkonto", async () => {
    await firma("SKR03", "ist");
    await stammdaten.saveGbrShares(actor, 2025, [
      { partnerNumber: 1, weight: 1 },
      { partnerNumber: 2, weight: 1 },
    ]);
    const [account] = await sql`insert into bank_accounts (name, iban) values ('Testkonto', 'DE02120300000000202051') returning id`;
    const [batch] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${account!.id}, 'test.csv', 'test', 'swan', 1, 0) returning id`;
    const [movement] = await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, dedup_hash)
      values (${account!.id}, ${batch!.id}, '2025-04-15', -748, 'test') returning id`;
    const allocation = { kind: "privat" as const, transactionId: movement!.id as string, amount: -748 };
    await expect(bank.allocate(actor, allocation)).rejects.toThrow(/Gesellschafter/);
    await expect(bank.allocate(actor, { ...allocation, partnerNumber: 3 })).rejects.toThrow(/Gesellschafter/);
    await bank.allocate(actor, { ...allocation, partnerNumber: 2 });
    expect(await jahreserklaerung.gbrReport(2025, 0)).toMatchObject({ rows: [{ entnahmen: 0 }, { entnahmen: 748 }] });
    expect(await sql`select gbr_partner_number from journal_entries`).toEqual([{ gbr_partner_number: 2 }]);
    await expect(sql`update journal_entries set gbr_partner_number = 1`).rejects.toThrow();
    const [buchung] = await sql`select id from journal_entries`;
    expect(await siegelDokument(sql, "journal_entries", buchung!.id as string)).toHaveProperty("gbr_partner_number", 2);
    const [allocated] = await sql`select id from allocations`;
    await bank.reverseAllocation(actor, allocated!.id as string, "2025-04-16");
    expect(await jahreserklaerung.gbrReport(2025, 0)).toMatchObject({ rows: [{ entnahmen: 0 }, { entnahmen: 0 }] });
  });

  it("schreibt Korrekturen am Verteilungsschlüssel in das Änderungsprotokoll", async () => {
    await firma("SKR03", "ist");
    await stammdaten.saveGbrShares(actor, 2025, [
      { partnerNumber: 1, weight: 1 },
      { partnerNumber: 2, weight: 1 },
    ]);
    await stammdaten.saveGbrShares(actor, 2025, [
      { partnerNumber: 1, weight: 2 },
      { partnerNumber: 2, weight: 1 },
    ]);
    const log = await sql`select actor, old_value ->> 'weight' as vorher, new_value ->> 'weight' as nachher from audit_log
      where table_name = 'gbr_shares' and action = 'UPDATE' order by seq desc limit 1`;
    expect(log).toEqual([{ actor, vorher: "1", nachher: "2" }]);
  });

  // #639, Punkt 3 von enricofranke: Speichern auf eine vergebene Nummer ersetzt sonst still einen Gesellschafter
  it("benennt einen Gesellschafter unter vergebener Nummer nur mit ausdrücklicher Bestätigung um", async () => {
    await firma("SKR03", "ist");
    const namen = () => sql`select id::int as nummer, name from gbr_partners order by id`;
    await expect(stammdaten.saveGbrPartner(actor, { number: 2, name: "Neue Person" })).rejects.toThrow(/Nummer 2 gehört schon Testperson B/);
    await stammdaten.saveGbrPartner(actor, { number: 2, name: "Testperson B" });
    expect(await namen()).toEqual([
      { nummer: 1, name: "Testperson A" },
      { nummer: 2, name: "Testperson B" },
    ]);
    await stammdaten.saveGbrPartner(actor, { number: 2, name: "Testperson B, geb. Muster", umbenennen: true });
    expect((await namen())[1]).toEqual({ nummer: 2, name: "Testperson B, geb. Muster" });
  });

  it("lässt keine unbekannten Partner oder unvollständige Verteilung speichern", async () => {
    await firma("SKR03", "ist");
    await expect(stammdaten.saveGbrShares(actor, 2025, [{ partnerNumber: 1, weight: 1 }])).rejects.toThrow();
    await expect(
      stammdaten.saveGbrShares(actor, 2025, [
        { partnerNumber: 1, weight: 1 },
        { partnerNumber: 3, weight: 1 },
      ]),
    ).rejects.toThrow(/Gesellschafter/);
    expect(await jahreserklaerung.gbrReport(2025, 900)).toMatchObject({ gewichtSumme: 0, rows: [{ gewinnanteil: null }, { gewinnanteil: null }] });
    await expect(archiv.feststellungCsv(2025)).rejects.toThrow(/Verteilungsschlüssel/);
  });

  it("nimmt einen ausgeschiedenen Gesellschafter beim erneuten Speichern aus dem Verteilungsschlüssel", async () => {
    await firma("SKR03", "ist");
    await stammdaten.saveGbrPartner(actor, { number: 3, name: "Testperson C" });
    await stammdaten.saveGbrShares(actor, 2025, [
      { partnerNumber: 1, weight: 1 },
      { partnerNumber: 2, weight: 1 },
    ]);
    await stammdaten.saveGbrShares(actor, 2025, [
      { partnerNumber: 1, weight: 3 },
      { partnerNumber: 3, weight: 1 },
    ]);
    const report = await jahreserklaerung.gbrReport(2025, 40_000);
    expect(report.gewichtSumme).toBe(4);
    expect(report.rows.map((r) => [r.number, r.gewinnanteil])).toEqual([
      [1, 30_000],
      [2, null],
      [3, 10_000],
    ]);
  });

  it("legt die Feststellung und die Beteiligtennummer der Buchung ins Jahresarchiv", async () => {
    await firma("SKR04", "soll");
    await stammdaten.saveGbrShares(actor, 2025, [
      { partnerNumber: 1, weight: 2 },
      { partnerNumber: 2, weight: 1 },
    ]);
    await bank.createCashEntry(actor, { kind: "einlage", date: "2025-03-03", amount: 12_345, partnerNumber: 2 }, "2026-01-15");
    expect(await archiv.exportYears(new Date("2026-01-15T10:00:00Z"))).toContain(2025);
    const chunks: Uint8Array[] = [];
    for await (const chunk of archiv.exportYear(2025, new Date("2026-01-15T10:00:00Z"))) chunks.push(chunk);
    const files = unzipSync(Buffer.concat(chunks));
    const feststellung = text(files["steuer/feststellung.csv"]).split("\r\n").filter(Boolean);
    expect(feststellung[0]).toContain("Beteiligtennummer");
    expect(feststellung.find((z) => z.includes("Testperson B"))).toContain("123,45");
    const journal = text(files["buchungen/journal.csv"]).split("\r\n").filter(Boolean);
    const header = journal[0]!.split(";");
    const spalte = header.findIndex((h) => h.includes("Beteiligtennummer"));
    expect(spalte).toBeGreaterThan(-1);
    expect(journal.slice(1).map((z) => z.split(";")[spalte])).toContain("2");
    const kasse = text(files["kasse/kassenbuch.csv"]).split("\r\n").filter(Boolean);
    expect(kasse[0]).toContain('"Beteiligtennummer";"Gesellschafter"');
    expect(kasse.find((z) => z.includes("123,45"))).toMatch(/;2;"Testperson B"$/);
  }, 60_000);
});
