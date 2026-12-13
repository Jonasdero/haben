import { ustIdAufbauProblem, ustIdProblem } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type WeitereAngabenWerte,
  WeitereAngaben,
  inSteuerUndWaehrung,
  isEuVatId,
  leistungsendeFehler,
  teilleistungenWaehlbar,
  weitereAngabenKurz,
} from "./WeitereAngaben.tsx";

const leer: WeitereAngabenWerte = { currency: "EUR", ustId: "" };

function render(offen: boolean, kurz: string) {
  return renderToStaticMarkup(createElement(WeitereAngaben, { kurz, offen, onOffen: () => {} }, createElement("input", { "aria-label": "Fällig am" })));
}

describe("Weitere Angaben am Beleg", () => {
  it("nennt in der Überschrift die Währung und was sonst gesetzt ist", () => {
    expect(weitereAngabenKurz(leer)).toBe("EUR");
    expect(weitereAngabenKurz({ ...leer, currency: "usd", ustId: " IE6388047V " })).toBe("USD, USt-IdNr. IE6388047V");
  });

  it("nennt Teilleistungen je Monat als eigenen Teil, nur wenn das Häkchen gilt (#2182)", () => {
    expect(weitereAngabenKurz({ ...leer, teilleistungen: true })).toBe("EUR, Teilleistungen je Monat");
    expect(weitereAngabenKurz({ ...leer, teilleistungen: false })).toBe("EUR");
  });

  it("bietet das Häkchen nur bei § 13b mit EU-Leistung und Teilleistungen in mehreren Monaten an (#2182)", () => {
    expect(teilleistungenWaehlbar("eu", "2026-01-01", "2026-03-31")).toBe(true);
    expect(teilleistungenWaehlbar("drittland", "2026-01-01", "2026-03-31")).toBe(false);
    expect(teilleistungenWaehlbar(null, "2026-01-01", "2026-03-31")).toBe(false);
    expect(teilleistungenWaehlbar("eu", "2026-01-15", "2026-02-10")).toBe(false);
    expect(teilleistungenWaehlbar("eu", "", "2026-03-31")).toBe(false);
  });

  it("bietet das Häkchen nicht in Fremdwährung und nicht an einer Gutschrift an, die das Buchen sonst ablehnt (#2182)", () => {
    expect(teilleistungenWaehlbar("eu", "2026-01-01", "2026-03-31", true, 30_000)).toBe(false);
    expect(teilleistungenWaehlbar("eu", "2026-01-01", "2026-03-31", false, -30_000)).toBe(false);
    expect(teilleistungenWaehlbar("eu", "2026-01-01", "2026-03-31", false, 30_000)).toBe(true);
    expect(teilleistungenWaehlbar("eu", "2026-01-01", "2026-03-31", false, null)).toBe(true);
  });

  it("ist zu, bis die Seite ihn aufklappt, und behält die Felder im Bereich", () => {
    const zu = render(false, "EUR");
    expect(zu).toContain("<details");
    expect(zu).not.toMatch(/<details[^>]* open/);
    expect(zu).toContain("<strong>Weitere Angaben</strong>");
    expect(zu).toContain("EUR");
    expect(zu).toContain('aria-label="Fällig am"');
    expect(render(true, "EUR")).toMatch(/<details[^>]* open/);
  });

  it("kennt die Felder im Abschnitt unter ihrem Namen am Beleg, für Fehler aus Browser und Server", () => {
    for (const feld of ["supplierUstId", "teilleistungen13b", "currency", "exchangeRate", "exchangeRateDate"]) {
      expect(inSteuerUndWaehrung(feld), feld).toBe(true);
    }
    // Fälligkeit und Leistung stehen in den Belegdaten, die Notiz in ihrem eigenen Abschnitt (#355)
    for (const feld of ["supplierName", "category", "amounts", "dueDate", "serviceFrom", "serviceTo", "note", "", undefined]) {
      expect(inSteuerUndWaehrung(feld), String(feld)).toBe(false);
    }
  });

  it("Review #2463: kennt den Vorsteueranteil des Belegs und je Satz, der seit #1975 im Bereich steht", () => {
    for (const feld of ["vorsteuer", "vorsteuer-1900", "vorsteuer-700", "vorsteuerAnteil"]) expect(inSteuerUndWaehrung(feld), feld).toBe(true);
    for (const feld of ["vorsteuer-", "vorsteuerx", "steuer-1900"]) expect(inSteuerUndWaehrung(feld), feld).toBe(false);
  });

  it("hält eine USt-IdNr. aus der EU nur für gültig, wenn auch der Server sie beim Erwerb annimmt (Aufbau je Mitgliedstaat, #1413)", () => {
    for (const nummer of ["FR1234", "FR12345", "FR1234567890123", "NL123456789B01", "IE6388047V", "ATU12345678", "ATU1234", "DE812871812"]) {
      expect(isEuVatId(nummer), nummer).toBe((ustIdProblem(nummer, "L") ?? ustIdAufbauProblem(nummer)) === null);
    }
    expect(isEuVatId("ATU1234")).toBe(false);
    expect(isEuVatId(" atu 1234 5678 ")).toBe(true);
    expect(isEuVatId("XI123456789")).toBe(false);
  });

  it("meldet ein Leistungsende vor dem Beginn am Feld, wie der Server es ablehnt", () => {
    expect(leistungsendeFehler("2026-10-31", "2026-10-01")).toMatch(/Ende.*vor dem Beginn/);
    expect(leistungsendeFehler("2026-10-01", "2026-10-31")).toBeNull();
    expect(leistungsendeFehler("2026-10-01", "2026-10-01")).toBeNull();
    expect(leistungsendeFehler("", "2026-10-01")).toBeNull();
    expect(leistungsendeFehler("2026-10-01", "")).toBeNull();
  });
});
