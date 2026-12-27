import {
  discountFromColumns,
  documentDiscountShare,
  netOf,
  type DocumentDiscountShare,
  type Erloeswaehrung,
  type InvoiceRevenuePosition,
  type InvoiceTotals,
  type PriceMode,
  type TaxBreakdown,
} from "@haben/core";
import { asc, eq } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { prepareCostCenterCodes, type CostCenterAssignment } from "../kostenstellen/index.ts";
import { invoiceDocumentTotals } from "./invoice-taxes.ts";
import type { Invoice, InvoiceLine } from "./invoices.ts";

type Zugeordnet = Pick<InvoiceLine, "taxRate" | "net"> & Partial<Pick<InvoiceLine, "deductionOf">> & CostCenterAssignment;

/** Positionen eines Belegs mit den Kennungen ihrer Kostenstellen, dazu seine Steuerzeilen in Euro und bei Fremdwährung der Kurs */
export interface Belegpositionen {
  positionen: InvoiceRevenuePosition[];
  lines: readonly InvoiceLine[];
  taxes: InvoiceTotals["taxes"];
  waehrung?: Erloeswaehrung | undefined;
}

export const traegtKostenstelle = (positionen: readonly InvoiceRevenuePosition[]) => positionen.some(({ kost1, kost2 }) => kost1 || kost2);

/** Ohne Kostenstelle zählt der Betrag je Steuersatz: Die Positionen sind dann nicht zu verteilen und müssen auch nicht aufgehen */
export const oderJeSatz = (positionen: InvoiceRevenuePosition[], steuern: readonly TaxBreakdown[]): InvoiceRevenuePosition[] =>
  traegtKostenstelle(positionen) ? positionen : steuern.map(({ rate, base }) => ({ taxRate: rate, net: base }));

/** Die Kennung und Dimension sind unveränderlich. Archivierte Zuordnungen bleiben buchbar. */
export async function mitKostenstellen(
  q: Db | Tx,
  positionen: readonly Zugeordnet[],
  discount?: DocumentDiscountShare,
  neueNettos?: readonly number[],
): Promise<InvoiceRevenuePosition[]> {
  const codes = await prepareCostCenterCodes(q, positionen, false);
  return positionen.map((line, i) => ({
    taxRate: line.taxRate,
    net: neueNettos?.[i] ?? line.net,
    deductionOf: line.deductionOf,
    discount,
    ...codes(line, { allowArchived: true }),
  }));
}

/** Wie `mitKostenstellen`, ohne eine Kostenstelle am Beleg undefined: Dann bucht er wie ohne Kostenstellen */
export async function kostenstellenErloesPositionen(q: Db | Tx, positionen: readonly Zugeordnet[], discount?: DocumentDiscountShare) {
  return positionen.some(({ kost1Id, kost2Id }) => kost1Id || kost2Id) ? mitKostenstellen(q, positionen, discount) : undefined;
}

export const belegrabatt = (beleg: Invoice, lines: readonly InvoiceLine[]) =>
  documentDiscountShare(
    lines.map((line) => ({ ...line, discount: discountFromColumns(line.discountPercent, line.discountAmount) })),
    discountFromColumns(beleg.discountPercent, beleg.discountAmount),
  );

/** `neu`: Positionen eines Belegs, der noch nicht gespeichert ist (Buchungsvorschau, #3743) */
export async function belegpositionen(q: Db | Tx, beleg: Invoice, taxes: InvoiceTotals["taxes"], neu?: InvoiceLine[]): Promise<Belegpositionen> {
  const t = schema.invoiceLines;
  const lines = neu ?? (await q.select().from(t).where(eq(t.invoiceId, beleg.id)).orderBy(asc(t.position)));
  const waehrung =
    beleg.currency !== "EUR" && beleg.exchangeRate ? { kurs: beleg.exchangeRate, original: (await invoiceDocumentTotals(beleg.id, q)).taxes } : undefined;
  return { positionen: await mitKostenstellen(q, lines, belegrabatt(beleg, lines)), lines, taxes, waehrung };
}

/**
 * Abgezogenes Netto je Abschlagsrechnung und Satz, wie es auf der Schlussrechnung steht, in deren Währung. Der heutige
 * Stand der Abschlagsrechnung taugt dafür nicht: Eine Korrektur nach dem Storno der Schlussrechnung änderte sonst die
 * Aufteilung, die schon gebucht ist (#3861).
 */
export function abzuegeDerPositionen(
  lines: readonly Pick<InvoiceLine, "deductionOf" | "taxRate" | "unitPrice">[],
  priceMode: PriceMode,
): Map<string, TaxBreakdown[]> {
  const abzuege = new Map<string, TaxBreakdown[]>();
  for (const { deductionOf, taxRate, unitPrice } of lines) {
    if (!deductionOf) continue;
    abzuege.set(deductionOf, [...(abzuege.get(deductionOf) ?? []), { rate: taxRate, base: -netOf(unitPrice, taxRate, priceMode), tax: 0 }]);
  }
  return abzuege;
}
