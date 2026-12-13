import { TAX_RATES, type TaxRate } from "./invoice.ts";
import type { BasisPoints } from "./money.ts";
import type { OutgoingTaxDetails } from "./outgoing-tax.ts";
import { vatTerritory } from "./vat-territories.ts";
import { isValidGermanUstId, normalizeUstId, ustIdAufbauProblem, ustIdProblem } from "./zm.ts";

/** Nur 0 %: die Behandlung weist keine Steuer aus */
const ZERO_RATE = [0] as const satisfies readonly TaxRate[];

/** Ohne Steuerausweis und ohne eigene deutsche Steuer: alle Behandlungen außer „regulaer“ */
const WITHOUT_VAT = { showsVat: false, vatPayable: false, rates: ZERO_RATE } as const;

/**
 * Umsatzsteuerliche Behandlung einer Ausgangsrechnung (#2557). Sie bestimmt Erlöskonto, Kennzahl der Voranmeldung, die
 * Steuerkategorie der E-Rechnung und den Pflichthinweis auf der Rechnung. Paragrafen stehen im Hinweis unter der Auswahl
 * (`OutgoingTaxFields.tsx`).
 *
 * Die Namen (#2223) folgen einem Satzbau: zuerst, was geliefert oder geleistet wird, dann die steuerliche Folge, der
 * Fachbegriff in Klammern. `label` nennt den Ort nicht: In der Auswahl steht er in der Gruppe (Inland, EU, außerhalb der
 * EU). `kurz` fügt den Ort vorn an, kurz vor Doppelpunkt, für Stellen, wo der Name ohne Gruppe steht: das geschlossene
 * Feld, die Angaben von Rechnung und Angebot und der Fremdimport. Regulär hat keinen Gegenstand zu nennen, der Name gilt
 * für jeden Umsatz im Inland.
 *
 * - `showsVat`: Die Rechnung weist Umsatzsteuer aus (Steuerzeilen, Satz je Position). Nur dann gibt es Bruttopreise; ohne
 *   Steuerausweis sind netto und brutto gleich.
 * - `vatPayable`: Das Unternehmen schuldet die Steuer selbst als deutsche Zahllast (Kz 81/86). Ausweisen und schulden fallen
 *   auseinander, etwa bei Durchschnittssätzen nach § 24 Abs. 1 Satz 1 Nr. 1 und 3 UStG (ausgewiesen, keine Zahllast, #689)
 *   oder bei der Differenzbesteuerung nach § 25a UStG (geschuldet, nicht ausgewiesen, § 14a Abs. 6 UStG).
 * - `rates`: die Sätze, die eine Position haben darf.
 * - `category`: Steuerkategorie der E-Rechnung (UNTDID 5305); null = nach dem Satz der Position (S oder Z).
 * - `note`: Standardhinweis auf der Rechnung; null = kein Hinweis.
 */
