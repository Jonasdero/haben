import { naechsterWerktag } from "./holidays.ts";
import type { Bundesland } from "./steuernummer.ts";
import { z } from "zod/mini";

export const vatPeriodSchema = z.object({
  year: z.int().check(z.minimum(2000), z.maximum(2100)),
  /** 1–12 für Monatszeiträume */
  month: z.int().check(z.minimum(1), z.maximum(12)),
});

export type VatPeriod = z.infer<typeof vatPeriodSchema>;

/**
 * Voranmeldungszeitraum mit dem Schlüssel, den ELSTER im Feld Zeitraum der Voranmeldung erwartet: 01–12 für die Monate,
 * 41–44 für die Kalendervierteljahre. Haben speichert ihn so in vat_returns.month.
 */
export const filingPeriodSchema = z.object({
  year: z.int().check(z.minimum(2000), z.maximum(2100)),
  month: z.int().check(z.refine((m) => (m >= 1 && m <= 12) || (m >= 41 && m <= 44), "Monat 1–12 oder Quartal 41–44")),
});

/** Kalendervierteljahr (Zeitraum 41–44)? */
export function isQuarter({ month }: VatPeriod): boolean {
  return month >= 41 && month <= 44;
}

/**
 * Das Kalenderjahr als Zeitraum-Schlüssel, nur für die jährliche Zusammenfassende Meldung (§ 18a Abs. 9 UStG); eine Voranmeldung
 * für das Jahr gibt es nicht. Der Schlüssel folgt auf die Quartale wie im ELSTER-Feld `quart` der Meldung (1–4 Quartale, 5 Jahr).
 */
export const ZM_JAHR = 45;

/** Kalenderjahr der Zusammenfassenden Meldung (Zeitraum 45)? */
export function isZmJahr({ month }: VatPeriod): boolean {
  return month === ZM_JAHR;
}

/** Quartal eines Monats als Zeitraum-Schlüssel: März → 41, Oktober → 44 */
export function quarterOfMonth(month: number): number {
  return 40 + Math.ceil(month / 3);
}

/** Die Monate eines Zeitraums: ein Monat, die drei eines Quartals oder die zwölf des Kalenderjahres */
export function monthsOfPeriod(period: VatPeriod): VatPeriod[] {
  if (isZmJahr(period)) return monthsFrom({ year: period.year, month: 1 }, 12);
  if (!isQuarter(period)) return [period];
  const first = (period.month - 41) * 3 + 1;
  return [first, first + 1, first + 2].map((month) => ({ year: period.year, month }));
}

/** Letzter Monat des Zeitraums, nach dem sich die Frist richtet */
export function lastMonthOfPeriod(period: VatPeriod): VatPeriod {
  return monthsOfPeriod(period).at(-1)!;
}

/** Erster Tag des Zeitraums und erster Tag danach (ausschließlich), JJJJ-MM-TT */
export function periodRange(period: VatPeriod): { start: string; end: string } {
  const first = monthsOfPeriod(period)[0]!;
  const last = lastMonthOfPeriod(period);
  const start = `${first.year}-${String(first.month).padStart(2, "0")}-01`;
  const end = last.month === 12 ? `${last.year + 1}-01-01` : `${last.year}-${String(last.month + 1).padStart(2, "0")}-01`;
  return { start, end };
}

export const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"] as const;

/** „Oktober 2026“, für Quartale „4. Quartal 2026“, für das Jahr „Kalenderjahr 2026“ */
export function periodLabel({ year, month }: VatPeriod): string {
  if (month === ZM_JAHR) return `Kalenderjahr ${year}`;
  return month >= 41 ? `${month - 40}. Quartal ${year}` : `${MONTHS[month - 1]} ${year}`;
}

/**
 * Mehrere Zeiträume eines Jahres, aufeinanderfolgende zusammengefasst: „März und April 2025“, „Januar bis Juni 2025“,
 * Läufe mit Komma getrennt. Monate und Quartale bilden getrennte Läufe.
 */
export function periodsLabel(periods: readonly VatPeriod[]): string {
  const laeufe: VatPeriod[][] = [];
  for (const period of periods) {
    const lauf = laeufe.at(-1);
    const vorher = lauf?.at(-1);
    const folgt = vorher && vorher.year === period.year && vorher.month + 1 === period.month && isQuarter(vorher) === isQuarter(period);
    if (lauf && folgt) lauf.push(period);
    else laeufe.push([period]);
  }
  return laeufe.map(laufLabel).join(", ");
}

/** „März 2025“, „März und April 2025“, „Januar bis Juni 2025“, „1. und 2. Quartal 2025“ */
function laufLabel(lauf: readonly VatPeriod[]): string {
  const first = lauf[0]!;
  const last = lauf.at(-1)!;
  if (lauf.length === 1) return periodLabel(first);
  const name = (p: VatPeriod) => (isQuarter(p) ? `${p.month - 40}.` : MONTHS[p.month - 1]);
  return `${name(first)} ${lauf.length === 2 ? "und" : "bis"} ${periodLabel(last)}`;
}

