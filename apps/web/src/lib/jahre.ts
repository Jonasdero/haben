import {
  bwaZeitraum,
  currentYear,
  datumDeutsch,
  germanDay,
  wirtschaftsjahr,
  wirtschaftsjahrZu,
  LSTA_KALENDERJAHR,
  MONTHS,
  periodLabel,
  kalenderjahrZeitraum,
  kalenderjahr,
  type WirtschaftsjahrEinstellung,
  type Zeitraum as Datumsbereich,
} from "@haben/core";
import { z } from "zod";

/** Haben rechnet mit diesen Jahren; Adressen und Server Functions nehmen keine anderen an */
export const ERSTES_JAHR = 2000;
export const LETZTES_JAHR = 2100;
// Kalenderjahr: erlaubter Datumsbereich
/** Erster und letzter Tag dieser Jahre, für `min` und `max` der Datumsfelder */
export const ERSTES_DATUM = kalenderjahrZeitraum(ERSTES_JAHR).von;
export const LETZTES_DATUM = kalenderjahrZeitraum(LETZTES_JAHR).bis;

/** Datum als JJJJ-MM-TT in diesen Jahren; `feld` beginnt die Meldung, etwa „Das Belegdatum“ */
export const datumImBereich = (feld = "Das Datum") =>
  z.iso.date().refine((datum) => {
    const jahr = kalenderjahr(datum);
    return jahr >= ERSTES_JAHR && jahr <= LETZTES_JAHR;
  }, `${feld} muss zwischen ${ERSTES_JAHR} und ${LETZTES_JAHR} liegen.`);

/**
 * Jahre der Auswahl im Seitenkopf, wo die Seite keine Jahre mit Daten kennt: das laufende, die zwei davor und das
 * gezeigte, neuestes zuerst. Weiter zurück oder voraus geht es mit den Pfeilen daneben (DESIGN.md › Seitenkopf)
 */
export function naheJahre(gezeigt: number, heute = currentYear()): number[] {
  return [...new Set([heute, heute - 1, heute - 2, gezeigt])].sort((a, b) => b - a);
}

/**
 * Zeitraum nach den Schlüsseln von ELSTER, wie Voranmeldung und Lohnsteuer-Anmeldung sie speichern: 1–12 die Monate,
 * 41–44 die Quartale, 19 das Kalenderjahr
 */
export interface Zeitraum {
  jahr: number;
  code: number;
}

/** Das Kalenderjahr als Zeitraum (Schlüssel 19), wie in der Lohnsteuer-Anmeldung */
export const KALENDERJAHR = LSTA_KALENDERJAHR;

const SCHRITT_NAME = { monat: ["Vormonat", "Folgemonat"], quartal: ["Vorquartal", "Folgequartal"], jahr: ["Vorjahr", "Folgejahr"] } as const;

/** Das laufende Jahr der Bücher: das Wirtschaftsjahr mit Beginn `beginnMonat`, das heute enthält (#2881) */
export const laufendesJahr = (beginnMonat: number, heute = germanDay(new Date())): number => wirtschaftsjahrZu(heute, { beginnMonat }).jahr;

/** Letzter Tag des Jahres der Bücher als TT.MM.JJJJ: „31.12.2026“, bei Beginn Oktober „30.09.2026“ */
export const stichtagText = (jahr: number, beginnMonat = 1): string => datumDeutsch(wirtschaftsjahr(jahr, { beginnMonat })!.bis);

/** „2026“ oder bei abweichendem Wirtschaftsjahr „2025/26“ */
export const jahrText = (jahr: number, beginnMonat = 1): string => wirtschaftsjahr(jahr, { beginnMonat })?.bezeichnung ?? String(jahr);

/**
 * Monat, Quartal oder Jahr zurück (-1) oder weiter (1), über den Jahreswechsel; null jenseits der gültigen Jahre. Bei
 * abweichendem Wirtschaftsjahr (`beginnMonat`, #2881) wechselt das Jahr mit dessen erstem Monat; Quartale zählen ab ihm.
 */
export function nachbarZeitraum({ jahr, code }: Zeitraum, schritt: 1 | -1, beginnMonat = 1): Zeitraum | null {
  const versatz = code >= 1 && code <= 12 ? beginnMonat - 1 : 0;
  const [anzahl, erster] = code === KALENDERJAHR ? [1, KALENDERJAHR] : code >= 41 ? [4, 41] : [12, 1];
  const index = jahr * anzahl + ((code - erster - versatz + anzahl) % anzahl) + schritt;
  const ziel = { jahr: Math.floor(index / anzahl), code: erster + (((index % anzahl) + versatz) % anzahl) };
  return ziel.jahr < ERSTES_JAHR || ziel.jahr > LETZTES_JAHR ? null : ziel;
}

