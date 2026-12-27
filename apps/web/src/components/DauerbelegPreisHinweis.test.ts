import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className, "aria-label": name }: { children: ReactNode; className?: string; "aria-label"?: string }) =>
    createElement("a", { className, "aria-label": name }, children),
}));
import type { DauerbelegPreis } from "../server/modules/bank/index.ts";
import { DauerbelegPreisHinweis } from "./DauerbelegPreisHinweis.tsx";

/* Aufbau und Namen der Knöpfe; welche Wege es gibt, prüft -bank-zuordnung.review.test.ts (#4053) */
const preis = (felder: Partial<DauerbelegPreis> = {}): DauerbelegPreis => ({
  belegId: "b1",
  dauerbelegId: "d1",
  name: "Software",
  termin: "2026-12-21",
  bisher: 49_00,
  neu: 59_00,
  dauerbelegAngepasst: false,
  uebernehmbar: true,
  ...felder,
});
const hinweis = (...preise: DauerbelegPreis[]) => renderToStaticMarkup(createElement(DauerbelegPreisHinweis, { preise }));
const knoepfe = (html: string) => [...html.matchAll(/<a class="([^"]*)" aria-label="([^"]*)">/g)].map(([, klasse, name]) => [klasse, name]);

describe("Hinweis auf einen anderen Betrag als im Dauerbeleg", () => {
  it("genau ein Weg: kleiner Knopf rechts neben dem Text", () => {
    const html = hinweis(preis({ dauerbelegAngepasst: true, uebernehmbar: false }));
    expect(html).toContain('class="banner banner-info banner-aktion"');
    expect(knoepfe(html)).toEqual([["btn btn-sm", "Beleg prüfen: Software"]]);
    expect(html).toMatch(/neue Rechnung\.<\/div><\/div><a /);
  });

  it("zwei Wege stehen unter dem Text", () => {
    const html = hinweis(preis());
    expect(html).not.toContain("banner-aktion");
    expect(knoepfe(html)).toEqual([
      ["btn", "Beleg prüfen: Software"],
      ["btn", "Ab jetzt 59,00\u00a0€: Software"],
    ]);
  });

  it("mehrere Dauerbelege: Jeder Knopf nennt seinen, auch wenn je nur einer bleibt", () => {
    const html = hinweis(preis({ uebernehmbar: false }), preis({ belegId: "b2", dauerbelegId: "d2", name: "Hosting", uebernehmbar: false }));
    expect(html).not.toContain("banner-aktion");
    expect(knoepfe(html).map(([, name]) => name)).toEqual(["Beleg prüfen: Software", "Beleg prüfen: Hosting"]);
  });

  const angepasst = { dauerbelegAngepasst: true, uebernehmbar: false };
  it.each([
    ["Dauerbeleg und Beleg weichen ab", [preis()], "Dauerbeleg"],
    ["Dauerbeleg beendet oder Beleg auf § 13b umgestellt", [preis({ uebernehmbar: false })], "Dauerbeleg"],
    ["nur der Beleg weicht ab", [preis(angepasst)], "Beleg"],
    ["mehrere, nur die Belege weichen ab", [preis(angepasst), preis({ ...angepasst, belegId: "b2" })], "Beleg"],
  ])("Name des Bereichs, %s", (_fall, preise, wo) => {
    expect(hinweis(...preise)).toContain(`<section aria-label="Anderer Betrag als im ${wo}"`);
  });
});
