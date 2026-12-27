import {
  arbeitskostenAnteilGesamt,
  arbeitskostenFelder,
  discountFromColumns,
  outgoingTaxDetailConflict,
  type PriceMode,
  TAX_TREATMENTS,
  totalsFromTaxes,
  type TaxBreakdown,
  type TaxTreatment,
  type UnitLabel,
} from "@haben/core";
import { texts } from "@haben/dokumente";
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { cancelledIds } from "./cancelled-invoices.ts";
import { effectivePriceMode, type DraftInput, type LineInput } from "./draft-schema.ts";
import { DRAFT_CHANGED } from "./draft-version.ts";
import { InvoiceError } from "./invoice-error.ts";
import { correctionBases } from "./invoice-taxes.ts";
import type { Invoice, InvoiceLine } from "./invoices.ts";
import { positionenMitVorgabe } from "./rechnungs-kostenstellen.ts";

/* Abschlagsrechnungen, die eine Schlussrechnung abzieht: offene Abschläge, Abzugspositionen und ihre Prüfung */

/**
 * Schlussrechnungen, die eine Abschlagsrechnung schon abziehen (festgeschrieben, nicht storniert),
 * je Abschlagsrechnung die Nummer der Schlussrechnung
 */
export async function deductedElsewhere(abschlagIds: string[], exceptInvoiceId: string | null, q: Db | Tx = db): Promise<Map<string, string>> {
  if (abschlagIds.length === 0) return new Map();
  const rows = await q
    .select({ abschlag: schema.invoiceLines.deductionOf, number: schema.invoices.number })
    .from(schema.invoiceLines)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.invoiceLines.invoiceId))
    .where(
      and(
        inArray(schema.invoiceLines.deductionOf, abschlagIds),
        // Nur Schlussrechnungen ziehen ab; Storno und Korrektur tragen den Abzug nur für die Grundlage des Gesamtrabatts mit
        eq(schema.invoices.kind, "rechnung"),
        eq(schema.invoices.status, "final"),
        sql`${schema.invoices.id} not in (${cancelledIds})`,
        exceptInvoiceId ? ne(schema.invoices.id, exceptInvoiceId) : undefined,
      ),
    );
  return new Map(rows.map((r) => [r.abschlag!, r.number ?? ""]));
}

/**
 * Festgeschriebene Abschlagsrechnungen, die noch keine Schlussrechnung abzieht, mit dem Betrag, der nach ihren
 * festgeschriebenen Korrekturen übrig ist: Abzusetzen sind die vereinnahmten Teilentgelte und die auf sie entfallenden
 * Steuerbeträge (§ 14 Abs. 5 Satz 2 UStG, https://www.gesetze-im-internet.de/ustg_1980/__14.html, #3861). Eine
 * vollständig berichtigte hat keine Sätze mehr.
 */
async function nichtAbgezogene(exceptInvoiceId: string | null, q: Db | Tx) {
  const rows = await q
    .select()
    .from(schema.invoices)
    .where(
      and(
        eq(schema.invoices.kind, "rechnung"),
        eq(schema.invoices.variant, "abschlag"),
        eq(schema.invoices.status, "final"),
        sql`${schema.invoices.id} not in (${cancelledIds})`,
      ),
    )
    .orderBy(asc(schema.invoices.issueDate), asc(schema.invoices.number));
  const taken = await deductedElsewhere(
    rows.map((r) => r.id),
    exceptInvoiceId,
    q,
  );
  const open = rows.filter((r) => !taken.has(r.id));
  // Beträge in der Währung der Abschlagsrechnung: Die Schlussrechnung zieht sie in ihrer eigenen Währung ab (#516)
  const staende = await correctionBases(
    q,
    open.map((r) => r.id),
  );
  return open.map((r) => ({
    id: r.id,
    contactId: r.contactId,
    quoteId: r.quoteId,
    number: r.number!,
    issueDate: r.issueDate,
    advanceType: r.advanceType,
    propertyRetention: r.propertyRetention,
    groupedNumbering: r.groupedNumbering,
    taxTreatment: r.taxTreatment,
    currency: r.currency,
    exemptionReason: r.exemptionReason,
    taxDetails: r.taxDetails,
    priceMode: r.priceMode,
    ...abzug(staende.get(r.id)!.document),
  }));
}

