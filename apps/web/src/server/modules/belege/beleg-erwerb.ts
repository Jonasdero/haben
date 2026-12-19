import { normalizeUstId, ustIdAufbauProblem, ustIdProblem } from "@haben/core";
import type { Company } from "../stammdaten/index.ts";
import type { BookingIssue } from "./buchungsreife.ts";
import type { Document, DocumentAmount } from "./documents.ts";

/**
 * Innergemeinschaftlicher Erwerb (§ 1a UStG), unabhängig von der Kategorie, auch für Anlagegüter: Der Lieferant ist
 * Unternehmer in einem anderen Mitgliedstaat (seine USt-IdNr. steht auf der Rechnung, § 14a Abs. 3 UStG) und berechnet
 * keine deutsche Umsatzsteuer. Haben rechnet die Erwerbsteuer zu 19 oder 7 %; steuerfreie Erwerbe (§ 4b UStG, Kz 91)
 * und andere Sätze (Kz 95/98) unterstützt es nicht.
 */
export function igErwerbIssues(doc: Document, amounts: DocumentAmount[]): BookingIssue[] {
  const issues: BookingIssue[] = [];
  if (amounts.some((a) => a.taxRate === 0)) issues.push({ text: "Beim innergemeinschaftlichen Erwerb steht jede Zeile auf 19 % oder 7 %" });
  // Geprüft wie die USt-IdNr. einer Lieferung in der Zusammenfassenden Meldung, dazu der Aufbau je Mitgliedstaat (#1413)
  const ustId = normalizeUstId(doc.supplierUstId ?? "");
  const feld = "supplierUstId";
  if (!ustId) issues.push({ text: "Beim innergemeinschaftlichen Erwerb fehlt die USt-IdNr. des Lieferanten", feld });
  else if (ustId.startsWith("DE"))
    issues.push({ text: "Lieferant mit deutscher USt-IdNr.: kein innergemeinschaftlicher Erwerb, die Rechnung muss deutsche Umsatzsteuer ausweisen", feld });
  else {
    const problem = ustIdProblem(ustId, "L") ?? ustIdAufbauProblem(ustId);
    if (problem) issues.push({ text: `Lieferant ${problem}`, feld });
  }
  return issues;
}

// Sperren beim innergemeinschaftlichen Erwerb, die Firma oder wirksamen Abzug kennen: Wer nur steuerfreie Umsätze
// ohne Vorsteuerabzug ausführt (auch Kleinunternehmer, § 19 Abs. 1 UStG), erwirbt nur oberhalb der Erwerbsschwelle
// oder mit Verzicht steuerpflichtig (§ 1a Abs. 3 Nr. 1 Buchst. a und Abs. 4 UStG). Die Erwerbsteuer in den
// Anschaffungskosten einer Anlage wirkt nur über AfA, die Zahlung ans Finanzamt läge in der EÜR sonst zusätzlich
// als Ausgabe — doppelt (§ 9b Abs. 1, § 4 Abs. 3 Satz 3 EStG); bis die EÜR das trennt: sperren
export function igErwerbFirmaIssues(doc: Document, category: string | null, company: Company, vollerVorsteuerabzug: boolean): string[] {
  if (doc.reverseCharge !== "ig_erwerb") return [];
  if (company.kleinunternehmer || company.ohneVorsteuerabzug)
    return [
      "Innergemeinschaftlicher Erwerb als Kleinunternehmer oder mit nur steuerfreien Umsätzen (Erwerbsschwelle, § 1a Abs. 3 UStG) wird nicht unterstützt",
    ];
  if (category === "anlage" && !vollerVorsteuerabzug)
    return ["Innergemeinschaftlicher Erwerb einer Anlage ohne Vorsteuerabzug oder mit Teilabzug wird nicht unterstützt"];
  return [];
}
