import { OHNE_SONDERBETRIEB } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GbrSection, schluesselHinweis, schluesselKurz } from "./-gbr.tsx";

// Der Abschnitt holt Server-Funktionen; hier zählen nur die Sätze
vi.mock("../../../server/functions/gbr.ts", () => ({
  getGbrReportCsv: vi.fn(),
  saveGbrPartnerFn: vi.fn(),
  saveGbrSharesFn: vi.fn(),
  saveGbrSpecialItemFn: vi.fn(),
  deleteGbrSpecialItemFn: vi.fn(),
  getGbrBelegeFn: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => async () => ({}) }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: async () => {} }) }));

/* Ohne Schlüssel kündigt die Seite gleiche Teile nur an, wenn der Vermerk der Anlage EÜR sie noch festschreiben wird (#639) */

type Report = Parameters<typeof schluesselHinweis>[0];

const gesellschafter = (number: number, gewicht: number | null = null) => ({
  number,
  name: `Testperson ${number}`,
  gewicht,
  gewinnanteil: null,
  sonderbetrieb: OHNE_SONDERBETRIEB,
  gewinnGesamt: null,
  einlagen: 0,
  entnahmen: 0,
});

const report = (rows: Report["rows"]): Report => ({
  year: 2025,
  gewinn: 0,
  gewichtSumme: rows.reduce((summe, row) => summe + (row.gewicht ?? 0), 0),
  rows,
  ohneZuordnung: { einlagen: 0, entnahmen: 0 },
  sonderergebnis: 0,
  sonderposten: [],
  abgegeben: null,
  nichtFestgehalten: null,
  abweichungen: [],
});

const GLEICHE_TEILE = "gleiche Teile";

describe("schluesselHinweis", () => {
  it("kündigt gleiche Teile an, solange das Jahr ohne Vermerk und ohne Schlüssel zwei Gesellschafter hat", () => {
    expect(schluesselHinweis(report([gesellschafter(1), gesellschafter(2)]), false)).toContain(GLEICHE_TEILE);
  });

  it("verspricht mit weniger als zwei Gesellschaftern keine gleichen Teile", () => {
    expect(schluesselHinweis(report([]), false)).toBe("Erfasse mindestens zwei Gesellschafter und ihren Verteilungsschlüssel für dieses Jahr.");
    expect(schluesselHinweis(report([gesellschafter(1)]), false)).not.toContain(GLEICHE_TEILE);
  });

  it("verspricht nach dem Vermerk keine gleichen Teile mehr", () => {
    expect(schluesselHinweis(report([gesellschafter(1), gesellschafter(2)]), true)).toBe(
      "Erfasse mindestens zwei Gesellschafter und ihren Verteilungsschlüssel für dieses Jahr.",
    );
  });

  it("entfällt mit gespeichertem Schlüssel", () => {
    expect(schluesselHinweis(report([gesellschafter(1, 1), gesellschafter(2, 2)]), false)).toBeNull();
  });
});

describe("Stand bei Abgabe", () => {
  const abschnitt = (r: Report) => renderToStaticMarkup(createElement(GbrSection, { report: r, vermerkt: true }));
  const mitSchluessel = report([gesellschafter(1, 1), gesellschafter(2, 2)]);
  const NICHT_FESTGEHALTEN = "Stand bei Abgabe nicht festgehalten";

  it("sagt, dass nichts festgehalten ist, auch wenn inzwischen ein Schlüssel gespeichert ist (#2614)", () => {
    for (const r of [report([gesellschafter(1)]), mitSchluessel])
      expect(abschnitt({ ...r, nichtFestgehalten: { filedOn: "2026-01-10" } })).toContain(
        "Stand bei Abgabe nicht festgehalten: Beim Vermerk der Anlage EÜR vom 10.01.2026 waren weniger als zwei Gesellschafter erfasst und kein Verteilungsschlüssel gespeichert.",
      );
  });

  it("schweigt bei festgehaltener Feststellung und ohne Vermerk", () => {
    const festgehalten = abschnitt({ ...mitSchluessel, abgegeben: { filedOn: "2026-01-10" } });
    expect(festgehalten).toContain("Festgehalten mit dem Vermerk der Anlage EÜR vom 10.01.2026.");
    expect(festgehalten).not.toContain(NICHT_FESTGEHALTEN);
    expect(abschnitt(mitSchluessel)).not.toContain(NICHT_FESTGEHALTEN);
  });
});

describe("schluesselKurz", () => {
  const zeile = (number: number, gewicht: number | null) => ({ number, gewicht }) as unknown as Parameters<typeof schluesselKurz>[0][number];
  it("nennt den gespeicherten Schlüssel in der Folge der Nummern", () => {
    expect(schluesselKurz([zeile(1, 1), zeile(2, 2)])).toBe("1 : 2");
  });
  it("lässt Unbeteiligte weg und sagt „fehlt“ ohne Schlüssel", () => {
    expect(schluesselKurz([zeile(1, 3), zeile(2, null), zeile(3, 1)])).toBe("3 : 1");
    expect(schluesselKurz([zeile(1, null), zeile(2, 0)])).toBe("fehlt");
  });
});
