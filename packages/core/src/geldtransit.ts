import type { AccountPurpose, OwnAccount, ProviderMatcher } from "./matching-direkt.ts";
import { daysBetween } from "./matching.ts";
import type { Cents } from "./money.ts";

/*
 * Wann zwei Umsätze eigener Konten ein Geldtransit sind, auch ohne Gegen-IBAN: die freie Wahl der Gegenbuchung (#2094)
 * und der Ausgleich der Kreditkartenabrechnung (#521).
 */

/**
 * Text eines Eingangs auf der Karte, mit dem die Abrechnung bezahlt wird: „Ausgleich Kreditkarte gem…“ (DKB-VISA,
 * Beispiel im Issue #521) und „ZAHLUNG/ÜBERWEISUNG ERHALTEN“ (American Express, Beispiel in #554).
 */
const EINGANG_AUF_KARTE = /ausgleich kreditkarte|kreditkartenausgleich|zahlung\/überweisung erhalten/i;

/** Text der Abbuchung auf dem Bankkonto: Er nennt die Kreditkarte oder die Kartenabrechnung */
const ABBUCHUNG_VOM_BANKKONTO = /kreditkarte|kartenabrechnung/i;

/**
 * Oder er beginnt mit der Kartenmarke direkt vor „Abrechnung“ („MASTERCARD Abrechnung …“, Beispiel der Grenke Bank in
 * #521; Visa und American Express sind davon abgeleitet). Die Marke allein steht auch an Zahlungen im Laden,
 * „Abrechnung“ allein an Strom und Gehalt. Mitten im Text kann „Visa Abrechnung“ ein Visum meinen („E-Visa Abrechnung“).
 */
const MARKE_VOR_ABRECHNUNG = /^\s*(?:mastercard|visa|american\s+express|amex)[\s-]+abrechnung\b/i;

/** Gegenpartei und Verwendungszweck eines Umsatzes */
interface Umsatztext {
  counterpartyName?: string | null;
  purpose?: string | null;
}

const textVon = (umsatz: Umsatztext) => `${umsatz.counterpartyName ?? ""} ${umsatz.purpose ?? ""}`;

const istEingangAufKarte = (umsatz: Umsatztext) => EINGANG_AUF_KARTE.test(textVon(umsatz));

/** Die Kartenmarke zählt nur am Anfang eines Felds, deshalb jedes für sich */
const istAbbuchungVomBankkonto = (umsatz: Umsatztext) =>
  ABBUCHUNG_VOM_BANKKONTO.test(textVon(umsatz)) || [umsatz.counterpartyName, umsatz.purpose].some((text) => MARKE_VOR_ABRECHNUNG.test(text ?? ""));

const ohneLeerzeichen = (iban: string) => iban.replace(/\s/g, "").toUpperCase();

/** Bankkonto im engeren Sinn: weder Karte noch Privatkonto noch Zahlungsdienstleister */
export const istBankkonto = (zweck: AccountPurpose) => zweck !== "kreditkarte" && zweck !== "privat" && zweck !== "zahlungsdienstleister";

/** Sieht der Umsatz nach seiner Seite eines Kartenausgleichs aus? Auf der Karte ein Eingang, auf dem Bankkonto ein Ausgang. */
export function istKartenausgleichSeite(zweck: AccountPurpose, amount: Cents, umsatz: Umsatztext): boolean {
  if (zweck === "kreditkarte") return amount > 0 && istEingangAufKarte(umsatz);
  return istBankkonto(zweck) && amount < 0 && istAbbuchungVomBankkonto(umsatz);
}

