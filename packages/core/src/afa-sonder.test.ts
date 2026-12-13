import { describe, expect, it } from "vitest";
import { depreciationSchedule } from "./afa.ts";
import { specialDepreciationIssues } from "./afa-sonder.ts";

describe("Sonder-AfA nach § 7g EStG", () => {
  const amounts = [
    { year: 2024, amount: 150_000 },
    { year: 2028, amount: 250_000 },
  ];

  it("erlaubt bis zu 40 Prozent verteilt über fünf Wirtschaftsjahre", () => {
    expect(specialDepreciationIssues("2024-12-31", 1_000_000, amounts)).toEqual([]);
  });

  it("wendet für Anschaffungen vor 2024 die Grenze von 20 Prozent an", () => {
    expect(specialDepreciationIssues("2023-12-31", 1_000_000, [{ year: 2024, amount: 200_001 }])).toHaveLength(1);
  });

  it("lehnt Beträge außerhalb des Zeitraums und doppelte Jahre ab", () => {
    expect(specialDepreciationIssues("2024-01-01", 1_000_000, [{ year: 2029, amount: 1 }])).toHaveLength(1);
    expect(specialDepreciationIssues("2024-01-01", 1_000_000, [amounts[0]!, amounts[0]!])).toHaveLength(1);
  });

  it("lehnt negative Beträge und Bruchteile eines Cents ab", () => {
    expect(specialDepreciationIssues("2024-01-01", 1_000_000, [{ year: 2024, amount: -1 }])).toHaveLength(1);
    expect(specialDepreciationIssues("2024-01-01", 1_000_000, [{ year: 2024, amount: 1.5 }])).toHaveLength(1);
  });
});

describe("linearer Plan mit Sonder-AfA", () => {
  const asset = {
    acquisitionDate: "2024-01-01",
    cost: 1_000_000,
    method: "linear" as const,
    usefulLifeMonths: 120,
  };

  it("weist Sonder-AfA getrennt aus und verteilt den Restwert ab Jahr sechs", () => {
    const plan = depreciationSchedule({ ...asset, specialDepreciation: [{ year: 2024, amount: 400_000 }] });
    expect(plan[0]).toMatchObject({ depreciation: 100_000, specialDepreciation: 400_000, closing: 500_000 });
    expect(plan[4]?.closing).toBe(100_000);
    expect(plan[5]).toMatchObject({ depreciation: 20_000, closing: 80_000 });
    expect(plan.at(-1)?.closing).toBe(0);
  });

  it("lehnt eine Sonder-AfA über dem verfügbaren Buchwert ab", () => {
    expect(() => depreciationSchedule({ ...asset, usefulLifeMonths: 12, specialDepreciation: [{ year: 2024, amount: 1 }] })).toThrow("Buchwert");
  });

  const kurz = { ...asset, usefulLifeMonths: 36 };

  it("endet, sobald die Sonder-AfA den Buchwert vor dem Ende der Nutzungsdauer aufgebraucht hat", () => {
    expect(depreciationSchedule({ ...kurz, specialDepreciation: [{ year: 2024, amount: 400_000 }] })).toEqual([
      { year: 2024, opening: 0, addition: 1_000_000, depreciation: 333_333, specialDepreciation: 400_000, disposal: 0, closing: 266_667 },
      { year: 2025, opening: 266_667, addition: 0, depreciation: 266_667, specialDepreciation: 0, disposal: 0, closing: 0 },
    ]);
  });

  it("mit Erinnerungswert: 1 € bleibt bis untilYear stehen, auch nach dem Begünstigungszeitraum", () => {
    const plan = depreciationSchedule({ ...kurz, memoValue: true, specialDepreciation: [{ year: 2024, amount: 400_000 }] }, 2030);
    expect(plan.map((r) => [r.year, r.depreciation, r.specialDepreciation, r.closing])).toEqual([
      [2024, 333_333, 400_000, 266_667],
      [2025, 266_567, 0, 100],
      [2026, 0, 0, 100],
      [2027, 0, 0, 100],
      [2028, 0, 0, 100],
      [2029, 0, undefined, 100],
      [2030, 0, undefined, 100],
    ]);
  });

  it("Abgang im Begünstigungszeitraum: Restbuchwert als Abgang, danach endet der Plan", () => {
    expect(depreciationSchedule({ ...asset, disposalDate: "2026-06-30", specialDepreciation: [{ year: 2024, amount: 400_000 }] })).toEqual([
      { year: 2024, opening: 0, addition: 1_000_000, depreciation: 100_000, specialDepreciation: 400_000, disposal: 0, closing: 500_000 },
      { year: 2025, opening: 500_000, addition: 0, depreciation: 100_000, specialDepreciation: 0, disposal: 0, closing: 400_000 },
      { year: 2026, opening: 400_000, addition: 0, depreciation: 50_000, specialDepreciation: 0, disposal: 350_000, closing: 0 },
    ]);
  });

  it("lehnt eine Sonder-AfA in einem Jahr ab, in dem der Plan schon zu Ende ist", () => {
    const specialDepreciation = [
      { year: 2024, amount: 100_000 },
      { year: 2027, amount: 100_000 },
    ];
    expect(() => depreciationSchedule({ ...kurz, specialDepreciation })).toThrow(
      "Für die Sonder-AfA fehlt im angegebenen Wirtschaftsjahr ein verfügbarer Buchwert",
    );
  });
});

