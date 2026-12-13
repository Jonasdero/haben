import { parseTextBlocks } from "./text-blocks.ts";
import { MARKER, narrow, toPlaceholder, toToken, toWordWithPlaceholders, wordBesideMarkers } from "./text-format-selection.ts";
import { withSpansMasked } from "./text-format-spans.ts";
import {
  type FormattedTextRun,
  LIST_LINE,
  LIST_MARKER,
  TEXT_MARKERS,
  type TextStyle,
  appendTextRun,
  parseTextFormatting,
  plainFormattedText,
} from "./text-format.ts";
import { runsBetween } from "./text-runs.ts";

export interface TextEdit {
  text: string;
  start: number;
  end: number;
}

type Styles = Pick<FormattedTextRun, TextStyle>;

const EMPTY_PAIR: Record<TextStyle, string> = { bold: "*", italic: "_", underline: "__" };
// Satzzeichen neben dem Wort: Hinter einem Wort könnte die zweite Hälfte einer geteilten Auszeichnung nicht öffnen
const PUNCTUATION = /[^\s\p{L}\p{M}\p{N}*_]/u;
const TOKEN_PART = /[^\s*_]/;
// `_` und `__` direkt nebeneinander liest der Parser als `___`; dann hilft nur, die umgebende Auszeichnung zu teilen
const MERGES_WITH: Partial<Record<TextStyle, TextStyle>> = { italic: "underline", underline: "italic" };

/** Die Zeichenpaare direkt um die Auswahl, von innen nach außen, soweit sie links und rechts zusammenpassen. */
function surroundingLayers(text: string, start: number, end: number): string[] {
  const before = text.slice(0, start);
  const markers = /[*_]*$/.exec(before)![0];
  // `\*` ist ein wörtliches Zeichen und gehört zu keinem Paar
  const escaped = /\\*$/.exec(before.slice(0, before.length - markers.length))![0].length % 2 === 1;
  const left = ((escaped ? markers.slice(1) : markers).match(/\*+|_+/g) ?? []).reverse();
  const right = /^[*_]*/.exec(text.slice(end))?.[0].match(/\*+|_+/g) ?? [];
  const layers: string[] = [];
  for (const [l, r] of left.slice(0, right.length).map((marker, index) => [marker, right[index]!] as const)) {
    if (!TEXT_MARKERS[l] || !r.startsWith(l)) break;
    layers.push(l);
    // In `_a __b___` schließt der längere Block auch die äußere Auszeichnung; innen gilt nur das kürzere Paar
    if (l !== r) break;
  }
  return layers;
}

/**
 * Ein Abschnitt in seinen Zeichen. Reicht er über Listenzeilen (#1977), Zeile für Zeile mit dem Listenzeichen davor,
 * sonst wäre die Folgezeile keine Liste mehr (`*a⏎-* b`).
 */
function wrapRun(run: FormattedTextRun): string {
  const lines = run.text.split("\n");
  if (!lines.slice(1).some((line) => LIST_MARKER.test(line))) return wrapLine(run);
  return lines
    .map((line, index) => {
      const marker = index > 0 ? (LIST_MARKER.exec(line)?.[0] ?? "") : "";
      return marker + wrapLine({ ...run, text: line.slice(marker.length) });
    })
    .join("\n");
}

function wrapLine(run: FormattedTextRun): string {
  const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text)!;
  if (!core) return run.text;
  const inner = run.italic && run.underline ? "___" : run.italic ? "_" : run.underline ? "__" : "";
  const open = `${run.bold ? "*" : ""}${inner}`;
  return `${lead}${open}${core}${[...open].reverse().join("")}${trail}`;
}

