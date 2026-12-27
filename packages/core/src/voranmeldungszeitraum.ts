import type { Cents } from "./money.ts";
import {
  isQuarter,
  lastMonthOfPeriod,
  monthIndex,
  monthsBack,
  monthsFrom,
  monthsOfPeriod,
  parsePeriodKey,
  periodLabel,
  previousPeriod,
  quarterOfMonth,
  type VatPeriod,
} from "./period.ts";

/**
 * Voranmeldungszeitraum nach § 18 Abs. 2 UStG: das Kalendervierteljahr, der Kalendermonat bei mehr als 9.000 € Steuer im
 * Vorjahr, Befreiung bei höchstens 2.000 €. Festgelegt wird er vom Finanzamt; Haben schlägt nur vor.
 */
export const VAT_FREQUENCIES = ["monatlich", "vierteljaehrlich", "keine"] as const;
export type VatFrequency = (typeof VAT_FREQUENCIES)[number];

export const VAT_FREQUENCY_LABEL: Record<VatFrequency, string> = {
  monatlich: "monatlich",
  vierteljaehrlich: "vierteljährlich",
  keine: "keine Voranmeldung (befreit)",
};

/** Ab diesem Monat eines Jahres gilt der Zeitraum; ein Wechsel im Jahr nur zum Beginn eines Quartals */
export const FREQUENCY_START_MONTHS = [1, 4, 7, 10] as const;

export interface VatFrequencySetting {
  year: number;
  fromMonth: number;
  frequency: VatFrequency;
  /** Befreit und die Zusammenfassende Meldung nur einmal im Jahr (§ 18a Abs. 9 UStG, zm-zeitraum.ts); sonst je Quartal */
  zmJaehrlich?: boolean;
}

/** Ohne Einstellung gilt die monatliche Abgabe, wie in Haben vor dieser Einstellung. */
export const DEFAULT_VAT_FREQUENCY: VatFrequency = "monatlich";

const order = (s: Pick<VatFrequencySetting, "year" | "fromMonth">) => s.year * 100 + s.fromMonth;

/**
 * Einstellung, die in einem Monat gilt: die letzte bis dahin. Ein Jahr ohne eigene Einstellung übernimmt die des Vorjahres; das
 * Finanzamt ändert den Zeitraum nur, wenn sich die Steuer des Vorjahres ändert.
 */
export function settingAt(settings: readonly VatFrequencySetting[], { year, month }: VatPeriod): VatFrequencySetting | undefined {
  const at = year * 100 + month;
  // Bei gleichem Beginn gilt die erste Einstellung
  return settings
    .filter((setting) => order(setting) <= at)
    .reduce<VatFrequencySetting | undefined>((latest, setting) => (!latest || order(setting) > order(latest) ? setting : latest), undefined);
}

/** Zeitraum, der in einem Monat gilt (`settingAt`); ohne Einstellung monatlich */
export function frequencyAt(settings: readonly VatFrequencySetting[], month: VatPeriod): VatFrequency {
  return settingAt(settings, month)?.frequency ?? DEFAULT_VAT_FREQUENCY;
}

/** Der Voranmeldungszeitraum, zu dem ein Monat gehört; null ohne Voranmeldung */
export function filingPeriodOfMonth(month: VatPeriod, frequency: VatFrequency): VatPeriod | null {
  if (frequency === "keine") return null;
  return frequency === "vierteljaehrlich" ? { year: month.year, month: quarterOfMonth(month.month) } : month;
}

/** Der laufende Zeitraum für eine Seite, die es auch ohne Voranmeldung gibt: dann der Monat selbst */
export function laufenderZeitraum(settings: readonly VatFrequencySetting[], heute: VatPeriod): VatPeriod {
  return filingPeriodOfMonth(heute, frequencyAt(settings, heute)) ?? heute;
}

