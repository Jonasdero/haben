import { toCsv, type Cents } from "./money.ts";

/*
 * Export der Kostenstellenauswertung (#3669) als CSV und PDF (packages/dokumente, kostenstellen.ts): Kopf mit Zeitraum,
 * Datumsbezug und Filtern, darunter die Summen je Kombination aus KOST1 und KOST2 und die einzelnen Buchungen. In der CSV
 * stehen Kennung und Bezeichnung in eigenen Spalten, damit eine Tabellenkalkulation nach der Kennung filtern kann.
 */

/** „Auswertung nach“: welches Datum einer Buchung über den Zeitraum entscheidet */
export const KOSTENSTELLEN_DATUM = {
  buchung: "Buchungsdatum",
  euer: "EÜR-Datum",
  beleg: "Belegdatum",
  leistung: "Leistungsdatum",
} as const;

export type KostenstellenDatum = keyof typeof KOSTENSTELLEN_DATUM;

/** Der Satz dazu auf der Seite und im PDF */
export const KOSTENSTELLEN_DATUM_ERKLAERUNG: Record<KostenstellenDatum, string> = {
  buchung: "Nach Buchungsdatum, einschließlich Abschreibungen und Gegenbuchungen.",
  euer: "Nach dem in der EÜR wirksamen Datum. Jahreswerte ohne Zahlungsdatum erscheinen nur bei ganzen Jahren.",
  beleg: "Nach dem Datum der Rechnung oder des Belegs. Buchungen ohne beides zählen nach Buchungsdatum.",
  leistung: "Nach dem letzten Tag der Leistung, ohne Angabe nach Belegdatum. Buchungen ohne Rechnung oder Beleg zählen nach Buchungsdatum.",
};

export interface Kostenstelle {
  code: string;
  name: string;
}

/** `betrag` ist der Aufwand bzw. die Ausgabe */
export interface KostenstellenBetraege {
  kost1: string | null;
  kost2: string | null;
  betrag: Cents;
  ertrag: Cents;
}

export interface KostenstellenExport {
  firma: string;
  zeitraum: string;
  modus: KostenstellenDatum;
  /** Filter: undefined heißt alle, "" ohne Kostenstelle */
  kost1: string | undefined;
  kost2: string | undefined;
  auswahl: { kost1: readonly Kostenstelle[]; kost2: readonly Kostenstelle[] };
  gruppen: readonly KostenstellenBetraege[];
  buchungen: readonly (KostenstellenBetraege & { datum: string | null; text: string; konto: string | null })[];
}

export const OHNE_KOSTENSTELLE = "Ohne Kostenstelle";

export const kostenstelleName = (code: string | null, liste: readonly Kostenstelle[]): string =>
  code ? (liste.find((k) => k.code === code)?.name ?? code) : OHNE_KOSTENSTELLE;

/** „100 · Werkstatt“, „Ohne Kostenstelle“ oder ohne Stammsatz nur die Kennung */
export function kostenstelleText(code: string | null, liste: readonly Kostenstelle[]): string {
  const name = kostenstelleName(code, liste);
  return code && name !== code ? `${code} · ${name}` : name;
}

/** Kopf des Exports: Firma, Datumsbezug und gesetzte Filter */
export function kostenstellenKopf({ firma, modus, kost1, kost2, auswahl }: KostenstellenExport): [label: string, wert: string][] {
  const filter = (code: string | undefined, liste: readonly Kostenstelle[]) => (code === undefined ? "Alle" : kostenstelleText(code || null, liste));
  return [
    ["Firma", firma],
    ["Auswertung nach", KOSTENSTELLEN_DATUM[modus]],
    ["KOST1", filter(kost1, auswahl.kost1)],
    ["KOST2", filter(kost2, auswahl.kost2)],
  ];
}

/** Namen der beiden Betragsspalten: Die EÜR zählt Einnahmen und Ausgaben (§ 4 Abs. 3 EStG), das Journal Ertrag und Aufwand */
export const kostenstellenSpalten = (modus: KostenstellenDatum): [ertrag: string, aufwand: string] =>
  modus === "euer" ? ["Einnahmen", "Ausgaben"] : ["Ertrag", "Aufwand"];

export function kostenstellenSumme(gruppen: readonly KostenstellenBetraege[]): { ertrag: Cents; aufwand: Cents } {
  return { ertrag: gruppen.reduce((summe, g) => summe + g.ertrag, 0), aufwand: gruppen.reduce((summe, g) => summe + g.betrag, 0) };
}

export function kostenstellenToCsv(daten: KostenstellenExport): string {
  const { zeitraum, modus, auswahl, gruppen, buchungen } = daten;
  const betragsspalten = kostenstellenSpalten(modus);
  const spalten = ["KOST1", "KOST1 Bezeichnung", "KOST2", "KOST2 Bezeichnung"];
  const stellen = (z: KostenstellenBetraege) => [
    z.kost1 ?? "",
    kostenstelleName(z.kost1, auswahl.kost1),
    z.kost2 ?? "",
    kostenstelleName(z.kost2, auswahl.kost2),
  ];
  const { ertrag, aufwand } = kostenstellenSumme(gruppen);
  return toCsv([
    ["Kostenstellen", zeitraum],
    ...kostenstellenKopf(daten),
    [],
    [...spalten, ...betragsspalten, "Ergebnis"],
    ...gruppen.map((g) => [...stellen(g), g.ertrag, g.betrag, g.ertrag - g.betrag]),
    ["Gesamt", "", "", "", ertrag, aufwand, ertrag - aufwand],
    [],
    ["Datum", "Buchung", "Konto", ...spalten, ...betragsspalten],
    ...buchungen.map((b) => [b.datum ?? "", b.text, b.konto ?? "", ...stellen(b), b.ertrag, b.betrag]),
  ]);
}
