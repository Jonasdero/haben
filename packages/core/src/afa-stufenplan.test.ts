import { describe, expect, it } from "vitest";
import { depreciationSchedule } from "./afa.ts";
import { stepSchedule } from "./afa-stufenplan.ts";

describe("stepSchedule", () => {
  it("ohne Prüfung der Eingaben: Abgang vor dem ersten Monat, keine AfA, alles als Restbuchwert", () => {
    // depreciationSchedule lehnt den Abgang vorher ab (assetIssues); stepSchedule selbst schreibt dann nichts ab
    const asset = {
      acquisitionDate: "2026-03-01",
      cost: 100_000,
      method: "degressiv" as const,
      usefulLifeMonths: 60,
      degressiveRate: 3000,
      disposalDate: "2026-01-31",
    };
    expect(stepSchedule(asset, undefined, depreciationSchedule)).toEqual([
      { year: 2026, opening: 0, addition: 100_000, depreciation: 0, disposal: 100_000, closing: 0 },
    ]);
  });
});
