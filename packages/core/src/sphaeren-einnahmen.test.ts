import { describe, expect, it } from "vitest";
import { bareinnahmeAnteil, bareinnahmeFehler, bareinnahmePosting, bareinnahmeText } from "./bareinnahme.ts";
import { istNichtSteuerbareDirekteinnahme, kategorieAnteil, kategorieFehler, kategoriePosting, kategorieText } from "./direkt-kategorie.ts";
import { euerZuordnung } from "./journal-euer.ts";
import { direktKategorienFuerKonto } from "./konto-angebot.ts";
import { ACCOUNTS } from "./posting.ts";

/* Spende und Zuschuss ohne Gegenleistung (#3769): dieselben Arten in Bank und Kasse, nur mit Sphären angeboten */

const ARTEN = [
  ["spendeErhalten", "Spende (erhalten)"],
  ["zuschuss", "Zuschuss (ohne Gegenleistung)"],
] as const;

describe.each(ARTEN)("%s", (art, text) => {
  it.each([
    ["SKR03", { bank: "1200", kasse: "1000", ertrag: "8603" }],
    ["SKR04", { bank: "1800", kasse: "1600", ertrag: "4830" }],
  ] as const)("%s: ohne Steuerschlüssel an sonstige betriebliche Erträge, Gegenrichtung dreht die Seiten", (kr, konten) => {
    const kost = { kost1: "1", kost2: "FEST" };
    for (const [geldkonto, posten] of [
      [konten.bank, (betrag: number) => kategoriePosting({ kategorie: art, steuersatz: 0 }, betrag, kr, kost)],
      [konten.kasse, (betrag: number) => bareinnahmePosting({ behandlung: art, steuersatz: 0 }, betrag, kr, kost)],
    ] as const) {
      expect(posten(250_00)).toEqual([
        { account: geldkonto, debit: 250_00, credit: 0, taxCode: null },
        { account: konten.ertrag, debit: 0, credit: 250_00, taxCode: null, ...kost },
      ]);
      expect(posten(-250_00)).toEqual([
        { account: geldkonto, debit: 0, credit: 250_00, taxCode: null },
        { account: konten.ertrag, debit: 250_00, credit: 0, taxCode: null, ...kost },
      ]);
    }
  });

  it("ist nicht steuerbar, auch für Kleinunternehmer, und nimmt keinen Steuersatz an", () => {
    expect(istNichtSteuerbareDirekteinnahme(art)).toBe(true);
    expect(kategorieAnteil({ kategorie: art, steuersatz: 0 }, 119_00)).toEqual({ base: 119_00, tax: 0 });
    expect(bareinnahmeAnteil({ behandlung: art, steuersatz: 0 }, 119_00)).toEqual({ base: 119_00, tax: 0 });
    for (const kleinunternehmer of [false, true]) {
      expect(kategorieFehler({ kategorie: art, steuersatz: 0 }, kleinunternehmer)).toBeNull();
      expect(kategorieFehler({ kategorie: art, steuersatz: 1900 }, kleinunternehmer)).toMatch(/keine Umsatzsteuer/);
      expect(bareinnahmeFehler({ behandlung: art, steuersatz: 0 }, kleinunternehmer)).toBeNull();
      expect(bareinnahmeFehler({ behandlung: art, steuersatz: 700 }, kleinunternehmer)).toMatch(/ohne Steuer/);
    }
  });

  it("steht mit derselben Bezeichnung im Buchungstext von Bank und Kasse", () => {
    expect(kategorieText({ kategorie: art, steuersatz: 0 })).toBe(text);
    expect(bareinnahmeText({ behandlung: art, steuersatz: 0 })).toBe(text);
  });

  it("zählt in der Übersicht nach Zahlung über ihre Herkunft", () => {
    for (const kr of ["SKR03", "SKR04"] as const) {
      expect(euerZuordnung(kr, ACCOUNTS[kr].sonstigeErtraege, art, false)).toBe("einnahmenSteuerfrei");
      expect(euerZuordnung(kr, ACCOUNTS[kr].sonstigeErtraege, art, true)).toBe("einnahmenKleinunternehmer");
    }
  });

  it("steht nur mit Sphären zur Wahl, auf jedem Konto", () => {
    for (const purpose of ["geschaeft", "privat"] as const) {
      const werte = (sphaeren: boolean) => direktKategorienFuerKonto({ purpose, provider: null }, sphaeren).map((k) => k.value);
      expect(werte(true)).toContain(art);
      expect(werte(false)).not.toContain(art);
      expect(werte(false)).toContain("nichtSteuerbar");
    }
  });
});
