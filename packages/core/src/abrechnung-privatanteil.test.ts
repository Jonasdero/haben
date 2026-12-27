import { describe, expect, it } from "vitest";
import { bruttoAnteile, bruttoAnteileGruppe } from "./beleg-anteile.ts";
import { taxOf } from "./money.ts";
import { abrechnungPrivatteil, entnahmePasstZuProzent, prozentAusNetto, type Abrechnungsposition } from "./abrechnung-privatanteil.ts";

/*
 * Privatanteil einer Abrechnung über einen Zeitraum (#3005, docs/adr/privatanteil-rundung.md): Die Entnahme gilt für die
 * Differenz und wird je Steuersatz einmal aus der Summe gerundet, nicht je Kostenposition (#3035). Alle Beträge sind
 * erfunden.
 */
describe("Privatanteil einer Abrechnung", () => {
  const position = (über: Partial<Abrechnungsposition> = {}): Abrechnungsposition => ({
    category: "miete",
    taxRate: 1900,
    net: 6_471,
    tax: 1_229,
    ...über,
  });

  it("rundet 13 Positionen à 77,00 € einmal je Steuersatz statt je Position (#3035)", () => {
    // 18,75 % privat: aus der Summe 1.001,00 € sind 187,69 € Entnahme (157,73 € netto, 29,96 € Steuer). Je Position
    // gerundet wären es 187,72 € (157,82 € netto, 29,90 € Steuer), also 3 ct zu viel Entnahme und 6 ct zu wenig Steuer.
    const positionen = Array.from({ length: 13 }, (_, i) => [
      position({ net: 5_258, tax: 999 }),
      position({
        category: "privatentnahme",
        net: 1_213,
        tax: 230,
        parentId: 2 * i + 1,
        allocation: { kind: "area", business: 13, total: 16 },
      }),
    ]).flat();
    const amounts = [{ taxRate: 1900 as const, net: 13 * 6_471, tax: 13 * 1_229 }];
    expect(abrechnungPrivatteil(amounts, positionen)).toEqual({
      verschieden: false,
      privatteil: [{ rate: 1900, base: 15_773, tax: 2_996 }],
    });
  });

  it("rechnet eine Betrag-Entnahme als Verhältnis am Brutto (B2), nicht Netto und Steuer getrennt (#3035)", () => {
    // Anteil 200/600 = 1/3, nicht als Prozentsatz mit zwei Stellen darstellbar: Gesamt 3,17 € + 0,83 € Steuer, privat
    // 1,83 € + 0,17 €. Aus der Differenz 100,00 € + 19,00 € Steuer sind ein Drittel brutto 39,67 €: Steuer 6,33 €,
    // Netto 33,34 €. Getrennt gerundet wären es 33,33 € + 6,33 €.
    const positionen = [position({ net: 317, tax: 83 }), position({ category: "privatentnahme", net: 183, tax: 17, parentId: 1 })];
    const amounts = [{ taxRate: 1900 as const, net: 10_000, tax: 1_900 }];
    expect(abrechnungPrivatteil(amounts, positionen)).toEqual({
      verschieden: false,
      privatteil: [{ rate: 1900, base: 3_334, tax: 633 }],
    });
  });

  it("hält bei verschiedenen Privatanteilen an", () => {
    const positionen = [
      position({ net: 600, tax: 114 }),
      position({ category: "privatentnahme", net: 400, tax: 76, parentId: 1 }),
      position({ net: 900, tax: 171 }),
      position({ category: "privatentnahme", net: 100, tax: 19, parentId: 3 }),
    ];
    expect(abrechnungPrivatteil([{ taxRate: 1900 as const, net: 10_000, tax: 1_900 }], positionen)).toEqual({ verschieden: true });
  });

  /** Eine Kostenposition mit ihrer Entnahme, wie Haben sie speichert: betrieblicher Teil und Entnahme, je Netto und Steuer */
  const mitEntnahme = (
    [net, tax]: [number, number],
    [privatNet, privatTax]: [number, number],
    abweichend: Partial<Abrechnungsposition> & { flaeche?: Abrechnungsposition["allocation"] } = {},
  ) => {
    const { flaeche, ...rest } = abweichend;
    return {
      betrieb: position({ net, tax, ...rest }),
      entnahme: position({ category: "privatentnahme", net: privatNet, tax: privatTax, allocation: flaeche ?? null, ...rest }),
    };
  };
  const aufstellung = (paare: readonly ReturnType<typeof mitEntnahme>[]) =>
    paare.flatMap(({ betrieb, entnahme }, i) => [betrieb, { ...entnahme, parentId: 2 * i + 1 }]);
  const differenz = [{ taxRate: 1900 as const, net: 10_000, tax: 1_900 }];
  const zwanzigProzent = { verschieden: false, privatteil: [{ rate: 1900, base: 2_000, tax: 380 }] };

  it("hält an, wenn eine Entnahme das andere Vorzeichen als ihre Position hat, auch beim selben Verhältnis (Nachprüfung #4240)", () => {
    // 20 % von 1.000,00 € und eine Gutschrift über 500,00 €, deren „Entnahme“ +100,00 € statt −100,00 € ist
    const positionen = aufstellung([mitEntnahme([80_000, 15_200], [20_000, 3_800]), mitEntnahme([-60_000, -11_400], [10_000, 1_900])]);
    expect(abrechnungPrivatteil(differenz, positionen)).toEqual({ verschieden: true });
  });

  it("eine Entnahme mit anderem Vorzeichen als ihre Position passt zu keinem Satz (Nachprüfung #4240)", () => {
    expect(entnahmePasstZuProzent({ net: 10_000, tax: 1_900 }, { net: 2_000, tax: 380 }, 20)).toBe(true);
    expect(entnahmePasstZuProzent({ net: -10_000, tax: -1_900 }, { net: -2_000, tax: -380 }, 20)).toBe(true);
    expect(entnahmePasstZuProzent({ net: 10_000, tax: 1_900 }, { net: -2_000, tax: -380 }, 20)).toBe(false);
  });

  describe("derselbe Prozentsatz trotz verteilter Rundungscents", () => {
    it("erkennt 20 % an zwei Positionen, wie die Auslesung sie verteilt", () => {
      // 428,81 € + 81,47 € und 714,98 € + 135,85 €: 20 % der Summe von 1.361,11 € sind 272,22 €, davon 43,46 € Steuer. Der
      // Cent fällt nach dem größten Rest auf eine der Positionen, einzeln ergibt ihr Betrag 20 % nicht mehr genau
      const zeilen = [
        { net: 42_881, tax: 8_147 },
        { net: 71_498, tax: 13_585 },
      ];
      const teile = bruttoAnteileGruppe(zeilen.map((betrag) => ({ betrag, anteil: { prozent: 20 } })));
      const positionen = aufstellung(teile.map((t) => mitEntnahme([t.business.net, t.business.tax], [t.private.net, t.private.tax])));
      expect(abrechnungPrivatteil(differenz, positionen)).toEqual(zwanzigProzent);
    });

    it.each([2, 3, 8, 20])("erkennt den Satz bei %i Positionen, für Kosten wie für ein Guthaben", (anzahl) => {
      for (const prozent of [1, 18.75, 20, 33.33, 50, 81.25, 99]) {
        for (const vorzeichen of [1, -1]) {
          const zeilen = Array.from({ length: anzahl }, (_, i) => {
            const net = vorzeichen * (1_237 + 7_919 * i);
            return { net, tax: taxOf(net, 1900) };
          });
          const teile = bruttoAnteileGruppe(zeilen.map((betrag) => ({ betrag, anteil: { prozent } })));
          const positionen = aufstellung(teile.map((t) => mitEntnahme([t.business.net, t.business.tax], [t.private.net, t.private.tax])));
          const { private: privat } = bruttoAnteile({ net: -10_000, tax: -1_900 }, prozent);
          expect(abrechnungPrivatteil([{ taxRate: 1900, net: -10_000, tax: -1_900 }], positionen), `${prozent} %`).toEqual({
            verschieden: false,
            privatteil: [{ rate: 1900, base: privat.net, tax: privat.tax }],
          });
        }
      }
    });

    it("rechnet über mehrere Steuersätze mit einem Satz", () => {
      // 20 % von 510,28 € zu 19 % und 107,00 € + 0,02 € Rundung zu 7 %; die Differenz trägt beide Sätze
      const positionen = aufstellung([
        mitEntnahme([34_304, 6_518], [8_577, 1_629]),
        mitEntnahme([57_199, 10_868], [14_299, 2_717]),
        mitEntnahme([8_002, 560], [2_001, 140], { taxRate: 700 }),
      ]);
      expect(abrechnungPrivatteil([...differenz, { taxRate: 700, net: 1_000, tax: 70 }], positionen)).toEqual({
        verschieden: false,
        privatteil: [
          { rate: 1900, base: 2_000, tax: 380 },
          { rate: 700, base: 200, tax: 14 },
        ],
      });
    });

    it("nimmt bei einer Fläche deren Satz auch für die Position mit demselben Prozentsatz", () => {
      // 3 von 16 Teilen privat sind 18,75 %; die zweite Position trägt 18,75 % als Prozentsatz, um einen Cent verschoben
      const positionen = aufstellung([
        mitEntnahme([5_258, 999], [1_213, 230], { flaeche: { kind: "area", business: 13, total: 16 } }),
        mitEntnahme([34_842, 6_620], [8_039, 1_528]),
      ]);
      const { private: privat } = bruttoAnteile({ net: 10_000, tax: 1_900 }, 18.75);
      expect(abrechnungPrivatteil(differenz, positionen)).toEqual({ verschieden: false, privatteil: [{ rate: 1900, base: privat.net, tax: privat.tax }] });
    });

    it("nimmt keinen ganzen Prozentsatz, den die Summe der Positionen ausschließt", () => {
      // 18,75 % von 9,46 € sind 1,77 €; 19 % wären 1,80 €. Jede Position für sich ließe beides zu
      const zeilen = [260, 265, 270].map((net) => ({ net, tax: taxOf(net, 1900) }));
      const teile = bruttoAnteileGruppe(zeilen.map((betrag) => ({ betrag, anteil: { prozent: 18.75 } })));
      const positionen = aufstellung(teile.map((t) => mitEntnahme([t.business.net, t.business.tax], [t.private.net, t.private.tax])));
      expect(abrechnungPrivatteil([{ taxRate: 1900, net: 795, tax: 151 }], positionen)).toEqual({
        verschieden: false,
        privatteil: [{ rate: 1900, base: 149, tax: 28 }],
      });
    });

    // Plus neben Minus und einzeln geänderte Positionen runden je für sich: Ihre Summe liegt weiter neben dem Anteil
    it.each([
      // 47,07 € und −30,67 € netto; 5 % von 19,52 € sind 0,98 €
      [
        "Plus und Minus",
        [1_640, 312],
        [
          [4_472, 850, 235, 45],
          [-2_913, -553, -154, -29],
        ],
        [82, 16],
      ],
      // Sechs Entnahmen zu 5 %, jede einzeln gerundet
      [
        "einzeln gerundeten Positionen",
        [10_000, 1_900],
        [
          [424, 81, 23, 4],
          [264, 50, 14, 3],
          [268, 51, 14, 3],
          [215, 41, 12, 2],
          [342, 65, 19, 3],
          [233, 44, 13, 2],
        ],
        [500, 95],
      ],
    ] as const)("findet 5 %% bei %s", (_name, [net, tax], zeilen, [base, steuer]) => {
      const positionen = aufstellung(zeilen.map(([n, t, pn, pt]) => mitEntnahme([n, t], [pn, pt])));
      expect(abrechnungPrivatteil([{ taxRate: 1900, net, tax }], positionen)).toEqual({ verschieden: false, privatteil: [{ rate: 1900, base, tax: steuer }] });
    });

    it("lässt sich von einer kostenlosen Zeile und einer Centzeile ohne Entnahme nicht aufhalten", () => {
      // 20 % von 0,02 € sind gerundet 0,00 €: Haben speichert dann keine Entnahme
      const positionen = [position({ net: 8_000, tax: 1_520 }), position({ category: "privatentnahme", net: 2_000, tax: 380, parentId: 1 })];
      expect(abrechnungPrivatteil(differenz, [...positionen, position({ net: 0, tax: 0 }), position({ net: 2, tax: 0 })])).toEqual(zwanzigProzent);
    });
  });

  it("erkennt 99 % auch, wenn vom betrieblichen Teil einer kleinen Position nichts bleibt", () => {
    // 99 % von 0,36 € sind gerundet der ganze Betrag; gespeichert steht dann nur die Entnahme
    const positionen = [...aufstellung([mitEntnahme([100, 19], [9_900, 1_881])]), position({ category: "privatentnahme", net: 30, tax: 6 })];
    expect(abrechnungPrivatteil(differenz, positionen)).toEqual({ verschieden: false, privatteil: [{ rate: 1900, base: 9_900, tax: 1_881 }] });
  });

  describe("wirklich verschiedene Anteile halten weiter an", () => {
    const teilen = (net: number, prozent: number) => {
      const { business, private: privat } = bruttoAnteile({ net, tax: taxOf(net, 1900) }, prozent);
      return mitEntnahme([business.net, business.tax], [privat.net, privat.tax]);
    };

    it.each([
      [20, 30, 25],
      [20, 25, 50],
      [20, 21, 300],
      [18.75, 19, 2_000],
      [33, 33.33, 2_000],
    ])("%d % und %d % ab %d Cent netto", (a, b, abCent) => {
      for (const net of [abCent, 2 * abCent + 1, 7 * abCent + 3, 100_000])
        expect(abrechnungPrivatteil(differenz, aufstellung([teilen(net, a), teilen(net, b)])), `${net} Cent`).toEqual({ verschieden: true });
    });

    it("20 % neben einer Position ohne Privatanteil und neben einer ganz privaten", () => {
      const zwanzig = aufstellung([teilen(1_000, 20)]);
      expect(abrechnungPrivatteil(differenz, [...zwanzig, position({ net: 10, tax: 2 })])).toEqual({ verschieden: true });
      expect(abrechnungPrivatteil(differenz, [...zwanzig, position({ category: "privatentnahme", net: 5, tax: 1 })])).toEqual({ verschieden: true });
    });

    it("eine ganz private Position neben einer rein betrieblichen, auch zu wenigen Cent", () => {
      const positionen = [position({ category: "privatentnahme", net: 1_000, tax: 190 }), position({ net: 5, tax: 1 })];
      expect(abrechnungPrivatteil(differenz, positionen)).toEqual({ verschieden: true });
    });

    it("zwei Flächen, und eine Fläche neben einem anderen Prozentsatz", () => {
      const flaeche = (net: number, business: number, total: number) => {
        const { business: b, private: p } = bruttoAnteile({ net, tax: taxOf(net, 1900) }, 100 - (business * 100) / total);
        return mitEntnahme([b.net, b.tax], [p.net, p.tax], { flaeche: { kind: "area", business, total } });
      };
      expect(abrechnungPrivatteil(differenz, aufstellung([flaeche(20, 4, 5), flaeche(20, 3, 4)]))).toEqual({ verschieden: true });
      expect(abrechnungPrivatteil(differenz, aufstellung([flaeche(5_000, 4, 5), teilen(5_000, 21)]))).toEqual({ verschieden: true });
    });

    it("dieselbe Entnahme mit der Steuer eines anderen Anteils", () => {
      // 200,00 € von 1.000,00 € netto, aber 3,80 € statt 38,00 € Steuer: Brutto und Steuer ergeben keinen gemeinsamen Satz
      const positionen = aufstellung([mitEntnahme([80_000, 15_200], [20_000, 380]), mitEntnahme([80_000, 15_200], [20_000, 3_800])]);
      expect(abrechnungPrivatteil(differenz, positionen)).toEqual({ verschieden: true });
    });
  });
});

