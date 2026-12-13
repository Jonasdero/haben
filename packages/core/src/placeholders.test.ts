import { describe, expect, it } from "vitest";
import { ANGEBOT_PLATZHALTER, BELEG_PLATZHALTER, RECHNUNG_PLATZHALTER } from "./beleg-platzhalter.ts";
import { FOOTER_PLACEHOLDER_SPECS, FOOTER_PLACEHOLDERS } from "./footer-template.ts";
import { MAIL_PLACEHOLDERS } from "./mail-templates.ts";
import { pickPlaceholders, placeholderNames, unknownPlaceholders } from "./placeholders.ts";
import { fillPlaceholders, RECURRING_PLACEHOLDERS } from "./recurring.ts";

describe("Platzhalter im Text", () => {
  it("findet {name} wie die Ersetzung, aber keine Klammern mit Leerzeichen oder Bindestrich", () => {
    expect(placeholderNames("Rechnung {nummer} vom {datum}, { nummer } und {iban-nr}")).toEqual(["nummer", "datum"]);
  });

  it("meldet unbekannte Platzhalter je einmal in der Reihenfolge des Texts", () => {
    expect(unknownPlaceholders("{foo} {nummer} {bar} {foo}", ["nummer", "datum"])).toEqual(["foo", "bar"]);
    expect(unknownPlaceholders("ohne Platzhalter", ["nummer"])).toEqual([]);
  });

  it("wählt Platzhalter aus einem Katalog in dessen Reihenfolge", () => {
    expect(Object.keys(pickPlaceholders(BELEG_PLATZHALTER, ["iban", "art"]))).toEqual(["art", "iban"]);
  });
});

describe("Mengen der Felder", () => {
  it("Zeitraum: der Katalog nennt genau, was fillPlaceholders ersetzt, auch für den Dauerbeleg", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    const text = Object.keys(RECURRING_PLACEHOLDERS)
      .map((name) => `{${name}}`)
      .join(" ");
    expect(fillPlaceholders(text, november)).toBe("November 2026 Q4 November 2026");
    // Was der Katalog nicht nennt, bleibt stehen; dafür warnt das Feld
    expect(unknownPlaceholders(fillPlaceholders("{woche} {nummer}", november), Object.keys(RECURRING_PLACEHOLDERS))).toEqual(["woche", "nummer"]);
  });

  it("Rechnung ohne {gueltig}, Angebot ohne {faellig}", () => {
    expect(Object.keys(RECHNUNG_PLATZHALTER)).not.toContain("gueltig");
    expect(Object.keys(RECHNUNG_PLATZHALTER)).toContain("faellig");
    expect(Object.keys(ANGEBOT_PLATZHALTER)).not.toContain("faellig");
    expect(Object.keys(ANGEBOT_PLATZHALTER)).toContain("gueltig");
  });

  it("bietet {absender} nur in E-Mails an, dort für alle Belegarten", () => {
    for (const katalog of Object.values(MAIL_PLACEHOLDERS)) {
      expect(katalog.absender).toMatchObject({ label: "Name der versendenden Person", group: "Kunde und Firma" });
    }
    expect(BELEG_PLATZHALTER).not.toHaveProperty("absender");
  });

  it("Mails: Angebot ohne {art}, Mahnung mit {stufe} und {frist}", () => {
    expect(Object.keys(MAIL_PLACEHOLDERS.angebot)).not.toContain("art");
    expect(Object.keys(MAIL_PLACEHOLDERS.mahnung)).toEqual(expect.arrayContaining(["stufe", "frist", "betrag"]));
  });

  it("die Fußzeile beschreibt jeden ihrer Platzhalter", () => {
    expect(Object.keys(FOOTER_PLACEHOLDER_SPECS)).toEqual([...FOOTER_PLACEHOLDERS]);
  });
});
