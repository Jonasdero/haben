import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today as heute } from "../../today.ts";

/*
 * Review #3122 (#3113): übernommene Eingangsbelege als Kleinunternehmer bzw. „ohne Vorsteuerabzug“ über die Fälle hinaus,
 * die der Pull Request prüft: Teilzahlung, Skonto, Gutschrift vom Lieferanten, zwei Steuersätze. Erwartet von Hand: ohne
 * Abzug zählt jeder Abfluss brutto in der Kategorie, gezahlte Vorsteuer 0, keine Minderung der Vorsteuer durch Skonto.
 */

function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  return new TextEncoder().encode(`${header + columns + rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n")}\n`);
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);

describe.skipIf(!testDatabaseUrl)("Review #3122: Vorsteuer übernommener Belege ohne Abzug (Postgres)", { timeout: 60_000 }, () => {
  let legacy: typeof import("./legacy-open.ts");
  let bank: typeof import("../bank/index.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let storage: typeof import("../../storage.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    legacy = await import("./legacy-open.ts");
    bank = await import("../bank/index.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    storage = await import("../../storage.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    // Mit dem Audit-Log: Die Übernahme liest den Kleinunternehmer-Verlauf daraus (#3124), sonst zählten Firmen früherer Tests
    await leeren(
      sql,
    )`truncate write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, document_amounts, documents,
      invoice_lines, invoices, lexoffice_voucher_files, lexoffice_vouchers, lexoffice_imports, contact_versions, contacts, company, seals, audit_log,
      audit_chain cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
    await sql`insert into lexoffice_imports (status, progress) values ('fertig', ${JSON.stringify({ phase: "fertig" })}::jsonb)`;
  });

  async function beleg(values: { type?: string; number: string; taxes: { rate: number; net: number; tax: number }[]; category?: string }) {
    const net = values.taxes.reduce((s, t) => s + t.net, 0);
    const tax = values.taxes.reduce((s, t) => s + t.tax, 0);
    const gross = net + tax;
    const [row] = await sql`insert into lexoffice_vouchers (source, lexoffice_id, import_id, type, direction, number, date, due_date, status,
        contact_name, net, tax, gross, taxes, categories, payment, raw)
      values ('lexoffice', ${crypto.randomUUID()}, (select id from lexoffice_imports limit 1), ${values.type ?? "purchaseinvoice"}, 'ausgabe',
        ${values.number}, '2026-09-25', '2026-09-25', 'open', 'Bürobedarf Schmidt KG', ${net}, ${tax}, ${gross},
        ${JSON.stringify(values.taxes)}::jsonb,
        ${JSON.stringify(values.taxes.map((t) => ({ categoryId: "x", name: values.category ?? "Bürobedarf", ...t })))}::jsonb,
        ${JSON.stringify({ status: "openRevenue", openAmount: Math.abs(gross), paidDate: null, items: [] })}::jsonb,
        ${JSON.stringify({ address: { name: "Bürobedarf Schmidt KG" } })}::jsonb)
      returning id`;
    const sha = await storage.storeFile(new Uint8Array([...JPEG, ...new TextEncoder().encode(values.number)]));
    await sql`insert into lexoffice_voucher_files (voucher_id, role, filename, mime_type, sha256, size)
      values (${row!.id}, 'anhang', ${`${values.number}.jpg`}, 'image/jpeg', ${sha}, 10)`;
    expect(await legacy.takeOverAll(actor)).toEqual([{ number: values.number }]);
    const [doc] = await sql`select id from documents where lexoffice_voucher_id = ${row!.id}`;
    return doc!.id as string;
  }

  async function zahlung(datum: string, betrag: string) {
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([
          [
            datum,
            datum,
            "Gebucht",
            "Testfirma",
            "Bürobedarf Schmidt KG",
            `Zahlung ${datum} ${betrag}`,
            "Ausgang",
            "DE02100100100006820101",
            betrag,
            "",
            "",
            "",
          ],
        ]),
        filename: `${datum}-${betrag}.csv`,
      },
      null,
    );
    const [tx] = await sql`select id, amount from bank_transactions order by created_at desc limit 1`;
    return { id: tx!.id as string, amount: Number(tx!.amount) };
  }

  async function euer() {
    const zeilen = await reports.euerForYear(2026);
    const zeile = (key: string) => [...zeilen.einnahmen, ...zeilen.ausgaben].find((l) => l.key === key)?.amount ?? 0;
    return { vorsteuer: zeile("vorsteuer"), buero: zeile("ausgabe:buero"), gewinn: zeilen.gewinn };
  }

  async function ohneAbweichung() {
    const e = await abgleich.euerAbgleich(2026);
    expect(e.hinweise).toEqual([]);
    expect(abgleich.abweichungen(e.zeilen)).toEqual([]);
    expect(abgleich.abweichungen((await abgleich.abgleichJahr(2026, heute())).zeilen)).toEqual([]);
  }

  const FAELLE = [
    { fall: "Kleinunternehmer", firma: { kleinunternehmer: true } },
    { fall: "ohne Vorsteuerabzug", firma: { ohne_vorsteuerabzug: true } },
  ] as const;

  describe.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)("%s, %s", (kontenrahmen, versteuerung) => {
    beforeEach(async () => {
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
    });

    it.each(FAELLE)("$fall: zwei Teilzahlungen zählen je brutto in der Kategorie, keine gezahlte Vorsteuer", async ({ firma }) => {
      await sql`update company set ${sql(firma)}`;
      const id = await beleg({ number: "T-1", taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }] });
      const a = await zahlung("30.09.26", "-50,00");
      await bank.allocate(actor, { kind: "document", transactionId: a.id, documentId: id, amount: -5_000 });
      const b = await zahlung("15.10.26", "-69,00");
      await bank.allocate(actor, { kind: "document", transactionId: b.id, documentId: id, amount: -6_900 });
      expect(await euer()).toEqual({ vorsteuer: 0, buero: 11_900, gewinn: -11_900 });
      await ohneAbweichung();
    });

    it.each(FAELLE)("$fall: Skonto mindert keine Vorsteuer, der Abfluss zählt brutto in der Kategorie", async ({ firma }) => {
      await sql`update company set ${sql(firma)}`;
      const id = await beleg({ number: "S-1", taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }] });
      const a = await zahlung("30.09.26", "-116,62");
      await bank.allocate(actor, { kind: "document", transactionId: a.id, documentId: id, amount: -11_662 });
      await bank.writeOff(actor, { kind: "skontoErhalten", documentId: id, date: "2026-09-30" });
      // Keine Zeile auf einem Vorsteuerkonto in der Ausbuchung
      const vorsteuerZeilen = await sql`select l.account from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.source_type = 'ausbuchung' and l.account in ('1576', '1571', '1406', '1401')`;
      expect(vorsteuerZeilen).toEqual([]);
      expect((await figures.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(0);
      expect(await euer()).toEqual({ vorsteuer: 0, buero: 11_662, gewinn: -11_662 });
      await ohneAbweichung();
    });

    it.each(FAELLE)("$fall: Gutschrift vom Lieferanten, die Erstattung mindert die Kategorie brutto", async ({ firma }) => {
      await sql`update company set ${sql(firma)}`;
      const id = await beleg({ type: "purchasecreditnote", number: "GS-1", taxes: [{ rate: 1900, net: -5_000, tax: -950 }] });
      const [doc] = await sql`select note, vorsteuer_abzug from documents where id = ${id}`;
      expect(doc).toEqual({ note: "Gutschrift aus Lexoffice übernommen.", vorsteuer_abzug: false });
      const a = await zahlung("30.09.26", "59,50");
      await bank.allocate(actor, { kind: "document", transactionId: a.id, documentId: id, amount: 5_950 });
      expect(await euer()).toEqual({ vorsteuer: 0, buero: -5_950, gewinn: 5_950 });
      await ohneAbweichung();
    });

    it.each(FAELLE)("$fall: zwei Steuersätze, beide ohne Abzug", async ({ firma }) => {
      await sql`update company set ${sql(firma)}`;
      const id = await beleg({
        number: "M-1",
        taxes: [
          { rate: 1900, net: 10_000, tax: 1_900 },
          { rate: 700, net: 5_000, tax: 350 },
        ],
      });
      expect(await sql`select tax_rate, vorsteuer_anteil from document_amounts where document_id = ${id} order by tax_rate desc`).toEqual([
        { tax_rate: 1900, vorsteuer_anteil: 0 },
        { tax_rate: 700, vorsteuer_anteil: 0 },
      ]);
      const a = await zahlung("30.09.26", "-172,50");
      await bank.allocate(actor, { kind: "document", transactionId: a.id, documentId: id, amount: -17_250 });
      expect(await euer()).toEqual({ vorsteuer: 0, buero: 17_250, gewinn: -17_250 });
      await ohneAbweichung();
    });
  });

  it.each(FAELLE)("$fall: Bewirtung in krummen Teilzahlungen, 70 % des Bruttos abziehbar, keine Vorsteuer", async ({ firma }) => {
    await sql`update company set ${sql(firma)}`;
    const id = await beleg({ number: "BW-1", taxes: [{ rate: 1900, net: 5_001, tax: 950 }], category: "Bewirtung" });
    const a = await zahlung("30.09.26", "-33,33");
    await bank.allocate(actor, { kind: "document", transactionId: a.id, documentId: id, amount: -3_333 });
    const b = await zahlung("15.10.26", "-26,18");
    await bank.allocate(actor, { kind: "document", transactionId: b.id, documentId: id, amount: -2_618 });
    const zeilen = await reports.euerForYear(2026);
    const zeile = (key: string) => [...zeilen.einnahmen, ...zeilen.ausgaben].find((l) => l.key === key)?.amount ?? 0;
    // 59,51 € brutto: 70 % = 41,66 € abziehbar (gerundet), 17,85 € nicht abziehbar (§ 4 Abs. 5 Nr. 2 EStG)
    expect([zeile("vorsteuer"), zeile("ausgabe:bewirtung") + zeilen.bewirtungNichtAbziehbar, zeilen.gewinn]).toEqual([0, 5_951, -zeile("ausgabe:bewirtung")]);
    await ohneAbweichung();
  });

  it("bei eingeschalteten Betrieben gilt der Rückfall-Betrieb: ein übernommener Beleg ohne KOST1 zieht keine Vorsteuer", async () => {
    await sql`update company set mehrere_betriebe = true`;
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'test-user', true)`;
      await tx`insert into betriebe (name, einkunftsart, is_fallback, ohne_vorsteuerabzug, created_by)
        values ('Lehrtätigkeit', 'selbstaendig', true, true, 'test-user')`;
    });
    const id = await beleg({ number: "B-1", taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }] });
    expect(await sql`select vorsteuer_abzug, vorsteuer_anteil from documents where id = ${id}`).toEqual([{ vorsteuer_abzug: false, vorsteuer_anteil: 0 }]);
    expect(await sql`select vorsteuer_anteil from document_amounts where document_id = ${id}`).toEqual([{ vorsteuer_anteil: 0 }]);
  });

  it("Gegenprobe voller Abzug: Skonto mindert die Vorsteuer um 0,38 € wie bisher", async () => {
    const id = await beleg({ number: "S-V", taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }] });
    const a = await zahlung("30.09.26", "-116,62");
    await bank.allocate(actor, { kind: "document", transactionId: a.id, documentId: id, amount: -11_662 });
    await bank.writeOff(actor, { kind: "skontoErhalten", documentId: id, date: "2026-09-30" });
    expect((await figures.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(-38);
    expect(await euer()).toEqual({ vorsteuer: 1_862, buero: 9_800, gewinn: -11_662 });
    await ohneAbweichung();
  });
});
