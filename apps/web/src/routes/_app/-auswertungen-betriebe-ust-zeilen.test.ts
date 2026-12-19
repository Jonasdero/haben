import { JOURNAL_KENNZAHLEN, leereJournalKennzahlen } from "@haben/core";
import { describe, expect, it } from "vitest";
import { belegteZeilen, ZEILEN } from "./-auswertungen-betriebe-ust-zeilen.ts";

describe("Kennzahlen je Betrieb (#484)", () => {
  it("zeigt jede Kennzahl des Journals in einer Zeile, auch Kz 87", () => {
    const gezeigt = new Set(ZEILEN.flatMap((z) => [z.bemessung, z.steuer]));
    expect(JOURNAL_KENNZAHLEN.filter((f) => !gezeigt.has(f))).toEqual([]);
  });

  it("nennt Kz 87 nur, wenn die Gruppe Umsätze zu 0 % nach § 12 Abs. 3 UStG hat", () => {
    expect(belegteZeilen(leereJournalKennzahlen())).toEqual([]);
    expect(belegteZeilen({ ...leereJournalKennzahlen(), kz87: 10_000 }).map((z) => z.kz)).toEqual(["87"]);
  });
});
