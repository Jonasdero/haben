import { positionenInEuro } from "@haben/core";
import { describe, expect, it } from "vitest";
import { aenderePositionen, neuePosition, type PositionState, positionenFuerSpeichern, saetzeDerPositionen, wechsleBasis } from "./-beleg-positionen.ts";
import { neuePositionenWieVorige } from "./-beleg-positionen-vorige.ts";
import { positionenAusDetail } from "./-beleg-laden.ts";
import { abspaltenPunkt } from "./-beleg-davon-privat.tsx";
import { anteilFehler, entnahme, entnahmenJeSatz, neuerAnteil, privatBetragFehler, prozentAnzeige } from "./-beleg-privatanteil.ts";

// Privatanteil als Unterzeile „davon privat“ (#1975, #2274), Rundung nach B2 (docs/adr/privatanteil-rundung.md)

const telefon = { category: "telefon", ownAccountId: null, description: "Tarif Business M", taxRate: 1900, net: 2_940, tax: 559, originalNet: null };
const internet = { category: "internet", ownAccountId: null, description: "Datenoption 10 GB", taxRate: 1900, net: 832, tax: 158, originalNet: null };
// So speichert Haben Telefon 34,99 € mit 40 % privat: 17,64 € + 3,35 € betrieblich, 11,76 € + 2,24 € Entnahme
const telefonBetrieblich = { ...telefon, net: 1_764, tax: 335 };
const telefonEntnahme = {
  category: "privatentnahme",
  ownAccountId: null,
  description: "",
  taxRate: 1900,
  net: 1_176,
  tax: 224,
  originalNet: null,
  parentId: 1,
};

