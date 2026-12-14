import { execFileSync } from "node:child_process";
import { parseEInvoiceXml } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { pdfOf } from "../../test-erzeugtes-pdf.ts";

/*
 * Eigener Satz unter der Summe aus den Firmendaten (#1211): Zahlungssatz der Rechnung und Schlusssatz des Angebots mit den
 * Belegplatzhaltern (#1334), in Vorschau, Entwurfs-PDF und beim Festschreiben. Nur auf Belegen in Deutsch. Daten erfunden.
 */
describe.skipIf(!testDatabaseUrl)("Eigener Satz unter der Summe (Postgres, #1211)", () => {
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let preview: typeof import("./document-preview.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const actor = "test-user";
  const zahlungssatz = "Bitte zahle {betrag} bis zum {faellig} auf {iban}, Zweck {nummer}.";
  const schlusssatz = "Gilt bis {gueltig}. Wir freuen uns auf deinen Auftrag.";

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    preview = await import("./document-preview.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate mail_log, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days,
                zahlungssatz, schlusssatz_angebot)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14, ${zahlungssatz}, ${schlusssatz})`;
    contactId = (
      await contacts.createContact(actor, {
        kundennummer: "10001",
        name: "Nordwerk Software GmbH",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "kunde@example.com",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  });

  const zeile = { description: "Wartung", quantity: 1000, unit: "Psch." as const, unitPrice: 10_000, taxRate: 1900 as const };
  const textOf = (pdf: Uint8Array) => execFileSync("pdftotext", ["-", "-"], { input: pdf, encoding: "utf8" }).replace(/\s+/g, " ");
  const rechnungsEntwurf = (language: "de" | "en" = "de") =>
    invoices.createDraft(actor, {
      contactId,
      issueDate: "2026-11-02",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      language,
      note: "",
      lines: [zeile],
    });
  const angebotsEntwurf = () =>
    invoices.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-11-02",
      validUntil: "2026-11-30",
      serviceFrom: null,
      serviceTo: null,
      intro: "",
      note: "",
      lines: [zeile],
    });

  it("setzt den eigenen Zahlungssatz beim Festschreiben mit Werten ins PDF; BT-20 im XML bleibt", async () => {
    const rechnung = await invoices.finalizeInvoice(actor, (await rechnungsEntwurf()).id, kleinunternehmerStand);
    const text = textOf(await pdfOf(rechnung));
    expect(text).toContain(`Bitte zahle 119,00 € bis zum 16.11.2026 auf DE89 3704 0044 0532 0130 00, Zweck ${rechnung.number}.`);
    expect(text).not.toContain("Bitte überweisen Sie");
    expect(parseEInvoiceXml(rechnung.xml!).paymentTerms).toBe("Zahlbar ohne Abzug bis zum 16.11.2026 (14 Tage).");
  }, 60_000);

  it("lässt englischen Rechnungen den englischen Satz", async () => {
    const rechnung = await invoices.finalizeInvoice(actor, (await rechnungsEntwurf("en")).id, kleinunternehmerStand);
    const text = textOf(await pdfOf(rechnung));
    expect(text).toContain("Please transfer the amount by");
    expect(text).not.toContain("Bitte zahle");
  }, 60_000);

  it("nimmt ohne eigenen Satz die Vorgabe", async () => {
    await sql`update company set zahlungssatz = '', schlusssatz_angebot = ''`;
    const rechnung = await invoices.finalizeInvoice(actor, (await rechnungsEntwurf()).id, kleinunternehmerStand);
    expect(textOf(await pdfOf(rechnung))).toContain("Bitte überweisen Sie den Betrag bis zum 16.11.2026 unter Angabe der Rechnungsnummer.");
    const angebot = await quotes.finalizeQuote(actor, (await angebotsEntwurf()).id);
    expect(textOf(await pdfOf(angebot))).toContain("Dieses Angebot gilt bis zum 30.11.2026. Wir freuen uns auf Ihren Auftrag.");
  }, 60_000);

  it("setzt den eigenen Schlusssatz beim Festschreiben eines Angebots", async () => {
    const angebot = await quotes.finalizeQuote(actor, (await angebotsEntwurf()).id);
    const text = textOf(await pdfOf(angebot));
    expect(text).toContain("Gilt bis 30.11.2026. Wir freuen uns auf deinen Auftrag.");
    expect(text).not.toContain("Dieses Angebot gilt");
  }, 60_000);

  it("zeigt beide Sätze schon im Entwurfs-PDF", async () => {
    const rechnung = await invoices.invoiceDraftPdf((await rechnungsEntwurf()).id);
    expect(textOf(rechnung!.pdf)).toContain("Bitte zahle 119,00 € bis zum 16.11.2026");
    const angebot = await invoices.quoteDraftPdf((await angebotsEntwurf()).id);
    expect(textOf(angebot!.pdf)).toContain("Gilt bis 30.11.2026. Wir freuen uns auf deinen Auftrag.");
  }, 60_000);

  it("zeigt beide Sätze in der Vorschau aus dem Formular", async () => {
    const eingabe = (kind: "rechnung" | "angebot") =>
      preview.documentPreviewSchema.parse({
        kind,
        number: "",
        issueDate: "2026-11-02",
        dueDate: "2026-11-16",
        validUntil: "2026-11-30",
        serviceFrom: null,
        serviceTo: null,
        paymentTermDays: 14,
        contactId,
        buyerOrderReference: "",
        sellerOrderReference: "",
        despatchAdviceReference: "",
        lines: [zeile],
        discount: null,
        plan: [],
        intro: "",
        note: "",
        taxTreatment: "regulaer",
        exemptionReason: "",
        priceMode: "netto",
        language: "de",
        variant: null,
        corrects: null,
        currency: "EUR",
        skonto: [],
        sepaMandateId: null,
        design: {},
      });
    const text = async (kind: "rechnung" | "angebot") =>
      (await preview.documentPreview(eingabe(kind))).text
        .flatMap((part) => part.lines)
        .join(" ")
        .replace(/\s+/g, " ");
    expect(await text("rechnung")).toContain("Bitte zahle 119,00 € bis zum 16.11.2026");
    expect(await text("angebot")).toContain("Gilt bis 30.11.2026. Wir freuen uns auf deinen Auftrag.");
  }, 60_000);
});
