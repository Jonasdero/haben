import {
  arbeitskostenFelder,
  convertArbeitsanteil,
  convertPrice,
  formatQuantity,
  kontaktSteuerFelder,
  mitFestemSatz,
  outgoingTaxDetailConflict,
  parseDiscount,
  type UnitLabel,
  zahlungsVorgabe,
} from "@haben/core";
import { type InvoiceFormat, texts } from "@haben/dokumente";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { articleDiscount } from "../../../lib/editor-lines.ts";
import { BELEG_POSITIONEN_MAX } from "../../../lib/belegpositionsgrenze.ts";
import { ohneEuKunde } from "../../../lib/eu-kunde.ts";
import { vorgewaehlterAnsprechpartner } from "../../../lib/invoice.ts";
import { LIEFERSCHEINE_JE_RECHNUNG } from "../../../lib/lieferscheine-abrechnen.ts";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { contactPersonProblem, loadCompany, markenprofilFuerBeleg, standardTexte } from "../stammdaten/index.ts";
import { uebernommeneBankverbindung } from "./beleg-bankverbindung.ts";
import { uebernommenesMarkenprofil } from "./beleg-markenprofil.ts";
import { quoteBilledProblem } from "./confirmation-invoice.ts";
import { overlappingConfirmations } from "./confirmation-selection.ts";
import { type BillingNote, billingProblems, notesById } from "./delivery-note-billable.ts";
import { assertSamePeriod } from "./delivery-note-periods.ts";
import { lockConfirmationBilling, lockDeliveryNotes } from "./delivery-note-billed.ts";
import type { DraftInput, LineInput } from "./draft-schema.ts";
import { InvoiceError } from "./invoice-error.ts";
import { assertCustomer, insertDraft } from "./invoice-drafts.ts";
import type { Invoice } from "./invoices.ts";
import { lockQuotes } from "./quote-billing.ts";
import { vergleichbareSteuerangaben } from "./tax-details.ts";

/*
 * Eine Rechnung aus mehreren Lieferscheinen (#3546), auch aus verschiedenen Auftragsbestätigungen oder ohne. Menge und Text
 * kommen aus dem Lieferschein, Preis, Rabatt und Steuersatz aus seiner Bestätigung, ohne sie aus dem Artikel gleicher Nummer
 * und Einheit. Jede Position behält ihren Lieferschein (invoice_lines.delivery_note_id). Der Leistungszeitraum reicht vom
 * ersten bis zum letzten Lieferdatum (§ 14 Abs. 4 Satz 1 Nr. 6 UStG).
 *
 * Bestellnummer (BT-13), Auftragsnummer (BT-14) und Lieferschein (BT-16) gibt es in EN 16931 je Rechnung höchstens einmal:
 * Sie stehen nur da, wenn sie für alle Positionen gelten.
 */

const NOTE_MAX = 2000;

type Confirmation = typeof schema.orderConfirmations.$inferSelect;
type Contact = typeof schema.contacts.$inferSelect;

/** Der Wert, wenn alle denselben haben, sonst undefined */
function common<T>(values: T[]): T | undefined {
  const [first, ...rest] = values;
  return rest.every((value) => JSON.stringify(value) === JSON.stringify(first)) ? first : undefined;
}

/** Was für die ganze Rechnung gilt und deshalb in allen Bestätigungen gleich sein muss */
type Terms = Required<Pick<DraftInput, "taxTreatment" | "taxDetails" | "exemptionReason" | "priceMode" | "language" | "currency" | "discount">>;

const TERM_NAMES = [
  ["currency", "Währung"],
  ["priceMode", "Preisart"],
  ["taxTreatment", "Umsatzsteuer"],
  ["taxDetails", "Umsatzsteuer"],
  ["exemptionReason", "Umsatzsteuer"],
  ["language", "Sprache"],
  ["discount", "Gesamtrabatt"],
] as const satisfies readonly (readonly [keyof Terms, string])[];

type Quote = typeof schema.quotes.$inferSelect;

/** Angebot je Bestätigung in deren Reihenfolge */
async function quotesOf(tx: Tx, confirmations: Confirmation[]): Promise<(Quote | undefined)[]> {
  const ids = confirmations.flatMap((c) => c.quoteId ?? []);
  const rows = ids.length ? await tx.select().from(schema.quotes).where(inArray(schema.quotes.id, ids)) : [];
  return confirmations.map((c) => rows.find((row) => row.id === c.quoteId));
}

