import { describe, expect, it } from "vitest";
import { ACCOUNTS } from "./kontenplan.ts";
import { istSteuerkonto } from "./steuerkonten.ts";
import {
  folgeKost1,
  type Kost1Betrag,
  kost1DesBelegs,
  kost1Geteilt,
  type Kost1JeSatz,
  kost1Negiert,
  kost1Summe,
  kost1WieRest,
  kost1Zuwachs,
  korrekturNachKost1,
  mitErloesOhneKost1,
  nachKost1,
  steuerzeilen,
  summeJeKost1,
} from "./steuer-kost1.ts";

const summe = (teile: readonly Kost1Betrag[]) => teile.reduce((s, t) => s + t.betrag, 0);

describe("nachKost1", () => {
  it("teilt nach Gewicht, die Summe stimmt exakt", () => {
    const teile = nachKost1(634, [
      { kost1: "A", betrag: 1_111 },
      { kost1: "B", betrag: 2_222 },
    ]);
    expect(teile).toEqual([
      { kost1: "A", betrag: 211 },
      { kost1: "B", betrag: 423 },
    ]);
    expect(summe(teile)).toBe(634);
  });

  it("die Reihenfolge der Gewichte spielt keine Rolle", () => {
    const gewichte = [
      { kost1: "B", betrag: 333 },
      { kost1: "C", betrag: 334 },
      { kost1: "A", betrag: 333 },
    ];
    expect(nachKost1(1, gewichte)).toEqual(nachKost1(1, [...gewichte].reverse()));
    expect(summe(nachKost1(1, gewichte))).toBe(1);
  });

  it("fasst gleiche KOST1 zusammen, null ist eine eigene Gruppe", () => {
    expect(
      nachKost1(300, [
        { kost1: "A", betrag: 100 },
        { kost1: null, betrag: 100 },
        { kost1: "A", betrag: 100 },
      ]),
    ).toEqual([
      { kost1: "A", betrag: 200 },
      { kost1: null, betrag: 100 },
    ]);
  });

  it("eine Gruppe bekommt alles; ohne Gewichte oder bei Summe 0 bleibt es ohne Kostenstelle", () => {
    expect(nachKost1(190, [{ kost1: "A", betrag: 1_000 }])).toEqual([{ kost1: "A", betrag: 190 }]);
    expect(nachKost1(190, [])).toEqual([{ kost1: null, betrag: 190 }]);
    expect(
      nachKost1(190, [
        { kost1: "A", betrag: 500 },
        { kost1: "B", betrag: -500 },
      ]),
    ).toEqual([{ kost1: null, betrag: 190 }]);
    expect(nachKost1(190, [{ kost1: "A", betrag: 0 }])).toEqual([{ kost1: null, betrag: 190 }]);
  });

  it("Gutschrift: negative Gewichte und negativer Betrag ergeben dieselben Anteile mit umgekehrtem Vorzeichen", () => {
    const gewichte = [
      { kost1: "A", betrag: 6_000 },
      { kost1: "B", betrag: 4_000 },
    ];
    const gutschrift = nachKost1(
      -1_900,
      gewichte.map((g) => ({ ...g, betrag: -g.betrag })),
    );
    expect(gutschrift).toEqual([
      { kost1: "A", betrag: -1_140 },
      { kost1: "B", betrag: -760 },
    ]);
    expect(summe(nachKost1(-7, gewichte))).toBe(-7);
  });
});

describe("kost1Zuwachs", () => {
  const gewichte = [
    { kost1: "A", betrag: 3_333 },
    { kost1: "B", betrag: 3_333 },
    { kost1: "C", betrag: 3_334 },
  ];

  it("aufaddiert über drei Teilzahlungen ergibt es je KOST1 genau nachKost1(gesamt)", () => {
    // Bis zum jeweiligen Stand bezahlte Steuer von insgesamt 1 900: nach der ersten, zweiten und dritten Teilzahlung
    const staende = [0, 400, 1_330, 1_900];
    const summiert = new Map<string | null, number>();
    for (const [i, nachher] of staende.slice(1).entries()) {
      for (const { kost1, betrag } of kost1Zuwachs(gewichte, staende[i]!, nachher)) summiert.set(kost1, (summiert.get(kost1) ?? 0) + betrag);
    }
    const gesamt = new Map(nachKost1(1_900, gewichte).map(({ kost1, betrag }) => [kost1, betrag]));
    expect(summiert).toEqual(gesamt);
    expect([...summiert.values()].reduce((s, b) => s + b, 0)).toBe(1_900);
  });

  it("jeder Zuwachs hat genau die Summe der Zahlung", () => {
    expect(summe(kost1Zuwachs(gewichte, 400, 1_330))).toBe(930);
  });
});