describe("Privatanteil als Unterzeile (#1975)", () => {
  it("34,99 € zu 40 %: 14,00 € privat, die Summen bleiben die des Belegs", () => {
    const [position] = positionenAusDetail([telefon], [], false, "brutto");
    const anteil = neuerAnteil(position!.key, 99, "40");
    expect(entnahme(position!, anteil, "brutto")).toEqual({ net: 1_176, tax: 224 });
    // Die Position trägt ihr ganzes Brutto; die Unterzeile zählt in den Summen nicht ein zweites Mal
    expect(saetzeDerPositionen([position!, anteil], {}, "brutto")).toEqual([{ taxRate: 1900, net: 2_940, tax: 559, berechnet: 559 }]);
    expect(entnahmenJeSatz([position!, anteil], "brutto", () => true)).toEqual(new Map([[1900, { net: 1_176, tax: 224 }]]));
  });

  it("lädt eine gespeicherte Entnahme als Unterzeile mit Prozentsatz, die Position mit ihrem ganzen Brutto", () => {
    const p = positionenAusDetail([telefonBetrieblich, telefonEntnahme, internet], [], false, "brutto");
    expect(p.map((x) => [x.category, x.betrag, x.net, x.prozent, x.parentKey === p[0]!.key])).toEqual([
      ["telefon", "34,99", 2_940, "", false],
      ["privatentnahme", "", 0, "40", true],
      ["internet", "9,90", 832, "", false],
    ]);
    // Unverändert gespeichert geht genau das wieder hin
    expect(positionenFuerSpeichern(p, "brutto").map((x) => [x.category, x.net, x.tax, x.parentId])).toEqual([
      ["telefon", 1_764, null, null],
      ["privatentnahme", 1_176, 224, 1],
      ["internet", 832, null, null],
    ]);
  });

  it("verwendet bei 0,74 USD brutto denselben Privatanteil wie das Formular (#2470)", () => {
    const positionen = [
      { ...telefonBetrieblich, net: 0, tax: 0, originalNet: 37 },
      { ...telefonEntnahme, net: 0, tax: 0, originalNet: 25 },
    ];
    const saetze = [{ taxRate: 1900, net: 56, tax: 11, originalNet: 62, originalTax: 12 }];
    const formular = positionenAusDetail(positionen, saetze, true, "brutto");
    expect(formular[1]?.prozent).toBe("40");
    // 40 % von 0,67 € brutto sind 27 Cent, von 11 Cent Steuer sind es 4 Cent.
    const euro = positionenInEuro(positionen, saetze);
    expect(euro[1]).toMatchObject({ net: 23, tax: 4 });
    const geladen = positionenAusDetail(euro, saetze, true, "brutto");
    const erneut = positionenFuerSpeichern(geladen, "brutto").map((p) => ({ ...p, originalNet: p.net }));
    expect(positionenInEuro(erneut, saetze)[1]).toMatchObject({ net: 23, tax: 4 });
  });

  it("behält beim Speichern einer ausgelesenen Entnahme den privaten Euro-Steuerbetrag", () => {
    const eltern = { ...telefonBetrieblich, originalNet: 15 };
    const privat = { ...telefonEntnahme, originalNet: 60 };
    const weitere = { ...internet, originalNet: 60 };
    const saetze = [{ taxRate: 1900, net: 123, tax: 24, originalNet: 135, originalTax: 26 }];
    // Die Auslesung hängt Entnahmen hinten an, das Formular setzt sie unter ihre Position.
    const euro = positionenInEuro([eltern, weitere, privat], saetze);
    const formular = positionenAusDetail(euro, saetze, true, "brutto");
    const erneut = positionenFuerSpeichern(formular, "brutto").map((p) => ({ ...p, originalNet: p.net }));
    const nachSpeichern = positionenInEuro(erneut, saetze);
    // Auf Telefon entfallen 68 + 13 Euro-Cent. 80 % davon sind privat 65 Cent brutto mit 10 Cent Steuer.
    for (const zeilen of [euro, nachSpeichern]) {
      expect(zeilen.find((p) => p.category === "privatentnahme")).toMatchObject({ net: 55, tax: 10 });
      expect(zeilen.find((p) => p.category === "telefon")).toMatchObject({ net: 13, tax: 3 });
    }
    expect(formular[1]?.prozent).toBe("80");
    expect(positionenAusDetail(nachSpeichern, saetze, true, "brutto")[1]?.prozent).toBe("80");
  });

  it("eine Entnahme, die kein ganzer Prozentsatz ist, öffnet als Betrag und behält ihn", () => {
    // 13,99 € (alte Netto-Rundung) ergibt nach B2 keinen ganzen Prozentsatz
    const p = positionenAusDetail(
      [
        { ...telefon, net: 1_764, tax: 336 },
        { ...telefonEntnahme, tax: 223 },
      ],
      [],
      false,
      "brutto",
    );
    expect(p[1]).toMatchObject({ prozent: "", fest: { net: 1_176, tax: 223 }, privatBetrag: "13,99" });
    expect(prozentAnzeige(p[0]!, p[1]!, "brutto")).toEqual({ text: "39,98", ganz: false });
    expect(anteilFehler(p[0], p[1]!, "brutto")).toBeNull();
    expect(privatBetragFehler(p[0], p[1]!, "brutto")).toBeNull();
    expect(positionenFuerSpeichern(p, "brutto").map((x) => [x.net, x.tax])).toEqual([
      [1_764, null],
      [1_176, 223],
    ]);
  });

  it("lässt eine Entnahme ohne Verweis als eigene Position stehen, auch wenn sich ein Prozentsatz ergäbe (Review #2467)", () => {
    // Eine bewusst ganz private Position und eine Entnahme aus der Auslesung vor dem Verweis sehen gleich aus; verteilt
    // Haben sie, wird aus Bürobedarf 50 € und Privatentnahme 50 € „Bürobedarf, davon privat 50 %“
    const p = positionenAusDetail(
      [
        { category: "software", ownAccountId: null, description: "A", taxRate: 0, net: 1_000, tax: 0, originalNet: null },
        { category: "buero", ownAccountId: null, description: "B", taxRate: 0, net: 3_000, tax: 0, originalNet: null },
        { category: "privatentnahme", ownAccountId: null, description: "", taxRate: 0, net: 1_000, tax: 0, originalNet: null },
      ],
      [],
      false,
      "netto",
    );
    expect(p.map((x) => [x.category, x.net, x.parentKey])).toEqual([
      ["software", 1_000, null],
      ["buero", 3_000, null],
      ["privatentnahme", 1_000, null],
    ]);
    // Neben einer Position mit „davon privat“ ebenso: Die eigene Entnahme geht nicht in deren Anteil auf (Codex #2467)
    const daneben = positionenAusDetail(
      [telefonBetrieblich, telefonEntnahme, { ...telefonEntnahme, net: 2_000, tax: 380, parentId: null }],
      [],
      false,
      "brutto",
    );
    expect(daneben.map((x) => [x.category, x.net, x.parentKey === null])).toEqual([
      ["telefon", 2_940, true],
      ["privatentnahme", 0, false],
      ["privatentnahme", 2_000, true],
    ]);
  });

  it("rechnet neu, sobald sich Prozentsatz, Betrag oder Satz ändern", () => {
    const p = positionenAusDetail([telefonBetrieblich, telefonEntnahme], [], false, "brutto");
    const anteilKey = p[1]!.key;
    const prozent = aenderePositionen(p, anteilKey, { prozent: "50" }, "brutto");
    expect(prozent[1]!.fest).toBeNull();
    expect(entnahme(prozent[0]!, prozent[1]!, "brutto")).toEqual({ net: 1_470, tax: 280 });
    const betrag = aenderePositionen(p, p[0]!.key, { betrag: "45,90" }, "brutto");
    expect(betrag[1]!.fest).toBeNull();
    expect(entnahme(betrag[0]!, betrag[1]!, "brutto")).toEqual({ net: 1_543, tax: 293 });
    // Die Beschreibung ändert nichts am Betrag: die gespeicherte Entnahme bleibt
    expect(aenderePositionen(p, p[0]!.key, { description: "Tarif" }, "brutto")[1]!.fest).toEqual({ net: 1_176, tax: 224 });
  });

  it("„Position hinzufügen“ übernimmt Kategorie und Privatanteil der vorigen Position, nicht deren Entnahme (#2275)", () => {
    const [position] = positionenAusDetail([telefon], [], false, "brutto");
    const liste = [position!, neuerAnteil(position!.key, 99, "40")];
    const [neu, anteil] = neuePositionenWieVorige(liste, 1900);
    expect(neu).toMatchObject({ category: "telefon", betrag: "", parentKey: null });
    expect(anteil).toMatchObject({ category: "privatentnahme", parentKey: neu!.key, prozent: "40" });
    // Ohne Privatanteil der vorigen nur die Position
    expect(neuePositionenWieVorige([position!], 1900)).toHaveLength(1);
    expect(neuePositionenWieVorige([], 1900)).toEqual([expect.objectContaining({ category: "" })]);
  });

  it("meldet einen ungültigen Prozentsatz, gerundete 0 Cent und einen Privatanteil an einer Anlage", () => {
    const [position] = positionenAusDetail([telefon], [], false, "brutto");
    expect(anteilFehler(position, neuerAnteil(position!.key, 1, "150"), "brutto")).toMatch(/Wert von 0,01 bis 99,99/);
    // Mehr als zwei Nachkommastellen nennt das Ergebnis, statt selbst zu runden (#2623)
    expect(anteilFehler(position, neuerAnteil(position!.key, 1, "81,6339"), "brutto")).toMatch(/Betrieblich 18,37 %, privat 81,63 %/);
    for (const gut of ["12,5", "81,63", "0,5"]) expect(anteilFehler(position, neuerAnteil(position!.key, 1, gut), "brutto"), gut).toBeNull();
    // 100 % ist keine Unterzeile, sondern eine Privatentnahme als Position
    expect(anteilFehler(position, neuerAnteil(position!.key, 1, "100"), "brutto")).toMatch(/Kategorie Privatentnahme/);
    expect(anteilFehler(position, neuerAnteil(position!.key, 1, "100 %"), "brutto")).toMatch(/Kategorie Privatentnahme/);
    const cent = { ...neuePosition([], 1900), category: "telefon" as const, betrag: "0,01", net: 1 };
    expect(anteilFehler(cent, neuerAnteil(cent.key, 2, "40"), "brutto")).toMatch(/0 Cent/);
    expect(anteilFehler({ ...position!, category: "anlage" }, neuerAnteil(position!.key, 3, "40"), "brutto")).toMatch(/Anlage/);
    // Ein ungültiger Anteil lässt keine Vorschau der Vorsteuer zu (#1221)
    expect(entnahmenJeSatz([position!, neuerAnteil(position!.key, 4, "150")], "brutto", () => true)).toBeNull();
  });
});