/** Passt der Zeitraum zur Einstellung, also gilt für jeden seiner Monate dieselbe Art (Monat oder Quartal)? */
export function periodMatchesFrequency(settings: readonly VatFrequencySetting[], period: VatPeriod): boolean {
  const expected: VatFrequency = isQuarter(period) ? "vierteljaehrlich" : "monatlich";
  return monthsOfPeriod(period).every((month) => frequencyAt(settings, month) === expected);
}

/** Alle Voranmeldungszeiträume eines Jahres nach der Einstellung, in zeitlicher Reihenfolge */
export function filingPeriodsOfYear(settings: readonly VatFrequencySetting[], year: number): VatPeriod[] {
  const periods: VatPeriod[] = [];
  for (const month of monthsFrom({ year, month: 1 }, 12)) {
    const period = filingPeriodOfMonth(month, frequencyAt(settings, month));
    if (period && !periods.some((p) => p.month === period.month)) periods.push(period);
  }
  return periods;
}

/**
 * Der zuletzt abgelaufene Voranmeldungszeitraum vor dem Monat `today` (JJJJ-MM): bei monatlicher Abgabe der Vormonat,
 * bei vierteljährlicher das letzte volle Quartal. null, wenn in den zwei Jahren davor keiner abgelaufen ist (befreit).
 */
export function latestEndedPeriod(settings: readonly VatFrequencySetting[], today: VatPeriod): VatPeriod | null {
  for (const month of monthsBack(previousPeriod(today), 24)) {
    const period = filingPeriodOfMonth(month, frequencyAt(settings, month));
    if (period && lastMonthOfPeriod(period).month === month.month) return period;
  }
  return null;
}

/**
 * Der Zeitraum, den eine Auswertung ohne Angabe eines Zeitraums für ein Jahr zeigt: im Jahr der Voranmeldung, die ansteht,
 * der zuletzt abgelaufene Zeitraum nach der Einstellung (bei vierteljährlicher Abgabe das Quartal, nicht der Monat); in einem
 * früheren Jahr der letzte, in einem späteren der erste Zeitraum des Jahres. Ohne Voranmeldung (befreit) der Monat.
 */
export function standardPeriodImJahr(settings: readonly VatFrequencySetting[], year: number, heute: VatPeriod): VatPeriod {
  const abgelaufen = latestEndedPeriod(settings, heute);
  if (abgelaufen?.year === year) return abgelaufen;
  const faellig = previousPeriod(heute);
  const monat = { year, month: year === faellig.year ? faellig.month : year < faellig.year ? 12 : 1 };
  return filingPeriodOfMonth(monat, frequencyAt(settings, monat)) ?? monat;
}

/** Zeiträume als Zahl JJJJMM, damit sie sich vergleichen und in einer Menge führen lassen */
const periodNumber = (period: VatPeriod) => period.year * 100 + period.month;

/**
 * Zählt der Zeitraum für Voranmeldung und Fristen (#2103)? Ab `start`, der ersten Voranmeldung aus Haben oder dem
 * ersten Buchungsmonat (#3662); ein Zeitraum zählt mit seinem letzten Monat. Nur nach der Einstellung des Monats (nicht befreit, Monat bzw.
 * Quartal wie eingestellt) und nicht, wenn am Ende des Zeitraums Kleinunternehmer (Stand im Monat, nicht heute: Wer zum
 * Jahreswechsel umstellt, schuldet die Voranmeldung für Dezember noch). Dieselbe Regel für Fristen, Übersicht und
 * /umsatzsteuer.
 */
export function zeitraumZaehlt(settings: readonly VatFrequencySetting[], start: VatPeriod, period: VatPeriod, kleinunternehmer: boolean): boolean {
  const last = lastMonthOfPeriod(period);
  const eingestellt = filingPeriodOfMonth(last, frequencyAt(settings, last));
  return !kleinunternehmer && periodNumber(last) >= periodNumber(start) && eingestellt !== null && periodNumber(eingestellt) === periodNumber(period);
}

