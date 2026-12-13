import { describe, expect, it } from "vitest";
import { type DauerbelegBetrag, dauerbelegProbleme, dauerbelegSummen, KLEINBETRAG_AUFTEILUNG, parseEuro } from "@haben/core";
import { betragszeileAus, betragszeileAusVorlage, kleinbetraegeAus } from "./betragszeile.ts";
import {
  aendereVorlagenZeile,
  dauerbelegPlatzhalter,
  anteilMitFlaeche,
  flaechenBetraege,
  formularBetraege,
  nullNebenBetrag,
  satzSchonDarueber,
  satzVergeben,
  vorlagenBetraege,
  type VorlagenBetrag,
  zeilenAusVorlage,
  zeilenKategorie,
} from "./dauerbeleg.ts";

/* Beträge einer Dauerbeleg-Vorlage beim Speichern (#1975): Was das Formular schickt, entscheidet, welche Positionen der
 * nächste Beleg bucht. Telefon 30,00 € + 5,70 € und eine Privatentnahme 10,00 € + 1,90 € je Monat. */

const zeilen = [
  { taxRate: 1900 as const, net: 3_000, tax: 570 },
  { taxRate: 1900 as const, net: 1_000, tax: 190 },
];

describe("Beträge einer Dauerbeleg-Vorlage beim Speichern (#1975)", () => {
  it("beim Anlegen bekommt jede Zeile die gewählte Kategorie", () => {
    const gespeichert = vorlagenBetraege(zeilen, [{}, {}], { gewaehlt: "telefon", geladen: "sonstiges" });
    expect(gespeichert.map((a) => a.category)).toEqual(["telefon", "telefon"]);
  });

  it("Kategorie gewechselt: Zeilen mit der geladenen Kategorie ziehen mit, die Entnahme bleibt", () => {
    const gespeichert = vorlagenBetraege(
      zeilen,
      [
        { category: "telefon", description: "Telefon betrieblich" },
        { category: "privatentnahme", description: "25 % privat" },
      ],
      { gewaehlt: "internet", geladen: "telefon" },
    );
    expect(gespeichert.map((a) => a.category)).toEqual(["internet", "privatentnahme"]);
    expect(gespeichert.map((a) => a.description)).toEqual(["Telefon betrieblich", "25 % privat"]);
  });

  it("ohne Wechsel bleibt die Zeilenkategorie, wie sie geladen wurde", () => {
    const gespeichert = vorlagenBetraege(zeilen, [{ category: "telefon" }, { category: "privatentnahme" }], {
      gewaehlt: "telefon",
      geladen: "telefon",
    });
    expect(gespeichert.map((a) => a.category)).toEqual(["telefon", "privatentnahme"]);
  });

  it("eine Zeile ohne eigene Kategorie bekommt die gewählte Kategorie; Netto, Steuer und Satz gehen unverändert durch", () => {
    const gespeichert = vorlagenBetraege(zeilen, [{}, {}], { gewaehlt: "internet", geladen: "telefon" });
    expect(gespeichert.map((a) => a.category)).toEqual(["internet", "internet"]);
    expect(gespeichert.map((a) => [a.taxRate, a.net, a.tax])).toEqual([
      [1900, 3_000, 570],
      [1900, 1_000, 190],
    ]);
  });
});

describe("Neue Zeile in einer Vorlage mit Positionen (#1975)", () => {
  it("bekommt die Kategorie der Vorlage", () => {
    // Bestehende Vorlage mit Positionen, im Formular kommt eine Satzzeile dazu („+ Steuersatz“): Sie hat noch keine
    // eigene Kategorie
    const betraege = [
      { taxRate: 1900 as const, net: 1_000, tax: 190 },
      { taxRate: 700 as const, net: 500, tax: 35 },
    ];
    const zeilenEingabe = [{ category: "telefon" as const, description: "" }, { description: "" }];
    const gespeichert = vorlagenBetraege(betraege, zeilenEingabe, { gewaehlt: "telefon", geladen: "telefon" });
    expect(gespeichert.map((z) => z.category)).toEqual(["telefon", "telefon"]);
  });
});

