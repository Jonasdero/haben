import { describe, expect, it } from "vitest";
import { literalSpans, parseTextFormatting } from "./text-format.ts";

/** Die kürzeste von drei Messungen: Last auf dem Rechner und das erste Übersetzen machen eine Messung nur länger */
const elapsed = (f: () => unknown) =>
  Math.min(
    ...[1, 2, 3].map(() => {
      const start = performance.now();
      f();
      return performance.now() - start;
    }),
  );
const fill = (unit: string, length: number) => unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
const LONG = 100_000;

// Wer jedes Wort einmal liest, braucht für jeden Fall unter 50 ms, auch neben den übrigen Tests von packages/core; die Grenze
// lässt Faktor 10 Luft. Wer ein Wort an jeder Stelle bis zu seinem Ende liest, braucht bei diesen Längen mehr als das Doppelte.
describe("Laufzeit bei langen Wörtern", () => {
  it.each([
    ["Satzzeichen in einem Pfad", `/${".".repeat(LONG - 2)}x`, {}],
    ["kurze Auszeichnungen in einem Wort", fill("*a*", LONG), {}],
    ["Pfade, die vor `\\\\*` enden, in einem Wort", fill("b/a\\\\*.*", 3 * LONG), {}],
    ["Backslashes ab Laufwerkswurzel, die Escapes sind", fill("*\\_*.", 3 * LONG), {}],
    ["Escapes über den Trenner hinweg", fill("\\_a\\b|", 3 * LONG), { separator: "|" }],
  ])(
    "%s",
    (_, text, options) => {
      expect(elapsed(() => parseTextFormatting(text, options))).toBeLessThan(500);
    },
    30_000,
  );

  it("Fußzeile mit Trenner", () => {
    const text = fill("|\\_", 2 * LONG);
    expect(elapsed(() => literalSpans(text, { separator: "|" }))).toBeLessThan(500);
  }, 30_000);
});
