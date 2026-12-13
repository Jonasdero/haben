import { addDays, freieTageInFolge, naechsterWerktag, vorigerWerktag } from "./holidays.ts";
import type { LiquiditaetsPosten, Sicherheit } from "./liquiditaet.ts";
import { nachBankdatenBeginn } from "./liquiditaet-steuern.ts";
import { monatsname } from "./lohnabrechnung/index.ts";
import type { Cents } from "./money.ts";
import { MONTHS } from "./period.ts";
import { addMonthsAnchored } from "./recurring.ts";
import type { Bundesland } from "./steuernummer.ts";
import type { Einzugsstelle } from "./sv-meldeportal/typen.ts";

/*
 * Lohnauszahlung in der Liquiditätsvorschau (#1381): je Zahltag die Summe der Auszahlungen, ohne Namen. Die Daten liefert
 * das Modul `lohn` (Abrechnungen, Läufe, Saldo der Lohnverbindlichkeit, für Monate ohne Abrechnung die Rechnung aus den
 * Stammdaten); hier entstehen Zahltag, offener Betrag und Posten. Lohnsteuer und Beiträge zur Sozialversicherung sind
 * eigene Quellen mit eigenen Terminen (liquiditaet-lohnabgaben.ts); sie teilen die Sammelposten (`sammelPosten`).
 *
 * Was schon bezahlt ist, weiß Haben nur aus dem Saldo der Lohnverbindlichkeit (SKR03 1740, SKR04 3720): Eine Zahlung im
 * Bankabgleich zeigt auf keine Abrechnung. Der Saldo gehört deshalb den jüngsten gebuchten Abrechnungen; was danach übrig
 * bleibt (etwa aus der Eröffnungsbuchung), ist „aus früheren Zeiträumen“ offen.
 */

/** Lohnlauf eines Monats mit seinem Zahltag */
export interface LohnLauf {
  jahr: number;
  monat: number;
  zahltag: string;
}

/**
 * Woher der Betrag eines Mitarbeiters in einem Monat kommt: **gebucht** ist festgeschrieben und auf der Lohnverbindlichkeit
 * gebucht (offen ist nur, was der Saldo übrig lässt), **festgeschrieben** ohne Buchung (vor der Lohnbuchung), **entwurf**,
 * **gerechnet** aus den Stammdaten, **fortgeschrieben** aus der letzten regulären Abrechnung
 */
export type LohnHerkunft = "gebucht" | "festgeschrieben" | "entwurf" | "gerechnet" | "fortgeschrieben";

const SICHERHEIT: Record<LohnHerkunft, Sicherheit> = {
  gebucht: "fest",
  festgeschrieben: "fest",
  entwurf: "erwartet",
  gerechnet: "erwartet",
  fortgeschrieben: "geschaetzt",
};

/** Auszahlung an einen Mitarbeiter in einem Monat; ohne Namen, die Vorschau zeigt nur Summen */
export interface LohnAnteil {
  jahr: number;
  monat: number;
  /** Auszahlung, positiv */
  betrag: Cents;
  herkunft: LohnHerkunft;
  /** Zahltag der Abrechnung; ohne (gerechnet, fortgeschrieben) der des Laufs im Monat, sonst der künftige */
  zahltag?: string;
  /** Lohnsteuer, Solidaritätszuschlag und Kirchensteuer (SKR03 1741, SKR04 3730); die Pauschsteuer im Minijob nicht */
  lohnsteuer: Cents;
  /** Beiträge beider Seiten mit Umlagen, im Minijob mit der Pauschsteuer (SKR03 1742, SKR04 3740) */
  sozialversicherung: Cents;
  /** Wohin die Beiträge gehen; der Gesellschafter-Geschäftsführer ohne SV-Pflicht hat keine Einzugsstelle */
  einzugsstelle: Einzugsstelle | null;
}

/**
 * Was in einem Monat fehlt: der Lohn eines Eintritts oder Austritts im Monat, einer, der sich weder rechnen noch fortschreiben
 * lässt, oder eine Sonderzahlung wie im selben Monat des Vorjahres
 */
export interface LohnLuecke {
  jahr: number;
  monat: number;
  grund: "teilmonat" | "unbekannt" | "sonderzahlung";
  /**
   * Einzugsstelle der Person (`null`: ohne SV, keine Beiträge; Minijob-Zentrale: Pauschsteuer statt Lohnsteuer), damit nur
   * ihre Termine den Hinweis in den Horizont holen; ohne Angabe (Sonderzahlung) alle Termine
   */
  einzugsstelle?: Einzugsstelle | null;
}