describe("100 % privat ist eine Privatentnahme (#1975)", () => {
  it("ein offener Beleg mit 0,00 € betrieblich und 100 % darunter lädt als eine Position Privatentnahme", () => {
    // So legten Auslesung und frühere Form 100 % an: die Position mit 0, damit die Kategorie bleibt, darunter alles privat
    const gespeichert = [
      { ...telefon, kost1Id: "k1", net: 0, tax: 0 },
      { ...telefonEntnahme, net: 2_940, tax: 559 },
    ];
    const positionen = positionenAusDetail(gespeichert, [], false, "brutto");
    expect(positionen).toHaveLength(1);
    expect(positionen[0]).toMatchObject({
      category: "privatentnahme",
      ownAccountId: "",
      kost1Id: "",
      parentKey: null,
      description: "Tarif Business M",
      net: 2_940,
      betrag: "34,99",
    });
    expect(saetzeDerPositionen(positionen, {}, "brutto")).toEqual([{ taxRate: 1900, net: 2_940, tax: 559, berechnet: 559 }]);
  });

  it("eine Position mit 0,00 € ohne Anteil bleibt, wie sie ist", () => {
    const positionen = positionenAusDetail([{ ...telefon, net: 0, tax: 0 }], [], false, "brutto");
    expect(positionen).toEqual([expect.objectContaining({ category: "telefon", net: 0 })]);
  });
});

