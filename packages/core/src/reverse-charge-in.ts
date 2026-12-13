/**
 * Steuerschuld als Leistungsempfänger (§ 13b UStG) für Belege: sonstige Leistungen eines Unternehmers
 * aus dem übrigen EU-Gebiet (Abs. 1, Kz 46/47), aus dem Drittland (Abs. 2 Nr. 1) oder eine Bauleistung im Inland (Abs. 2 Nr. 4, #1934; Kz 84/85)
 */
export type ReverseChargeIn = "eu" | "drittland" | "bau";

export const REVERSE_CHARGE_IN: Record<ReverseChargeIn, { label: string; code: "RC13bEU" | "RC13bDrittland" | "RC13bInland"; kz: string; taxKz: string }> = {
  eu: { label: "Leistung eines Unternehmers aus dem EU-Ausland (§ 13b Abs. 1 UStG)", code: "RC13bEU", kz: "46", taxKz: "47" },
  drittland: { label: "Leistung eines Unternehmers aus dem Drittland (§ 13b Abs. 2 Nr. 1 UStG)", code: "RC13bDrittland", kz: "84", taxKz: "85" },
  bau: { label: "Bauleistung eines Unternehmers im Inland (§ 13b Abs. 2 Nr. 4 UStG)", code: "RC13bInland", kz: "84", taxKz: "85" },
};

/**
 * Ist der Wert am Beleg ein Fall des § 13b als Leistungsempfänger (eu, drittland, bau), nicht der innergemeinschaftliche
 * Erwerb? Eine Stelle für alle, die die Fälle aus REVERSE_CHARGE_IN unterscheiden (#1934).
 */
export const istReverseChargeIn = (wert: string | null | undefined): wert is ReverseChargeIn => wert != null && Object.hasOwn(REVERSE_CHARGE_IN, wert);
