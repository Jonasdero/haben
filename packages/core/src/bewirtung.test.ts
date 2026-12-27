import { describe, expect, it } from "vitest";
import {
  bewirtungHinweis,
  bewirtungsbetraege,
  bewirtungshoeheText,
  bewirtungsstand,
  fehlendeBewirtungsangaben,
  hatBewirtung,
  istTrinkgeld,
  restNachTrinkgeld,
  type Bewirtungsangaben,
  type Bewirtungsfassung,
} from "./index.ts";

/* Angaben zur Bewirtung (#4055): § 4 Abs. 5 Satz 1 Nr. 2 EStG, BMF 19.11.2025 (BStBl I S. 1938). Alle Namen und Beträge erfunden. */

const EURO = { currency: "EUR", reverseCharge: null, privateShare: 0, amounts: [] };

const angaben: Bewirtungsangaben = {
  occasion: "Abstimmung zum Relaunch der Website",
  participants: ["Max Mustermann", "Erika Beispiel, Beispiel GmbH"],
  place: "Gasthaus Zur Linde",
  day: "2026-12-10",
};
const betraege = { gross: 9_000, tip: 600, currency: "EUR" };
const fassung = (mehr: Partial<Bewirtungsfassung> = {}): Bewirtungsfassung => ({ ...angaben, ...betraege, confirmed: true, ...mehr });

const position = (taxRate: number, net: number, tax: number, description = "", category: string | null = "bewirtung") => ({
  category,
  taxRate,
  net,
  tax,
  description,
});