/** Zahlungskonto und Ansprechpartner der Angebote, wenn sie für die ganze Rechnung gelten; sonst die Vorgaben des Kunden */
async function agreedOf(tx: Tx, quotes: (Quote | undefined)[], hasFree: boolean, contactId: string) {
  const all = hasFree ? [] : quotes.flatMap((quote) => quote ?? []);
  const complete = all.length > 0 && all.length === quotes.length;
  const person = complete ? common(all.map((quote) => quote.contactPersonId)) : null;
  const personOk = person && (await contactPersonProblem(tx, contactId, person)) === null;
  // Festgeschrieben steht das Konto nur noch als Kopie im Angebot; vergleichen lässt sich erst, was daraus wird
  const accounts: (string | null | undefined)[] = [];
  for (const quote of complete ? all : []) accounts.push(await uebernommeneBankverbindung(tx, quote));
  return {
    contactPersonId: personOk ? person : await contactPersonOf(tx, contactId),
    ...(accounts.length > 0 && new Set(accounts).size === 1 ? { bankverbindungId: accounts[0] } : {}),
  };
}

/** Steuerfelder eines Lieferscheins ohne Bestätigung, wie an einer neuen Rechnung an diesen Kunden */
const freeTax = (contact: Contact, company: { kleinunternehmer: boolean }): Pick<Terms, "taxTreatment" | "taxDetails" | "exemptionReason"> => ({
  taxTreatment: company.kleinunternehmer ? "kleinunternehmer" : "regulaer",
  taxDetails: null,
  exemptionReason: "",
  ...kontaktSteuerFelder(contact, company.kleinunternehmer),
});

/** Andere Behandlung oder Vorschrift nach § 4 UStG; eine fehlende Vorschrift am Kunden widerspricht nicht */
const taxDiffers = (a: Pick<Terms, "taxTreatment" | "taxDetails">, b: Pick<Terms, "taxTreatment" | "taxDetails">) =>
  a.taxTreatment !== b.taxTreatment || outgoingTaxDetailConflict(a.taxTreatment, a.taxDetails, b.taxDetails) !== null;

const vergleichswert = (terms: Terms, key: keyof Terms) => (key === "taxDetails" ? vergleichbareSteuerangaben(terms.taxDetails) : JSON.stringify(terms[key]));

function termsOf(
  confirmations: Confirmation[],
  quotes: (Quote | undefined)[],
  hasFree: boolean,
  contact: Contact,
  company: { kleinunternehmer: boolean },
): Terms {
  if (confirmations.length === 0) {
    return {
      ...freeTax(contact, company),
      priceMode: "netto",
      language: contact.language,
      currency: "EUR",
      discount: null,
    };
  }
  const fixed = confirmations.find((c) => c.document.discount?.kind === "betrag");
  if (fixed) {
    throw new InvoiceError(`Die Auftragsbestätigung ${fixed.number} hat einen festen Gesamtrabatt; sie lässt sich nur dort auf einmal über alles berechnen.`);
  }
  const all = confirmations.map(
    ({ document: doc }, i): Terms => ({
      taxTreatment: doc.taxTreatment ?? "regulaer",
      taxDetails: quotes[i]?.taxDetails ?? doc.taxDetails ?? null,
      exemptionReason: doc.exemptionReason ?? "",
      priceMode: doc.priceMode ?? "netto",
      language: doc.language ?? "de",
      currency: doc.currency ?? "EUR",
      discount: doc.discount ?? null,
    }),
  );
  const terms = all[0]!;
  const [first, ...others] = confirmations;
  for (const [i, other] of others.entries()) {
    const differing = TERM_NAMES.filter(([key]) => vergleichswert(terms, key) !== vergleichswert(all[i + 1]!, key));
    if (differing.length === 0) continue;
    const names = [...new Set(differing.map(([, name]) => name))].join(", ");
    throw new InvoiceError(
      `Die Auftragsbestätigungen ${first!.number} und ${other.number} unterscheiden sich (${names}). Rechne ihre Lieferscheine getrennt ab.`,
    );
  }
  // Ein Gesamtrabatt minderte auch die Positionen freier Lieferscheine
  if (terms.discount && hasFree) {
    throw new InvoiceError(`Die Auftragsbestätigung ${first!.number} hat einen Gesamtrabatt. Rechne Lieferscheine ohne Auftragsbestätigung getrennt ab.`);
  }
  if (hasFree && taxDiffers(terms, freeTax(contact, company))) {
    throw new InvoiceError(
      `Für Lieferscheine ohne Auftragsbestätigung gilt bei diesem Kunden eine andere Umsatzsteuer als in der Auftragsbestätigung ${first!.number}. Rechne sie getrennt ab.`,
    );
  }
  // Privatkunde im EU-Ausland (#3656): Eine Rechnung trägt nur eine Art der Leistung; fehlt die Antwort irgendwo, fragt sie neu
  const antworten = all.map((t) => t.taxDetails?.euConsumer);
  if (new Set(antworten.flatMap((a) => a?.supplyKind ?? [])).size > 1) {
    throw new InvoiceError(
      "Die Auftragsbestätigungen nennen verschiedene Arten der Leistung an Privatkunden im EU-Ausland. Rechne ihre Lieferscheine getrennt ab.",
    );
  }
  return !hasFree && common(antworten) ? terms : { ...terms, taxDetails: ohneEuKunde(terms.taxDetails) };
}

