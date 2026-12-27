import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type BankCsvMapping, initialMapping, readBankCsv } from "@haben/import";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Erfundene Bank mit Kopfblock, Soll und Haben (packages/import/test-fixtures) */
const fixture = new Uint8Array(readFileSync(new URL("../../../../../../packages/import/test-fixtures/unbekannte-bank-soll-haben.csv", import.meta.url)));
const file = { bytes: fixture, filename: "umsaetze.csv" };
/** Wie der Dialog beginnt: Vorschlag aus der Datei (im Browser mit demselben Paket gerechnet) */
function vorschlag(stored: BankCsvMapping | null = null) {
  const csv = readBankCsv(file.bytes);
  if ("error" in csv) throw new Error(csv.error);
  return initialMapping(csv.records, stored);
}

describe.skipIf(!testDatabaseUrl)("Bank-CSV mit eigener Spaltenzuordnung (Postgres)", () => {
  let bank: typeof import("./index.ts");
  let zuordnung: typeof import("./csv-zuordnung.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    zuordnung = await import("./csv-zuordnung.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate allocations, bank_transactions, bank_imports, bank_accounts cascade`;
  });

  const account = (name = "Geschäftskonto", iban = "DE89370400440532013000") => bank.createAccount(actor, { name, iban });

  it("bietet die Zuordnung an, importiert mit ihr und liest den nächsten Export ohne Rückfrage", async () => {
    const konto = await account();
    await expect(zuordnung.importStatementFile(actor, file, konto.id)).rejects.toThrow(bank.UnbekannteCsvError);
    // Ohne Konto ebenso: das Konto wählt man in der Zuordnung
    await expect(zuordnung.importStatementFile(actor, file, null)).rejects.toThrow(bank.UnbekannteCsvError);

    const vorschau = vorschlag();
    expect(vorschau.saved).toBe(false);

    const result = await zuordnung.importCsvZuordnung(actor, file, { accountId: konto.id, headerRow: vorschau.headerRow, mapping: vorschau.mapping });
    expect(result).toMatchObject({ accountId: konto.id, added: 4, skipped: 0, mitZuordnung: true, zuordnungGespeichert: true });
    expect(result.warnings).toEqual([expect.stringMatching(/^Zeile 9 nicht übernommen/)]);

    const [imported] = await sql`select format, csv_mapping from bank_imports`;
    expect(imported).toMatchObject({ format: "csv-zuordnung", csv_mapping: vorschau.mapping });
    const [gespeichert] = await sql`select csv_mapping from bank_accounts where id = ${konto.id}`;
    expect(gespeichert!.csv_mapping).toEqual(vorschau.mapping);
    const audit =
      await sql`select actor from audit_log where table_name = 'bank_accounts' and action = 'UPDATE' and row_id = ${konto.id} and new_value ? 'csv_mapping'`;
    expect(audit.map((a) => a.actor)).toEqual([actor]);
    expect((await sql`select amount from bank_transactions order by booking_date`).map((t) => t.amount)).toEqual([1085280, -119000, -3999, -990]);

    // Derselbe Export noch einmal: ohne Rückfrage, und keine Dubletten
    expect(await zuordnung.importStatementFile(actor, { ...file, filename: "umsaetze-2.csv" }, konto.id)).toMatchObject({
      added: 0,
      skipped: 4,
      mitZuordnung: true,
    });
    // Unveränderte Zuordnung: kein weiterer Eintrag im Änderungsprotokoll
    expect(await sql`select 1 from audit_log where table_name = 'bank_accounts' and action = 'UPDATE' and row_id = ${konto.id}`).toHaveLength(1);
    const gespeicherteZuordnung = (await sql`select csv_mapping from bank_accounts where id = ${konto.id}`)[0]!.csv_mapping as BankCsvMapping;
    expect(vorschlag(gespeicherteZuordnung)).toMatchObject({ saved: true, mapping: vorschau.mapping });

    // Zuordnung ändern: ohne Referenz; die neue gilt danach am Konto
    const ohneReferenz = { ...vorschau.mapping, columns: { ...vorschau.mapping.columns, bankReference: null } };
    expect(await zuordnung.importCsvZuordnung(actor, file, { accountId: konto.id, headerRow: vorschau.headerRow, mapping: ohneReferenz })).toMatchObject({
      added: 0,
      zuordnungGespeichert: true,
    });
    expect((await sql`select csv_mapping from bank_accounts where id = ${konto.id}`)[0]!.csv_mapping).toEqual(ohneReferenz);
    expect(await sql`select 1 from audit_log where table_name = 'bank_accounts' and action = 'UPDATE' and row_id = ${konto.id}`).toHaveLength(2);
  });

  it("nimmt die Zuordnung eines Kontos nicht für ein anderes und nicht für eine andere Kopfzeile", async () => {
    const konto = await account();
    const anderes = await account("Rücklage", "DE02120300000000202051");
    const v = vorschlag();
    await zuordnung.importCsvZuordnung(actor, file, { accountId: konto.id, headerRow: v.headerRow, mapping: v.mapping });

    await expect(zuordnung.importStatementFile(actor, file, anderes.id)).rejects.toThrow(bank.UnbekannteCsvError);
    const andereKopfzeile = new TextEncoder().encode("Datum;Betrag;Zweck\n01.11.2026;-5,00;Test\n");
    await expect(zuordnung.importStatementFile(actor, { bytes: andereKopfzeile, filename: "x.csv" }, konto.id)).rejects.toThrow(bank.UnbekannteCsvError);
    expect((await sql`select count(*)::int as n from bank_transactions where bank_account_id = ${anderes.id}`)[0]!.n).toBe(0);
  });

  it("verlangt ein Konto und lehnt den Zahlungsdienstleister ab", async () => {
    const v = vorschlag();
    await expect(zuordnung.importCsvZuordnung(actor, file, { accountId: null, headerRow: v.headerRow, mapping: v.mapping })).rejects.toThrow(
      "Wähle das Konto, zu dem die Datei gehört.",
    );
    const paypal = await bank.createProviderAccount(actor, { name: "PayPal", provider: "paypal" });
    await expect(zuordnung.importCsvZuordnung(actor, file, { accountId: paypal.id, headerRow: v.headerRow, mapping: v.mapping })).rejects.toThrow(
      "ist ein Zahlungsdienstleister",
    );
    expect((await sql`select csv_mapping from bank_accounts where id = ${paypal.id}`)[0]!.csv_mapping).toBeNull();
  });

  it("meldet Fehler bekannter Formate weiter als Fehler, nicht als unbekannte Bank", async () => {
    const konto = await account();
    // Kopfzeile der Commerzbank, Betrag kaputt
    const kaputt = new TextEncoder().encode(
      "Buchungstag;Wertstellung;Umsatzart;Buchungstext;Betrag;Währung;IBAN Kontoinhaber;Kategorie;Sender;Empfänger;Verwendungszweck\n01.10.2026;01.10.2026;Lastschrift;x;abc;EUR;DE89370400440532013000;;;;\n",
    );
    const fehler = await zuordnung.importStatementFile(actor, { bytes: kaputt, filename: "cb.csv" }, konto.id).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(bank.BankError);
    expect(fehler).not.toBeInstanceOf(bank.UnbekannteCsvError);
  });
  it("speichert eine unveränderte Zuordnung aus dem Dialog nicht noch einmal, auch wenn Postgres die Schlüssel anders ordnet (Review #1309)", async () => {
    const konto = await account();
    const v = vorschlag();
    // Eingabe wie in functions/bank-csv.ts: JSON und csvZuordnungSchema
    const eingabe = (mapping: unknown) =>
      zuordnung.csvZuordnungSchema.parse(JSON.parse(JSON.stringify({ accountId: konto.id, headerRow: v.headerRow, mapping })));
    await zuordnung.importCsvZuordnung(actor, file, eingabe(v.mapping));
    const gespeichert = (await sql`select csv_mapping from bank_accounts where id = ${konto.id}`)[0]!.csv_mapping;
    const result = await zuordnung.importCsvZuordnung(actor, { ...file, filename: "umsaetze-2.csv" }, eingabe(gespeichert));
    expect(result.zuordnungGespeichert).toBe(false);
    expect(await sql`select 1 from audit_log where table_name = 'bank_accounts' and action = 'UPDATE' and row_id = ${konto.id}`).toHaveLength(1);
  });

  it("liest eine Datei eines bekannten Formats nicht an dessen Parser und IBAN-Prüfung vorbei (Review #1309)", async () => {
    const konto = await account();
    // Commerzbank-Export eines anderen Kontos
    const commerzbank = new TextEncoder().encode(
      "Buchungstag;Wertstellung;Umsatzart;Buchungstext;Betrag;Währung;IBAN Kontoinhaber;Kategorie;Sender;Empfänger;Verwendungszweck\n01.10.2026;01.10.2026;Lastschrift;x;-5,00;EUR;DE02120300000000202051;;;;Test\n",
    );
    const cbFile = { bytes: commerzbank, filename: "cb.csv" };
    await expect(zuordnung.importStatementFile(actor, cbFile, konto.id)).rejects.toThrow("gehört zum Konto");
    const csv = readBankCsv(commerzbank);
    if ("error" in csv) throw new Error(csv.error);
    const v = initialMapping(csv.records, null);
    const eingabe = zuordnung.csvZuordnungSchema.parse({ accountId: konto.id, headerRow: v.headerRow, mapping: v.mapping });
    await expect(zuordnung.importCsvZuordnung(actor, cbFile, eingabe)).rejects.toThrow("Haben kennt das Format dieser Datei");
    expect((await sql`select count(*)::int as n from bank_transactions`)[0]!.n).toBe(0);
  });

  it("bietet die Zuordnung wieder an, wenn mit der gespeicherten keine Zeile einen Umsatz ergibt", async () => {
    const konto = await account();
    const v = vorschlag();
    await zuordnung.importCsvZuordnung(actor, file, { accountId: konto.id, headerRow: v.headerRow, mapping: v.mapping });
    // Gleiche Kopfzeile, aber nur kaputte Zeilen
    const kaputt = new TextEncoder().encode(
      `${new TextDecoder("windows-1252").decode(fixture).split("\r\n").slice(0, 4).join("\r\n")}\r\nkein Datum;;;;;;;;;;;;;;;-1,00;;EUR\r\n`,
    );
    await expect(zuordnung.importStatementFile(actor, { bytes: kaputt, filename: "kaputt.csv" }, konto.id)).rejects.toThrow(bank.UnbekannteCsvError);
  });

  it("bestätigt bei gleicher Kopfzeile nur den zuvor gewählten CSV-Ausschnitt", async () => {
    const konto = await account();
    await bank.addExternalSource(actor, { accountId: konto.id, provider: "test-provider", externalAccountId: "bank", cutoverDate: "2026-10-01" });
    const csv = {
      filename: "luecke.csv",
      bytes: new TextEncoder().encode("TagX;TextX;BetragX\n2026-10-02;Nicht ausgewählt;-99,00\nTagX;TextX;BetragX\n2026-10-03;Ausgewählt;-10,00\n"),
    };
    const mapping: BankCsvMapping = {
      header: ["TagX", "TextX", "BetragX"],
      columns: { bookingDate: 0, purpose: 1, amount: 2 },
      amountFormat: "de",
    };
    const vorher = await zuordnung.importCsvZuordnung(actor, csv, { accountId: konto.id, headerRow: 2, mapping });
    expect(vorher).toMatchObject({ added: 0, abrufAusgelassen: { anzahl: 1, von: "2026-10-03", bis: "2026-10-03" } });
    const freigabe = vorher.abrufAusgelassen?.zuordnungBestaetigung;
    const geaendert = { ...csv, bytes: new TextEncoder().encode(new TextDecoder().decode(csv.bytes).replace("-10,00", "-11,00")) };
    await expect(zuordnung.importStatementFile(actor, geaendert, konto.id, "trotzdem", freigabe)).rejects.toThrow("Datei stimmt nicht überein");
    const bestaetigt = await zuordnung.importStatementFile(actor, csv, konto.id, "trotzdem", freigabe);
    expect(bestaetigt.added).toBe(1);
    expect(await sql`select amount from bank_transactions where bank_account_id = ${konto.id}`).toEqual([{ amount: -1000 }]);
  });

  it("bestätigt eine Stichtagsausnahme nur mit der beim ersten Import verwendeten Zuordnung", async () => {
    const konto = await account();
    await bank.addExternalSource(actor, { accountId: konto.id, provider: "test-provider", externalAccountId: "bank", cutoverDate: "2026-10-01" });
    const auszug = { filename: "luecke.csv", bytes: new TextEncoder().encode("TagX;TextX;BetragA;BetragB\n2026-10-02;Telekom;-10,00;-99,00\n") };
    const mapping = (amount: number): BankCsvMapping => ({
      header: ["TagX", "TextX", "BetragA", "BetragB"],
      columns: { bookingDate: 0, purpose: 1, amount },
      amountFormat: "de",
    });
    const speichern = (amount: number) => zuordnung.importCsvZuordnung(actor, auszug, { accountId: konto.id, headerRow: 0, mapping: mapping(amount) });
    const vorher = await speichern(2);
    const checksum = vorher.abrufAusgelassen?.zuordnungBestaetigung;
    expect(vorher).toMatchObject({ added: 0, abrufAusgelassen: { anzahl: 1, zuordnungBestaetigung: expect.stringMatching(/^0:[a-f0-9]{64}$/) } });
    await speichern(3);
    await expect(zuordnung.importStatementFile(actor, auszug, konto.id, "trotzdem", checksum)).rejects.toThrow("Spaltenzuordnung hat sich geändert");
    expect(await sql`select id from bank_transactions where bank_account_id=${konto.id}`).toEqual([]);
    await speichern(2);
    const results = await Promise.all([0, 1].map(() => zuordnung.importStatementFile(actor, auszug, konto.id, "trotzdem", checksum)));
    expect(results.map((result) => result.added).sort()).toEqual([0, 1]);
    expect(await sql`select amount from bank_transactions where bank_account_id=${konto.id}`).toEqual([{ amount: -1000 }]);
  });
  it("speichert die Vorlage für ING Business mit den Zweck-Spalten und liest den nächsten Export ohne Dialog (#2442)", async () => {
    const konto = await account();
    const datev = {
      bytes: new Uint8Array(readFileSync(new URL("../../../../../../packages/import/test-fixtures/ing-business/datev.csv", import.meta.url))),
      filename: "datev.csv",
    };
    await expect(zuordnung.importStatementFile(actor, datev, konto.id)).rejects.toThrow(bank.UnbekannteCsvError);
    const csv = readBankCsv(datev.bytes);
    if ("error" in csv) throw new Error(csv.error);
    const start = initialMapping(csv.records, null);
    const mapping = zuordnung.bankCsvMappingSchema.parse(start.mapping);
    expect(mapping.extraPurposeColumns).toHaveLength(13);
    expect(await zuordnung.importCsvZuordnung(actor, datev, { accountId: konto.id, headerRow: start.headerRow, mapping })).toMatchObject({ added: 1 });
    expect(((await sql`select csv_mapping from bank_accounts where id = ${konto.id}`)[0]!.csv_mapping as BankCsvMapping).extraPurposeColumns).toEqual(
      mapping.extraPurposeColumns,
    );
    expect(await zuordnung.importStatementFile(actor, { ...datev, filename: "datev-2.csv" }, konto.id)).toMatchObject({
      added: 0,
      skipped: 1,
      mitZuordnung: true,
    });
    expect((await sql`select purpose from bank_transactions`)[0]!.purpose).toMatch(/KAUFUMSATZ 27\.11\. Wuerzburg DEEUR 67,16 ARN7483/);
  });

  it("nimmt eine vor #2442 gespeicherte Zuordnung ohne die neuen Felder an und liest mit ihr wie vorher", async () => {
    const konto = await account();
    const { extraPurposeColumns: _, ...neu } = vorschlag().mapping;
    const alt = neu;
    expect(zuordnung.bankCsvMappingSchema.parse(alt).extraPurposeColumns).toBeUndefined();
    expect(zuordnung.bankCsvMappingSchema.safeParse({ ...alt, extraPurposeColumns: [3, 3] }).success).toBe(false);
    expect(zuordnung.bankCsvMappingSchema.safeParse({ ...alt, extraPurposeColumns: [1.5] }).success).toBe(false);
    await sql`update bank_accounts set csv_mapping = ${JSON.stringify(alt)}::jsonb where id = ${konto.id}`;
    expect(await zuordnung.importStatementFile(actor, file, konto.id)).toMatchObject({ added: 4, mitZuordnung: true, zuordnungGespeichert: false });
  });
  it("bestätigt eine Stichtagsausnahme nur mit denselben weiteren Zweck-Spalten (#2442)", async () => {
    const konto = await account();
    await bank.addExternalSource(actor, { accountId: konto.id, provider: "test-provider", externalAccountId: "bank", cutoverDate: "2026-10-01" });
    const auszug = { filename: "luecke.csv", bytes: new TextEncoder().encode("TagX;TextX;BetragX;Z2;Z3\n2026-10-02;Telekom;-10,00;eins;zwei\n") };
    const mapping = (extraPurposeColumns: number[]): BankCsvMapping => ({
      header: ["TagX", "TextX", "BetragX", "Z2", "Z3"],
      columns: { bookingDate: 0, purpose: 1, amount: 2 },
      amountFormat: "de",
      extraPurposeColumns,
    });
    const speichern = (extra: number[]) => zuordnung.importCsvZuordnung(actor, auszug, { accountId: konto.id, headerRow: 0, mapping: mapping(extra) });
    const checksum = (await speichern([3])).abrufAusgelassen?.zuordnungBestaetigung;
    await speichern([3, 4]);
    await expect(zuordnung.importStatementFile(actor, auszug, konto.id, "trotzdem", checksum)).rejects.toThrow("Spaltenzuordnung hat sich geändert");
  });
});