describe("prozentAusNetto: der gemeinsame Satz von Entnahmen, deren Steuer nicht stimmt", () => {
  const entnahmen = (werte: readonly (readonly [number, number])[]) => werte.map(([gesamt, privat]) => ({ taxRate: 1900 as const, gesamt, privat }));

  it("lässt zwei Cent Spielraum und nimmt den ganzen Prozentsatz zuerst", () => {
    // 30 % von 263,45 € sind 79,04 €, von 302,17 € 90,65 €; das Netto ist der Rest aus Brutto und Steuer
    expect(
      prozentAusNetto(
        entnahmen([
          [26_345, 7_905],
          [30_217, 9_064],
        ]),
      ),
    ).toBe(30);
    expect(
      prozentAusNetto(
        entnahmen([
          [26_345, 7_902],
          [30_217, 9_066],
        ]),
      ),
    ).toBe(30);
  });

  it("nimmt keinen ganzen Prozentsatz, den die Summe ausschließt", () => {
    const netto = [761, 746, 426, 519, 470, 540, 659, 505];
    // 18,75 % je Position; 19 % ergäben zusammen 8,79 € statt 8,67 €
    expect(prozentAusNetto(entnahmen(netto.map((n) => [n, Math.round(n * 0.1875)] as const)))).not.toBe(19);
  });

  it("findet keinen Satz bei verschiedenen Anteilen oder ohne Entnahme", () => {
    expect(
      prozentAusNetto(
        entnahmen([
          [100_000, 20_000],
          [100_000, 30_000],
        ]),
      ),
    ).toBeNull();
    expect(prozentAusNetto([])).toBeNull();
  });
});
