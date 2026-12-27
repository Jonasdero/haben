import {
  groupedQuoteLineNumbers,
  planShareLabel,
  type Discount,
  type InvoiceTotals,
  type PriceMode,
  type QuoteLineKind,
  type ScheduledRow,
  TAX_TREATMENTS,
  type TaxTreatment,
} from "@haben/core";
import { texts, type Language, type Texts } from "./i18n.ts";
import { asDraft, documentPdfData, draftFilename, renderQuotePdfData, showsCustomerNumber, showsGrossPrices, type DraftPdf } from "./pdf.ts";
import { type MetaZeile, referenceMeta } from "./format.ts";
import { headingField } from "./positionen.ts";
import { deliveryAddressData } from "./anschrift.ts";
import type { Buyer, DeliveryAddress, InvoiceDocumentLine, Letterhead, OrderReferences, Seller } from "./types.ts";

/** Position im Angebot; optionale und alternative zählen nicht zur Summe (help.lexware.de, Artikel 547989) */
export interface QuoteDocumentLine extends InvoiceDocumentLine {
  kind?: QuoteLineKind;
}

/** Angebot: wie eine Rechnung aufgebaut, aber ohne Zahlungsaufforderung und ohne E-Rechnungs-XML */
export interface QuoteDocument extends Letterhead {
  number: string;
  /** ISO-Datum */
  issueDate: string;
  validUntil: string;
  serviceFrom?: string;
  serviceTo?: string;
  seller: Seller;
  buyer: Buyer;
  lines: QuoteDocumentLine[];
  /** Summen der Positionen, die zählen (ohne optionale und alternative) */
  totals: InvoiceTotals;
  /** Gesamtrabatt wie eingegeben */
  discount?: Discount;
  /** Zahlungsplan mit Beträgen; im Angebot immer, in der Auftragsbestätigung nur auf Wunsch */
  paymentPlan?: ScheduledRow[];
  /** Einleitung über den Positionen (Kopftext) */
  intro?: string;
  note?: string;
  /** Eigener Schlusssatz aus den Firmendaten (#1211), Platzhalter eingesetzt; statt „Dieses Angebot gilt bis …“ */
  closingText?: string;
  taxTreatment?: TaxTreatment;
  exemptionReason?: string;
  /** Fehlt = Nettopreise */
  priceMode?: PriceMode;
  language?: Language;
  /** Bestellnummer des Kunden, eigene Auftragsnummer und Lieferschein; gehen in die Rechnung aus dem Angebot über */
  references?: OrderReferences;
  /** Abweichende Lieferanschrift (#913); fehlt = die des Käufers. Geht in die Rechnung aus dem Angebot über */
  deliveryAddress?: DeliveryAddress;
  /** Positionen gegliedert nummeriert (#2259); fehlt = durchgehend */
  groupedNumbering?: boolean;
  /** ISO-4217-Code (#2063); fehlt = Euro. Beträge in lines, totals und paymentPlan stehen in dieser Währung */
  currency?: string;
}

/** Leistungszeitraum, Kundennummer und Referenzen; auch für die Auftragsbestätigung */
export function quoteDetails(doc: PricedOrderDocument, t: Texts): MetaZeile[] {
  const meta: MetaZeile[] = [];
  if (doc.serviceFrom && doc.serviceTo && doc.serviceFrom !== doc.serviceTo) {
    meta.push({ label: t.servicePeriod, value: t.period(doc.serviceFrom, doc.serviceTo) });
  } else if (doc.serviceFrom ?? doc.serviceTo) {
    meta.push({ label: t.serviceDate, value: t.date((doc.serviceFrom ?? doc.serviceTo)!) });
  }
  if (showsCustomerNumber(doc)) meta.push({ label: t.customerNumber, value: doc.buyer.kundennummer! });
  meta.push(...referenceMeta(doc.references, t));
  meta.push(...deliveryAddressData(doc.deliveryAddress, doc.seller.land, t).meta);
  return meta;
}

/** Zahlungsplan für die Vorlage: je Zeile Bezeichnung, Fälligkeit, Anteil und Betrag; null ohne Plan */
export function planPdfData(doc: PricedOrderDocument, t: Texts) {
  if (!doc.paymentPlan || doc.paymentPlan.length === 0) return null;
  const taxed = TAX_TREATMENTS[doc.taxTreatment ?? "regulaer"].showsVat;
  const netPrices = !showsGrossPrices(doc);
  return {
    title: t.plan.title,
    columns: t.plan.columns,
    rows: doc.paymentPlan.map((row, i) => ({
      label: `${i + 1}. ${row.label}`,
      due: row.due,
      share: planShareLabel(row.share, t.percent, t.money, t.plan.rest),
      amount: taxed && netPrices ? t.plan.netAndGross(t.money(row.net), t.money(row.gross)) : t.money(row.gross),
    })),
  };
}

