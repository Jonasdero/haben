import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnteilZeile, arbeitszimmerStellen } from "./-beleg-davon-privat.tsx";
import { FlaecheZeile } from "./-beleg-flaeche-zeile.tsx";
import { positionenAusDetail } from "./-beleg-laden.ts";
import { aenderePositionen, type PositionState } from "./-beleg-positionen.ts";
import { neuerAnteil, prozentAnzeige } from "./-beleg-privatanteil.ts";
import type { DocumentFormState } from "./-beleg-zustand.ts";

const telefon = { category: "telefon", ownAccountId: null, description: "Tarif Business M", taxRate: 1900, net: 2_940, tax: 559, originalNet: null };

/** Die Unterzeile ohne Browser: welche Beschreibung hängt an welchem Feld (#2623) */
function render(prozent: string, readOnly = false) {
  const [position] = positionenAusDetail([telefon], [], false, "brutto");
  const anteil = neuerAnteil(position!.key, 99, prozent);
  const f = {
    readOnly,
    error: () => undefined,
    updatePosition: () => {},
    positionen: [position!, anteil],
    reverseCharge: null,
    basis: "brutto",
    foreign: false,
    currencyCode: "EUR",
  } as never;
  return renderToStaticMarkup(createElement(AnteilZeile, { f, p: anteil, nummer: 1, entfernen: () => {} }));
}

const beschreibung = (html: string, label: RegExp) => {
  const feld = [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0]).find((t) => label.test(t));
  return feld?.match(/aria-describedby="([^"]*)"/)?.[1] ?? null;
};

describe("Davon privat: Hinweise an den Feldern (#2623)", () => {
  it("der Hinweis des leeren Prozentfelds beschreibt nur das Prozentfeld, nicht den Betrag", () => {
    const html = render("");
    expect(html).toContain("Der private Anteil mit höchstens zwei Nachkommastellen, etwa 81,63.");
    expect(beschreibung(html, /Prozent privat Position/)).toBe("position-privat-99-feld-hinweis");
    expect(beschreibung(html, /brutto in Euro/)).toBeNull();
  });

  it("ein gefülltes Prozentfeld hat keinen Hinweis und kein title", () => {
    const html = render("40");
    expect(html).not.toContain("höchstens zwei Nachkommastellen");
    expect(html).not.toContain("title=");
  });

  it("das Prozentfeld bringt am Handy eine Tastatur mit Komma", () => {
    const feld = [...render("").matchAll(/<input[^>]*>/g)].map((m) => m[0]).find((t) => /Prozent privat Position/.test(t));
    expect(feld).toContain('inputmode="decimal"');
  });
});

// Gebucht (#1975): Telefon 34,99 € brutto, davon 10,00 € privat ergibt keinen ganzen Prozentsatz
const HINWEIS = "Gilt als Betrag, kein ganzer Prozentsatz";

function zeile(readOnly: boolean) {
  const [position] = positionenAusDetail([telefon], [], false, "brutto");
  const positionen = aenderePositionen([position!, neuerAnteil(position!.key, 701, "")], 701, { privatBetrag: "10,00" }, "brutto");
  expect(prozentAnzeige(positionen[0]!, positionen[1]!, "brutto").ganz).toBe(false);
  const f = {
    positionen,
    readOnly,
    basis: "brutto",
    reverseCharge: null,
    foreign: false,
    currencyCode: "EUR",
    error: () => undefined,
    updatePosition: () => {},
  } as unknown as DocumentFormState;
  return renderToStaticMarkup(createElement(AnteilZeile, { f, p: positionen[1]!, nummer: 1, entfernen: () => {} }));
}

describe("Hinweis zum Betrag in „davon privat“", () => {
  it("steht, solange der Beleg bearbeitbar ist", () => {
    expect(zeile(false)).toContain(HINWEIS);
  });

  it("fehlt im gebuchten Beleg, dort rechnet kein Prozentsatz mehr neu", () => {
    const html = zeile(true);
    expect(html).not.toContain(HINWEIS);
    expect(html).not.toContain("-hinweis");
  });

  it("auch der Hinweis des leeren Prozentfelds fehlt im gebuchten Beleg", () => {
    const html = render("", true);
    expect(html).not.toContain("höchstens zwei Nachkommastellen");
    expect(html).not.toContain("-hinweis");
  });
});

// Miete 1.000,00 € netto zu 19 %, davon 81,63 % privat: 18.370 betrieblich, 3.490 Vorsteuer (#2391)
const miete = { category: "miete", ownAccountId: null, description: "Wohnung", taxRate: 1900, net: 100_000, tax: 19_000, originalNet: null };

