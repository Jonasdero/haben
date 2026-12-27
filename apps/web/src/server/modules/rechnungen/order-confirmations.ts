import {
  arbeitsanteilProblem,
  arbeitskostenImBeleg,
  computeInvoice,
  documentDiscountProblem,
  formatEuro,
  groupedQuoteLineNumbers,
  inMillis,
  LINE_QUANTITY_MAX,
  lineAmount,
  lineDiscountProblem,
  outgoingTaxIssues,
  treatmentIssues,
  UNITS,
} from "@haben/core";
import { land } from "../../../lib/land.ts";
import { buildNumberedConfirmationPdf, companyFilename, type NumberedConfirmationDocument } from "@haben/dokumente";
import { and, asc, count, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import { datumImBereich } from "../../../lib/jahre.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { today as germanToday } from "../../today.ts";
import {
  contactRoleProblem,
  loadCompany,
  loadLetterhead,
  loadUnitCodes,
  sellerIssues,
  standardTexte,
  withCustomLayout,
  type Company,
} from "../stammdaten/index.ts";
import { bestaetigungMitPlatzhaltern } from "./beleg-platzhalter.ts";
import { invoiceDraftLineSchema } from "./draft-line.ts";
import { effectivePriceMode } from "./draft-schema.ts";
import type { ExternalReference } from "./external-reference.ts";
import { buyerFrom, draftSeller, lineLayoutOf } from "./invoice-document.ts";
import { confirmedQuantities, positionsWithOtherVariant, selectionProblem, type SelectedQuantity } from "./confirmation-selection.ts";
import { orderLines } from "./quote-calculation.ts";
import { acceptedQuote, confirmationQuoteDocument } from "./order-documents.ts";
import { documentReferences } from "./order-references.ts";
import { peekDocumentNumber, takeDocumentNumber } from "./number-counter.ts";
import { quoteDraftSchema } from "./quote-draft-schema.ts";
import { outgoingTaxColumns } from "./tax-details.ts";
import { generatedPdf, storeGeneratedPdf } from "../../erzeugtes-pdf.ts";

const issueDate = datumImBereich("Das Belegdatum");
const fields = quoteDraftSchema.shape;
export const directConfirmationSchema = z.strictObject({
  issueDate: issueDate.optional(),
  contactId: z.uuid(),
  // Kostenstellen trägt erst die Rechnung; das strenge Schema lehnt sie ab, statt sie zu verwerfen
  lines: z
    .array(invoiceDraftLineSchema.omit({ kost1Id: true, kost2Id: true }).strict())
    .min(1, "Mindestens eine Position eintragen.")
    .max(200),
  serviceFrom: fields.serviceFrom.optional(),
  serviceTo: fields.serviceTo.optional(),
  buyerOrderReference: fields.buyerOrderReference,
  sellerOrderReference: fields.sellerOrderReference,
  intro: fields.intro.removeDefault().optional(),
  note: fields.note.optional(),
  language: fields.language.removeDefault().optional(),
  priceMode: fields.priceMode,
  taxTreatment: fields.taxTreatment.removeDefault().optional(),
  taxDetails: fields.taxDetails,
  exemptionReason: fields.exemptionReason,
  discount: fields.discount,
});

const selectedQuantitySchema = z.strictObject({
  position: z.int().min(1).max(200).describe("Nummer der Position im Angebot"),
  quantity: inMillis(z.int().min(1).max(LINE_QUANTITY_MAX)).describe("Bestätigte Menge in Tausendsteln: 1 Stück = 1000"),
});
export const confirmationFromQuoteSchema = z.strictObject({
  issueDate: issueDate.optional(),
  quoteId: z.uuid(),
  lines: z
    .array(selectedQuantitySchema)
    .min(1, "Mindestens eine Position bestätigen.")
    .max(200)
    .optional()
    .describe("Nur diese Positionen mit dieser Menge; fehlt = alle gewählten in voller Menge"),
  buyerOrderReference: z.string().trim().max(100, "Höchstens 100 Zeichen").optional().describe("Bestellnummer des Kunden (BT-13); fehlt = die des Angebots"),
});
type FromQuoteInput = z.output<typeof confirmationFromQuoteSchema>;
export const orderConfirmationInputSchema = z.union([directConfirmationSchema, confirmationFromQuoteSchema]);
type OrderConfirmationInput = z.output<typeof orderConfirmationInputSchema>;
type DirectInput = z.output<typeof directConfirmationSchema>;
type ConfirmationContent = Omit<NumberedConfirmationDocument, "number" | "issueDate">;
export class OrderConfirmationError extends UserError {}

function checkLines(input: DirectInput) {
  if (input.serviceFrom && input.serviceTo && input.serviceFrom > input.serviceTo) {
    throw new OrderConfirmationError("Der Leistungszeitraum endet vor seinem Beginn.");
  }
  const absoluteSum = input.lines.reduce((sum, line) => sum + Math.abs(lineAmount(line.quantity, line.unitPrice)), 0);
  if (absoluteSum > 2_000_000_000) throw new OrderConfirmationError(`Die Zeilenbeträge dürfen zusammen höchstens ${formatEuro(2_000_000_000)} betragen.`);
  for (const [index, line] of input.lines.entries()) {
    const problem = lineDiscountProblem(line) ?? arbeitsanteilProblem(line);
    if (problem) throw new OrderConfirmationError(`Position ${index + 1}: ${problem}.`);
  }
  const problem = documentDiscountProblem(input.lines, input.discount);
  if (problem) throw new OrderConfirmationError(`${problem}.`);
}

async function directContent(tx: Tx, company: Company, standard: { kopf: string; fuss: string }, input: DirectInput): Promise<ConfirmationContent> {
  checkLines(input);
  const problem = await contactRoleProblem(tx, input.contactId, "kunde");
  if (problem) throw new OrderConfirmationError(problem);
  const [contact] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, input.contactId));
  if (!contact) throw new OrderConfirmationError("Kontakt nicht gefunden.");
  const customUnits = await loadUnitCodes(tx);
  const unknown = input.lines.find((line) => !Object.hasOwn(UNITS, line.unit) && !Object.hasOwn(customUnits, line.unit));
  if (unknown) throw new OrderConfirmationError(`Unbekannte Einheit „${unknown.unit}“. Unter Einstellungen › Stammdaten › Einheiten anlegen.`);
  const { taxTreatment, taxDetails, exemptionReason } = outgoingTaxColumns({
    ...input,
    taxTreatment: input.taxTreatment ?? (company.kleinunternehmer ? "kleinunternehmer" : "regulaer"),
  });
  const issues = [
    ...outgoingTaxIssues(taxTreatment, taxDetails, company.kleinunternehmer, land.inland),
    ...treatmentIssues(
      taxTreatment,
      {
        rates: input.lines.map((line) => line.taxRate),
        sellerUstId: company.ustId,
        buyerUstId: contact.ustId,
        buyerCountry: contact.land,
        buyerPostalCode: contact.plz,
        buyerVatTerritory: contact.vatTerritory,
        foreignPlace: taxDetails?.foreignPlace,
        exemptionReason,
      },
      land.inland,
    ),
  ];
  if (issues.length > 0) throw new OrderConfirmationError(issues.join(" · "));
  const priceMode = effectivePriceMode({ ...input, taxTreatment });
  const { totals, lineNets } = computeInvoice(input.lines, priceMode, input.discount);
  return {
    // Ohne Angebot mit Gestaltung und Zahlungskonto des Standardprofils (#245)
    seller: await draftSeller(tx, company, { bankverbindungId: null }),
    buyer: buyerFrom(contact),
    language: input.language ?? contact.language,
    priceMode,
    taxTreatment,
    exemptionReason,
    ...(taxDetails ? { taxDetails } : {}),
    ...(input.serviceFrom ? { serviceFrom: input.serviceFrom } : {}),
    ...(input.serviceTo ? { serviceTo: input.serviceTo } : {}),
    ...documentReferences({ ...input, despatchAdviceReference: "" }),
    intro: input.intro ?? standard.kopf,
    note: input.note ?? standard.fuss,
    // Wie quoteDocumentFor: leere Angaben fehlen im Beleg, Überschrift, Zwischensumme und ausgeblendeter Preis über lineLayoutOf (#2084)
    lines: input.lines.map((line, index) => ({
      position: index + 1,
      description: line.description,
      ...(line.detail ? { detail: line.detail } : {}),
      ...(line.itemNumber ? { itemNumber: line.itemNumber } : {}),
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      taxRate: line.taxRate,
      net: lineNets[index]!,
      ...(line.discount ? { discount: line.discount } : {}),
      ...arbeitskostenImBeleg(line),
      ...lineLayoutOf(line),
    })),
    ...(input.discount ? { discount: input.discount } : {}),
    totals,
  };
}

