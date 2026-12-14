import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfOf } from "../../test-erzeugtes-pdf.ts";

/**
 * Angebote in Fremdwährung (#2063, aus #516): Währung am Angebot ohne Kurs, Beträge in dieser Währung, Übernahme in die
 * Rechnung. Ein Zahlungsplan mit Abschlägen geht in Fremdwährung nur ohne deutsche Umsatzsteuer (#516).
 */
describe.skipIf(!testDatabaseUrl)("Angebote in Fremdwährung (Postgres)", () => {
  let quotes: typeof import("./quotes.ts");
  let invoices: typeof import("./index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let contactId: string;

  const line = (unitPrice: number, taxRate: 1900 | 700 | 0 = 1900, quantity = 1000) => ({
    description: "Website für die Filiale Zürich",
    quantity,
    unit: "Psch." as const,
    unitPrice,
    taxRate,
  });

  const draft = (overrides = {}) => ({
    contactId,
    issueDate: "2026-10-01",
    validUntil: "2026-10-31",
    serviceFrom: "2026-11-01",
    serviceTo: "2026-11-30",
    note: "",
    currency: "CHF",
    lines: [line(480_000)],
    ...overrides,
  });

  beforeAll(async () => {
    sql = await setupTestDb();
    quotes = await import("./quotes.ts");
    invoices = await import("./index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    stammdaten = await import("../stammdaten/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate mail_log, quote_lines, quotes, quote_number_counters, contact_versions, contacts, company cascade`;
    // Soll-Versteuerung: Mit deutscher Umsatzsteuer geht Fremdwährung nur dort (#109, Abschn. 16.4 UStAE)
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days, versteuerung)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 21, 'soll')`;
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
    contactId = contact.id;
  });

  it("schreibt ein Angebot in CHF fest, die Beträge stehen in CHF", async () => {
    const created = await invoices.createQuoteDraft(actor, draft());
    expect(created).toMatchObject({ currency: "CHF", net: 480_000, tax: 91_200, gross: 571_200 });
    const final = await quotes.finalizeQuote(actor, created.id);
    expect(final).toMatchObject({ currency: "CHF", number: "AN-2026-001", net: 480_000, tax: 91_200, gross: 571_200 });
    expect((await pdfOf(final)).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await invoices.listQuotes("2026-10-05")).find((q) => q.id === final.id)).toMatchObject({ currency: "CHF", gross: 571_200 });
  });

  it("übernimmt die Währung in den Rechnungsentwurf, ohne Kurs", async () => {
    const quote = await quotes.finalizeQuote(actor, (await invoices.createQuoteDraft(actor, draft())).id);
    const invoice = await quotes.quoteToInvoice(actor, quote.id, "2026-10-20");
    // Den Kurs bestimmt die Rechnung nach dem Monat der Leistung; das Angebot trägt keinen. Bis er feststeht, sind die
    // Euro-Summen der Rechnung 0 wie bei jedem Entwurf in Fremdwährung; die Positionen stehen in CHF.
    expect(invoice).toMatchObject({ currency: "CHF", exchangeRate: null, net: 0, gross: 0 });
    const { lines } = (await invoices.getInvoice(invoice.id))!;
    expect(lines.map((l) => l.unitPrice)).toEqual([480_000]);
    expect((await invoices.getQuote(quote.id))!.quote).toMatchObject({ currency: "CHF" });
  });

  it("nennt die Rechnung zum Angebot in der Währung des Angebots", async () => {
    await stammdaten.storeExchangeRates(actor, [{ currency: "CHF", month: "2026-11", rate: "0.94" }], "bmf");
    const quote = await quotes.finalizeQuote(actor, (await invoices.createQuoteDraft(actor, draft())).id);
    const invoice = await quotes.quoteToInvoice(actor, quote.id, "2026-10-20");
    // Gebucht wird in Euro: 480.000,00 CHF → 510.638 € und 91.200,00 CHF Steuer → 97.021 €, je Satz gerundet
    expect(invoice).toMatchObject({ currency: "CHF", exchangeRate: "0.940000", net: 510_638, tax: 97_021, gross: 607_659 });
    // Die Seite des Angebots zeigt den Betrag in der Währung des Angebots
    expect((await invoices.getQuote(quote.id))!.billing[0]!.gross).toBe(571_200);
  });

  it("legt aus dem Angebot einen Abschlag an; als Anzahlung mit deutscher Steuer bleibt er gesperrt", async () => {
    const quote = await quotes.finalizeQuote(actor, (await invoices.createQuoteDraft(actor, draft())).id);
    const abschlag = await quotes.quoteToInvoice(actor, quote.id, "2026-10-20", "abschlag");
    expect(abschlag).toMatchObject({ variant: "abschlag", advanceType: "anzahlung", currency: "CHF" });
    expect(await invoices.finalizeIssues(abschlag.id)).toContain(
      "Abschlagsrechnungen in Fremdwährung mit deutscher Umsatzsteuer gehen nur als Teilleistung; eine Anzahlung vor Leistung entsteht erst mit der Zahlung, und ihr Kurs steht beim Ausstellen noch nicht fest. Rechne in Euro ab oder teile die Leistung ab",
    );
    // Über alles geht es weiterhin
    expect((await quotes.quoteToInvoice(actor, quote.id, "2026-10-20")).currency).toBe("CHF");
  });

  it("nimmt einen Zahlungsplan in Fremdwährung nur ohne deutsche Umsatzsteuer an", async () => {
    const plan = [
      { label: "Anzahlung", share: { kind: "prozent" as const, value: 3000 }, due: "Auftragserteilung" },
      { label: "Schlussrechnung", share: { kind: "rest" as const }, due: "Abnahme" },
    ];
    await expect(invoices.createQuoteDraft(actor, draft({ paymentPlan: plan }))).rejects.toThrow(
      /Zahlungsplan mit Abschlägen gibt es in Fremdwährung nur ohne deutsche Umsatzsteuer/,
    );
    // In Euro bleibt der Plan möglich, in Fremdwährung ohne deutsche Steuer auch
    expect(await invoices.createQuoteDraft(actor, draft({ currency: "EUR", paymentPlan: plan }))).toMatchObject({ currency: "EUR" });
    expect(await invoices.createQuoteDraft(actor, draft({ taxTreatment: "drittland", lines: [line(480_000, 0)], paymentPlan: plan }))).toMatchObject({
      currency: "CHF",
    });
  });

  it("ist bei Ist-Versteuerung mit deutscher Umsatzsteuer gesperrt, ohne deutsche Steuer erlaubt", async () => {
    await sql`update company set versteuerung = 'ist'`;
    const withVat = await invoices.createQuoteDraft(actor, draft());
    expect(await quotes.quoteIssues(withVat.id)).toContain(
      "Angebote in Fremdwährung mit deutscher Umsatzsteuer gehen nur bei Soll-Versteuerung; bei Ist-Versteuerung in Euro anbieten",
    );
    await expect(quotes.finalizeQuote(actor, withVat.id)).rejects.toThrow(/Ist-Versteuerung/);

    const abroad = await invoices.createQuoteDraft(
      actor,
      draft({ lines: [line(480_000, 0)], taxTreatment: "drittland", exemptionReason: "Nicht im Inland steuerbare Leistung" }),
    );
    expect((await quotes.quoteIssues(abroad.id)).filter((issue) => /Fremdwährung/.test(issue))).toEqual([]);
    expect((await quotes.finalizeQuote(actor, abroad.id)).currency).toBe("CHF");
  });

  it("gibt der Rechnung aus einem Angebot in Fremdwährung kein Skonto", async () => {
    // Skonto erkennt der Bankabgleich am Euro-Betrag; in Fremdwährung gibt es ihn nicht (#516)
    await sql`update company set skonto = '[{"days": 10, "percent": 200}]'::jsonb`;
    try {
      const quote = await quotes.finalizeQuote(actor, (await invoices.createQuoteDraft(actor, draft())).id);
      expect((await quotes.quoteToInvoice(actor, quote.id, "2026-10-20")).skonto).toEqual([]);
      // In Euro bleibt der Standard aus den Firmendaten
      const euro = await quotes.finalizeQuote(actor, (await invoices.createQuoteDraft(actor, draft({ currency: "EUR" }))).id);
      expect((await quotes.quoteToInvoice(actor, euro.id, "2026-10-20")).skonto).toEqual([{ days: 10, percent: 200 }]);
    } finally {
      await sql`update company set skonto = '[]'::jsonb`;
    }
  });

  it("prüft den Zahlungsplan nur an den Positionen, die zur Summe zählen", async () => {
    const plan = [
      { label: "Anzahlung", share: { kind: "prozent" as const, value: 3000 }, due: "Auftragserteilung" },
      { label: "Schlussrechnung", share: { kind: "rest" as const }, due: "Abnahme" },
    ];
    // Die Summe steht in 0 %, nur eine optionale Position trägt 19 %: Aus der Summe entsteht keine Anzahlung mit deutscher
    // Umsatzsteuer, der Plan geht (#516)
    const created = await invoices.createQuoteDraft(
      actor,
      draft({ lines: [line(480_000, 0), { ...line(100_000), kind: "optional" as const }], paymentPlan: plan }),
    );
    expect((await quotes.quoteIssues(created.id)).filter((issue) => /Zahlungsplan/.test(issue))).toEqual([]);
  });

  it("Kopieren behält die Währung", async () => {
    const quote = await quotes.finalizeQuote(actor, (await invoices.createQuoteDraft(actor, draft())).id);
    const copy = await quotes.copyQuote(actor, quote.id, "2026-10-05");
    expect(copy).toMatchObject({ currency: "CHF", status: "draft", number: null });
  });
});