describe("Vorlage mit Positionen laden und unverändert speichern (#1975)", () => {
  it("behält Kategorie und Beschreibung jeder Zeile, auch die der Entnahme", () => {
    // So lädt das Formular eine gespeicherte Vorlage (betragszeileAusVorlage) und schickt sie ohne Änderung zurück.
    // Fiele die Kategorie beim Laden weg, bekäme die Entnahme die Kategorie der Vorlage und würde betrieblich gebucht.
    const gespeichert = [
      { taxRate: 1900 as const, net: 3_000, tax: 570, category: "telefon", description: "Telefon betrieblich" },
      { taxRate: 1900 as const, net: 1_000, tax: 190, category: "privatentnahme", description: "25 % privat" },
    ];
    const formular = gespeichert.map((a, i) => betragszeileAusVorlage(i, a, true));
    const wieder = vorlagenBetraege(gespeichert, formular, { gewaehlt: "telefon", geladen: "telefon" });
    expect(wieder.map((a) => [a.category, a.description])).toEqual([
      ["telefon", "Telefon betrieblich"],
      ["privatentnahme", "25 % privat"],
    ]);
  });
});

describe("Schlüssel und Verweis der Entnahme beim Speichern (#1975)", () => {
  const a = "0b7c6a43-4a43-4f0e-9a26-3a3c1f5b2a01";
  const b = "0b7c6a43-4a43-4f0e-9a26-3a3c1f5b2a02";

  it("gehen unverändert mit, auch wenn die Zeilen anders stehen", () => {
    const gespeichert = vorlagenBetraege(
      [zeilen[1]!, zeilen[0]!],
      [
        { category: "privatentnahme", zeilenKey: b, parentKey: a },
        { category: "telefon", zeilenKey: a },
      ],
      { gewaehlt: "telefon", geladen: "telefon" },
    );
    expect(gespeichert.map((z) => [z.key, z.parentKey])).toEqual([
      [b, a],
      [a, undefined],
    ]);
  });

  it("ein Verweis, der nicht mehr passt, fällt weg: Zeile entfernt, anderer Satz", () => {
    const ohneZeile = vorlagenBetraege([zeilen[1]!], [{ category: "privatentnahme", zeilenKey: b, parentKey: a }], { gewaehlt: "telefon", geladen: "telefon" });
    expect(ohneZeile[0]).not.toHaveProperty("parentKey");
    const andererSatz = vorlagenBetraege(
      [zeilen[0]!, { ...zeilen[1]!, taxRate: 700 as const }],
      [
        { category: "telefon", zeilenKey: a },
        { category: "privatentnahme", zeilenKey: b, parentKey: a },
      ],
      { gewaehlt: "telefon", geladen: "telefon" },
    );
    expect(andererSatz[1]).not.toHaveProperty("parentKey");
  });

  it("ein Verweis, der nicht mehr passt, nimmt seine Fläche mit (#2812)", () => {
    // Die Fläche gehört an eine Entnahme mit Verweis: Bleibt der Verweis nicht, darf die Fläche nicht stehen bleiben, sonst
    // weist der Server den gespeicherten Stand als „Eine Fläche gibt es nur an einem Privatanteil“ ab.
    const flaeche = { kind: "area" as const, business: 14_770, total: 80_420 };
    const gespeichert = vorlagenBetraege(
      [
        { taxRate: 1900 as const, net: 18_370, tax: 3_490 },
        { taxRate: 700 as const, net: 81_630, tax: 15_510 },
      ],
      [
        { category: "miete", zeilenKey: a },
        { category: "privatentnahme", zeilenKey: b, parentKey: a, allocation: flaeche },
      ],
      { gewaehlt: "miete", geladen: "miete" },
    );
    expect(gespeichert[1]).not.toHaveProperty("parentKey");
    expect(gespeichert[1]).not.toHaveProperty("allocation");
  });

  it("überstehen Laden und unverändertes Speichern im Formular", () => {
    const geladen = [
      { taxRate: 1900 as const, net: 3_000, tax: 570, category: "telefon", key: a },
      { taxRate: 1900 as const, net: 1_000, tax: 190, category: "privatentnahme", key: b, parentKey: a },
    ];
    const formular = geladen.map((z, i) => betragszeileAusVorlage(i + 1, z, true));
    const wieder = vorlagenBetraege(geladen, formular, { gewaehlt: "telefon", geladen: "telefon" });
    expect(wieder.map((z) => [z.key, z.parentKey])).toEqual([
      [a, undefined],
      [b, a],
    ]);
  });
});

