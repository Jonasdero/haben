import { kleinunternehmerBeiLeistung, type TaxTreatment } from "@haben/core";
import type { IncomingInvoice } from "@haben/dokumente";
import { kleinunternehmerStand } from "../stammdaten/index.ts";

/** Steuerkategorie der E-Rechnung (UNCL 5305) und die Behandlung, die Haben dafür vorschlägt; der Nutzer bestätigt sie */
const TREATMENT_OF_CATEGORY: Record<string, TaxTreatment> = { AE: "reverse_charge", K: "ig_lieferung", G: "ausfuhr", E: "steuerfrei", O: "drittland" };

/**
 * Welche Behandlungen zur Steuerkategorie einer Zeile passen (EN 16931, UNCL 5305): S und Z sind regulär, E steuerfrei
 * (§ 4 Nr. 8 ff. oder mit Vorsteuerabzug nach § 4 Nr. 2 bis 7, #2883) oder § 19 UStG. Eine Rechnung mit S und E zugleich passt so zu keiner Behandlung; regulär zu 0 % gebucht stünde der
 * steuerfreie Teil in keiner Kennzahl statt in Kz 48 (§ 4 Nr. 8 bis 29 UStG). Andere Kategorien (L, M, B) bildet Haben nicht ab.
 * Kategorie O gilt bei Auslandsleistungen, § 19 und nicht steuerbarem Schadensersatz; der Nutzer bestätigt die passende Behandlung.
 */
export const TREATMENTS_OF_CATEGORY: Record<string, readonly TaxTreatment[]> = {
  S: ["regulaer"],
  Z: ["regulaer"],
  E: ["steuerfrei", "steuerfrei_vorsteuer", "kleinunternehmer"],
  AE: ["reverse_charge", "bauleistung_13b"],
  K: ["ig_lieferung"],
  G: ["ausfuhr"],
  O: ["drittland", "eu_sonstige", "kleinunternehmer", "nicht_steuerbar"],
};

/**
 * Vorschlag für die Behandlung aus der E-Rechnung. Ein Kleinunternehmer wählt eine Auslandsleistung selbst, weil der
 * Leistungsort ausdrücklich zu bestätigen ist; vorgeschlagen ist § 19 UStG. Kategorie E bei einer heute regelbesteuerten
 * Firma ist § 19, wenn die Leistung noch darunter fällt (#2014, `kleinunternehmerBeiLeistung`), sonst steuerfrei nach § 4. AE mit deutscher USt-IdNr. des Kunden ist eine Bauleistung im Inland (§ 13b Abs. 5 UStG, #1934).
 */
export async function proposedTreatment(invoice: IncomingInvoice, kleinunternehmer: boolean): Promise<TaxTreatment> {
  if (kleinunternehmer) return "kleinunternehmer";
  const category = invoice.taxes.map((t) => TREATMENT_OF_CATEGORY[t.category]).find((t) => t !== undefined);
  if (category === "reverse_charge" && invoice.buyer?.vatId?.replace(/\s/g, "").toUpperCase().startsWith("DE")) return "bauleistung_13b";
  if (category === "steuerfrei") {
    const leistung = { belegdatum: invoice.issueDate, leistungVon: invoice.serviceFrom, leistungBis: invoice.serviceTo };
    if (kleinunternehmerBeiLeistung(await kleinunternehmerStand(), leistung)) return "kleinunternehmer";
  }
  return category ?? "regulaer";
}