export const TAX_TREATMENTS = {
  regulaer: {
    label: "Regulär (19 %, 7 % oder 0 %)",
    kurz: "Inland: Regulär (19 %, 7 % oder 0 %)",
    category: null,
    reasonCode: null,
    note: null,
    showsVat: true,
    vatPayable: true,
    rates: TAX_RATES,
  },
  reverse_charge: {
    label: "Dienstleistung, Kunde schuldet die Steuer (Reverse Charge)",
    kurz: "EU: Dienstleistung, Kunde schuldet die Steuer (Reverse Charge)",
    category: "AE",
    reasonCode: "VATEX-EU-AE",
    note: "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, Art. 196 MwStSystRL).",
    ...WITHOUT_VAT,
  },
  // Bauleistung an einen Unternehmer, der selbst Bauleistungen erbringt (§ 13b Abs. 2 Nr. 4, Abs. 5 Satz 2 UStG): Der
  // Kunde im Inland schuldet die Steuer, die Rechnung trägt den Hinweis nach § 14a Abs. 5 UStG, der Umsatz steht in
  // Kz 60 (Anleitung zur UStVA 2026, Zeile 34). In der E-Rechnung Kategorie AE wie beim EU-Reverse-Charge (#1934).
  // https://www.gesetze-im-internet.de/ustg_1980/__13b.html
  bauleistung_13b: {
    label: "Bauleistung, Kunde schuldet die Steuer (Reverse Charge)",
    kurz: "Inland: Bauleistung, Kunde schuldet die Steuer (Reverse Charge)",
    category: "AE",
    reasonCode: "VATEX-EU-AE",
    note: "Steuerschuldnerschaft des Leistungsempfängers.",
    ...WITHOUT_VAT,
  },
  drittland: {
    label: "Dienstleistung, ohne deutsche Umsatzsteuer",
    kurz: "Nicht-EU-Ausland: Dienstleistung, ohne deutsche Umsatzsteuer",
    category: "O",
    reasonCode: "VATEX-EU-O",
    note: "Im Inland nicht steuerbare Leistung (Leistungsort im Drittland).",
    ...WITHOUT_VAT,
  },
  nicht_steuerbar: {
    label: "Schadensersatz oder Mahnkosten, nicht steuerbar",
    kurz: "Inland: Schadensersatz oder Mahnkosten, nicht steuerbar",
    category: "O",
    reasonCode: "VATEX-EU-O",
    note: "Kein Leistungsaustausch, etwa echter Schadensersatz oder nachgewiesene Mahnkosten (Abschn. 1.3 UStAE).",
    ...WITHOUT_VAT,
  },
  // § 3a UStG: bestätigter ausländischer Leistungsort, keine Ableitung aus der Kundenanschrift.
  // Nur ohne auszuweisende ausländische Umsatzsteuer; EU-B2C ist kein B2B-Reverse-Charge.
  // https://www.gesetze-im-internet.de/ustg_1980/__3a.html
  eu_sonstige: {
    label: "Dienstleistung ohne Reverse Charge",
    kurz: "EU: Dienstleistung ohne Reverse Charge",
    category: "O",
    reasonCode: "VATEX-EU-O",
    note: "Im Inland nicht steuerbare sonstige Leistung (Leistungsort im EU-Ausland).",
    ...WITHOUT_VAT,
  },
  // Lieferung eines Gegenstands an einen Unternehmer in einem anderen EU-Mitgliedstaat (§ 4 Nr. 1 Buchst. b, § 6a UStG):
  // Steuerkategorie K „Intra-community supply“ mit Befreiungscode VATEX-EU-IC (EN 16931, Codeliste VATEX)
  ig_lieferung: {
    label: "Ware, steuerfrei (innergemeinschaftliche Lieferung)",
    kurz: "EU: Ware, steuerfrei (innergemeinschaftliche Lieferung)",
    category: "K",
    reasonCode: "VATEX-EU-IC",
    note: "Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1 Buchst. b, § 6a UStG).",
    ...WITHOUT_VAT,
  },
  // Lieferung eines Gegenstands ins Drittland (§ 4 Nr. 1 Buchst. a, § 6 UStG): Kategorie G „Free export item, VAT not
  // charged“ mit VATEX-EU-G. Sonstige Leistungen ins Drittland sind nicht steuerbar, siehe „drittland“.
  ausfuhr: {
    label: "Ware, steuerfrei (Ausfuhrlieferung)",
    kurz: "Nicht-EU-Ausland: Ware, steuerfrei (Ausfuhrlieferung)",
    category: "G",
    reasonCode: "VATEX-EU-G",
    note: "Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1 Buchst. a, § 6 UStG).",
    ...WITHOUT_VAT,
  },
  // § 4 Nr. 2 bis 7 UStG, etwa Lieferungen zur Ausrüstung oder Versorgung von Luftfahrzeugen (§ 8 Abs. 2): steuerfrei, der
  // Vorsteuerabzug bleibt (§ 15 Abs. 3 Nr. 1 Buchst. a UStG). Kz 43 wie die Ausfuhr, Erlöskonto SKR03 8150 bzw. SKR04 4150,
  // in der E-Rechnung Kategorie E mit dem Hinweis als Befreiungsgrund (#2883)
  steuerfrei_vorsteuer: {
    label: "Steuerfrei mit Vorsteuerabzug, z. B. für die Luftfahrt",
    kurz: "Inland: Steuerfrei mit Vorsteuerabzug, z. B. für die Luftfahrt",
    category: "E",
    reasonCode: null,
    note: "Steuerfreier Umsatz mit Vorsteuerabzug nach § 4 Nr. 2 bis 7 UStG.",
    ...WITHOUT_VAT,
  },
  steuerfrei: {
    label: "Steuerfreie Leistung, z. B. Heilbehandlung oder Unterricht",
    kurz: "Inland: Steuerfreie Leistung, z. B. Heilbehandlung oder Unterricht",
    category: "E",
    reasonCode: null,
    note: "Steuerfreie Leistung nach § 4 UStG.",
    ...WITHOUT_VAT,
  },
  kleinunternehmer: {
    label: "Kleinunternehmer, ohne Umsatzsteuer",
    kurz: "Inland: Kleinunternehmer, ohne Umsatzsteuer",
    category: "E",
    reasonCode: null,
    note: "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.",
    ...WITHOUT_VAT,
  },
} as const;