async function quoteContent(tx: Tx, company: Company, input: FromQuoteInput, issueDate: string, selection?: number[]) {
  const accepted = await acceptedQuote(input.quoteId, tx);
  const decidedOn = germanToday(accepted.quote.decidedAt);
  if (issueDate < decidedOn) {
    throw new OrderConfirmationError(`Das Belegdatum liegt vor der Annahme des Angebots am ${formatDate(decidedOn)}. Wähle den Tag der Annahme oder später.`);
  }
  if (selection && selection.join(",") !== accepted.choices.join(",")) {
    throw new OrderConfirmationError("Die Auswahl des Angebots hat sich geändert. Lade das Formular neu.");
  }
  const ordered = orderLines(accepted.lines, accepted.choices);
  const quantities: SelectedQuantity[] | undefined = input.lines;
  const problem = quantities && selectionProblem(ordered, quantities, accepted.quote);
  if (problem) throw new OrderConfirmationError(problem);
  const quote = input.buyerOrderReference === undefined ? accepted.quote : { ...accepted.quote, buyerOrderReference: input.buyerOrderReference };
  const {
    number,
    issueDate: quoteDate,
    validUntil: _validUntil,
    ...content
  } = await confirmationQuoteDocument(tx, { ...accepted, quote }, company, quantities);
  // Die Zeilen folgen der Reihenfolge des Angebots, also in derselben Reihenfolge wie die bestätigten Positionen
  const confirmed = new Set(quantities?.map((q) => q.position));
  const quotePositions = ordered.filter((line) => !quantities || confirmed.has(line.position)).map((line) => line.position);
  return {
    contactId: accepted.quote.contactId,
    content: { ...content, quoteReference: { number, issueDate: quoteDate } } satisfies ConfirmationContent,
    quotePositions,
  };
}

