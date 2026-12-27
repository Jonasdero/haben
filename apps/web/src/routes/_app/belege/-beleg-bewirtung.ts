import {
  type BasisPoints,
  bewirtungHinweis,
  type Bewirtungsangaben,
  type Bewirtungsbetraege,
  type Cents,
  formatDecimal,
  gleicheBewirtungsangaben,
  hatBewirtung,
  istTrinkgeld,
  TRINKGELD,
} from "@haben/core";
import type { HospitalityVersion } from "../../../server/modules/belege/index.ts";
import { aenderePosition, aenderePositionen, type Basis, gefuellt, neuePosition, type PositionState, type SteuerLautBeleg } from "./-beleg-positionen.ts";

/*
 * Angaben zur Bewirtung im Belegformular (#4055), ohne React: das Trinkgeld als Position zu 0 % und die Felder Anlass,
 * Teilnehmer, Ort und Tag. Der Abschnitt steht in -beleg-bewirtung-abschnitt.tsx.
 */

const alsKategorie = (p: PositionState) => ({ category: p.category || null });

/** Bewirtung, die Haben speichert und bucht; eine leere Zeile zählt noch nicht (gefuellt) */
const traegtBewirtung = (positionen: readonly PositionState[]): boolean => hatBewirtung(gefuellt(positionen).map(alsKategorie));

const nettosumme = (positionen: readonly PositionState[]): Cents => positionen.reduce((summe, p) => summe + (p.net ?? 0), 0);

/** Trinkgeld aus den Positionen und die Bewirtung daneben (netto), in der Währung des Belegs */
export function trinkgeldDerPositionen(positionen: readonly PositionState[]): { trinkgeld: Cents; uebrige: Cents } {
  const bewirtung = gefuellt(positionen).filter((p) => p.category === "bewirtung");
  return { trinkgeld: nettosumme(bewirtung.filter(istTrinkgeld)), uebrige: nettosumme(bewirtung.filter((p) => !istTrinkgeld(p))) };
}

/** Was im Feld „Trinkgeld“ steht: die Eingabe an der Position, bei mehreren ihre Summe */
export function trinkgeldText(positionen: readonly PositionState[]): string {
  const trinkgelder = positionen.filter(istTrinkgeld);
  return trinkgelder.length > 1 ? formatDecimal(trinkgeldDerPositionen(positionen).trinkgeld) : (trinkgelder[0]?.betrag ?? "");
}

/** Die Position, an der das Feld „Trinkgeld“ schreibt; ihr Fehler steht auch am Feld */
export const trinkgeldPosition = (positionen: readonly PositionState[]): PositionState | undefined => positionen.find(istTrinkgeld);

/**
 * Trägt das Trinkgeld als eine Position der Bewirtung zu 0 % ein (#1975), mit den Kostenstellen der Bewirtung; weitere
 * Positionen „Trinkgeld“ gehen in ihr auf. Ein leeres Feld entfernt sie
 */
export function trinkgeldSetzen(positionen: readonly PositionState[], text: string, basis: Basis, steuerLautBeleg: SteuerLautBeleg): PositionState[] {
  const [erste, ...weitere] = positionen.filter(istTrinkgeld).map((p) => p.key);
  const ohne = (keys: readonly number[]) => positionen.filter((p) => !keys.includes(p.key) && !keys.includes(p.parentKey ?? -1));
  if (text.trim() === "") return erste === undefined ? [...positionen] : ohne([erste, ...weitere]);
  if (erste !== undefined) return aenderePositionen(ohne(weitere), erste, { betrag: text }, basis, steuerLautBeleg);
  const satz: BasisPoints = 0;
  const neu = neuePosition(
    positionen.filter((p) => p.category === "bewirtung"),
    satz,
  );
  return [...positionen, aenderePosition({ ...neu, description: TRINKGELD, taxRate: satz }, { betrag: text }, basis)];
}

/** Was der Server zur Bewirtung mitgibt: alle Fassungen, die jüngste zuerst, und den Namen des eigenen Zugangs */
export interface Bewirtungsdaten {
  fassungen: readonly HospitalityVersion[];
  ich: string;
}

/** Eingaben im Abschnitt; `null` bei Ort und Tag heißt: wie am Beleg */
export interface BewirtungFelder {
  occasion: string;
  /** Je Zeile eine Person */
  participants: string;
  place: string | null;
  day: string | null;
}

/** Die Angaben am Beleg, aus denen Ort und Tag folgen */
export interface BelegZurBewirtung {
  supplierName: string;
  documentDate: string | null;
  serviceFrom: string | null;
}

const ortVomBeleg = (beleg: BelegZurBewirtung) => beleg.supplierName.trim();
const tagVomBeleg = (beleg: BelegZurBewirtung) => beleg.serviceFrom || beleg.documentDate || "";

