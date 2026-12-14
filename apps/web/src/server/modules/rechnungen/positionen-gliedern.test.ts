import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseEInvoiceXml } from "@haben/dokumente";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { pdfOf } from "../../test-erzeugtes-pdf.ts";

const hasPoppler = spawnSync("pdftotext", ["-v"]).status === 0;

/** Text eines PDFs mit pdftotext (poppler-utils), Leerraum zusammengefasst; null nur ohne das Werkzeug, Fehler sonst sichtbar */
function pdfText(pdf: Uint8Array): string | null {
  if (!hasPoppler) return null;
  const dir = mkdtempSync(join(tmpdir(), "haben-gliedern-"));
  try {
    writeFileSync(join(dir, "beleg.pdf"), pdf);
    return execFileSync("pdftotext", [join(dir, "beleg.pdf"), "-"], { encoding: "utf8" }).replace(/[\s\u00a0\u202f]+/g, " ");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Überschrift, Zwischensumme und ausgeblendeter Preis je Position (#2084): auf allen Wegen gespeichert; Summen und Buchung
// bleiben, wie sie ohne die Angaben wären, die E-Rechnung bündelt die Positionen ohne Preis zu einer Pauschale
describe.skipIf(!testDatabaseUrl)("Positionen gliedern (Postgres, #2084)", () => {
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let recurring: typeof import("./recurring.ts");
  let orderDocuments: typeof import("./order-documents.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    recurring = await import("./recurring.ts");
    orderDocuments = await import("./order-documents.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    // Siegel und Audit-Log mit, sonst meldet die Integritätsprüfung die geleerten Belege der vorigen Tests
    await leeren(sql)`truncate seals, audit_log, audit_chain, recurring_invoices, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "10001",
      name: "Beispiel GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "kunde@example.com",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    contactId = contact.id;
  });

  // Ein Paket aus drei Positionen ohne Preis mit Zwischensumme, dazu eine Zusatzleistung mit Preis
  const konzept = {
    description: "Konzept",
    quantity: 1000,
    unit: "Psch." as const,
    unitPrice: 80_000,
    taxRate: 1900 as const,
    heading: "Paket Website",
    hidePrice: true,
  };
  const gestaltung = { description: "Gestaltung", quantity: 1000, unit: "Psch." as const, unitPrice: 120_000, taxRate: 1900 as const, hidePrice: true };
  const umsetzung = {
    description: "Umsetzung",
    quantity: 1000,
    unit: "Psch." as const,
    unitPrice: 100_000,
    taxRate: 1900 as const,
    hidePrice: true,
    subtotalAfter: true,
  };
  const schulung = { description: "Schulung", quantity: 5000, unit: "Std." as const, unitPrice: 9_000, taxRate: 1900 as const, heading: "Zusätzlich" };
  const paket = [konzept, gestaltung, umsetzung, schulung];
  const gespeichert = [
    { heading: "Paket Website", subtotal_after: false, hide_price: true },
    { heading: "", subtotal_after: false, hide_price: true },
    { heading: "", subtotal_after: true, hide_price: true },
    { heading: "Zusätzlich", subtotal_after: false, hide_price: false },
  ];
  const gliederung = async (table: "invoice_lines" | "quote_lines", column: "invoice_id" | "quote_id", id: string) =>
    (await sql`select heading, subtotal_after, hide_price from ${sql(table)} where ${sql(column)} = ${id} order by position`).map((r) => ({ ...r }));
  const entwurf = (lines: object[]) =>
    invoices.createDraft(actor, {
      contactId,
      issueDate: "2026-11-02",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: lines as never,
    });
  /** Teile, die das Blatt zeigen muss, und der ausgeblendete Einzelpreis, den es nicht zeigen darf */
  const blattStimmt = (pdf: Uint8Array | null | undefined) => {
    expect(pdf).toBeTruthy();
    const text = pdfText(pdf!);
    if (text === null) return;
    expect(text).toContain("Paket Website");
    expect(text).toContain("Zusätzlich");
    expect(text).toContain("Zwischensumme 3.000,00 €");
    expect(text).not.toContain("1.200,00 €");
    expect(text).toContain("450,00 €");
  };

  it("die festgeschriebene Rechnung zeigt die Gliederung im PDF, das XML eine Pauschale; Storno und Kopie behalten sie", async () => {
    const rechnung = await invoices.finalizeInvoice(actor, (await entwurf(paket)).id, kleinunternehmerStand);
    expect(await gliederung("invoice_lines", "invoice_id", rechnung.id)).toEqual(gespeichert);
    blattStimmt(await pdfOf(rechnung));
    // E-Rechnung: die drei Positionen ohne Preis als eine Pauschale, benannt nach der Überschrift, kein Einzelpreis
    expect(rechnung.xml).not.toMatch(/>(800|1200|1000)\.00</);
    const ohne = await invoices.finalizeInvoice(
      actor,
      (await entwurf(paket.map(({ description, quantity, unit, unitPrice, taxRate }) => ({ description, quantity, unit, unitPrice, taxRate })))).id,
      kleinunternehmerStand,
    );
    const { lines: positionen, ...xmlSummen } = parseEInvoiceXml(rechnung.xml!);
    expect(positionen.map(({ description, quantity, unitCode, net }) => ({ description, quantity, unitCode, net }))).toEqual([
      { description: "Paket Website", quantity: 1000, unitCode: "LS", net: 300_000 },
      { description: "Schulung", quantity: 5000, unitCode: "HUR", net: 45_000 },
    ]);
    // Bis auf die Nummer dieselben Summen und Steuern wie dieselbe Rechnung ohne Gliederung
    const { lines: _einzeln, ...ohneSummen } = parseEInvoiceXml(ohne.xml!.replaceAll(ohne.number!, rechnung.number!));
    expect(xmlSummen).toEqual(ohneSummen);
    // Summen, Steuer je Satz und Buchung wie ohne Gliederung
    const summen = async (id: string) => ({
      rechnung: (await sql`select net, tax, gross from invoices where id = ${id}`).map((r) => ({ ...r })),
      steuer: (await sql`select rate, base, tax from invoice_taxes where invoice_id = ${id} order by rate`).map((r) => ({ ...r })),
      buchung: (
        await sql`select l.account, l.debit, l.credit, l.tax_code from journal_lines l join journal_entries e on e.id = l.entry_id
          where e.source_type = 'invoice' and e.source_id = ${id} order by l.account, l.debit, l.credit`
      ).map((r) => ({ ...r })),
    });
    const mit = await summen(rechnung.id);
    expect(mit.buchung.length).toBeGreaterThan(0);
    expect(mit).toEqual(await summen(ohne.id));

    // Der Lieferschein zeigt die Überschriften, aber keine Zwischensumme: Er hat keine Preise
    const lieferschein = pdfText((await orderDocuments.deliveryNotePdf(rechnung.id)).pdf);
    if (lieferschein !== null) {
      expect(lieferschein).toContain("Paket Website");
      expect(lieferschein).toContain("Zusätzlich");
      expect(lieferschein).not.toContain("Zwischensumme");
    }

    const storno = await invoices.cancelInvoice(actor, rechnung.id, "2026-11-03");
    expect(await gliederung("invoice_lines", "invoice_id", storno.id)).toEqual(gespeichert);
    const kopie = await invoices.copyInvoice(actor, rechnung.id, "2026-12-01");
    expect(await gliederung("invoice_lines", "invoice_id", kopie.id)).toEqual(gespeichert);
    // Rechnung und Storno sind versiegelt, mit der Gliederung; die Prüfung findet nichts
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
  }, 60_000);

  it("die Rechnungskorrektur übernimmt die Gliederung", async () => {
    const rechnung = await invoices.finalizeInvoice(actor, (await entwurf(paket)).id, kleinunternehmerStand);
    const korrektur = await invoices.createCorrection(actor, rechnung.id, "2026-11-03");
    expect(await gliederung("invoice_lines", "invoice_id", korrektur.id)).toEqual(gespeichert);
  }, 60_000);

  it("Angebot: PDF mit Gliederung; Kopie und Rechnung aus dem Angebot behalten sie", async () => {
    const angebotsEntwurf = await invoices.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-11-02",
      validUntil: "2026-11-30",
      serviceFrom: null,
      serviceTo: null,
      intro: "",
      note: "",
      lines: paket as never,
    });
    const angebot = await quotes.finalizeQuote(actor, angebotsEntwurf.id);
    expect(await gliederung("quote_lines", "quote_id", angebot.id)).toEqual(gespeichert);
    blattStimmt((await quotes.loadQuotePdf(angebot.id))?.pdf);
    // Angebot und Rechnung sind versiegelt (0353); die Gliederung gehört zum Siegel, die Prüfung findet nichts
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);

    const kopie = await quotes.copyQuote(actor, angebot.id, "2026-12-01");
    expect(await gliederung("quote_lines", "quote_id", kopie.id)).toEqual(gespeichert);
    await invoices.setQuoteDecision(actor, angebot.id, "angenommen");
    const ausAngebot = await quotes.quoteToInvoice(actor, angebot.id, "2026-12-01");
    expect(await gliederung("invoice_lines", "invoice_id", ausAngebot.id)).toEqual(gespeichert);
  }, 60_000);

  it("Auswahl des Kunden: Überschrift und Zwischensumme einer nicht gewählten Position gehen an ihren Abschnitt bzw. Block", async () => {
    // Pos. 1 trägt die Überschrift und wird durch ihre Alternative 2 ersetzt; die optionale Pos. 4 mit der Zwischensumme nimmt der Kunde nicht
    const angebotsEntwurf = await invoices.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-11-02",
      validUntil: "2026-11-30",
      serviceFrom: null,
      serviceTo: null,
      intro: "",
      note: "",
      lines: [
        { ...konzept, hidePrice: false },
        { ...konzept, description: "Konzept mit Workshop", heading: "", hidePrice: false, kind: "alternative" },
        { ...gestaltung, hidePrice: false },
        { ...umsetzung, hidePrice: false, kind: "optional" },
        schulung,
      ] as never,
    });
    const angebot = await quotes.finalizeQuote(actor, angebotsEntwurf.id);
    await invoices.setQuoteDecision(actor, angebot.id, "angenommen", [2]);
    const ausAngebot = await quotes.quoteToInvoice(actor, angebot.id, "2026-12-01");
    const zeilen = await sql`select description, heading, subtotal_after from invoice_lines where invoice_id = ${ausAngebot.id} order by position`;
    expect(zeilen.map((r) => ({ ...r }))).toEqual([
      { description: "Konzept mit Workshop", heading: "Paket Website", subtotal_after: false },
      { description: "Gestaltung", heading: "", subtotal_after: true },
      { description: "Schulung", heading: "Zusätzlich", subtotal_after: false },
    ]);
  }, 60_000);

  it("Auswahl des Kunden: die gewählte Alternative übernimmt die Zwischensumme ihrer Hauptposition", async () => {
    const angebotsEntwurf = await invoices.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-11-02",
      validUntil: "2026-11-30",
      serviceFrom: null,
      serviceTo: null,
      intro: "",
      note: "",
      lines: [
        { ...konzept, hidePrice: false },
        { ...gestaltung, hidePrice: false, subtotalAfter: true },
        { ...gestaltung, description: "Gestaltung mit Logo", hidePrice: false, kind: "alternative" },
        schulung,
      ] as never,
    });
    const angebot = await quotes.finalizeQuote(actor, angebotsEntwurf.id);
    await invoices.setQuoteDecision(actor, angebot.id, "angenommen", [3]);
    const ausAngebot = await quotes.quoteToInvoice(actor, angebot.id, "2026-12-01");
    const zeilen = await sql`select description, subtotal_after from invoice_lines where invoice_id = ${ausAngebot.id} order by position`;
    expect(zeilen.map((r) => ({ ...r }))).toEqual([
      { description: "Konzept", subtotal_after: false },
      { description: "Gestaltung mit Logo", subtotal_after: true },
      { description: "Schulung", subtotal_after: false },
    ]);
  }, 60_000);

  it("die wiederkehrende Rechnung gibt die Gliederung an jede Rechnung weiter", async () => {
    await recurring.createRecurring(actor, {
      name: "Paket Beispiel GmbH",
      active: true,
      contactId,
      format: "zugferd",
      paymentTermDays: 14,
      note: "",
      taxTreatment: "regulaer",
      exemptionReason: "",
      lines: paket,
      recurrence: "P1Y" as const,
      nextDate: "2026-11-02",
      endDate: null,
      servicePeriod: "laufend",
      mode: "entwurf",
    });
    expect((await recurring.runDueRecurring("2026-11-02", kleinunternehmerStand)).created).toBe(1);
    const [erzeugt] = await sql`select id from invoices`;
    expect(await gliederung("invoice_lines", "invoice_id", erzeugt!.id)).toEqual(gespeichert);
  }, 60_000);

  it("die wiederkehrende Rechnung setzt Platzhalter auch in der Überschrift ein", async () => {
    await recurring.createRecurring(actor, {
      name: "Wartung Beispiel GmbH",
      active: true,
      contactId,
      format: "zugferd",
      paymentTermDays: 14,
      note: "",
      taxTreatment: "regulaer",
      exemptionReason: "",
      lines: [{ ...schulung, heading: "Wartung {jahr}" }],
      recurrence: "P1Y" as const,
      nextDate: "2026-11-02",
      endDate: null,
      servicePeriod: "laufend",
      mode: "entwurf",
    });
    expect((await recurring.runDueRecurring("2026-11-02", kleinunternehmerStand)).created).toBe(1);
    const [zeile] = await sql`select heading from invoice_lines`;
    expect(zeile!.heading).toBe("Wartung 2026");
  }, 60_000);
});
