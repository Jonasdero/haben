import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Betragszeile } from "../lib/betragszeile.ts";
import { DauerbelegBetraege, type DauerbelegState } from "./DauerbelegTeile.tsx";

// Die Kontaktauswahl des Formulars zieht die Server Functions und damit die Umgebungsprüfung nach; hier wird nichts davon
// gebraucht, die Beträge stehen ohne Kontakte da
vi.mock("../server/functions/contacts.ts", () => ({ getContactDetail: vi.fn(), saveContact: vi.fn() }));
vi.mock("../server/functions/bankverbindungen.ts", () => ({ getBankverbindungAuswahl: vi.fn() }));

/*
 * Beträge je Termin im Dauerbeleg (#2816, #2812): Jede Position trägt ihre eigene Kategorie, ohne eigene die der Vorlage.
 * An einer Miete steht der Privatanteil nach Fläche als Unterzeile mit denselben Feldern wie am Beleg, die Entnahme folgt
 * dem Satz.
 */

const MIETE = "aaaaaaaa-1111-4111-8111-111111111111";
const ENTNAHME = "bbbbbbbb-2222-4222-8222-222222222222";

const v: DauerbelegState = {
  name: "Büromiete Hafenstraße",
  supplierName: "Hafen Immobilien",
  supplierUstId: "",
  supplierContactId: null,
  reference: "",
  category: "miete",
  payment: "bank",
  note: "",
  recurrence: "P1M",
  nextDate: "2026-09-01",
  endDate: "",
  dueDays: "3",
};

const zeile = (patch: Partial<Betragszeile>): Betragszeile => ({
  key: 1,
  taxRate: 1900,
  net: "1.000,00",
  tax: "190,00",
  gross: "1.190,00",
  taxTouched: false,
  basis: "net",
  ...patch,
});

const render = (amounts: Betragszeile[], parsed: { net: number; tax: number }[], state: DauerbelegState = v, geladen = state.category) =>
  renderToStaticMarkup(
    createElement(DauerbelegBetraege, {
      v: state,
      platzhalter: [],
      set: () => {},
      error: () => undefined,
      categories: [
        { value: "miete", label: "Miete" },
        { value: "telefon", label: "Telefon" },
        { value: "internet", label: "Internet" },
      ],
      geladen,
      amounts,
      parsed,
      nachweis: "ausweis" as const,
      sums: { net: 100_000, tax: 19_000, gross: 119_000 },
      updateAmount: () => {},
      removeAmount: () => {},
      addRate: () => {},
      addFlaeche: () => {},
    }),
  );