describe("summeJeKost1", () => {
  it("fasst je KOST1 zusammen und gibt einen Rest der Gruppe ohne Kostenstelle", () => {
    expect(
      summeJeKost1(
        [
          { kost1: "A", betrag: 100 },
          { kost1: "A", betrag: 50 },
          { kost1: "B", betrag: 0 },
        ],
        160,
      ),
    ).toEqual([
      { kost1: "A", betrag: 150 },
      { kost1: null, betrag: 10 },
    ]);
  });
});

describe("steuerzeilen", () => {
  const zeile = (betrag: number) => ({ account: "1776", debit: 0, credit: betrag, taxCode: "USt19" as const });

  it("ein Teil bleibt eine Zeile ohne euerGruppierung, KOST1 nur wenn vorhanden", () => {
    expect(steuerzeilen([{ kost1: null, betrag: 190 }], 0, zeile)).toEqual([zeile(190)]);
    expect(steuerzeilen([{ kost1: "A", betrag: 190 }], 0, zeile)).toEqual([{ ...zeile(190), kost1: "A" }]);
  });

  it("mehrere Teile tragen den Index des Satzes und nie KOST2", () => {
    const zeilen = steuerzeilen(
      [
        { kost1: "A", betrag: 114 },
        { kost1: "B", betrag: 0 },
        { kost1: "C", betrag: 76 },
      ],
      1,
      zeile,
    );
    expect(zeilen).toEqual([
      { ...zeile(114), kost1: "A", euerGruppierung: 1 },
      { ...zeile(76), kost1: "C", euerGruppierung: 1 },
    ]);
  });
});

describe("istSteuerkonto", () => {
  it.each(["SKR03", "SKR04"] as const)("%s: alle Steuerkonten, kein Erlös-, Aufwands- oder Personenkonto", (kr) => {
    const a = ACCOUNTS[kr];
    const steuer = [
      ...Object.values(a.ust),
      ...Object.values(a.ustNichtFaellig),
      ...Object.values(a.vorsteuer),
      a.vorsteuerNochNichtAbziehbar,
      a.ustRc,
      a.ustRcNochNichtEntstanden,
      a.vorsteuerRc,
      ...Object.values(a.vorsteuerIge),
      ...Object.values(a.ustIge),
    ];
    for (const konto of steuer) expect(istSteuerkonto(kr, konto), konto).toBe(true);
    for (const konto of [a.erloese[1900], a.forderungen, a.verbindlichkeiten, a.bank, a.skontiGewaehrt, a.privatentnahmen, "4530", "9999"]) {
      expect(istSteuerkonto(kr, konto), konto).toBe(false);
    }
  });

  it("die Nummern in SKR03 und SKR04 gehören nur zu ihrem Rahmen", () => {
    expect([istSteuerkonto("SKR03", "1576"), istSteuerkonto("SKR04", "1576")]).toEqual([true, false]);
    expect([istSteuerkonto("SKR04", "1406"), istSteuerkonto("SKR03", "1406")]).toEqual([true, false]);
  });
});

describe("folgeKost1", () => {
  const anteil = { rate: 1900, base: -200, tax: -38 } as const;
  const entgelt = new Map([
    [
      1900,
      [
        { kost1: "A", betrag: 100 },
        { kost1: "B", betrag: 100 },
      ],
    ],
  ] as const);

  it("teilt die Steuer wie das Entgelt", () => {
    expect(folgeKost1(entgelt, [], [anteil]).get(1900)).toEqual([
      { kost1: "A", base: -100, tax: -19 },
      { kost1: "B", base: -100, tax: -19 },
    ]);
  });

  it("nimmt schon gebuchte Steuer je KOST1 auf den Cent zurück (#3862)", () => {
    const steuer = new Map([
      [
        1900,
        [
          { kost1: "A", betrag: 20 },
          { kost1: "B", betrag: 18 },
        ],
      ],
    ] as const);
    expect(folgeKost1(entgelt, [], [anteil], { steuerGewichte: steuer }).get(1900)).toEqual([
      { kost1: "A", base: -100, tax: -20 },
      { kost1: "B", base: -100, tax: -18 },
    ]);
  });
});