describe("Positionen einer Bewirtung", () => {
  it("erkennt die Bewirtung an der Kategorie einer Position", () => {
    expect(hatBewirtung([position(1900, 100, 19, "", "buero"), position(700, 100, 7)])).toBe(true);
    expect(hatBewirtung([position(1900, 100, 19, "", "buero"), position(1900, 100, 19, "", null)])).toBe(false);
  });

  it.each([
    ["Trinkgeld", true],
    [" trinkgeld (Karte)", true],
    ["Trinkgelder Team", false],
    ["Speisen und Trinkgeld", false],
    ["", false],
  ])("„%s“ zu 0 %% ist Trinkgeld: %s", (description, erwartet) => {
    expect(istTrinkgeld(position(0, 600, 0, description))).toBe(erwartet);
  });

  it("zählt weder eine Position mit Steuer noch eine andere Kategorie als Trinkgeld", () => {
    expect(istTrinkgeld(position(1900, 600, 114, "Trinkgeld"))).toBe(false);
    expect(istTrinkgeld(position(0, 600, 0, "Trinkgeld", "reisekosten"))).toBe(false);
  });

  it("rechnet Höhe und Trinkgeld nur aus den Positionen der Bewirtung", () => {
    const positionen = [
      position(700, 5_794, 406),
      position(1900, 1_849, 351),
      position(0, 600, 0, "Trinkgeld"),
      position(1900, 1_000, 190, "Parken", "reisekosten"),
    ];
    expect(bewirtungsbetraege(positionen, EURO)).toEqual(betraege);
  });

  it("nimmt bei Fremdwährung die Beträge laut Beleg, damit ein neuer Kurs nichts ändert", () => {
    const positionen = [
      { ...position(1900, 4_600, 874), originalNet: 5_000 },
      { ...position(0, 460, 0, "Trinkgeld"), originalNet: 500 },
    ];
    const amounts = [
      { taxRate: 1900, originalNet: 5_000, originalTax: 950 },
      { taxRate: 0, originalNet: 500, originalTax: 0 },
    ];
    expect(bewirtungsbetraege(positionen, { ...EURO, currency: "USD", amounts })).toEqual({ gross: 6_450, tip: 500, currency: "USD" });
  });

  it("nimmt bei Fremdwährung die Steuer laut Beleg auf den Cent, bei gemischten Kategorien anteilig", () => {
    // 119,00 CHF zu 7 %: aus dem Netto gerechnet wären es 118,99
    const amounts = [{ taxRate: 700, originalNet: 11_121, originalTax: 779 }];
    const chf = { ...EURO, currency: "CHF", amounts };
    const allein = [
      { ...position(700, 5_000, 350), originalNet: 5_560 },
      { ...position(700, 5_000, 350), originalNet: 5_561 },
    ];
    expect(bewirtungsbetraege(allein, chf).gross).toBe(11_900);
    expect(bewirtungsbetraege([allein[0]!, { ...allein[1]!, category: "buero" }], chf).gross).toBe(5_560 + 389);
  });

  it("liest an einem gebuchten Beleg aus der Zeit vor den Positionen die Fremdwährung aus den Beträgen", () => {
    const amounts = [
      { taxRate: 700, originalNet: 5_794, originalTax: 406 },
      { taxRate: 1900, originalNet: 1_849, originalTax: 351 },
    ];
    const altbestand = [
      { ...position(700, 5_504, 386), originalNet: null },
      { ...position(1900, 1_757, 334), originalNet: null },
    ];
    expect(bewirtungsbetraege(altbestand, { ...EURO, currency: "CHF", amounts }).gross).toBe(8_400);
  });

  // Netto und Steuer je für sich gerundet, wie dieser Beleg gebucht ist (docs/adr/privatanteil-rundung.md)
  it.each([
    ["EUR", 50, 4_199],
    ["CHF", 50, 4_199],
    ["EUR", 33, 5_628],
    ["EUR", 100, 0],
  ])("zieht dort den Privatanteil ab, der am Beleg steht: %s, %i %%", (currency, privateShare, gross) => {
    const saetze = [position(700, 5_794, 406), position(1900, 1_849, 351)];
    const amounts = saetze.map((p) => ({ taxRate: p.taxRate, originalNet: p.net, originalTax: p.tax }));
    const beleg = { ...EURO, currency, amounts, privateShare };
    expect(
      bewirtungsbetraege(
        saetze.map((p) => ({ ...p, originalNet: null })),
        beleg,
      ),
    ).toEqual({ gross, tip: 0, currency });
  });

  it("zählt bei § 13b und Erwerb nur, was gezahlt wird", () => {
    const catering = [position(1900, 10_000, 1_900)];
    expect(bewirtungsbetraege(catering, { ...EURO, reverseCharge: "drittland" }).gross).toBe(10_000);
    const amounts = [{ taxRate: 1900, originalNet: 12_000, originalTax: 2_280 }];
    expect(bewirtungsbetraege([{ ...catering[0]!, originalNet: 12_000 }], { ...EURO, currency: "USD", reverseCharge: "drittland", amounts }).gross).toBe(
      12_000,
    );
  });
});

describe("bewirtungshoeheText", () => {
  it("nennt das Trinkgeld nur, wenn es eins gibt, und die Währung des Belegs", () => {
    expect(bewirtungshoeheText(betraege)).toBe("90,00\u00a0€, davon 6,00\u00a0€ Trinkgeld");
    expect(bewirtungshoeheText({ gross: 8_400, tip: 0, currency: "CHF" })).toBe("84,00\u00a0CHF");
  });
});

describe("restNachTrinkgeld", () => {
  it.each([
    ["Trinkgeld steht auf der Rechnung", 0, 600, 8_400, 0],
    ["Trinkgeld steht nicht auf der Rechnung", -600, 600, 8_400, 0],
    ["ein Cent daneben", -601, 600, 8_400, -601],
    ["ohne Trinkgeld", -600, 0, 8_400, -600],
    ["es fehlt noch etwas", 600, 600, 8_400, 600],
    ["Gutschrift ohne ausgewiesenes Trinkgeld", 600, -600, -8_400, 0],
    ["ohne Gesamt laut Beleg", null, 600, 8_400, null],
    ["negatives Trinkgeld verdeckt keinen fehlenden Betrag", 600, -600, 8_400, 600],
    ["Trinkgeld ohne Bewirtung daneben", -600, 600, 0, -600],
  ])("%s", (_fall, rest, tip, uebrige, erwartet) => {
    expect(restNachTrinkgeld(rest, tip, uebrige)).toBe(erwartet);
  });
});