/*
 * Umgestellte Vorlagen im Formular (#1975): Laden und unverändert speichern ergibt dieselben Zeilen, wie die Migration sie
 * schrieb. So liest das Formular die Felder beim Speichern (betragAus in DauerbelegForm.tsx).
 */
type Gespeichert = {
  taxRate: 1900 | 700 | 0;
  net: number;
  tax: number;
  category: string;
  description: string;
  key: string;
  parentKey?: string;
  allocation?: { kind: "area"; business: number; total: number } | null;
};

function ladenUndSpeichern(gespeichert: Gespeichert[], nachweis: "ausweis" | "kleinbetrag") {
  const formular = gespeichert.map((a, i) => betragszeileAusVorlage(i + 1, a, true, nullNebenBetrag(gespeichert, i)));
  const fehler = formular.map((_, i) => satzSchonDarueber(formular, i, { gewaehlt: "telefon", geladen: "telefon" }));
  const klein = kleinbetraegeAus(formular);
  // Die Betragszeile kennt am Beleg auch einen eigenen Satz (#696); die Vorlage nimmt wie DauerbelegForm nur 19, 7 und 0 %
  const betraege = formular.map((z, i) => {
    const taxRate = z.taxRate as VorlagenBetrag["taxRate"];
    return nachweis === "kleinbetrag" ? { taxRate, ...klein[i]! } : { taxRate, net: parseEuro(z.net)!, tax: parseEuro(z.tax)! };
  });
  return { fehler, gespeichert: vorlagenBetraege(betraege, formular, { gewaehlt: "telefon", geladen: "telefon" }) };
}

