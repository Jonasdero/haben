import type { TextEdit } from "./text-format-edit.ts";
import { literalSpans, plainFormattedText } from "./text-format.ts";

/** Steht für den Inhalt eines Bereichs in Backticks (#2102): ein Buchstabe, den niemand tippt; so ist der Bereich ein Wort */
const SPAN_CONTENT = "\uA66E";
/**
 * Steht für die Backticks eines Bereichs: ein Zeichen aus dem privaten Bereich, für den Parser ein Satzzeichen wie der
 * Backtick, für die Knöpfe Teil des Worts (`joinsWord`). Anders als den Backtick liest der Parser es mit, so stehen Nachbarn
 * wie im echten Text.
 */
const SPAN_EDGE = "\uE001";

/** Platzhalter eines Backticks im ausgeblendeten Text: Er gehört für die Knöpfe zum Wort; ein gewöhnliches U+E001 nicht */
export const maskedSpanEdge = (text: string, at: number): boolean => text[at] === SPAN_EDGE && (text[at - 1] === SPAN_CONTENT || text[at + 1] === SPAN_CONTENT);

const MASKED_SPAN = new RegExp(`${SPAN_EDGE}${SPAN_CONTENT}+${SPAN_EDGE}`, "g");
/** Steht für einen Backtick ohne Gegenstück: für Parser und Knöpfe ein Satzzeichen wie er, aber ohne Paar über einen ausgeblendeten Bereich hinweg */
const LONE_TICK = "\uE002";
const withLoneTicks = (part: string) => part.replace(/(?<!\\)`/g, LONE_TICK);

/** Jeder Bereich in Backticks und jeder einzelne Backtick als Platzhalter gleicher Länge; null, wenn ein Text mit Bereich die Platzhalter schon enthält */
function maskSpans(text: string): { masked: string; contents: string[] } | null {
  const spans = literalSpans(text);
  if (spans.length === 0) return { masked: text, contents: [] };
  if (text.includes(SPAN_CONTENT) || text.includes(SPAN_EDGE) || text.includes(LONE_TICK)) return null;
  const contents: string[] = [];
  let masked = "";
  let from = 0;
  for (const [start, end] of spans) {
    contents.push(text.slice(start + 1, end - 1));
    masked += withLoneTicks(text.slice(from, start)) + SPAN_EDGE + SPAN_CONTENT.repeat(end - start - 2) + SPAN_EDGE;
    from = end;
  }
  return { masked: masked + withLoneTicks(text.slice(from)), contents };
}

/** Setzt die Bereiche der Reihe nach wieder ein, im gelesenen Text ohne Backticks, und die einzelnen Backticks; null, wenn einer fehlt, geteilt oder anders lang ist */
function unmaskSpans(text: string, contents: readonly string[], tick = "`"): string | null {
  const masks = text.match(MASKED_SPAN) ?? [];
  if (masks.length !== contents.length || masks.some((masked, index) => contents[index]!.length !== masked.length - 2)) return null;
  // Zwischen den Platzhaltern steht der übrige Text, in derselben Reihenfolge, wie match sie findet
  const [first, ...gaps] = text.split(MASKED_SPAN);
  const restored = first + gaps.map((gap, index) => `${tick}${contents[index]}${tick}${gap}`).join("");
  return restored.includes(SPAN_CONTENT) ? null : restored.replaceAll(LONE_TICK, "`");
}

/**
 * Die Knöpfe F/K/U lassen Bereiche in Backticks unberührt (#2102): `toggle` sieht sie nur als Platzhalter gleicher Länge,
 * ihre Regeln greifen so auf kein Zeichen darin. Danach kommen die Bereiche zurück, die Auswahl bleibt, wo sie ist.
 */
export function withSpansMasked(text: string, toggle: (masked: string) => TextEdit | null): TextEdit | null {
  const mask = maskSpans(text);
  // Ohne Bereich bleibt alles wie ohne Ausblenden, auch mit Zeichen, die sonst als Platzhalter stehen. Nur macht ein Knopf aus
  // zwei Backticks keinen Bereich: Ein leeres Paar dazwischen (`**`) stünde sonst wörtlich auf dem Beleg
  if (mask?.contents.length === 0) {
    const edit = toggle(text);
    return edit && literalSpans(edit.text).length === 0 ? edit : null;
  }
  // Liest der Parser den ausgeblendeten Text anders als den echten (etwa einen Pfad, der hinter dem Platzhalter weiterläuft, wo
  // der Bereich das Wort beendet), ändert der Knopf nichts
  if (!mask || unmaskSpans(plainFormattedText(mask.masked), mask.contents, "") !== plainFormattedText(text)) return null;
  const edit = toggle(mask.masked);
  if (!edit) return null;
  const restored = unmaskSpans(edit.text, mask.contents);
  // Der Parser entscheidet: Liest er im echten Text etwas anderes als im ausgeblendeten, ändert der Knopf nichts
  return restored !== null && plainFormattedText(restored) === unmaskSpans(plainFormattedText(edit.text), mask.contents, "")
    ? { ...edit, text: restored }
    : null;
}
