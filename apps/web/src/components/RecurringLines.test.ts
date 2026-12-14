import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PositionsFeld } from "../lib/editor-lines.ts";
import { positionsFehler } from "../lib/editor-lines.ts";
import { type LineState, lineState, parseLine, RecurringLineRow } from "./RecurringLines.tsx";

/*
 * Zeile einer Vorlage wie im Rechnungseditor (#355): Jedes Feld steht in `Field` mit seinem Namen darüber, trägt bei
 * seinem Fehler `aria-invalid` und zeigt per `aria-describedby` auf seine Meldung darunter. Vor dem ersten Speichern ist
 * nichts markiert.
 */

const line = lineState({ description: "", detail: "", quantity: 0, unit: "Psch.", unitPrice: 9500, taxRate: 1900 });

function zeile(l: LineState, meldung: (feld: PositionsFeld) => string | undefined = () => undefined, removable = false) {
  return renderToStaticMarkup(
    createElement(() =>
      RecurringLineRow({
        line: l,
        parsed: parseLine(l, false),
        nummer: "1",
        special: false,
        grossPrices: false,
        amountLabel: "Gesamt netto",
        units: [],
        meldung,
        removable,
        griff: null,
        arbeitskosten: false,
        update: () => undefined,
        remove: () => undefined,
      }),
    ),
  );
}

function render(nachDemSpeichern: boolean, removable = false) {
  const fehler = positionsFehler(line);
  return zeile(line, (feld) => (nachDemSpeichern ? (fehler[feld] ?? undefined) : undefined), removable);
}

/** Das Eingabefeld mit diesem aria-label */
const eingabe = (html: string, label: string) => html.match(new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? "";
/** Die Meldung, auf die das Feld per aria-describedby zeigt */
const meldungZu = (html: string, label: string) => {
  const id = eingabe(html, label).match(/aria-describedby="([^"]+)"/)?.[1] ?? "-";
  return html.match(new RegExp(`<span id="${id}" class="field-error">([^<]*)</span>`))?.[1];
};
const PREIS = "Einzelpreis netto Position 1 in Euro";

describe("RecurringLineRow", () => {
  it("zeigt in der Serie den vollen Betrag ohne Rabattfeld", () => {
    const html = zeile(lineState({ description: "Wartung", detail: "", quantity: 3000, unit: "Std.", unitPrice: 9500, taxRate: 1900 }));
    expect(html).toMatch(/285,00\s€/);
    expect(eingabe(html, "Rabatt Position 1, Prozent oder Betrag")).toBe("");
  });

  it("markiert vor dem ersten Speichern nichts", () => {
    const html = render(false);
    expect(html).not.toContain("aria-invalid");
    expect(html).not.toContain("field-error");
  });

  it("markiert nach dem Speichern genau die Felder mit Fehler, jedes mit seiner Meldung", () => {
    const html = render(true);
    expect(eingabe(html, "Bezeichnung Position 1")).toContain(`aria-invalid="true"`);
    expect(meldungZu(html, "Bezeichnung Position 1")).toBe("Bezeichnung fehlt.");
    expect(eingabe(html, "Menge Position 1")).toContain(`aria-invalid="true"`);
    expect(meldungZu(html, "Menge Position 1")).toBe("Menge muss eine Zahl über 0 sein.");
    expect(eingabe(html, PREIS)).not.toContain("aria-invalid");
    expect(eingabe(html, PREIS)).not.toContain("aria-describedby");
  });

  it("zeigt „Entfernen“ nur, wenn die Position nicht die einzige ist (#2199)", () => {
    expect(render(false)).not.toContain("Position 1 entfernen");
    expect(render(false, true)).toContain(`aria-label="Position 1 entfernen"`);
  });
});

describe("Position zu 0,00 € in der Vorlage (#2430)", () => {
  const vorlage = { description: "Anfahrt", detail: "", quantity: 1000, unit: "Psch.", unitPrice: 0, taxRate: 1900 as const };

  function nullZeile(unitPrice: number) {
    const l = lineState({ ...vorlage, unitPrice });
    return { l, html: zeile(l) };
  }

  it("steht nach dem Öffnen mit 0,00 da, die leere neue Zeile bleibt leer", () => {
    expect(lineState(vorlage).unitPrice).toBe("0,00");
    expect(parseLine(lineState(vorlage), false).valid).toBe(true);
    expect(lineState({ ...vorlage, description: "" }).unitPrice).toBe("");
  });

  it("zeigt unter der Position den Hinweis, der Einzelpreis verweist darauf, ohne Fehler", () => {
    const { l, html } = nullZeile(0);
    const id = `pos-null-${l.key}`;
    expect(html).toContain(`<p id="${id}" class="line-note small muted">Position zu 0,00 €: So steht sie auf dem Beleg. Fehlt der Preis, trag ihn ein.</p>`);
    expect(eingabe(html, PREIS)).toContain(`aria-describedby="${id}"`);
    expect(eingabe(html, PREIS)).not.toContain("aria-invalid");
  });

  it("mit Preis kein Hinweis", () => {
    const { html } = nullZeile(9500);
    expect(html).not.toContain("pos-null-");
    expect(eingabe(html, PREIS)).not.toContain("aria-describedby");
  });
});

describe("Beschreibung der Position in der Vorlage wie im Rechnungseditor (#2642)", () => {
  const mitDetail = (detail: string) =>
    zeile(lineState({ description: "Wartung {monat}", detail, quantity: 1000, unit: "Psch.", unitPrice: 9500, taxRate: 1900 }));

  it("leer steht sie hinter „Beschreibung ergänzen“", () => {
    const html = mitDetail("");
    expect(html).toContain(`aria-label="Beschreibung ergänzen zu Position 1"`);
    expect(html).not.toContain("<textarea");
  });

  it("mit Inhalt steht das Feld offen, mit Namen und Platzhalter wie im Rechnungseditor", () => {
    const html = mitDetail("Updates im {monat}");
    const feld = html.match(/<textarea[^>]*>/)?.[0] ?? "";
    expect(feld).toContain(`aria-label="Beschreibung zu Position 1 (optional)"`);
    expect(feld).toContain(`placeholder="Beschreibung zu Position 1"`);
    expect(html).toContain("Updates im {monat}</textarea>");
    expect(html).not.toContain("Beschreibung ergänzen");
  });
});