describe("Umgestellte Vorlage laden und unverändert speichern (#1975)", () => {
  const k = (n: number) => `0b7c6a43-4a43-4f0e-9a26-3a3c1f5b2a0${n}`;

  it("40 % privat: dieselben Beträge, Schlüssel und Verweise; der Satz der Entnahme ist kein doppelter Satz", () => {
    const migriert: Gespeichert[] = [
      { taxRate: 1900, net: 2_528, tax: 480, category: "telefon", description: "", key: k(1) },
      { taxRate: 1900, net: 1_685, tax: 320, category: "privatentnahme", description: "", key: k(2), parentKey: k(1) },
      { taxRate: 700, net: 600, tax: 42, category: "telefon", description: "", key: k(3) },
      { taxRate: 700, net: 400, tax: 28, category: "privatentnahme", description: "", key: k(4), parentKey: k(3) },
    ];
    const { fehler, gespeichert } = ladenUndSpeichern(migriert, "ausweis");
    expect(fehler).toEqual([false, false, false, false]);
    expect(gespeichert).toEqual(migriert);
  });

  it("100 % privat: die betriebliche Zeile ohne Betrag steht mit 0,00 da und bleibt", () => {
    const migriert: Gespeichert[] = [
      { taxRate: 1900, net: 0, tax: 0, category: "telefon", description: "", key: k(1) },
      { taxRate: 1900, net: 1_000, tax: 190, category: "privatentnahme", description: "", key: k(2), parentKey: k(1) },
    ];
    expect(betragszeileAusVorlage(1, migriert[0]!, true, nullNebenBetrag(migriert, 0)).net).toBe("0,00");
    expect(ladenUndSpeichern(migriert, "ausweis").gespeichert).toEqual(migriert);
  });

  it("Kleinbetragsrechnung 39,99 € mit 20 % privat: die Steuer bleibt auf den Cent, je Zeile neu aufgeteilt wiche sie ab", () => {
    const migriert: Gespeichert[] = [
      { taxRate: 1900, net: 2_689, tax: 510, category: "telefon", description: "", key: k(1) },
      { taxRate: 1900, net: 672, tax: 128, category: "privatentnahme", description: "", key: k(2), parentKey: k(1) },
    ];
    expect(ladenUndSpeichern(migriert, "kleinbetrag").gespeichert).toEqual(migriert);
  });

  it("Kleinbetragsrechnung 39,99 € mit 20 % privat, ein Endbetrag geändert: der Satz wird je Zeile neu aufgeteilt und lässt sich speichern", () => {
    const migriert: Gespeichert[] = [
      { taxRate: 1900, net: 2_689, tax: 510, category: "telefon", description: "", key: k(1) },
      { taxRate: 1900, net: 672, tax: 128, category: "privatentnahme", description: "", key: k(2), parentKey: k(1) },
    ];
    const vorlage = { nextDate: "2026-12-01", endDate: null, category: "telefon", taxShown: false, kleinbetrag: true };
    const mitEndbetrag = (i: number, gross: string) => {
      const formular = migriert.map((a, j) => betragszeileAusVorlage(j + 1, a, true, nullNebenBetrag(migriert, j)));
      formular[i] = { ...formular[i]!, gross };
      const klein = kleinbetraegeAus(formular);
      return vorlagenBetraege(
        formular.map((z, j) => ({ taxRate: z.taxRate as VorlagenBetrag["taxRate"], ...klein[j]! })),
        formular,
        { gewaehlt: "telefon", geladen: "telefon" },
      );
    };
    // Betriebliche Zeile 32,99 €, 32,04 €, 30,04 € (je Satz zusammen wiche die Steuer um einen Cent ab), oder nur die Entnahme
    for (const [i, gross] of [
      [0, "32,99"],
      [0, "32,04"],
      [0, "30,04"],
      [1, "8,04"],
    ] as const) {
      const amounts = mitEndbetrag(i, gross);
      expect(dauerbelegProbleme({ ...vorlage, amounts: amounts as DauerbelegBetrag[] }), `${gross}`).not.toContain(KLEINBETRAG_AUFTEILUNG);
      expect(amounts.map((a) => [a.key, a.parentKey])).toEqual([
        [k(1), undefined],
        [k(2), k(1)],
      ]);
    }
    // Je Zeile aufgeteilt wie am Beleg: 32,99 € → 27,72 € + 5,27 €, die unveränderte Entnahme 8,00 € → 6,72 € + 1,28 €
    expect(mitEndbetrag(0, "32,99").map((a) => [a.net, a.tax])).toEqual([
      [2_772, 527],
      [672, 128],
    ]);
  });

  it("Kleinbetragsrechnung 39,99 € mit 20 % privat, Entnahmezeile entfernt: verbleibende Zeile wird neu aufgeteilt und lässt sich speichern", () => {
    const migriert: Gespeichert[] = [
      { taxRate: 1900, net: 2_689, tax: 510, category: "telefon", description: "", key: k(1) },
      { taxRate: 1900, net: 672, tax: 128, category: "privatentnahme", description: "", key: k(2), parentKey: k(1) },
    ];
    const vorlage = { nextDate: "2026-12-01", endDate: null, category: "telefon", taxShown: false, kleinbetrag: true };
    const formular = migriert.map((a, j) => betragszeileAusVorlage(j + 1, a, true, nullNebenBetrag(migriert, j))).slice(0, 1);
    const klein = kleinbetraegeAus(formular);
    const amounts = vorlagenBetraege(
      formular.map((z, j) => ({ taxRate: z.taxRate as VorlagenBetrag["taxRate"], ...klein[j]! })),
      formular,
      { gewaehlt: "telefon", geladen: "telefon" },
    );
    expect(dauerbelegProbleme({ ...vorlage, amounts: amounts as DauerbelegBetrag[] })).not.toContain(KLEINBETRAG_AUFTEILUNG);
    // 31,99 € zu 19 % → 26,88 € + 5,11 € (nicht mehr die gespeicherten 26,89 € + 5,10 €)
    expect(amounts.map((a) => [a.net, a.tax])).toEqual([[2_688, 511]]);
  });

  it("Kleinbetragsrechnung 39,99 € mit 20 % privat, Steuersatz der Entnahme geändert: alter Satz wird neu aufgeteilt und lässt sich speichern", () => {
    const migriert: Gespeichert[] = [
      { taxRate: 1900, net: 2_689, tax: 510, category: "telefon", description: "", key: k(1) },
      { taxRate: 1900, net: 672, tax: 128, category: "privatentnahme", description: "", key: k(2), parentKey: k(1) },
    ];
    const vorlage = { nextDate: "2026-12-01", endDate: null, category: "telefon", taxShown: false, kleinbetrag: true };
    const formular = migriert.map((a, j) => betragszeileAusVorlage(j + 1, a, true, nullNebenBetrag(migriert, j)));
    formular[1] = { ...formular[1]!, taxRate: 700 };
    const klein = kleinbetraegeAus(formular);
    const amounts = vorlagenBetraege(
      formular.map((z, j) => ({ taxRate: z.taxRate as VorlagenBetrag["taxRate"], ...klein[j]! })),
      formular,
      { gewaehlt: "telefon", geladen: "telefon" },
    );
    expect(dauerbelegProbleme({ ...vorlage, amounts: amounts as DauerbelegBetrag[] })).not.toContain(KLEINBETRAG_AUFTEILUNG);
    expect(amounts.map((a) => [a.taxRate, a.net, a.tax])).toEqual([
      [1900, 2_688, 511],
      [700, 748, 52],
    ]);
  });

  it("Vorlage mit Steuerausweis und 1 Cent Abweichung auf Kleinbetragsrechnung umgestellt: wird aus dem Endbetrag neu aufgeteilt", () => {
    const ausweis: Gespeichert[] = [{ taxRate: 1900, net: 3_362, tax: 637, category: "telefon", description: "", key: k(1) }];
    const vorlage = { nextDate: "2026-12-01", endDate: null, category: "telefon", taxShown: false, kleinbetrag: true };
    const formular = ausweis.map((a, j) => betragszeileAusVorlage(j + 1, a, true));
    const klein = kleinbetraegeAus(formular);
    const amounts = vorlagenBetraege(
      formular.map((z, j) => ({ taxRate: z.taxRate as VorlagenBetrag["taxRate"], ...klein[j]! })),
      formular,
      { gewaehlt: "telefon", geladen: "telefon" },
    );
    expect(dauerbelegProbleme({ ...vorlage, amounts: amounts as DauerbelegBetrag[] })).not.toContain(KLEINBETRAG_AUFTEILUNG);
    // 39,99 € zu 19 % → 33,61 € + 6,38 € (nicht die gespeicherten 33,62 € + 6,37 €)
    expect(amounts.map((a) => [a.net, a.tax])).toEqual([[3_361, 638]]);
  });

  it("derselbe Satz zweimal in derselben Kategorie bleibt ein Fehler", () => {
    const zeilen = [{ taxRate: 1900, category: "telefon" }, { taxRate: 1900 }];
    expect(satzSchonDarueber(zeilen, 1, { gewaehlt: "telefon", geladen: "telefon" })).toBe(true);
    expect(satzSchonDarueber(zeilen, 1, { gewaehlt: "internet", geladen: "internet" })).toBe(false);
  });

  it("ein Satz ist je Kategorie vergeben, nicht im ganzen Formular (#2816)", () => {
    const zeilen = [{ taxRate: 1900, category: "telefon" }, { taxRate: 1900, category: "internet" }, { taxRate: 700 }];
    // Telefon 19 % und Internet 19 % stehen nebeneinander; eine Zeile ohne eigene Kategorie trägt die der Vorlage
    expect(satzVergeben(zeilen, { gewaehlt: "telefon", geladen: "telefon" }, 1900)).toBe(true);
    expect(satzVergeben([{ taxRate: 1900, category: "telefon" }], { gewaehlt: "internet", geladen: "internet" }, 1900)).toBe(false);
    expect(satzVergeben([{ taxRate: 1900 }], { gewaehlt: "miete", geladen: "miete" }, 1900)).toBe(true);
    // Die Zeile ohne Kategorie gehört weiter zur Vorlage, auch wenn gerade eine Internetzeile ihren Satz wählt.
    expect(satzVergeben(zeilen, { gewaehlt: "telefon", geladen: "miete" }, 700, "internet")).toBe(false);
    // Die Zeile selbst zählt nicht: Ihre eigene Auswahl bleibt stehen
    expect(satzVergeben(zeilen, { gewaehlt: "telefon", geladen: "telefon" }, 1900, "telefon", 0)).toBe(false);
  });
});

