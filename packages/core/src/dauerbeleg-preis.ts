import { daysBetween, type MatchTransaction, type OpenItem } from "./matching.ts";
import { compactIban } from "./sepa-text.ts";

/*
 * Dauerbeleg mit neuem Preis (#4053): Ein Abgang geht an die IBAN des Lieferanten und liegt nah am Termin, der Betrag ist
 * aber ein anderer als am ungebuchten Beleg. Haben weist nur darauf hin, geändert und gebucht wird nichts.
 */

/** Weiter vom Termin des Belegs entfernt gilt ein Umsatz nicht mehr als seine Abbuchung */
export const PREIS_MAX_TAGE = 10;

/** Um mehr als die Hälfte des bisherigen Betrags anders gilt ein Umsatz nicht mehr als dasselbe Abo; in ganzen Cent */
const hoechstensHalb = (abweichung: number, bisher: number) => Math.abs(abweichung) * 2 <= Math.abs(bisher);

/**
 * Ungebuchte Belege aus Dauerbelegen, zu denen der Umsatz bis auf den Betrag passt: je Dauerbeleg der Beleg, dessen Termin
 * am nächsten liegt, bei mehreren Dauerbelegen alle. Trifft der Betrag einen Beleg desselben Lieferanten genau, ist
 * nichts neu und die Liste leer: am Termin oder verspätet bezahlt. Ein späterer Beleg zählt dafür nicht, sonst verdeckte der
 * des nächsten Termins mit dem neuen Betrag den alten.
 */
export function belegeMitAnderemBetrag<Beleg extends { dauerbelegId: string; item: Pick<OpenItem, "date" | "open" | "partyIbans"> }>(
  tx: Pick<MatchTransaction, "amount" | "bookingDate" | "counterpartyIban">,
  belege: readonly Beleg[],
): Beleg[] {
  const iban = compactIban(tx.counterpartyIban ?? "");
  if (!iban || tx.amount >= 0) return [];
  const abstand = ({ item }: Beleg) => daysBetween(tx.bookingDate, item.date);
  const amTermin = (b: Beleg) => abstand(b) <= PREIS_MAX_TAGE;
  const vomLieferanten = belege.filter(({ item }) => item.open < 0 && item.partyIbans.some((i) => compactIban(i) === iban));
  if (vomLieferanten.some((b) => b.item.open === tx.amount && (amTermin(b) || b.item.date < tx.bookingDate))) return [];
  const passend = vomLieferanten
    .filter((b) => amTermin(b) && hoechstensHalb(tx.amount - b.item.open, b.item.open))
    .sort((a, b) => abstand(a) - abstand(b) || a.item.date.localeCompare(b.item.date));
  return passend.filter((b, i) => passend.findIndex((x) => x.dauerbelegId === b.dauerbelegId) === i);
}
