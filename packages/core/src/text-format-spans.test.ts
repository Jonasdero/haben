import { describe, expect, it } from "vitest";
import { toggleTextStyle } from "./text-format-edit.ts";
import { withSpansMasked } from "./text-format-spans.ts";

/**
 * So steht `ab` im ausgeblendeten Text: Backticks und Inhalt als Platzhalter gleicher Länge (#2102). Die Platzhalter wie im
 * Modul: U+E001 für den Rand, U+A66E für den Inhalt, U+E002 für einen Backtick ohne Gegenstück
 */
const AB_MASKED = "\uE001\uA66E\uA66E\uE001";

describe("Bereiche in Backticks ausblenden (#2102)", () => {
  it("ändert nichts, wenn ein Text mit Bereich schon ein Zeichen enthält, das sonst als Platzhalter steht", () => {
    expect(toggleTextStyle("`a` Wort x", 4, 8, "bold")?.text).toBe("`a` *Wort* x");
    expect(toggleTextStyle("`a` Wort \uA66E", 4, 8, "bold")).toBeNull();
    expect(toggleTextStyle("`a` Wort \uE001", 4, 8, "bold")).toBeNull();
    expect(toggleTextStyle("`a` Wort \uE002", 4, 8, "bold")).toBeNull();
  });

  it("setzt den Bereich zurück, wenn der ausgeblendete Text ihn unverändert enthält", () => {
    const edit = withSpansMasked("x `ab` y", (masked) => {
      expect(masked).toBe(`x ${AB_MASKED} y`);
      return { text: masked.replace(" y", " *y*"), start: 8, end: 9 };
    });
    expect(edit).toEqual({ text: "x `ab` *y*", start: 8, end: 9 });
  });

  it("ändert nichts, wenn der Bereich im ausgeblendeten Ergebnis fehlt, doppelt, kürzer oder geteilt steht", () => {
    const mit = (text: string) => withSpansMasked("x `ab` y", () => ({ text, start: 0, end: 0 }));
    expect(mit("x  y")).toBeNull();
    expect(mit(`x ${AB_MASKED}${AB_MASKED} y`)).toBeNull();
    expect(mit("x \uE001\uA66E\uE001 y")).toBeNull();
    expect(mit(`x ${AB_MASKED} y\uA66E`)).toBeNull();
  });
});