describe("Fläche an der Position der Vorlage (#2812)", () => {
  const flaeche = { business: "14,77", total: "80,42" };
  const allocation = { kind: "area" as const, business: 14_770, total: 80_420 };
  const MIETE = "aaaaaaaa-1111-4111-8111-111111111111";
  const ENTNAHME = "bbbbbbbb-2222-4222-8222-222222222222";

  it("teilt die Position an der Fläche: 18,37 % betrieblich, 81,63 % privat", () => {
    const { betraege, allocation: jeZeile } = flaechenBetraege(
      [
        { taxRate: 1900 as const, net: 100_000, tax: 19_000 },
        { taxRate: 1900 as const, net: 0, tax: 0 },
      ],
      [
        { zeilenKey: MIETE, category: "miete" },
        { zeilenKey: ENTNAHME, category: "privatentnahme", parentKey: MIETE, flaeche },
      ],
    );
    // Zusammen wieder die eingegebene Zeile: 1.000,00 € netto und 190,00 € Vorsteuer
    expect(betraege.map((b) => [b.net, b.tax])).toEqual([
      [18_370, 3_490],
      [81_630, 15_510],
    ]);
    expect(jeZeile).toEqual([null, allocation]);
  });

  it("ohne Fläche bleiben die eingegebenen Beträge", () => {
    const { betraege, allocation: jeZeile } = flaechenBetraege(
      [{ taxRate: 1900 as const, net: 100_000, tax: 19_000 }],
      [{ zeilenKey: MIETE, category: "miete" }],
    );
    expect(betraege).toEqual([{ taxRate: 1900, net: 100_000, tax: 19_000 }]);
    expect(jeZeile).toEqual([null]);
  });

  it("die Entnahme trägt ihre Fläche in die Vorlage", () => {
    const gespeichert = vorlagenBetraege(
      [
        { taxRate: 1900 as const, net: 18_370, tax: 3_490 },
        { taxRate: 1900 as const, net: 81_630, tax: 15_510 },
      ],
      [
        { category: "miete", zeilenKey: MIETE },
        { category: "privatentnahme", zeilenKey: ENTNAHME, parentKey: MIETE, allocation },
      ],
      { gewaehlt: "miete", geladen: "miete" },
    );
    expect(gespeichert.map((a) => a.allocation ?? null)).toEqual([null, allocation]);
    // Der Verweis bleibt nur, wenn er auf eine betriebliche Zeile desselben Satzes zeigt
    expect(gespeichert.map((a) => a.parentKey ?? null)).toEqual([null, MIETE]);
  });
});