describe("Beträge je Termin: Kategorie und Fläche je Position (#2816, #2812)", () => {
  it("bietet nach dem Wechsel der Vorlage keinen bereits belegten Steuersatz an", () => {
    const amounts = ([1900, 700, 0] as const).map((taxRate, i) => zeile({ key: i + 1, category: "miete", taxRate }));
    const html = render(
      amounts,
      amounts.map(() => ({ net: 100, tax: 0 })),
      { ...v, category: "telefon" },
      "miete",
    );
    expect(html).not.toContain("Steuersatz hinzufügen");
  });

  it("jede Position hat ihre Kategorie; ohne eigene zeigt sie die der Vorlage", () => {
    const html = render(
      [zeile({ category: null }), zeile({ key: 2, taxRate: 700, net: "10,00", tax: "0,70", gross: "10,70", category: "telefon" })],
      [
        { net: 100_000, tax: 19_000 },
        { net: 1_000, tax: 70 },
      ],
    );
    expect(html).toContain('aria-label="Kategorie Position 1"');
    expect(html).toContain('aria-label="Kategorie Position 2"');
    // Position 1 erbt die Kategorie der Vorlage, Position 2 trägt ihre eigene
    expect(html).toContain('value="Miete"');
    expect(html).toContain('value="Telefon"');
  });

  it("die Fläche steht als Unterzeile an der Miete, mit Rechnung und Entnahme nach dem Satz", () => {
    const html = render(
      [
        zeile({ category: "miete", zeilenKey: MIETE }),
        zeile({
          key: 2,
          net: "",
          tax: "",
          gross: "",
          category: "privatentnahme",
          zeilenKey: ENTNAHME,
          parentKey: MIETE,
          flaeche: { business: "14,77", total: "80,42" },
        }),
      ],
      [
        { net: 100_000, tax: 19_000 },
        { net: 0, tax: 0 },
      ],
    );
    expect(html).toContain("davon privat nach Fläche");
    expect(html).toContain('aria-label="Betriebliche Fläche Position 1 in Quadratmetern"');
    expect(html).toContain('aria-label="Ganze Fläche Position 1 in Quadratmetern"');
    expect(html).toContain("aufgerundet auf 18,37 %");
    // 81,63 % privat aus 1.000,00 € und 190,00 €: 816,30 € Entnahme und 155,10 € Umsatzsteuer
    expect(html).toContain("816,30\u00a0€");
    expect(html).toContain("155,10\u00a0€");
  });

  it("die Fläche bietet nur eine Position an, die es als Fläche gibt", () => {
    const miete = render([zeile({ category: "miete", zeilenKey: MIETE })], [{ net: 100_000, tax: 19_000 }]);
    expect(miete).toContain('aria-label="Weitere Aktionen Position 1"');
    const telefon = render([zeile({ category: "telefon", zeilenKey: MIETE })], [{ net: 100_000, tax: 19_000 }]);
    expect(telefon).not.toContain('aria-label="Weitere Aktionen Position 1"');
  });

  it("bietet den Privatanteil nach Fläche auch dann an, wenn schon eine Entnahme darunter steht (#2812)", () => {
    // Privatanteil nach Prozent aus #1975: Der Menüpunkt macht ihn zur Zeile nach Fläche, statt eine zweite anzulegen
    const prozent = render(
      [
        zeile({ key: 1, category: "miete", zeilenKey: MIETE }),
        zeile({ key: 2, net: "250,00", tax: "47,50", gross: "297,50", category: "privatentnahme", zeilenKey: ENTNAHME, parentKey: MIETE }),
      ],
      [
        { net: 100_000, tax: 19_000 },
        { net: 25_000, tax: 4_750 },
      ],
    );
    expect(prozent).toContain('aria-label="Weitere Aktionen Position 1"');
    // Steht die Fläche schon, bleibt der Punkt stehen und ist gesperrt: So sieht man, dass die Zeile schon da ist
    const mitFlaeche = render(
      [
        zeile({ key: 1, category: "miete", zeilenKey: MIETE }),
        zeile({
          key: 2,
          net: "",
          tax: "",
          gross: "",
          category: "privatentnahme",
          zeilenKey: ENTNAHME,
          parentKey: MIETE,
          flaeche: { business: "14,77", total: "80,42" },
        }),
      ],
      [
        { net: 100_000, tax: 19_000 },
        { net: 0, tax: 0 },
      ],
    );
    expect(mitFlaeche).toContain('aria-label="Weitere Aktionen Position 1"');
  });

  it("zwei Positionen in verschiedenen Kategorien tragen beide 19 % (#2816)", () => {
    // Telefon 30,00 € und Internet 10,00 €, beide zu 19 %: Der Server nimmt das an (jeKategorie), also muss das Formular
    // den Satz an der zweiten Zeile anbieten. Die Zeile entsteht mit „+ Steuersatz“ zunächst mit einem freien Satz (7 %);
    // ihre Kategorie steht danach auf Internet.
    const html = render(
      [
        zeile({ key: 1, category: "telefon", zeilenKey: MIETE }),
        zeile({ key: 2, taxRate: 700, net: "10,00", tax: "0,70", gross: "10,70", category: "internet", zeilenKey: ENTNAHME }),
      ],
      [
        { net: 3_000, tax: 570 },
        { net: 1_000, tax: 70 },
      ],
    );
    // Beide Zeilen bieten 19 % an: Telefon als eigenen Satz, Internet, weil es dort noch keinen gibt
    expect(html.split('value="1900"').length - 1).toBe(2);
    // Derselbe Satz zweimal in derselben Kategorie bleibt gesperrt: hier bietet die Telefonzeile 19 % als eigenen Satz an,
    // eine dritte Zeile in Telefon bekäme ihn nicht
    expect(html.split('value="700"').length - 1).toBe(2);
  });
});

/*
 * Kategorie der Vorlage gewechselt (#2875): Eine Zeile, die die geladene Kategorie trägt, zieht mit — gespeichert wird sie als
 * die gewählte (vorlagenBetraege). Die Auswahl muss zeigen, was gespeichert würde; sonst stünde „Miete“ an einer Zeile, die als
 * Telefon gebucht wird, und die Fläche darunter ließe sich nicht mehr speichern.
 */
describe("Kategorie der Vorlage gewechselt (#2875)", () => {
  it("die Zeile zeigt die Kategorie, die gespeichert würde", () => {
    const html = render([zeile({ category: "miete", zeilenKey: MIETE })], [{ net: 100_000, tax: 19_000 }], { ...v, category: "telefon" }, "miete");
    expect(html).toContain('aria-label="Kategorie Position 1"');
    expect(html).toContain('value="Telefon"');
    expect(html).not.toContain('value="Miete"');
  });

  it("eine eigene Position bleibt bei ihrer Kategorie", () => {
    const html = render([zeile({ category: "internet", zeilenKey: MIETE })], [{ net: 100_000, tax: 19_000 }], { ...v, category: "telefon" }, "miete");
    expect(html).toContain('value="Internet"');
  });
});
