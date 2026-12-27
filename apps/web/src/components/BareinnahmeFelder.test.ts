import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BareinnahmeFelder, bareinnahmeWahl } from "./BareinnahmeFelder.tsx";

/** Steuer einer Bareinnahme ohne Rechnung; Spende und Zuschuss nur mit Sphären (#3769) */

const regulaer = { behandlung: "regulaer", steuersatz: 1900 } as const;
const spende = { behandlung: "spendeErhalten", steuersatz: 0 } as const;
const zuschuss = { behandlung: "zuschuss", steuersatz: 0 } as const;

const render = (mitSphaeren: boolean, value: Parameters<typeof BareinnahmeFelder>[0]["value"], kleinunternehmer = false) =>
  renderToStaticMarkup(createElement(BareinnahmeFelder, { kleinunternehmer, mitSphaeren, value, onChange: () => undefined }));

describe("BareinnahmeFelder", () => {
  it.each([false, true])("bietet Spende und Zuschuss nur mit Sphären an (Kleinunternehmer: %s)", (kleinunternehmer) => {
    for (const label of ["Spende (erhalten)", "Zuschuss (ohne Gegenleistung)"]) {
      expect(render(true, regulaer, kleinunternehmer)).toContain(label);
      expect(render(false, regulaer, kleinunternehmer)).not.toContain(label);
    }
  });

  it("grenzt Spende und Zuschuss im Hinweis ab, die übrigen haben keinen", () => {
    expect(render(true, spende)).toContain("Sponsoring");
    expect(render(true, zuschuss)).toMatch(/Investitionszuschüsse.*rückzahlbare Mittel/);
    expect(render(true, regulaer)).not.toContain("Sponsoring");
  });

  it("fällt ohne Sphären auf die erste passende Behandlung zurück", () => {
    expect(bareinnahmeWahl(spende, false, true)).toEqual(spende);
    expect(bareinnahmeWahl(spende, true, true)).toEqual(spende);
    expect(bareinnahmeWahl(spende, false, false)).toEqual(regulaer);
  });
});
