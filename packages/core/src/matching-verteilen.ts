import { GRUND_BETRAG_EXAKT, GRUND_DATUM, nenntPosten, PUNKTE_DATUM } from "./matching-gruende.ts";
import type { MatchTransaction, OpenItem, Suggestion } from "./matching.ts";
import { tageZumPosten } from "./matching-aufbereitet.ts";

/** Rang eines Treffers, Stelle für Stelle verglichen (`vergleicheRang`); der kleinere steht vorn */
type Rang = readonly (number | string)[];

export function vergleicheRang(a: Rang, b: Rang): number {
  const stelle = a.findIndex((wert, i) => wert !== b[i]);
  return stelle < 0 ? 0 : a[stelle]! < b[stelle]! ? -1 : 1;
}

/** Tage zwischen Buchungstag und Beleg (`tageZumPosten`); nach der Zahlung ein halber mehr */
function abstandZumBeleg(tx: MatchTransaction, item: OpenItem): number {
  const tage = tageZumPosten(tx, item);
  return item.date > tx.bookingDate ? tage + 0.5 : tage;
}

/**
 * Mehr Punkte zuerst. Bei Gleichstand stehen Belege vor Rechnungen und Voranmeldungen, unter ihnen der mit dem näheren
 * Datum (#3739): Kleine Beträge zahlt man mit der Karte am selben Tag oder kurz danach. Sonst zuerst der ältere Posten;
 * eine Zahlung vor der Rechnung steht hinter jeder späteren, bleibt als Vorkasse aber möglich. Zuletzt entscheidet die
 * Nummer, damit die Reihenfolge nicht vom Laden abhängt.
 */
export const trefferRang = (tx: MatchTransaction, { score, item }: Suggestion): Rang => [
  -score,
  ...(item.type === "document" ? [0, abstandZumBeleg(tx, item)] : [1, tx.bookingDate < item.date ? 1 : 0]),
  item.date,
  item.number,
  item.id,
];

/** Fügt weitere Vorschläge nach ihrem Rang ein; die Reihenfolge der vorhandenen bleibt */
export function fuegeNachRangEin(tx: MatchTransaction, vorhandene: readonly Suggestion[], weitere: readonly Suggestion[]): Suggestion[] {
  const platz = (neuer: Suggestion) => {
    const stelle = vorhandene.findIndex((vorschlag) => vergleicheRang(trefferRang(tx, neuer), trefferRang(tx, vorschlag)) < 0);
    return stelle < 0 ? vorhandene.length : stelle;
  };
  const an = (stelle: number) => weitere.filter((neuer) => platz(neuer) === stelle);
  return [...vorhandene.flatMap((vorschlag, i) => [...an(i), vorschlag]), ...an(vorhandene.length)];
}

const schluessel = ({ type, id }: OpenItem) => `${type}:${id}`;
const istExakt = ({ reasons }: Suggestion) => reasons.includes(GRUND_BETRAG_EXAKT);

type Umsatz = MatchTransaction & { id: string };
type MitVorschlaegen<T> = { tx: T; vorschlaege: Suggestion[] };
/** Welcher Umsatz welchen Posten bekommt; `genannt`, wenn er ihn selbst nennt */
type Vergabe<T> = { tx: T; vorschlag: Suggestion; vorschlaege: Suggestion[]; genannt: boolean };

/**
 * Die Posten, die ein Umsatz belegen darf: seine Treffer mit genauem Betrag, aber nur vor dem ersten ohne. Sonst zeigte er,
 * wenn der beste vergeben ist, einen schwächeren genauen vor einem besseren mit Skonto oder Kursdifferenz und nähme ihn
 * einem anderen Umsatz.
 */
function belegbare(vorschlaege: readonly Suggestion[]): readonly Suggestion[] {
  const ersterOhne = vorschlaege.findIndex((vorschlag) => !istExakt(vorschlag));
  return ersterOhne < 0 ? vorschlaege : vorschlaege.slice(0, ersterOhne);
}

/** Jeder Posten und jeder Umsatz einmal: zuerst wer seinen Posten nennt, dann nach `trefferRang`, dann der ältere Umsatz */
function vergib<T extends Umsatz>(alle: readonly MitVorschlaegen<T>[]): Vergabe<T>[] {
  const treffer = alle
    .flatMap(({ tx, vorschlaege }) => {
      const genannt = Boolean(vorschlaege[0]?.reasons.some(nenntPosten));
      const eigene = belegbare(vorschlaege);
      return (genannt ? eigene.slice(0, 1) : eigene).map((vorschlag) => ({
        tx,
        vorschlag,
        vorschlaege,
        genannt,
        rang: [genannt ? 0 : 1, ...trefferRang(tx, vorschlag), tx.bookingDate, tx.id],
      }));
    })
    .sort((a, b) => vergleicheRang(a.rang, b.rang));
  const vergeben = new Set<string>();
  return treffer.filter(({ tx, vorschlag }) => {
    const beide = [`tx:${tx.id}`, schluessel(vorschlag.item)];
    if (beide.some((wert) => vergeben.has(wert))) return false;
    for (const wert of beide) vergeben.add(wert);
    return true;
  });
}

const ohneDatum = ({ score, reasons }: Suggestion) => (reasons.includes(GRUND_DATUM) ? score - PUNKTE_DATUM : score);

