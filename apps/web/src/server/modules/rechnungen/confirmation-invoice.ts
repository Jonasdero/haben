import { deliveredPeriod, type Delivery, keepLayout, LINE_DETAIL_MAX, type UnitLabel, zahlungsVorgabe } from "@haben/core";
import { texts } from "@haben/dokumente";
import { and, eq, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { contactPersonProblem, loadCompany, standardTexte } from "../stammdaten/index.ts";
import { uebernommeneBankverbindung } from "./beleg-bankverbindung.ts";
import { uebernommenesMarkenprofil } from "./beleg-markenprofil.ts";
import { mitVorlage } from "./beleg-platzhalter.ts";
import { cancelledIds } from "./cancelled-invoices.ts";
import { invoicedByPosition } from "./confirmation-invoiced.ts";
import { billsConfirmation, lockConfirmationBilling } from "./delivery-note-billed.ts";
import { deliveriesOfConfirmation, orderState, withDetail } from "./delivery-notes.ts";
import type { DraftInput } from "./draft-schema.ts";
import type { ExternalReference } from "./external-reference.ts";
import { insertDraft } from "./invoice-drafts.ts";
import { InvoiceError } from "./invoice-error.ts";
import type { Invoice } from "./invoices.ts";
import { confirmationInvoiceOfQuote, lockQuotes } from "./quote-billing.ts";
import { LineDetailError } from "./quote-line-details.ts";

/*
 * Rechnung zur Auftragsbestätigung (#2828): ein Entwurf mit den Positionen der Bestätigung und der Menge, die noch nicht
 * berechnet ist, wahlweise nur der gelieferten. Einzelpreis, Rabatt und Steuersatz bleiben, der Betrag folgt der Menge.
 * Mehrere Rechnungen je Bestätigung sind möglich; je Zeile hält invoice_lines.confirmation_position die Position fest.
 * Berechnet ist, was auf Rechnungen zur Bestätigung oder zu ihren Lieferscheinen (#3546) steht, die nicht festgeschrieben
 * storniert sind, abzüglich der Mengen, die ihre festgeschriebenen Korrekturen zurücknehmen (#3845). Mehr als bestätigt ist ein Hinweis, keine Sperre, wie beim
 * Lieferschein; neben anderen Bestätigungen des Angebots zählt die berechnete Menge dann mit (confirmation-selection.ts).
 */

export class ConfirmationInvoiceError extends InvoiceError {}

/** Rechnungen zur Bestätigung und zu ihrem Angebot, auch Abschläge und Entwürfe, ohne Stornos und ohne festgeschrieben stornierte */
export async function invoicesOfConfirmation(confirmationId: string, quoteId: string | null) {
  const inv = schema.invoices;
  return db
    .select({ id: inv.id, number: inv.number, status: inv.status, kind: inv.kind, variant: inv.variant })
    .from(inv)
    .where(
      and(
        or(billsConfirmation(sql`${confirmationId}`), quoteId ? eq(inv.quoteId, quoteId) : undefined),
        sql`${inv.kind} <> 'storno'`,
        sql`not exists (select 1 from invoices s where s.corrects_id = ${inv.id} and s.kind = 'storno' and s.status = 'final')`,
      ),
    )
    .orderBy(inv.issueDate, inv.createdAt);
}

/** Rahmen eines Rechnungsentwurfs zur Bestätigung: je Position bestätigt und von den übrigen Rechnungen und Entwürfen berechnet */
export async function confirmationFrame(invoiceId: string) {
  const inv = schema.invoices;
  const [invoice] = await db.select({ confirmationId: inv.orderConfirmationId, kind: inv.kind, status: inv.status }).from(inv).where(eq(inv.id, invoiceId));
  if (!invoice?.confirmationId || invoice.kind !== "rechnung" || invoice.status !== "draft") return [];
  const [{ order }, { final, drafts }] = await Promise.all([orderState(db, invoice.confirmationId), invoicedByPosition(db, invoice.confirmationId, invoiceId)]);
  return order.map((line) => ({
    position: line.position,
    unit: line.unit,
    confirmed: line.quantity,
    others: (final.get(line.position) ?? 0) + (drafts.get(line.position) ?? 0),
  }));
}

export interface ConfirmationInvoiceOptions {
  /** Menge je Position der Bestätigung; fehlt = je Position, was noch nicht berechnet ist (auch nicht in Entwürfen) */
  quantities?: { position: number; quantity: number }[];
  /** Ohne quantities: „geliefert“ berechnet nur, was festgeschriebene Lieferscheine geliefert haben, mit deren Lieferdaten als Leistungszeitraum */
  scope?: "offen" | "geliefert";
  /** Text je Position, in einer neuen Zeile an deren Positionstext angehängt (Seriennummern) */
  lineDetails?: { position: number; detail: string }[];
  /** fehlt = die der Bestätigung, null = wie Rechnungsanschrift */
  deliveryAddress?: DraftInput["deliveryAddress"];
  /** Zahlungsart samt Zahlungsweg und -datum (#3530); fehlt = Überweisung */
  payment?: Pick<DraftInput, "paymentMethod" | "paidVia" | "paidOn">;
  /** Fußtext; fehlt = Verweis auf die Bestätigung */
  note?: string;
  reference?: ExternalReference;
}

type Order = Awaited<ReturnType<typeof orderState>>["order"];

/** Menge je Position für die neue Rechnung; nur Positionen über 0. Mit `deliveries` höchstens, was sie geliefert haben */
function chosenQuantities(
  order: Order,
  invoiced: Awaited<ReturnType<typeof invoicedByPosition>>,
  options: ConfirmationInvoiceOptions,
  deliveries: Delivery[] | null,
) {
  if (options.quantities) {
    const known = new Set(order.map((line) => line.position));
    const seen = new Set<number>();
    options.quantities.forEach(({ position }, i) => {
      if (!known.has(position))
        throw new LineDetailError(`Position ${position} gehört nicht zur Auftragsbestätigung.`, { felder: [`quantities.${i}.position`] });
      if (seen.has(position)) throw new LineDetailError(`Position ${position} steht zweimal in quantities.`, { felder: [`quantities.${i}.position`] });
      seen.add(position);
    });
    return new Map(options.quantities.filter((q) => q.quantity > 0).map((q) => [q.position, q.quantity]));
  }
  return new Map(
    order.flatMap((line) => {
      const delivered = deliveries?.filter((d) => d.position === line.position).reduce((sum, d) => sum + d.quantity, 0);
      const base = Math.min(delivered ?? line.quantity, line.quantity);
      const open = base - (invoiced.final.get(line.position) ?? 0) - (invoiced.drafts.get(line.position) ?? 0);
      return open > 0 ? [[line.position, open] as const] : [];
    }),
  );
}

/**
 * Leistungszeitraum der neuen Rechnung: der aus der Bestätigung; „Nur Geliefertes“ nennt die Lieferdaten der Lieferscheine,
 * die es berechnet, denn die Rechnung braucht den Zeitpunkt der Lieferung (§ 14 Abs. 4 Satz 1 Nr. 6 UStG), nicht den geplanten
 */
function servicePeriod(
  { serviceFrom = null, serviceTo = null }: { serviceFrom?: string | null; serviceTo?: string | null },
  invoiced: Awaited<ReturnType<typeof invoicedByPosition>>,
  chosen: Map<number, number>,
  deliveries: Delivery[] | null,
) {
  const period = deliveries && deliveredPeriod(deliveries, invoiced.perInvoice, chosen);
  return period ? { serviceFrom: period.from, serviceTo: period.to } : { serviceFrom, serviceTo };
}

/**
 * Feste Rabattbeträge gelten für die ganze Menge. Bei einer Teilmenge stimmten sie nicht mehr: dann nur die ganze Position
 * bzw. die ganze Bestätigung in einer Rechnung, sonst den Rabatt im Entwurf von Hand anpassen.
 */
function fixedDiscountProblem(order: Order, chosen: Map<number, number>, document: { discount?: { kind: string } }, firstInvoice: boolean): string | null {
  const partial = order.find((line) => line.discount?.kind === "betrag" && chosen.has(line.position) && chosen.get(line.position) !== line.quantity);
  if (partial) return `Position ${partial.position} hat einen festen Rabatt; sie lässt sich nur mit der ganzen Menge berechnen.`;
  const whole = firstInvoice && order.every((line) => chosen.get(line.position) === line.quantity);
  if (document.discount?.kind === "betrag" && !whole) {
    return "Die Auftragsbestätigung hat einen festen Gesamtrabatt; sie lässt sich nur auf einmal über alles berechnen.";
  }
  return null;
}

/** Hängt den Text je Position an; nur an Positionen dieser Rechnung */
function linesWithDetails<L extends { position: number; detail?: string }>(lines: L[], details: { position: number; detail: string }[]) {
  const textOf = new Map(lines.map((line) => [line.position, line.detail ?? ""]));
  details.forEach(({ position, detail }, i) => {
    const current = textOf.get(position);
    if (current === undefined)
      throw new LineDetailError(`Position ${position} wird mit dieser Rechnung nicht berechnet.`, { felder: [`lineDetails.${i}.position`] });
    const text = withDetail(current, detail);
    if (text.length > LINE_DETAIL_MAX)
      throw new LineDetailError(`Der Text der Position ${position} wäre länger als ${LINE_DETAIL_MAX} Zeichen.`, { felder: [`lineDetails.${i}.detail`] });
    textOf.set(position, text);
  });
  return lines.map((line) => ({ ...line, detail: textOf.get(line.position)! }));
}

/**
 * Grund, warum das Angebot schon am Angebot oder über eine andere seiner Bestätigungen abgerechnet wird, sonst null; die Karte
 * an der Bestätigung zeigt ihn statt des Knopfs. Eine Bestätigung, die sich mit einer anderen überschneidet, ist eine neue Fassung
 * derselben Bestellung (#3182).
 */
export async function quoteBilledProblem(quoteId: string | null, q: Db | Tx = db, confirmationId?: string): Promise<string | null> {
  if (!quoteId) return null;
  const otherConfirmation = confirmationId ? await confirmationInvoiceOfQuote(quoteId, q, confirmationId) : null;
  if (otherConfirmation) return otherConfirmation;
  const [quote] = await q.select({ invoiceId: schema.quotes.invoiceId }).from(schema.quotes).where(eq(schema.quotes.id, quoteId));
  const inv = schema.invoices;
  const [billed] = await q
    .select({ number: inv.number })
    .from(inv)
    .where(and(eq(inv.quoteId, quoteId), eq(inv.kind, "rechnung"), sql`${inv.id} not in (${cancelledIds})`))
    .limit(1);
  if (!billed && !quote?.invoiceId) return null;
  return `Das Angebot zur Auftragsbestätigung wird schon am Angebot abgerechnet${billed?.number ? ` (Rechnung ${billed.number})` : ""}; dort weiter.`;
}

/**
 * Das Angebot der Bestätigung sperren und prüfen, dass es nicht schon am Angebot abgerechnet wird: Rechnung aus dem Angebot,
 * Abschlag oder Schlussrechnung rechnen das ganze Angebot ab, eine Teilrechnung dazu rechnete doppelt.
 * ponytail: Teilrechnungen deshalb nur ohne Abschläge; verrechnen müsste sie die Schlussrechnung.
 */
async function lockedQuote(tx: Tx, quoteId: string | null, confirmationId: string) {
  if (!quoteId) return null;
  await lockQuotes(tx, [quoteId]);
  const problem = await quoteBilledProblem(quoteId, tx, confirmationId);
  if (problem) throw new ConfirmationInvoiceError(problem);
  const [quote] = await tx.select().from(schema.quotes).where(eq(schema.quotes.id, quoteId));
  return quote ?? null;
}

/** Rechnungsentwurf zur Auftragsbestätigung; die Bestätigung bleibt, wie sie ist */
export async function confirmationToInvoice(actor: string, confirmationId: string, today: string, options: ConfirmationInvoiceOptions = {}): Promise<Invoice> {
  return withActor(actor, async (tx) => {
    // ponytail: eine Sperre für alle Bestätigungen, Rechnungen dazu entstehen selten gleichzeitig
    await lockConfirmationBilling(tx);
    const { confirmation, order } = await orderState(tx, confirmationId);
    const quote = await lockedQuote(tx, confirmation.quoteId, confirmationId);
    const invoiced = await invoicedByPosition(tx, confirmationId);
    // Menge und Zeitraum aus denselben Zeilen, sonst passten sie nach einem gleichzeitigen Storno nicht zusammen
    const deliveries = options.scope === "geliefert" && !options.quantities ? await deliveriesOfConfirmation(tx, confirmationId) : null;
    const chosen = chosenQuantities(order, invoiced, options, deliveries);
    if (chosen.size === 0) {
      throw new ConfirmationInvoiceError(
        options.scope === "geliefert" ? "Es ist nichts geliefert, das noch nicht berechnet ist." : "Alle Positionen sind schon berechnet.",
      );
    }
    const doc = confirmation.document;
    // Eine ganz zurückgenommene Rechnung steht mit Menge 0 da
    const firstInvoice = [...invoiced.final.values(), ...invoiced.drafts.values()].every((quantity) => quantity === 0);
    const discountProblem = fixedDiscountProblem(order, chosen, doc, firstInvoice);
    if (discountProblem) throw new ConfirmationInvoiceError(discountProblem);

    const company = await loadCompany(tx);
    const [contact] = confirmation.contactId ? await tx.select().from(schema.contacts).where(eq(schema.contacts.id, confirmation.contactId)) : [];
    const t = texts(doc.language ?? "de");
    const lines = linesWithDetails(
      // Überschrift und Zwischensumme einer nicht berechneten Position gehen auf die übrigen über (#2084)
      keepLayout(order, (line) => chosen.has(line.position)),
      options.lineDetails ?? [],
    );
    const contactPersonId =
      quote?.contactPersonId && (await contactPersonProblem(tx, quote.contactId, quote.contactPersonId)) === null ? quote.contactPersonId : null;
    // Das Markenprofil des Angebots, ohne Angebot das der Bestätigung (#245)
    const uebernommen = await uebernommenesMarkenprofil(tx, quote ?? { letterheadProfileId: null, seller: doc.seller });
    // Gibt es das nicht mehr, gilt das des Kunden, für Gestaltung und Kopftext dasselbe
    const letterheadProfileId = uebernommen === undefined ? (contact?.letterheadProfileId ?? null) : uebernommen;
    const input: DraftInput = {
      contactId: confirmation.contactId,
      contactPersonId,
      ...(quote ? { bankverbindungId: await uebernommeneBankverbindung(tx, quote) } : {}),
      letterheadProfileId,
      issueDate: today,
      ...servicePeriod(doc, invoiced, chosen, deliveries),
      ...zahlungsVorgabe(company, contact),
      format: contact?.defaultFormat ?? (contact?.leitwegId ? "xrechnung-cii" : company.defaultFormat),
      intro: quote ? mitVorlage(quote).intro : (await standardTexte("rechnung", letterheadProfileId, tx)).kopf,
      note: options.note ?? t.fromConfirmation(confirmation.number, t.date(confirmation.issueDate)),
      buyerOrderReference: doc.references?.buyerOrder ?? "",
      // Eigene Auftragsnummer (BT-14) der Bestätigung, sonst ihre Nummer, wie referencesFromQuote beim Angebot
      sellerOrderReference: doc.references?.sellerOrder || confirmation.number,
      despatchAdviceReference: "",
      taxTreatment: doc.taxTreatment ?? "regulaer",
      exemptionReason: doc.exemptionReason ?? "",
      taxDetails: quote?.taxDetails ?? doc.taxDetails ?? null,
      priceMode: doc.priceMode ?? "netto",
      groupedNumbering: doc.groupedNumbering ?? false,
      deliveryAddress: options.deliveryAddress === undefined ? (doc.deliveryAddress ?? null) : options.deliveryAddress,
      language: doc.language ?? "de",
      currency: doc.currency ?? "EUR",
      discount: doc.discount ?? null,
      ...options.payment,
      lines: lines.map((line) => ({
        description: line.description,
        detail: line.detail,
        itemNumber: line.itemNumber ?? "",
        quantity: chosen.get(line.position)!,
        unit: line.unit as UnitLabel,
        unitPrice: line.unitPrice,
        taxRate: line.taxRate as 1900 | 700 | 0,
        discount: line.discount ?? null,
        arbeitskosten: line.arbeitskosten ?? false,
        arbeitsanteil: line.arbeitsanteil ?? null,
        heading: line.heading ?? "",
        textAfter: line.textAfter ?? "",
        subtotalAfter: line.subtotalAfter ?? false,
        hidePrice: line.hidePrice ?? false,
        confirmationPosition: line.position,
      })),
    };
    return insertDraft(tx, input, { orderConfirmationId: confirmationId, ...options.reference });
  });
}
