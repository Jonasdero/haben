import { ACCOUNTS } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/**
 * Abschlags- und Schlussrechnungen in Fremdwährung (#516): ohne deutsche Umsatzsteuer und als Teilleistung bei
 * Soll-Versteuerung. Eine Anzahlung vor Leistung mit deutscher Umsatzsteuer bleibt gesperrt, weil ihre Steuer erst mit
 * der Zahlung entsteht und mit dem Kurs des Zahlungsmonats umzurechnen ist (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4,
 * § 16 Abs. 6 Satz 1 UStG).
 */
describe.skipIf(!testDatabaseUrl)("Abschlagsrechnungen in Fremdwährung (Postgres)", () => {
  let invoices: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let vat: typeof import("../umsatzsteuer/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let chId: string;

  const line = (unitPrice: number, taxRate: 1900 | 700 | 0 = 1900, quantity = 1000) => ({
    description: "Website für die Filiale Zürich",
    quantity,
    unit: "Std." as string,
    unitPrice,
    taxRate,
  });

  const draft = (overrides = {}) => ({
    contactId: chId,
    issueDate: "2026-10-02",
    serviceFrom: "2026-09-01",
    serviceTo: "2026-09-30",
    paymentTermDays: 14,
    format: "zugferd" as const,
    note: "",
    currency: "CHF",
    exchangeRate: "0,94",
    lines: [line(95_000)],
    ...overrides,
  });

  /** Nicht im Inland steuerbare Leistung an den Schweizer Kunden: keine deutsche Umsatzsteuer */
  const drittland = (overrides = {}) =>
    draft({ taxTreatment: "drittland" as const, exemptionReason: "Nicht im Inland steuerbare Leistung", lines: [line(95_000, 0)], ...overrides });

  async function bankEingang(date: string, amount: number, hash: string): Promise<string> {
    const [existing] = await sql<{ id: string }[]>`select id from bank_accounts where iban = 'DE89370400440532013000'`;
    const accountId =
      existing?.id ??
      (
        await sql<
          { id: string }[]
        >`insert into bank_accounts (name, iban, purpose) values ('Geschäftskonto', 'DE89370400440532013000', 'geschaeft') returning id`
      )[0]!.id;
    const [imp] = await sql<{ id: string }[]>`
      insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${accountId}, ${`${hash}.csv`}, ${hash.padEnd(64, "0")}, 'swan', 1, 0) returning id`;
    const [tx] = await sql<{ id: string }[]>`
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, dedup_hash)
      values (${accountId}, ${imp!.id}, ${date}, ${amount}, 'Zürich Digital AG', ${hash}) returning id`;
    return tx!.id;
  }

  async function saldo(account: string): Promise<number> {
    const [row] = await sql<{ amount: number }[]>`select coalesce(sum(debit - credit), 0)::int as amount from journal_lines where account = ${account}`;
    return row!.amount;
  }

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    bank = await import("../bank/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    vat = await import("../umsatzsteuer/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate seals, audit_log, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, exchange_rates, units, company cascade`;
    // Soll-Versteuerung: Nur dort entsteht die Steuer einer Teilleistung mit der Leistung statt mit der Zahlung
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank, versteuerung)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 'soll')`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "10001",
      name: "Zürich Digital AG",
      strasse: "Bahnhofstrasse 1",
      plz: "8001",
      ort: "Zürich",
      land: "CH",
      email: "einkauf@zuerich-digital.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: "zugferd",
    });
    chId = contact.id;
  });

  it("sperrt eine Anzahlung vor Leistung mit deutscher Umsatzsteuer", async () => {
    const abschlag = await invoices.createDraft(actor, draft({ variant: "abschlag" }));
    expect(await invoices.finalizeIssues(abschlag.id)).toContain(
      "Abschlagsrechnungen in Fremdwährung mit deutscher Umsatzsteuer gehen nur als Teilleistung; eine Anzahlung vor Leistung entsteht erst mit der Zahlung, und ihr Kurs steht beim Ausstellen noch nicht fest. Rechne in Euro ab oder teile die Leistung ab",
    );
    await expect(invoices.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand)).rejects.toThrow(/nur als Teilleistung/);
  });

  it("schreibt eine Teilleistung mit deutscher Umsatzsteuer fest", async () => {
    const teilleistung = await invoices.createDraft(actor, draft({ variant: "abschlag", advanceType: "teilleistung" }));
    expect(await invoices.finalizeIssues(teilleistung.id)).toEqual([]);
    const final = await invoices.finalizeInvoice(actor, teilleistung.id, kleinunternehmerStand);
    expect(final).toMatchObject({ variant: "abschlag", advanceType: "teilleistung", currency: "CHF", status: "final" });
    // Steuer in Euro mit dem Kurs des Leistungsmonats, wie bei jeder Rechnung in Fremdwährung
    expect(final.exchangeRate).toBe("0.940000");
    expect(final.tax).toBeGreaterThan(0);
  });

  it("schreibt einen Abschlag ohne deutsche Umsatzsteuer fest und zieht ihn in der Schlussrechnung ab", async () => {
    const abschlag = await invoices.createDraft(actor, drittland({ variant: "abschlag", lines: [line(30_000, 0)] }));
    expect(await invoices.finalizeIssues(abschlag.id)).toEqual([]);
    const finalAbschlag = await invoices.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand);
    expect(finalAbschlag).toMatchObject({ variant: "abschlag", currency: "CHF", tax: 0 });

    const schluss = await invoices.createDraft(actor, drittland({ variant: "schluss", deducts: [finalAbschlag.id] }));
    expect(await invoices.finalizeIssues(schluss.id)).toEqual([]);
    const final = await invoices.finalizeInvoice(actor, schluss.id, kleinunternehmerStand);
    // Die Leistung über 950,00 CHF netto minus 300,00 CHF Abschlag, in der Währung der Rechnung
    expect(final).toMatchObject({ variant: "schluss", currency: "CHF", tax: 0 });
    expect(await invoices.invoiceDocumentTotals(final.id)).toMatchObject({ net: 65_000, tax: 0 });
  });

  it("zieht keine Abschlagsrechnung einer anderen Währung ab", async () => {
    const eur = await invoices.createDraft(actor, drittland({ variant: "abschlag", currency: "EUR", exchangeRate: null, lines: [line(30_000, 0)] }));
    await invoices.finalizeInvoice(actor, eur.id, kleinunternehmerStand);
    await expect(invoices.createDraft(actor, drittland({ variant: "schluss", deducts: [eur.id] }))).rejects.toThrow(/anderen Währung/);
  });

  it("bleibt bei Ist-Versteuerung gesperrt, auch als Teilleistung", async () => {
    await sql`update company set versteuerung = 'ist'`;
    const teilleistung = await invoices.createDraft(actor, draft({ variant: "abschlag", advanceType: "teilleistung" }));
    expect(await invoices.finalizeIssues(teilleistung.id)).toContain(
      "Rechnungen in Fremdwährung mit deutscher Umsatzsteuer gehen nur bei Soll-Versteuerung; bei Ist-Versteuerung in Euro abrechnen",
    );
  });

  it("lässt als Kleinunternehmer den Abschlag in Fremdwährung zu", async () => {
    await sql`update company set kleinunternehmer = true`;
    const abschlag = await invoices.createDraft(actor, draft({ variant: "abschlag", taxTreatment: "kleinunternehmer", lines: [line(95_000, 0)] }));
    expect(await invoices.finalizeIssues(abschlag.id)).toEqual([]);
    expect(await invoices.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand)).toMatchObject({ currency: "CHF", tax: 0 });
  });

  it.each(["SKR03", "SKR04"] as const)(
    "%s: GmbH (deferred) bilanziert bezahlte Fremdwährungs-Anzahlung, löst sie bei der Schlussrechnung mit anderem Kurs auf und bucht Kursdifferenz",
    async (frame) => {
      await sql`update company set rechtsform = 'gmbh', kontenrahmen = ${frame}, versteuerung = 'soll'`;
      const accounts = ACCOUNTS[frame];

      // 1. Anzahlung vor Leistung: 300,00 CHF @ 0,94 = 319,15 € (31.915 Cent), ohne deutsche USt (Drittland)
      const abschlagDraft = await invoices.createDraft(
        actor,
        drittland({
          variant: "abschlag",
          advanceType: "anzahlung",
          issueDate: "2026-10-02",
          serviceFrom: null,
          serviceTo: null,
          exchangeRate: "0,94",
          lines: [line(30_000, 0)],
        }),
      );
      const abschlag = await invoices.finalizeInvoice(actor, abschlagDraft.id, kleinunternehmerStand);
      expect(abschlag).toMatchObject({ advanceAccounting: "deferred", currency: "CHF", gross: 31_915, tax: 0 });
      // Unbezahlte Anforderung bei GmbH erzeugt noch keine Journalbuchung
      expect(await sql`select id from journal_entries`).toEqual([]);

      // 2. Zahlung der Anzahlung am 10.10.2026: 319,15 € über Bank -> Erhaltene Anzahlungen, noch kein Erlös
      const anzahlungTx = await bankEingang("2026-10-10", 31_915, `anzahlung-${frame}`);
      await bank.allocate(actor, { kind: "invoice", transactionId: anzahlungTx, invoiceId: abschlag.id, amount: 31_915 });
      expect(await saldo(accounts.bank)).toBe(31_915);
      expect(await saldo(accounts.forderungen)).toBe(0);
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(-31_915);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(0);

      // 3. Schlussrechnung nach Leistung: 950,00 CHF @ 0,90 abzgl. 300,00 CHF = 650,00 CHF Rest -> 722,22 € (72.222 Cent)
      const schlussDraft = await invoices.createDraft(
        actor,
        drittland({
          variant: "schluss",
          issueDate: "2026-11-15",
          serviceFrom: "2026-11-01",
          serviceTo: "2026-11-15",
          exchangeRate: "0,90",
          deducts: [abschlag.id],
          lines: [line(95_000, 0)],
        }),
      );
      const schluss = await invoices.finalizeInvoice(actor, schlussDraft.id, kleinunternehmerStand);
      expect(schluss).toMatchObject({ advanceAccounting: "deferred", currency: "CHF", net: 72_222, tax: 0, gross: 72_222 });
      expect(await invoices.invoiceDocumentTotals(schluss.id)).toMatchObject({ net: 65_000, tax: 0, gross: 65_000 });

      // Auflösung der erhaltenen Anzahlungen + Schlussrest: Gesamterlös 319,15 € + 722,22 € = 1.041,37 € (104.137 Cent)
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(0);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(-104_137);
      expect(await saldo(accounts.forderungen)).toBe(72_222);

      // UStVA Kz 45: im Anzahlungsmonat Oktober 0, im Leistungsmonat November voller Euro-Erlös (104.137 Cent)
      expect((await vat.computeVatFigures({ year: 2026, month: 10 })).kz45).toBe(0);
      expect((await vat.computeVatFigures({ year: 2026, month: 11 })).kz45).toBe(104_137);

      // 4. Zahlung des Schlussrests mit Bank-Kursdifferenz: 720,00 € Eingang statt 722,22 € -> 2,22 € Kursaufwand
      const schlussTx = await bankEingang("2026-11-20", 72_000, `schluss-${frame}`);
      await bank.allocateWithRest(actor, { transactionId: schlussTx, target: { kind: "invoice", invoiceId: schluss.id }, rest: "kursdifferenz" });
      expect(await saldo(accounts.bank)).toBe(103_915);
      expect(await saldo(accounts.forderungen)).toBe(0);
      expect(await saldo(accounts.kursAufwand)).toBe(222);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(-104_137);
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(0);
      expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
    },
  );
});