/**
 * Alle Zeiträume, die zählen (`zeitraumZaehlt`) und deren letzter Monat ab `start` und vor dem Monat `bis` liegt, älteste
 * zuerst. `kleinunternehmerAm` bekommt den letzten Monat des Zeitraums.
 */
export function zaehlendeZeitraeume(
  settings: readonly VatFrequencySetting[],
  start: VatPeriod,
  bis: VatPeriod,
  kleinunternehmerAm: (letzterMonat: VatPeriod) => boolean = () => false,
): VatPeriod[] {
  // Monat für Monat; ein Zeitraum kommt mit seinem letzten Monat dazu
  return monthsFrom(start, Math.max(0, monthIndex(bis) - monthIndex(start))).flatMap((monat) => {
    const period = filingPeriodOfMonth(monat, frequencyAt(settings, monat));
    return period && lastMonthOfPeriod(period).month === monat.month && zeitraumZaehlt(settings, start, period, kleinunternehmerAm(monat)) ? [period] : [];
  });
}

/**
 * Alle abgelaufenen Zeiträume, die weder gesendet noch vermerkt sind, älteste zuerst: ab `start` wie bei den Fristen (#2103,
 * vorher ab der ersten Abgabe in Haben, #1102), ohne festes Fenster, denn ein Rückstand verjährt nicht nach einem Jahr
 * (§ 18 Abs. 1 UStG). Nie der laufende Zeitraum: Eine Voranmeldung ist erst nach Ablauf abzugeben (§ 18 Abs. 1 UStG).
 */
export function openFilingPeriods(
  settings: readonly VatFrequencySetting[],
  today: VatPeriod,
  abgegeben: readonly VatPeriod[],
  start: VatPeriod,
  kleinunternehmerAm: (letzterMonat: VatPeriod) => boolean = () => false,
): VatPeriod[] {
  const erledigt = new Set(abgegeben.map(periodNumber));
  return zaehlendeZeitraeume(settings, start, today, kleinunternehmerAm).filter((p) => !erledigt.has(periodNumber(p)));
}

/** Die Zeiträume der letzten `months` Monate bis einschließlich `today`, neueste zuerst; befreite Monate fehlen */
export function recentFilingPeriods(settings: readonly VatFrequencySetting[], today: VatPeriod, months = 13): VatPeriod[] {
  const periods: VatPeriod[] = [];
  for (const month of monthsBack(today, months)) {
    const period = filingPeriodOfMonth(month, frequencyAt(settings, month));
    if (period && !periods.some((p) => p.year === period.year && p.month === period.month)) periods.push(period);
  }
  return periods;
}

export interface FrequencySuggestion {
  frequency: VatFrequency;
  /** Begründung mit Betrag und Vorschrift, für die Anzeige */
  reason: string;
  /** Hinweis, wenn Haben nur einen Teil der Steuer des Vorjahres kennt (#3892); null, wenn sie vollständig ist oder nicht zählt */
  unvollstaendig: string | null;
}

export interface FrequencyBasis {
  /** Jahr, für das der Zeitraum gesucht ist */
  year: number;
  /** Steuer des Vorjahres (Summe der Vorauszahlungen bzw. Zahllast, negativ = Überschuss); null = unbekannt */
  previousYearTax: Cents | null;
  /** Erster Monat mit Tätigkeit (JJJJ-MM): Gründungsdatum oder erste Buchung; null = unbekannt, ein älterer Betrieb */
  firstActivity: string | null;
  /** Erster Monat mit Buchungen (JJJJ-MM): Davor fehlt Steuer in `previousYearTax`; ohne Angabe gilt sie als vollständig */
  firstEntry?: string | null;
  /** Kleinunternehmer (§ 19 UStG) in `year`: Dann gilt die Regel für Neugründungen nicht (#4038) */
  kleinunternehmer?: boolean;
  /** `year` ist das Jahr des Wechsels vom Kleinunternehmer zur Regelbesteuerung: Dann gibt es keine Befreiung (#4093) */
  wechselVomKleinunternehmer?: boolean;
}