// TDD-Review #2467, Delta 5400007ed..84b800251
describe("Review #2467: 100 % privat aus dem Altbestand", () => {
  it("Entnahme ohne Verweis (0352, vor parent_id, Auslesung mit mehreren Zeilen je Satz): keine Position zu 0,00 € bleibt", () => {
    // So stehen offene Belege mit 100 % aus der Migration 0352 und der Auslesung von v0.17.0 (mehrere Zeilen im Satz) in der
    // Datenbank: die betriebliche Zeile mit 0, damit die Kategorie bleibt, die Entnahme ohne Verweis
    const gespeichert = [
      { ...telefon, net: 0, tax: 0 },
      { ...telefonEntnahme, net: 2_940, tax: 559, parentId: null },
    ];
    const positionen = positionenAusDetail(gespeichert, [], false, "brutto");
    expect(positionen.map((p) => [p.category, p.betrag])).toEqual([["privatentnahme", "34,99"]]);
  });
});

describe("Ganz privat bei eingetragener Steuer laut Beleg (Codex #2467)", () => {
  it("behält das Netto der Position, die Belegsumme ändert sich um keinen Cent", () => {
    // 100,00 € netto, laut Beleg 18,99 € Steuer: Die Position zeigt 118,99 €, davon 40 % privat
    const [position] = positionenAusDetail(
      [{ ...telefon, net: 10_000, tax: 1_899 }],
      [{ taxRate: 1900, net: 10_000, tax: 1_899, originalNet: null, originalTax: null }],
      false,
      "brutto",
    );
    const p = [position!, neuerAnteil(position!.key, 50, "40", 1900)];
    const steuer = { 1900: "18,99" };
    const vorher = saetzeDerPositionen(p, steuer, "brutto");
    const ganz = aenderePositionen(p, position!.key, { category: "privatentnahme" }, "brutto", steuer);
    expect(ganz).toHaveLength(1);
    expect(ganz[0]).toMatchObject({ category: "privatentnahme", net: 10_000 });
    expect(saetzeDerPositionen(ganz, steuer, "brutto")).toEqual(vorher);
  });
});

