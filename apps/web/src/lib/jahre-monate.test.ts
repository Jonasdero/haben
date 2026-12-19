import { describe, expect, it } from "vitest";
import { monateImJahr } from "./jahre.ts";

describe("monateImJahr", () => {
  it("Kalenderjahr: Januar bis Dezember ohne Jahreszahl im Namen", () => {
    const monate = monateImJahr(2026, 1);
    expect(monate.map((m) => m.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(monate[0]).toMatchObject({ name: "Januar", titel: "Januar 2026" });
  });

  it("Wirtschaftsjahr ab Oktober (#2881): Oktober 2025 bis September 2026", () => {
    const monate = monateImJahr(2026, 10);
    expect(monate.map((m) => m.index)).toEqual([9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(monate.map((m) => m.name).filter((_, i) => i === 0 || i === 2 || i === 3 || i === 11)).toEqual([
      "Oktober 2025",
      "Dezember 2025",
      "Januar 2026",
      "September 2026",
    ]);
  });
});
