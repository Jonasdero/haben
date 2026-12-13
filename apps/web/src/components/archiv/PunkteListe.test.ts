import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fehlerPunkte, PunkteListe } from "./PunkteListe.tsx";

const failed = (anzahl: number) =>
  Array.from({ length: anzahl }, (_, i) => ({ lexofficeId: `lx-${i + 1}`, number: i % 2 ? `RE-${i + 1}` : "", message: "Belegbild fehlt" }));
const liste = (anzahl: number) =>
  renderToStaticMarkup(createElement(PunkteListe, { titel: `${anzahl} offene Punkte beim Abruf`, noun: "Punkte", punkte: fehlerPunkte(failed(anzahl)) }));

describe("PunkteListe", () => {
  it("steht offen unter ihrer Überschrift, ohne <details>", () => {
    const html = liste(3);
    expect(html).toContain('<h3 class="punkte-titel">3 offene Punkte beim Abruf</h3>');
    expect(html).not.toContain("<details");
    expect(html.match(/class="punkte-zeile"/g)).toHaveLength(3);
  });

  it("kürzt wie jede Liste: 12 Punkte zeigen 5 und „7 weitere“, 25 den Link zum Dialog", () => {
    expect(liste(12)).toContain("7 weitere");
    expect(liste(25)).toMatch(/aria-haspopup="dialog"[^>]*>Alle 25 Punkte<\/button>/);
  });

  it("fehlt ganz ohne Punkte", () => {
    expect(liste(0)).toBe("");
  });
});

describe("fehlerPunkte", () => {
  it("nennt die Nummer, ohne sie die Kennung, dahinter den Grund", () => {
    expect(fehlerPunkte(failed(2))).toEqual([
      { key: "lx-1", text: "lx-1: Belegbild fehlt" },
      { key: "lx-2", text: "RE-2: Belegbild fehlt" },
    ]);
  });
});

describe("PunkteListe mit gekürzten Punkten", () => {
  it("verspricht nicht alle, wenn der Server nur die ersten liefert (120 Hinweise, 50 mitgeliefert)", () => {
    const punkte = Array.from({ length: 50 }, (_, i) => ({ key: `h${i}`, text: `Hinweis ${i + 1}` }));
    const html = renderToStaticMarkup(createElement(PunkteListe, { titel: "120 Hinweise zum DATEV-Export", noun: "Hinweise", punkte, gesamt: 120 }));
    expect(html).toContain("Haben nennt die ersten 50.");
    expect(html).toMatch(/>Alle 50 gezeigten Hinweise<\/button>/);
    expect(html).not.toContain(">Alle 50 Hinweise<");
  });
});
