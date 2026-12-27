import { describe, expect, it } from "vitest";
import { monthsOfPeriod, parsePeriodKey, periodKey, periodLabel, periodRange, ZM_JAHR } from "./period.ts";
import type { VatFrequencySetting } from "./voranmeldungszeitraum.ts";
import { parseZmKey, zmFristVon, zmJaehrlich, zmNachbar, zmZeitraumDesMonats } from "./zm-zeitraum.ts";

const jahr = (year: number) => ({ year, month: ZM_JAHR });
const jaehrlichAb2026: VatFrequencySetting[] = [
  { year: 2025, fromMonth: 1, frequency: "vierteljaehrlich" },
  { year: 2026, fromMonth: 1, frequency: "keine", zmJaehrlich: true },
];

describe("Kalenderjahr als Meldezeitraum (§ 18a Abs. 9 UStG)", () => {
  it("umfasst zwölf Monate und heißt nach dem Jahr", () => {
    expect(monthsOfPeriod(jahr(2026)).map((m) => m.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(periodRange(jahr(2026))).toEqual({ start: "2026-01-01", end: "2027-01-01" });
    expect(periodLabel(jahr(2026))).toBe("Kalenderjahr 2026");
    expect(periodKey(jahr(2026))).toBe("2026");
  });

  it("liest Quartal und Jahr, aber keinen Monat; die Voranmeldung kennt kein Jahr", () => {
    expect(parseZmKey("2026")).toEqual(jahr(2026));
    expect(parseZmKey("2026-Q3")).toEqual({ year: 2026, month: 43 });
    for (const key of ["2026-03", "1999", "2101", "2026-Q5", "26", ""]) expect(parseZmKey(key)).toBeNull();
    expect(parsePeriodKey("2026")).toBeNull();
  });

  it("ist am 25. Januar des Folgejahres fällig, am Wochenende am nächsten Werktag", () => {
    expect(zmFristVon(jahr(2026))).toBe("2027-01-25");
    expect(zmFristVon(jahr(2025))).toBe("2026-01-26"); // 25.01.2026 ist ein Sonntag
    expect(zmFristVon({ year: 2026, month: 41 })).toBe("2026-04-27");
  });
});

describe("zmJaehrlich", () => {
  it("gilt ab dem eingestellten Jahr und für Folgejahre ohne eigene Einstellung", () => {
    expect([2025, 2026, 2027].map((year) => zmJaehrlich(jaehrlichAb2026, year))).toEqual([false, true, true]);
    expect(zmJaehrlich([], 2026)).toBe(false);
  });

  it("bleibt bei Befreiung ohne die Wahl beim Quartal", () => {
    expect(zmJaehrlich([{ year: 2026, fromMonth: 1, frequency: "keine" }], 2026)).toBe(false);
  });

  it("verlangt die Befreiung für das ganze Jahr", () => {
    expect(zmJaehrlich([...jaehrlichAb2026, { year: 2026, fromMonth: 7, frequency: "vierteljaehrlich" }], 2026)).toBe(false);
    expect(zmJaehrlich([{ year: 2026, fromMonth: 4, frequency: "keine", zmJaehrlich: true }], 2026)).toBe(false);
  });
});

describe("Meldezeitraum eines Monats und seine Nachbarn", () => {
  it("nimmt das Quartal oder das Jahr", () => {
    expect(zmZeitraumDesMonats(jaehrlichAb2026, { year: 2025, month: 5 })).toEqual({ year: 2025, month: 42 });
    expect(zmZeitraumDesMonats(jaehrlichAb2026, { year: 2026, month: 5 })).toEqual(jahr(2026));
  });

  it("blättert über den Wechsel von Quartal zu Jahr", () => {
    expect(zmNachbar(jaehrlichAb2026, { year: 2025, month: 44 }, 1)).toEqual(jahr(2026));
    expect(zmNachbar(jaehrlichAb2026, jahr(2026), -1)).toEqual({ year: 2025, month: 44 });
    expect(zmNachbar(jaehrlichAb2026, jahr(2026), 1)).toEqual(jahr(2027));
    expect(zmNachbar(jaehrlichAb2026, { year: 2025, month: 42 }, -1)).toEqual({ year: 2025, month: 41 });
  });
});
