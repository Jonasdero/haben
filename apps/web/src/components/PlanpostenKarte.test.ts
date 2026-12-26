import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PlanpostenStand } from "../server/modules/liquiditaet/index.ts";
import { planpostenFehler, planpostenGespeichert } from "./PlanpostenDialog.tsx";
import { PlanpostenAbgelaufen, PlanpostenKarte, planpostenTermine, suchePlanpostenZu } from "./PlanpostenKarte.tsx";

vi.mock("../server/functions/liquiditaet.ts", () => ({ savePlanpostenFn: vi.fn(), deletePlanpostenFn: vi.fn() }));

/* Planposten der Liquiditätsvorschau (#2760): Karte und Hinweis je Rolle, Prüfung und Meldung des Dialogs */

const entnahme: PlanpostenStand = {
  id: "p1",
  version: 1,
  text: "Privatentnahme",
  richtung: "aus",
  betrag: 300_000,
  ersterTermin: "2026-12-01",
  rhythmus: "P1M",
  ende: null,
  sicherheit: "erwartet",
  abgelaufenAm: null,
  inVorschau: true,
};
const kaution: PlanpostenStand = {
  ...entnahme,
  id: "p2",
  text: "Kaution",
  rhythmus: null,
  ersterTermin: "2026-11-19",
  abgelaufenAm: "2026-11-19",
  inVorschau: false,
};

const nichts = () => Promise.resolve();
const karte = (planposten: PlanpostenStand[], aendern: boolean) =>
  renderToStaticMarkup(createElement(PlanpostenKarte, { planposten, bis: "2027-02-18", offen: undefined, onOeffnen: nichts, onSchliessen: nichts, aendern }));

describe("Karte „Planposten“", () => {
  it.each([
    [{ ersterTermin: "2026-12-01", rhythmus: null, ende: null }, "einmalig am 01.12.2026"],
    [{ ersterTermin: "2026-12-01", rhythmus: "P1M", ende: null }, "monatlich ab 01.12.2026"],
    [{ ersterTermin: "2026-12-01", rhythmus: "P1Y", ende: "2030-12-01" }, "jährlich ab 01.12.2026 bis 01.12.2030"],
  ] as const)("Termine im Klartext: %o", (termine, text) => {
    expect(planpostenTermine(termine)).toBe(text);
  });

  it("der Inhaber kann hinzufügen und ändern, die Steuerberatung sieht nur die Posten", () => {
    const inhaber = karte([entnahme], true);
    expect(inhaber).toContain("Planposten hinzufügen");
    expect(inhaber).toContain('aria-label="Ändern: Privatentnahme"');
    const steuerberatung = karte([entnahme], false);
    expect(steuerberatung).toContain("Privatentnahme");
    expect(steuerberatung).toContain("-3.000,00");
    expect(steuerberatung).not.toContain("<button");
    expect(karte([], false)).toContain("Keine Planposten eingetragen.");
  });

  it("zeigt den Status nur, wenn einer abgelaufen ist", () => {
    expect(karte([entnahme], true)).not.toContain("Status</th>");
    const html = karte([entnahme, kaution], true);
    expect(html).toContain("Status</th>");
    expect(html.match(/Abgelaufen/g)).toHaveLength(1);
    expect(html).toContain("letzter Termin 19.11.2026");
  });

  it("der Hinweis oben nennt nur abgelaufene", () => {
    const hinweis = (planposten: PlanpostenStand[]) => renderToStaticMarkup(createElement(PlanpostenAbgelaufen, { planposten, onOeffnen: () => {} }));
    expect(hinweis([entnahme])).toBe("");
    const html = hinweis([entnahme, kaution]);
    expect(html).toContain("Planposten „Kaution“ ist abgelaufen, der letzte Termin war am 19.11.2026.");
    expect(html).toContain("Verschieb oder lösch ihn.");
    expect(html).toMatch(/banner-aktion.*<button[^>]*class="btn btn-sm" aria-label="Ändern: Kaution"/);
    expect(html).not.toContain("Privatentnahme");
    const zwei = hinweis([kaution, { ...kaution, id: "p3", text: "Messe" }]);
    expect(zwei).not.toContain("banner-aktion");
    expect(zwei.match(/<li>.*?<\/li>/g)).toHaveLength(2);
    expect(zwei).toContain('aria-label="Ändern: Messe"');
  });
});

describe("Dialog „Planposten“", () => {
  it("schließt nur den eigenen und lässt die übrige Ansicht stehen", () => {
    expect(suchePlanpostenZu({ horizont: "6m", planposten: "p1" }, "p1")).toEqual({ horizont: "6m", planposten: undefined });
    // Mit Escape geschlossen, speichert der erste zu Ende, während der zweite offen ist
    expect(suchePlanpostenZu({ horizont: "6m", planposten: "p2" }, "p1")).toEqual({ horizont: "6m", planposten: "p2" });
  });

  const gueltig = { text: "Laptop", betrag: "2.500", ersterTermin: "2026-12-01", rhythmus: "P1M" as const, ende: "" };
  const fehlerhaft = (eingabe: Partial<Parameters<typeof planpostenFehler>[0]>) =>
    Object.entries(planpostenFehler({ ...gueltig, ...eingabe })).flatMap(([feld, fehler]) => (fehler ? [feld] : []));

  it.each([
    ["gültig", {}, []],
    ["Ende am ersten Termin", { ende: "2026-12-01" }, []],
    ["leer", { text: " ", betrag: "", ersterTermin: "" }, ["text", "betrag", "ersterTermin"]],
    ["Betrag 0", { betrag: "0" }, ["betrag"]],
    ["Betrag negativ", { betrag: "-5" }, ["betrag"]],
    ["Betrag über 1 Mrd. €", { betrag: "1.000.000.000,01" }, ["betrag"]],
    ["vertipptes Jahr", { ersterTermin: "0206-12-01" }, ["ersterTermin"]],
    ["Ende vor dem ersten Termin", { ende: "2026-11-30" }, ["ende"]],
    // Das Feld steht dann nicht da, der Rest einer früheren Eingabe darf nicht aufhalten
    ["einmalig mit altem Ende", { rhythmus: null, ende: "2026-11-30" }, []],
  ])("%s", (_, eingabe, felder) => {
    expect(fehlerhaft(eingabe)).toEqual(felder);
  });

  it("sagt, wenn der erste Termin nach dem Horizont liegt", () => {
    expect(planpostenGespeichert("2027-02-18", "2027-02-18")).toBe("Planposten gespeichert.");
    expect(planpostenGespeichert("2027-06-01", "2027-02-18")).toBe(
      "Planposten gespeichert. Der erste Termin liegt nach dem 18.02.2027; wähl oben einen längeren Horizont, um ihn zu sehen.",
    );
  });
});