const table = schema.orderConfirmations;
const summaryColumns = {
  id: table.id,
  number: table.number,
  issueDate: table.issueDate,
  contactId: table.contactId,
  quoteId: table.quoteId,
  externalSource: table.externalSource,
  externalId: table.externalId,
  createdAt: table.createdAt,
  customer: sql<string>`${table.document} #>> '{buyer,name}'`,
  // Beträge stehen in der Währung des Belegs; alte Bestätigungen ohne Feld sind in Euro (#516)
  currency: sql<string>`coalesce(${table.document} #>> '{currency}', 'EUR')`,
  net: sql<number>`(${table.document} #>> '{totals,net}')::bigint`.mapWith(Number),
  gross: sql<number>`(${table.document} #>> '{totals,gross}')::bigint`.mapWith(Number),
};

function byReference(reference: ExternalReference) {
  return and(eq(table.externalSource, reference.externalSource), eq(table.externalId, reference.externalId));
}

/**
 * Nummer und PDF werden gemeinsam abgelegt. Die Sperre der Bestätigungen schützt Wiederholungen, die Nummer kommt wie bei
 * Rechnungen aus dem Nummernkreis (number-counter.ts, #3610): erst gelesen, dann das PDF, dann verbraucht.
 */
export async function createOrderConfirmation(
  actor: string,
  input: OrderConfirmationInput,
  today: string,
  key: { reference: ExternalReference } | { id: string; selection?: number[] },
) {
  return withActor(actor, (tx) => createOrderConfirmationInTransaction(tx, input, today, key));
}