/** Rechnung über 1.000 € „PV“ und 100 € „LEHRE“, 595 € sind bezahlt; die Korrektur nimmt „LEHRE“ zurück (Beispiel aus #3909) */
describe("folgeKost1 gegen den gebuchten Stand (#3909)", () => {
  const nurPv = new Map([
    [
      1900,
      [
        { kost1: "PV", betrag: 100_000 },
        { kost1: "LEHRE", betrag: 10_000 },
        { kost1: "LEHRE", betrag: -10_000 },
      ],
    ],
  ] as const);
  const haelfte = { rate: 1900, base: 50_000, tax: 9_500 } as const;

  it("trägt je KOST1 den Unterschied zu dem, was nach der Korrektur bleibt", () => {
    const gebucht: Kost1JeSatz = new Map([
      [
        1900,
        [
          { kost1: "PV", base: 45_455, tax: 8_636 },
          { kost1: "LEHRE", base: 4_545, tax: 864 },
        ],
      ],
    ]);
    expect(folgeKost1(nurPv, [haelfte], [haelfte], { gebucht }).get(1900)).toEqual([
      { kost1: "PV", base: 54_545, tax: 10_364 },
      { kost1: "LEHRE", base: -4_545, tax: -864 },
    ]);
  });

  it("lässt Gebuchtes ohne KOST1 stehen, wenn jeder Erlös eine trägt", () => {
    const gebucht: Kost1JeSatz = new Map([[1900, [{ kost1: null, base: 50_000, tax: 9_500 }]]]);
    expect(folgeKost1(nurPv, [haelfte], [haelfte], { gebucht }).get(1900)).toEqual([{ kost1: "PV", base: 50_000, tax: 9_500 }]);
  });

  it("nimmt Gebuchtes ohne KOST1 zurück, wenn auch ein Erlös keine trägt", () => {
    const erloese = new Map([
      [
        1900,
        [
          { kost1: "PV", betrag: 100_000 },
          { kost1: null, betrag: 10_000 },
          { kost1: null, betrag: -10_000 },
        ],
      ],
    ] as const);
    const gebucht: Kost1JeSatz = new Map([
      [
        1900,
        [
          { kost1: "PV", base: 45_455, tax: 8_636 },
          { kost1: null, base: 4_545, tax: 864 },
        ],
      ],
    ]);
    expect(folgeKost1(erloese, [haelfte], [haelfte], { gebucht }).get(1900)).toEqual([
      { kost1: "PV", base: 54_545, tax: 10_364 },
      { kost1: null, base: -4_545, tax: -864 },
    ]);
  });

  // Feste Folge statt Zufall: Beträge und Gewichte aus einem linearen Generator, bei jedem Lauf dieselben
  it("endet nach jeder Folge von Zahlungen und Korrekturen auf den Cent beim heutigen Entgelt", () => {
    const zahl = (n: number, bis: number) => (n * 48_271) % bis;
    for (const lauf of Array.from({ length: 200 }, (_, i) => i + 1)) {
      const kostenstellen = ["A", "B", "C"].slice(0, 2 + (lauf % 2));
      const buchungen = [1, 2, 3, 4].map((n) => {
        const base = zahl(lauf * n + 7, 9_973) - 2_000;
        return { rate: 1900 as const, base, tax: Math.round(base * 0.19) };
      });
      const gewichteNach = (n: number) =>
        new Map([[1900 as const, kostenstellen.map((kost1, i) => ({ kost1, betrag: 1 + zahl(lauf * (i + 2) + n * 31, 8_191) }))]]);
      const gebucht: Kost1JeSatz[] = [];
      for (const [n, buchung] of buchungen.entries()) {
        const teile = folgeKost1(gewichteNach(n), buchungen.slice(0, n), [buchung], { gebucht: kost1Summe(...gebucht) });
        for (const feld of ["base", "tax"] as const) expect((teile.get(1900) ?? []).reduce((s, t) => s + t[feld], 0)).toBe(buchung[feld]);
        gebucht.push(teile);
      }
      for (const feld of ["base", "tax"] as const) {
        const gesamt = buchungen.reduce((s, b) => s + b[feld], 0);
        const jeKost1 = new Map(
          kost1Summe(...gebucht)
            .get(1900)!
            .map((t) => [t.kost1, t[feld]]),
        );
        for (const { kost1, betrag } of nachKost1(gesamt, gewichteNach(3).get(1900)!)) expect(jeKost1.get(kost1) ?? 0).toBe(betrag);
      }
    }
  });
});

