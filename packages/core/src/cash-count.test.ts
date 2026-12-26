import { describe, expect, it } from "vitest";
import { CASH_COINS, CASH_NOTES, cashDenominationText, cashDifferenceText, cashPiecesTotal } from "./cash-count.ts";

describe("Kasse zählen (#3364)", () => {
  it("kennt alle Euro-Scheine und Münzen, vom größten Wert zum kleinsten", () => {
    expect(CASH_NOTES.map(cashDenominationText)).toEqual(["500 €", "200 €", "100 €", "50 €", "20 €", "10 €", "5 €"]);
    expect(CASH_COINS.map(cashDenominationText)).toEqual(["2 €", "1 €", "50 ct", "20 ct", "10 ct", "5 ct", "2 ct", "1 ct"]);
  });

  it("summiert in ganzen Cent", () => {
    expect(
      cashPiecesTotal([
        { value: 10_000, count: 1 },
        { value: 10, count: 3 },
        { value: 1, count: 7 },
      ]),
    ).toBe(10_037);
    expect(cashPiecesTotal([])).toBe(0);
  });

  it("benennt die Differenz", () => {
    expect([-1, 0, 1].map(cashDifferenceText)).toEqual(["Fehlbetrag", "stimmt", "Überschuss"]);
  });
});
