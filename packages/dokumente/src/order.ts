import { texts, type Language } from "./i18n.ts";
import { deliveryAddressData, recipientLines, senderLine } from "./anschrift.ts";
import {
  asDraft,
  belegText,
  type DraftPdf,
  draftFilename,
  footerData,
  itemNumberColumn,
  renderQuotePdfData,
  showsCustomerNumber,
  showsGrossPrices,
  templateLabels,
} from "./pdf.ts";
import { headingField, lineNumbers } from "./positionen.ts";
import { pricedOrderPdfData, quoteDetails, type PricedOrderDocument, type QuoteDocument } from "./quote.ts";
import { type MetaZeile, referenceMeta } from "./format.ts";
import type { Buyer, DeliveryAddress, InvoiceDocumentLine, Letterhead, OrderReferences, Seller } from "./types.ts";

/**
 * Auftragsbestätigung und Lieferschein: Begleitdokumente ohne Buchung und ohne E-Rechnung,
 * gesetzt mit derselben Vorlage wie Rechnung und Angebot.
 */

/** Auftragsbestätigung auf Abruf zum angenommenen Angebot: Angebotsbezug statt eigener Nummer, Dank statt Gültigkeit */
export function confirmationPdfData(doc: QuoteDocument, date: string) {
  return confirmationData(doc, date, { number: doc.number, issueDate: doc.issueDate }, false);
}

/** Festgeschriebene Auftragsbestätigung (#1572) mit eigener Nummer; der Angebotsbezug nur, wenn sie aus einem Angebot stammt */
export interface NumberedConfirmationDocument extends PricedOrderDocument {
  quoteReference?: { number: string; issueDate: string };
}

export function numberedConfirmationPdfData(doc: NumberedConfirmationDocument) {
  return confirmationData(doc, doc.issueDate, doc.quoteReference, true);
}

function confirmationData(doc: PricedOrderDocument, date: string, quote: NumberedConfirmationDocument["quoteReference"], numbered: boolean) {
  const t = texts(doc.language);
  const base = pricedOrderPdfData(doc);
  return {
    ...base,
    docTitle: `${t.confirmation} ${doc.number}`,
    title: t.confirmation,
    meta: [
      ...(numbered ? [{ label: t.confirmationNumber, value: doc.number }] : []),
      { label: t.date_, value: t.date(date) },
      ...(quote ? [{ label: t.quoteRef, value: `${quote.number} (${t.date(quote.issueDate)})` }] : []),
      ...quoteDetails(doc, t),
    ],
    totals: { ...base.totals, gross: { ...base.totals.gross, label: showsGrossPrices(doc) ? t.inclVat(t.orderTotal) : t.orderTotal } },
    payment: t.confirmationText,
  };
}

export function buildConfirmationPdf(doc: QuoteDocument, date: string): Uint8Array {
  return renderQuotePdfData(confirmationPdfData(doc, date), date, doc);
}

export function buildNumberedConfirmationPdf(doc: NumberedConfirmationDocument): Uint8Array {
  return renderQuotePdfData(numberedConfirmationPdfData(doc), doc.issueDate, doc);
}

export interface DeliveryNoteDocument extends Letterhead {
  /** Eigene Nummer des Lieferscheins (#2479); fehlt beim Lieferschein zur Rechnung, der auf Abruf entsteht */
  number?: string;
  /** Auftragsbestätigung (#2479), Angebot oder Rechnung, auf die sich der Lieferschein bezieht; fehlt beim freien (#390) */
  reference?: { kind: "auftragsbestaetigung" | "angebot" | "rechnung"; number: string; issueDate: string };
  /** ISO-Datum der Lieferung bzw. Leistung */
  deliveryDate: string;
  /** ISO-Datum des Beginns, wenn die Leistung über mehrere Tage geht (das Ende ist `deliveryDate`) */
  serviceFrom?: string;
  /** ISO-Datum des Lieferscheins */
  date: string;
  seller: Seller;
  buyer: Buyer;
  /** heading: Überschrift wie auf Rechnung und Angebot; Zwischensummen gibt es ohne Preise nicht (#2084) */
  lines: Pick<InvoiceDocumentLine, "position" | "itemNumber" | "description" | "detail" | "quantity" | "unit" | "heading" | "subtotalAfter">[];
  /** Nummern wie auf Angebot bzw. Rechnung (#2259); fehlt = durchgehend */
  groupedNumbering?: boolean;
  note?: string;
  language?: Language;
  /** Bestellnummer des Kunden und eigene Auftragsnummer aus Rechnung bzw. Angebot */
  references?: OrderReferences;
  /** Abweichende Lieferanschrift aus Rechnung bzw. Angebot (#913); fehlt = die des Käufers */
  deliveryAddress?: DeliveryAddress;
  /** Korrektur eines festgeschriebenen Lieferscheins (#2711): Nummer und Datum des ersetzten */
  replaces?: { number: string; date: string };
}

