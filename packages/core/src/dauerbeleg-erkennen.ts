/**
 * Regelmäßige Abbuchungen im Bankabruf erkennen (#4063), als Vorschlag für einen Dauerbeleg. Feste Regel ohne Schätzung:
 * gleiche Gegenpartei, gleicher Betrag, gleicher Abstand. Angelegt oder gebucht wird daraus nichts.
 */
import { addDays, naechsterWerktag } from "./holidays.ts";
import { compact, words } from "./matching-text.ts";
import { daysBetween } from "./matching.ts";
import type { Cents } from "./money.ts";
import { monthIndex, monthOfDate } from "./period.ts";
import { type Recurrence, recurrenceParts } from "./recurrence.ts";
import { addMonthsAnchored } from "./recurring.ts";
import { compactIban } from "./sepa-text.ts";

export interface Abbuchung {
  id: string;
  bookingDate: string;
  /** Eingang positiv, Ausgang negativ */
  amount: Cents;
  counterpartyName: string;
  counterpartyIban: string | null;
  /** Bis zu diesem Tag ist das Konto eingelesen; daran zeigt sich, ob die nächste Abbuchung ausgeblieben ist */
  eingelesenBis: string;
}

export interface Abbuchungsreihe {
  /** Gegenpartei, wie „Nicht mehr vorschlagen“ sie sich merkt (gegenparteiSchluessel) */
  schluessel: string;
  /** Name und IBAN aus der letzten Abbuchung */
  counterpartyName: string;
  counterpartyIban: string | null;
  /** Betrag je Abbuchung, positiv */
  amount: Cents;
  recurrence: Recurrence;
  anchorDay: number;
  /** Termin nach der letzten Abbuchung */
  nextDate: string;
  /** Umsätze der Reihe, der letzte zuerst */
  transactionIds: string[];
}

/** Erkannte Abstände mit der nötigen Zahl der Abbuchungen: Bei jährlichen wären drei erst nach zwei Jahren beisammen */
const ABSTAENDE: readonly { recurrence: Recurrence; mindestens: number }[] = [
  { recurrence: "P1M", mindestens: 3 },
  { recurrence: "P3M", mindestens: 3 },
  { recurrence: "P1Y", mindestens: 2 },
];

/**
 * So viele Tage darf eine Abbuchung neben ihrem Termin liegen. Vier, weil auf einen Karfreitag erst der Dienstag nach Ostern
 * als Bankarbeitstag folgt (TARGET-Kalender); Wochenenden brauchen zwei.
 */
const SPIELRAUM_TAGE = 4;

/** So viele Zeichen des Namens zählen; „Nicht mehr vorschlagen“ merkt ihn sich in einem Index, der lange Werte ablehnt */
const NAME_ZEICHEN = 200;

/** Gegenpartei eines Umsatzes: die IBAN, sonst der Name; null ohne beides */
export function gegenparteiSchluessel(tx: Pick<Abbuchung, "counterpartyName" | "counterpartyIban">): string | null {
  const iban = ibanKompakt(tx.counterpartyIban);
  if (iban) return `iban:${iban}`;
  const name = tx.counterpartyName.trim().replace(/\s+/g, " ").toLowerCase();
  return name ? `name:${name.slice(0, NAME_ZEICHEN)}` : null;
}

const ibanKompakt = (iban: string | null) => compactIban(iban ?? "") || null;

/** Reihen gleicher Abbuchungen, höchstens eine je Gegenpartei und Betrag, der nächste Termin zuerst */
export function erkenneAbbuchungen(umsaetze: readonly Abbuchung[]): Abbuchungsreihe[] {
  const gruppen = new Map<string, Abbuchung[]>();
  for (const t of umsaetze) {
    const schluessel = gegenparteiSchluessel(t);
    if (t.amount >= 0 || schluessel === null) continue;
    const name = `${schluessel}|${t.amount}`;
    const gruppe = gruppen.get(name);
    if (gruppe) gruppe.push(t);
    else gruppen.set(name, [t]);
  }
  return [...gruppen.values()]
    .flatMap((gruppe) => reiheAus(gruppe.toSorted((a, b) => b.bookingDate.localeCompare(a.bookingDate) || a.id.localeCompare(b.id))) ?? [])
    .toSorted((a, b) => a.nextDate.localeCompare(b.nextDate) || a.schluessel.localeCompare(b.schluessel) || a.amount - b.amount);
}