describe("Privatanteil als Betrag (Entwurf R3)", () => {
  const telefonZeile = () => {
    const [position] = positionenAusDetail([telefon], [], false, "brutto");
    return [position!, neuerAnteil(position!.key, 98, "")];
  };
  const speichern = (p: ReturnType<typeof telefonZeile>) => positionenFuerSpeichern(p, "brutto").map((x) => [x.category, x.net, x.tax, x.parentId]);

  it("34,99 € brutto, 14,00 € privat: gespeichert auf den Cent wie 40 %, beim Öffnen wieder 40 % und 14,00 €", () => {
    const p = aenderePositionen(telefonZeile(), 98, { privatBetrag: "14,00" }, "brutto");
    expect(entnahme(p[0]!, p[1]!, "brutto")).toEqual({ net: 1_176, tax: 224 });
    expect(prozentAnzeige(p[0]!, p[1]!, "brutto")).toEqual({ text: "40", ganz: true });
    expect(speichern(p)).toEqual([
      ["telefon", 1_764, null, null],
      ["privatentnahme", 1_176, 224, 1],
    ]);
    const geladen = positionenAusDetail([telefonBetrieblich, telefonEntnahme], [], false, "brutto");
    expect(geladen[1]).toMatchObject({ prozent: "40", privatBetrag: null, fest: { net: 1_176, tax: 224 } });
  });

  it("15,00 € privat ergibt keinen ganzen Prozentsatz: zwei Stellen im Feld, gespeichert und geöffnet bleibt der Betrag", () => {
    const p = aenderePositionen(telefonZeile(), 98, { privatBetrag: "15,00" }, "brutto");
    // Steuer als Anteil an 5,59 €: 15,00 × 5,59 / 34,99 = 2,3964 → 2,40
    expect(entnahme(p[0]!, p[1]!, "brutto")).toEqual({ net: 1_260, tax: 240 });
    expect(prozentAnzeige(p[0]!, p[1]!, "brutto")).toEqual({ text: "42,87", ganz: false });
    expect(speichern(p)).toEqual([
      ["telefon", 1_680, null, null],
      ["privatentnahme", 1_260, 240, 1],
    ]);
    const geladen = positionenAusDetail(
      [
        { ...telefon, net: 1_680, tax: 319 },
        { ...telefonEntnahme, net: 1_260, tax: 240 },
      ],
      [],
      false,
      "brutto",
    );
    expect(geladen[0]!.betrag).toBe("34,99");
    expect(geladen[1]).toMatchObject({ prozent: "", privatBetrag: "15,00", fest: { net: 1_260, tax: 240 } });
    expect(speichern(geladen)).toEqual([
      ["telefon", 1_680, null, null],
      ["privatentnahme", 1_260, 240, 1],
    ]);
  });

  it("81,63 % gespeichert öffnen als Betrag mit dem Satz im Feld, ohne einen Satz aus den Beträgen zu suchen (#2623)", () => {
    const p = aenderePositionen(telefonZeile(), 98, { prozent: "81,63" }, "brutto");
    const privat = entnahme(p[0]!, p[1]!, "brutto")!;
    // 34,99 € × 81,63 % = 28,5623 → 28,56 € privat (B2)
    expect(privat.net + privat.tax).toBe(2_856);
    const geladen = positionenAusDetail(
      [
        { ...telefon, net: 2_940 - privat.net, tax: 559 - privat.tax },
        { ...telefonEntnahme, ...privat },
      ],
      [],
      false,
      "brutto",
    );
    // Gespeichert ist der Betrag (Weg A): Kein ganzer Prozentsatz ergibt ihn, also gilt er als Betrag
    expect(geladen[1]).toMatchObject({ prozent: "", privatBetrag: "28,56", fest: privat });
    // Das Feld zeigt den Satz, den der Betrag ergibt: 28,56 / 34,99 = 81,62 %, nicht der eingetippte (Übergang bis #2721)
    expect(prozentAnzeige(geladen[0]!, geladen[1]!, "brutto")).toEqual({ text: "81,62", ganz: false });
    // Bloßes Speichern verschiebt keinen Cent
    expect(speichern(geladen)).toEqual([
      ["telefon", 2_940 - privat.net, null, null],
      ["privatentnahme", privat.net, privat.tax, 1],
    ]);
  });

  it("das zuletzt bearbeitete Feld gilt; ein Betrag bleibt, wenn sich die Position ändert", () => {
    const betrag = aenderePositionen(telefonZeile(), 98, { privatBetrag: "15,00" }, "brutto");
    const prozent = aenderePositionen(betrag, 98, { prozent: "40" }, "brutto");
    expect(prozent[1]).toMatchObject({ privatBetrag: null, fest: null });
    expect(entnahme(prozent[0]!, prozent[1]!, "brutto")).toEqual({ net: 1_176, tax: 224 });
    const wiederBetrag = aenderePositionen(prozent, 98, { privatBetrag: "15,00" }, "brutto");
    const groesser = aenderePositionen(wiederBetrag, wiederBetrag[0]!.key, { betrag: "45,90" }, "brutto");
    const privat = entnahme(groesser[0]!, groesser[1]!, "brutto")!;
    expect(groesser[1]!.privatBetrag).toBe("15,00");
    expect(privat.net + privat.tax).toBe(1_500);
  });

  it("netto eingegeben ist der Betrag das Netto der Entnahme; Brutto ↔ netto zeigt denselben Betrag", () => {
    const [position] = positionenAusDetail([telefon], [], false, "netto");
    const p = aenderePositionen([position!, neuerAnteil(position!.key, 97, "")], 97, { privatBetrag: "11,76" }, "netto");
    expect(entnahme(p[0]!, p[1]!, "netto")).toEqual({ net: 1_176, tax: 224 });
    expect(wechsleBasis(p, "brutto")[1]!.privatBetrag).toBe("14,00");
  });

  it("lehnt einen Betrag von 0, ab dem der Position, und Unlesbares am Feld ab", () => {
    for (const text of ["0", "-1,00", "34,99", "40,00", "vierzehn"]) {
      const p = aenderePositionen(telefonZeile(), 98, { privatBetrag: text }, "brutto");
      expect(privatBetragFehler(p[0], p[1]!, "brutto"), text).not.toBeNull();
      expect(entnahme(p[0]!, p[1]!, "brutto"), text).toBeNull();
      expect(anteilFehler(p[0], p[1]!, "brutto"), text).toBeNull();
    }
    const ganz = aenderePositionen(telefonZeile(), 98, { privatBetrag: "34,99" }, "brutto");
    expect(privatBetragFehler(ganz[0], ganz[1]!, "brutto")).toMatch(
      /^Der Privatanteil liegt über 0 und unter 34,99\s€ brutto\. Ganz privat\? Wähle als Kategorie Privatentnahme\.$/,
    );
  });
});

