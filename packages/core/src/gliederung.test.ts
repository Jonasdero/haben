import { describe, expect, it } from "vitest";
import { chosenWithLayout, keepLayout, lineSubtotals, priceBundles } from "./gliederung.ts";

const zeile = (betrag: number, subtotalAfter = false, optional = false) => ({ betrag, subtotalAfter, optional });

describe("Zwischensummen (#2084)", () => {
  it("summiert seit der ersten Position und nach einer Zwischensumme von vorn", () => {
    const lines = [zeile(80_000), zeile(108_000), zeile(100_000, true), zeile(45_000, true), zeile(1_000)];
    expect(lineSubtotals(lines, (l) => l.betrag)).toEqual([null, null, 288_000, 45_000, null]);
  });

  it("lässt Positionen aus, die nicht zählen", () => {
    const lines = [zeile(80_000), zeile(108_000, false, true), zeile(100_000, true, true)];
    expect(
      lineSubtotals(
        lines,
        (l) => l.betrag,
        (l) => !l.optional,
      ),
    ).toEqual([null, null, 80_000]);
  });

  it("rechnet mit negativen Beträgen (Storno, Korrektur)", () => {
    expect(lineSubtotals([zeile(-80_000), zeile(-20_000, true)], (l) => l.betrag)).toEqual([null, -100_000]);
  });

  it("gibt ohne Zwischensumme nur null", () => {
    expect(lineSubtotals([zeile(1), zeile(2)], (l) => l.betrag)).toEqual([null, null]);
  });
});

describe("Gliederung nach einer Auswahl (#2084)", () => {
  const pos = (name: string, layout: { heading?: string; subtotalAfter?: boolean } = {}, kept = true) => ({
    name,
    kept,
    heading: "",
    subtotalAfter: false,
    ...layout,
  });
  const nachAuswahl = (lines: ReturnType<typeof pos>[]) =>
    keepLayout(lines, (l) => l.kept).map(({ name, heading, subtotalAfter }) => ({ name, heading, subtotalAfter }));

  it("gibt die Überschrift einer weggefallenen Position an die nächste ihres Abschnitts weiter", () => {
    expect(nachAuswahl([pos("Haupt", { heading: "Paket" }, false), pos("Alternative"), pos("Teil")])).toEqual([
      { name: "Alternative", heading: "Paket", subtotalAfter: false },
      { name: "Teil", heading: "", subtotalAfter: false },
    ]);
  });

  it("lässt die Überschrift fallen, wenn ihr Abschnitt leer bleibt", () => {
    expect(nachAuswahl([pos("A"), pos("Option", { heading: "Optional" }, false), pos("B", { heading: "Material" })])).toEqual([
      { name: "A", heading: "", subtotalAfter: false },
      { name: "B", heading: "Material", subtotalAfter: false },
    ]);
  });

  it("gibt die Zwischensumme einer weggefallenen Position an die vorige ihres Blocks weiter", () => {
    expect(nachAuswahl([pos("A"), pos("B"), pos("Option", { subtotalAfter: true }, false), pos("C")])).toEqual([
      { name: "A", heading: "", subtotalAfter: false },
      { name: "B", heading: "", subtotalAfter: true },
      { name: "C", heading: "", subtotalAfter: false },
    ]);
  });

  it("lässt die Zwischensumme fallen, wenn ihr Block leer bleibt", () => {
    expect(nachAuswahl([pos("A", { subtotalAfter: true }), pos("Option", { subtotalAfter: true }, false), pos("C")])).toEqual([
      { name: "A", heading: "", subtotalAfter: true },
      { name: "C", heading: "", subtotalAfter: false },
    ]);
  });

  it("ändert ohne weggefallene Position nichts", () => {
    const lines = [pos("A", { heading: "Paket" }), pos("B", { subtotalAfter: true })];
    expect(keepLayout(lines, () => true)).toEqual(lines);
  });

  it("gibt die Überschrift über mehrere weggefallene Positionen weiter, ohne Leerraum am Rand", () => {
    expect(nachAuswahl([pos("Haupt", { heading: " Paket " }, false), pos("Option", {}, false), pos("B", { heading: "  " }), pos("C")])).toEqual([
      { name: "B", heading: "Paket", subtotalAfter: false },
      { name: "C", heading: "", subtotalAfter: false },
    ]);
  });

  it("gibt die Zwischensumme über mehrere weggefallene Positionen an die letzte bleibende ihres Blocks", () => {
    expect(nachAuswahl([pos("A"), pos("B"), pos("X", {}, false), pos("Y", { subtotalAfter: true }, false), pos("C")])).toEqual([
      { name: "A", heading: "", subtotalAfter: false },
      { name: "B", heading: "", subtotalAfter: true },
      { name: "C", heading: "", subtotalAfter: false },
    ]);
  });

  it("eine weggefallene Position gibt ihre Überschrift nach vorn und ihre Zwischensumme nach hinten weiter", () => {
    expect(nachAuswahl([pos("A"), pos("Option", { heading: "Paket", subtotalAfter: true }, false), pos("B")])).toEqual([
      { name: "A", heading: "", subtotalAfter: true },
      { name: "B", heading: "Paket", subtotalAfter: false },
    ]);
    expect(nachAuswahl([pos("Haupt", { heading: "Paket" }, false), pos("B"), pos("Option", { subtotalAfter: true }, false)])).toEqual([
      { name: "B", heading: "Paket", subtotalAfter: true },
    ]);
  });

  it("nimmt Positionen ohne Feld für Überschrift oder Zwischensumme wie solche mit leerem", () => {
    const lines = [
      { name: "Haupt", heading: "Paket", kept: false },
      { name: "Option", kept: false },
      { name: "B", kept: true },
      { name: "C", kept: true },
    ];
    expect(keepLayout(lines, (l) => l.kept)).toEqual([
      { name: "B", heading: "Paket", kept: true },
      { name: "C", kept: true },
    ]);
  });
});

