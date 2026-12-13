import { describe, expect, it } from "vitest";
import { inPaketen, JE_AUFRUF } from "./in-paketen.ts";

describe("inPaketen", () => {
  it("teilt 450 wartende Einträge auf drei Aufrufe zu höchstens 200 auf, das Ergebnis in der Reihenfolge der Einträge", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `id-${i}`);
    const aufrufe: string[][] = [];
    const ergebnis = await inPaketen(ids, async (teil) => {
      aufrufe.push(teil);
      return teil.map((id) => ({ id }));
    });
    expect(aufrufe.map((a) => a.length)).toEqual([JE_AUFRUF, JE_AUFRUF, 50]);
    expect(ergebnis.map((e) => e.id)).toEqual(ids);
  });

  it("ohne Einträge kein Aufruf", async () => {
    let aufrufe = 0;
    expect(await inPaketen([], async () => [++aufrufe])).toEqual([]);
    expect(aufrufe).toBe(0);
  });
});
