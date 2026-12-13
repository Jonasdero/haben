import { CUSTOM_RATE_MAX, formatTaxRate, isCustomRate } from "@haben/core";
import type { IncomingInvoice } from "@haben/dokumente";
import { positionenAusRechnungszeilen } from "./e-rechnung-zeilen.ts";
import type { ExtractedFields } from "./extraction.ts";

/*
 * Die Felder einer E-Rechnung (ZUGFeRD/XRechnung) als ExtractedFields, aus documents.ts hierher gezogen: derselbe Weg
 * wie bei der KI-Auslesung. Die Rechnungszeilen (BG-25) werden dabei zu Positionen, wenn sie zu den Beträgen je Satz
 * passen (#1975).
 */

/**
 * Felder aus einer E-Rechnung. Ein eigener Satz bis 25 % (#696), etwa 7,8 % eines Land- oder Forstwirts, wird
 * übernommen; die Bestätigung nach § 24 UStG gibt erst der Nutzer, ein Hinweis bittet darum. Ein Satz über 25 % wird zum
 * Hinweis statt zu einem Betrag.
 */
export function fieldsFromEInvoice(invoice: IncomingInvoice): ExtractedFields {
  const warnings: string[] = [];
  const amounts = invoice.taxes.flatMap((t) => {
    if (!Number.isInteger(t.rate) || t.rate < 0 || t.rate > CUSTOM_RATE_MAX) {
      warnings.push(`Steuersatz ${formatTaxRate(t.rate)} wird nicht unterstützt`);
      return [];
    }
    return [{ taxRate: t.rate, net: t.base, tax: t.tax }];
  });
  // Eigen ist, was am Tag der Leistung keine Vorgabe war (§ 27 Abs. 1 UStG)
  const date = invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate;
  const customRates = [...new Set(amounts.map((a) => a.taxRate).filter((rate) => isCustomRate(rate, date)))];
  if (customRates.length > 0)
    warnings.push(
      `${customRates.map(formatTaxRate).join(" und ")}: Vorsteuer nur als Durchschnittssatz eines Land- oder Forstwirts (§ 24 UStG). Prüf und bestätige ihn. Ausländische Umsatzsteuer, etwa 20 % aus Österreich, ist keine Vorsteuer. Wähle dort 0 %`,
    );
  if (invoice.currency !== "EUR") warnings.push(`Währung ${invoice.currency}: bitte den Umrechnungskurs eintragen`);
  // Rechnungszeilen (BG-25) als Positionen (#1975), wenn sie zu den Beträgen je Satz passen; sonst eine je Steuersatz
  const positionen = positionenAusRechnungszeilen(invoice.lines, amounts, warnings);
  return {
    supplierName: invoice.seller.name,
    supplierUstId: invoice.seller.vatId ?? "",
    invoiceNumber: invoice.number,
    documentDate: invoice.issueDate,
    dueDate: invoice.dueDate ?? null,
    // BT-73/BT-74 der E-Rechnung: der Leistungszeitraum ist die beste Vorbelegung, die ein Beleg mitbringt (#693)
    serviceFrom: invoice.serviceFrom ?? null,
    serviceTo: invoice.serviceTo ?? null,
    currency: invoice.currency,
    category: "sonstiges",
    amounts,
    ...(positionen ? { positionen } : {}),
    // BT-112, Gesamtbetrag mit Umsatzsteuer, in der Währung der Rechnung (#1975)
    statedGross: invoice.gross,
    warnings,
  };
}

/** Ein Betrag je Steuersatz (eindeutiger Index): z. B. 0 % „Z“ und „E“ einer E-Rechnung zusammen */
export function amountsByRate(amounts: ExtractedFields["amounts"]): ExtractedFields["amounts"] {
  const byRate = new Map<number, ExtractedFields["amounts"][number]>();
  for (const a of amounts) {
    const seen = byRate.get(a.taxRate);
    byRate.set(a.taxRate, seen ? { ...seen, net: seen.net + a.net, tax: seen.tax + a.tax } : { ...a });
  }
  return [...byRate.values()];
}