/** Ausgezeichnete Zeichen ohne Listenzeichen und Leerraum: Über Listenzeilen setzt wrapRun die Zeichen ohne sie (#1977) */
function styledLength(text: string, style: TextStyle): number {
  return parseTextBlocks(text)
    .flatMap((block) => (block.kind === "list" ? block.items.flatMap((item) => item.runs) : block.runs))
    .reduce((sum, run) => sum + (run[style] ? run.text.replace(/\s/g, "").length : 0), 0);
}

const styledChars = (text: string) => parseTextFormatting(text).reduce((sum, run) => sum + (run.bold || run.italic || run.underline ? run.text.length : 0), 0);

/** Beginnt oder endet die Auswahl mitten in einem Paar, gehört seine zweite Hälfte dazu, sonst läse es der Parser als lose Zeichen. */
function completePairs(text: string, from: number, to: number): [number, number] {
  let [start, end] = [from, to];
  for (;;) {
    const inner = text.slice(start, end);
    const right = /^(\*+|_+)/.exec(text.slice(end))?.[0];
    const left = /(\*+|_+)$/.exec(text.slice(0, start))?.[0];
    if (right && styledChars(inner + right) > styledChars(inner)) end += right.length;
    else if (left && styledChars(left + inner) > styledChars(inner)) start -= left.length;
    else return [start, end];
  }
}

const LIST_MARKER_AFTER_BREAK = new RegExp(`\n${LIST_MARKER.source.slice(1)}`, "g");

function toggleRange(text: string, from: number, to: number, style: TextStyle): TextEdit | null {
  const [start, end] = completePairs(text, from, to);
  const layers = surroundingLayers(text, start, end);
  const layerLength = layers.join("").length;
  const outer = Object.fromEntries(layers.flatMap((layer) => TEXT_MARKERS[layer]!.map((s) => [s, true]))) as Partial<Styles>;
  const runs = parseTextFormatting(text.slice(start, end)).map((run) => ({ ...run, ...outer }));
  // Das Zeichen einer Listenzeile (#1977) steht vor der Auszeichnung und zählt nicht als Text ohne sie
  const remove = runs.filter((run) => run.text.replace(LIST_MARKER_AFTER_BREAK, "\n").trim()).every((run) => run[style]);
  const merged: FormattedTextRun[] = [];
  for (const run of runs) appendTextRun(merged, { ...run, [style]: !remove });
  const body = merged.map(wrapRun).join("");
  const base = start - layerLength;
  const next = `${text.slice(0, base)}${body}${text.slice(end + layerLength)}`;
  // Der Parser entscheidet: Bleibt ein Zeichen stehen oder ändert sich nichts, gilt die Änderung nicht.
  const changed = remove ? styledLength(next, style) < styledLength(text, style) : styledLength(next, style) > styledLength(text, style);
  if (!changed || plainFormattedText(next) !== plainFormattedText(text)) return null;
  return {
    text: next,
    start: base + /^\s*[*_]*/.exec(body)![0].length,
    end: base + body.length - /[*_]*\s*$/.exec(body)![0].length,
  };
}

interface MarkerGroup {
  at: number;
  marker: string;
}

function markerGroups(text: string, from: number, to: number): MarkerGroup[] {
  return [...text.slice(from, to).matchAll(/\*+|_+/g)].filter((m) => TEXT_MARKERS[m[0]]).map((m) => ({ at: from + m.index, marker: m[0] }));
}

/** Das nächste Zeichenpaar um die Auswahl, dessen ganzer Inhalt die Auszeichnung trägt. */
function enclosingPair(text: string, start: number, end: number, style: TextStyle): [MarkerGroup, MarkerGroup] | null {
  const opens = markerGroups(text, 0, start).reverse();
  const closes = markerGroups(text, end, text.length);
  for (const open of opens) {
    for (const close of closes) {
      if (open.marker !== close.marker) continue;
      const runs = parseTextFormatting(text.slice(open.at, close.at + close.marker.length)).filter((run) => run.text.trim());
      if (runs.length > 0 && runs.every((run) => run[style])) return [open, close];
    }
  }
  return null;
}

