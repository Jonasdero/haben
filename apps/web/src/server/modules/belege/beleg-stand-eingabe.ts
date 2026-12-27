import { istTabellenkurs, PRIVATENTNAHME, type Cents, type ExpenseCategory } from "@haben/core";
import type { DocumentInput } from "./beleg-schema.ts";
import type { Document, DocumentAmount } from "./documents.ts";
import type { Belegposition } from "./positionen.ts";

/*
 * Der gespeicherte Stand eines offenen Belegs als Eingabe, wie das Formular sie unverändert schickte (REST-API, #439):
 * Ein PATCH ändert nur die genannten Felder und speichert den Rest über updateDocumentIn so, wie er steht. Nur für Belege
 * ohne Abrechnung über einen Zeitraum (#3005) und ohne Bestätigung § 24; die API lehnt die anderen vorher ab. Bei
 * Fremdwährung stehen Netto je Position und Steuer je Satz in Belegwährung, Euro rechnet das Speichern mit dem Kurs.
 * Gesamt laut Beleg, Abrechnung und Angaben zur Bewirtung (#4055) fehlen in der Eingabe: Ohne Feld behält updateDocumentIn
 * den gespeicherten Wert.
 */

/** Felder der Eingabe, die der gespeicherte Stand nicht nennt: seit #1975 entfallen, nur Eingabe oder ohne Angabe behalten */
type OhneStand =
  | "category"
  | "ownAccountId"
  | "kost1Id"
  | "kost2Id"
  | "privateShare"
  | "splits"
  | "averageTaxRate"
  | "statedGross"
  | "abrechnung"
  | "lautBelegVerworfen"
  | "hospitality";

/**
 * Kurs, den das Speichern bekommt, wie kursFuerSpeichern im Formular: keinen, wenn er aus der Kurstabelle stammt, denn dann
 * ermittelt ihn das Speichern für den Monat neu; ein eigener Kurs (Tageskurs, Bankabrechnung) bleibt am Beleg
 */
const eigenerKurs = (doc: Document): string | null => (istTabellenkurs(doc.exchangeRateSource) ? null : doc.exchangeRate);

/**
 * Eingabe für updateDocumentIn, die den gespeicherten Beleg unverändert ließe. `satisfies` verlangt jedes Feld der Eingabe:
 * Eines mit Vorgabewert, das hier fehlt, löschte sonst jeder PATCH still.
 */
export function eingabeAusStand(doc: Document, amounts: readonly DocumentAmount[], positionen: readonly Belegposition[]): DocumentInput {
  const fremd = doc.currency !== "EUR";
  return {
    supplierName: doc.supplierName,
    supplierUstId: doc.supplierUstId,
    supplierContactId: doc.supplierContactId,
    invoiceNumber: doc.invoiceNumber,
    documentDate: doc.documentDate,
    dueDate: doc.dueDate,
    serviceFrom: doc.serviceFrom,
    serviceTo: doc.serviceTo,
    payment: doc.payment,
    paidAt: doc.paidAt,
    note: doc.note,
    vorsteuerAnteil: doc.vorsteuerAnteil,
    erstattetBezahltes: doc.erstattetBezahltes,
    teilleistungen13b: doc.teilleistungen13b,
    averageTaxRateApplies: doc.averageTaxRateApplies,
    reverseCharge: doc.reverseCharge,
    asset: doc.asset,
    furtherAssets: doc.furtherAssets ?? [],
    currency: doc.currency,
    exchangeRate: eigenerKurs(doc),
    exchangeRateDate: doc.exchangeRateDate,
    amounts: amounts.map(({ taxRate, net, tax, vorsteuerAnteil, originalNet, originalTax }) => ({
      taxRate,
      net,
      tax,
      vorsteuerAnteil,
      originalNet,
      originalTax,
    })),
    positions: positionen.map((p) => ({
      category: p.category as ExpenseCategory | null,
      ownAccountId: p.ownAccountId,
      kost1Id: p.kost1Id ?? null,
      kost2Id: p.kost2Id ?? null,
      taxRate: p.taxRate,
      net: nettoLautBeleg(p, fremd),
      // Eine Entnahme behält ihre Steuer, wie das Formular sie schickt; die übrigen verteilt Haben, wenn die API die Steuer
      // eines Satzes ändert. Sonst bleiben die gespeicherten Positionen (positionenBehalten). Die gespeicherte Steuer ist in
      // Euro: Bei Fremdwährung rechnet positionenInEuro auch die der Entnahme
      tax: p.category === PRIVATENTNAHME && !fremd ? p.tax : null,
      description: p.description,
      parentId: p.parentId ?? null,
      allocation: p.allocation ?? null,
      assetNumber: p.assetNumber ?? null,
    })),
  } satisfies Record<Exclude<keyof DocumentInput, OhneStand>, unknown>;
}

/** Netto einer Position in der Währung des Belegs */
export const nettoLautBeleg = (p: Pick<Belegposition, "net" | "originalNet">, fremd: boolean): Cents => (fremd ? (p.originalNet ?? p.net) : p.net);

/** Netto und Steuer eines Satzes in der Währung des Belegs; ohne Beträge laut Beleg 0 */
export const satzLautBeleg = (a: DocumentInput["amounts"][number], fremd: boolean): { taxRate: number; net: Cents; tax: Cents } =>
  fremd ? { taxRate: a.taxRate, net: a.originalNet ?? 0, tax: a.originalTax ?? 0 } : { taxRate: a.taxRate, net: a.net, tax: a.tax };

/**
 * Beträge je Satz zum Vergleich in der Währung des Belegs: Euro ändert bei Fremdwährung schon ein anderer Kurs, etwa der des
 * Monats eines neuen Belegdatums. Ein Satz über 0,00 zählt nicht, das Speichern legt ihn zu einer Position ohne Betrag an
 */
export function saetzeStand(amounts: Readonly<DocumentInput["amounts"]>, fremd: boolean): string {
  const lautBeleg = amounts.map((a) => ({ ...satzLautBeleg(a, fremd), vorsteuerAnteil: a.vorsteuerAnteil ?? null }));
  const mitBetrag = lautBeleg.filter((a) => a.net !== 0 || a.tax !== 0).sort((a, b) => b.taxRate - a.taxRate);
  return JSON.stringify(mitBetrag.map((a) => [a.taxRate, a.net, a.tax, a.vorsteuerAnteil]));
}

/** Positionen zum Vergleich vor und nach dem Speichern, ohne Kennungen; bei Fremdwährung mit dem Netto laut Beleg, siehe saetzeStand */
export function positionenStand(positionen: readonly Belegposition[], fremd: boolean): string {
  const zeilen = positionen.map((p) => [
    p.category,
    p.ownAccountId,
    p.kost1Id ?? null,
    p.kost2Id ?? null,
    p.taxRate,
    nettoLautBeleg(p, fremd),
    fremd ? null : p.tax,
    p.description,
    p.parentId ?? null,
    p.allocation ?? null,
    p.assetNumber ?? null,
  ]);
  return JSON.stringify(zeilen);
}
