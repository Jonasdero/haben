import { TAX_TREATMENTS } from "@haben/core";
import type { Company } from "../stammdaten/index.ts";
import type { Quote, QuoteLine } from "./quote-draft-schema.ts";

/**
 * Warum ein Zahlungsplan in dieser Währung nicht geht (#516): Aus jeder Zeile entsteht eine Abschlagsrechnung, und eine
 * Anzahlung vor Leistung mit deutscher Umsatzsteuer gibt es in Fremdwährung nicht. null = in Ordnung.
 */
export function quotePlanCurrencyIssue(quote: Pick<Quote, "currency" | "taxTreatment" | "paymentPlan">, lines: Pick<QuoteLine, "taxRate">[]): string | null {
  if (quote.currency === "EUR" || quote.paymentPlan.length === 0) return null;
  if (!TAX_TREATMENTS[quote.taxTreatment].vatPayable || !lines.some((line) => line.taxRate > 0)) return null;
  return "Einen Zahlungsplan mit Abschlägen gibt es in Fremdwährung nur ohne deutsche Umsatzsteuer";
}

/**
 * Was gegen ein Angebot in Fremdwährung spricht (#2063). Das Angebot trägt keinen Kurs: Es wird nicht gebucht, den Kurs
 * bekommt die Rechnung daraus nach dem Monat der Leistung. Geprüft wird deshalb nur, was aus dem Angebot selbst keine
 * Rechnung werden ließe.
 */
export function quoteCurrencyIssues(
  quote: Pick<Quote, "currency" | "taxTreatment" | "paymentPlan">,
  lines: Pick<QuoteLine, "taxRate">[],
  company: Company,
): string[] {
  if (quote.currency === "EUR") return [];
  const issues: string[] = [];
  // Bei Ist-Versteuerung wäre das Entgelt mit dem Kurs des Monats umzurechnen, in dem es vereinnahmt wird (Abschn. 16.4
  // UStAE); Haben rechnet mit dem Kurs der Rechnung. Wie bei der Rechnung bleibt das ohne deutsche Umsatzsteuer möglich.
  if (!company.kleinunternehmer && company.versteuerung === "ist" && TAX_TREATMENTS[quote.taxTreatment].vatPayable && lines.some((line) => line.taxRate > 0)) {
    issues.push("Angebote in Fremdwährung mit deutscher Umsatzsteuer gehen nur bei Soll-Versteuerung; bei Ist-Versteuerung in Euro anbieten");
  }
  const planIssue = quotePlanCurrencyIssue(quote, lines);
  if (planIssue) issues.push(planIssue);
  return issues;
}
