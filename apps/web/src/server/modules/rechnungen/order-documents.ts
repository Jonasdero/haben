import { UserError } from "../../errors.ts";
import {
  buildConfirmationPdf,
  buildDeliveryNotePdf,
  type Buyer,
  type DeliveryAddress,
  type DeliveryNoteDocument,
  type Letterhead,
  type OrderReferences,
  type Seller,
} from "@haben/dokumente";
import type { UnitLabel } from "@haben/core";
import { asc, eq } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { type Company, loadCompany, loadLetterhead, standardTexte, withCustomLayout } from "../stammdaten/index.ts";
import { withCurrentBuyer, withCurrentSeller } from "./invoice-document.ts";
import { quoteChoices } from "./quote-choices.ts";
import { documentDeliveryAddress } from "./delivery-address.ts";
import { documentReferences, type ReferenceColumns } from "./order-references.ts";
import { quoteDocumentFor } from "./quote-document.ts";
import { today } from "../../today.ts";
import { angebotMitPlatzhaltern, mitVorlage } from "./beleg-platzhalter.ts";

/**
 * Auftragsbestätigung zum angenommenen Angebot und Lieferschein zur festgeschriebenen Rechnung entstehen auf Abruf.
 * Den Lieferschein zur Auftragsbestätigung gibt es als eigenen Beleg (delivery-notes.ts). Sie buchen nichts; Positionen und Datum folgen aus dem gespeicherten Beleg, Einleitung und Hinweis aus
 * dem Angebot, ohne eigenen Text dort aus dem aktuellen Standard-Textbaustein (#1494).
 */

export class OrderDocumentError extends UserError {}

/** Mit tx, wie beim Festschreiben einer Auftragsbestätigung (#1572), gesperrt bis zum Ende der Transaktion */
export async function acceptedQuote(id: string, tx?: Tx) {
  const q = tx ?? db;
  const query = q.select().from(schema.quotes).where(eq(schema.quotes.id, id));
  // Die Auswahl der Kundschaft ändert sich zusammen mit der Entscheidung; beim Festschreiben beides gemeinsam lesen
  const [quote] = await (tx ? query.for("share") : query);
  if (quote?.status !== "final" || !quote.number || !quote.seller || !quote.buyer) {
    throw new OrderDocumentError("Nur festgeschriebene Angebote haben Auftragsbestätigung und Lieferschein.");
  }
  if (quote.decision !== "angenommen" || !quote.decidedAt) throw new OrderDocumentError("Das Angebot ist nicht als angenommen markiert.");
  const lines = await q.select().from(schema.quoteLines).where(eq(schema.quoteLines.quoteId, id)).orderBy(asc(schema.quoteLines.position));
  const choices = await quoteChoices(id, q);
  return { quote: { ...quote, number: quote.number, seller: quote.seller, buyer: quote.buyer, decidedAt: quote.decidedAt }, lines, choices };
}

type AcceptedQuote = Awaited<ReturnType<typeof acceptedQuote>>;

/**
 * Inhalt der Auftragsbestätigung zum angenommenen Angebot, auf Abruf wie festgeschrieben (#1572): nur die Positionen nach
 * der Auswahl des Kunden, auf Wunsch mit dem Zahlungsplan, Anschriften aus den aktuellen Stammdaten. Ohne Entwurf greift
 * der Standardtext beim Erzeugen (#1494), aber nur, wo das Angebot keinen eigenen Text hat
 */
export async function confirmationQuoteDocument(q: Db | Tx, { quote, lines, choices }: AcceptedQuote, company: Company) {
  const standard = await standardTexte("auftragsbestaetigung", q);
  const texte = mitVorlage(quote);
  const mitStandard = { intro: texte.intro || standard.kopf, note: texte.note || standard.fuss };
  const buyer = await withCurrentBuyer(q, quote.buyer, quote.contactId);
  return quoteDocumentFor({ ...quote, ...mitStandard }, lines, withCurrentSeller(quote.seller, company), buyer, quote.number, {
    choices,
    withPlan: quote.paymentPlanInConfirmation,
  });
}

/** Auftragsbestätigung auf Abruf zum angenommenen Angebot, datiert auf die Annahme */
export async function confirmationPdf(quoteId: string) {
  const accepted = await acceptedQuote(quoteId);
  const { quote } = accepted;
  const company = await loadCompany();
  // Platzhalter mit den Werten der Bestätigung (gewählte Positionen), nicht mit denen des Angebots (#1334); unter der Summe
  // steht der eigene Satz der Bestätigung (confirmationText), nicht der Schlusssatz des Angebots (#1211)
  const doc = angebotMitPlatzhaltern(await confirmationQuoteDocument(db, accepted, company), company);
  const pdf = await withCustomLayout("auftragsbestaetigung", await loadLetterhead(), (letterhead) =>
    buildConfirmationPdf({ ...doc, ...letterhead }, today(quote.decidedAt)),
  );
  return { pdf, filename: `${quote.language === "en" ? "Order-confirmation" : "Auftragsbestaetigung"}-${quote.number}.pdf` };
}