/** Felder beim Öffnen: die jüngste Fassung oder die Vorbelegung mit dem eigenen Namen, die Schreibmarke gleich in der Zeile für den Gast */
export function bewirtungFelder(beleg: BelegZurBewirtung, { fassungen: [fassung], ich }: Bewirtungsdaten): BewirtungFelder {
  if (!fassung) return { occasion: "", participants: `${ich}\n`, place: null, day: null };
  return {
    occasion: fassung.occasion,
    participants: fassung.participants.join("\n"),
    place: fassung.place === ortVomBeleg(beleg) ? null : fassung.place,
    day: (fassung.day ?? "") === tagVomBeleg(beleg) ? null : (fassung.day ?? ""),
  };
}

/** Die Felder als Angaben, in der Schreibweise des Servers (hospitalitySchema), damit sich beide vergleichen lassen */
export function bewirtungsangaben(felder: BewirtungFelder, beleg: BelegZurBewirtung): Bewirtungsangaben {
  return {
    occasion: felder.occasion.trim(),
    participants: felder.participants
      .split("\n")
      .map((name) => name.replace(/\s+/g, " ").trim())
      .filter((name) => name !== ""),
    place: (felder.place ?? ortVomBeleg(beleg)).trim(),
    day: (felder.day ?? tagVomBeleg(beleg)) || null,
  };
}

/** Weichen die Felder von der jüngsten Fassung ab, oder ohne Fassung von der Vorbelegung? */
function eingetragen(felder: BewirtungFelder, beleg: BelegZurBewirtung, daten: Bewirtungsdaten): boolean {
  const verglichenMit = daten.fassungen[0] ?? bewirtungsangaben(bewirtungFelder(beleg, daten), beleg);
  return !gleicheBewirtungsangaben(bewirtungsangaben(felder, beleg), verglichenMit);
}

/** Angaben für saveDocument; ohne Bewirtung oder eigene Eingabe keine, die Vorbelegung allein ist keine Angabe */
export function bewirtungFuerSpeichern(
  felder: BewirtungFelder,
  beleg: BelegZurBewirtung,
  daten: Bewirtungsdaten,
  positionen: readonly PositionState[],
): Bewirtungsangaben | undefined {
  return traegtBewirtung(positionen) && eingetragen(felder, beleg, daten) ? bewirtungsangaben(felder, beleg) : undefined;
}

/**
 * Angaben an einer Position ohne Betrag gingen beim Speichern still verloren, denn die Position zählt noch nicht (gefuellt):
 * der Fehler am Feld „Betrag“, nur wenn jemand etwas eingetragen hat
 */
export function bewirtungOhneBetrag(
  felder: BewirtungFelder,
  beleg: BelegZurBewirtung,
  daten: Bewirtungsdaten,
  positionen: readonly PositionState[],
): Record<string, string> {
  const leer = positionen.find((p) => p.category === "bewirtung");
  if (!leer || traegtBewirtung(positionen) || !eingetragen(felder, beleg, daten)) return {};
  return { [`position-betrag-${leer.key}`]: "Trag zuerst den Betrag ein. Ohne ihn speichert Haben die Angaben zur Bewirtung nicht." };
}

/** Alles im Formular, was die Höhe der Bewirtung bestimmt, als Text zum Vergleichen; die Cents rechnet der Server */
export function hoehenstand(f: { positionen: readonly PositionState[]; steuerLautBeleg: SteuerLautBeleg; currency: string; reverseCharge: string | null }) {
  const privat = ({ key }: PositionState) => f.positionen.filter((p) => p.parentKey === key).map((p) => [p.prozent, p.privatBetrag, p.flaeche]);
  const bewirtung = gefuellt(f.positionen).filter((p) => p.category === "bewirtung");
  const zeilen = bewirtung.map((p) => [p.taxRate, p.net, istTrinkgeld(p), f.steuerLautBeleg[p.taxRate] ?? "", privat(p)]);
  return JSON.stringify([f.currency, f.reverseCharge, zeilen]);
}

/**
 * Hinweis vor dem Buchen zum Stand des Formulars; null, wenn alles bestätigt ist oder der Beleg keine Bewirtung hat. Eine
 * Bestätigung gilt nur, solange Angaben und Höhe gleich bleiben, ob seitdem gespeichert wurde oder nicht
 */
export function hinweisImFormular(
  felder: BewirtungFelder,
  beleg: BelegZurBewirtung,
  daten: Bewirtungsdaten,
  /** `betraege`: die Höhe, die der Server beim Öffnen gespeichert hatte; `hoeheGleich`: Das Formular trägt sie noch (hoehenstand) */
  { positionen, hoeheGleich, betraege }: { positionen: readonly PositionState[]; hoeheGleich: boolean; betraege: Bewirtungsbetraege },
): string | null {
  if (!hatBewirtung(positionen.map(alsKategorie))) return null;
  const gleich = !eingetragen(felder, beleg, daten) && daten.fassungen.length > 0 && hoeheGleich;
  return bewirtungHinweis(gleich ? daten.fassungen : [{ ...bewirtungsangaben(felder, beleg), ...betraege, confirmed: false }, ...daten.fassungen], betraege);
}

/** Der Hinweis im Dialog „Beleg buchen?“; eine leere Zeile der Bewirtung bucht Haben nicht, dazu fehlt dort nichts */
export const hinweisVorBuchen = (hinweis: string | null, positionen: readonly PositionState[]): string | null => (traegtBewirtung(positionen) ? hinweis : null);
