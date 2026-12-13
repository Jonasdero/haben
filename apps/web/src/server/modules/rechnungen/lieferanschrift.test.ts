import { execFileSync } from "node:child_process";
import { lieferscheinZumAngebot } from "./test-lieferschein.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/** Text eines PDFs mit pdftotext (poppler-utils), Leerraum zusammengefasst; ohne das Werkzeug null */
function pdfText(pdf: Uint8Array): string | null {
  const dir = mkdtempSync(join(tmpdir(), "haben-lieferanschrift-"));
  try {
    writeFileSync(join(dir, "beleg.pdf"), pdf);
    return execFileSync("pdftotext", [join(dir, "beleg.pdf"), "-"], { encoding: "utf8" }).replace(/\s+/g, " ");
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const LAGER = { name: "Nordwerk Software GmbH, Lager Süd", adresszusatz: "Tor 3", strasse: "Lagerweg 7", plz: "80331", ort: "München", land: "DE" };

/** Abweichende Lieferanschrift am Beleg (#913): speichern, festschreiben, übernehmen; BT-70 und BG-15 in der E-Rechnung */
describe.skipIf(!testDatabaseUrl)("Lieferanschrift an Rechnung und Angebot (Postgres)", () => {
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let orderDocuments: typeof import("./order-documents.ts");
  let externalReference: typeof import("./external-reference.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let contactId: string;

  const kunde = {
    kundennummer: "10001",
    name: "Nordwerk Software GmbH",
    strasse: "Hafenstraße 5",
    plz: "20457",
    ort: "Hamburg",
    land: "DE",
    email: "einkauf@nordwerk.example",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
  };
  const line = { description: "Messgerät MG-100", quantity: 1000, unit: "Stk." as const, unitPrice: 50_000, taxRate: 1900 as const };

  const invoiceDraft = (overrides = {}) => ({
    contactId,
    issueDate: "2026-10-02",
    serviceFrom: "2026-09-30",
    serviceTo: "2026-09-30",
    paymentTermDays: 14,
    format: "xrechnung-ubl" as const,
    note: "",
    lines: [line],
    ...overrides,
  });

  const quoteDraft = (overrides = {}) => ({
    contactId,
    issueDate: "2026-09-01",
    validUntil: "2026-09-30",
    serviceFrom: null,
    serviceTo: null,
    note: "",
    lines: [line],
    ...overrides,
  });

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    orderDocuments = await import("./order-documents.ts");
    externalReference = await import("./external-reference.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate mail_log, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    const contact = await contacts.createContact(actor, kunde);
    contactId = contact.id;
  });

  it("speichert die Lieferanschrift am Entwurf, getrimmt, und schreibt sie beim Festschreiben in XML und PDF", async () => {
    const created = await invoices.createDraft(actor, invoiceDraft({ deliveryAddress: { ...LAGER, ort: " München " } }));
    expect(created.deliveryAddress).toEqual(LAGER);
    const final = await invoices.finalizeInvoice(actor, created.id, kleinunternehmerStand);
    expect(final.xml).toMatch(/<cac:DeliveryParty>\s*<cac:PartyName>\s*<cbc:Name>Nordwerk Software GmbH, Lager Süd<\/cbc:Name>/);
    expect(final.xml).toMatch(/<cac:DeliveryLocation>\s*<cac:Address>\s*<cbc:StreetName>Lagerweg 7<\/cbc:StreetName>/);
    const text = pdfText(final.pdf!);
    if (text !== null) {
      expect(text).toContain("Lieferanschrift");
      expect(text).toContain("Lagerweg 7, 80331 München");
    }
  });

  it("lässt ohne Lieferanschrift alles wie bisher", async () => {
    const final = await invoices.finalizeInvoice(actor, (await invoices.createDraft(actor, invoiceDraft())).id, kleinunternehmerStand);
    expect(final.deliveryAddress).toBeNull();
    expect(final.xml).not.toContain("DeliveryParty");
    expect(final.xml).not.toContain("Lagerweg");
  });

  it("hält die Lieferanschrift mit der Rechnung fest, auch wenn sich der Kontakt ändert", async () => {
    const final = await invoices.finalizeInvoice(
      actor,
      (await invoices.createDraft(actor, invoiceDraft({ deliveryAddress: LAGER }))).id,
      kleinunternehmerStand,
    );
    await expect(sql`update invoices set delivery_address = null where id = ${final.id}`).rejects.toThrow(/festgeschrieben/);
    await contacts.updateContact(actor, contactId, { ...kunde, strasse: "Neue Straße 1" });
    expect((await invoices.getInvoice(final.id))!.invoice.deliveryAddress).toEqual(LAGER);
  });

  it("behält eine gespeicherte Lieferanschrift des Kontakts als Kopie, auch wenn sie am Kontakt geändert oder gelöscht wird", async () => {
    const { setLieferanschriften } = await import("../stammdaten/index.ts");
    await setLieferanschriften(actor, contactId, [{ ...LAGER, vorgabe: true }]);
    const [{ vorgabe: _vorgabe, ...kopie }] = (await contacts.getContact(contactId))!.contact.lieferanschriften as [typeof LAGER & { vorgabe: boolean }];
    const entwurf = await invoices.createDraft(actor, invoiceDraft({ deliveryAddress: kopie }));
    const final = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    await setLieferanschriften(actor, contactId, [{ ...LAGER, strasse: "Neuer Weg 1", vorgabe: true }]);
    expect((await invoices.getInvoice(final.id))!.invoice.deliveryAddress).toEqual(LAGER);
    await setLieferanschriften(actor, contactId, []);
    expect((await invoices.getInvoice(final.id))!.invoice.deliveryAddress).toEqual(LAGER);
    expect(final.xml).toContain("<cbc:StreetName>Lagerweg 7</cbc:StreetName>");
  });

  it("übernimmt die Lieferanschrift in Storno, Rechnungskorrektur und in die Felder für die API", async () => {
    const created = await invoices.createDraft(actor, invoiceDraft({ deliveryAddress: LAGER }));
    const { invoice, lines } = (await invoices.getInvoice(created.id))!;
    expect(externalReference.draftInputOf(invoice, lines).deliveryAddress).toEqual(LAGER);
    const final = await invoices.finalizeInvoice(actor, created.id, kleinunternehmerStand);
    const correction = await invoices.createCorrection(actor, final.id, "2026-10-05");
    expect(correction.deliveryAddress).toEqual(LAGER);
    await invoices.deleteDraft(actor, correction.id);
    const storno = await invoices.cancelInvoice(actor, final.id, "2026-10-05");
    expect(storno.deliveryAddress).toEqual(LAGER);
    expect(storno.xml).toContain("<cbc:Name>Nordwerk Software GmbH, Lager Süd</cbc:Name>");
  });

  it("verlangt Empfänger, Straße, PLZ und Ort und prüft die deutsche PLZ", () => {
    const ohneOrt = invoices.draftSchema.safeParse(invoiceDraft({ deliveryAddress: { ...LAGER, ort: "" } }));
    expect(ohneOrt.success).toBe(false);
    const plz = invoices.draftSchema.safeParse(invoiceDraft({ deliveryAddress: { ...LAGER, plz: "8033" } }));
    expect(plz.error?.issues[0]).toMatchObject({ path: ["deliveryAddress", "plz"] });
    expect(invoices.quoteDraftSchema.safeParse(quoteDraft({ deliveryAddress: { ...LAGER, land: "de" } })).success).toBe(false);
    // Im Ausland ist die PLZ freier Text
    expect(invoices.draftSchema.safeParse(invoiceDraft({ deliveryAddress: { ...LAGER, plz: "1015 CJ", land: "NL" } })).success).toBe(true);
  });

  it("speichert die Lieferanschrift am Angebot, sperrt sie beim Festschreiben und übernimmt sie in Kopie und Rechnung", async () => {
    const created = await invoices.createQuoteDraft(actor, quoteDraft({ deliveryAddress: LAGER }));
    expect(created.deliveryAddress).toEqual(LAGER);
    const final = await quotes.finalizeQuote(actor, created.id);
    await expect(sql`update quotes set delivery_address = null where id = ${final.id}`).rejects.toThrow(/festgeschrieben/);
    expect((await quotes.copyQuote(actor, final.id, "2026-10-01")).deliveryAddress).toEqual(LAGER);
    expect((await quotes.quoteToInvoice(actor, final.id, "2026-10-01")).deliveryAddress).toEqual(LAGER);
  });

  it("zeigt die Lieferanschrift in Auftragsbestätigung und Lieferschein", async () => {
    const quote = await quotes.finalizeQuote(actor, (await invoices.createQuoteDraft(actor, quoteDraft({ deliveryAddress: LAGER }))).id);
    await invoices.setQuoteDecision(actor, quote.id, "angenommen");
    const confirmation = pdfText((await orderDocuments.confirmationPdf(quote.id)).pdf);
    const note = pdfText((await lieferscheinZumAngebot(quote.id)).pdf);
    const final = await invoices.finalizeInvoice(
      actor,
      (await invoices.createDraft(actor, invoiceDraft({ deliveryAddress: LAGER }))).id,
      kleinunternehmerStand,
    );
    const invoiceNote = pdfText((await orderDocuments.deliveryNotePdf(final.id)).pdf);
    if (confirmation === null || note === null || invoiceNote === null) return;
    for (const text of [confirmation, note, invoiceNote]) expect(text).toContain("Lagerweg 7, 80331 München");
  });
});
