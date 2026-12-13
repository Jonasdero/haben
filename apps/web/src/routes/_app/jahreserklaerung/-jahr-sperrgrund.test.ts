import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type Issue, Issues, sperrgrund } from "./-jahr-teile.tsx";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
}));
// Die Karten der Seite holen Server-Funktionen; hier zählt nur der Satz
vi.mock("./-jahr-senden.tsx", () => ({ FORM_LABEL: {}, SubmitPanel: () => null }));
vi.mock("../../../server/functions/annual.ts", () => ({ saveAnnualFigures: vi.fn() }));

/*
 * Was die Abgabe einer Jahreserklärung sperrt, steht in der Karte „In Mein ELSTER eintragen“ über dem gesperrten Knopf
 * (#2110). Die Warnungen selbst stehen schon als Banner daneben, am Handy darüber; die Karte nennt nur ihre Zahl und
 * verlinkt die erste, statt jede ein zweites Mal aufzuzählen.
 */

const firmendaten: Issue = { tone: "fehler", text: "In den Firmendaten fehlt Steuernummer.", link: "/einstellungen", bereich: "firma" };
const nullerklaerung: Issue = { tone: "fehler", text: "Keine Umsätze und keine Vorsteuer: eine Nullerklärung geht über das ELSTER-Portal." };
const voranmeldung: Issue = { tone: "hinweis", text: "Für keinen Monat gibt es eine in Haben gesendete Voranmeldung." };

const satz = (issues: Issue[]) => renderToStaticMarkup(createElement(Fragment, null, sperrgrund(issues, "ust-warnung")));

describe("sperrgrund", () => {
  it("ist null, solange nur Hinweise da sind, die nicht sperren", () => {
    expect(sperrgrund([], "ust-warnung")).toBeNull();
    expect(sperrgrund([voranmeldung], "ust-warnung")).toBeNull();
  });

  it("nennt eine Warnung ohne ihren Text und verlinkt sie", () => {
    expect(satz([voranmeldung, firmendaten])).toBe('Gesperrt wegen einer Warnung. <a href="#ust-warnung">Zur Warnung</a>');
  });

  it("verspricht keine Freigabe, die nie kommt: die Nullerklärung geht nur über das ELSTER-Portal", () => {
    expect(satz([nullerklaerung])).not.toMatch(/bis|geklärt|sobald/);
  });

  it("zählt mehrere Warnungen und lässt Hinweise aus", () => {
    expect(satz([firmendaten, voranmeldung, nullerklaerung])).toBe('Gesperrt wegen 2 Warnungen. <a href="#ust-warnung">Zu den Warnungen</a>');
  });
});

describe("Issues", () => {
  const banner = (issues: Issue[]) => renderToStaticMarkup(createElement(Issues, { issues, warnungId: "ust-warnung" }));

  it("macht die erste Warnung zum Ziel des Links, auch wenn ein Hinweis davor steht", () => {
    const html = banner([voranmeldung, firmendaten, nullerklaerung]);
    expect(html.match(/id="ust-warnung"/g)).toHaveLength(1);
    expect(html.indexOf('id="ust-warnung"')).toBeGreaterThan(html.indexOf(voranmeldung.text));
    expect(html.indexOf('id="ust-warnung"')).toBeLessThan(html.indexOf("In den Firmendaten"));
    expect(html.match(/tabindex="-1"/g)).toHaveLength(1);
  });

  it("sagt Screenreadern, welcher Banner warnt", () => {
    const html = banner([voranmeldung, nullerklaerung]);
    expect(html).toContain('<span class="visually-hidden">Warnung: </span>Keine Umsätze');
    expect(html).not.toContain("Warnung: </span>Für keinen Monat");
  });
});
