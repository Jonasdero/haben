/*
 * Abstände liegen auf dem 4px-Raster (DESIGN.md, Grundlagen). Geprüft werden `padding*`, `margin*`, `gap`, `row-gap`
 * und `column-gap` in CSS: jede px-Zahl im Wert muss durch 4 teilbar sein, auch negativ oder in `calc()`. In TSX
 * dasselbe für Inline-Styles (`style={…}`, #2111): eine Zahl gilt dort als px, eine Zeichenkette wie in CSS. Ältere
 * Stellen daneben stehen in altstellen.json, je Datei die Deklaration mit ihrer Anzahl; geräumt werden sie nur, wenn
 * ein Pull Request die Stelle ohnehin anfasst, ohne Umstellung auf Variablen (#1388: viel Änderung ohne sichtbaren
 * Gewinn). Ein Fehler ist eine Deklaration, die in ihrer Datei öfter vorkommt als erlaubt.
 */

import { type Allowed, allowedList, excessFindings, type Finding, removableEntries as removableAltstellen } from "../altstellen/altstellen.ts";

export const GRID = 4;

export type { Allowed, Finding };
export { allowedList };
export type Report = { file: string; message: string };

const PROPERTY = /(?<=^|[{;\s])((?:padding|margin)(?:-[a-z-]+)?|gap|row-gap|column-gap)\s*:\s*([^;{}]+)/g;
const PX = /(-?\d*\.?\d+)px\b/g;

/** Kommentare durch Leerzeichen ersetzen, Zeilenumbrüche bleiben für die Zeilennummer */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));

const offGrid = (value: string) => [...value.matchAll(PX)].some(([, number]) => Math.abs(Number(number)) % GRID !== 0);

/** Deklarationen mit px-Werten neben dem Raster, mit Zeile; Wert mit zusammengefassten Leerzeichen */
export function offGridDeclarations(css: string): Finding[] {
  const code = stripComments(css);
  return [...code.matchAll(PROPERTY)]
    .filter(([, , value]) => offGrid(value!))
    .map((match) => ({
      line: code.slice(0, match.index).split("\n").length,
      declaration: `${match[1]}: ${match[2]!.trim().replace(/\s+/g, " ")}`,
    }));
}

/*
 * Inline-Styles in TSX: der Ausdruck in `style={…}` bis zur passenden Klammer. Geprüft werden nur Werte, die als Zahl
 * oder Zeichenkette dastehen; was sich erst zur Laufzeit ergibt (Variable, Bedingung), sieht die Prüfung nicht.
 */
const STYLE_ATTRIBUTE = /\bstyle=\{/g;
const STYLE_PROPERTY =
  /(?<=[{,]\s*)((?:padding|margin)(?:[A-Z][A-Za-z]*)?|gap|rowGap|columnGap)\s*:\s*(-?\d*\.?\d+(?![\w.])(?!\s*[-+*/?])|"[^"\n]*"|'[^'\n]*'|`[^`]*`)/g;

/** Wie stripComments, auch für Zeilenkommentare; `//` in einer Zeichenkette (etwa einer URL) bleibt stehen */
const stripScriptComments = (code: string) =>
  code.replace(
    /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (comment, string?: string) => string ?? comment.replace(/[^\n]/g, " "),
  );

/** Inhalt von `style={…}` mit seiner Stelle im Text */
function styleExpressions(tsx: string): { start: number; code: string }[] {
  return [...tsx.matchAll(STYLE_ATTRIBUTE)].map((match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (end < tsx.length && depth > 0) {
      if (tsx[end] === "{") depth++;
      else if (tsx[end] === "}") depth--;
      end++;
    }
    return { start, code: stripScriptComments(tsx.slice(start, end - 1)) };
  });
}

const offGridStyleValue = (value: string) => (/^-?[\d.]/.test(value) ? Math.abs(Number(value)) % GRID !== 0 : offGrid(value));

/** Wie offGridDeclarations, für die Inline-Styles einer TSX-Datei; die Deklaration so, wie sie im Code steht */
export function offGridInlineStyles(tsx: string): Finding[] {
  return styleExpressions(tsx).flatMap(({ start, code }) =>
    [...code.matchAll(STYLE_PROPERTY)]
      .filter(([, , value]) => offGridStyleValue(value!))
      .map((match) => ({
        line: tsx.slice(0, start + match.index).split("\n").length,
        declaration: `${match[1]}: ${match[2]!.replace(/\s+/g, " ")}`,
      })),
  );
}

/** Fehler: Deklarationen, die in einer Datei öfter vorkommen, als altstellen.json erlaubt */
export function newOffGrid(found: Record<string, Finding[]>, allowed: Allowed): Report[] {
  return excessFindings(found, allowed).map(({ file, line, declaration, count, allowed: limit }) => ({
    file: `${file}:${line}`,
    message: `\`${declaration}\` liegt neben dem 4px-Raster (${count}× in der Datei, erlaubt ${limit}): Wert durch 4 teilbar wählen.`,
  }));
}

/** Hinweis: Einträge in altstellen.json, die seltener oder nicht mehr vorkommen */
export function removableEntries(found: Record<string, Finding[]>, allowed: Allowed): Report[] {
  return removableAltstellen(found, allowed).map(({ file, declaration, count, allowed: limit }) => ({
    file,
    message: `\`${declaration}\` noch ${count}× statt ${limit}×: kann mit \`bun scripts/raster/pruefen.ts --aufraeumen\` aus altstellen.json.`,
  }));
}
