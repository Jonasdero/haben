import type { Cents } from "./money.ts";
import {
  isQuarter,
  isZmJahr,
  lastMonthOfPeriod,
  monthOfIndex,
  monthIndex,
  monthsOfPeriod,
  parsePeriodKey,
  quarterOfMonth,
  ZM_JAHR,
  type VatPeriod,
} from "./period.ts";
import { settingAt, type VatFrequencySetting } from "./voranmeldungszeitraum.ts";
import { zmFrist } from "./zm.ts";

/*
 * Meldezeitraum der Zusammenfassenden Meldung: das Kalendervierteljahr (§ 18a Abs. 1 Satz 2 und Abs. 2 UStG) oder das Kalenderjahr. Jährlich
 * darf melden, wen das Finanzamt von den Voranmeldungen befreit hat, solange die Grenzen unten eingehalten sind und keine neuen
 * Fahrzeuge an Abnehmer mit USt-IdNr. gehen (§ 18a Abs. 9 UStG). Wie bei der Voranmeldung stellt der Nutzer das ein.
 */

/** § 18a Abs. 9 Satz 1 Nr. 1 UStG: alle Lieferungen und sonstigen Leistungen, im Vorjahr und voraussichtlich im laufenden Jahr */
export const ZM_JAHR_UMSATZ_BIS: Cents = 200_000_00;
/** § 18a Abs. 9 Satz 1 Nr. 2 UStG: innergemeinschaftliche Lieferungen und sonstige Leistungen im EU-Ausland zusammen */
export const ZM_JAHR_EU_BIS: Cents = 15_000_00;

/** Gilt für das ganze Kalenderjahr „befreit“ mit jährlicher Meldung? Ein Wechsel im Jahr lässt es bei den Quartalen. */
export function zmJaehrlich(settings: readonly VatFrequencySetting[], year: number): boolean {
  return monthsOfPeriod({ year, month: ZM_JAHR }).every((month) => {
    const setting = settingAt(settings, month);
    return setting?.frequency === "keine" && setting.zmJaehrlich === true;
  });
}

/** Der Meldezeitraum, zu dem ein Monat gehört: sein Quartal oder bei jährlicher Meldung das Kalenderjahr */
export function zmZeitraumDesMonats(settings: readonly VatFrequencySetting[], { year, month }: VatPeriod): VatPeriod {
  return { year, month: zmJaehrlich(settings, year) ? ZM_JAHR : quarterOfMonth(month) };
}

/** Der Meldezeitraum davor (-1) oder danach (1); beim Wechsel der Einstellung zum Jahreswechsel von Jahr zu Quartal und zurück */
export function zmNachbar(settings: readonly VatFrequencySetting[], period: VatPeriod, schritt: 1 | -1): VatPeriod {
  const rand = schritt === 1 ? lastMonthOfPeriod(period) : monthsOfPeriod(period)[0]!;
  return zmZeitraumDesMonats(settings, monthOfIndex(monthIndex(rand) + schritt));
}

/** Liest Quartal ("2026-Q4") und Kalenderjahr ("2026"), wie `periodKey` sie schreibt */
export function parseZmKey(key: string): VatPeriod | null {
  if (/^\d{4}$/.test(key)) {
    const year = Number(key);
    return year >= 2000 && year <= 2100 ? { year, month: ZM_JAHR } : null;
  }
  const period = parsePeriodKey(key);
  return period && isQuarter(period) ? period : null;
}

/** Frist eines Meldezeitraums; das Kalenderjahr endet mit dem vierten Quartal: 25. Januar des Folgejahres (§ 18a Abs. 9 Satz 1 UStG) */
export const zmFristVon = (period: VatPeriod): string => zmFrist(period.year, isZmJahr(period) ? 4 : period.month - 40);