/** Positionen eines Lieferscheins zur Bestätigung mit deren Preisen */
function confirmedLines(note: BillingNote, confirmation: Confirmation): LineInput[] {
  const ordered = new Map(confirmation.document.lines.map((line) => [line.position, line]));
  return note.document.lines.map((line) => {
    const order = ordered.get(line.position)!;
    if (order.discount?.kind === "betrag" && line.quantity !== order.quantity) {
      throw new InvoiceError(
        `Position ${line.position} der Auftragsbestätigung ${confirmation.number} hat einen festen Rabatt; sie lässt sich nur mit der ganzen Menge berechnen.`,
      );
    }
    return {
      ...textOf(line),
      unitPrice: order.unitPrice,
      taxRate: order.taxRate as 1900 | 700 | 0,
      discount: order.discount ?? null,
      arbeitskosten: order.arbeitskosten ?? false,
      arbeitsanteil: order.arbeitsanteil ?? null,
      hidePrice: order.hidePrice ?? false,
      confirmationPosition: line.position,
      deliveryNoteId: note.id,
    };
  });
}

const textOf = (line: BillingNote["document"]["lines"][number]) => ({
  description: line.description,
  detail: line.detail ?? "",
  itemNumber: line.itemNumber ?? "",
  quantity: line.quantity,
  unit: line.unit as UnitLabel,
  heading: line.heading ?? "",
  textAfter: line.textAfter ?? "",
  subtotalAfter: line.subtotalAfter ?? false,
});

/** Artikel zu den freien Lieferscheinen mit dem Rabatt des Kunden, je Nummer und Einheit; mehrdeutige fehlen */
async function articlesFor(tx: Tx, free: BillingNote[], contactId: string) {
  const numbers = [...new Set(free.flatMap((note) => note.document.lines.flatMap((line) => line.itemNumber?.trim() || [])))];
  if (numbers.length === 0) return () => null;
  const a = schema.articles;
  const d = schema.articleDiscounts;
  const rows = await tx
    .select({ article: a, percent: d.discountPercent, amount: d.discountAmount })
    .from(a)
    .leftJoin(d, and(eq(d.articleId, a.id), eq(d.contactId, contactId)))
    .where(and(inArray(a.number, numbers), isNull(a.archivedAt)));
  return (itemNumber: string | undefined, unit: string) => {
    const matches = rows.filter((row) => row.article.number === itemNumber?.trim() && row.article.unit === unit);
    const [match] = matches;
    if (!match || matches.length > 1) return null;
    const discount =
      match.percent !== null
        ? { kind: "prozent" as const, value: match.percent }
        : match.amount !== null
          ? { kind: "betrag" as const, value: match.amount }
          : null;
    return { ...match.article, discounts: discount ? [{ contactId, discount }] : [] };
  };
}

