import { execFileSync, spawnSync } from "node:child_process";
import { lieferscheinZumAngebot } from "./test-lieferschein.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { pdfOf } from "../../test-erzeugtes-pdf.ts";

const hasPoppler = spawnSync("pdftotext", ["-v"]).status === 0;

/** Text eines PDFs mit pdftotext (poppler-utils); null nur ohne das Werkzeug */
function pdfText(pdf: Uint8Array): string | null {
  if (!hasPoppler) return null;
  const dir = mkdtempSync(join(tmpdir(), "haben-gruppen-"));
  try {
    writeFileSync(join(dir, "beleg.pdf"), pdf);
    return execFileSync("pdftotext", [join(dir, "beleg.pdf"), "-"], { encoding: "utf8" }).replace(/[\s  ]+/g, " ");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Das Blatt nummeriert gegliedert: die Position unter der Überschrift heißt 2.1, die hinter ihrer Zwischensumme 3 */
const gegliedert = (pdf: Uint8Array | null | undefined) => {
  expect(pdf).toBeTruthy();
  const text = pdfText(pdf!);
  if (text !== null) {
    expect(text).toMatch(/2\.1 Konzept/);
    // Reisekosten steht hinter der Zwischensumme wieder oben (3), nicht als 2.2 in der Gruppe; pdftotext stellt die 3 vor den Betrag der Zwischensumme
    expect(text).not.toMatch(/2\.2 /);
  }
};

// Gegliederte Positionsnummern (#2259): ein Schalter je Beleg, gespeichert und weitergegeben, wo ein Beleg aus einem anderen entsteht
describe.skipIf(!testDatabaseUrl)("Positionsgruppen (Postgres, #2259)", () => {
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let externalReference: typeof import("./external-reference.ts");
  let orderDocuments: typeof import("./order-documents.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    externalReference = await import("./external-reference.ts");
    orderDocuments = await import("./order-documents.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    contactId = (
      await contacts.createContact(actor, {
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
      })
    ).id;
  });

  const lines = [
    { description: "Anfahrt", quantity: 1000, unit: "Psch." as const, unitPrice: 8_000, taxRate: 1900 as const },
    { description: "Konzept", quantity: 1000, unit: "Psch." as const, unitPrice: 80_000, taxRate: 1900 as const, heading: "Website", subtotalAfter: true },
    // Hinter der Zwischensumme wieder oben: 3, auch auf dem Lieferschein
    { description: "Reisekosten", quantity: 1000, unit: "Psch." as const, unitPrice: 12_000, taxRate: 1900 as const },
  ];
  const rechnung = (overrides = {}) => ({
    contactId,
    issueDate: "2026-11-02",
    serviceFrom: null,
    serviceTo: null,
    paymentTermDays: 14,
    format: "zugferd" as const,
    note: "",
    lines,
    ...overrides,
  });

  it("Rechnung: speichert den Schalter, erhält ihn beim Laden; Festschreiben, Storno, Korrektur, Kopie und Lieferschein übernehmen ihn", async () => {
    expect(await invoices.newDraftDefaults("2026-11-02")).toMatchObject({ groupedNumbering: false });
    expect(await invoices.createDraft(actor, rechnung())).toMatchObject({ groupedNumbering: false });
    const created = await invoices.createDraft(actor, rechnung({ groupedNumbering: true }));
    expect(created).toMatchObject({ groupedNumbering: true });
    const loaded = (await invoices.getInvoice(created.id))!;
    const input = externalReference.draftInputOf(loaded.invoice, loaded.lines);
    expect(input).toMatchObject({ groupedNumbering: true });
    expect(await invoices.updateDraft(actor, created.id, { ...input, groupedNumbering: false })).toMatchObject({ groupedNumbering: false });
    await invoices.updateDraft(actor, created.id, input);

    const final = await invoices.finalizeInvoice(actor, created.id, kleinunternehmerStand);
    gegliedert(await pdfOf(final));
    // BT-126 ist ein Text: die Nummer der Position steht gegliedert in der E-Rechnung
    expect(final.xml).toContain(">2.1<");
    const lieferschein = (await orderDocuments.deliveryNotePdf(final.id)).pdf;
    gegliedert(lieferschein);
    // Ohne Preise keine Zwischensumme auf dem Lieferschein, sie schließt nur die Gruppe
    expect(pdfText(lieferschein) ?? "").not.toContain("Zwischensumme");
    expect(await invoices.copyInvoice(actor, final.id, "2026-12-01")).toMatchObject({ groupedNumbering: true });
    expect(await invoices.createCorrection(actor, final.id, "2026-11-03")).toMatchObject({ groupedNumbering: true });
    await sql`delete from invoices where kind = 'korrektur'`;
    expect(await invoices.cancelInvoice(actor, final.id, "2026-11-04")).toMatchObject({ groupedNumbering: true });
  }, 60_000);

  it("Angebot: speichert den Schalter; PDF, Kopie, Auftragsbestätigung, Lieferschein und Rechnung aus dem Angebot übernehmen ihn", async () => {
    const angebot = (overrides = {}) => ({
      contactId,
      issueDate: "2026-11-02",
      validUntil: "2026-11-30",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      lines,
      ...overrides,
    });
    expect(await invoices.newQuoteDefaults("2026-11-02")).toMatchObject({ groupedNumbering: false });
    expect(await invoices.createQuoteDraft(actor, angebot())).toMatchObject({ groupedNumbering: false });
    const entwurf = await invoices.createQuoteDraft(actor, angebot({ groupedNumbering: true }));
    expect(entwurf).toMatchObject({ groupedNumbering: true });
    const loaded = (await invoices.getQuote(entwurf.id))!;
    expect(invoices.quoteDraftInputOf(loaded.quote, loaded.lines)).toMatchObject({ groupedNumbering: true });

    const final = await quotes.finalizeQuote(actor, entwurf.id);
    gegliedert((await quotes.loadQuotePdf(final.id))?.pdf);
    expect(await quotes.copyQuote(actor, final.id, "2026-12-01")).toMatchObject({ groupedNumbering: true });
    await invoices.setQuoteDecision(actor, final.id, "angenommen");
    gegliedert((await orderDocuments.confirmationPdf(final.id)).pdf);
    gegliedert((await lieferscheinZumAngebot(final.id)).pdf);
    expect(await quotes.quoteToInvoice(actor, final.id, "2026-12-01")).toMatchObject({ groupedNumbering: true });
  }, 60_000);

  it("Schlussrechnung: der Abschlag nennt seinen Schalter für die neue Schlussrechnung", async () => {
    const abschlag = await invoices.createDraft(actor, rechnung({ groupedNumbering: true, variant: "abschlag" }));
    await invoices.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand);
    expect(await invoices.openAbschlaege()).toMatchObject([{ id: abschlag.id, groupedNumbering: true }]);
  }, 60_000);
});