const vorlageMiete = { nextDate: "2026-12-01", endDate: null, category: "miete", taxShown: true, kleinbetrag: false };

/*
 * Fläche in einer gespeicherten Vorlage (#2812): Gespeichert trägt die Position den betrieblichen Rest und die Entnahme den
 * privaten Teil, zusammen den ganzen Betrag. Lädt das Formular beide als eigene Zeilen und teilt beim Speichern erneut, schrumpft
 * die Vorlage bei jedem Öffnen: aus 1.000,00 € werden 183,70 €, daraus 33,75 €. Der Beleg führt beide beim Laden zu einer
 * Zeile zusammen (zeilenAusGespeichert) und spaltet erst beim Speichern; die Vorlage muss dasselbe tun.
 */
describe("Fläche in einer gespeicherten Vorlage laden und speichern (#2812)", () => {
  const MIETE = "cccccccc-3333-4333-8333-333333333333";
  const ENTNAHME = "dddddddd-4444-4444-8444-444444444444";
  const allocation = { kind: "area" as const, business: 14_770, total: 80_420 };
  const gespeichert: Gespeichert[] = [
    { taxRate: 1900, net: 18_370, tax: 3_490, category: "miete", description: "", key: MIETE },
    { taxRate: 1900, net: 81_630, tax: 15_510, category: "privatentnahme", description: "", key: ENTNAHME, parentKey: MIETE, allocation },
  ];

  /** Der Weg des Formulars: Zeilen laden (zeilenAusVorlage), Beträge lesen, Flächen teilen, speichern (formularBetraege) */
  function formularRunde(flaeche?: { business: string; total: string }) {
    const geladen = zeilenAusVorlage(gespeichert);
    const formular = geladen.map((a, i) => betragszeileAusVorlage(i + 1, a, true, nullNebenBetrag(geladen, i)));
    if (flaeche) formular[1] = { ...formular[1]!, flaeche };
    const betraege = formular.map((z) => ({
      taxRate: z.taxRate as VorlagenBetrag["taxRate"],
      net: parseEuro(z.net) ?? 0,
      tax: parseEuro(z.tax) ?? 0,
    }));
    return formularBetraege(betraege, formular, { gewaehlt: "miete", geladen: "miete" });
  }

  it("unverändert gespeichert bleiben die Beträge: 183,70 € + 816,30 € ergeben wieder 1.000,00 €", () => {
    expect(formularRunde().map((a) => [a.net, a.tax])).toEqual([
      [18_370, 3_490],
      [81_630, 15_510],
    ]);
    expect(formularRunde().map((a) => a.parentKey ?? null)).toEqual([null, MIETE]);
    expect(formularRunde().map((a) => a.allocation ?? null)).toEqual([null, allocation]);
  });

  it("die Fläche geändert teilt den ganzen Betrag neu: 40 von 80 qm sind 50 % privat", () => {
    const breiter = formularRunde({ business: "40,00", total: "80,00" });
    expect(breiter.map((a) => [a.net, a.tax])).toEqual([
      [50_000, 9_500],
      [50_000, 9_500],
    ]);
    expect(dauerbelegProbleme({ ...vorlageMiete, amounts: breiter as DauerbelegBetrag[] })).toEqual([]);
  });

  it("die Übersicht der Vorlagen zeigt als Brutto den ganzen Betrag je Termin, nicht zweimal", () => {
    // Listet die Übersicht (dauerbelege/index.tsx) die Zeilen der Vorlage auf, ergeben Rest und Entnahme zusammen die Miete
    expect(dauerbelegSummen(gespeichert as DauerbelegBetrag[])).toEqual({ net: 100_000, tax: 19_000, gross: 119_000 });
  });

  it("Satz der Position gewechselt: die Entnahme nach Fläche zieht mit und lässt sich speichern", () => {
    const geladen = zeilenAusVorlage(gespeichert);
    const formular = geladen.map((a, i) => betragszeileAusVorlage(i + 1, a, true, nullNebenBetrag(geladen, i)));
    // Wie updateAmount im Formular (aendereVorlagenZeile): Der Nutzer stellt die Position von 19 % auf 7 %
    const geaendert = aendereVorlagenZeile(formular, formular[0]!.key, { taxRate: 700 });
    const betraege = geaendert.map((z) => ({ taxRate: z.taxRate as VorlagenBetrag["taxRate"], net: parseEuro(z.net) ?? 0, tax: parseEuro(z.tax) ?? 0 }));
    const wieder = formularBetraege(betraege, geaendert, { gewaehlt: "miete", geladen: "miete" });
    // Der Server nimmt den Stand an: Der Satz der Entnahme ist der ihrer Position, der Verweis bleibt
    expect(dauerbelegProbleme({ ...vorlageMiete, amounts: wieder as DauerbelegBetrag[] })).toEqual([]);
    // 1.000,00 € zu 7 % sind 70,00 € Vorsteuer; davon 81,63 % privat: 816,30 € und 57,14 €
    expect(wieder.map((a) => [a.taxRate, a.net, a.tax])).toEqual([
      [700, 18_370, 1_286],
      [700, 81_630, 5_714],
    ]);
    expect(wieder.map((a) => [a.parentKey ?? null, a.allocation ?? null])).toEqual([
      [null, null],
      [MIETE, allocation],
    ]);
  });
});

