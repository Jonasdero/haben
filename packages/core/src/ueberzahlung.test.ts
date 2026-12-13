import { describe, expect, it } from "vitest";
import { aufKontoAngeboten } from "./konto-angebot.ts";
import { ueberzahlungFehler, ueberzahlungPosting, ueberzahlungText } from "./ueberzahlung.ts";

describe("Überzahlung eines Kunden (#2333)", () => {
  it("bucht den Eingang Bank an Durchlaufende Posten, SKR03 1200 an 1590", () => {
    expect(ueberzahlungPosting(2_000, "SKR03")).toEqual([
      { account: "1200", debit: 2_000, credit: 0, taxCode: null },
      { account: "1590", debit: 0, credit: 2_000, taxCode: null },
    ]);
  });

  it("bucht die Rückzahlung Durchlaufende Posten an Bank, SKR04 1370 an 1800", () => {
    expect(ueberzahlungPosting(-2_000, "SKR04")).toEqual([
      { account: "1800", debit: 0, credit: 2_000, taxCode: null },
      { account: "1370", debit: 2_000, credit: 0, taxCode: null },
    ]);
  });

  it("nennt Gegenpartei und Richtung im Buchungstext", () => {
    expect(ueberzahlungText(2_000, "Nordwerk Software GmbH")).toBe("Nordwerk Software GmbH · Überzahlung");
    expect(ueberzahlungText(-2_000, "")).toBe("Bankumsatz · Rückzahlung Überzahlung");
  });

  it("lässt einen Eingang ohne Bezug und eine Rückzahlung bis zum offenen Betrag zu", () => {
    expect(ueberzahlungFehler(2_000, null, null)).toBeNull();
    expect(ueberzahlungFehler(-1_500, "u1", 2_000)).toBeNull();
    expect(ueberzahlungFehler(-2_000, "u1", 2_000)).toBeNull();
  });

  it("weist eine Rückzahlung ohne Überzahlung, über den offenen Betrag und einen Eingang mit Bezug ab", () => {
    expect(ueberzahlungFehler(-2_000, null, null)).toBe("Wähle die Überzahlung, die zurückgezahlt wird.");
    expect(ueberzahlungFehler(-2_001, "u1", 2_000)).toBe("Von dieser Überzahlung sind nur noch 20,00 € offen; mehr kann eine Rückzahlung nicht ausgleichen.");
    expect(ueberzahlungFehler(-100, "u1", 0)).toBe("Diese Überzahlung ist schon ganz zurückgezahlt.");
    expect(ueberzahlungFehler(2_000, "u1", 2_000)).toBe("Ein Eingang ist selbst die Überzahlung; eine Rückzahlung ist ein Ausgang.");
  });

  it("gibt es auf einem privaten Konto nicht, auf einem Geschäftskonto schon", () => {
    expect(aufKontoAngeboten("ueberzahlung", "privat")).toBe(false);
    expect(aufKontoAngeboten("ueberzahlung", null)).toBe(true);
  });
});