/** Für die atomare Übernahme eines archivierten Angebots ohne neues Angebot im Nummernkreis. */
export async function createOrderConfirmationInTransaction(
  tx: Tx,
  input: OrderConfirmationInput,
  today: string,
  key: { reference: ExternalReference } | { id: string; selection?: number[] },
  archivedQuote?: ConfirmationContent["quoteReference"],
) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.auftragsbestaetigungen'))`);
  const match = "reference" in key ? byReference(key.reference) : eq(table.id, key.id);
  const [existing] = await tx.select(summaryColumns).from(table).where(match);
  if (existing) return { confirmation: existing, created: false };

  const issueDate = input.issueDate ?? today;
  const quoteId = "quoteId" in input ? input.quoteId : null;
  const company = await loadCompany(tx);
  const issues = sellerIssues(company, false);
  if (issues.length > 0) throw new OrderConfirmationError(`Firmendaten: ${issues.join(" · ")}.`);
  const { content, contactId, quotePositions } =
    "quoteId" in input
      ? await quoteContent(tx, company, input, issueDate, "reference" in key ? undefined : key.selection)
      : {
          content: await directContent(tx, company, await standardTexte("auftragsbestaetigung", null, tx), input),
          contactId: input.contactId,
          quotePositions: undefined,
        };
  if (content.lines.length === 0) throw new OrderConfirmationError("Keine Positionen bestätigt.");
  if (content.totals.gross < 0) throw new OrderConfirmationError("Die Auftragssumme darf nicht negativ sein.");

  const numbered = await peekDocumentNumber(tx, "auftragsbestaetigung", issueDate, content.buyer.kundennummer);
  const { number, numberYear, numberCounter } = numbered;
  const document = bestaetigungMitPlatzhaltern({ ...content, ...(archivedQuote ? { quoteReference: archivedQuote } : {}), issueDate, number });
  const pdf = await withCustomLayout(
    "auftragsbestaetigung",
    await loadLetterhead(tx, content.seller.profil?.id),
    (letterhead) => buildNumberedConfirmationPdf({ ...document, ...letterhead }),
    tx,
  );
  const pdfSha256 = await storeGeneratedPdf(tx, pdf);
  await takeDocumentNumber(tx, "auftragsbestaetigung", numbered, issueDate);
  const [confirmation] = await tx
    .insert(table)
    .values({
      ...("reference" in key ? key.reference : { id: key.id }),
      number,
      numberYear,
      numberCounter,
      issueDate,
      contactId,
      quoteId,
      // Erst gespeichert, nicht gedruckt: Die Vorlage bekommt nur die Felder des Vertrags
      document: quotePositions ? { ...document, lines: document.lines.map((line, i) => ({ ...line, quotePosition: quotePositions[i]! })) } : document,
      pdfSha256,
    })
    .returning(summaryColumns);
  return { confirmation: confirmation!, created: true };
}

export async function getOrderConfirmation(id: string) {
  const [row] = await db.select(summaryColumns).from(table).where(eq(table.id, id));
  return row ?? null;
}

/** Festgeschriebene Auftragsbestätigungen zu einem Angebot; mehrere sind erlaubt, auch über Teilmengen (#3182) */
export async function orderConfirmationsForQuote(quoteId: string) {
  return db
    .select({ id: table.id, number: table.number, issueDate: table.issueDate })
    .from(table)
    .where(eq(table.quoteId, quoteId))
    .orderBy(asc(table.issueDate), asc(table.createdAt));
}

