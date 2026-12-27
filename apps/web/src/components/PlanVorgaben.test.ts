import { describe, expect, it } from "vitest";
import { reglerEingabe } from "./PlanVorgaben.tsx";

describe("Regler der Planung (#1611)", () => {
  it("liest Prozent mit Komma und Vorzeichen, leer heißt keine Veränderung", () => {
    for (const [text, regler] of [
      ["5", 500],
      ["+5", 500],
      ["2,5", 250],
      ["-10", -1_000],
      ["−10", -1_000],
      ["", 0],
      ["-100", -10_000],
      ["1000", 100_000],
    ] as const)
      expect(reglerEingabe(text), text).toEqual({ regler, fehler: null });
  });

  it("weist ab, was sich nicht speichern ließe", () => {
    for (const text of ["-100,01", "1000,01", "viel"]) expect(reglerEingabe(text).fehler, text).toMatch(/−100 bis 1000/);
  });
});
