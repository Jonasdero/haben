import { abrechnungPrivatteil, taxOf, type Allocation, type BasisPoints } from "@haben/core";
import { describe, expect, it } from "vitest";
import { positionenDerAbrechnung } from "./beleg-eingabe.ts";
import { positionenAusZeilen } from "./positionen.ts";

/*
 * Entnahmen einer Abrechnung über einen Zeitraum (#3005) aus einer Auslesung bis v0.19.1: Ihre Steuer stammt aus der
 * Differenz. Das Speichern teilt sie neu und lässt stehen, was schon stimmt. Alle Beträge sind erfunden.
 */
describe("positionenDerAbrechnung: Entnahmen mit der Steuer der Differenz", () => {
  type Zeile = { net: number; tax: number | null; parentId?: number; taxRate?: BasisPoints; allocation?: Allocation };
  const speichern = (zeilen: readonly Zeile[]) =>
    positionenDerAbrechnung({
      currency: "EUR",
      amounts: [],
      positions: zeilen.map(({ parentId = null as number | null, taxRate = 1900, allocation = null as Allocation | null, ...z }) => ({
        category: parentId ? "privatentnahme" : "telefon",
        ownAccountId: null,
        description: "",
        parentId,
        taxRate,
        allocation,
        ...z,
      })),
    } as unknown as Parameters<typeof positionenDerAbrechnung>[0]);
  const betraege = (zeilen: readonly Zeile[]) => speichern(zeilen).map((p) => [p.net, p.tax]);

  it("teilt acht kleine Positionen zu 18,75 % auf einen Cent genau und nicht zu 19 %", () => {
    const netto = [761, 746, 426, 519, 470, 540, 659, 505];
    const differenz = [{ taxRate: 1900 as const, net: 3_063, tax: 582 }];
    const alt = positionenAusZeilen(
      netto.map((net) => ({ description: "Posten", taxRate: 1900 as const, net })),
      { category: "telefon", ownAccountId: null, privateShare: 18.75, fremd: false },
      differenz,
    );
    const neu = speichern(alt.map((p) => ({ net: p.net, tax: p.parentId ? p.tax : null, ...(p.parentId ? { parentId: p.parentId } : {}) })));
    // 18,75 % von 36,45 € sind 6,83 €, 19 % wären 6,93 €. Gefunden werden aus den gerundeten Beträgen 18,76 %: 6,84 €
    expect(abrechnungPrivatteil(differenz, neu)).toEqual({ verschieden: false, privatteil: [{ rate: 1900, base: 575, tax: 109 }] });
    expect(neu.reduce((summe, p) => summe + p.net, 0)).toBe(4_626);
  });

  it("teilt auch eine Entnahme mit passender Steuer neu, deren Netto nicht zum Satz passt (Nachprüfung #4240)", () => {
    // 20 % von 100,02 € sind 20,00 €, nicht 20,02 €; die Steuer 1,40 € passt zu beiden
    const alt: Zeile[] = [
      { net: 80_000, tax: null },
      { net: 20_000, tax: 380, parentId: 1 },
      { net: 8_000, tax: null, taxRate: 700 },
      { net: 2_002, tax: 140, parentId: 3, taxRate: 700 },
    ];
    expect(betraege(alt)).toEqual([
      [80_000, 15_200],
      [20_000, 3_800],
      [8_002, 560],
      [2_000, 140],
    ]);
  });

  it("lässt eine Position auf den Cent stehen, die schon zum Satz passt", () => {
    // 20 % von 107,06 € sind 21,41 €; 21,42 € ist mit dem Rundungscent einer Gruppe auch richtig
    const alt: Zeile[] = [
      { net: 80_000, tax: null },
      { net: 20_000, tax: 380, parentId: 1 },
      { net: 8_004, tax: null, taxRate: 700 },
      { net: 2_002, tax: 140, parentId: 3, taxRate: 700 },
    ];
    expect(betraege(alt)).toEqual([
      [80_000, 15_200],
      [20_000, 3_800],
      [8_004, 560],
      [2_002, 140],
    ]);
  });

  it("teilt eine Entnahme mit falscher Steuer auch neu, wenn sie noch zum Satz passt", () => {
    // Drei Positionen zu 50 %, fast ohne Vorauszahlungen: Die Steuer der Differenz liegt nah an der eigenen
    const neu = speichern([
      { net: 29_775, tax: null },
      { net: 29_777, tax: 5_655, parentId: 1 },
      { net: 11_699, tax: null },
      { net: 11_698, tax: 2_222, parentId: 3 },
      { net: 37_488, tax: null },
      { net: 37_488, tax: 7_121, parentId: 5 },
    ]);
    expect(abrechnungPrivatteil([{ taxRate: 1900, net: 10_000, tax: 1_900 }], neu)).toEqual({
      verschieden: false,
      privatteil: [{ rate: 1900, base: 5_000, tax: 950 }],
    });
  });

  it("setzt bei verschiedenen Anteilen nur die falsche Steuer", () => {
    const alt: Zeile[] = [
      { net: 80_000, tax: null },
      { net: 20_000, tax: 380, parentId: 1 },
      { net: 60_000, tax: null },
      { net: 40_000, tax: 7_600, parentId: 3 },
    ];
    expect(betraege(alt)).toEqual([
      [80_000, 15_200],
      [20_000, 3_800],
      [60_000, 11_400],
      [40_000, 7_600],
    ]);
  });

  it("lässt eine Fläche daneben unverändert", () => {
    // 3 von 16 m² sind 18,75 %: von 4,00 € + 0,76 € sind das 0,89 €, davon 0,14 € Steuer
    const alt: Zeile[] = [
      { net: 81_000, tax: null },
      { net: 19_000, tax: 380, parentId: 1 },
      { net: 325, tax: null },
      { net: 75, tax: 14, parentId: 3, allocation: { kind: "area", business: 13, total: 16 } },
    ];
    expect(betraege(alt)).toEqual([
      [81_000, 15_390],
      [19_000, 3_610],
      [325, taxOf(325, 1900)],
      [75, 14],
    ]);
  });
});