const euro = (cents: Cents) => `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }).format(Math.trunc(cents / 100))} €`;

/**
 * Grenzen aus § 18 Abs. 2 Satz 2 und 3 UStG: 9.000 € und 2.000 € ab 2025 (Viertes Bürokratieentlastungsgesetz), bis 2024
 * 7.500 € und 1.000 €. Maßgeblich ist die Fassung im Jahr, für das der Zeitraum gilt.
 */
export const MONTHLY_ABOVE: Cents = 900_000;
export const EXEMPT_UP_TO: Cents = 200_000;
const MONTHLY_ABOVE_BIS_2024: Cents = 750_000;
const EXEMPT_UP_TO_BIS_2024: Cents = 100_000;

function limitsFor(year: number): { monthlyAbove: Cents; exemptUpTo: Cents } {
  return year <= 2024 ? { monthlyAbove: MONTHLY_ABOVE_BIS_2024, exemptUpTo: EXEMPT_UP_TO_BIS_2024 } : { monthlyAbove: MONTHLY_ABOVE, exemptUpTo: EXEMPT_UP_TO };
}

/**
 * Statt einer Befreiung für Kleinunternehmer: Sie melden nur an, wenn sie selbst Steuer schulden (§ 18 Abs. 4a UStG), und
 * befreit lehnte Haben auch das ab (`periodProblem`). Fristen haben sie bei keiner Einstellung.
 */
const nurBeiEigenerSteuer = (tax: string): Omit<FrequencySuggestion, "unvollstaendig"> => ({
  frequency: "vierteljaehrlich",
  reason: `${tax}: vierteljährlich. Abgeben musst du als Kleinunternehmer nur für Zeiträume, in denen du selbst Umsatzsteuer schuldest, etwa nach § 13b UStG (§ 18 Abs. 4a UStG). Bei „befreit“ nimmt Haben auch diese Voranmeldung nicht an.`,
});

/** Warum Haben bei niedriger Steuer keine Befreiung vorschlägt */
type OhneBefreiung = "neugruendung" | "kleinunternehmer" | "wechsel";

/** Gründe, aus denen das Finanzamt nicht befreit, mit Vorschrift */
const KEINE_BEFREIUNG: Record<Exclude<OhneBefreiung, "kleinunternehmer">, string> = {
  neugruendung: "denn im Jahr nach der Aufnahme der Tätigkeit gibt es keine Befreiung (Abschn. 18.7 Abs. 5 UStAE)",
  wechsel: "denn im Jahr des Wechsels vom Kleinunternehmer zur Regelbesteuerung gibt es keine Befreiung (Abschn. 18.2 Abs. 2 Satz 3 UStAE)",
};

/**
 * Der Wechsel vom Kleinunternehmer steht erst seit dem BMF-Schreiben vom 18.03.2025 (Nr. 31, anzuwenden ab 2025) in Abschn. 18.2
 * Abs. 2 Satz 3 UStAE. Haben wendet das auch nach einem Verzicht (§ 19 Abs. 3 UStG) an: Der Erlass nennt den Wechsel zwar
 * „gesetzlich“, verweist dafür aber auch auf Abschn. 19.3 Abs. 1 Satz 1 bis 3, den Verzicht. Den Grund des Wechsels kennt
 * Haben nicht.
 */
const wechselOhneBefreiung = ({ year, wechselVomKleinunternehmer }: FrequencyBasis): boolean => year >= 2025 && wechselVomKleinunternehmer === true;

function ohneBefreiungWegen(basis: FrequencyBasis, nachSatz6: boolean): OhneBefreiung | null {
  if (nachSatz6) return "neugruendung";
  if (basis.kleinunternehmer) return "kleinunternehmer";
  return wechselOhneBefreiung(basis) ? "wechsel" : null;
}