describe("kost1Summe", () => {
  const stand: Kost1JeSatz = new Map([
    [
      1900,
      [
        { kost1: "A", base: 100, tax: 19 },
        { kost1: null, base: 50, tax: 10 },
      ],
    ],
    [700, [{ kost1: "A", base: 100, tax: 7 }]],
  ]);

  it("zählt je Satz und KOST1 zusammen", () => {
    expect(kost1Summe(stand, new Map([[1900, [{ kost1: "A", base: -40, tax: -8 }]]]))).toEqual(
      new Map([
        [
          1900,
          [
            { kost1: "A", base: 60, tax: 11 },
            { kost1: null, base: 50, tax: 10 },
          ],
        ],
        [700, [{ kost1: "A", base: 100, tax: 7 }]],
      ]),
    );
  });

  it("lässt leere Teile weg", () => {
    expect(kost1Summe(stand, kost1Negiert(stand)!)).toEqual(
      new Map([
        [1900, []],
        [700, []],
      ]),
    );
  });
});

describe("kost1Geteilt", () => {
  it("teilt Entgelt und Steuer nach je eigenen Gewichten", () => {
    // 1.000,00 € und 100,00 € netto, ein Skonto hat die Steuer bei LEHRE schon ganz gemindert
    const gewichte = {
      entgelt: new Map([
        [
          1900,
          [
            { kost1: "PV", betrag: 100_000 },
            { kost1: "LEHRE", betrag: 10_000 },
          ],
        ],
      ]),
      steuer: new Map([[1900, [{ kost1: "PV", betrag: 19_000 }]]]),
    };
    expect(kost1Geteilt([{ rate: 1900, base: 1_100, tax: 209 }], gewichte)).toEqual(
      new Map([
        [
          1900,
          [
            { kost1: "LEHRE", base: 100, tax: 0 },
            { kost1: "PV", base: 1_000, tax: 209 },
          ],
        ],
      ]),
    );
  });

  it("lässt einen Satz ohne Gewichte ganz ohne KOST1 stehen", () => {
    expect(kost1Geteilt([{ rate: 700, base: 100, tax: 7 }], { entgelt: new Map(), steuer: new Map() })).toEqual(
      new Map([[700, [{ kost1: null, base: 100, tax: 7 }]]]),
    );
  });
});