/**
 * Nummer, Art und Kennzeichen optionaler und alternativer Positionen (#358): Alternativen tragen die Nummer ihrer
 * Hauptposition mit Buchstaben (1a, 1b, gegliedert 2.1a); reguläre Positionen bleiben ohne `kind`
 */
function quoteLineMarks(doc: PricedOrderDocument, t: Texts) {
  const numbers = groupedQuoteLineNumbers(doc.lines, doc.groupedNumbering ?? false);
  return doc.lines.map((line, i) => {
    // Gegliedert (#2259) zählt die Gruppe wie die Nummern ohne Alternativen: „2. Website“ über 2.1, 2.1a
    const heading = headingField(line, line.kind === "alternative" ? undefined : numbers[i]);
    if (!line.kind) return { pos: numbers[i]!, ...heading };
    const main = numbers[i]!.replace(/[a-z]$/, "");
    const optional = line.kind === "optional";
    // tag mit dem ganzen Satz für eigene Layouts nach v1, kindLabel kurz für die eingebauten mit notInTotal am Betrag
    return {
      pos: numbers[i]!,
      ...heading,
      kind: line.kind,
      tag: optional ? t.optionalTag : t.alternativeTag(main),
      kindLabel: optional ? t.optionalLabel : t.alternativeLabel(main),
    };
  });
}

/** Angebot ohne Gültigkeit und Schlusssatz: was Angebot und Auftragsbestätigung gemeinsam haben */
export type PricedOrderDocument = Omit<QuoteDocument, "validUntil" | "closingText">;

/** Positionen und Summen für Angebot und Auftragsbestätigung */
export function pricedOrderPdfData(doc: PricedOrderDocument) {
  const t = texts(doc.language, doc.currency);
  // Summen und Gesamtrabatt nur aus den Positionen, die zählen; gezeigt werden alle
  const counted = doc.lines.filter((l) => !l.kind);
  const { totalRows, included, grossLabel, ...body } = documentPdfData({ ...doc, lines: counted }, t);
  // Zwischensummen zählen wie die Angebotssumme nur die Hauptpositionen (#2084)
  const { lines: all, hideVatColumn } = documentPdfData(doc, t, true, (line) => !line.kind);
  const marks = quoteLineMarks(doc, t);
  return {
    ...body,
    labels: { ...body.labels, notInTotal: t.notInTotal },
    hideVatColumn,
    lines: all.map((line, i) => ({ ...line, ...marks[i] })),
    plan: planPdfData(doc, t),
    reference: null,
    totals: { rows: totalRows, gross: { label: grossLabel(t.quoteTotal), value: t.money(doc.totals.gross) }, included },
    totalAmount: doc.totals.gross,
  };
}

/** Druckfertige Texte für templates/rechnung.typ */
export function quotePdfData(doc: QuoteDocument) {
  const t = texts(doc.language, doc.currency);
  return {
    ...pricedOrderPdfData(doc),
    docTitle: `${t.titles.angebot} ${doc.number}`,
    title: t.titles.angebot,
    meta: [
      { label: t.quoteNumber, value: doc.number },
      { label: t.quoteDate, value: t.date(doc.issueDate) },
      { label: t.validUntil, value: t.date(doc.validUntil) },
      ...quoteDetails(doc, t),
    ],
    payment: doc.closingText ?? t.quoteValid(t.date(doc.validUntil)),
  };
}

/** Angebot als PDF/A-3b mit derselben Vorlage wie die Rechnung */
export function buildQuotePdf(doc: QuoteDocument): Uint8Array {
  return renderQuotePdfData(quotePdfData(doc), doc.issueDate, doc);
}

/** Angebotsentwurf als PDF mit dem Vermerk „ENTWURF“ über jeder Seite und statt der Nummer */
export function buildQuoteDraftPdf(doc: Omit<QuoteDocument, "number">): DraftPdf {
  const t = texts(doc.language);
  const data = quotePdfData({ ...doc, number: t.draft.mark });
  return { pdf: renderQuotePdfData(asDraft(data, t), doc.issueDate, doc), filename: draftFilename(data.title, doc.issueDate, t) };
}