const LUECKE: Record<LohnLuecke["grund"], (l: LohnLuecke) => string> = {
  teilmonat: (l) =>
    `Eintritt oder Austritt im ${monatsname(l.jahr, l.monat)}: Lohn, Lohnsteuer und Beiträge dieses Teilmonats kennt die Vorschau erst mit der Abrechnung.`,
  unbekannt: (l) =>
    `Für ${monatsname(l.jahr, l.monat)} lässt sich ein Lohn weder aus den Stammdaten rechnen noch aus einer früheren Abrechnung fortschreiben; er fehlt mit Lohnsteuer und Beiträgen.`,
  sonderzahlung: (l) => `Im ${MONTHS[l.monat - 1]} des Vorjahres gab es eine Sonderzahlung; sie ist mit Lohnsteuer und Beiträgen hier nicht eingerechnet.`,
};

export interface LohnVorschauEingabe {
  heute: string;
  bis: string;
  bundesland: Bundesland | null;
  /** Erster Bankumsatz der Konten im Bestand; vorher fehlt eine Zahlung womöglich nur, weil die Auszüge später beginnen */
  bankdatenAb: string | null;
  /** Saldo der Lohnverbindlichkeit (Haben − Soll); negativ = überzahlt */
  saldo: Cents;
  laeufe: readonly LohnLauf[];
  anteile: readonly LohnAnteil[];
  luecken: readonly LohnLuecke[];
}

const monatsnummer = (jahr: number, monat: number) => jahr * 12 + monat - 1;
const monatsende = (datum: string) => addDays(addMonthsAnchored(`${datum.slice(0, 7)}-01`, 1, 1), -1);

/** Nach dem Tag bis zum Monatsende nur Wochenende und Feiertage: Der Lohn geht am Monatsende */
function letzterWerktag(datum: string, bundesland: Bundesland | null): boolean {
  return naechsterWerktag(addDays(datum, 1), bundesland) > monatsende(datum);
}

/**
 * Tage im Monat, die ein Zahltag gemeint haben kann: er selbst und die arbeitsfreien Tage direkt danach (der Lohn geht am
 * Werktag davor), am letzten Werktag des Monats auch das Monatsende (31)
 */
function moeglicheTage(zahltag: string, bundesland: Bundesland | null): Set<number> {
  const ende = monatsende(zahltag);
  const tage = [zahltag, ...freieTageInFolge(zahltag, bundesland, 1).filter((d) => d <= ende)].map((d) => Number(d.slice(8, 10)));
  return new Set(letzterWerktag(zahltag, bundesland) ? [...tage, 31] : tage);
}

/** Termin eines Laufs: Abstand in Monaten zwischen dem Monat der Abrechnung und dem Zahltag, und der Tag */
interface Termin {
  versatz: number;
  tag: number;
}
const termin = (datum: string, lauf: LohnLauf): Termin => ({
  versatz: monatsnummer(Number(datum.slice(0, 4)), Number(datum.slice(5, 7))) - monatsnummer(lauf.jahr, lauf.monat),
  tag: Number(datum.slice(8, 10)),
});
const schluessel = (t: Termin) => `${t.versatz}|${t.tag}`;

/**
 * Termine, die ein Lauf gemeint haben kann: sein Zahltag und die arbeitsfreien Tage danach, auch die im nächsten Monat
 * (Lohn zum 1. am 30.10., weil der 01.11. ein Sonntag ist)
 */
function termineDanach(lauf: LohnLauf, bundesland: Bundesland | null): Termin[] {
  return [lauf.zahltag, ...freieTageInFolge(lauf.zahltag, bundesland, 1)].map((d) => termin(d, lauf));
}

/**
 * Termin aus den letzten drei Läufen (`letzte`, der jüngste zuerst): derselbe Abstand zum Monat wie im letzten Lauf und
 * der Tag, zu dem die meisten passen, auch über ein Wochenende oder einen Feiertag verschoben (ein Monatsende zählt als
 * 31.). Ein Lauf, der über das Monatsende vorgezogen war, kann auch einen Tag im Monat danach meinen, mit einem Monat
 * mehr Abstand: Er passt zu den Terminen mit demselben Abstand und Tag, beim letzten Lauf auch als eigener Termin. Bei
 * Gleichstand das Monatsende, sonst ein Tag des letzten Laufs.
 */