/** Summen und Netto und Steuer je Steuersatz, wie sie abgezogen werden; ein ganz zurückgenommener Satz fehlt */
function abzug(stand: TaxBreakdown[]) {
  const { net, tax, gross, taxes } = totalsFromTaxes(stand.filter((t) => t.base !== 0));
  return { net, tax, gross, rates: taxes };
}

export type OpenAbschlag = Awaited<ReturnType<typeof nichtAbgezogene>>[number];

/** Abschlagsrechnungen, die eine Schlussrechnung noch abziehen kann */
export async function openAbschlaege(exceptInvoiceId: string | null = null, q: Db | Tx = db): Promise<OpenAbschlag[]> {
  return (await nichtAbgezogene(exceptInvoiceId, q)).filter((a) => a.rates.length > 0);
}

/**
 * Abzugspositionen der Schlussrechnung: je Abschlagsrechnung und verbliebenem Steuersatz eine negative Position,
 * bei Bruttopreisen über Netto und Umsatzsteuer der Abschlagsrechnung
 */
export function deductionLinesFor(
  abschlaege: OpenAbschlag[],
  language: "de" | "en",
  taxTreatment: TaxTreatment,
  priceMode: PriceMode,
  currency = "EUR",
): LineInput[] {
  // Beträge in der Währung der Schlussrechnung, in der die Abschläge stehen (#516)
  const t = texts(language, currency);
  return abschlaege.flatMap((a) =>
    a.rates.map((r) => ({
      description: t.deduction(a.number, t.date(a.issueDate), t.money(r.base), TAX_TREATMENTS[taxTreatment].showsVat ? t.money(r.tax) : null),
      quantity: 1000,
      unit: "Psch." as UnitLabel,
      unitPrice: -(priceMode === "brutto" ? r.base + r.tax : r.base),
      taxRate: r.rate as 1900 | 700 | 0,
      deductionOf: a.id,
    })),
  );
}

/**
 * Für die Detailseite: welche Abschläge eine Schlussrechnung abzieht, wo eine Abschlagsrechnung abgezogen ist und ob nach
 * ihren Korrekturen etwas abzuziehen bleibt (#3861)
 */
export async function abschlagLinks(invoiceId: string) {
  const deducts = await db
    .selectDistinct({ id: schema.invoices.id, number: schema.invoices.number })
    .from(schema.invoiceLines)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.invoiceLines.deductionOf))
    .where(eq(schema.invoiceLines.invoiceId, invoiceId));
  const deductedIn = await db
    .selectDistinct({ id: schema.invoices.id, number: schema.invoices.number, status: schema.invoices.status })
    .from(schema.invoiceLines)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.invoiceLines.invoiceId))
    .where(and(eq(schema.invoiceLines.deductionOf, invoiceId), eq(schema.invoices.kind, "rechnung"), sql`${schema.invoices.id} not in (${cancelledIds})`));
  const stand = (await correctionBases(db, [invoiceId])).get(invoiceId)!;
  return { deducts, deductedIn, abziehbar: abzug(stand.document).rates.length > 0 };
}

