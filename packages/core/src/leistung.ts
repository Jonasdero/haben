import { lineAmount, type Millis, type UnitLabel } from "./invoice.ts";
import { roundHalfAwayFromZero, type Cents } from "./money.ts";
import { type Discount, discountedLineAmount } from "./rabatt.ts";

/*
 * Abrechenbare Leistungen (#417): Dauer in Minuten lesen und zeigen, Betrag eines Eintrags. Die Dauer eines Eintrags
 * liegt zwischen einer Minute und einem Tag.
 */

const MAX_MINUTES = 24 * 60;

/**
 * Liest eine Dauer in ganzen Minuten: "1:30", "1,5" bzw. "1.5" (Stunden), "2", "1h 30min", "45 min". Null, wenn es keine
 * Dauer ist, null Minuten oder mehr als 24 Stunden herauskommen.
 */
export function parseDuration(input: string): number | null {
  const minutes = minutesOf(input.trim().toLowerCase());
  return minutes !== null && minutes >= 1 && minutes <= MAX_MINUTES ? minutes : null;
}

/** Minuten in einer der Schreibweisen von parseDuration, noch ohne Grenzen; null, wenn keine passt */
function minutesOf(text: string): number | null {
  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(text);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const decimal = /^(\d{1,2})(?:[.,](\d{1,2}))?\s*(?:h|std\.?)?$/.exec(text);
  if (decimal) return Math.round(Number(`${decimal[1]}.${decimal[2] ?? "0"}`) * 60);
  const split = /^(?:(\d{1,2})\s*(?:h|std\.?))?\s*(?:(\d{1,4})\s*(?:min\.?|m))?$/.exec(text);
  if (!split || (split[1] === undefined && split[2] === undefined)) return null;
  // neben Stunden nur Minuten unter 60; "90 min" allein ist erlaubt
  return split[1] === undefined || Number(split[2] ?? 0) <= 59 ? Number(split[1] ?? 0) * 60 + Number(split[2] ?? 0) : null;
}

