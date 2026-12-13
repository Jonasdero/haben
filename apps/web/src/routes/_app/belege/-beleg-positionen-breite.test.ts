import { describe, expect, it } from "vitest";
import { BELEG_EINZEILIG_AB, BELEG_EINZEILIG_AB_MIT_KOST, belegPositionenBreite } from "./-beleg-positionen-tabelle.tsx";

describe("Breitenstufe der Positionen am Beleg (#355)", () => {
  it("steht ohne Kostenstelle ab 760 px in einer Reihe", () => {
    expect(BELEG_EINZEILIG_AB).toBe(760);
    expect(belegPositionenBreite(760, false)).toBe("breit");
    expect(belegPositionenBreite(759, false)).toBe("schmal");
  });
  it("braucht mit Kostenstelle 900 px für eine Reihe", () => {
    expect(BELEG_EINZEILIG_AB_MIT_KOST).toBe(900);
    expect(belegPositionenBreite(899, true)).toBe("schmal");
    expect(belegPositionenBreite(900, true)).toBe("breit");
  });
  it("stellt bis 460 px je Feld eine Reihe, wie im Blatt am Handy", () => {
    expect(belegPositionenBreite(461, false)).toBe("schmal");
    expect(belegPositionenBreite(460, false)).toBe("handy");
    expect(belegPositionenBreite(320, true)).toBe("handy");
  });
});
