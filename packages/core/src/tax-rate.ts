import type { BasisPoints } from "./money.ts";
import { formatPercent, parsePercent } from "./skonto.ts";

/*
 * Steuersatz am Eingangsbeleg (#696): die Vorgaben, die zum Leistungsdatum galten, und ein eigener Satz von 0,01 bis 25 %,
 * etwa der Durchschnittssatz eines Land- oder Forstwirts nach § 24 UStG (7,8 % seit 2025, Forstwirtschaft 5,5 %).
 * Ausgangsrechnungen, Kassenbuch, Direktbuchung, Dauerbelege und Importe bleiben vorerst bei 19, 7 und 0 % (#2171).
 */

/** Art einer Vorgabe; sie gibt der Zeile in der Auswahl ihren Namen */
export type TaxRateKind = "standard" | "reduced" | "zero";

/** Eine Zeile der Tabelle: Satz mit Gültigkeit nach dem Tag der Leistung, `von` und `bis` jeweils einschließlich */
export interface TaxRatePeriod {
  kind: TaxRateKind;
  rate: BasisPoints;
  /** Erster Tag, ISO; null ohne Anfang */
  from: string | null;
  /** Letzter Tag, ISO; null ohne Ende */
  to: string | null;
  source: string;
}

/**
 * Die Vorgaben mit Gültigkeit, ein Jahreswert (Skill `jahreswerte`): Maßgeblich ist der Tag, an dem die Leistung
 * ausgeführt ist (§ 27 Abs. 1 UStG), nicht das Rechnungsdatum. Sätze vor 2020 bucht in Haben niemand mehr. Sätze mit
 * Gültigkeit für Ausgangsrechnungen und Importe: #2171.
 */
export const TAX_RATE_TABLE: readonly TaxRatePeriod[] = [
  { kind: "standard", rate: 1900, from: null, to: "2020-06-30", source: "§ 12 Abs. 1 UStG" },
  {
    kind: "standard",
    rate: 1600,
    from: "2020-07-01",
    to: "2020-12-31",
    source: "§ 28 Abs. 1 UStG (Zweites Corona-Steuerhilfegesetz vom 29.06.2020, BGBl. I S. 1512)",
  },
  { kind: "standard", rate: 1900, from: "2021-01-01", to: null, source: "§ 12 Abs. 1 UStG" },
  { kind: "reduced", rate: 700, from: null, to: "2020-06-30", source: "§ 12 Abs. 2 UStG" },
  {
    kind: "reduced",
    rate: 500,
    from: "2020-07-01",
    to: "2020-12-31",
    source: "§ 28 Abs. 2 UStG (Zweites Corona-Steuerhilfegesetz vom 29.06.2020, BGBl. I S. 1512)",
  },
  { kind: "reduced", rate: 700, from: "2021-01-01", to: null, source: "§ 12 Abs. 2 UStG" },
  { kind: "zero", rate: 0, from: null, to: null, source: "steuerfreie und nicht steuerbare Umsätze, Nullsatz § 12 Abs. 3 UStG" },
];

const appliesOn = (entry: TaxRatePeriod, date: string) => (entry.from === null || entry.from <= date) && (entry.to === null || date <= entry.to);

/**
 * Die Vorgaben, die am Tag der Leistung galten, in der Reihenfolge der Auswahl: Regelsatz, ermäßigt, 0 %. Bei § 13b und
 * innergemeinschaftlichem Erwerb (`selbstGeschuldet`) 19 % und 7 % unabhängig vom Datum: Die Buchung kennt dort nur sie
 * (document-posting.ts), wie vor #696; 16 % und 5 % im 2. Halbjahr 2020 dort sind #2171.
 */
export function taxRatesOn(date: string, selfAssessed = false): TaxRatePeriod[] {
  if (selfAssessed) return TAX_RATE_TABLE.filter((entry) => entry.rate !== 0 && entry.to === null);
  return TAX_RATE_TABLE.filter((entry) => appliesOn(entry, date));
}

/** Kommt der Satz in der Tabelle vor, zu irgendeiner Zeit? Dann hat er einen eigenen Steuerschlüssel (posting.ts) */
export const isTableRate = (rate: BasisPoints): boolean => TAX_RATE_TABLE.some((entry) => entry.rate === rate);