/**
 * Die Vorschläge nach dem Tausch zweier Belege, oder keiner. Keiner der beiden Umsätze verliert Punkte, und zusammen liegen
 * sie nicht weiter von ihren Belegen. Jeder passt zum neuen Beleg so gut wie der bisherige, sonst verschöbe eine Zahlung ohne
 * eigenen Beleg die der anderen; beim späteren zählt das Datum dabei nicht, denn bei täglichen Zahlungen mit Verzug liegt
 * der letzte Umsatz mehr als fünf Tage nach dem ersten Beleg.
 */
function tausch<T extends Umsatz>(frueh: Vergabe<T>, spaet: Vergabe<T>): [Suggestion, Suggestion] | null {
  const [vonFrueh, vonSpaet] = [frueh.vorschlag, spaet.vorschlag];
  if (vonFrueh.item.date <= vonSpaet.item.date) return null;
  const fuerFrueh = frueh.vorschlaege.find(({ item }) => item === vonSpaet.item);
  const fuerSpaet = spaet.vorschlaege.find(({ item }) => item === vonFrueh.item);
  if (!fuerFrueh || !fuerSpaet) return null;
  if (fuerFrueh.score < Math.max(vonFrueh.score, vonSpaet.score)) return null;
  if (fuerSpaet.score < vonSpaet.score || ohneDatum(fuerSpaet) < ohneDatum(vonFrueh)) return null;
  const abstand = (a: Suggestion, b: Suggestion) => abstandZumBeleg(frueh.tx, a.item) + abstandZumBeleg(spaet.tx, b.item);
  return abstand(fuerFrueh, fuerSpaet) <= abstand(vonFrueh, vonSpaet) ? [fuerFrueh, fuerSpaet] : null;
}

/** Tauscht in der nach Buchungstag sortierten Gruppe, bis kein Paar mehr überkreuzt; ein Tausch kann den eines früheren Paars erst möglich machen */
function entkreuzeGruppe<T extends Umsatz>(gruppe: readonly Vergabe<T>[]): void {
  // let: Durchlauf bis zum Fixpunkt; jeder Tausch stellt ein Paar in die Reihenfolge der Belege, die Zahl der verkehrten sinkt also
  let offen = true;
  while (offen) {
    offen = false;
    for (const [i, frueh] of gruppe.entries()) {
      for (const spaet of gruppe.slice(i + 1)) {
        const getauscht = tausch(frueh, spaet);
        if (!getauscht) continue;
        [frueh.vorschlag, spaet.vorschlag] = getauscht;
        offen = true;
      }
    }
  }
}

/**
 * Gleich hohe Belege in der Reihenfolge der Umsätze: Bucht die Bank immer einen Tag später, nähme sonst jeder Umsatz den
 * Beleg vom selben Tag, und der älteste Beleg bliebe für den letzten Umsatz übrig (`tausch`).
 */
function entkreuze<T extends Umsatz>(vergaben: Vergabe<T>[]): void {
  const belege = vergaben.filter(({ vorschlag, genannt }) => !genannt && vorschlag.item.type === "document");
  for (const betrag of new Set(belege.map(({ vorschlag }) => vorschlag.item.open))) {
    entkreuzeGruppe(
      belege.filter(({ vorschlag }) => vorschlag.item.open === betrag).sort((a, b) => vergleicheRang([a.tx.bookingDate, a.tx.id], [b.tx.bookingDate, b.tx.id])),
    );
  }
}

/**
 * Vergibt jeden Posten nur einmal (#3739), aus allen Vorschlägen je Umsatz (`suggestMatches` ohne Grenze): Trifft der
 * beste Vorschlag eines Umsatzes den offenen Betrag genau, fehlt der Posten bei den übrigen (`vergib`, `entkreuze`).
 *
 * Ein Umsatz, der seinen Posten nennt (Nummer, Referenz, Zeitraum), behält alle seine Vorschläge und geht vor, auch wenn
 * ein zweiter denselben nennt: Das kann eine doppelte Zahlung sein, und die soll man sehen. Teilbeträge und Zahlungen mit
 * Skonto oder Kursdifferenz belegen nichts, behalten den Posten aber, wenn sie besser passen als der genaue Betrag.
 */
export function verteileVorschlaege<T extends Umsatz>(alle: readonly MitVorschlaegen<T>[]): Map<string, Suggestion[]> {
  const vergaben = vergib(alle);
  entkreuze(vergaben);
  const jeUmsatz = new Map(vergaben.map((vergabe) => [vergabe.tx.id, vergabe]));
  const jePosten = new Map(vergaben.map((vergabe) => [schluessel(vergabe.vorschlag.item), vergabe]));
  const bleibt = (vorschlag: Suggestion) => {
    const andere = jePosten.get(schluessel(vorschlag.item));
    return !andere || (!andere.genannt && !istExakt(vorschlag) && vorschlag.score > andere.vorschlag.score);
  };
  return new Map(
    alle.map(({ tx, vorschlaege }) => {
      if (vorschlaege[0]?.reasons.some(nenntPosten)) return [tx.id, vorschlaege];
      const eigener = jeUmsatz.get(tx.id)?.vorschlag;
      return [tx.id, [...(eigener ? [eigener] : []), ...vorschlaege.filter(bleibt)]];
    }),
  );
}