/** Prüft die gewählten Abschlagsrechnungen; leere Liste = in Ordnung. `chosen` steht wie im Editor nach Datum und Nummer */
export async function deductionProblems(
  invoiceId: string | null,
  input: Pick<DraftInput, "contactId" | "deducts" | "taxTreatment" | "taxDetails" | "currency">,
  q: Db | Tx = db,
) {
  const ids = [...new Set(input.deducts ?? [])];
  const open = await nichtAbgezogene(invoiceId, q);
  const problems: string[] = [];
  const chosen: OpenAbschlag[] = [];
  for (const id of ids) {
    const abschlag = open.find((a) => a.id === id);
    if (!abschlag) {
      const [row] = await q.select({ number: schema.invoices.number }).from(schema.invoices).where(eq(schema.invoices.id, id));
      const taken = (await deductedElsewhere([id], invoiceId, q)).get(id);
      problems.push(
        taken
          ? `Abschlagsrechnung ${row?.number ?? ""} ist schon in Schlussrechnung ${taken} abgezogen`
          : `Abschlagsrechnung ${row?.number ?? id} ist nicht festgeschrieben oder storniert`,
      );
    } else if (abschlag.rates.length === 0) problems.push(`Abschlagsrechnung ${abschlag.number} ist vollständig berichtigt, es bleibt nichts abzuziehen`);
    else if (abschlag.contactId !== input.contactId) problems.push(`Abschlagsrechnung ${abschlag.number} gehört zu einem anderen Kunden`);
    // Beträge in verschiedenen Währungen lassen sich nicht gegeneinander abziehen (#516)
    else if (abschlag.currency !== (input.currency ?? "EUR")) problems.push(`Abschlagsrechnung ${abschlag.number} steht in einer anderen Währung`);
    else if (abschlag.taxTreatment !== (input.taxTreatment ?? "regulaer"))
      problems.push(`Abschlagsrechnung ${abschlag.number} hat eine andere Umsatzsteuer-Behandlung`);
    else {
      // Ungeklärte Angaben dürfen keinen bekannten Widerspruch zwischen anderen Abschlägen verdecken.
      // Produktgrenze: https://github.com/Speicherstadt/haben/issues/433#issuecomment-6853419682
      const conflict = [input.taxDetails, ...chosen.map((a) => a.taxDetails)]
        .map((details) => outgoingTaxDetailConflict(input.taxTreatment ?? "regulaer", abschlag.taxDetails, details))
        .find((problem) => problem !== null);
      if (conflict === "exemption") problems.push(`Abschlagsrechnung ${abschlag.number} hat eine andere Befreiungsvorschrift`);
      else if (conflict === "foreignPlace") problems.push(`Abschlagsrechnung ${abschlag.number} hat einen anderen tatsächlichen Leistungsort`);
      else chosen.push(abschlag);
    }
  }
  return { problems, chosen: open.filter((a) => chosen.includes(a)) };
}

export interface DeductionOptions {
  /** Die REST-API lehnt schon am Entwurf ab, was der Editor zeigt und erst das Festschreiben sperrt (#3873) */
  checkDeductions?: boolean;
  gezeigt?: GezeigterAbzug[];
}

/**
 * Beträge je Abschlag und Satz, die das Formular abzieht; beim Speichern vor dem Festschreiben und der PDF. Der Stand des
 * Entwurfs (draft-version.ts) kennt bloß gespeicherte Abschläge, im Formular kann schon ein weiterer gewählt sein (#3861)
 */
export type GezeigterAbzug = Pick<TaxBreakdown, "rate" | "base" | "tax">;

const abzugText = (raten: readonly GezeigterAbzug[]) => raten.map((r) => `${r.rate}:${r.base}:${r.tax}`).join();

/** Positionen einer Rechnung samt Abzügen bei der Schlussrechnung; die Abschläge geprüft in der Transaktion, die speichert */
export async function allLines(tx: Tx, invoiceId: string | null, input: DraftInput, gezeigt?: GezeigterAbzug[]): Promise<LineInput[]> {
  const positionen = await positionenMitVorgabe(tx, input);
  if (input.variant !== "schluss") return positionen;
  const { problems, chosen } = await deductionProblems(invoiceId, input, tx);
  if (problems.length > 0) throw new InvoiceError(`${problems.join(", ")}.`, { felder: ["deducts"] });
  if (gezeigt && abzugText(gezeigt) !== abzugText(chosen.flatMap((a) => a.rates))) throw new InvoiceError(DRAFT_CHANGED);
  return [
    ...positionen,
    ...deductionLinesFor(chosen, input.language ?? "de", input.taxTreatment ?? "regulaer", effectivePriceMode(input), input.currency ?? "EUR"),
  ];
}

/** Warum die Abzüge einer Schlussrechnung nicht zu ihrer Leistung passen, sonst null */
export const deductionExcess = (invoice: Pick<Invoice, "variant" | "gross">): string | null =>
  invoice.variant === "schluss" && invoice.gross < 0 ? "Die Abschläge übersteigen die Gesamtleistung" : null;

/**
 * `gross` in der Währung der Rechnung: Ohne Kurs stehen am Entwurf 0 Euro. Ohne Abzug liegt eine negative Summe an den
 * eigenen Positionen; das meldet wie bei jeder Rechnung erst das Festschreiben
 */