/*
 * Eine bestehende Entnahme bekommt die Fläche (#2812): Eine Vorlage aus #1975 trägt den Privatanteil als eigene Zeile nach
 * Prozent. „Privatanteil nach Fläche“ macht **sie** zur Zeile nach Fläche; eine zweite Entnahme daneben buchte der Beleg
 * doppelt (der Server lässt je Satz nur eine Entnahme zu, das Formular bot sie trotzdem an).
 */
describe("Entnahme nach Fläche ersetzt die Entnahme nach Prozent (#2812)", () => {
  const MIETE = "eeeeeeee-5555-4555-8555-555555555555";
  const ENTNAHME = "ffffffff-6666-4666-8666-666666666666";
  const position = { ...betragszeileAus(1, 1900, 3_000, 570, false, false), category: "miete", zeilenKey: MIETE };
  const anteil = { ...betragszeileAus(2, 1900, 1_000, 190, false, false), category: "privatentnahme", zeilenKey: ENTNAHME, parentKey: MIETE };
  const alsBetraege = (zeilen: readonly { taxRate: number; net: string; tax: string }[]) =>
    zeilen.map((z) => ({ taxRate: z.taxRate as VorlagenBetrag["taxRate"], net: parseEuro(z.net) ?? 0, tax: parseEuro(z.tax) ?? 0 }));

  it("macht die bestehende Entnahme zur Fläche und trägt ihre Beträge in die Position", () => {
    const zeilen = anteilMitFlaeche([position, anteil], 1, 99);
    // Keine dritte Zeile: die Entnahme bleibt eine, und die Position trägt jetzt den ganzen Betrag (30,00 € + 10,00 €)
    expect(zeilen).toHaveLength(2);
    expect(zeilen.map((z) => [z.key, z.category, z.net, z.tax])).toEqual([
      [1, "miete", "40,00", "7,60"],
      [2, "privatentnahme", "", ""],
    ]);
    expect(zeilen[1]!.flaeche).toEqual({ business: "", total: "" });
  });

  it("gespeichert steht die Entnahme einmal, die Fläche an ihr: 40 von 80 qm sind 50 % privat", () => {
    const zeilen = anteilMitFlaeche([position, anteil], 1, 99).map((z, i) => (i === 1 ? { ...z, flaeche: { business: "40,00", total: "80,00" } } : z));
    const gespeichert = formularBetraege(alsBetraege(zeilen), zeilen, { gewaehlt: "miete", geladen: "miete" });
    expect(gespeichert.map((a) => [a.category, a.net, a.tax, a.parentKey ?? null])).toEqual([
      ["miete", 2_000, 380, null],
      ["privatentnahme", 2_000, 380, MIETE],
    ]);
    expect(dauerbelegProbleme({ ...vorlageMiete, amounts: gespeichert as DauerbelegBetrag[] })).toEqual([]);
  });

  it("ohne Entnahme darunter kommt eine leere Zeile dazu; steht die Fläche schon, bleibt alles", () => {
    const ohne = anteilMitFlaeche([position], 1, 99);
    expect(ohne.map((z) => [z.key, z.category])).toEqual([
      [1, "miete"],
      [99, "privatentnahme"],
    ]);
    const mitFlaeche = anteilMitFlaeche([position, anteil], 1, 99).map((z, i) => (i === 1 ? { ...z, flaeche: { business: "40,00", total: "80,00" } } : z));
    expect(anteilMitFlaeche(mitFlaeche, 1, 99)).toEqual(mitFlaeche);
  });
});

