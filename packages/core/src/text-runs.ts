import { appendTextRun, type FormattedTextRun } from "./text-format.ts";

/** Die Abschnitte zwischen zwei Stellen des gelesenen Texts, mit ihrer Auszeichnung; gleich ausgezeichnete Nachbarn in einem */
export function runsBetween(runs: readonly FormattedTextRun[], from: number, to: number): FormattedTextRun[] {
  const result: FormattedTextRun[] = [];
  // let: Cursor im gelesenen Text, an dem der Abschnitt beginnt (Länge aller davor)
  let start = 0;
  for (const run of runs) {
    appendTextRun(result, { ...run, text: run.text.slice(Math.max(from - start, 0), Math.max(to - start, 0)) });
    start += run.text.length;
  }
  return result;
}