/** Grenzen eines eigenen Satzes in Basispunkten: 0,01 bis 25 % */
export const CUSTOM_RATE_MIN: BasisPoints = 1;
export const CUSTOM_RATE_MAX: BasisPoints = 2500;

/** Ein Satz, der am Tag der Leistung keine Vorgabe war: braucht die Bestätigung § 24; bei § 13b und Erwerb ist er gesperrt */
export function isCustomRate(rate: BasisPoints, date: string, selfAssessed = false): boolean {
  return !taxRatesOn(date, selfAssessed).some((entry) => entry.rate === rate);
}

/** 1900 → „19 %“, 780 → „7,8 %“ */
export const formatTaxRate = (rate: BasisPoints): string => formatPercent(rate);

export type TaxRateInput = { empty: true } | { rate: BasisPoints } | { error: string };

/**
 * Getippter Satz in Basispunkten: „7,8“, „7,8 %“, „7.8“. Komma als Dezimaltrenner, höchstens zwei Nachkommastellen,
 * gelesen mit parsePercent ohne Gleitkommazahl. Ein eigener Satz liegt zwischen 0,01 und 25 %; 0 % ist eine Vorgabe.
 */
export function parseTaxRate(text: string): TaxRateInput {
  if (text.trim().replace(/\s*%$/, "") === "") return { empty: true };
  const rate = parsePercent(text);
  if (rate === null) return { error: "Eine Zahl wie 7,8 mit höchstens zwei Nachkommastellen." };
  if (rate > CUSTOM_RATE_MAX) return { error: "Höchstens 25 %." };
  return { rate };
}

/** Kennzeichen am Feld, solange ein eigener Satz gewählt ist */
export const CUSTOM_RATE_LABEL = "Eigener Satz, §\u00a024 UStG";

/** Bestätigung am Beleg, ohne die Haben einen eigenen Satz nicht als Vorsteuer bucht */
export const averageRateLabel = (rate: BasisPoints): string => `${formatTaxRate(rate)} ist der Durchschnittssatz eines Land- oder Forstwirts (§\u00a024 UStG)`;

/** Warum ein eigener Satz am Beleg nicht geht; null, wenn er gehen kann. Gleich für Formular und Server. */
export function customRateProblem(doc: {
  rates: readonly BasisPoints[];
  /** Tag der Leistung (leistungsdatum), nach dem sich die Vorgaben richten */
  date: string;
  averageTaxRateApplies: boolean;
  /** Vorsteuer wird gebucht (kein Kleinunternehmer, nicht ganz ohne Abzug) */
  vorsteuerAbzug: boolean;
  reverseCharge: string | null;
  currency: string;
  category?: string | null;
}): string | null {
  const custom = doc.rates.filter((rate) => isCustomRate(rate, doc.date, Boolean(doc.reverseCharge)));
  if (custom.length === 0) return null;
  if (custom.some((r) => !Number.isInteger(r) || r < CUSTOM_RATE_MIN || r > CUSTOM_RATE_MAX)) return "Ein eigener Satz liegt zwischen 0,01 und 25 %.";
  if (custom.length > 1) return "Höchstens ein eigener Satz je Beleg.";
  if (doc.reverseCharge) return "Bei § 13b und innergemeinschaftlichem Erwerb gelten nur der Regelsatz und der ermäßigte Satz.";
  if (doc.currency !== "EUR") return "Einen eigenen Satz gibt es nur bei Belegen in Euro. Ausländische Umsatzsteuer ist keine Vorsteuer.";
  if (doc.category === "einfuhrumsatzsteuer") return "Die Einfuhrumsatzsteuer steht als ein Betrag zu 0 % im Beleg.";
  if (doc.vorsteuerAbzug && !doc.averageTaxRateApplies)
    return `${formatTaxRate(custom[0]!)}: Bestätige den Durchschnittssatz nach § 24 UStG. Ausländische Umsatzsteuer ist keine Vorsteuer. Wähle dort 0 % und lass die Steuer im Aufwand.`;
  return null;
}
