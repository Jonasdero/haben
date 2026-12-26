import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlanpostenStand } from "../server/modules/liquiditaet/index.ts";
import { ohnePlanpostenText, SzenarioHinweis, szenarioKunde, szenarioTage, weglassbar } from "./LiquiditaetSzenario.tsx";

/* Szenario der Liquiditätsvorschau (#2539): Tage aus dem Feld, Name der Wahl und der Satz über der Kurve */

describe("Szenario der Liquiditätsvorschau", () => {
  it.each([
    ["1", 1],
    [" 45 ", 45],
    ["365", 365],
    ["366", null],
    ["0", null],
    ["", null],
    ["-5", null],
    ["14,5", null],
    ["1e2", null],
  ])("Tage später „%s“ → %s", (text, tage) => {
    expect(szenarioTage(text)).toBe(tage);
  });

  it("nennt Kunden, alle und einen Kunden aus einem Link, der hier keine Eingänge hat", () => {
    const kunden = [{ id: "a", name: "Nordwerk" }];
    expect(szenarioKunde(kunden, "a")).toBe("Nordwerk");
    expect(szenarioKunde(kunden, "alle")).toBe("Alle Kunden");
    expect(szenarioKunde(kunden, "b")).toBe("Kunde ohne Eingänge");
  });

  const satz = (tage: number, anzahl: number, betrag: number) =>
    renderToStaticMarkup(createElement(SzenarioHinweis, { kunde: { name: "Nordwerk", tage }, bis: "2027-02-18", nachDemEnde: { anzahl, betrag } })).replace(
      /<[^>]+>/g,
      "",
    );

  it("sagt, welche Eingänge erst nach dem Ende kommen", () => {
    expect(satz(1, 0, 0)).toBe("Szenario: Nordwerk, Zahlung 1 Tag später.");
    expect(satz(30, 1, 119_000)).toBe(
      "Szenario: Nordwerk, Zahlung 30 Tage später. Ein Eingang über 1.190,00\u00a0€ kommt dadurch erst nach dem 18.02.2027 und fehlt im Stand am Ende.",
    );
    expect(satz(30, 2, 200_000)).toContain("2 Eingänge über 2.000,00\u00a0€ kommen dadurch erst nach dem 18.02.2027 und fehlen im Stand am Ende.");
  });

  it("bietet nur Planposten mit Terminen in der Vorschau an, dazu den gewählten (#2760)", () => {
    const [laptop, messe] = [
      { id: "p1", inVorschau: true },
      { id: "p2", inVorschau: false },
    ] as PlanpostenStand[];
    expect(weglassbar([laptop!, messe!], undefined)).toEqual([laptop]);
    expect(weglassbar([laptop!, messe!], "alle")).toEqual([laptop]);
    expect(weglassbar([laptop!, messe!], "p2")).toEqual([laptop, messe]);
  });

  it("nennt den weggelassenen Planposten, allein und mit einem Kunden (#2760)", () => {
    const planposten = [{ id: "p1", text: "Laptop" }];
    const text = (props: Partial<Parameters<typeof SzenarioHinweis>[0]>) =>
      renderToStaticMarkup(createElement(SzenarioHinweis, { bis: "2027-02-18", nachDemEnde: { anzahl: 0, betrag: 0 }, ...props })).replace(/<[^>]+>/g, "");
    expect(text({ ohne: ohnePlanpostenText(planposten, "p1") })).toBe("Szenario: ohne Planposten „Laptop“.");
    expect(text({ ohne: ohnePlanpostenText(planposten, "alle"), kunde: { name: "Nordwerk", tage: 1 } })).toBe(
      "Szenario: Nordwerk, Zahlung 1 Tag später; ohne Planposten.",
    );
  });
});