function byAmount(tax: Cents, what: string, year: number, ohneBefreiung: OhneBefreiung | null): Omit<FrequencySuggestion, "unvollstaendig"> {
  const { monthlyAbove, exemptUpTo } = limitsFor(year);
  const monthly = euro(monthlyAbove);
  const exempt = euro(exemptUpTo);
  if (tax > monthlyAbove) return { frequency: "monatlich", reason: `${what} ${euro(tax)}, mehr als ${monthly}: monatlich (§ 18 Abs. 2 Satz 2 UStG).` };
  if (tax <= exemptUpTo) {
    const ueberschuss = tax < -monthlyAbove ? ` Bei einem Überschuss über ${monthly} kannst du auch monatlich wählen (§ 18 Abs. 2a UStG).` : "";
    if (ohneBefreiung === "kleinunternehmer") return nurBeiEigenerSteuer(`${what} ${euro(tax)}, höchstens ${exempt}`);
    if (ohneBefreiung) {
      const reason = `${what} ${euro(tax)}, höchstens ${exempt}: vierteljährlich, ${KEINE_BEFREIUNG[ohneBefreiung]}.${ueberschuss}`;
      return { frequency: "vierteljaehrlich", reason };
    }
    return {
      frequency: "keine",
      reason: `${what} ${euro(tax)}, höchstens ${exempt}: Das Finanzamt kann dich von der Voranmeldung befreien (§ 18 Abs. 2 Satz 3 UStG); sonst vierteljährlich.${ueberschuss}`,
    };
  }
  return { frequency: "vierteljaehrlich", reason: `${what} ${euro(tax)}, zwischen ${exempt} und ${monthly}: vierteljährlich (§ 18 Abs. 2 Satz 1 UStG).` };
}

/**
 * Hinweis, wenn die Buchungen im Vorjahr erst nach dem Beginn der Tätigkeit anfangen, etwa beim Umzug zu Haben im Lauf des
 * Jahres: Dann ist die Steuer des Vorjahres unvollständig (#3892). Steuer davor zählt mit, bevor hochgerechnet wird; wäre
 * Befreiung möglich, nennt er die Grenzen, ab denen sie entfällt; im Jahr des Wechsels vom Kleinunternehmer (#4093) bleibt davon
 * die für monatlich.
 */
function unvollstaendigHinweis(
  { year, firstActivity, firstEntry }: FrequencyBasis,
  hochgerechnet: boolean,
  frequency: VatFrequency,
  ohneBefreiung: OhneBefreiung | null,
): string | null {
  const januar = `${year - 1}-01`;
  const beginn = firstActivity !== null && firstActivity > januar ? firstActivity : januar;
  if (!firstEntry || firstEntry <= beginn) return null;
  const { monthlyAbove, exemptUpTo } = limitsFor(year);
  const nurMonatlich = ohneBefreiung === "wechsel" && frequency === "vierteljaehrlich" ? `; über ${euro(monthlyAbove)} im Jahr gilt monatlich` : "";
  const grenzen = frequency === "keine" ? `; über ${euro(exemptUpTo)} im Jahr gilt vierteljährlich, über ${euro(monthlyAbove)} monatlich` : nurMonatlich;
  const hinzu = hochgerechnet ? "vor der Hochrechnung auf das Jahr hinzu" : "hinzu";
  return `Unvollständig: In Haben stehen Buchungen erst ab ${periodLabel(parsePeriodKey(firstEntry)!)}. Fiel davor Steuer an, rechne sie ${hinzu}${grenzen}.`;
}

/** 2021 bis 2026 gilt für Neugründungen statt des Monats (§ 18 Abs. 2 Satz 4 UStG) die umgerechnete oder voraussichtliche Steuer (Satz 6) */
export const neugruendungNachSteuer = (year: number): boolean => year >= 2021 && year <= 2026;