const plainRun = (text: string, styles: Partial<Styles>): FormattedTextRun => ({ text, bold: false, italic: false, underline: false, ...styles });

/** Stelle im gelesenen Text zu einer Stelle im Rohtext: Auszeichnungen und Escapes fehlen dort. */
function plainOffset(raw: string, plain: string, rawIndex: number): number {
  // Eine Stelle vor dem Rohtext (verkehrt herum übergebene Auswahl) liegt vor jedem gelesenen Zeichen
  return raw
    .slice(0, Math.max(rawIndex, 0))
    .split("")
    .reduce((offset, char) => (char === plain[offset] ? offset + 1 : offset), 0);
}

/**
 * Für innere Paare wie in `*eins _zwei drei_*`: Die Rohtexte der Hälften wären unvollständig, darum werden die
 * gelesenen Abschnitte an der Auswahl geteilt.
 */
function splitParsedRuns(text: string, open: MarkerGroup, close: MarkerGroup, from: number, to: number, style: TextStyle): TextEdit | null {
  const spanEnd = close.at + close.marker.length;
  const raw = text.slice(open.at, spanEnd);
  const runs = parseTextFormatting(raw);
  const plain = runs.map((run) => run.text).join("");
  const [cutStart, cutEnd] = [plainOffset(raw, plain, from - open.at), plainOffset(raw, plain, to - open.at)];
  const unstyled = runs.map((run) => ({ ...run, [style]: false }));
  const zones = [runsBetween(runs, 0, cutStart), runsBetween(unstyled, cutStart, cutEnd), runsBetween(runs, cutEnd, plain.length)];
  const [before, middle, after] = zones.map((zone) => zone.map(wrapRun).join("")) as [string, string, string];
  const next = `${text.slice(0, open.at)}${before}${middle}${after}${text.slice(spanEnd)}`;
  if (styledLength(next, style) >= styledLength(text, style) || plainFormattedText(next) !== plainFormattedText(text)) return null;
  const base = open.at + before.length;
  return { text: next, start: base + /^\s*[*_]*/.exec(middle)![0].length, end: base + middle.length - /[*_]*\s*$/.exec(middle)![0].length };
}

/**
 * Direkt anschließende Paare wie in `*_x y_*` gehören zu beiden Hälften: die Zeichengruppen innen an `open`, die auch
 * vor `close` stehen und nicht in die Auswahl von `from` bis `to` reichen.
 */
function nestedMarkers(text: string, open: MarkerGroup, close: MarkerGroup, from: number, to: number): string[] {
  const nested: string[] = [];
  let innerStart = open.at + open.marker.length;
  let innerEnd = close.at;
  for (;;) {
    const inner = /^(\*+|_+)/.exec(text.slice(innerStart))?.[0];
    if (!inner || !TEXT_MARKERS[inner] || !text.slice(0, innerEnd).endsWith(inner) || innerStart + inner.length > from || innerEnd - inner.length < to)
      return nested;
    nested.push(inner);
    innerStart += inner.length;
    innerEnd -= inner.length;
  }
}

/**
 * Teilt die umgebende Auszeichnung an der Auswahl: Aus `*eins zwei*` wird `*eins* zwei`, und mit `on` aus
 * `_eins zwei_` beim Unterstreichen von „eins“ `___eins___ _zwei_`.
 */
