import { describe, expect, it } from "vitest";
import { freieZeile, freieZeilenFehler, freieZeilenInput } from "./-freie-positionen.tsx";

/* Positionen des freien Lieferscheins (#390): Menge über 0 schon im Browser, sonst fiele die Position beim Festschreiben still weg */

describe("freieZeilenFehler", () => {
  it("verlangt Bezeichnung und eine Menge über 0, nimmt 0,5", () => {
    const lines = [
      { ...freieZeile(), description: "Messgerät MX-200", quantity: "0" },
      { ...freieZeile(), description: "  ", quantity: "0,5" },
      { ...freieZeile(), description: "Kabel", quantity: "abc" },
    ];
    const fehler = freieZeilenFehler(lines);
    expect(fehler.m0).toMatch(/über 0/);
    expect(fehler.b0).toBeNull();
    expect(fehler.b1).toMatch(/Trag ein/);
    expect(fehler.m1).toBeNull();
    expect(fehler.m2).toMatch(/über 0/);
    expect(freieZeilenInput([lines[1]!])[0]).toMatchObject({ description: "", quantity: 500 });
  });
});
