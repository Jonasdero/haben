import { describe, expect, it } from "vitest";
import { zeitraeume } from "./Ledger.tsx";

describe("zeitraeume", () => {
  it("Kalenderjahr: Jahr, Quartale, Januar bis Dezember", () => {
    const liste = zeitraeume(2026, 1);
    expect(liste.slice(0, 6).map((z) => z.value)).toEqual(["jahr", "q1", "q2", "q3", "q4", "m1"]);
    expect(liste.at(-1)).toEqual({ value: "m12", label: "Dezember" });
  });

  it("Wirtschaftsjahr ab Oktober (#2881): Monate ab Oktober 2025, mit Kalenderjahr", () => {
    const monate = zeitraeume(2026, 10).slice(5);
    expect(monate[0]).toEqual({ value: "m10", label: "Oktober 2025" });
    expect(monate[3]).toEqual({ value: "m1", label: "Januar 2026" });
    expect(monate.at(-1)).toEqual({ value: "m9", label: "September 2026" });
  });
});
