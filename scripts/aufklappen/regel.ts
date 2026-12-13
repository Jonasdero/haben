/*
 * Kein natives Aufklappen in der Oberfläche (DESIGN.md, Aufklappen): Ein `<details>` mit dem Dreieck des Browsers und gezeichnete
 * Dreiecke (▶ ▸ ▾ ▼ ►) haben keinen Platz mehr. Was sich aufklappt, ist ein `EinklappAbschnitt` oder ein `Accordion` mit dem Pfeil ›;
 * nur `EinklappAbschnitt` selbst baut dafür auf `<details>`. Ältere Stellen, die ein Pull Request noch nicht ersetzt hat, stehen in
 * altstellen.json und werden wie beim Raster nur weniger.
 */

import type { Finding } from "../altstellen/altstellen.ts";

/** Die eine Datei, die `<details>` nutzen darf: der Baustein für alles Aufklappbare */
export const ERLAUBT = "apps/web/src/components/firma/EinklappAbschnitt.tsx";

// Der ganze Name: `<details-panel>` ist ein anderes Element
const DETAILS = /<details(?![\w-])/g;
const DREIECK = /[▶▸▾▼►▴▲◂◀]/g;

/**
 * Kommentare durch Leerzeichen ersetzen, Zeilenumbrüche bleiben für die Zeilennummer. Zeichenketten in `"` und `` ` ``
 * bleiben stehen, damit `"/*"` keinen Kommentar beginnt; `'` nicht, weil ein Apostroph im JSX-Text („Geht's“) sonst als
 * Anfang einer gälte und den Rest der Zeile verschluckte. Ein `//` ist nur am Zeilenanfang oder nach Leerraum oder
 * Satzzeichen des Codes ein Kommentar, nicht in `https://` oder `a//b`.
 */
const ohneKommentare = (code: string) =>
  code.replace(/("(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|(^|[\s;{}()[\],])\/\/[^\n]*/gm, (treffer, zeichenkette?: string, davor?: string) => {
    if (zeichenkette !== undefined) return zeichenkette;
    const leer = (text: string) => text.replace(/[^\n]/g, " ");
    return davor === undefined ? leer(treffer) : davor + leer(treffer.slice(davor.length));
  });

const zeile = (code: string, index: number) => code.slice(0, index).split("\n").length;

/** `<details>` und gezeichnete Dreiecke im Quelltext einer TSX-Datei, mit Zeile; Kommentare zählen nicht */
export function nativesAufklappen(tsx: string): Finding[] {
  const code = ohneKommentare(tsx);
  return [
    ...[...code.matchAll(DETAILS)].map((match) => ({ line: zeile(code, match.index), declaration: "<details>" })),
    ...[...code.matchAll(DREIECK)].map((match) => ({ line: zeile(code, match.index), declaration: `Dreieck ${match[0]}` })),
  ].sort((a, b) => a.line - b.line);
}