/** „Oktober 2026“, „4. Quartal 2026“, „2026“; bei abweichendem Wirtschaftsjahr „Oktober 2025“, „1. Quartal 2025/26“, „2025/26“ */
export function zeitraumText({ jahr, code }: Zeitraum, beginnMonat = 1): string {
  if (code === KALENDERJAHR) return jahrText(jahr, beginnMonat);
  if (code >= 41) return `${code - 40}. Quartal ${jahrText(jahr, beginnMonat)}`;
  return periodLabel({ year: kalenderjahr(bwaZeitraum("monat", jahr, code, { beginnMonat }).von), month: code });
}

/** Ziel eines Pfeils von `Zeitraumwahl` mit dem Namen, den Screenreader und Tooltip nennen, etwa „Vorquartal 4. Quartal 2025“ */
export function zeitraumSchritt(zeitraum: Zeitraum, schritt: 1 | -1, beginnMonat = 1): { ziel: Zeitraum; label: string } | null {
  const ziel = nachbarZeitraum(zeitraum, schritt, beginnMonat);
  if (!ziel) return null;
  const art = zeitraum.code === KALENDERJAHR ? "jahr" : zeitraum.code >= 41 ? "quartal" : "monat";
  return { ziel, label: `${SCHRITT_NAME[art][schritt === -1 ? 0 : 1]} ${zeitraumText(ziel, beginnMonat)}` };
}

/** Zeitraum der Saldenliste, des Kontenblatts und der BWA in der Adresse („jahr“, „q1“–„q4“, „m1“–„m12“) als Schlüssel */
export function artZuCode(art: string): number {
  if (art.startsWith("q")) return 40 + Number(art.slice(1));
  if (art.startsWith("m")) return Number(art.slice(1));
  return KALENDERJAHR;
}

export function codeZuArt(code: number): string {
  if (code === KALENDERJAHR) return "jahr";
  return code >= 41 ? `q${code - 40}` : `m${code}`;
}

/** Erster und letzter Tag zu einem Zeitraum in der Adresse; Jahr und Quartale im Wirtschaftsjahr wie die BWA (#2880) */
export function tageZuArt(jahr: number, art: string, einstellung: WirtschaftsjahrEinstellung): Datumsbereich {
  if (art.startsWith("q")) return bwaZeitraum("quartal", jahr, Number(art.slice(1)), einstellung);
  if (art.startsWith("m")) return bwaZeitraum("monat", jahr, Number(art.slice(1)), einstellung);
  return bwaZeitraum("jahr", jahr, 1, einstellung);
}

/** Vor- oder Folgejahr als Ziel eines Pfeils („Vorjahr 2025“); null jenseits der gültigen Jahre */
export function jahrSchritt(jahr: number, schritt: 1 | -1, beginnMonat = 1): { jahr: number; label: string } | null {
  const s = zeitraumSchritt({ jahr, code: KALENDERJAHR }, schritt, beginnMonat);
  return s && { jahr: s.ziel.jahr, label: s.label };
}

/** „2012 bis 2015, 2018, 2020, 2021“: drei und mehr aufeinanderfolgende Jahre als Bereich */
export function jahreAufzaehlung(jahre: number[]): string {
  const bereiche: [number, number][] = [];
  for (const jahr of [...jahre].sort((a, b) => a - b)) {
    const letzter = bereiche.at(-1);
    if (letzter && jahr === letzter[1] + 1) letzter[1] = jahr;
    else bereiche.push([jahr, jahr]);
  }
  return bereiche.map(([von, bis]) => (von === bis ? String(von) : bis === von + 1 ? `${von}, ${bis}` : `${von} bis ${bis}`)).join(", ");
}

/** Ein Monat in Diagramm und Auswahl: `index` in die Monatswerte (0 = Januar), `name` in der Tabelle, `titel` mit Kalenderjahr */
export interface Monat {
  index: number;
  name: string;
  kurz: string;
  titel: string;
}

/**
 * Die zwölf Monate des Jahres der Bücher in ihrer Reihenfolge: ab dem Beginn des Wirtschaftsjahres (#2881), jeder mit seinem
 * Kalenderjahr („Oktober 2025“ im Jahr 2026). Im Kalenderjahr wie bisher Januar bis Dezember.
 */
export function monateImJahr(jahr: number, beginnMonat: number): Monat[] {
  return MONTHS.map((_, i) => {
    const index = (beginnMonat - 1 + i) % 12;
    const titel = `${MONTHS[index]} ${index >= beginnMonat - 1 && beginnMonat > 1 ? jahr - 1 : jahr}`;
    return { index, name: beginnMonat === 1 ? MONTHS[index]! : titel, kurz: MONTHS[index]!.slice(0, 3), titel };
  });
}
