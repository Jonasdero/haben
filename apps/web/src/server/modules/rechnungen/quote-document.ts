import { discountFromColumns, orderRateAmounts, planSchedule, type UnitLabel } from "@haben/core";
import type { QuoteDocument, QuoteDocumentLine } from "@haben/dokumente";
import { lineDiscountOf, lineLayoutOf } from "./invoice-document.ts";
import { documentReferences } from "./order-references.ts";
import { documentDeliveryAddress } from "./delivery-address.ts";
import { calcLines, orderLines, quoteCalculation } from "./quote-calculation.ts";
import type { Quote, QuoteLine } from "./quote-draft-schema.ts";

/**
 * Angebot bzw. Auftragsbestätigung als Dokument. Ohne `choices` das Angebot mit allen Positionen (optionale und
 * alternative gekennzeichnet), mit `choices` der Auftrag nach der Auswahl, fortlaufend nummeriert. Der Zahlungsplan steht
 * im Angebot immer, in der Auftragsbestätigung nur auf Wunsch (`withPlan`).
 */
export function quoteDocumentFor(
  quote: Quote,
  allLines: QuoteLine[],
  seller: QuoteDocument["seller"],
  buyer: QuoteDocument["buyer"],
  number: string,
  order: { choices: number[]; withPlan: boolean } | null = null,
): QuoteDocument {
  const lines = order ? orderLines(allLines, order.choices).map((line, i) => ({ ...line, position: i + 1 })) : allLines;
  const discount = discountFromColumns(quote.discountPercent, quote.discountAmount);
  const calc = quoteCalculation(calcLines(lines), quote.priceMode, discount);
  const withPlan = quote.paymentPlan.length > 0 && (!order || order.withPlan);
  return {
    number,
    issueDate: quote.issueDate,
    validUntil: quote.validUntil,
    ...(quote.serviceFrom ? { serviceFrom: quote.serviceFrom } : {}),
    ...(quote.serviceTo ? { serviceTo: quote.serviceTo } : {}),
    seller,
    buyer,
    lines: lines.map(
      (line, i): QuoteDocumentLine => ({
        position: line.position,
        description: line.description,
        ...(line.detail ? { detail: line.detail } : {}),
        ...(line.itemNumber ? { itemNumber: line.itemNumber } : {}),
        quantity: line.quantity,
        unit: line.unit as UnitLabel,
        unitPrice: line.unitPrice,
        taxRate: line.taxRate,
        net: calc.lineNets[i]!,
        ...lineDiscountOf(line),
        ...(line.kind ? { kind: line.kind } : {}),
        ...(line.arbeitskosten ? { arbeitskosten: true } : {}),
        ...lineLayoutOf(line),
      }),
    ),
    totals: calc.totals,
    ...(discount ? { discount } : {}),
    ...(withPlan ? { paymentPlan: planSchedule(quote.paymentPlan, orderRateAmounts(calc.totals, quote.priceMode), quote.priceMode) } : {}),
    ...(quote.intro ? { intro: quote.intro } : {}),
    ...(quote.note ? { note: quote.note } : {}),
    ...documentReferences(quote),
    // Die Standardbehandlung fehlt im Dokument (fehlt = regulär, InvoiceDocument.taxTreatment)
    ...(quote.taxTreatment !== "regulaer" ? { taxTreatment: quote.taxTreatment } : {}),
    ...(quote.exemptionReason ? { exemptionReason: quote.exemptionReason } : {}),
    ...(quote.priceMode === "brutto" ? { priceMode: quote.priceMode } : {}),
    ...(quote.groupedNumbering ? { groupedNumbering: true } : {}),
    ...documentDeliveryAddress(quote),
    language: quote.language,
    currency: quote.currency,
  };
}