/** Positionen eines freien Lieferscheins: Preis aus dem Artikel, sonst 0 zum Eintragen im Entwurf */
function freeNoteLines(note: BillingNote, contactId: string, article: Awaited<ReturnType<typeof articlesFor>>, terms: Terms): LineInput[] {
  const lines = note.document.lines.map((line): LineInput => {
    // Artikelpreise gelten in Euro
    const match = terms.currency === "EUR" ? article(line.itemNumber, line.unit) : null;
    if (!match) return { ...textOf(line), unitPrice: 0, taxRate: 1900, deliveryNoteId: note.id };
    const { discount } = articleDiscount(match, contactId, formatQuantity(line.quantity), terms.priceMode);
    const parsed = parseDiscount(discount);
    const preisart = match.priceIncludesTax ? "brutto" : "netto";
    const { arbeitskosten, arbeitsanteil } = arbeitskostenFelder(match);
    return {
      ...textOf(line),
      unitPrice: convertPrice(match.unitPrice, match.taxRate, preisart, terms.priceMode),
      taxRate: match.taxRate as 1900 | 700 | 0,
      discount: parsed === "ungültig" ? null : parsed,
      arbeitskosten,
      arbeitsanteil: convertArbeitsanteil(arbeitsanteil, match.taxRate, preisart, terms.priceMode),
      deliveryNoteId: note.id,
    };
  });
  return mitFestemSatz(lines, terms.taxTreatment);
}

/** Die gewählten Lieferscheine nach Lieferdatum; wirft, wenn sich einer nicht abrechnen lässt oder sie verschiedene Kunden haben */
async function selectedNotes(tx: Tx, ids: string[]): Promise<{ notes: BillingNote[]; contactId: string }> {
  const rows = await notesById(tx, ids);
  if (rows.length !== ids.length) throw new InvoiceError("Lieferschein nicht gefunden.");
  const notes = rows.sort(
    (a, b) => a.document.deliveryDate.localeCompare(b.document.deliveryDate) || a.number.localeCompare(b.number, "de", { numeric: true }),
  );
  const problems = await billingProblems(tx, notes, true);
  const [problem] = problems.values();
  if (problem) throw new InvoiceError(problem);
  const contactId = common(notes.map((note) => note.contactId));
  if (!contactId) throw new InvoiceError("Die Lieferscheine gehen an verschiedene Kunden. Rechne sie je Kunde ab.");
  return { notes, contactId };
}

/** Bestätigungen der Lieferscheine; ihre Angebote sind gesperrt und weder am Angebot noch über eine andere Fassung abgerechnet */
async function lockedConfirmations(tx: Tx, notes: BillingNote[]): Promise<Confirmation[]> {
  const ids = [...new Set(notes.flatMap((note) => note.confirmationId ?? []))];
  if (ids.length === 0) return [];
  const rows = await tx.select().from(schema.orderConfirmations).where(inArray(schema.orderConfirmations.id, ids));
  await lockQuotes(tx, [...new Set(rows.flatMap((row) => row.quoteId ?? []))].sort());
  for (const { id, number, quoteId } of rows) {
    const billed = await quoteBilledProblem(quoteId, tx, id);
    if (billed) throw new InvoiceError(billed);
    const others = rows.filter((row) => quoteId && row.quoteId === quoteId && row.id !== id).map((row) => row.id);
    const [overlap] = quoteId ? await overlappingConfirmations(quoteId, id, others, { finalOnly: false }, tx) : [];
    if (overlap) {
      const other = rows.find((row) => row.id === overlap)!;
      throw new InvoiceError(`Die Auftragsbestätigungen ${number} und ${other.number} sind Fassungen derselben Bestellung; rechne nur eine davon ab.`);
    }
  }
  return ids.map((id) => rows.find((row) => row.id === id)!);
}

/** Das gemeinsame Markenprofil der Lieferscheine; gibt es das Profil nicht mehr, das des Kunden */
async function profileOf(tx: Tx, notes: BillingNote[], contact: Contact): Promise<string | null> {
  const [first, ...others] = notes;
  const { seller } = first!.document;
  // Lieferscheine aus der Zeit vor dem ersten Profil nennen keins, für sie gilt das Standardprofil
  const standard = (await markenprofilFuerBeleg(tx, null))?.id;
  const profileId = (note: BillingNote) => note.document.seller.profil?.id ?? standard;
  const other = others.find((note) => profileId(note) !== profileId(first!));
  if (other) {
    throw new InvoiceError(`Die Lieferscheine ${first!.number} und ${other.number} haben verschiedene Markenprofile. Rechne sie getrennt ab.`);
  }
  const profile = await uebernommenesMarkenprofil(tx, { letterheadProfileId: null, seller });
  return profile === undefined ? contact.letterheadProfileId : profile;
}

