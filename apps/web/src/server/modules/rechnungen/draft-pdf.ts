import { withDeliveryNoteText } from "./delivery-note-text.ts";
import { buildQuoteDraftPdf, buildTimesheetDraftPdf, renderInvoiceDraftPdf, type Buyer, type DraftPdf } from "@haben/dokumente";
import { db } from "../../db/index.ts";
import { directDebitFor } from "./lastschrift.ts";
import { UserError } from "../../errors.ts";
import { ansprechpartnerSnapshot, type Company, loadCompany, loadLetterhead, loadUnitCodes, withCustomLayout } from "../stammdaten/index.ts";
import { invoiceDocumentTotals, invoiceTotalsById } from "./invoice-taxes.ts";
import { deductedRefs } from "./advance-deductions.ts";
import { belegKaeufer } from "./beleg-kaeufer.ts";
import { buyerFrom, documentFor, draftSeller } from "./invoice-document.ts";
import { documentReference } from "./invoice-finalize-columns.ts";
import { loadReplacement } from "./invoice-replacement.ts";
import { getInvoice } from "./invoices.ts";
import { timesheetEntries } from "./stundennachweis.ts";
import { quoteDocumentFor } from "./quote-document.ts";
import { getQuote } from "./quotes-read.ts";
import { belegSaetze } from "./beleg-markenprofil.ts";
import { angebotMitPlatzhaltern, rechnungMitPlatzhaltern } from "./beleg-platzhalter.ts";

/*
 * Entwürfe als PDF (Issue #342): aus dem gespeicherten Entwurf mit derselben Vorlage wie beim Festschreiben, mit dem
 * Vermerk „ENTWURF“ über jeder Seite und statt der Nummer. Geschrieben wird nichts: keine Nummer, keine Buchung, kein
 * Versand, kein XML. Was für das Festschreiben noch fehlt, darf fehlen; nur ohne Empfänger gibt es kein Dokument.
 * Ebenso der Stundennachweis zu einem Rechnungsentwurf aus „Abrechnen“ (#2397).
 */

export class DraftPdfError extends UserError {}

const NO_CUSTOMER = "Für das Entwurfs-PDF fehlt noch der Kunde.";

type InvoiceData = NonNullable<Awaited<ReturnType<typeof getInvoice>>>;

/** Empfänger des Entwurfs, wie beim Festschreiben */
async function draftBuyer({ invoice, contact, corrects }: InvoiceData, company: Company): Promise<Buyer> {
  const buyer = contact ? await belegKaeufer(db, company, { original: corrects, contact, contactPersonId: invoice.contactPersonId }) : corrects?.buyer;
  if (!buyer) throw new DraftPdfError(NO_CUSTOMER);
  return buyer;
}

/** Entwurf einer Rechnung, Abschlags-, Schluss- oder Korrekturrechnung; null, wenn es keinen Entwurf mit dieser Id gibt */
export async function invoiceDraftPdf(id: string, optionen: { ibanGekuerzt?: boolean } = {}): Promise<DraftPdf | null> {
  const data = await getInvoice(id);
  if (data?.invoice.status !== "draft") return null;
  const { invoice, lines, corrects } = data;
  const company = await loadCompany();
  const buyer = await draftBuyer(data, company);
  const prior = corrects ?? (await loadReplacement(invoice, db));
  // Die Nummer setzt renderInvoiceDraftPdf
  const { number: _none, ...doc } = rechnungMitPlatzhaltern(
    documentFor(
      invoice,
      // Auch für „vertrieb“ (#3546): Fußtext und Zeitraum des Entwurfs nennen dasselbe, und das Blatt soll wie festgeschrieben aussehen
      await withDeliveryNoteText(db, lines, invoice.language),
      await invoiceDocumentTotals(id),
      (await invoiceTotalsById([id])).get(id)!,
      await draftSeller(db, company, invoice),
      buyer,
      "",
      documentReference(prior),
      await deductedRefs(lines),
      await directDebitFor(invoice, company, db, optionen),
      await loadUnitCodes(),
    ),
    await belegSaetze(db, company, invoice),
  );
  return withCustomLayout("rechnung", await loadLetterhead(db, invoice.letterheadProfileId), (letterhead) => renderInvoiceDraftPdf({ ...doc, ...letterhead }));
}

/**
 * Stundennachweis zu einem Rechnungsentwurf mit Leistungseinträgen (#2397): dieselben Einträge, Parteien, Sprache und
 * Beleggestaltung wie beim Festschreiben (renderTimesheet), ohne Nummer; null ohne Entwurf mit dieser Id oder ohne Einträge
 */
export async function timesheetDraftPdf(id: string): Promise<DraftPdf | null> {
  const data = await getInvoice(id);
  if (data?.invoice.status !== "draft") return null;
  const entries = await timesheetEntries(db, id);
  if (entries.length === 0) return null;
  const { invoice } = data;
  const company = await loadCompany();
  const buyer = await draftBuyer(data, company);
  const seller = await draftSeller(db, company, invoice);
  const { issueDate, currency, language } = invoice;
  const letterhead = await loadLetterhead(db, invoice.letterheadProfileId);
  const draft = buildTimesheetDraftPdf({ ...letterhead, issueDate, currency, ...(language ? { language } : {}), seller, buyer, entries });
  return draft;
}

/** Entwurf eines Angebots; null, wenn es keinen Entwurf mit dieser Id gibt */
export async function quoteDraftPdf(id: string): Promise<DraftPdf | null> {
  const data = await getQuote(id);
  if (data?.quote.status !== "draft") return null;
  if (!data.contact) throw new DraftPdfError(NO_CUSTOMER);
  const company = await loadCompany();
  const { number: _none, ...doc } = angebotMitPlatzhaltern(
    quoteDocumentFor(
      data.quote,
      data.lines,
      await draftSeller(db, company, data.quote),
      buyerFrom(data.contact, await ansprechpartnerSnapshot(db, data.quote.contactPersonId)),
      "",
    ),
    await belegSaetze(db, company, data.quote),
  );
  return withCustomLayout("angebot", await loadLetterhead(db, data.quote.letterheadProfileId), (letterhead) => buildQuoteDraftPdf({ ...doc, ...letterhead }));
}