function festerTermin(letzte: readonly LohnLauf[], bundesland: Bundesland | null): Termin {
  const letzter = letzte[0]!;
  const versatz = termin(letzter.zahltag, letzter).versatz;
  const moeglich = letzte.map((l) => moeglicheTage(l.zahltag, bundesland));
  const danach = letzte.map((l) => new Set(termineDanach(l, bundesland).map(schluessel)));
  const kandidaten = [
    ...[...new Set(moeglich.flatMap((m) => [...m]))].map((tag) => ({ versatz, tag })),
    ...termineDanach(letzter, bundesland).filter((t) => t.versatz > versatz),
  ];
  const passend = (t: Termin) => letzte.filter((_, i) => danach[i]!.has(schluessel(t)) || (t.versatz === versatz && moeglich[i]!.has(t.tag))).length;
  // Ein Termin im Folgemonat setzt einen Lauf am letzten Werktag voraus; bei Gleichstand gewinnt dann schon das Monatsende
  const imLetzten = (t: Termin) => Number(moeglich[0]!.has(t.tag));
  kandidaten.sort(
    (a, b) => passend(b) - passend(a) || Number(b.tag === 31) - Number(a.tag === 31) || imLetzten(b) - imLetzten(a) || a.versatz - b.versatz || a.tag - b.tag,
  );
  return kandidaten[0]!;
}

/**
 * Zahltag eines Monats nach dem Muster der Läufe (`laeufe`, der jüngste zuerst): der Termin aus den letzten drei Läufen
 * (`festerTermin`), also derselbe Abstand zwischen Monat und Zahltag wie im letzten Lauf (der Lohn für November am 28.
 * November oder am 10. Dezember) und der Tag, zu dem die meisten passen. Fällt er auf ein Wochenende oder einen Feiertag,
 * gilt der Werktag davor, damit der Lohn rechtzeitig da ist.
 */
export function kuenftigerZahltag(laeufe: readonly LohnLauf[], jahr: number, monat: number, bundesland: Bundesland | null): string {
  const { versatz, tag } = festerTermin(laeufe.slice(0, 3), bundesland);
  return vorigerWerktag(addMonthsAnchored(`${jahr}-${String(monat).padStart(2, "0")}-01`, versatz, tag), bundesland);
}

/**
 * Offener Teil je Abrechnung, die jüngste zuerst: Der Saldo deckt sie der Reihe nach, bis er aufgebraucht ist. `rest` ist,
 * was nach allen übrig bleibt. Ein überzahlter Saldo (negativ) lässt nichts offen.
 */
export function offenVonNeu(saldo: Cents, betraege: readonly Cents[]): { offen: Cents[]; rest: Cents } {
  let rest = Math.max(0, saldo);
  const offen = betraege.map((betrag) => {
    const teil = Math.min(rest, betrag);
    rest -= teil;
    return teil;
  });
  return { offen, rest };
}

const STAERKE: Record<Sicherheit, number> = { fest: 2, erwartet: 1, geschaetzt: 0 };
/** Ein Sammelposten ist so sicher wie sein unsicherster Teil */
const schwaechste = (a: Sicherheit, b: Sicherheit): Sicherheit => (STAERKE[a] <= STAERKE[b] ? a : b);