export interface DeliverySource {
  number: string;
  issueDate: string;
  date: string;
  deliveryDate: string;
  /** Beginn des Leistungszeitraums; das Ende ist `deliveryDate` */
  serviceFrom: string | null;
  seller: Seller;
  buyer: Buyer;
  contactId: string | null;
  language: "de" | "en";
  /** Gegliederte Nummern (#2259) wie im Beleg, aus dem der Lieferschein kommt */
  groupedNumbering: boolean;
  /** heading und subtotalAfter: Gliederung wie auf Rechnung und Angebot (#2084); die Zwischensumme schließt eine Gruppe (#2259) */
  lines: { description: string; detail: string; itemNumber: string; quantity: number; unit: string; heading: string; subtotalAfter: boolean }[];
  /** Bestellnummer des Kunden und eigene Auftragsnummer; die Lieferscheinnummer nennt der Lieferschein nicht noch einmal */
  references: OrderReferences;
  /** Abweichende Lieferanschrift des Belegs (#913); null = die des Kunden */
  deliveryAddress: DeliveryAddress | null;
}

async function invoiceDeliverySource(id: string): Promise<DeliverySource> {
  const [invoice] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, id));
  if (invoice?.status !== "final" || invoice.kind !== "rechnung" || !invoice.number || !invoice.seller || !invoice.buyer) {
    throw new OrderDocumentError("Lieferscheine gibt es nur zu festgeschriebenen Rechnungen.");
  }
  const lines = await db.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, id)).orderBy(asc(schema.invoiceLines.position));
  return {
    number: invoice.number,
    issueDate: invoice.issueDate,
    date: invoice.issueDate,
    deliveryDate: invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate,
    serviceFrom: invoice.serviceFrom,
    seller: invoice.seller,
    buyer: invoice.buyer,
    contactId: invoice.contactId,
    language: invoice.language,
    groupedNumbering: invoice.groupedNumbering,
    // Abzüge einer Schlussrechnung sind keine Lieferung
    lines: lines.filter((l) => !l.deductionOf),
    references: orderReferencesOf(invoice),
    deliveryAddress: invoice.deliveryAddress,
  };
}

function orderReferencesOf(row: ReferenceColumns): OrderReferences {
  const { despatchAdvice: _despatchAdvice, ...references } = documentReferences(row).references ?? {};
  return references;
}

/**
 * Inhalt des Lieferscheins ohne Briefpapier: Absender und Kunde mit heutigem Namen und heutiger Anschrift, die übrigen
 * Angaben wie auf dem Beleg, aus dem er kommt. `kind` null: freier Lieferschein ohne vorausgehenden Beleg (#390), ohne Bezug
 */
export async function deliveryNoteContent(
  q: Db | Tx,
  kind: "auftragsbestaetigung" | "rechnung" | null,
  base: Omit<DeliverySource, "number" | "issueDate"> & Partial<Pick<DeliverySource, "number" | "issueDate">>,
  note: string,
) {
  const seller = withCurrentSeller(base.seller, await loadCompany(q));
  const buyer = await withCurrentBuyer(q, base.buyer, base.contactId);
  return {
    ...(kind && base.number && base.issueDate ? { reference: { kind, number: base.number, issueDate: base.issueDate } } : {}),
    deliveryDate: base.deliveryDate,
    ...(base.serviceFrom ? { serviceFrom: base.serviceFrom } : {}),
    date: base.date,
    seller,
    buyer,
    language: base.language,
    ...(base.groupedNumbering ? { groupedNumbering: true } : {}),
    references: base.references,
    ...documentDeliveryAddress(base),
    ...(note ? { note } : {}),
    lines: base.lines.map((l, i) => ({
      position: i + 1,
      description: l.description,
      ...(l.detail ? { detail: l.detail } : {}),
      ...(l.itemNumber ? { itemNumber: l.itemNumber } : {}),
      heading: l.heading,
      // Ohne Preise steht keine Zwischensumme da, sie schließt aber die Gruppe der gegliederten Nummern
      subtotalAfter: l.subtotalAfter,
      quantity: l.quantity,
      unit: l.unit as UnitLabel,
    })),
  } satisfies Omit<DeliveryNoteDocument, keyof Letterhead>;
}

/** Lieferschein zu einer festgeschriebenen Rechnung, auf Abruf; den zur Auftragsbestätigung gibt es als eigenen Beleg (delivery-notes.ts) */
export async function deliveryNotePdf(id: string) {
  const base = await invoiceDeliverySource(id);
  // Dieser Lieferschein hat keinen Entwurf: Ein Standard-Fußtext steht beim Erzeugen als Hinweis darauf (#1494)
  const { fuss } = await standardTexte("lieferschein");
  const content = await deliveryNoteContent(db, "rechnung", base, fuss);
  const pdf = await withCustomLayout("lieferschein", await loadLetterhead(), (letterhead) => buildDeliveryNotePdf({ ...content, ...letterhead }));
  return { pdf, filename: `${base.language === "en" ? "Delivery-note" : "Lieferschein"}-${base.number}.pdf` };
}
