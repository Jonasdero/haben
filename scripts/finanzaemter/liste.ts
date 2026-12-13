/*
 * Liest die Finanzamtsliste von ELSTER: Bundesfinanzamtsnummer und Name je Finanzamt, auch die Testfinanzämter.
 * Einträge der Deltadokumentation mit „(alt)“ (GEAENDERT_ALTE_VERSION) und gelöschte (GELOESCHT) fallen weg.
 * auszug.ts schreibt daraus packages/core/src/finanzaemter.json, die Jahreswerte-Prüfung
 * (scripts/jahreswerte/finanzaemter.ts) vergleicht die Datei mit dem Stand bei ELSTER.
 *
 * Quelle: ELSTER, Schnittstellenbeschreibungen, Dokumentationen, „Finanzamtsdaten.xlsx“, erzeugt aus GemFA 2.0 des
 * BZSt. Eine xlsx ist ein Zip mit XML: Texte stehen in xl/sharedStrings.xml, die Blätter unter xl/worksheets/.
 */
import { unzipBegrenzt } from "../../packages/import/src/entpack-grenze.ts";

export const FINANZAMTSDATEN_URL = "https://download.elster.de/download/schnittstellen/Finanzamtsdaten.xlsx";

export interface Finanzamtsliste {
  /** Aus „Dokumentation erzeugt mit Daten vom …“ (Blatt „Allg. Information“), etwa `01.09.2026` */
  stand: string;
  /** Bundesfinanzamtsnummer → Name, nach Nummer sortiert */
  finanzaemter: Record<string, string>;
}

const entities = (text: string) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[name]!);

/**
 * Zeilen je Blatt, je Zeile die Werte der Zellen; Verweise auf sharedStrings sind aufgelöst. Das Attribut `r` liest es
 * nicht: Eine leere Zelle fehlt im XML, die Zellen danach rücken nach vorn.
 */
function blaetter(lesen: (pfad: string) => string): { pfad: string; zeilen: string[][] }[] {
  const strings = [...lesen("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    entities([...m[1]!.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]).join("")),
  );
  const rows = (xml: string): string[][] =>
    [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
      [...row[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((cell) => {
        const value = /<v>([^<]*)<\/v>/.exec(cell[2] ?? "")?.[1] ?? "";
        return /\bt="s"/.test(cell[1]!) ? strings[Number(value)]! : entities(value);
      }),
    );
  const sheets = [...lesen("xl/_rels/workbook.xml.rels").matchAll(/Target="\/?(?:xl\/)?(worksheets\/[^"]+)"/g)].map((m) => `xl/${m[1]}`);
  return sheets.map((pfad) => ({ pfad, zeilen: rows(lesen(pfad)) }));
}

const KOPFZEILE = ["Finanzamtsnummer", "Finanzamtsname", "ÄnderungsInformationen"] as const;

/** Der Datenstand aus der ersten Spalte eines Blatts („Allg. Information“), sonst undefined */
const standIn = (zeilen: string[][]) =>
  zeilen.map(([zelle]) => /^Dokumentation erzeugt mit Daten vom (\d{2}\.\d{2}\.\d{4})/.exec(zelle ?? "")?.[1]).find(Boolean);

/**
 * Die Zeilen eines Blatts, die ein Finanzamt sind (Nummer mit vier Ziffern vorn). Nummer, Name und Änderung stehen nach
 * der Kopfzeile in den ersten drei Spalten. Jede Zeile mit einer Zelle „Finanzamtsnummer“ muss mit dieser Kopfzeile
 * beginnen, und ein Blatt mit Finanzämtern braucht eine; sonst ein Fehler statt falscher Namen. Jedes Blatt außer dem mit
 * dem Datenstand muss Finanzämter haben; sonst ein Fehler, statt dass die Finanzämter eines Blatts still wegfallen, dessen
 * Nummer nicht mehr vorn steht.
 */
function finanzaemterDesBlatts({ pfad, zeilen }: { pfad: string; zeilen: string[][] }): string[][] {
  const finanzaemter = zeilen.filter(([nummer]) => /^\d{4}$/.test(nummer ?? ""));
  const koepfe = zeilen.filter((zeile) => zeile.includes(KOPFZEILE[0]));
  const passt = (kopf: string[]) => KOPFZEILE.every((spalte, i) => kopf[i] === spalte);
  if ((finanzaemter.length > 0 && koepfe.length === 0) || !koepfe.every(passt)) {
    throw new Error(`Kopfzeile in ${pfad} ist nicht ${KOPFZEILE.join(", ")}`);
  }
  if (finanzaemter.length === 0 && !standIn(zeilen)) throw new Error(`Keine Finanzämter in ${pfad} gefunden (Finanzamtsnummer in der ersten Spalte)`);
  return finanzaemter;
}

/** Die Liste aus den Bytes der xlsx; passt der Aufbau nicht mehr, ein Fehler */
export function leseFinanzamtsliste(xlsx: Uint8Array): Finanzamtsliste {
  const dateien = unzipBegrenzt(xlsx);
  const lesen = (pfad: string) => {
    const datei = dateien[pfad];
    if (!datei) throw new Error(`${pfad} fehlt in der Finanzamtsliste`);
    return new TextDecoder().decode(datei);
  };
  const gelesen = blaetter(lesen);
  const stand = gelesen.map(({ zeilen }) => standIn(zeilen)).find(Boolean) ?? "";
  // Vor den Blättern: Ohne Stand gälte „Allg. Information“ als Blatt ohne Finanzämter, und der Fehler nennte das falsche
  if (!stand) throw new Error("Datenstand der Liste nicht gefunden (Blatt „Allg. Information“)");
  const eintraege = gelesen
    .flatMap(finanzaemterDesBlatts)
    .filter(([, name, aenderung]) => name && aenderung !== "GELOESCHT")
    .map(([nummer, name]) => [nummer!, name!.replace(/\s+/g, " ").trim()] as const);
  const doppelt = eintraege.map(([nummer]) => nummer).find((nummer, i, alle) => alle.indexOf(nummer) !== i);
  if (doppelt) throw new Error(`Finanzamt ${doppelt} steht doppelt in der Liste`);
  // Etwa wenn alle Einträge gelöscht sind: Sonst meldete die Prüfung alle Finanzämter als entfallen, und auszug.ts schriebe eine leere Liste
  if (eintraege.length === 0) throw new Error("Keine Finanzämter in der Liste gefunden (Spalten Finanzamtsnummer, Finanzamtsname)");
  return { stand, finanzaemter: Object.fromEntries([...eintraege].sort(([a], [b]) => a.localeCompare(b))) };
}

/** Inhalt von finanzaemter.json */
export const finanzamtslisteJson = (liste: Finanzamtsliste): string => `${JSON.stringify({ stand: liste.stand, finanzaemter: liste.finanzaemter }, null, 2)}\n`;
