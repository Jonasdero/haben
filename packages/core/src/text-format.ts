/** Drei Auszeichnungen für Belegtexte; keine HTML-, Markdown- oder Typst-Auswertung. */
export interface FormattedTextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export type TextStyle = "bold" | "italic" | "underline";
interface Frame {
  marker: string;
  styles: TextStyle[];
  runs: FormattedTextRun[];
}

const emptyStyle = { bold: false, italic: false, underline: false };
const word = /[\p{L}\p{N}/\\]/u;

/** Die gültigen Zeichenpaare; drei Unterstriche, weil `_` und `__` direkt nebeneinander nicht trennbar wären. */
export const TEXT_MARKERS: Readonly<Record<string, readonly TextStyle[]>> = {
  "*": ["bold"],
  "**": ["bold"],
  _: ["italic"],
  __: ["underline"],
  ___: ["italic", "underline"],
};

export function appendTextRun(runs: FormattedTextRun[], run: FormattedTextRun): void {
  if (!run.text) return;
  const last = runs.at(-1);
  if (last && last.bold === run.bold && last.italic === run.italic && last.underline === run.underline) last.text += run.text;
  else runs.push({ ...run });
}

function literal(frame: Frame, text: string): void {
  appendTextRun(frame.runs, { text, ...emptyStyle });
}

function canOpen(text: string, at: number, size: number): boolean {
  const before = text[at - 1];
  const after = text[at + size];
  const inFilename = before === "." && /[\p{L}\p{N}]/u.test(text[at - 2] ?? "");
  return !inFilename && (!before || !word.test(before)) && !!after && !/\s/.test(after) && after !== text[at];
}

function canClose(text: string, at: number, size: number): boolean {
  const before = text[at - 1];
  const after = text[at + size];
  const extension = after === "." && /[\p{L}\p{N}]/u.test(text[at + size + 1] ?? "");
  return !extension && !!before && !/\s/.test(before) && (!after || !word.test(after));
}

/** `___:___` ist eine Linie zum Ausfüllen: Nur um mehr als Satzzeichen ist `___` eine Auszeichnung. */
function hasContent(frame: Frame): boolean {
  return frame.marker !== "___" || frame.runs.some((run) => /[^\s\p{P}]/u.test(run.text));
}

/** Eine nicht geschlossene Auszeichnung verliert weder ihr Zeichen noch ihren Text. */
function dissolve(frames: Frame[]): void {
  const frame = frames.pop()!;
  const parent = frames.at(-1)!;
  literal(parent, frame.marker);
  for (const run of frame.runs) appendTextRun(parent.runs, run);
}

function close(frames: Frame[]): void {
  const frame = frames.pop()!;
  const parent = frames.at(-1)!;
  const styles = Object.fromEntries(frame.styles.map((style) => [style, true]));
  for (const run of frame.runs) appendTextRun(parent.runs, { ...run, ...styles });
}

/** Zeichen einer Listenzeile am Zeilenanfang (#1977): `- `, `* ` oder `<Nummer>. ` */
export const LIST_MARKER = /^(?:([-*])|(\d+)\.) +/;
/** Listenzeile in Belegtexten (parseTextBlocks): das Zeichen und dahinter Text */
export const LIST_LINE = new RegExp(`${LIST_MARKER.source}(?=\\S)`);

