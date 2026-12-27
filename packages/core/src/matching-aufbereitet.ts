import type { MatchTransaction, OpenItem } from "./matching.ts";
import { compact, words } from "./matching-text.ts";

/*
 * Angaben eines Umsatzes und eines offenen Postens, fertig zum Vergleichen (#4129): Der Abgleich hält jeden Umsatz gegen jeden
 * Posten, bei 500 Umsätzen und 750 Posten also 375.000-mal. Je Objekt rechnet dies einmal und merkt sich das Ergebnis, solange
 * es das Objekt gibt; Umsätze und Posten ändern sich nach dem Laden nicht.
 */
function jeObjekt<K extends object, V extends object | string | number>(rechne: (objekt: K) => V): (objekt: K) => V {
  const werte = new WeakMap<K, V>();
  return (objekt) => {
    const wert = werte.get(objekt) ?? rechne(objekt);
    werte.set(objekt, wert);
    return wert;
  };
}

/** Wörter im Namen des Kunden oder Lieferanten */
export const woerterDesPostens = jeObjekt((item: OpenItem) => [...words(item.partyName)]);
export const kompakterZweck = jeObjekt((tx: MatchTransaction) => compact(tx.purpose));
export const kompakteNummer = jeObjekt((item: OpenItem) => compact(item.number));

/** Tage seit dem 1.1.1970 */
export const tageszahl = (datum: string): number => Date.parse(`${datum}T00:00:00Z`) / 86_400_000;
const buchungstag = jeObjekt((tx: MatchTransaction) => tageszahl(tx.bookingDate));
const tageDesPostens = jeObjekt(({ date, dueDate }: OpenItem) => [date, dueDate].flatMap((datum) => (datum ? [tageszahl(datum)] : [])));

/** Tage zwischen dem Buchungstag und dem Datum oder der Fälligkeit des Postens, was näher liegt */
export const tageZumPosten = (tx: MatchTransaction, item: OpenItem): number => Math.min(...tageDesPostens(item).map((tag) => Math.abs(tag - buchungstag(tx))));