/** "2026-10", für Quartale "2026-Q4", für das Jahr "2026" */
export function periodKey({ year, month }: VatPeriod): string {
  if (month === ZM_JAHR) return String(year);
  return month >= 41 ? `${year}-Q${month - 40}` : `${year}-${String(month).padStart(2, "0")}`;
}

/** Liest Monat ("2026-10") und Quartal ("2026-Q4") */
export function parsePeriodKey(key: string): VatPeriod | null {
  const match = /^(\d{4})-(?:(\d{2})|Q([1-4]))$/.exec(key);
  if (!match) return null;
  const month = match[3] ? 40 + Number(match[3]) : Number(match[2]);
  if (!match[3] && month > 12) return null;
  const parsed = filingPeriodSchema.safeParse({ year: Number(match[1]), month });
  return parsed.success ? parsed.data : null;
}

export function previousPeriod({ year, month }: VatPeriod): VatPeriod {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

/** Der Monat eines Tages (JJJJ-MM-TT) */
export const monthOfDate = (date: string): VatPeriod => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });

/** Monate (1–12) als fortlaufende Zahl, damit sich über den Jahreswechsel zählen und verschieben lässt */
export const monthIndex = ({ year, month }: VatPeriod) => year * 12 + month - 1;

export function monthOfIndex(index: number): VatPeriod {
  const year = Math.floor(index / 12);
  return { year, month: index - year * 12 + 1 };
}

/** `count` Monate ab `start` vorwärts bzw. rückwärts, `start` zuerst */
export const monthsFrom = (start: VatPeriod, count: number): VatPeriod[] => Array.from({ length: count }, (_, i) => monthOfIndex(monthIndex(start) + i));
export const monthsBack = (start: VatPeriod, count: number): VatPeriod[] => Array.from({ length: count }, (_, i) => monthOfIndex(monthIndex(start) - i));

/** Die Monate von `from` bis `to`, beide einschließlich; leer, wenn `to` davor liegt */
export const monthsBetween = (from: VatPeriod, to: VatPeriod): VatPeriod[] => monthsFrom(from, Math.max(0, monthIndex(to) - monthIndex(from) + 1));

/** Der Vormonat eines Tages (JJJJ-MM-TT) als "JJJJ-MM", etwa für den Umsatz des Vormonats in der Übersicht */
export function previousMonthKey(date: string): string {
  return periodKey(previousPeriod(monthOfDate(date)));
}

const berlinMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit" });
const berlinDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" });

/** Ein Tag JJJJ-MM-TT als TT.MM.JJJJ, ohne Zeitzone (für Meldungen und Texte außerhalb des Browsers) */
export const datumDeutsch = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Der Kalendertag in Deutschland als YYYY-MM-DD: Der Server läuft im Container in UTC, dort wäre es bis 1 Uhr (Sommerzeit 2 Uhr) noch der Vortag */
export function germanDay(now: Date = new Date()): string {
  return berlinDay.format(now);
}

/**
 * Der Zeitraum, der zu einem Zeitpunkt gerade abzugeben ist (Vormonat). Maßgeblich ist der Monat in Deutschland, nicht
 * die Zeitzone des Servers (im Container UTC) oder des Browsers.
 */
export function currentFilingPeriod(now: Date): VatPeriod {
  return previousPeriod(currentMonth(now));
}

/** Der laufende Monat in Deutschland */
export function currentMonth(now: Date = new Date()): VatPeriod {
  const [year, month] = berlinMonth.format(now).split("-").map(Number) as [number, number];
  return { year, month };
}

/** Das laufende Jahr in Deutschland */
export function currentYear(now: Date = new Date()): number {
  return currentMonth(now).year;
}

/**
 * Fälligkeit nach dem Gesetz: der 10. Tag nach Ablauf des Zeitraums (§ 18 Abs. 1 Satz 4 UStG), also der 10. des Monats
 * nach dem Monat bzw. Quartal; mit Dauerfristverlängerung einen Monat später (§ 46 UStDV). Ohne die Verschiebung nach
 * § 108 Abs. 3 AO; für § 11 EStG zählt sie nicht (BFH X R 44/16).
 */
export function gesetzlicheFaelligkeit(period: VatPeriod, dauerfrist = false): string {
  const { year, month } = lastMonthOfPeriod(period);
  const offset = month + (dauerfrist ? 2 : 1);
  const dueYear = year + Math.floor((offset - 1) / 12);
  const dueMonth = ((offset - 1) % 12) + 1;
  return `${dueYear}-${String(dueMonth).padStart(2, "0")}-10`;
}

/**
 * Fälligkeit (gesetzlicheFaelligkeit); fällt sie auf ein Wochenende oder einen Feiertag, gilt der nächste Werktag
 * (§ 108 Abs. 3 AO).
 */
export function dueDate(period: VatPeriod, bundesland: Bundesland | null = null, dauerfrist = false): string {
  return naechsterWerktag(gesetzlicheFaelligkeit(period, dauerfrist), bundesland);
}
