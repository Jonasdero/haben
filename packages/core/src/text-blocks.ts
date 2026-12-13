import { appendTextRun, type FormattedTextRun, LIST_LINE, parseTextFormatting } from "./text-format.ts";
import { listBlocks } from "./reihenfolge.ts";
import { runsBetween } from "./text-runs.ts";

/** Ein Punkt einer Liste: das fertige Zeichen (• oder die getippte Nummer mit Punkt) und der Text dahinter */
export interface TextListItem {
  marker: string;
  runs: FormattedTextRun[];
}

/** Absatz (Zeilen und Leerzeilen wie getippt) oder Liste aus aufeinanderfolgenden Listenzeilen einer Art */
export type TextBlock = { kind: "paragraph"; runs: FormattedTextRun[] } | { kind: "list"; ordered: boolean; items: TextListItem[] };

/** Abschnitte je Zeile; der Umbruch bleibt am Ende seiner Zeile, mit der Auszeichnung, in der er steht */
function lineRuns(runs: readonly FormattedTextRun[]): FormattedTextRun[][] {
  const lines: FormattedTextRun[][] = [[]];
  for (const run of runs) {
    for (const part of run.text.split(/(?<=\n)/)) {
      appendTextRun(lines.at(-1)!, { ...run, text: part });
      if (part.endsWith("\n")) lines.push([]);
    }
  }
  return lines;
}

/** Abschnitte ohne die ersten `from` Zeichen und ohne einen Umbruch am Ende */
function sliceRuns(runs: readonly FormattedTextRun[], from: number): FormattedTextRun[] {
  const result = runsBetween(runs, from, Number.POSITIVE_INFINITY);
  const last = result.at(-1);
  if (last?.text.endsWith("\n")) {
    last.text = last.text.slice(0, -1);
    if (!last.text) result.pop();
  }
  return result;
}

/** Art einer Zeile: nummerierte Listenzeile, Aufzählung oder Text */
function lineKind(line: string): "ordered" | "bullet" | "paragraph" {
  const match = LIST_LINE.exec(line);
  if (!match) return "paragraph";
  return match[2] === undefined ? "bullet" : "ordered";
}

/** Block aus aufeinanderfolgenden Zeilen einer Art: `raw` ihr Text, `rows` ihre Abschnitte samt Umbruch */
function textBlock(raw: readonly string[], rows: readonly FormattedTextRun[][]): TextBlock {
  const kind = lineKind(raw[0]!);
  if (kind === "paragraph") return { kind: "paragraph", runs: sliceRuns(rows.flat(), 0) };
  const items = raw.map((line, i) => {
    const match = LIST_LINE.exec(line)!;
    return { marker: kind === "ordered" ? `${match[2]}.` : "•", runs: sliceRuns(rows[i]!, match[0].length) };
  });
  return { kind: "list", ordered: kind === "ordered", items };
}

/**
 * Belegtext in Absätze und Listen (#1977): `- ` und `* ` am Zeilenanfang ergeben eine Aufzählung, `1. ` eine nummerierte
 * Liste mit der getippten Nummer. Ein Wechsel der Art oder eine andere Zeile beendet die Liste. Die Auszeichnung liest
 * parseTextFormatting einmal über den ganzen Text, wie für das XML; sie reicht also wie bisher über Zeilen, auch über die
 * Grenze zwischen Absatz und Liste. Das Zeichen eines Punkts ist dort Text (am Zeilenanfang öffnet nichts) und fällt
 * weg. Zwischen zwei Blöcken steht ein Zeilenumbruch; Leerzeilen bleiben im Absatz.
 */
export function parseTextBlocks(text: string): TextBlock[] {
  if (!text) return [];
  const runs = parseTextFormatting(text);
  const raw = text.split("\n");
  // Ohne Liste genau die Abschnitte wie bisher
  if (!raw.some((line) => LIST_LINE.test(line))) return [{ kind: "paragraph", runs }];
  const lines = lineRuns(runs);
  // Aufeinanderfolgende Zeilen einer Art bilden einen Block; Leerzeilen bleiben im Absatz
  return listBlocks(raw.length, (i) => lineKind(raw[i]!) === lineKind(raw[i - 1]!)).map(({ start, length }) =>
    textBlock(raw.slice(start, start + length), lines.slice(start, start + length)),
  );
}