export function assertDeductionsCovered(invoice: Pick<Invoice, "variant" | "gross">, lines: readonly LineInput[]) {
  const problem = lines.some((line) => line.deductionOf) ? deductionExcess(invoice) : null;
  if (problem) throw new InvoiceError(`${problem}.`, { felder: ["deducts"] });
}

/**
 * Gewählte Abschlagsrechnungen, deren gespeicherte Abzugspositionen nicht mehr stimmen: Seit dem Speichern ist eine
 * Korrektur festgeschrieben worden (#3861). Der Entwurf zeigt dann noch den alten Betrag; neu gerechnet wird er erst beim
 * Speichern, damit nichts anderes festgeschrieben wird, als die Person gesehen hat (draft-version.ts).
 */
function veralteteAbzuege(invoice: Invoice, lines: readonly InvoiceLine[], chosen: OpenAbschlag[]): OpenAbschlag[] {
  const betraege = (positionen: readonly { taxRate: number; unitPrice: number }[]) =>
    positionen
      .map((l) => `${l.taxRate}:${l.unitPrice}`)
      .sort()
      .join();
  return chosen.filter((a) => {
    const jetzt = deductionLinesFor([a], invoice.language, invoice.taxTreatment, invoice.priceMode, invoice.currency);
    return betraege(jetzt) !== betraege(lines.filter((l) => l.deductionOf === a.id));
  });
}

/**
 * Muss ein Entwurf neu gespeichert werden, damit seine Abzüge wieder stimmen? Dann ist eine Abschlagsrechnung seither
 * berichtigt, storniert oder anderswo abgezogen, und der Editor lässt „Speichern“ gleich nach dem Öffnen zu.
 */
export async function abzugVeraltet(invoice: Invoice, lines: readonly InvoiceLine[], q: Db | Tx = db): Promise<boolean> {
  if (invoice.status !== "draft" || invoice.variant !== "schluss") return false;
  const ids = deductionIds(lines);
  const offen = (await openAbschlaege(invoice.id, q)).filter((a) => ids.includes(a.id));
  return offen.length < ids.length || veralteteAbzuege(invoice, lines, offen).length > 0;
}

/** Prüft die Abzüge einer gespeicherten Schlussrechnung vor dem Festschreiben; leere Liste = in Ordnung */
export async function storedDeductionProblems(invoice: Invoice, lines: readonly InvoiceLine[], q: Db | Tx = db): Promise<string[]> {
  const { contactId, taxTreatment, taxDetails, currency } = invoice;
  const { problems, chosen } = await deductionProblems(invoice.id, { contactId, deducts: deductionIds(lines), taxTreatment, taxDetails, currency }, q);
  const veraltet = veralteteAbzuege(invoice, lines, chosen).map(
    (a) => `Abschlagsrechnung ${a.number} ist inzwischen berichtigt. Speichere den Entwurf neu, damit er den verbliebenen Betrag abzieht`,
  );
  return [...problems, ...veraltet];
}

/** Abschlagsrechnungen, die eine Schlussrechnung abzieht, in Reihenfolge der Positionen */
export const deductionIds = (lines: readonly { deductionOf?: string | null }[]) => [
  ...new Set(lines.map((l) => l.deductionOf).filter((id): id is string => Boolean(id))),
];

/**
 * Nummer und Datum der Abschlagsrechnungen, die eine Schlussrechnung abzieht, in Reihenfolge der Positionen; dazu der
 * Anteil der Arbeits-, Maschinen- und Fahrtkosten, den die Abschlagsrechnung nennt, falls sie gekennzeichnete
 * Positionen hat (#1667), gemindert um den ihrer festgeschriebenen Korrekturen (#3861)
 */
