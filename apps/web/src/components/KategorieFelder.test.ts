import { direktKategorienFuer } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aufladungWahl, KategorieFelder, kategorieAngebot, type KategorieWahl } from "./KategorieFelder.tsx";

/** Kategorie und Steuersatz unter „Direkt buchen“. Alle Daten sind erfunden. */

const render = (kleinunternehmer: boolean, value: KategorieWahl) =>
  renderToStaticMarkup(
    createElement(() =>
      KategorieFelder({ options: { kategorien: direktKategorienFuer(), kleinunternehmer }, value, amount: 12_50, onChange: () => undefined }),
    ),
  );

describe("KategorieFelder", () => {
  it("warnt für den Leistungsmonat und das Leistungsjahr, unabhängig vom Zahlungstag", () => {
    const feld = (serviceDate: string) =>
      renderToStaticMarkup(
        createElement(KategorieFelder, {
          options: { kategorien: direktKategorienFuer(), kleinunternehmer: false, gemeldeteMonate: ["2025-12", "2026-01"], gemeldeteUstJahre: [2025] },
          value: { kategorie: "steuerfrei", steuersatz: 0, serviceDate },
          buchungstag: "2026-03-01",
          amount: 150_00,
          onChange: () => undefined,
        }),
      );
    expect(feld("2025-12-01")).toContain('value="01.12.2025"');
    expect(feld("2025-12-01")).toContain("Voranmeldung und Jahreserklärung sind");
    expect(feld("2025-11-30")).toContain("Die Jahreserklärung ist");
    expect(feld("2026-01-30")).toContain("Die Voranmeldung ist");
    expect(feld("2026-02-01")).not.toContain("Berichtigung");
  });

  it.each([
    [false, "nichtSteuerbar", "Nicht steuerbare Einnahme (z. B. Schadenersatz)"],
    [true, "nichtSteuerbar", "Nicht steuerbare Einnahme (z. B. Schadenersatz)"],
    [false, "kartenCashback", "Karten-Cashback"],
    [true, "kartenCashback", "Karten-Cashback"],
  ] as const)("bietet %s ohne Steuersatz an (Kleinunternehmer: %s)", (kleinunternehmer, kategorie, label) => {
    expect(kategorieAngebot({ kategorien: direktKategorienFuer(), kleinunternehmer }).map((e) => e.value)).toContain(kategorie);
    const html = render(kleinunternehmer, { kategorie, steuersatz: 0 });
    expect(html).toContain(`value="${label}"`);
    expect(html).not.toContain("Steuersatz");
    expect(html).toContain("Gutschrift ohne Leistungsaustausch");
  });

  it.each([
    ["spendeErhalten", "Spende (erhalten)", /Sponsoring/],
    ["zuschuss", "Zuschuss (ohne Gegenleistung)", /Investitionszuschüsse.*rückzahlbare Mittel/],
  ] as const)("zeigt %s ohne Steuersatz und grenzt sie im Hinweis ab (#3769)", (kategorie, label, abgrenzung) => {
    const html = render(false, { kategorie, steuersatz: 0 });
    expect(html).toContain(`value="${label}"`);
    expect(html).not.toContain("Steuersatz");
    expect(html).toMatch(abgrenzung);
    expect(html).toContain("ohne Umsatzsteuer, nicht in der Voranmeldung");
    expect(html).not.toContain("Gutschrift");
  });

  it("bietet sonstige betriebliche Erträge mit Steuersatz an, Kleinunternehmern nicht (#2347)", () => {
    const werte = (kleinunternehmer: boolean, gewaehlt?: string) =>
      kategorieAngebot({ kategorien: direktKategorienFuer(), kleinunternehmer }, gewaehlt).map((e) => e.value);
    expect(werte(false)).toContain("sonstigeErtraege");
    expect(werte(true)).not.toContain("sonstigeErtraege");
    expect(werte(true, "sonstigeErtraege")).toContain("sonstigeErtraege");
    const html = render(false, { kategorie: "sonstigeErtraege", steuersatz: 1900 });
    expect(html).toContain("Steuersatz");
    expect(html).toContain("Bank an Sonstige betriebliche Erträge und Umsatzsteuer");
  });
});

/*
 * Aufladung eines Guthabens (#1356): nur Ausgaben, immer ohne Steuersatz. Ein gelernter Vorschlag (#295) kann noch eine
 * Einnahme oder einen Satz mitbringen; Anzeige und Buchung lesen beide aufladungWahl.
 */
describe("aufladungWahl", () => {
  it("lässt eine Ausgabe stehen, mit 0 %", () => {
    expect(aufladungWahl({ kategorie: "kfzBetrieb", steuersatz: 0 })).toEqual({ kategorie: "kfzBetrieb", steuersatz: 0 });
  });

  it("macht aus einer Einnahme „Sonstiger Aufwand“", () => {
    expect(aufladungWahl({ kategorie: "erloese", steuersatz: 0 })).toEqual({ kategorie: "sonstiges", steuersatz: 0 });
  });

  it("setzt einen mitgebrachten Steuersatz auf 0", () => {
    expect(aufladungWahl({ kategorie: "erloese", steuersatz: 1900 })).toEqual({ kategorie: "sonstiges", steuersatz: 0 });
    expect(aufladungWahl({ kategorie: "kfzBetrieb", steuersatz: 1900 })).toEqual({ kategorie: "kfzBetrieb", steuersatz: 0 });
  });
});
