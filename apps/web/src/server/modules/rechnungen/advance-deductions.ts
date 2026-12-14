import {
  arbeitskostenAnteil,
  discountFromColumns,
  outgoingTaxDetailConflict,
  type PriceMode,
  TAX_TREATMENTS,
  type TaxTreatment,
  type UnitLabel,
} from "@haben/core";
import { texts } from "@haben/dokumente";
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { cancelledIds } from "./cancelled-invoices.ts";
import type { DraftInput, LineInput } from "./draft-schema.ts";
import { invoiceDocumentTotalsById } from "./invoice-taxes.ts";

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

/** Abschlagsrechnungen eines Kunden, die eine Schlussrechnung noch abziehen kann */
export async function openAbschlaege(exceptInvoiceId: string | null = null, q: Db | Tx = db) {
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
  const totals = await invoiceDocumentTotalsById(
    open.map((r) => r.id),
    q,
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
    net: totals.get(r.id)!.net,
    tax: totals.get(r.id)!.tax,
    gross: totals.get(r.id)!.gross,
    /** Netto und Steuer je Steuersatz, wie sie abgezogen werden */
    rates: totals.get(r.id)!.taxes,
  }));
}

export type OpenAbschlag = Awaited<ReturnType<typeof openAbschlaege>>[number];

/**
 * Abzugspositionen der Schlussrechnung: je Abschlagsrechnung und Steuersatz eine negative Position,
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
    a.rates
      .filter((r) => r.base !== 0)
      .map((r) => ({
        description: t.deduction(a.number, t.date(a.issueDate), t.money(r.base), TAX_TREATMENTS[taxTreatment].showsVat ? t.money(r.tax) : null),
        quantity: 1000,
        unit: "Psch." as UnitLabel,
        unitPrice: -(priceMode === "brutto" ? r.base + r.tax : r.base),
        taxRate: r.rate as 1900 | 700 | 0,
        deductionOf: a.id,
      })),
  );
}

/** Für die Detailseite: welche Abschläge eine Schlussrechnung abzieht und wo eine Abschlagsrechnung abgezogen ist */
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
  return { deducts, deductedIn };
}

/** Prüft die gewählten Abschlagsrechnungen; leere Liste = in Ordnung */
export async function deductionProblems(
  invoiceId: string | null,
  input: Pick<DraftInput, "contactId" | "deducts" | "taxTreatment" | "taxDetails" | "currency">,
  q: Db | Tx = db,
) {
  const ids = [...new Set(input.deducts ?? [])];
  const open = await openAbschlaege(invoiceId, q);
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
    } else if (abschlag.contactId !== input.contactId) problems.push(`Abschlagsrechnung ${abschlag.number} gehört zu einem anderen Kunden`);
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
  return { problems, chosen };
}

/** Abschlagsrechnungen, die eine Schlussrechnung abzieht, in Reihenfolge der Positionen */
export const deductionIds = (lines: readonly { deductionOf?: string | null }[]) => [
  ...new Set(lines.map((l) => l.deductionOf).filter((id): id is string => Boolean(id))),
];

/**
 * Nummer und Datum der Abschlagsrechnungen, die eine Schlussrechnung abzieht, in Reihenfolge der Positionen; dazu der
 * Anteil der Arbeits-, Maschinen- und Fahrtkosten, den die Abschlagsrechnung nennt, falls sie gekennzeichnete
 * Positionen hat (#1667)
 */
export async function deductedRefs(lines: readonly { deductionOf?: string | null }[], q: Db | Tx = db) {
  const ids = deductionIds(lines);
  if (ids.length === 0) return [];
  const rows = await q
    .select({
      id: schema.invoices.id,
      number: schema.invoices.number,
      issueDate: schema.invoices.issueDate,
      priceMode: schema.invoices.priceMode,
      discountPercent: schema.invoices.discountPercent,
      discountAmount: schema.invoices.discountAmount,
    })
    .from(schema.invoices)
    .where(inArray(schema.invoices.id, ids));
  const positionen = await q
    .select({
      invoiceId: schema.invoiceLines.invoiceId,
      quantity: schema.invoiceLines.quantity,
      unitPrice: schema.invoiceLines.unitPrice,
      taxRate: schema.invoiceLines.taxRate,
      discountPercent: schema.invoiceLines.discountPercent,
      discountAmount: schema.invoiceLines.discountAmount,
      arbeitskosten: schema.invoiceLines.arbeitskosten,
      deductionOf: schema.invoiceLines.deductionOf,
    })
    .from(schema.invoiceLines)
    .where(inArray(schema.invoiceLines.invoiceId, ids));
  return ids
    .flatMap((id) => rows.filter((r) => r.id === id))
    .map((r) => {
      const eigene = positionen.filter((p) => p.invoiceId === r.id).map((p) => ({ ...p, discount: discountFromColumns(p.discountPercent, p.discountAmount) }));
      const arbeitskosten = arbeitskostenAnteil(eigene, r.priceMode, discountFromColumns(r.discountPercent, r.discountAmount));
      return { number: r.number ?? "", issueDate: r.issueDate, ...(arbeitskosten !== null ? { arbeitskosten } : {}) };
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

/** Je Rechnung die Summe ihrer Abzugspositionen für Anzahlungen zur Leistung (negativ, anzahlungZurLeistung) */
export async function anzahlungsAbzuege(ids: string[], q: Db | Tx): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const l = schema.invoiceLines;
  const abschlag = schema.invoices;
  const rows = await q
    .select({ invoiceId: l.invoiceId, net: abzugNettoInEuro(abschlag) })
    .from(l)
    .innerJoin(abschlag, eq(abschlag.id, l.deductionOf))
    .where(and(inArray(l.invoiceId, ids), anzahlungZurLeistung(abschlag)));
  const result = new Map<string, number>();
  for (const r of rows) result.set(r.invoiceId, (result.get(r.invoiceId) ?? 0) + r.net);
  return result;
}
