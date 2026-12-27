import { describe, expect, it } from "vitest";
import { invoiceRevenueShares, schlussErloesPositionen, type InvoiceRevenuePosition } from "./invoice-revenue.ts";
import { computeInvoice } from "./invoice.ts";
import { discountedLineAmount, documentDiscountShare, type Discount } from "./rabatt.ts";

describe("Kostenstellenanteile einer Schlussrechnung", () => {
  it("erhält einen Abzug zu einem Satz ohne Leistungsposition ohne Kostenstelle (#2521)", () => {
    const teile = schlussErloesPositionen(
      [
        { taxRate: 1900, net: 10_000, kost1: "A" },
        { taxRate: 700, net: -2_000, deductionOf: "abschlag" },
      ],
      [
        { rate: 1900, base: 10_000, tax: 1_900 },
        { rate: 700, base: -2_000, tax: -140 },
      ],
      new Map([["abschlag", [{ rate: 700, base: 2_000, tax: 140 }]]]),
    );
    expect(teile.get("abschlag")).toEqual([{ taxRate: 700, net: 2_000 }]);
    expect(teile.get(null)).toEqual([
      { taxRate: 1900, net: 10_000, kost1: "A" },
      { taxRate: 700, net: -2_000 },
    ]);
  });

  it("zieht den Gesamtrabatt auch dann je Position ab, wenn sich die Leistungen eines Satzes aufheben", () => {
    const discount = { amount: 1_000, basis: 10_000 };
    const teile = schlussErloesPositionen(
      [
        { taxRate: 1900, net: -100_000, discount },
        { taxRate: 1900, net: 100_000, kost1: "LEHRE", discount },
        { taxRate: 700, net: 50_000, kost1: "PV", discount },
        { taxRate: 700, net: -20_000, deductionOf: "abschlag" },
      ],
      [
        { rate: 1900, base: 0, tax: 0 },
        { rate: 700, base: 25_000, tax: 1_750 },
      ],
      new Map([["abschlag", [{ rate: 700, base: 20_000, tax: 1_400 }]]]),
    );
    expect(teile.get("abschlag")).toEqual([{ taxRate: 700, net: 20_000, kost1: "PV" }]);
    expect(teile.get(null)).toEqual([
      { taxRate: 1900, net: -90_000 },
      { taxRate: 1900, net: 90_000, kost1: "LEHRE" },
      { taxRate: 700, net: 25_000, kost1: "PV" },
    ]);
  });
});