describe("Satz mit Nachkommastellen im Formular (#2623)", () => {
  const zehnEuro = { ...telefon, net: 840, tax: 160 };

  it("10,00 € brutto, davon privat 16,15 %, ergeben 1,62 € (genau 1,615 €)", () => {
    const [position] = positionenAusDetail([zehnEuro], [], false, "brutto");
    const privat = entnahme(position!, neuerAnteil(position!.key, 99, "16,15"), "brutto")!;
    expect(privat.net + privat.tax).toBe(162);
  });

  // Die Fläche liefert 81,63 %; der Editor reicht den Satz über privatSatz an bruttoAnteile und speichert die Entnahme
  // (positionenFuerSpeichern). Nicht der Helfer des Kerns, sondern dieser Weg trägt den Dezimal-Prozentsatz (#2391)
  it("81,63 % gehen durch den Speicherweg des Editors: 183,70 € betrieblich, 816,30 € + 155,10 € Entnahme", () => {
    const miete = { category: "miete", ownAccountId: null, description: "Wohnung", taxRate: 1900, net: 100_000, tax: 19_000, originalNet: null };
    const [position] = positionenAusDetail([miete], [], false, "brutto");
    const anteil = neuerAnteil(position!.key, 94, "81,63");
    expect(anteilFehler(position!, anteil, "brutto")).toBeNull();
    expect(positionenFuerSpeichern([position!, anteil], "brutto").map((z) => [z.category, z.net, z.tax, z.parentId])).toEqual([
      ["miete", 18_370, null, null],
      ["privatentnahme", 81_630, 15_510, 1],
    ]);
  });

  it("„Position hinzufügen“ übernimmt 81,63 mit Komma", () => {
    const [position] = positionenAusDetail([zehnEuro], [], false, "brutto");
    const [, anteil] = neuePositionenWieVorige([position!, neuerAnteil(position!.key, 99, "81,63")], 1900);
    expect(anteil!.prozent).toBe("81,63");
  });

  it("„Privatanteil abspalten“ setzt die Vorgabe 81,63 mit Komma ein", () => {
    (globalThis as { document?: unknown }).document ??= { getElementById: () => null };
    const [position] = positionenAusDetail([zehnEuro], [], false, "brutto");
    let liste: PositionState[] = [position!];
    const f = { positionen: liste, setPositionen: (fn: (p: PositionState[]) => PositionState[]) => (liste = fn(liste)), setDirty: () => {} } as never;
    const data = { rechtsform: "einzelunternehmen", privateShares: { telefon: 81.63 } } as never;
    abspaltenPunkt(f, data, position!)!.onSelect!();
    expect(liste[1]!.prozent).toBe("81,63");
  });
});
