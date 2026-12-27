import { describe, expect, it } from "vitest";
import { BLOCK, inBloecken } from "./in-bloecken.ts";

describe("inBloecken", () => {
  it.each([0, 1, BLOCK - 1, BLOCK, BLOCK + 1, 2 * BLOCK, 2 * BLOCK + 1])("lädt %i Kennungen je einmal und in ihrer Reihenfolge", async (anzahl) => {
    const ids = Array.from({ length: anzahl }, (_, i) => String(i));
    const groessen: number[] = [];
    const geladen = await inBloecken(ids, async (block) => {
      groessen.push(block.length);
      return block;
    });
    expect(geladen).toEqual(ids);
    expect(groessen).toHaveLength(Math.ceil(anzahl / BLOCK));
    expect(Math.max(0, ...groessen)).toBeLessThanOrEqual(BLOCK);
  });

  it("nimmt eine eigene Blockgröße und Werte jeder Art, auch ohne Ergebnis", async () => {
    const bloecke: { nr: number }[][] = [];
    const zeilen = Array.from({ length: 5 }, (_, nr) => ({ nr }));
    const ergebnis = await inBloecken(
      zeilen,
      async (block) => {
        bloecke.push(block);
        return [];
      },
      2,
    );
    expect(ergebnis).toEqual([]);
    expect(bloecke).toEqual([zeilen.slice(0, 2), zeilen.slice(2, 4), zeilen.slice(4)]);
  });
});
