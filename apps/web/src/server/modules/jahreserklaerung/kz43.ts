import type { Cents } from "@haben/core";
import type { RevenueSource } from "../umsatzsteuer/index.ts";

/**
 * Steuerfreie Umsätze mit Vorsteuerabzug nach § 4 Nr. 2 bis 7 UStG (#2883): In der Voranmeldung stehen sie mit der
 * Ausfuhr in Kz 43, in der Jahreserklärung in der eigenen Zeile „Umsätze nach § ___ UStG“ (Vordruck USt 2 A 2025
 * Zeile 42, 2026 Zeile 46). Die Nummern kommen aus dem Hinweis der Rechnung („§ 4 Nr. 2 i. V. m. § 8 Abs. 2“).
 */
export function kz43Nr2bis7(months: readonly { revenue: readonly RevenueSource[] }[]): { betrag: Cents; vorschrift: string } {
  const quellen = months.flatMap((m) => m.revenue).filter((r) => r.treatment === "steuerfrei_vorsteuer");
  const nummern = quellen.map((r) => /§\s*4\s*(?:Nr\.?|Nummer)\s*([2-7][a-c]?)\b(?!\s*(?:bis|-|–)\s*\d)/i.exec(r.exemptionReason ?? "")?.[1]);
  const betrag = quellen.reduce((s, r) => s + r.base, 0);
  if (betrag === 0) return { betrag: 0, vorschrift: "" };
  // ponytail: ein Hinweis ohne lesbare Nummer oder mit einem Bereich („Nr. 2 bis 7“) nennt den ganzen Bereich; die Zeile hat
  // nur ein Textfeld
  if (nummern.some((n) => !n)) return { betrag, vorschrift: "4 Nr. 2 bis 7" };
  return { betrag, vorschrift: `4 Nr. ${[...new Set(nummern)].sort().join(", ")}` };
}