describe("Teilleistung in der Schlussrechnung (#4140)", () => {
  const steuern = (base: number, rate: 1900 | 700 = 1900) => [{ rate, base, tax: 0 }];
  const PV = { taxRate: 1900, kost1: "PV" } as const;
  const LEHRE = { taxRate: 1900, kost1: "LEHRE" } as const;
  const OHNE = { taxRate: 1900 } as const;
  const verteilt = (positionen: InvoiceRevenuePosition[], abzuege: Record<string, number>, teilleistungen: Record<string, InvoiceRevenuePosition[]>) => {
    const rest = [...positionen.map(({ net }) => net), ...Object.values(abzuege).map((abzug) => -abzug)].reduce((summe, net) => summe + net, 0);
    const teile = schlussErloesPositionen(
      positionen,
      steuern(rest),
      new Map(Object.entries(abzuege).map(([id, base]) => [id, steuern(base)])),
      new Map(Object.entries(teilleistungen)),
    );
    return Object.fromEntries([...teile].map(([id, zeilen]) => [id ?? "rest", Object.fromEntries(zeilen.map((z) => [z.kost1 ?? "ohne", z.net]))]));
  };
  const leistungen = [
    { ...PV, net: 100_000 },
    { ...LEHRE, net: 10_000 },
  ];

  it("geht bei ihrer Kostenstelle ab, vor jeder Anzahlung", () => {
    expect(verteilt(leistungen, { anzahlung: 30_000, teil: 30_000 }, { teil: [{ ...PV, net: 30_000 }] })).toEqual({
      teil: { PV: 30_000 },
      anzahlung: { PV: 26_250, LEHRE: 3_750 },
      rest: { PV: 43_750, LEHRE: 6_250 },
    });
  });

  it("teilt sich wie ihr eigener Erlös, auch ohne Kostenstelle", () => {
    const erloese = [
      { ...PV, net: 20_000 },
      { ...LEHRE, net: 5_000 },
      { ...OHNE, net: 5_000 },
    ];
    expect(verteilt([...leistungen, { ...OHNE, net: 8_000 }], { teil: 30_000 }, { teil: erloese }).rest).toEqual({ PV: 80_000, LEHRE: 5_000, ohne: 3_000 });
  });

  it("nimmt auch einen Nachlass mit, der als eigene Position in beiden Belegen steht", () => {
    const nachlass = { ...OHNE, net: -20_000 };
    expect(verteilt([...leistungen, nachlass], { teil: 30_000 }, { teil: [{ ...PV, net: 50_000 }, nachlass] })).toEqual({
      teil: { PV: 50_000, ohne: -20_000 },
      rest: { PV: 50_000, LEHRE: 10_000, ohne: 0 },
    });
  });

  it("nimmt einen Nachlass zurück, der in der Schlussrechnung fehlt oder dort kleiner ist", () => {
    const erloese = [
      { ...PV, net: 50_000 },
      { ...OHNE, net: -20_000 },
    ];
    expect(verteilt(leistungen, { teil: 30_000 }, { teil: erloese }).rest).toEqual({ PV: 50_000, LEHRE: 10_000, ohne: 20_000 });
    expect(verteilt([...leistungen, { ...OHNE, net: -5_000 }], { teil: 30_000 }, { teil: erloese }).rest).toEqual({ PV: 50_000, LEHRE: 10_000, ohne: 15_000 });
  });

  it("verteilt sich wie eine Anzahlung, wenn die Schlussrechnung zu ihrem Steuersatz weniger berechnet", () => {
    const wenig = [
      { ...PV, net: 20_000 },
      { ...LEHRE, net: 5_000 },
    ];
    // Bei PV −100,00 € und bei LEHRE 50,00 € wäre genau, zwei KOST1 mit entgegengesetztem Vorzeichen nimmt DATEV aber nicht an
    expect(verteilt(wenig, { teil: 30_000 }, { teil: [{ ...PV, net: 30_000 }] }).rest).toEqual({ PV: -4_000, LEHRE: -1_000 });
    expect(verteilt(wenig.slice(0, 1), { teil: 30_000 }, { teil: [{ ...PV, net: 30_000 }] }).rest).toEqual({ PV: -10_000 });
    // Auch wenn der Satz in der Schlussrechnung selbst im Minus steht, hier durch einen Nachlass ohne Kostenstelle
    const imMinus = [
      { ...LEHRE, net: 10_000 },
      { ...OHNE, net: -15_000 },
    ];
    expect(verteilt(imMinus, { teil: 10_000 }, { teil: [{ ...PV, net: 10_000 }] })).toEqual(verteilt(imMinus, { teil: 10_000 }, {}));
  });

  it("mindert ihre Kostenstelle höchstens auf null, der Rest verteilt sich nach den übrigen Leistungen", () => {
    expect(verteilt(leistungen, { teil: 30_000 }, { teil: [{ ...LEHRE, net: 30_000 }] }).rest).toEqual({ PV: 80_000, LEHRE: 0 });
    expect(verteilt(leistungen, { teil: 30_000 }, { teil: [{ ...PV, kost1: "STUDIO", net: 30_000 }] })).toEqual(verteilt(leistungen, { teil: 30_000 }, {}));
  });
});

type Zeile = { netto: number; satz: 1900 | 700 | 0; kost1?: string; kost2?: string };