describe("kost1WieRest", () => {
  // Bezahlt ist zu viel bei LEHRE (18,14 €) und zu wenig bei PV: Die Erstattung über 9,58 € gleicht beides aus
  const rest = new Map([
    [
      1900,
      [
        { kost1: "PV", base: 4_507, tax: 856 },
        { kost1: "LEHRE", base: -9_549, tax: -1_814 },
      ],
    ],
  ]);
  const anteil = { rate: 1900 as const, base: -5_042, tax: -958 };

  it("teilt den Anteil, der den Rest genau erledigt, wie dieser steht", () => {
    expect(kost1WieRest([anteil], rest)).toEqual(rest);
  });

  it("gibt ein, zwei Cent aus Rundung dem größten Teil, die Summe bleibt die des Anteils", () => {
    const teile = kost1WieRest([{ ...anteil, base: -5_043, tax: -956 }], rest).get(1900);
    expect(teile).toEqual([
      { kost1: "PV", base: 4_507, tax: 856 },
      { kost1: "LEHRE", base: -9_550, tax: -1_812 },
    ]);
  });

  it("nennt keinen Satz, dessen Entgelt oder Steuer weiter abweicht oder der im Rest fehlt", () => {
    expect(kost1WieRest([{ ...anteil, base: -5_039 }], rest)).toEqual(new Map());
    expect(kost1WieRest([{ ...anteil, tax: -955 }], rest)).toEqual(new Map());
    expect(kost1WieRest([{ rate: 700, base: 0, tax: 0 }], rest)).toEqual(new Map());
    expect(kost1WieRest([{ rate: 700, base: 1, tax: 0 }], new Map([[700, []]]))).toEqual(new Map());
    expect(kost1WieRest([{ rate: 700, base: 0, tax: 0 }], new Map([[700, []]]))).toEqual(new Map([[700, []]]));
  });

  it("nimmt einen Rest mit Beträgen ohne KOST1 nur, wenn auch ein Erlös keine trägt", () => {
    const alt = new Map([[1900, [{ kost1: null, base: 1_000, tax: 190 }]]]);
    const summe = [{ rate: 1900 as const, base: 1_000, tax: 190 }];
    const pv = { kost1: "PV", betrag: 100_000 };
    expect(kost1WieRest(summe, alt, new Map([[1900, [pv]]]))).toEqual(new Map());
    expect(kost1WieRest(summe, alt, new Map([[1900, [pv, { kost1: null, betrag: 10_000 }]]]))).toEqual(alt);
  });
});

describe("Korrektur, die zu einem Satz nur die Kostenstelle umhängt (#3909)", () => {
  // −100,01 € ohne KOST1, dafür 60,00 € bei „A“ und 40,01 € bei „B“
  const erloese: Kost1Betrag[] = [
    { kost1: null, betrag: -10_001 },
    { kost1: "A", betrag: 6_000 },
    { kost1: "B", betrag: 4_001 },
  ];
  const taxes = [
    { rate: 1900, base: 0, tax: 0 },
    { rate: 700, base: -5_000, tax: -350 },
  ];
  const je = new Map([
    [1900, erloese],
    [700, [{ kost1: "A", betrag: -5_000 }]],
  ]);

  it("jede KOST1 trägt die Steuer auf ihren Erlös, zusammen 0", () => {
    const stand = kost1DesBelegs(taxes, je, true);
    expect(stand.get(1900)).toEqual(
      expect.arrayContaining([
        { kost1: null, base: -10_001, tax: -1_900 },
        { kost1: "A", base: 6_000, tax: 1_140 },
        { kost1: "B", base: 4_001, tax: 760 },
      ]),
    );
    expect(stand.get(700)).toEqual([{ kost1: "A", base: -5_000, tax: -350 }]);
  });

  it("an einer Rechnung bleibt es ohne Steuer, wie sie gebucht ist", () => {
    expect(kost1DesBelegs(taxes, je, false).get(1900)).toEqual([]);
  });

  it("ein Teil der Korrektur hängt denselben Teil um, sonst teilt die Summe wie nachKost1", () => {
    const halb = korrekturNachKost1(0, erloese, 1, 2);
    expect(summe(halb)).toBe(0);
    expect(halb.find(({ kost1 }) => kost1 === "A")).toEqual({ kost1: "A", betrag: 3_000 });
    const gewichte = erloese.slice(1);
    expect(korrekturNachKost1(634, gewichte, 1, 2)).toEqual(nachKost1(634, gewichte));
  });
});

describe("Korrektur, die Umsatz mit kleinem Nachlass umhängt", () => {
  // 5.000,00 € ohne KOST1, richtig wären 4.989,97 € bei „PV“
  const erloese: Kost1Betrag[] = [
    { kost1: null, betrag: -500_000 },
    { kost1: "PV", betrag: 498_997 },
  ];

  it("jede KOST1 trägt die Steuer auf ihren Erlös, nicht den Anteil an der kleinen Summe", () => {
    expect(kost1DesBelegs([{ rate: 1900, base: -1_003, tax: -191 }], new Map([[1900, erloese]]), true).get(1900)).toEqual([
      { kost1: "PV", base: 498_997, tax: 94_809 },
      { kost1: null, base: -500_000, tax: -95_000 },
    ]);
  });

  it("ein Teil davon hängt denselben Teil um; den Cent aus der Rundung trägt der größte", () => {
    expect(korrekturNachKost1(-95, erloese, 1, 10)).toEqual([
      { kost1: "PV", betrag: 49_900 },
      { kost1: null, betrag: -49_995 },
    ]);
  });

  it("gegenläufig zählt je KOST1: Plus und Minus bei derselben teilt die Summe wie nachKost1", () => {
    const gewichte = [...erloese.map((g) => ({ ...g, kost1: "PV" })), { kost1: "LEHRE", betrag: -2_000 }];
    expect(korrekturNachKost1(-571, gewichte, 1900, 10_000)).toEqual(nachKost1(-571, gewichte));
  });
});

