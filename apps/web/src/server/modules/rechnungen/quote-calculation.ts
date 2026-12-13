import {
  chosenWithLayout,
  computeInvoice,
  countsInTotal,
  discountFromColumns,
  discountedLineAmount,
  netOf,
  type Discount,
  type InvoiceCalculation,
  type QuoteLineKind,
} from "@haben/core";
import type { Quote, QuoteLine } from "./quote-draft-schema.ts";

/* Summen eines Angebots und der Auftrag nach der Auswahl des Kunden */

type CalcLine = Parameters<typeof computeInvoice>[0][number] & { kind?: QuoteLineKind | null };

/**
 * Summen eines Angebots aus den Positionen, die zählen, mit Positions- und Gesamtrabatt; optionale und alternative
 * Positionen haben ihr Netto für sich (ohne Gesamtrabatt), denn sie stehen nur zur Wahl.
 */
export function quoteCalculation(lines: CalcLine[], priceMode: "netto" | "brutto", discount: Discount | null): InvoiceCalculation {
  const counted = lines.filter((l) => countsInTotal({ kind: l.kind ?? null }));
  const calc = computeInvoice(counted, priceMode, discount);
  let next = 0;
  const lineNets = lines.map((line) =>
    countsInTotal({ kind: line.kind ?? null }) ? calc.lineNets[next++]! : netOf(discountedLineAmount(line), line.taxRate, priceMode),
  );
  return { ...calc, lineNets, lineAmounts: lines.map((l) => discountedLineAmount(l)) };
}

/** Positionen in der Form, die computeInvoice und quoteCalculation lesen */
export const calcLines = (lines: QuoteLine[]) =>
  lines.map((line) => ({
    ...line,
    taxRate: line.taxRate as 1900 | 700 | 0,
    discount: discountFromColumns(line.discountPercent, line.discountAmount),
  }));

/**
 * Auftrag nach der Auswahl des Kunden: gewählte optionale und alternative Positionen statt der Hauptpositionen, als normale
 * Positionen; ohne Auswahl die Hauptpositionen. Grundlage für Rechnung, Abschläge, Zahlungsplan und Auftragsbestätigung.
 */
export function orderLines(lines: QuoteLine[], choices: number[]): QuoteLine[] {
  // Mit der Gliederung einer nicht gewählten Position (#2084)
  return chosenWithLayout(lines, choices).map((line) => ({ ...line, kind: null }));
}

/** Summen des Auftrags nach der Auswahl, mit den Rabatten des Angebots */
export function orderCalculation(quote: Quote, lines: QuoteLine[], choices: number[]): InvoiceCalculation {
  return computeInvoice(calcLines(orderLines(lines, choices)), quote.priceMode, discountFromColumns(quote.discountPercent, quote.discountAmount));
}