/** Erlöse je Satz und Kostenstelle eines Belegs, gerechnet wie im Server: Zeilen und Summen aus computeInvoice */
function erloese(zeilen: Zeile[], discount: Discount | null, { priceMode = "netto" as "netto" | "brutto", kurs = "" } = {}) {
  const lines = zeilen.map(({ netto, satz }) => ({ quantity: 1000, unitPrice: netto, taxRate: satz }));
  const { lineNets, totals } = computeInvoice(lines, priceMode, discount);
  const anteil = documentDiscountShare(lines, discount);
  const positionen: InvoiceRevenuePosition[] = zeilen.map(({ satz, kost1, kost2 }, i) => ({
    taxRate: satz,
    net: lineNets[i]!,
    kost1,
    kost2,
    discount: anteil,
  }));
  const euro = kurs ? totals.taxes.map(({ rate, base, tax }) => ({ rate, base: Math.round(base / Number(kurs)), tax: Math.round(tax / Number(kurs)) })) : null;
  const teile = invoiceRevenueShares(positionen, euro ?? totals.taxes, euro ? { kurs, original: totals.taxes } : undefined);
  return {
    totals,
    teile: Object.fromEntries([...teile].map(([satz, betraege]) => [satz, betraege.map((t) => [t.kost1 ?? t.kost2 ?? "ohne", t.betrag])])),
  };
}

const zehnProzent: Discount = { kind: "prozent", value: 1_000 };

describe("Gesamtrabatt auf gegenläufigen Positionen eines Satzes", () => {
  const umgehaengt: Zeile[] = [
    { netto: -100_000, satz: 1900 },
    { netto: 100_000, satz: 1900, kost1: "LEHRE" },
    { netto: -5_000, satz: 700, kost1: "PV" },
  ];

  it("Prozent: Der Satz hebt sich ganz auf, jede Kostenstelle trägt ihren Betrag nach Rabatt", () => {
    expect(erloese(umgehaengt, zehnProzent).teile).toEqual({
      1900: [
        ["ohne", -90_000],
        ["LEHRE", 90_000],
      ],
      700: [["PV", -4_500]],
    });
  });

  it("fester Betrag: derselbe Anteil auf jeder Position, auch zu einem Satz mit der Summe null", () => {
    expect(erloese(umgehaengt, { kind: "betrag", value: -500 }).teile).toEqual({
      1900: [
        ["ohne", -90_000],
        ["LEHRE", 90_000],
      ],
      700: [["PV", -4_500]],
    });
  });

  it("KOST2 wie KOST1", () => {
    const zeilen: Zeile[] = [
      { netto: -100_000, satz: 1900, kost2: "NORD" },
      { netto: 100_000, satz: 1900, kost2: "SUED" },
      { netto: -5_000, satz: 700 },
    ];
    expect(erloese(zeilen, zehnProzent).teile[1900]).toEqual([
      ["NORD", -90_000],
      ["SUED", 90_000],
    ]);
  });

  it("Der Satz hebt sich fast auf: Der gerundete Rabatt der Summe verzerrt die Anteile nicht", () => {
    // Summe −0,33 €, Rabatt gerundet −0,03 €: im Verhältnis der Summe wären es 9,09 % statt 10 %
    const zeilen: Zeile[] = [
      { netto: -100_000, satz: 1900 },
      { netto: 99_967, satz: 1900, kost1: "LEHRE" },
    ];
    expect(erloese(zeilen, zehnProzent).teile[1900]).toEqual([
      ["ohne", -90_000],
      ["LEHRE", 89_970],
    ]);
  });

  it("Bruttopreise: Der Anteil gilt auf dem Netto der Positionen", () => {
    const zeilen: Zeile[] = [
      { netto: -119_000, satz: 1900 },
      { netto: 119_000, satz: 1900, kost1: "LEHRE" },
      { netto: -5_350, satz: 700, kost1: "PV" },
    ];
    const erwartet = {
      1900: [
        ["ohne", -90_000],
        ["LEHRE", 90_000],
      ],
      700: [["PV", -4_500]],
    };
    expect(erloese(zeilen, zehnProzent, { priceMode: "brutto" }).teile).toEqual(erwartet);
    expect(erloese(zeilen, { kind: "betrag", value: -535 }, { priceMode: "brutto" }).teile).toEqual(erwartet);
  });

  it("Fremdwährung: Der Rabatt wirkt in der Belegwährung, danach wird umgerechnet", () => {
    expect(erloese(umgehaengt, zehnProzent, { kurs: "0.9" }).teile[1900]).toEqual([
      ["ohne", -100_000],
      ["LEHRE", 100_000],
    ]);
  });

  it("Den Rundungsrest trägt die betragsmäßig größte Kostenstelle", () => {
    // 10 % je Position: −0,01 € und 1,01 €, zusammen 1,00 €; der Rabatt des Satzes ist 10 % von 10,05 € = 1,01 €
    const zeilen: Zeile[] = [
      { netto: -5, satz: 1900 },
      { netto: 1_010, satz: 1900, kost1: "LEHRE" },
    ];
    expect(erloese(zeilen, zehnProzent).teile[1900]).toEqual([
      ["ohne", -4],
      ["LEHRE", 908],
    ]);
  });

  it("100 % Rabatt lässt keinen Erlös stehen", () => {
    expect(erloese(umgehaengt, { kind: "prozent", value: 10_000 }).teile).toEqual({ 1900: [], 700: [] });
  });

  it("Zufallsbelege: Summe je Satz bleibt, negierte Belege ergeben negierte Anteile, höchstens gerundet neben dem Anteil je Position", () => {
    const zufall = zufallsfolge(3952);
    for (const _ of Array(400).keys()) {
      const zeilen = Array.from(
        { length: 2 + zufall(5) },
        (): Zeile => ({
          netto: (zufall(2) ? 1 : -1) * (1 + zufall(200_000)),
          satz: zufall(3) ? 1900 : 700,
          kost1: ["A", "B", "C", undefined][zufall(4)],
        }),
      );
      const discount: Discount = { kind: "prozent", value: 1 + zufall(9_999) };
      const { teile, totals } = erloese(zeilen, discount);
      for (const { rate, base } of totals.taxes) {
        const gruppen = new Map<string, number>();
        for (const z of zeilen) if (z.satz === rate) gruppen.set(z.kost1 ?? "ohne", (gruppen.get(z.kost1 ?? "ohne") ?? 0) + z.netto);
        expect(teile[rate]!.reduce((s, [, betrag]) => s + (betrag as number), 0)).toBe(base);
        for (const [kost1, netto] of gruppen) {
          const gebucht = (teile[rate]!.find(([k]) => k === kost1)?.[1] ?? 0) as number;
          expect(Math.abs(gebucht - netto * (1 - discount.value / 10_000))).toBeLessThanOrEqual(gruppen.size);
        }
      }
      const gegen = erloese(
        zeilen.map((z) => ({ ...z, netto: -z.netto })),
        discount,
      );
      expect(gegen.teile).toEqual(Object.fromEntries(Object.entries(teile).map(([satz, t]) => [satz, t.map(([k, b]) => [k, -(b as number)])])));
    }
  });
});