/** Die laufende Reihe am Ende gleicher Abbuchungen, die letzte zuerst; null, wenn keine Regel passt oder die nächste ausblieb */
function reiheAus(abbuchungen: readonly Abbuchung[]): Abbuchungsreihe | null {
  const letzte = abbuchungen[0]!;
  for (const { recurrence, mindestens } of ABSTAENDE) {
    const monate = recurrenceParts(recurrence).months!;
    const termin = besterTermin(abbuchungen.slice(0, mindestens), mindestens, monate);
    if (!termin) continue;
    const abweichend = abbuchungen.findIndex((t, i) => daysBetween(t.bookingDate, terminDavor(termin, i * monate)) > SPIELRAUM_TAGE);
    const reihe = abweichend === -1 ? abbuchungen : abbuchungen.slice(0, abweichend);
    if (recurrence === "P1M" && eherAlleVierWochen(reihe, termin)) continue;
    const nextDate = addMonthsAnchored(termin.tag, monate, termin.anchorDay);
    if (letzte.eingelesenBis > addDays(nextDate, SPIELRAUM_TAGE)) return null;
    return {
      schluessel: gegenparteiSchluessel(letzte)!,
      counterpartyName: letzte.counterpartyName.trim(),
      counterpartyIban: ibanKompakt(letzte.counterpartyIban),
      amount: -letzte.amount,
      recurrence,
      anchorDay: termin.anchorDay,
      nextDate,
      transactionIds: reihe.map((t) => t.id),
    };
  }
  return null;
}

/** Termin der letzten Abbuchung und der Tag im Monat, auf den die Reihe fällt (31 = Monatsende) */
interface Termin {
  tag: string;
  anchorDay: number;
}

/** Der Termin so viele Monate vor dem der letzten Abbuchung */
const terminDavor = (termin: Termin, monate: number) => addMonthsAnchored(termin.tag, -monate, termin.anchorDay);

/**
 * Wie schlecht ein Tag zu seinem Termin passt. Bis zum nächsten Werktag nach dem Termin ist die Abbuchung pünktlich; eine
 * davor wiegt dreifach: Fällt der Termin auf ein Wochenende, bucht die Bank danach, selten davor.
 */
function abweichung(tag: string, termin: string): number {
  if (tag < termin) return 3 * daysBetween(tag, termin);
  const werktag = naechsterWerktag(termin, null);
  return tag <= werktag ? 0 : daysBetween(werktag, tag);
}

const summe = (zahlen: readonly number[]) => zahlen.reduce((s, zahl) => s + zahl, 0);

/** Der Termin, neben dem alle genannten Abbuchungen im Spielraum liegen und zu dem sie am besten passen; null, wenn es keinen gibt */
function besterTermin(abbuchungen: readonly Abbuchung[], mindestens: number, monate: number): Termin | null {
  if (abbuchungen.length < mindestens) return null;
  const moeglich = termineUm(abbuchungen[0]!.bookingDate).flatMap((termin) => {
    const paare = abbuchungen.map((t, i) => [t.bookingDate, terminDavor(termin, i * monate)] as const);
    const tage = paare.map(([tag, soll]) => daysBetween(tag, soll));
    if (tage.some((t) => t > SPIELRAUM_TAGE)) return [];
    return [{ termin, abweichung: summe(paare.map(([tag, soll]) => abweichung(tag, soll))), tage: summe(tage) }];
  });
  const [bester] = moeglich.toSorted((a, b) => a.abweichung - b.abweichung || a.tage - b.tage || a.termin.anchorDay - b.termin.anchorDay);
  return bester?.termin ?? null;
}

const tageUm = (datum: string) => Array.from({ length: 2 * SPIELRAUM_TAGE + 1 }, (_, i) => addDays(datum, i - SPIELRAUM_TAGE));