describe("mitErloesOhneKost1 (#3909)", () => {
  const gewichte = new Map([[1900, [{ kost1: "A", betrag: 10_000 }]]]);
  const nurA: Kost1JeSatz = new Map([[1900, [{ kost1: "A", base: 10_000, tax: 1_900 }]]]);
  const korrektur: Kost1JeSatz = new Map([[1900, [{ kost1: null, base: 2_000, tax: 380 }]]]);
  const rest: Kost1JeSatz = new Map([
    [
      1900,
      [
        { kost1: "A", base: 5_000, tax: 950 },
        { kost1: null, base: 2_000, tax: 380 },
      ],
    ],
  ]);
  const anteile = [{ rate: 1900, base: 7_000, tax: 1_330 }];

  it("ein Rest ohne KOST1 zählt, wenn ein Beleg einen Erlös ohne KOST1 hat", () => {
    expect(kost1WieRest(anteile, rest, mitErloesOhneKost1(gewichte, [nurA, korrektur]))).toEqual(rest);
  });

  it("behält zu einem Satz mit Erlös ohne KOST1 die vorhandenen Gewichte und ergänzt nur „ohne KOST1“ mit 0 (Nachprüfung #4229)", () => {
    const zwei = new Map([...gewichte, [700, [{ kost1: "B", betrag: 3_000 }]]]);
    expect(mitErloesOhneKost1(zwei, [nurA, korrektur])).toEqual(
      new Map([
        [
          1900,
          [
            { kost1: "A", betrag: 10_000 },
            { kost1: null, betrag: 0 },
          ],
        ],
        [700, [{ kost1: "B", betrag: 3_000 }]],
      ]),
    );
  });

  it("sonst ist er Altbestand, und die Gewichte bleiben gleich", () => {
    expect(mitErloesOhneKost1(gewichte, [nurA])).toEqual(gewichte);
    expect(kost1WieRest(anteile, rest, mitErloesOhneKost1(gewichte, [nurA])).size).toBe(0);
  });

  // Die Rechnung kennt nur 19 %, erst die Korrektur berechnet zu 7 %
  const neuerSatz = (kost1: string | null): Kost1JeSatz => new Map([...nurA, [700, [{ kost1, base: 2_000, tax: 140 }]]]);
  const restNeu: Kost1JeSatz = new Map([
    [
      700,
      [
        { kost1: "A", base: 5_000, tax: 350 },
        { kost1: null, base: 2_000, tax: 140 },
      ],
    ],
  ]);
  const anteileNeu = [{ rate: 700, base: 7_000, tax: 490 }];

  it("gilt auch zu einem Satz, den erst die Korrektur einführt (#4223)", () => {
    expect(kost1WieRest(anteileNeu, restNeu, mitErloesOhneKost1(gewichte, [nurA, neuerSatz(null)]))).toEqual(restNeu);
    expect(kost1WieRest(anteileNeu, restNeu, mitErloesOhneKost1(new Map(), [neuerSatz(null)]))).toEqual(restNeu);
  });

  it("zu einem neuen Satz, dessen Erlöse alle eine KOST1 tragen, bleibt es Altbestand", () => {
    expect(mitErloesOhneKost1(gewichte, [nurA, neuerSatz("A")])).toEqual(gewichte);
    expect(kost1WieRest(anteileNeu, restNeu, mitErloesOhneKost1(gewichte, [nurA, neuerSatz("A")])).size).toBe(0);
  });
});