async function contactPersonOf(tx: Tx, contactId: string): Promise<string | null> {
  const p = schema.contactPersons;
  const persons = await tx
    .select({ id: p.id, contactId: p.contactId, isDefault: p.isDefault, deactivated: sql<boolean>`${p.deactivatedAt} is not null` })
    .from(p)
    .where(eq(p.contactId, contactId));
  return vorgewaehlterAnsprechpartner(persons, contactId) || null;
}

/** Bestellung, Auftrag und Lieferschein der Rechnung; leer, sobald sie nicht für alle Lieferscheine gelten */
function referencesOf(notes: BillingNote[], confirmations: Confirmation[]) {
  const [only] = notes.length === 1 ? notes : [];
  const sellerOrders = notes.map((note) => {
    const confirmation = confirmations.find((c) => c.id === note.confirmationId);
    return confirmation ? confirmation.document.references?.sellerOrder || confirmation.number : "";
  });
  return {
    buyerOrderReference: common(notes.map((note) => note.document.references?.buyerOrder ?? "")) ?? "",
    sellerOrderReference: common(sellerOrders) ?? "",
    despatchAdviceReference: only?.number ?? "",
  };
}

/** Rechnungsentwurf aus festgeschriebenen Lieferscheinen eines Kunden; die Lieferscheine bleiben, wie sie sind */
export async function deliveryNotesToInvoice(actor: string, noteIds: string[], today: string): Promise<Invoice> {
  const ids = [...new Set(noteIds)];
  if (ids.length === 0) throw new InvoiceError("Wähle mindestens einen Lieferschein.");
  if (ids.length > LIEFERSCHEINE_JE_RECHNUNG) {
    throw new InvoiceError(`Eine Rechnung nimmt höchstens ${LIEFERSCHEINE_JE_RECHNUNG} Lieferscheine auf.`);
  }
  return withActor(actor, async (tx) => {
    // Reihenfolge überall: Bestätigungen, Lieferscheine, Angebote; so sieht „Rechnung erstellen“ an der Bestätigung diesen Entwurf
    await lockConfirmationBilling(tx);
    await lockDeliveryNotes(tx);
    const { notes, contactId } = await selectedNotes(tx, ids);
    await assertCustomer(tx, contactId);
    const confirmations = await lockedConfirmations(tx, notes);
    const company = await loadCompany(tx);
    const [contact] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, contactId));
    const free = notes.filter((note) => !note.confirmationId);
    const quotes = await quotesOf(tx, confirmations);
    const terms = termsOf(confirmations, quotes, free.length > 0, contact!, company);
    await assertSamePeriod(tx, notes);
    const article = await articlesFor(tx, free, contactId);
    const lines = notes.flatMap((note) => {
      const confirmation = confirmations.find((c) => c.id === note.confirmationId);
      return confirmation ? confirmedLines(note, confirmation) : freeNoteLines(note, contactId, article, terms);
    });
    if (lines.length > BELEG_POSITIONEN_MAX) {
      throw new InvoiceError(`Die Lieferscheine haben zusammen ${lines.length} Positionen; eine Rechnung nimmt höchstens ${BELEG_POSITIONEN_MAX} auf.`);
    }
    const letterheadProfileId = await profileOf(tx, notes, contact!);
    const footer = texts(terms.language).fromDeliveryNotes(notes.map((note) => note.number));
    const format: InvoiceFormat = contact!.defaultFormat ?? (contact!.leitwegId ? "xrechnung-cii" : company.defaultFormat);
    const input: DraftInput = {
      contactId,
      ...(await agreedOf(tx, quotes, free.length > 0, contactId)),
      letterheadProfileId,
      issueDate: today,
      serviceFrom: notes[0]!.document.deliveryDate,
      serviceTo: notes.at(-1)!.document.deliveryDate,
      ...zahlungsVorgabe(company, contact),
      format,
      intro: (await standardTexte("rechnung", letterheadProfileId, tx)).kopf,
      note: footer.length > NOTE_MAX ? "" : footer,
      ...referencesOf(notes, confirmations),
      ...terms,
      groupedNumbering: common(notes.map((note) => note.document.groupedNumbering ?? false)) ?? false,
      deliveryAddress: common(notes.map((note) => note.document.deliveryAddress ?? null)) ?? null,
      lines,
    };
    const [onlyConfirmation] = confirmations.length === 1 && free.length === 0 ? confirmations : [];
    return insertDraft(tx, input, { orderConfirmationId: onlyConfirmation?.id ?? null });
  });
}
