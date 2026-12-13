import { TAX_TREATMENTS } from "@haben/core";
import type { Invoice, InvoiceLine } from "./invoices.ts";

/**
 * Abschlagsrechnung in Fremdwährung (#516): Eine Anzahlung vor Leistung entsteht mit der Vereinnahmung (§ 13 Abs. 1 Nr. 1
 * Buchst. a Satz 4 UStG), umgerechnet mit dem Kurs des Monats, in dem sie vereinnahmt wird (§ 16 Abs. 6 Satz 1 UStG). Der
 * steht beim Ausstellen noch nicht fest, und die Rechnung muss ihren Steuerbetrag zeigen (§ 14 Abs. 4 Nr. 8 UStG). Eine
 * Teilleistung entsteht mit ihrer Leistung, ihr Kurs ist beim Ausstellen bekannt; ohne deutsche Umsatzsteuer trifft kein
 * Kurs die Steuer. Die Schlussrechnung besteuert nur den Rest, ihre Abzüge stehen in derselben Währung.
 */
export function advanceCurrencyIssue(invoice: Pick<Invoice, "variant" | "advanceType" | "taxTreatment">, lines: Pick<InvoiceLine, "taxRate">[]): string | null {
  if (invoice.variant !== "abschlag") return null;
  if (invoice.advanceType === "teilleistung") return null;
  if (!TAX_TREATMENTS[invoice.taxTreatment].vatPayable || !lines.some((line) => line.taxRate > 0)) return null;
  return "Abschlagsrechnungen in Fremdwährung mit deutscher Umsatzsteuer gehen nur als Teilleistung; eine Anzahlung vor Leistung entsteht erst mit der Zahlung, und ihr Kurs steht beim Ausstellen noch nicht fest. Rechne in Euro ab oder teile die Leistung ab";
}