/** Im Jahr der Gründung und im Folgejahr gilt der Monat (§ 18 Abs. 2 Satz 4 UStG), außer 2021 bis 2026 (Satz 6) */
export const neugruendungMonatlich = (year: number, startYear: number): boolean =>
  !neugruendungNachSteuer(year) && (startYear === year || startYear === year - 1);

/** Warum ein Kleinunternehmer kein Neugründungsfall nach § 18 Abs. 2 Satz 4 UStG ist: Es ist keine Umsatzsteuer festzusetzen (#4038) */
export const KLEINUNTERNEHMER_OHNE_SATZ_4 =
  "Als Kleinunternehmer musst du nicht allein wegen der Gründung monatlich abgeben (Abschn. 18.7 Abs. 1 Satz 4 UStAE).";

/**
 * Vorschlag für den Voranmeldungszeitraum eines Jahres nach § 18 Abs. 2 UStG in der geltenden Fassung. Wer die Tätigkeit im
 * laufenden oder im Vorjahr aufgenommen hat, gibt monatlich ab (Satz 4); für 2021 bis 2026 ist das ausgesetzt (Satz 6): Dann
 * zählt die auf ein Jahr hochgerechnete Steuer des Vorjahres, im Gründungsjahr die voraussichtliche, die Haben nicht kennt.
 * Eine Befreiung gibt es in diesen beiden Jahren dann nicht (Abschn. 18.7 Abs. 5 Satz 3 UStAE). Für Kleinunternehmer gilt
 * Satz 4 nicht (Abschn. 18.7 Abs. 1 Satz 4 UStAE): Außerhalb von 2021 bis 2026 zählt wie beim älteren Betrieb die Steuer des
 * Vorjahres, ohne Hochrechnung. Eine Befreiung schlägt Haben ihnen nicht vor (`nurBeiEigenerSteuer`), ebenso im Jahr des
 * Wechsels zur Regelbesteuerung (`wechselOhneBefreiung`).
 */
export function suggestFrequency(basis: FrequencyBasis): FrequencySuggestion | null {
  const { year, previousYearTax, firstActivity } = basis;
  const startYear = firstActivity ? Number(firstActivity.slice(0, 4)) : null;
  if (startYear !== null && startYear > year) return null;
  const founder = startYear !== null && startYear >= year - 1;
  const nachSatz4 = startYear !== null && neugruendungMonatlich(year, startYear);
  const nachSatz6 = founder && !nachSatz4;
  if (nachSatz4 && !basis.kleinunternehmer) {
    const reason = `Tätigkeit ${startYear} aufgenommen: im Gründungsjahr und im Folgejahr monatlich (§ 18 Abs. 2 Satz 4 UStG).`;
    return { frequency: "monatlich", reason, unvollstaendig: null };
  }
  if (startYear === year) return null;
  if (previousYearTax === null) return null;
  // Nur einen Teil des Vorjahres tätig: auf ein Jahr hochrechnen, angefangene Monate voll (§ 18 Abs. 2 Satz 6 UStG)
  const months = nachSatz6 && firstActivity ? 13 - Number(firstActivity.slice(5, 7)) : 12;
  const ohneBefreiung = ohneBefreiungWegen(basis, nachSatz6);
  const vorschlag =
    months < 12
      ? byAmount(Math.trunc((previousYearTax * 12) / months), `Steuer ${year - 1} auf ein Jahr hochgerechnet (${months} Monate):`, year, ohneBefreiung)
      : byAmount(previousYearTax, `Steuer ${year - 1}:`, year, ohneBefreiung);
  const reason = nachSatz4 ? `${vorschlag.reason} ${KLEINUNTERNEHMER_OHNE_SATZ_4}` : vorschlag.reason;
  return { ...vorschlag, reason, unvollstaendig: unvollstaendigHinweis(basis, months < 12, vorschlag.frequency, ohneBefreiung) };
}