function splitEnclosing(text: string, start: number, end: number, style: TextStyle, on: boolean): TextEdit | null {
  const carried = on ? MERGES_WITH[style] : style;
  if (!carried) return null;
  const layerLength = surroundingLayers(text, start, end).join("").length;
  const [outerStart, outerEnd] = [start - layerLength, end + layerLength];
  const pair = enclosingPair(text, outerStart, outerEnd, carried);
  if (!pair) return null;
  const [open, close] = pair;
  const nested = nestedMarkers(text, open, close, outerStart, outerEnd);
  const stack = [open.marker, ...nested];
  const nestedLength = nested.join("").length;
  const [innerStart, innerEnd] = [open.at + open.marker.length + nestedLength, close.at - nestedLength];
  // Beim Dazunehmen das ganze Stück: `_a____-b___` läse beim zweiten Klick niemand mehr als zwei Paare
  const widen = on ? TOKEN_PART : PUNCTUATION;
  // Satzzeichen bleiben außerhalb der Klammern eines Platzhalters, sonst stünde dort ein Zeichen
  const insidePlaceholder = (at: number) => !on && toPlaceholder(text, at, at)[0] !== at;
  let [from, to] = [outerStart, outerEnd];
  while (from > innerStart && widen.test(text[from - 1]!) && !insidePlaceholder(from - 1)) from--;
  while (to < innerEnd && widen.test(text[to]!) && !insidePlaceholder(to + 1)) to++;
  // Zeichen in den Hälften sind eigene Paare: Roh umschlossen ergäben sie andere, darum die gelesenen Abschnitte teilen
  if (!on && MARKER.test(`${text.slice(innerStart, from)}${text.slice(to, innerEnd)}`)) return splitParsedRuns(text, open, close, from, to, style);
  const kept = Object.fromEntries(stack.flatMap((marker) => TEXT_MARKERS[marker]!.map((s) => [s, true]))) as Partial<Styles>;
  const before = wrapRun(plainRun(text.slice(innerStart, from), kept));
  const middle = wrapRun(plainRun(text.slice(from, to), { ...kept, [style]: on }));
  const after = wrapRun(plainRun(text.slice(to, innerEnd), kept));
  const next = `${text.slice(0, open.at)}${before}${middle}${after}${text.slice(close.at + close.marker.length)}`;
  const changed = on ? styledLength(next, style) > styledLength(text, style) : styledLength(next, style) < styledLength(text, style);
  if (!changed || plainFormattedText(next) !== plainFormattedText(text)) return on ? null : splitParsedRuns(text, open, close, from, to, style);
  const base = open.at + before.length;
  return { text: next, start: base + /^\s*[*_]*/.exec(middle)![0].length, end: base + middle.length - /[*_]*\s*$/.exec(middle)![0].length };
}

function toggleEmptyPair(text: string, at: number, style: TextStyle): TextEdit {
  const marker = EMPTY_PAIR[style];
  const size = marker.length;
  // Alle Paare um den Cursor zählen, in `*_|_*` auch das äußere. Ganze Blöcke: Der innere `_` von `__|__` ist kein Kursiv-Paar
  const layers = surroundingLayers(text, at, at);
  const index = layers.findIndex((layer) => TEXT_MARKERS[layer]!.includes(style));
  if (index >= 0) {
    const inner = layers.slice(0, index).join("").length;
    return {
      text: `${text.slice(0, at - inner - size)}${text.slice(at - inner, at + inner)}${text.slice(at + inner + size)}`,
      start: at - size,
      end: at - size,
    };
  }
  return { text: `${text.slice(0, at)}${marker}${marker}${text.slice(at)}`, start: at + size, end: at + size };
}

/** Das Zeichen einer Listenzeile (#1977) bleibt vor der Auszeichnung, sonst wäre die Zeile keine Liste mehr */
function afterListMarker(text: string, start: number, end: number): number {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const markerEnd = lineStart + (LIST_LINE.exec(text.slice(lineStart))?.[0].length ?? 0);
  return start < markerEnd && end > markerEnd ? markerEnd : start;
}

