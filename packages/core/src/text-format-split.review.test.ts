// TDD-Review #2966, Runde 4: Erweitern in splitEnclosing (text-format-edit.ts), nach dem Zurückdrehen wieder mit while
import { describe, expect, it } from "vitest";
import { fillPlaceholders } from "./recurring.ts";
import type { TextStyle } from "./text-format.ts";
import { toggleTextStyle } from "./text-format-edit.ts";

/** Schreibweise wie in text-format-edit.test.ts: [ und ] markieren die Auswahl */
const toggle = (mitKlammern: string, style: TextStyle) => {
  const start = mitKlammern.indexOf("[");
  const end = mitKlammern.indexOf("]") - 1;
  return toggleTextStyle(mitKlammern.replace("[", "").replace("]", ""), start, end, style)?.text ?? null;
};

describe("Auszeichnung um ein Wort mit Satzzeichen teilen (TDD-Review #2966, Runde 4)", () => {
  it("nimmt Satzzeichen links und rechts vom Wort aus der Auszeichnung", () => {
    // Fett endet vor der Klammer und beginnt nach ihr wieder; ohne die Klammer links ginge es nicht
    expect(toggle("*eins ([zwei]) drei*", "bold")).toBe("*eins* (zwei) *drei*");
    expect(toggle("_eins „[zwei]“ drei_", "italic")).toBe("_eins_ „zwei“ _drei_");
  });

  it("erweitert ab den Zeichen um die Auswahl, nicht ab der Auswahl selbst", () => {
    // `_zwei_` ist eine eigene Schicht um die Auswahl: Die Klammern davor und danach kommen trotzdem mit heraus
    expect(toggle("*eins (_[zwei]_) drei*", "bold")).toBe("*eins* (_zwei_) *drei*");
  });

  it("nimmt das Satzzeichen vor einem Platzhalter mit, aber nicht dessen Klammer", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    const text = toggle("*eins [zwei]-{jahr} drei*", "bold");
    expect(text).toBe("*eins* zwei-*{jahr} drei*");
    expect(fillPlaceholders(text!, november)).toBe("*eins* zwei-*2026 drei*");
  });
});