/** Alle Termine im Spielraum um einen Tag; ein Monatsletzter kann auch für einen späteren Ankertag stehen (28.02. für den 31.) */
function termineUm(datum: string): Termin[] {
  return tageUm(datum).flatMap((tag) => {
    const tagImMonat = Number(tag.slice(8));
    const letzterTag = addDays(tag, 1).endsWith("-01") ? 31 : tagImMonat;
    return Array.from({ length: letzterTag - tagImMonat + 1 }, (_, i) => ({ tag, anchorDay: tagImMonat + i }));
  });
}

/**
 * Alle 28 Tage statt monatlich: Drei solche Abbuchungen liegen noch im Spielraum, der Abstand wäre aber falsch. Das gilt nur,
 * wenn die 28 Tage fast genau aufgehen: Eine Karte bucht die Bank ein bis drei Tage später, dann liegen auch monatliche zufällig
 * nah daran. Passt beides gleich gut, gilt monatlich: Vom 4. Januar bis zum 1. März 2027 vergehen bei einer Miete zum Ersten genau
 * acht Wochen.
 */
function eherAlleVierWochen(reihe: readonly Abbuchung[], termin: Termin): boolean {
  const monatlich = summe(reihe.map((t, i) => abweichung(t.bookingDate, terminDavor(termin, i))));
  const vierWochen = tageUm(reihe[0]!.bookingDate).map((tag) => summe(reihe.map((t, i) => abweichung(t.bookingDate, addDays(tag, -28 * i)))));
  return vierWochen.some((zahl) => zahl <= 1 && zahl < monatlich);
}

/** Ein bestehender Dauerbeleg, soweit er einen Vorschlag überflüssig macht */
export interface BestehenderDauerbeleg {
  /** Brutto je Termin */
  amount: Cents;
  /** Lieferant der Vorlage und Name seines Kontakts */
  namen: readonly string[];
  iban: string | null;
  recurrence: Recurrence;
  nextDate: string;
  anchorDay: number;
}

/**
 * Ob es zu der Reihe schon einen Dauerbeleg gibt: gleicher Betrag und dieselbe IBAN, ein gemeinsames Wort im Namen oder
 * derselbe Termin. Der Termin zählt, weil auf dem Kontoauszug oft der Zahlungsdienstleister steht und im Dauerbeleg der
 * Lieferant. Ein doppelter Dauerbeleg wäre schlimmer als ein fehlender Vorschlag.
 */
export function dauerbelegPasstZurReihe(
  reihe: Pick<Abbuchungsreihe, "amount" | "counterpartyName" | "counterpartyIban" | "recurrence" | "nextDate">,
  vorlage: BestehenderDauerbeleg,
): boolean {
  if (vorlage.amount !== reihe.amount) return false;
  if (reihe.counterpartyIban !== null && reihe.counterpartyIban === ibanKompakt(vorlage.iban)) return true;
  return gleicherName(reihe.counterpartyName, vorlage.namen) || gleicherTermin(reihe, vorlage);
}

function gleicherName(gegenpartei: string, namen: readonly string[]): boolean {
  const woerter = words(gegenpartei);
  // Kurze Namen wie „O2“ haben kein Wort ab drei Buchstaben, sie zählen nur ganz
  return namen.some((name) => [...words(name)].some((wort) => woerter.has(wort)) || (compact(name) !== "" && compact(name) === compact(gegenpartei)));
}

/** Gleicher Abstand, und ein Termin des Dauerbelegs liegt im Spielraum neben dem der Reihe, auch wenn er Monate weiter oder zurück steht */
function gleicherTermin(reihe: Pick<Abbuchungsreihe, "recurrence" | "nextDate">, vorlage: BestehenderDauerbeleg): boolean {
  if (vorlage.recurrence !== reihe.recurrence) return false;
  const schritt = recurrenceParts(reihe.recurrence).months!;
  const schritte = Math.round((monthIndex(monthOfDate(reihe.nextDate)) - monthIndex(monthOfDate(vorlage.nextDate))) / schritt);
  return [-1, 0, 1].some(
    (n) => daysBetween(addMonthsAnchored(vorlage.nextDate, (schritte + n) * schritt, vorlage.anchorDay), reihe.nextDate) <= SPIELRAUM_TAGE,
  );
}