/*
 * Kategorie einer Zeile nach einem Wechsel der Vorlage (#2875): Eine Zeile ohne eigene Kategorie und eine, die die geladene
 * trägt, zieht mit. Das Formular zeigt und prüft je Zeile dieselbe Kategorie; sonst stünde nach einem Wechsel „Miete“ an einer
 * Zeile, die als Telefon gespeichert würde, und die Fläche daran ließe sich nicht mehr speichern.
 */
describe("Kategorie einer Zeile nach einem Wechsel der Vorlage (#2875)", () => {
  const vorlage = { gewaehlt: "telefon", geladen: "miete" };

  it("ohne eigene Kategorie und mit der geladenen folgt sie der Vorlage, eine eigene bleibt", () => {
    expect(zeilenKategorie(undefined, vorlage)).toBe("telefon");
    expect(zeilenKategorie(null, vorlage)).toBe("telefon");
    expect(zeilenKategorie("miete", vorlage)).toBe("telefon");
    expect(zeilenKategorie("internet", vorlage)).toBe("internet");
  });

  it("ohne Wechsel bleibt die Kategorie der Zeile, wie sie geladen wurde", () => {
    expect(zeilenKategorie("miete", { gewaehlt: "miete", geladen: "miete" })).toBe("miete");
    expect(zeilenKategorie("internet", { gewaehlt: "miete", geladen: "miete" })).toBe("internet");
  });
});

describe("Platzhalter am Feld (#355)", () => {
  it("eine Gruppe Zeitraum mit den Werten des nächsten Termins", () => {
    expect(dauerbelegPlatzhalter("2027-01-15")).toEqual([
      {
        label: "Zeitraum",
        items: [
          { key: "monat", label: "Monat", description: "z. B. November", value: "Januar" },
          { key: "jahr", label: "Jahr", description: "z. B. 2026", value: "2027" },
          { key: "quartal", label: "Quartal", description: "z. B. Q4", value: "Q1" },
          { key: "zeitraum", label: "Zeitraum", description: "Monat des Termins, z. B. November 2026", value: "Januar 2027" },
        ],
      },
    ]);
  });

  it("ohne gültigen Termin nur die Namen", () => {
    for (const termin of ["", "15.01.2027", "2027-13-45", "2027-02-29"]) {
      expect(dauerbelegPlatzhalter(termin)[0]!.items.map((item) => [item.key, item.value])).toEqual([
        ["monat", undefined],
        ["jahr", undefined],
        ["quartal", undefined],
        ["zeitraum", undefined],
      ]);
    }
  });
});