/** Lieferschein: Positionen mit Menge, ohne Preise, mit Feld für die Empfangsbestätigung */
export function deliveryNotePdfData(doc: DeliveryNoteDocument) {
  const { seller, buyer } = doc;
  const t = texts(doc.language);
  const numbers = lineNumbers(doc.lines, doc.groupedNumbering);
  const meta: MetaZeile[] = [
    ...(doc.number ? [{ label: t.deliveryNoteNumber, value: doc.number }] : []),
    { label: t.date_, value: t.date(doc.date) },
    // Wie auf Rechnung und Angebot: bei mehreren Tagen der Zeitraum, sonst der eine Tag
    doc.serviceFrom && doc.serviceFrom < doc.deliveryDate
      ? { label: t.servicePeriod, value: t.period(doc.serviceFrom, doc.deliveryDate) }
      : { label: t.deliveryDate, value: t.date(doc.deliveryDate) },
    ...(doc.reference
      ? [
          {
            label: { auftragsbestaetigung: t.confirmationRef, angebot: t.quoteRef, rechnung: t.invoiceRef }[doc.reference.kind],
            value: `${doc.reference.number} (${t.date(doc.reference.issueDate)})`,
          },
        ]
      : []),
    // Korrektur: Sie ersetzt einen früheren Lieferschein; der Bezug steht wie die übrigen Referenzen im Infoblock (#2711)
    ...(doc.replaces
      ? [{ label: t.correctionRef, value: `${t.deliveryNote} ${doc.replaces.number} (${t.date(doc.replaces.date)})`, group: "referenz" as const }]
      : []),
  ];
  if (showsCustomerNumber(doc)) meta.push({ label: t.customerNumber, value: buyer.kundennummer! });
  meta.push(...referenceMeta(doc.references, t));
  const delivery = deliveryAddressData(doc.deliveryAddress, t);
  meta.push(...delivery.meta);
  return {
    docTitle: [t.deliveryNote, doc.number ?? doc.reference?.number].filter(Boolean).join(" "),
    author: seller.name,
    title: t.deliveryNote,
    labels: templateLabels(t),
    reference: null,
    senderLine: senderLine(seller),
    recipient: recipientLines(buyer, t),
    deliveryAddress: delivery.deliveryAddress,
    meta,
    noPrices: true,
    ...itemNumberColumn(doc.lines, doc.options),
    lines: doc.lines.map((line, i) => ({
      ...headingField(line, numbers[i]),
      pos: numbers[i]!,
      itemNumber: line.itemNumber?.trim() ?? "",
      description: line.description,
      // Wie auf Rechnung und Angebot: der Text unter der Bezeichnung beschreibt, was geliefert wird
      ...belegText("detail", line.detail),
      quantity: t.quantity(line.quantity, line.unit),
      unitPrice: "",
      rate: "",
      net: "",
    })),
    totals: null,
    payment: null,
    signature: { text: t.received, label: t.signature },
    qr: null,
    taxNote: null,
    ...belegText("note", doc.note),
    ...footerData(seller, t, doc),
  };
}

export function buildDeliveryNotePdf(doc: DeliveryNoteDocument): Uint8Array {
  return renderQuotePdfData(deliveryNotePdfData(doc), doc.date, doc);
}

/** Lieferschein im Entwurf (#2479): „ENTWURF“ über jeder Seite und statt der Nummer */
export function buildDeliveryNoteDraftPdf(doc: Omit<DeliveryNoteDocument, "number">): DraftPdf {
  const t = texts(doc.language);
  const data = deliveryNotePdfData({ ...doc, number: t.draft.mark });
  return { pdf: renderQuotePdfData(asDraft(data, t), doc.date, doc), filename: draftFilename(data.title, doc.date, t) };
}