/** Eine Zeile, die keine Liste war, bekommt den Backslash zurück: Die gelesenen Abschnitte kennen ihn nicht (`\\- 50 €`). */
function keepParagraphLines(text: string, edit: TextEdit): TextEdit {
  const old = text.split("\n");
  const lines = edit.text.split("\n");
  if (old.length !== lines.length) return edit;
  const becomesList = lines.map((line, index) => !LIST_LINE.test(old[index]!) && LIST_LINE.test(line));
  const lineStarts = [0, ...Array.from(edit.text.matchAll(/\n/g), (match) => match.index + 1)];
  // Jeder Backslash am Anfang einer Zeile bis zur Stelle schiebt sie um ein Zeichen weiter
  const shift = (at: number) => becomesList.filter((becomes, index) => becomes && lineStarts[index]! <= at).length;
  const next = lines.map((line, index) => (becomesList[index] ? `\\${line}` : line));
  return { text: next.join("\n"), start: edit.start + shift(edit.start), end: edit.end + shift(edit.end) };
}

/** Eine Zeile nur mit `- ` oder `1. ` als Punkt: So hat ihn die Person begonnen */
const BEGUN_ITEM = new RegExp(`${LIST_MARKER.source}$`, "gm");
const begunItems = (text: string) => text.replace(BEGUN_ITEM, "$&x");

/** Listen mit ihren Zeichen; ein Knopf ändert nur die Auszeichnung, nie eine Liste */
const listShape = (text: string) =>
  parseTextBlocks(text)
    .flatMap((block) => (block.kind === "list" ? [block.items.map((item) => item.marker).join(" ")] : []))
    .join("|");

/**
 * Schaltet eine Auszeichnung für die Auswahl um und gibt Text und neue Auswahl zurück. `null`, wenn sie
 * dort nicht möglich ist, etwa hinter einem offenen Sternchen; das Feld bleibt dann unverändert. Bereiche in
 * Backticks (#2102) bleiben unberührt: Ihr Inhalt ist für die Regeln der Knöpfe ausgeblendet.
 */
export function toggleTextStyle(text: string, selectionStart: number, selectionEnd: number, style: TextStyle): TextEdit | null {
  return withSpansMasked(text, (masked) => toggleMasked(masked, selectionStart, selectionEnd, style));
}

function toggleMasked(text: string, selectionStart: number, selectionEnd: number, style: TextStyle): TextEdit | null {
  const found = toggleWithin(text, selectionStart, selectionEnd, style);
  if (!found) return null;
  // Das leere Paar (Kürzel ohne Wort) ist wie getippter Text: Hinter `- ` beginnt es den Punkt, ohne Backslash
  if (found.start === found.end && listShape(begunItems(found.text)) === listShape(begunItems(text))) return found;
  const edit = keepParagraphLines(text, found);
  return listShape(edit.text) === listShape(text) ? edit : null;
}

function toggleWithin(text: string, selectionStart: number, selectionEnd: number, style: TextStyle): TextEdit | null {
  const [wordStart, end] = toWordWithPlaceholders(text, ...narrow(text, selectionStart, selectionEnd));
  const start = afterListMarker(text, wordStart, end);
  if (start !== end) return toggleWords(text, start, end, style);
  const collapsed = selectionStart === selectionEnd;
  const beside = collapsed ? wordBesideMarkers(text, start) : null;
  if (beside) return toggleWords(text, ...beside, style);
  return collapsed ? toggleEmptyPair(text, start, style) : null;
}

/** Direkt umschalten, sonst die umgebende Auszeichnung teilen, sonst das ganze durch Leerraum begrenzte Stück nehmen */
function toggleWords(text: string, start: number, end: number, style: TextStyle): TextEdit | null {
  const direct = toggleRange(text, start, end, style);
  if (direct) return direct;
  const split = splitEnclosing(text, start, end, style, false) ?? splitEnclosing(text, start, end, style, true);
  if (split) return split;
  const [tokenStart, tokenEnd] = narrow(text, ...toPlaceholder(text, ...toToken(text, start, end)));
  return tokenStart < tokenEnd && (tokenStart !== start || tokenEnd !== end) ? toggleRange(text, tokenStart, tokenEnd, style) : null;
}