describe("fehlendeBewirtungsangaben", () => {
  it("nennt alles, solange nichts erfasst ist", () => {
    expect(fehlendeBewirtungsangaben(null)).toEqual(["occasion", "participants", "place", "day"]);
  });

  it("verlangt neben dir mindestens eine weitere Person", () => {
    expect(fehlendeBewirtungsangaben({ ...angaben, participants: ["Max Mustermann"] })).toEqual(["participants"]);
    expect(fehlendeBewirtungsangaben({ ...angaben, participants: ["Max Mustermann", "  "] })).toEqual(["participants"]);
    expect(fehlendeBewirtungsangaben(angaben)).toEqual([]);
  });

  it("zählt Leerzeichen nicht als Angabe", () => {
    expect(fehlendeBewirtungsangaben({ ...angaben, occasion: "  ", place: " ", day: null })).toEqual(["occasion", "place", "day"]);
  });
});

describe("bewirtungsstand und Hinweis vor dem Buchen", () => {
  it("fehlt, unbestätigt, bestätigt", () => {
    expect(bewirtungsstand([], betraege)).toBe("fehlt");
    expect(bewirtungsstand([fassung({ confirmed: false })], betraege)).toBe("unbestaetigt");
    expect(bewirtungsstand([fassung()], betraege)).toBe("bestaetigt");
  });

  it("gilt nach einer Änderung nicht mehr als bestätigt, bis sie wieder bestätigt ist", () => {
    const geaendert = fassung({ confirmed: false, occasion: "Anderer Anlass" });
    expect(bewirtungsstand([geaendert, fassung()], betraege)).toBe("geaendert");
    expect(bewirtungsstand([{ ...geaendert, confirmed: true }, geaendert, fassung()], betraege)).toBe("bestaetigt");
  });

  it.each([
    ["Betrag", { ...betraege, gross: 9_100 }],
    ["Trinkgeld", { ...betraege, tip: 0 }],
    ["Währung", { ...betraege, currency: "CHF" }],
  ])("gilt nicht mehr als bestätigt, wenn sich danach der Wert ändert: %s", (_was, neu) => {
    expect(bewirtungsstand([fassung()], neu)).toBe("geaendert");
  });

  it("nennt im Hinweis, was fehlt, sonst die offene Bestätigung", () => {
    expect(bewirtungHinweis([], betraege)).toBe("Zur Bewirtung fehlen noch Anlass, Teilnehmer, Ort und Tag.");
    expect(bewirtungHinweis([fassung({ confirmed: false, occasion: "" })], betraege)).toBe("Zur Bewirtung fehlt noch der Anlass.");
    expect(bewirtungHinweis([fassung({ confirmed: false, participants: [] })], betraege)).toBe("Zur Bewirtung fehlen noch die Teilnehmer.");
    // Der eigene Name ist vorbelegt: „Teilnehmer fehlen“ schickte an die falsche Stelle
    expect(bewirtungHinweis([fassung({ confirmed: false, participants: ["Max Mustermann"] })], betraege)).toBe("Zur Bewirtung fehlt noch mindestens ein Gast.");
    expect(bewirtungHinweis([fassung({ confirmed: false, occasion: "", participants: ["Max Mustermann"] })], betraege)).toBe(
      "Zur Bewirtung fehlen noch Anlass und mindestens ein Gast.",
    );
    expect(bewirtungHinweis([fassung({ confirmed: false })], betraege)).toBe("Die Angaben zur Bewirtung sind noch nicht bestätigt.");
    expect(bewirtungHinweis([fassung()], { ...betraege, gross: 1 })).toBe("Die Angaben zur Bewirtung haben sich seit der Bestätigung geändert.");
    expect(bewirtungHinweis([fassung()], betraege)).toBeNull();
  });

  it("nennt keine Namen der Teilnehmer", () => {
    const hinweise = [[], [fassung({ confirmed: false, occasion: "" })], [fassung({ confirmed: false })]].map((f) => bewirtungHinweis(f, betraege));
    for (const text of hinweise) expect(text).not.toMatch(/Mustermann|Beispiel/);
  });
});