const quelleId = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}`;

/** Zahltag eines Monats: der des Laufs im Monat, sonst nach dem Muster der Läufe (`kuenftigerZahltag`); ohne Lauf keiner */
export function zahltagRechner(e: Pick<LohnVorschauEingabe, "laeufe" | "bundesland">): (jahr: number, monat: number) => string | null {
  const laeufe = [...e.laeufe].sort((a, b) => monatsnummer(b.jahr, b.monat) - monatsnummer(a.jahr, a.monat));
  const laufZahltag = new Map(e.laeufe.map((l) => [quelleId(l.jahr, l.monat), l.zahltag]));
  return (jahr, monat) => laufZahltag.get(quelleId(jahr, monat)) ?? (laeufe.length > 0 ? kuenftigerZahltag(laeufe, jahr, monat, e.bundesland) : null);
}

/** Ein Betrag eines Mitarbeiters mit seinem Termin; Teile mit gleicher Gruppe und gleichem Termin werden ein Posten */
export interface LohnTeil {
  anteil: LohnAnteil;
  betrag: Cents;
  termin: string;
  gruppe: string;
  text: string;
  quelle: LiquiditaetsPosten["quelle"];
}

/**
 * Sammelposten aus den Teilen eines Verbindlichkeitskontos (Lohn, Lohnsteuer oder Sozialversicherung), je Gruppe und
 * Termin. Gebuchte Teile zählen mit dem, was der Saldo des Kontos auf sie wirft (`offenVonNeu`, der späteste Termin
 * zuerst); liegt ihr Termin vor heute, sind sie überfällig, wie die Steuertermine nur nach dem ersten Bankumsatz.
 * Ungebuchte Teile mit Termin vor heute fallen weg, Termine nach dem Horizont auch. Was der Saldo über alle gebuchten
 * Teile hinaus offen hat, steht mit `rest` heute, ebenfalls nur mit Bankumsätzen.
 */
export function sammelPosten(
  e: Pick<LohnVorschauEingabe, "heute" | "bis" | "bankdatenAb">,
  saldo: Cents,
  teile: readonly LohnTeil[],
  rest: Pick<LiquiditaetsPosten, "text" | "quelle">,
): LiquiditaetsPosten[] {
  const gebucht = teile
    .filter((t) => t.anteil.herkunft === "gebucht")
    .sort(
      (a, b) =>
        b.termin.localeCompare(a.termin) ||
        (b.anteil.zahltag ?? "").localeCompare(a.anteil.zahltag ?? "") ||
        monatsnummer(b.anteil.jahr, b.anteil.monat) - monatsnummer(a.anteil.jahr, a.anteil.monat),
    );
  const verteilt = offenVonNeu(
    saldo,
    gebucht.map((t) => t.betrag),
  );
  const offenJe = new Map(gebucht.map((t, i) => [t, verteilt.offen[i]!]));

  const gruppen = new Map<string, LiquiditaetsPosten>();
  for (const t of teile) {
    const betrag = offenJe.get(t) ?? t.betrag;
    if (betrag <= 0 || t.termin > e.bis) continue;
    if (t.termin < e.heute && !(t.anteil.herkunft === "gebucht" && nachBankdatenBeginn(t.termin, e.bankdatenAb))) continue;
    const schluessel = `${t.gruppe}|${t.termin}`;
    const sicherheit = SICHERHEIT[t.anteil.herkunft];
    const bisher = gruppen.get(schluessel);
    gruppen.set(
      schluessel,
      bisher
        ? { ...bisher, betrag: bisher.betrag + betrag, sicherheit: schwaechste(bisher.sicherheit, sicherheit) }
        : { datum: t.termin, betrag, richtung: "aus", text: t.text, quelle: t.quelle, sicherheit },
    );
  }
  const posten = [...gruppen.values()].sort((a, b) => a.datum.localeCompare(b.datum) || a.quelle.id.localeCompare(b.quelle.id) || a.text.localeCompare(b.text));
  if (verteilt.rest > 0 && e.bankdatenAb !== null) {
    posten.push({ ...rest, datum: e.heute, betrag: verteilt.rest, richtung: "aus", sicherheit: "fest", ueberfaellig: true });
  }
  return posten;
}

/** Hinweis zu einer Lücke, wenn `termin` (der Zahltag oder ein Termin der Abgaben des Monats) im Horizont liegt */
export function lueckenHinweise(e: Pick<LohnVorschauEingabe, "heute" | "bis" | "luecken">, termin: (l: LohnLuecke) => (string | null)[]): string[] {
  const hinweise = e.luecken.flatMap((l) => (termin(l).some((t) => t !== null && t >= e.heute && t <= e.bis) ? [LUECKE[l.grund](l)] : []));
  return [...new Set(hinweise)];
}

/**
 * Auszahlungen bis zum Ende des Horizonts, je Monat und Zahltag ein Posten (`sammelPosten` mit dem Saldo der
 * Lohnverbindlichkeit). Für die Lücken im Horizont nennt `hinweise` den Monat.
 */
export function lohnPosten(e: LohnVorschauEingabe): { posten: LiquiditaetsPosten[]; hinweise: string[] } {
  const zahltagIm = zahltagRechner(e);
  const teile = e.anteile.flatMap((a): LohnTeil[] => {
    const termin = a.zahltag ?? zahltagIm(a.jahr, a.monat);
    if (termin === null) return [];
    const id = quelleId(a.jahr, a.monat);
    return [{ anteil: a, betrag: a.betrag, termin, gruppe: id, text: `Löhne ${monatsname(a.jahr, a.monat)}`, quelle: { art: "lohn", id } }];
  });
  return {
    posten: sammelPosten(e, e.saldo, teile, { text: "Löhne aus früheren Zeiträumen", quelle: { art: "lohn", id: "" } }),
    hinweise: lueckenHinweise(e, (l) => [zahltagIm(l.jahr, l.monat)]),
  };
}