describe("Gesamtrabatt ohne gegenläufige Kostenstellen eines Satzes", () => {
  it("bucht mit und ohne Anteil an der Position centgenau dasselbe", () => {
    const zufall = zufallsfolge(2826);
    for (const _ of Array(400).keys()) {
      const vorzeichen = zufall(2) ? 1 : -1;
      const lines = Array.from({ length: 1 + zufall(6) }, () => ({
        quantity: 1000,
        unitPrice: vorzeichen * (1 + zufall(200_000)),
        taxRate: ([1900, 700, 0] as const)[zufall(3)]!,
      }));
      const summe = lines.reduce((s, line) => s + discountedLineAmount(line), 0);
      const discount: Discount = zufall(2)
        ? { kind: "prozent", value: 1 + zufall(9_999) }
        : { kind: "betrag", value: vorzeichen * (1 + zufall(Math.abs(summe))) };
      const { lineNets, totals } = computeInvoice(lines, zufall(2) ? "netto" : "brutto", discount);
      const ohne = lines.map(({ taxRate }, i): InvoiceRevenuePosition => ({ taxRate, net: lineNets[i]!, kost1: ["A", "B", null][zufall(3)] }));
      const anteil = documentDiscountShare(lines, discount);
      const mit = ohne.map((position) => ({ ...position, discount: anteil }));
      expect(invoiceRevenueShares(mit, totals.taxes)).toEqual(invoiceRevenueShares(ohne, totals.taxes));
    }
  });
});

/** Wiederholbare Zufallszahlen von 0 bis n − 1 (Lehmer) */
function zufallsfolge(start: number) {
  const stand = { wert: start };
  return (n: number) => {
    stand.wert = (stand.wert * 48_271) % 2_147_483_647;
    return stand.wert % n;
  };
}