export type TaxTreatment = keyof typeof TAX_TREATMENTS;

/**
 * Steuerfreie Behandlungen, die die Voranmeldung im Zeitraum der Leistung meldet, auch bei Ist (Kz 48 bzw. 43, #1312;
 * Anleitung zur UStVA 2026: „Anzahlungen zu steuerfreien Umsätzen …“). Beim Festschreiben bekommen ihre Rechnungen das
 * Kennzeichen exempt_rule (Trigger invoices_exempt_rule, gleiche Liste in der Migration).
 */
export const STEUERFREI_NACH_LEISTUNG: readonly TaxTreatment[] = ["steuerfrei", "ausfuhr", "steuerfrei_vorsteuer"];

/** Der einzige Satz, den eine Position bei dieser Behandlung haben darf; null = Auswahl je Position */
export function fixedRate(treatment: TaxTreatment): TaxRate | null {
  const rates: readonly TaxRate[] = TAX_TREATMENTS[treatment].rates;
  return rates.length === 1 ? rates[0]! : null;
}

/** Mitgliedstaaten der EU als Ländercode nach ISO 3166-1 (Griechenland GR; in der USt-IdNr. EL) */
export const EU_COUNTRIES: ReadonlySet<string> = new Set([
  "AT",
  "BE",
  "BG",
  "CY",
  "CZ",
  "DE",
  "DK",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "HU",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
]);

/**
 * Liegt die Anschrift im Gemeinschaftsgebiet (§ 1 Abs. 2a UStG)? Die Mitgliedstaaten und Monaco, das als Gebiet
 * Frankreichs gilt; Unternehmen dort haben eine französische USt-IdNr. Ohne Land: nein.
 */
export function inEuVatArea(country: string): boolean {
  const code = country.toUpperCase();
  return EU_COUNTRIES.has(code) || code === "MC";
}

export const TAX_TREATMENT_KEYS = Object.keys(TAX_TREATMENTS) as [TaxTreatment, ...TaxTreatment[]];

/** Hinweis auf der Rechnung: eigener Text (z. B. die genaue Befreiungsvorschrift) oder der Standardtext */
export function treatmentNote(treatment: TaxTreatment, exemptionReason?: string | null): string | null {
  const note = TAX_TREATMENTS[treatment].note;
  if (note === null) return null;
  return exemptionReason?.trim() || note;
}

/**
 * Was an der USt-IdNr. des Kunden das Festschreiben einer Rechnung mit Reverse Charge (#1433) oder innergemeinschaftlicher
 * Lieferung (#1413) sperrt, für eine vorhandene, normalisierte Nummer; null = nichts. Prüfung wie in der Zusammenfassenden
 * Meldung (Art S bzw. L) und nach dem Aufbau je Mitgliedstaat. Storno und Korrektur übernehmen die Nummer einer
 * festgeschriebenen Rechnung: bei Reverse Charge ohne Prüfung, bei der Lieferung ohne den Aufbau. Auch die Rückfrage zum
 * Festschreiben nennt damit die Sperre statt eines Hinweises (ustIdVorFestschreiben).
 */