export async function deductedRefs(lines: readonly { deductionOf?: string | null }[], q: Db | Tx = db) {
  const ids = deductionIds(lines);
  if (ids.length === 0) return [];
  const i = schema.invoices;
  const belege = await q
    .select({
      id: i.id,
      correctsId: i.correctsId,
      number: i.number,
      issueDate: i.issueDate,
      priceMode: i.priceMode,
      discountPercent: i.discountPercent,
      discountAmount: i.discountAmount,
    })
    .from(i)
    .where(or(inArray(i.id, ids), and(inArray(i.correctsId, ids), eq(i.kind, "korrektur"), eq(i.status, "final"))));
  const l = schema.invoiceLines;
  const positionen = await q
    .select({
      invoiceId: l.invoiceId,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate,
      discountPercent: l.discountPercent,
      discountAmount: l.discountAmount,
      arbeitskosten: l.arbeitskosten,
      arbeitsanteilProzent: l.arbeitsanteilProzent,
      arbeitsanteilBetrag: l.arbeitsanteilBetrag,
      deductionOf: l.deductionOf,
    })
    .from(l)
    .where(
      inArray(
        l.invoiceId,
        belege.map((r) => r.id),
      ),
    );
  const beleg = (r: (typeof belege)[number]) => ({
    lines: positionen
      .filter((p) => p.invoiceId === r.id)
      .map((p) => ({ ...p, ...arbeitskostenFelder(p), discount: discountFromColumns(p.discountPercent, p.discountAmount) })),
    priceMode: r.priceMode,
    discount: discountFromColumns(r.discountPercent, r.discountAmount),
  });
  return ids
    .flatMap((id) => belege.filter((r) => r.id === id))
    .map((r) => {
      const ref = { number: r.number ?? "", issueDate: r.issueDate };
      const original = beleg(r);
      if (arbeitskostenAnteilGesamt([original]) === null) return ref;
      const korrekturen = belege.filter((k) => k.correctsId === r.id).map(beleg);
      return { ...ref, arbeitskosten: arbeitskostenAnteilGesamt([original, ...korrekturen])! };
    });
}

/**
 * Abgezogene Anzahlungen, die zum Entgelt der Leistung in Kz 43 und 48 gehören (umsatzsteuer/umsaetze-nach-leistung.ts):
 * keine Teilleistungen (sie zählen im Monat ihrer eigenen Leistung); als Kleinunternehmer alle (#1268), über § 4 und
 * Ausfuhr nur nach dem Update festgeschriebene (exempt_rule, #1312), ältere zählen weiter mit ihrer Zahlung.
 */
export const anzahlungZurLeistung = (abschlag: typeof schema.invoices) =>
  and(ne(abschlag.advanceType, "teilleistung"), or(eq(abschlag.taxTreatment, "kleinunternehmer"), isNotNull(abschlag.exemptRule)));

/**
 * Kz 43 und 48 melden Anzahlung und Rest zusammen im Leistungsmonat (ELSTER-Anleitung UStVA 2026,
 * https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ustva_2026#kz43 und #kz48).
 * Für den Abzug gilt das gebuchte Euro-Netto je Satz der Abschlagsrechnung. Das Vorzeichen kommt von der
 * Abzugsposition, damit auch das Storno stimmt. https://github.com/Speicherstadt/haben/issues/3064#issuecomment-7676199851
 */
export const abzugNettoInEuro = (abschlag: typeof schema.invoices) =>
  sql<number>`case when ${abschlag.currency} = 'EUR' then ${schema.invoiceLines.net}
    else (select round(${schema.invoiceLines.net}::numeric * t.base / nullif(t.original_base, 0)) from invoice_taxes t
      where t.invoice_id = ${abschlag.id} and t.rate = ${schema.invoiceLines.taxRate}) end`.mapWith(Number);

/** Die Abzugspositionen der Belege für Anzahlungen zur Leistung (anzahlungZurLeistung), negativ, im Storno positiv */
export async function abzuegeZurLeistung(ids: string[], q: Db | Tx): Promise<{ invoiceId: string; anzahlungId: string; net: number }[]> {
  if (ids.length === 0) return [];
  const l = schema.invoiceLines;
  const abschlag = schema.invoices;
  return q
    .select({ invoiceId: l.invoiceId, anzahlungId: abschlag.id, net: abzugNettoInEuro(abschlag) })
    .from(l)
    .innerJoin(abschlag, eq(abschlag.id, l.deductionOf))
    .where(and(inArray(l.invoiceId, ids), anzahlungZurLeistung(abschlag)));
}

/** Je Rechnung die Summe ihrer Abzugspositionen für Anzahlungen zur Leistung (abzuegeZurLeistung) */
export async function anzahlungsAbzuege(ids: string[], q: Db | Tx): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  for (const r of await abzuegeZurLeistung(ids, q)) result.set(r.invoiceId, (result.get(r.invoiceId) ?? 0) + r.net);
  return result;
}