/** Was das Formular zum Angebot zeigt; Kunde und Positionen aus derselben Quelle wie das PDF (aktuelle Anschrift) */
export async function confirmationQuotePreview(id: string) {
  const accepted = await acceptedQuote(id);
  const { quote, choices } = accepted;
  const doc = await confirmationQuoteDocument(db, accepted, await loadCompany());
  // Wie im Beleg, dazu die Position im Angebot und was davon schon bestätigt ist
  const ordered = orderLines(accepted.lines, choices);
  // Nummern wie auf dem Angebot (1, 1a, 2), aus allen seinen Positionen
  const numbers = groupedQuoteLineNumbers(accepted.lines, quote.groupedNumbering);
  const numberOf = new Map(accepted.lines.map((line, i) => [line.position, numbers[i]!]));
  const [confirmed, otherVariant] = await Promise.all([confirmedQuantities(id), positionsWithOtherVariant(id)]);
  return {
    id,
    number: quote.number,
    customer: doc.buyer.name,
    currency: doc.currency ?? "EUR",
    gross: doc.totals.gross,
    lines: doc.lines.map((line, i) => {
      const quotePosition = ordered[i]!.position;
      return {
        ...line,
        quotePosition,
        number: numberOf.get(quotePosition)!,
        confirmed: confirmed.get(quotePosition) ?? 0,
        fixedDiscount: ordered[i]!.discountAmount !== null,
        otherVariant: otherVariant(quotePosition),
      };
    }),
    priceMode: doc.priceMode ?? "netto",
    discount: doc.discount ?? null,
    buyerOrderReference: quote.buyerOrderReference,
    // Feste Beträge des Zahlungsplans gelten für den ganzen Auftrag (quote-document.ts)
    planOnlyComplete: quote.paymentPlanInConfirmation && quote.paymentPlan.some((row) => row.share.kind === "betrag"),
    selection: choices,
    decidedOn: germanToday(quote.decidedAt),
    existing: await orderConfirmationsForQuote(id),
  };
}

export async function listOrderConfirmations(query: { limit: number; offset: number; reference?: ExternalReference; search?: string }) {
  const filter = and(
    query.reference ? byReference(query.reference) : undefined,
    query.search
      ? or(...[table.number, summaryColumns.customer, table.externalId].map((field) => sql`strpos(lower(${field}), lower(${query.search})) > 0`))
      : undefined,
  );
  const [rows, [total]] = await Promise.all([
    db.select(summaryColumns).from(table).where(filter).orderBy(desc(table.issueDate), desc(table.createdAt)).limit(query.limit).offset(query.offset),
    db.select({ count: count() }).from(table).where(filter),
  ]);
  return { data: rows, total: total!.count, limit: query.limit, offset: query.offset };
}

/** Alle Bestätigungen ohne Suche: Die Liste entscheidet damit zwischen Leerzustand und „Kein Treffer“ */
export async function orderConfirmationCount() {
  const [row] = await db.select({ count: count() }).from(table);
  return row!.count;
}

export async function loadOrderConfirmationPdf(id: string) {
  const [row] = await db
    .select({
      pdf: table.pdf,
      sha256: table.pdfSha256,
      number: table.number,
      language: sql<string>`${table.document} ->> 'language'`,
      company: sql<string | null>`${table.document} #>> '{seller,name}'`,
    })
    .from(table)
    .where(eq(table.id, id));
  const pdf = row && (await generatedPdf(row.pdf, row.sha256));
  if (!pdf) return null;
  return { pdf, filename: companyFilename(`${row.language === "en" ? "Order-confirmation" : "Auftragsbestaetigung"}-${row.number}`, row.company, "pdf") };
}