describe("degressiver Plan mit Sonder-AfA", () => {
  it("verteilt Sonder-AfA bei einem vorzeitigen Wechsel erst ab dem sechsten Jahr neu", () => {
    const asset = {
      acquisitionDate: "2025-07-01",
      cost: 1_000_000,
      method: "degressiv" as const,
      usefulLifeMonths: 120,
      degressiveRate: 3000,
      linearFromYear: 2026,
    };
    const regular = depreciationSchedule(asset);
    const plan = depreciationSchedule({ ...asset, specialDepreciation: [{ year: 2025, amount: 200_000 }] });
    expect(plan.slice(1, 5).map((row) => row.depreciation)).toEqual(regular.slice(1, 5).map((row) => row.depreciation));
    expect(plan[5]?.depreciation).toBe(Math.round((plan[5]!.opening * 12) / 66));
  });

  it("berechnet die AfA des Folgejahres vom geminderten Buchwert", () => {
    const plan = depreciationSchedule({
      acquisitionDate: "2025-07-01",
      cost: 1_000_000,
      method: "degressiv",
      usefulLifeMonths: 120,
      degressiveRate: 3000,
      specialDepreciation: [{ year: 2025, amount: 200_000 }],
    });
    expect(plan[0]).toMatchObject({ depreciation: 150_000, specialDepreciation: 200_000, closing: 650_000 });
    expect(plan[1]).toMatchObject({ opening: 650_000, depreciation: 195_000 });
    expect(plan[5]).toMatchObject({ year: 2030, opening: 156_065, depreciation: 28_375 });
    expect(plan[6]?.depreciation).toBe(28_376);
    expect(plan.at(-1)?.closing).toBe(0);
  });

  /** Nutzungsdauer ein Jahr: Der Buchwert ist Ende 2026 aufgebraucht */
  const kurz = { acquisitionDate: "2025-07-01", cost: 1_000_000, method: "degressiv" as const, usefulLifeMonths: 12, degressiveRate: 3000 };

  it("lehnt eine Sonder-AfA über dem verfügbaren Buchwert ab", () => {
    expect(() => depreciationSchedule({ ...kurz, specialDepreciation: [{ year: 2026, amount: 1 }] })).toThrow(
      "Sonder-AfA überschreitet den verfügbaren Buchwert",
    );
  });

  it("lehnt eine Sonder-AfA in einem Jahr ab, in dem der Plan schon zu Ende ist", () => {
    expect(() => depreciationSchedule({ ...kurz, specialDepreciation: [{ year: 2027, amount: 1 }] })).toThrow(
      "Für die Sonder-AfA fehlt im angegebenen Wirtschaftsjahr ein verfügbarer Buchwert",
    );
  });
});

it.each(["2025-12-01", "2026-12-01"])("lehnt Sonder-AfA bei einem frühen Abgang am %s ab", (disposalDate) => {
  expect(() =>
    depreciationSchedule({
      acquisitionDate: "2025-07-01",
      cost: 1_000_000,
      method: "linear",
      usefulLifeMonths: 120,
      disposalDate,
      specialDepreciation: [{ year: 2025, amount: 200_000 }],
    }),
  ).toThrow("Ende des Folgejahres");
});

it("führt eine übernommene Anlage mit der bisherigen Sonder-AfA ab dem Stichtag fort", () => {
  const plan = depreciationSchedule({
    acquisitionDate: "2024-01-01",
    cost: 1_000_000,
    method: "linear",
    usefulLifeMonths: 120,
    opening: { date: "2026-01-01", bookValue: 400_000 },
    specialDepreciation: [{ year: 2024, amount: 400_000 }],
  });
  expect(plan[0]).toMatchObject({ year: 2026, opening: 400_000, addition: 0, depreciation: 100_000, closing: 300_000 });
  expect(plan.every((row) => row.year >= 2026)).toBe(true);
});

it("behält den übernommenen Buchwert bei Sonder-AfA ab dem Übernahmejahr", () => {
  const plan = depreciationSchedule({
    acquisitionDate: "2025-01-01",
    cost: 1_000_000,
    method: "linear",
    usefulLifeMonths: 120,
    opening: { date: "2027-01-01", bookValue: 750_000 },
    specialDepreciation: [{ year: 2027, amount: 100_000 }],
  });
  expect(plan[0]).toMatchObject({ year: 2027, opening: 750_000, depreciation: 93_750, specialDepreciation: 100_000, closing: 556_250 });
});