/** Wo die Gegenbuchung zu einem Kartenausgleich auf `account` steht und woran Haben sie erkennt */
export function kartenausgleichGegenkonten(account: OwnAccount, ownAccounts: readonly OwnAccount[]): { konten: string[]; passt: ProviderMatcher } {
  const vonKarte = account.purpose === "kreditkarte";
  const konten = ownAccounts.filter((a) => (vonKarte ? istBankkonto(a.purpose) : a.purpose === "kreditkarte")).map((a) => a.id);
  const passtText = vonKarte ? istAbbuchungVomBankkonto : istEingangAufKarte;
  // Nennt die Abbuchung ein anderes eigenes Konto, ist sie der Übertrag dorthin, nicht der Kartenausgleich
  const andere = new Set(ownAccounts.filter((a) => a.id !== account.id && a.iban).map((a) => ohneLeerzeichen(a.iban!)));
  const uebertrag = (iban: string | null | undefined) => !!iban && andere.has(ohneLeerzeichen(iban));
  return { konten, passt: (umsatz) => !uebertrag(umsatz.counterpartyIban) && passtText(umsatz) };
}

/** Umsatz auf einem eigenen Konto als Seite eines Geldtransits ohne Gegen-IBAN */
export interface FreieSeite {
  bankAccountId: string;
  bookingDate: string;
  amount: Cents;
  /** Noch offener Teil, im Vorzeichen des Umsatzes */
  open: Cents;
  /** Das Konto ist ein Zahlungsdienstleister (auch „Anderer Zahlungsdienstleister“) */
  dienstleister: boolean;
  /** Zweck des Kontos; ohne ihn gilt die Seite als weder Karte noch Bankkonto */
  kontoZweck?: AccountPurpose;
}

/** Eingang auf der Karte und Ausgang von einem Bankkonto, in beliebiger Reihenfolge */
function karteUndBank<T extends FreieSeite>(a: T, b: T): [karte: T, bank: T] | null {
  const [karte, bank] = a.kontoZweck === "kreditkarte" ? [a, b] : [b, a];
  if (karte.kontoZweck !== "kreditkarte" || karte.amount <= 0) return null;
  return bank.kontoZweck && istBankkonto(bank.kontoZweck) && bank.amount < 0 ? [karte, bank] : null;
}

/** Ein Kartenausgleich, wie Haben ihn vorschlägt: beide Seiten passen nach Konto, Richtung, Abstand und Text */
export function istKartenausgleich<T extends FreieSeite & { counterpartyName: string; text: string }>(a: T, b: T): boolean {
  const paar = karteUndBank(a, b);
  return (
    daysBetween(a.bookingDate, b.bookingDate) <= 5 &&
    !!paar?.every((seite) => istKartenausgleichSeite(seite.kontoZweck!, seite.amount, { counterpartyName: seite.counterpartyName, purpose: seite.text }))
  );
}

/**
 * Warum zwei Umsätze kein frei gewählter Geldtransit sind, sonst `null`. Wählt die Person die Gegenbuchung selbst, entfällt
 * die Prüfung der Gegenpartei (`providerMatcher`), die ein Konto „sonstige“ nie erfüllt; Betrag mit umgekehrtem Vorzeichen,
 * höchstens fünf Tage und „ganz offen“ gelten weiter. Bleiben muss ein Zahlungsdienstleister oder der Ausgleich einer
 * Kreditkarte vom Bankkonto (#521): Zwischen zwei Bankkonten entscheidet weiter die Gegen-IBAN.
 */
export function freieGegenbuchungFehler(a: FreieSeite, b: FreieSeite): string | null {
  if (a.bankAccountId === b.bankAccountId) return "Ein Geldtransit verbindet zwei verschiedene Konten.";
  if (a.amount === 0 || a.amount !== -b.amount) return "Die beiden Umsätze haben nicht denselben Betrag mit umgekehrtem Vorzeichen.";
  if (a.open !== a.amount || b.open !== b.amount) return "Beide Umsätze müssen noch ganz offen sein.";
  if (daysBetween(a.bookingDate, b.bookingDate) > 5) return "Die beiden Umsätze liegen mehr als fünf Tage auseinander.";
  if (!a.dienstleister && !b.dienstleister && !karteUndBank(a, b)) {
    return "Die freie Wahl gilt nur mit einem Zahlungsdienstleister oder für den Ausgleich einer Kreditkarte vom Bankkonto; zwischen Bankkonten entscheidet das Gegenkonto.";
  }
  return null;
}