describe("Auswahl des Kunden im Angebot (#2084)", () => {
  type Zeile = { position: number; kind: "optional" | "alternative" | null; heading: string; subtotalAfter: boolean };
  const z = (position: number, kind: Zeile["kind"], layout: Partial<Zeile> = {}): Zeile => ({ position, kind, heading: "", subtotalAfter: false, ...layout });
  const auftrag = (lines: Zeile[], choices: number[]) =>
    chosenWithLayout(lines, choices).map(({ position, heading, subtotalAfter }) => ({ position, heading, subtotalAfter }));

  it("die gewählte Alternative übernimmt Überschrift und Zwischensumme ihrer Hauptposition", () => {
    const lines = [z(1, null), z(2, null, { heading: "Paket", subtotalAfter: true }), z(3, "alternative"), z(4, null)];
    expect(auftrag(lines, [3])).toEqual([
      { position: 1, heading: "", subtotalAfter: false },
      { position: 3, heading: "Paket", subtotalAfter: true },
      { position: 4, heading: "", subtotalAfter: false },
    ]);
  });

  it("eine nicht gewählte optionale Position gibt ihre Zwischensumme an die vorige ihres Blocks", () => {
    const lines = [z(1, null), z(2, "optional", { subtotalAfter: true }), z(3, null)];
    expect(auftrag(lines, [])).toEqual([
      { position: 1, heading: "", subtotalAfter: true },
      { position: 3, heading: "", subtotalAfter: false },
    ]);
  });

  it("ohne Wahl bleibt die Hauptposition mit ihrer Gliederung, die Alternative fällt weg", () => {
    const lines = [z(1, null, { heading: "Paket", subtotalAfter: true }), z(2, "alternative"), z(3, null)];
    expect(auftrag(lines, [])).toEqual([
      { position: 1, heading: "Paket", subtotalAfter: true },
      { position: 3, heading: "", subtotalAfter: false },
    ]);
  });
});

describe("Pakete der E-Rechnung (#2084)", () => {
  const z = (taxRate: number, hidePrice: boolean, subtotalAfter = false, unitPrice = 1_000) => ({ taxRate, hidePrice, subtotalAfter, unitPrice });
  const ohnePreis = (line: { hidePrice: boolean }) => line.hidePrice;

  it("bündelt die Positionen ohne Preis je Block und Steuersatz, an der Stelle der ersten", () => {
    const lines = [z(700, true), z(1900, true), z(700, true), z(1900, false, true), z(700, true), z(700, true, true), z(1900, true)];
    expect(priceBundles(lines, ohnePreis)).toEqual([
      { lines: [0, 2], sharesBlock: true },
      { lines: [1], sharesBlock: true },
      { lines: [4, 5], sharesBlock: false },
      { lines: [6], sharesBlock: false },
    ]);
  });

  it("beginnt an einer Überschrift ein neues Paket, auch mitten im Block", () => {
    const lines = [{ ...z(1900, true), heading: "Paket A" }, z(1900, true), { ...z(1900, true), heading: "Paket B" }, z(1900, true, true)];
    expect(priceBundles(lines, ohnePreis)).toEqual([
      { lines: [0, 1], sharesBlock: false },
      { lines: [2, 3], sharesBlock: false },
    ]);
  });

  it("trennt Gutschrift und Berechnung, etwa in einer Rechnungskorrektur", () => {
    const lines = [z(1900, true, false, -80_000), z(1900, true, false, 90_000), z(1900, true, true, -5_000)];
    expect(priceBundles(lines, ohnePreis)).toEqual([
      { lines: [0, 2], sharesBlock: false },
      { lines: [1], sharesBlock: false },
    ]);
  });

  it("hat ohne ausgeblendete Preise keine Pakete", () => {
    expect(priceBundles([z(1900, false), z(700, false, true)], ohnePreis)).toEqual([]);
  });
});