/** Stunden und Minuten, z. B. 90 → "1:30" */
export function formatDuration(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/*
 * Von und Bis eines Eintrags (#2572): Uhrzeiten am Arbeitstag in Minuten seit Mitternacht, ohne Zeitzone und ohne Pause.
 * Beide liegen am selben Tag, spätestens 23:59, Bis nach Von; die Dauer ist dann die Differenz.
 */

export const TIME_ORDER_MESSAGE = "Bis muss nach Von liegen. Über Mitternacht oder mit Pause legst du zwei Einträge an.";

/** Liest eine Uhrzeit: "9:00", "9.30", "0930" oder "9"; null, wenn es keine zwischen 0:00 und 23:59 ist */
export function parseClockTime(input: string): number | null {
  const match = /^(\d{1,2})(?:[:.]?([0-5]\d))?$/.exec(input.trim());
  if (!match || Number(match[1]) > 23) return null;
  return Number(match[1]) * 60 + Number(match[2] ?? 0);
}

/** "9:00–10:30"; leer ohne Uhrzeiten */
export function formatTimeRange(start: number | null | undefined, end: number | null | undefined): string {
  return start == null || end == null ? "" : `${formatDuration(start)}–${formatDuration(end)}`;
}

/** Einheit der Positionen aus „Abrechnen“; der Abgleich mit dem Stundennachweis zählt nur Positionen in ihr */
export const SERVICE_UNIT: UnitLabel = "Std.";

/** Minuten als Menge in Tausendstel Stunden, wie die Position „Leistungen“ sie hat: 100 → 1667 */
export function minutesToMillis(minutes: number): Millis {
  return roundHalfAwayFromZero((minutes * 1000) / 60);
}

/** Minuten mal Stundensatz (Cent je Stunde) auf ganze Cent; ein halber Cent rundet weg von null */
export function serviceAmount(minutes: number, hourlyRateCents: Cents): Cents {
  return roundHalfAwayFromZero((minutes * hourlyRateCents) / 60);
}

/** Was ein Eintrag für die Rechnung hergibt: Dauer, abrechenbare Dauer und Kennzeichen (Stundensatz fehlt = Betrag 0, der Satz wird beim Abrechnen verlangt) */
export interface Abrechenbar {
  minutes: number;
  /** Abrechenbare Dauer; null = die erfasste */
  billableMinutes: number | null;
  nonBillable: boolean;
}

/** Abrechenbare Minuten: 0 bei einem nicht abrechenbaren Eintrag, sonst die abrechenbare Dauer oder die erfasste */
export function billableMinutes(entry: Abrechenbar): number {
  return entry.nonBillable ? 0 : (entry.billableMinutes ?? entry.minutes);
}

/** Abrechenbarer Betrag in Cent; ohne Stundensatz 0 */
export function billableAmount(entry: Abrechenbar & { hourlyRateCents: Cents | null }): Cents {
  return entry.hourlyRateCents === null ? 0 : serviceAmount(billableMinutes(entry), entry.hourlyRateCents);
}

/** Offener Eintrag, wie ihn „Abrechnen“ zu Positionen zusammenfasst */
export interface OffeneLeistung extends Abrechenbar {
  workedOn: string;
  hourlyRateCents: Cents | null;
  project: string;
  /** Artikel des Eintrags (#2920); hourlyRateCents ist dann sein Preis in der Preisart des Belegs */
  articleId?: string | null;
  /** Rabatt des Kunden auf den Artikel, ein fester Betrag je Stunde */
  discount?: Discount | null;
}

/** Position je Artikel, ohne Artikel je Stundensatz */
export interface BillingLine {
  articleId?: string;
  rateCents: Cents;
  /** Rabatt der Position; ein fester Betrag gilt für die ganze Zeile */
  discount?: Discount;
  /** Abrechenbare Minuten */
  minutes: number;
  /** Menge der Position in Tausendstel Stunden */
  quantity: Millis;
  net: Cents;
  projects: string[];
}

export interface BillingPreview {
  entries: number;
  minutes: number;
  net: Cents;
  /** Offene abrechenbare Einträge ohne Stundensatz: ohne ihn lässt sich nicht abrechnen */
  withoutRate: number;
  lines: BillingLine[];
  from: string | null;
  to: string | null;
}

/** Einträge ohne Artikel und je Artikel getrennt, darin je Stundensatz */
const groupKey = (articleId: string | null | undefined, rateCents: Cents) => `${articleId ?? ""} ${rateCents}`;

/** Ein fester Rabatt je Stunde gilt in der Position für die ganze Zeile, wie beim Einfügen aus dem Katalog */
function positionDiscount(discount: Discount | null | undefined, quantity: Millis): Discount | null {
  if (!discount) return null;
  if (discount.kind === "prozent") return discount;
  const value = lineAmount(quantity, discount.value);
  return value > 0 ? { kind: "betrag", value } : null;
}

/**
 * Fasst offene Einträge (nach Arbeitstag sortiert) je Artikel, ohne Artikel je Stundensatz, zu einer Position in Std.
 * zusammen: Menge die Summe der abrechenbaren Minuten, einmal je Position auf Tausendstel gerundet (100 Minuten sind
 * 1,667 Std.), Netto wie jede Rechnungszeile. Zeitraum ist der erste bis letzte Arbeitstag, auch von Einträgen ohne
 * Stundensatz.
 */
export function billingPreview(entries: OffeneLeistung[]): BillingPreview {
  const groups = new Map<string, { rateCents: Cents; entries: OffeneLeistung[] }>();
  for (const entry of entries) {
    if (entry.hourlyRateCents === null) continue;
    const key = groupKey(entry.articleId, entry.hourlyRateCents);
    const group = groups.get(key) ?? { rateCents: entry.hourlyRateCents, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  const lines = [...groups.values()]
    .sort((a, b) => a.rateCents - b.rateCents)
    .map(({ rateCents, entries: group }): BillingLine => {
      const minutes = group.reduce((sum, e) => sum + billableMinutes(e), 0);
      const quantity = minutesToMillis(minutes);
      const discount = positionDiscount(group[0]!.discount, quantity);
      return {
        ...(group[0]!.articleId ? { articleId: group[0]!.articleId } : {}),
        rateCents,
        ...(discount ? { discount } : {}),
        minutes,
        quantity,
        net: discountedLineAmount({ quantity, unitPrice: rateCents, discount }),
        projects: [...new Set(group.map((e) => e.project).filter((p) => p !== ""))],
      };
    });
  const withRate = entries.filter((e) => e.hourlyRateCents !== null).length;
  return {
    entries: withRate,
    minutes: lines.reduce((sum, l) => sum + l.minutes, 0),
    net: lines.reduce((sum, l) => sum + l.net, 0),
    withoutRate: entries.length - withRate,
    lines,
    from: entries[0]?.workedOn ?? null,
    to: entries.at(-1)?.workedOn ?? null,
  };
}

/** Position einer Rechnung, soweit der Abgleich mit dem Stundennachweis sie braucht */
export interface InvoicedHours {
  unit: string;
  unitPrice: Cents;
  quantity: Millis;
  description?: string;
}

/** Bezeichnung der Position für Einträge ohne Artikel, je Belegsprache */
export const SERVICE_LINE_TITLE = { de: "Leistungen", en: "Services" } as const;

/** Je Stundensatz (mit description: je Artikel darin): Menge aus den Einträgen und Menge der Positionen in Std. */
export interface TimesheetMismatch {
  rateCents: Cents;
  description?: string;
  entries: Millis;
  invoiced: Millis;
}

/**
 * Passt der Stundennachweis zur Rechnung? Einträge auf einem Entwurf lassen sich nicht ändern, die Positionen schon: Wer
 * Stunden oder Satz in der Position ändert, bekäme einen Nachweis, der der Rechnung widerspricht. Die Einträge
 * (abrechenbare Minuten) werden wie in billingPreview je Artikel (articleId) bzw. Satz einmal gerundet und je Satz mit der Summe der
 * Positionen in Std. zu diesem Einzelpreis verglichen. Teilen sich mehrere Artikel einen Preis, muss zusätzlich jeder
 * mindestens seine Menge in Positionen mit seiner Bezeichnung haben (billedDescription), gleich benannte zusammen. Weitere
 * Positionen, etwa Reisekosten, stören nicht.
 */
export function timesheetMismatches(
  entries: readonly { minutes: number; hourlyRateCents: Cents | null; articleId?: string | null; billedDescription?: string | null }[],
  lines: readonly InvoicedHours[],
): TimesheetMismatch[] {
  const rates = new Map<Cents, Map<string | null, { description: string | null; minutes: number }>>();
  for (const e of entries) {
    if (e.hourlyRateCents === null) continue;
    const groups = rates.get(e.hourlyRateCents) ?? new Map<string | null, { description: string | null; minutes: number }>();
    const description = e.billedDescription ?? null;
    const key = e.articleId ?? description;
    rates.set(e.hourlyRateCents, groups.set(key, { description, minutes: (groups.get(key)?.minutes ?? 0) + e.minutes }));
  }
  return [...rates.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([rateCents, groups]): TimesheetMismatch[] => {
      const atRate = lines.filter((l) => l.unit === SERVICE_UNIT && l.unitPrice === rateCents);
      const sum = (list: readonly InvoicedHours[]) => list.reduce((total, l) => total + l.quantity, 0);
      const millis = (list: { minutes: number }[]) => list.reduce((total, g) => total + minutesToMillis(g.minutes), 0);
      const expected = millis([...groups.values()]);
      if (sum(atRate) !== expected) return [{ rateCents, entries: expected, invoiced: sum(atRate) }];
      if (groups.size === 1) return [];
      const named = [...new Set([...groups.values()].map((g) => g.description))].flatMap((description) => {
        if (description === null) return [];
        const invoiced = sum(atRate.filter((l) => l.description === description));
        const quantity = millis([...groups.values()].filter((g) => g.description === description));
        return [{ rateCents, description, entries: quantity, invoiced }];
      });
      // Mehr als erfasst darf nur unter einem Artikel stehen, der wie die Position ohne Artikel heißt: Dort stehen auch deren Stunden
      const unnamed = [...groups.values()].some((g) => g.description === null);
      const titles: readonly string[] = Object.values(SERVICE_LINE_TITLE);
      return named.filter((n) => n.invoiced < n.entries || (n.invoiced > n.entries && !(unnamed && titles.includes(n.description))));
    });
}