/** Die Unterzeile „davon privat“ unter einer Position der genannten Kategorie, mit und ohne Bearbeitung */
function unterKategorie(category: string, readOnly = false) {
  const [position] = positionenAusDetail([{ ...miete, category }], [], false, "brutto");
  const anteil = neuerAnteil(position!.key, 98, "81,63");
  const f = {
    readOnly,
    error: () => undefined,
    updatePosition: () => {},
    positionen: [position!, anteil],
    reverseCharge: null,
    basis: "brutto",
    foreign: false,
    currencyCode: "EUR",
  } as never;
  return renderToStaticMarkup(createElement(AnteilZeile, { f, p: anteil, nummer: 1, entfernen: () => {} }));
}

const ARBEITSZIMMER_FRAGE = "Arbeitszimmer in der Wohnung?";
const ARBEITSZIMMER_KNOPF = "Kategorie auf Häusliches Arbeitszimmer stellen";

describe("Hinweis auf die Kategorie des Arbeitszimmers an einer Miete (#2391)", () => {
  it("steht an einer Miete mit „davon privat“; ihr betrieblicher Anteil gehört nach E6003101", () => {
    const html = unterKategorie("miete");
    expect(html).toContain(ARBEITSZIMMER_FRAGE);
    expect(html).toContain(ARBEITSZIMMER_KNOPF);
  });

  it("fehlt, wenn die Position schon das Arbeitszimmer ist", () => {
    const html = unterKategorie("arbeitszimmer");
    expect(html).not.toContain(ARBEITSZIMMER_FRAGE);
    expect(html).not.toContain(ARBEITSZIMMER_KNOPF);
  });

  it("fehlt im gebuchten Beleg: dort ändert der Hinweis nichts mehr", () => {
    const html = unterKategorie("miete", true);
    expect(html).not.toContain(ARBEITSZIMMER_FRAGE);
    expect(html).not.toContain(ARBEITSZIMMER_KNOPF);
  });

  it("steht auch am Anteil nach Fläche, dem Regelfall des häuslichen Arbeitszimmers", () => {
    const [position] = positionenAusDetail([miete], [], false, "brutto");
    const anteil = { ...neuerAnteil(position!.key, 96, ""), flaeche: { business: "14,77", total: "80,42" } };
    const f = {
      readOnly: false,
      error: () => undefined,
      updatePosition: () => {},
      positionen: [position!, anteil],
      reverseCharge: null,
      basis: "brutto",
      foreign: false,
      currencyCode: "EUR",
    } as never;
    const html = renderToStaticMarkup(createElement(FlaecheZeile, { f, p: anteil, nummer: 1, entfernen: () => {} }));
    expect(html).toContain(ARBEITSZIMMER_FRAGE);
    expect(html).toContain(ARBEITSZIMMER_KNOPF);
  });

  it("der Knopf stellt die Kategorie der betrieblichen Position, nicht die des Anteils", () => {
    const [position] = positionenAusDetail([miete], [], false, "brutto");
    const anteil = neuerAnteil(position!.key, 97, "81,63");
    const rufe: Array<[number, Partial<PositionState>]> = [];
    const f = {
      positionen: [position!, anteil],
      updatePosition: (key: number, patch: Partial<PositionState>) => rufe.push([key, patch]),
    } as unknown as DocumentFormState;
    arbeitszimmerStellen(f, anteil);
    expect(rufe).toEqual([[position!.key, { category: "arbeitszimmer", ownAccountId: "" }]]);
  });

  // Wer an der Miete ein eigenes Konto gewählt hat, buchte den betrieblichen Anteil sonst weiter dorthin: kontenplan.ts
  // schließt `eigenesKonto` für arbeitszimmer aus (nicht: ["direkt", "eigenesKonto"])
  it("lässt kein eigenes Konto der Miete stehen", () => {
    const [position] = positionenAusDetail([{ ...miete, ownAccountId: "konto-miete-1" }], [], false, "brutto");
    const anteil = neuerAnteil(position!.key, 95, "81,63");
    const rufe: Array<[number, Partial<PositionState>]> = [];
    const f = {
      positionen: [position!, anteil],
      updatePosition: (key: number, patch: Partial<PositionState>) => rufe.push([key, patch]),
    } as unknown as DocumentFormState;
    expect(position!.ownAccountId).toBe("konto-miete-1");
    arbeitszimmerStellen(f, anteil);
    expect(rufe).toEqual([[position!.key, { category: "arbeitszimmer", ownAccountId: "" }]]);
  });
});