export function kundenUstIdSperre(treatment: "reverse_charge" | "ig_lieferung", buyerUstId: string, correctsInvoice = false): string | null {
  if (treatment === "reverse_charge") return correctsInvoice ? null : (ustIdProblem(buyerUstId, "S") ?? ustIdAufbauProblem(buyerUstId));
  return ustIdProblem(buyerUstId, "L") ?? (correctsInvoice ? null : ustIdAufbauProblem(buyerUstId));
}

/** Was an einer Rechnung mit dieser Behandlung fehlt oder nicht passt; leer = in Ordnung. */
export function treatmentIssues(
  treatment: TaxTreatment,
  input: {
    rates: BasisPoints[];
    sellerUstId?: string;
    buyerUstId?: string;
    buyerCountry?: string;
    buyerPostalCode?: string;
    foreignPlace?: OutgoingTaxDetails["foreignPlace"];
    exemptionReason?: string | null;
    /** Storno oder Korrektur: übernimmt die USt-IdNr. der festgeschriebenen Rechnung, die sich nicht mehr berichtigen lässt */
    correctsInvoice?: boolean;
  },
): string[] {
  const issues: string[] = [];
  // Die Auswahl je Position (19, 7, 0 %) begrenzt schon das Schema der Position; hier nur der feste Satz der Behandlung
  if (fixedRate(treatment) === 0 && input.rates.some((rate) => rate !== 0)) issues.push("Bei der gewählten Umsatzsteuer müssen alle Positionen 0 % haben");
  const country = input.buyerCountry?.toUpperCase();
  // Die Sondergebiets-PLZ öffnet den Drittlandweg. Für EU-Behandlungen gelten die bisherigen Länderprüfungen.
  // Der unverbindliche Hinweis steht getrennt von diesen Pflichtprüfungen im Kontakt und im Entwurf.
  const territory = vatTerritory(country, input.buyerPostalCode);
  if (treatment === "reverse_charge") {
    if (!input.sellerUstId?.trim()) issues.push("Reverse Charge braucht deine USt-IdNr. in den Firmendaten");
    // § 14a Abs. 1 Satz 3 UStG: die USt-IdNr. des Leistungsempfängers auf der Rechnung; die Leistung geht mit Art S und der
    // ihm in einem anderen Mitgliedstaat erteilten Nummer in die Zusammenfassende Meldung (§ 18a Abs. 7 Satz 1 Nr. 3 Buchst. a),
    // eine nordirische gilt nur im Warenverkehr (UStAE 1.10 Abs. 3). Geprüft wie dort und nach dem Aufbau je Mitgliedstaat
    // (#1433), solange sich die Nummer noch berichtigen lässt. Storno und Korrektur nur, ob sie da ist: Vor #1433 ließ sich
    // jede Nummer festschreiben.
    const buyerUstId = normalizeUstId(input.buyerUstId ?? "");
    if (!buyerUstId) issues.push("Reverse Charge braucht die USt-IdNr. des Kunden");
    else {
      const problem = kundenUstIdSperre(treatment, buyerUstId, input.correctsInvoice);
      if (problem) issues.push(problem);
    }
    if (country === "DE") issues.push("Reverse Charge gilt nur für Kunden im EU-Ausland");
  }
  if (treatment === "bauleistung_13b") {
    // EN 16931 BR-AE-02: Kategorie AE braucht beim Käufer die USt-IdNr. (BT-48) oder eine Registernummer (BT-47), die Haben
    // am Kontakt nicht führt. Auf der Rechnung selbst ist sie keine Pflichtangabe; beim Verkäufer genügt die Steuernummer
    // (BT-32), deshalb hier keine Prüfung der eigenen USt-IdNr. (KoSIT-Validator, #1934)
    const buyerUstId = normalizeUstId(input.buyerUstId ?? "");
    if (!buyerUstId) issues.push("Bauleistung im Inland braucht die USt-IdNr. des Kunden (für die E-Rechnung)");
    else if (!input.correctsInvoice && !isValidGermanUstId(buyerUstId)) {
      issues.push(`${buyerUstId}: keine gültige deutsche USt-IdNr. (DE und neun Ziffern mit Prüfziffer)`);
    }
    if (country && country !== "DE") issues.push("Bauleistung im Inland nur an Kunden in Deutschland");
  }
  if (treatment === "ig_lieferung") {
    // § 14a Abs. 3 UStG: auf der Rechnung die USt-IdNr. von Lieferer und Abnehmer; § 6a Abs. 1 Satz 1 Nr. 4: der Abnehmer
    // verwendet eine ihm von einem anderen Mitgliedstaat erteilte USt-IdNr. Geprüft wie in der Zusammenfassenden Meldung, dazu
    // der Aufbau je Mitgliedstaat (#1413): Nach dem Festschreiben ließe sich die Nummer nicht mehr berichtigen. Storno und
    // Korrektur nicht, sie nehmen eine festgeschriebene Rechnung zurück, auch eine von vor #1413.
    if (!input.sellerUstId?.trim()) issues.push("Innergemeinschaftliche Lieferung braucht deine USt-IdNr. in den Firmendaten (§ 14a Abs. 3 UStG)");
    const buyerUstId = normalizeUstId(input.buyerUstId ?? "");
    if (!buyerUstId) issues.push("Innergemeinschaftliche Lieferung braucht die USt-IdNr. des Kunden (§ 6a Abs. 1 Nr. 4 UStG)");
    else {
      const problem = kundenUstIdSperre(treatment, buyerUstId, input.correctsInvoice);
      if (problem) issues.push(problem);
    }
    // Nordirland gehört für Waren weiter zum Gemeinschaftsgebiet (XI-Nummer bei Ländercode GB)
    const nordirland = country === "GB" && buyerUstId.startsWith("XI");
    if (country && (country === "DE" || !(inEuVatArea(country) || nordirland))) {
      issues.push("Innergemeinschaftliche Lieferung nur an Kunden in einem anderen EU-Mitgliedstaat");
    }
  }
  if (treatment === "ausfuhr") {
    // EN 16931 BR-G-02: Kategorie G verlangt die USt-IdNr. des Verkäufers (BT-31) oder seines Steuervertreters
    if (!input.sellerUstId?.trim()) issues.push("Ausfuhrlieferung braucht deine USt-IdNr. in den Firmendaten (EN 16931 BR-G-02)");
    // Haben nimmt die Anschrift des Kunden als Bestimmungsort; liegt sie in der EU, passt die Ausfuhr nicht
    if (country && !territory && inEuVatArea(country)) {
      issues.push("Ausfuhrlieferung nur an Kunden außerhalb der EU; im Gemeinschaftsgebiet ist es eine innergemeinschaftliche Lieferung");
    }
  }
  const place = input.foreignPlace;
  const actualForeignPlace =
    place?.noForeignVat && /^[A-Z]{2}$/.test(place.country) && (!inEuVatArea(place.country) || vatTerritory(place.country, place.postalCode));
  if (treatment === "drittland" && country === "DE" && !territory && !actualForeignPlace) {
    issues.push("Der Kunde sitzt in Deutschland; die Leistung ist im Inland steuerbar");
  }
  const beispiel = befreiungBeispiel(treatment);
  if (beispiel && !input.exemptionReason?.trim()) {
    issues.push(`Bei steuerfreien Umsätzen bitte die Vorschrift angeben, z. B. „Steuerfrei nach ${beispiel}“`);
  }
  return issues;
}

/** Beispiel für den Pflichthinweis zur Befreiung; null, wo die Behandlung keinen Hinweis verlangt */
export function befreiungBeispiel(treatment: string): string | null {
  if (treatment === "steuerfrei") return "§ 4 Nr. 14 UStG";
  if (treatment === "steuerfrei_vorsteuer") return "§ 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG";
  return null;
}

/** Fehler im Editor, solange der Pflichthinweis zur Befreiung fehlt */
export function befreiungFehlt(treatment: string, note: string): string | null {
  const beispiel = befreiungBeispiel(treatment);
  return beispiel && !note.trim() ? `Trag die Befreiungsvorschrift ein, etwa ${beispiel}.` : null;
}

/** § 14a UStG: Bei Reverse Charge und innergemeinschaftlicher Lieferung muss die USt-IdNr. des Leistenden auf der Rechnung stehen */
export const needsSellerVatId = (treatment: TaxTreatment): boolean => treatment === "reverse_charge" || treatment === "ig_lieferung";