/** Öffnende Klammern und Anführungszeichen vor einem Pfad oder einem Bereich in Backticks */
const OPENING = /^[([{„“‚‘"'«‹]*/u;
const ALNUM = /[\p{L}\p{N}]/u;

/**
 * Text in Backticks (#2102): bis zum nächsten Backtick derselben Zeile, nicht leer, und wie die Zeichenpaare nur an
 * Wortgrenzen, damit `Rock`n`Roll` und `geht`s` bleiben, wie sie getippt sind. Das Ende hinter dem schließenden
 * Backtick oder -1.
 */
function literalSpanEnd(text: string, at: number): number {
  if (text[at] !== "`" || ALNUM.test(text[at - 1] ?? "")) return -1;
  const close = text.indexOf("`", at + 1);
  if (close <= at + 1 || text.slice(at + 1, close).includes("\n") || ALNUM.test(text[close + 1] ?? "")) return -1;
  return close + 1;
}

/** `\\` vor `*`, `_` oder `|` ist immer ein Rückstrich (#2102), auch in einem Wort, das die Pfad-Erkennung sonst wörtlich nähme */
const ESCAPED_BACKSLASH = /\\\\[*_|]/;

/** Derselbe Ausdruck, der am Trenner endet wie an einem Leerzeichen */
const withSeparator = (pattern: RegExp, separator: string): RegExp =>
  new RegExp(pattern.source.replaceAll("[^\\s", `[^\\s${separator.replace(/[\\\]^-]/g, "\\$&")}`), pattern.flags);

/** Ein Wort reicht bis zum Leerraum, mit Trenner auch bis zu ihm (withSeparator) */
const TO_WORD_END = /^[^\s]*/u;
/** Erstes Zeichen eines Pfads, der nicht mit `/` oder `\\` beginnt */
const PATH_START = /^[^\s*_\\/([{„“‚‘"'«‹]/u;
/** Bis zum ersten `/` oder `\` im Wort */
const PATH_SEGMENT = /^[^\s\\/]*/u;
/** Bis zum ersten `\` im Wort, für einen einzelnen Backslash ab Laufwerkswurzel */
const ROOT_SEGMENT = /^[^\s\\]*/u;
/** `\_wörtlich\_`: ein Paar von Escapes, kein Pfad ab Laufwerkswurzel */
const ESCAPE_PAIR = /^\\([*_`])[^\s]*?\\\1/;
/** Satzzeichen am Ende eines Pfads */
const PUNCTUATION = /[.,;:!?)}\]“”"'’‘»›]/u;

/**
 * Merkt sich, wo eine Suche ab `from` endete: Ab jeder Stelle bis dorthin endet sie genauso. Der Parser fragt in einem
 * Wort an jeder Stelle nach einem Pfad, an der eine Auszeichnung beginnt (`*a**a*…`), und nur vorwärts; so liest er das
 * Wort einmal statt bei jeder Frage bis zu seinem Ende.
 */
function remembered(find: (from: number) => number): (from: number) => number {
  // let: die zuletzt gelesene Strecke (anfangs leer); jede Suche, die in ihr beginnt, endet an ihrem Ende
  let [start, end] = [1, 0];
  return (from) => {
    if (from < start || from > end) [start, end] = [from, find(from)];
    return end;
  };
}

/**
 * Pfade und URLs bleiben wörtlich (parseTextFormatting): das Ende des Pfads ab `at` hinter `lead` öffnenden Klammern und
 * Anführungszeichen, `at`, wenn dort keiner beginnt. Ein Pfad reicht bis zum Wortende, endet aber vor `\\*`, `\\_` oder
 * `\\|`; beginnt er damit, ist er keiner.
 */
function pathEnds(text: string, stops: string | undefined): (at: number, lead: number) => number {
  const pattern = (regex: RegExp) => (stops ? withSeparator(regex, stops) : regex);
  const [pathStart, rootSegment] = [pattern(PATH_START), pattern(ROOT_SEGMENT)];
  const runEnd = (regex: RegExp) => (from: number) => from + regex.exec(text.slice(from))![0].length;
  const [wordEnd, segmentEnd] = [remembered(runEnd(pattern(TO_WORD_END))), remembered(runEnd(pattern(PATH_SEGMENT)))];
  const nextEscape = remembered((from) => {
    const found = text.slice(from).search(ESCAPED_BACKSLASH);
    return found < 0 ? text.length : from + found;
  });
  /** Wo der Pfad hinter seinem Anfang bis zum Wortende weiterläuft, sonst -1 */
  const head = (at: number, lead: number): number => {
    const first = at + lead;
    // Hinter öffnender Klammer oder Anführungszeichen beginnt ein Pfad nie mit einem Formatierungszeichen: (*01/2026*)
    // ist fett. `\*` ist ein Escape, kein Trenner, denn `*` ist in Windows-Namen unzulässig.
    if (pathStart.test(text[first] ?? "")) {
      const slash = segmentEnd(first + 1);
      return text[slash] === "/" || (text[slash] === "\\" && text[slash + 1] !== "*") ? slash + 1 : -1;
    }
    if (text[first] === "/") return first + 1;
    if (text.startsWith("\\\\", first)) return first + 2;
    // Einzelner Backslash ab Laufwerkswurzel: ein weiterer Trenner macht den Pfad erkennbar. Explizite Paare wie
    // \_wörtlich\_ bleiben dagegen Escapes.
    // `\\` am Anfang ist oben schon ein Pfad: Der nächste `\` steht nie direkt hinter `at`
    if (text[at] !== "\\") return -1;
    const backslash = runEnd(rootSegment)(at + 1);
    return text[backslash] === "\\" && !ESCAPE_PAIR.test(text.slice(at)) ? backslash + 1 : -1;
  };
  return (at, lead) => {
    const after = head(at, lead);
    if (after < 0) return at;
    const end = wordEnd(after);
    // `\\*` zählt nur, wenn alle drei Zeichen im Wort stehen
    const cut = nextEscape(at);
    return cut + 3 > end ? end : cut;
  };
}

/** Wo die Satzzeichen am Ende von `text.slice(from, to)` beginnen; von hinten gelesen, ein Ausdruck mit `$` probierte jede Stelle als Anfang */
function punctuationStart(text: string, from: number, to: number): number {
  // let: die Stelle, die von hinten über die Satzzeichen läuft
  let start = to;
  while (start > from && PUNCTUATION.test(text[start - 1]!)) start--;
  return start;
}

interface ParseOptions {
  /** Trenner, der wie ein Leerzeichen ein Wort beendet (Fußzeile mit bündigen Werten) */
  separator?: string;
  /** Ersatz für den Trenner in Backticks: Dort ist er Text, die Fußzeile setzt ihn nach dem Trennen zurück */
  literalSeparator?: string;
}

/**
 * *fett* (auch **fett**), _kursiv_, __unterstrichen__ und ___beides___. Nur Zeichenpaare an Wortgrenzen
 * zählen; Dateinamen, Pfade, Text in Backticks und nicht geschlossene Zeichen bleiben lesbar erhalten.
 */
export function parseTextFormatting(text: string, options: ParseOptions = {}): FormattedTextRun[] {
  return scanText(text, options).runs;
}

/** Die Bereiche in Backticks, samt Backticks, so wie parseTextFormatting sie liest; für die Knöpfe F/K/U und die Fußzeile */
export function literalSpans(text: string, { separator }: Pick<ParseOptions, "separator"> = {}): [start: number, end: number][] {
  return scanText(text, { separator }).spans;
}

/**
 * Wo ein wörtlicher Pfad endet: Äußere Auszeichnungen dürfen den ganzen Pfad umschließen. Ihre Schlusszeichen gehören
 * zum Parser, Zeichen im Pfad bleiben wörtlich.
 */
function literalPathEnd(text: string, at: number, end: number, frames: readonly Frame[]): number {
  const beforePunctuation = punctuationStart(text, at, end);
  // Von außen nach innen: Das Schlusszeichen der äußersten Auszeichnung steht am weitesten hinten. Nur Schlusszeichen
  // im Pfad zählen: Vor ihm stehen schon gelesene, die Stelle liefe zurück
  const boundary = frames.slice(1).reduce((limit, open) => {
    const closer = limit - open.marker.length;
    return closer > at && text.startsWith(open.marker, closer) && canClose(text, closer, open.marker.length) ? closer : limit;
  }, beforePunctuation);
  return boundary < beforePunctuation ? boundary : end;
}

function scanText(text: string, { separator, literalSeparator }: ParseOptions): { runs: FormattedTextRun[]; spans: [number, number][] } {
  // Ein Trenner (die Fußzeile mit bündigen Werten trennt an `|`) beendet ein Wort wie ein Leerzeichen: `Web:|*https://…*` ist fett
  // Der Ersatz für `\|` (Fußzeile) beendet ein Wort wie der Trenner, sonst läse der Parser Bereiche anders als literalSpans
  const stops = separator ? separator + (literalSeparator ?? "") : undefined;
  const pathEnd = pathEnds(text, stops);
  const wordStart = (before: string) => /\s/.test(before) || (stops !== undefined && before !== "" && stops.includes(before));
  const frames: Frame[] = [{ marker: "", styles: [], runs: [] }];
  const spans: [number, number][] = [];
  // `let` mit Absicht (#2906): die Stelle des Parsers, die je Schritt um ein Zeichen, ein Paar, einen Pfad oder einen Bereich
  // vorrückt. Als Rekursion wäre sie so tief, wie der Text lang ist; die Schleife hält den viel genutzten Parser flach.
  let at = 0;
  while (at < text.length) {
    const frame = frames.at(-1)!;
    // `\- ` und `\1. ` am Zeilenanfang: Die Zeile bleibt wörtlich, ohne den Rückstrich (keine Liste in parseTextBlocks)
    if (text[at] === "\\" && (at === 0 || text[at - 1] === "\n") && LIST_LINE.test(text.slice(at + 1))) {
      // Das Zeichen dahinter gleich wörtlich: Ein `*` schlösse sonst eine offene Auszeichnung
      literal(frame, text[at + 1]!);
      at += 2;
      continue;
    }
    // Text in Backticks bleibt wörtlich, ohne die Backticks: keine Auszeichnung, keine Escapes, keine Pfad-Erkennung
    const spanEnd = literalSpanEnd(text, at);
    if (spanEnd > 0) {
      const content = text.slice(at + 1, spanEnd - 1);
      literal(frame, separator && literalSeparator ? content.replaceAll(separator, literalSeparator) : content);
      spans.push([at, spanEnd]);
      at = spanEnd;
      continue;
    }
    // Pfade und URLs sind häufige Bestandteile von IT-Angeboten und bleiben wörtlich.
    if (frame.runs.length === 0 || wordStart(text[at - 1] ?? "")) {
      const rest = text.slice(at);
      // `(`x`)`: Klammer und Anführungszeichen vor einem Bereich in Backticks gehören zu keinem Pfad
      const lead = OPENING.exec(rest)![0].length;
      if (lead > 0 && literalSpanEnd(text, at + lead) > 0) {
        literal(frame, rest.slice(0, lead));
        at += lead;
        continue;
      }
      const pathLimit = pathEnd(at, lead);
      if (pathLimit > at) {
        const end = literalPathEnd(text, at, pathLimit, frames);
        literal(frame, text.slice(at, end));
        at = end;
        continue;
      }
    }
    const char = text[at]!;
    if (char === "\\" && /[*_\\`]/.test(text[at + 1] ?? "")) {
      literal(frame, text[at + 1]!);
      at += 2;
      continue;
    }
    if (char !== "*" && char !== "_") {
      literal(frame, char);
      at++;
      continue;
    }
    if (frame.marker && text.startsWith(frame.marker, at) && canClose(text, at, frame.marker.length)) {
      at += frame.marker.length;
      if (hasContent(frame)) close(frames);
      else {
        dissolve(frames);
        literal(frames.at(-1)!, frame.marker);
      }
      continue;
    }
    const marker = /^(?:\*+|_+)/.exec(text.slice(at))![0];
    if (TEXT_MARKERS[marker] && canOpen(text, at, marker.length) && !frames.some((f) => f.marker === marker)) {
      frames.push({ marker, styles: [...TEXT_MARKERS[marker]], runs: [] });
    } else literal(frame, marker);
    at += marker.length;
  }
  while (frames.length > 1) dissolve(frames);
  return { runs: frames[0]!.runs, spans };
}

/** Inhalt für E-Rechnungs-XML; Formatierungszeichen werden dort nicht mitgegeben. */
export function plainFormattedText(text: string): string {
  return parseTextFormatting(text)
    .map((run) => run.text)
    .join("");
}
