import { describe, expect, it } from "vitest";
import { mitNeuemBetrag, neuerBetragSuche } from "./dauerbeleg-neuer-betrag.ts";
import { leererDauerbeleg, type DauerbelegValues } from "./dauerbeleg-werte.ts";

const position = { taxRate: 1900 as const, net: 41_18, tax: 7_82, category: "software", description: "Abo", key: "k1" };
const werte = (felder: Partial<DauerbelegValues> = {}): DauerbelegValues => ({
  ...leererDauerbeleg("2026-06-12"),
  name: "Software",
  taxShown: true,
  amounts: [position],
  ...felder,
});

describe("Neuer Betrag aus dem Bankabgleich (#4053)", () => {
  // 59,00 € brutto: 59 / 1,19 = 49,58 € netto, 9,42 € Steuer; mit 7 % 55,14 € und 3,86 €
  it.each([
    ["19 % ausgewiesen", {}, { net: 49_58, tax: 9_42 }],
    ["Kleinbetragsrechnung", { taxShown: false, kleinbetrag: true }, { net: 49_58, tax: 9_42 }],
    ["7 %", { amounts: [{ ...position, taxRate: 700 as const, net: 45_79, tax: 3_21 }] }, { net: 55_14, tax: 3_86 }],
    ["ohne Ausweis", { taxShown: false, amounts: [{ ...position, taxRate: 0 as const, net: 49_00, tax: 0 }] }, { net: 59_00, tax: 0 }],
    ["ältere Vorlage ohne Ausweis mit Satz", { taxShown: false, amounts: [{ ...position, net: 49_00, tax: 0 }] }, { net: 59_00, tax: 0 }],
  ] as const)("eine Position, %s: 59,00 € sind ihr Endbetrag, alles andere bleibt", (_fall, felder, betraege) => {
    const vorher = werte(felder as Partial<DauerbelegValues>);
    expect(mitNeuemBetrag(vorher, 59_00)).toEqual({
      werte: { ...vorher, amounts: [{ ...vorher.amounts[0], ...betraege }] },
      neuerBetrag: { bisher: 49_00, neu: 59_00, eingetragen: true },
    });
  });

  it("mehrere Positionen oder Sätze: nichts eingetragen, der neue Betrag wird nur genannt", () => {
    const vorher = werte({ amounts: [position, { ...position, key: "k2", taxRate: 700, net: 10_00, tax: 70 }] });
    expect(mitNeuemBetrag(vorher, 70_00)).toEqual({ werte: vorher, neuerBetrag: { bisher: 59_70, neu: 70_00, eingetragen: false } });
  });

  it("ohne Betrag in der Adresse oder wenn er schon gilt, bleibt das Formular wie gespeichert", () => {
    expect(mitNeuemBetrag(werte(), undefined)).toEqual({ werte: werte(), neuerBetrag: null });
    expect(mitNeuemBetrag(werte(), 49_00)).toEqual({ werte: werte(), neuerBetrag: null });
  });

  it.each([0, -5900, 59.5, "5900x", 100_000_000_01, null, {}])("Unsinn in der Adresse zählt nicht: %j", (betrag) => {
    expect(neuerBetragSuche.parse({ betrag }).betrag).toBeUndefined();
  });

  it("liest den Betrag in Cent von einem Cent bis 100 Mio. €, ohne Angabe keinen", () => {
    for (const betrag of [1, 59_00, 100_000_000_00]) expect(neuerBetragSuche.parse({ betrag }).betrag).toBe(betrag);
    expect(neuerBetragSuche.parse({}).betrag).toBeUndefined();
  });
});
