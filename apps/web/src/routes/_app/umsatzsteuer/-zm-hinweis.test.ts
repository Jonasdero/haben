import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock("../../../server/functions/elster-klaerung.ts", () => ({ klaereElsterUebermittlung: {} }));
vi.mock("../../../server/functions/eric.ts", () => ({ getElsterAuftrag: {} }));
vi.mock("../../../server/functions/zm.ts", () => ({ getZm: {}, submitZmMeldung: {}, vermerkeZmAbgabeFn: {} }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => async () => ({}) }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options, useLoaderData: () => state.data }),
  Link: ({ children, to, "aria-label": name }: { children: ReactNode; to: string; "aria-label"?: string }) =>
    createElement("a", { href: to, "aria-label": name }, children),
  getRouteApi: () => ({ useRouteContext: () => "2026-04-10" }),
  notFound: () => new Error("notFound"),
  useNavigate: () => async () => {},
  useRouter: () => ({ invalidate: async () => {} }),
}));
import { EricHinweis } from "../../../components/EricHinweis.tsx";
import { Route } from "./zm.$quartal.tsx";

const q1 = { year: 2026, month: 41 };
const jahr = { year: 2026, month: 45 };

function seite(data: Record<string, unknown> = {}) {
  state.data = {
    mode: "simuliert",
    period: q1,
    zeitraeume: [q1],
    zurueck: { year: 2025, month: 44 },
    vor: { year: 2026, month: 42 },
    issues: [],
    zeilen: [],
    quellen: [],
    kz21: null,
    kz41: null,
    frist: "2026-04-25",
    sent: false,
    submissions: [],
    naechste: { zeilen: [], berichtigt: false },
    bestaetigung: { moeglich: false, offen: 0 },
    ...data,
  };
  const Seite = (Route as unknown as { options: { component: ComponentType } }).options.component;
  return renderToStaticMarkup(createElement(Seite));
}

const pfeile = (html: string) => [...html.matchAll(/<a [^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);

describe("ZM-Seite: Hinweis bei fehlender Einrichtung", () => {
  it("sagt nicht, dass nichts ans Finanzamt geht: die ZM geht an das BZSt", () => {
    const html = seite();
    expect(html).toContain(renderToStaticMarkup(createElement(EricHinweis, { empfaenger: "Bundeszentralamt für Steuern" })));
    expect(html).not.toContain(renderToStaticMarkup(createElement(EricHinweis)));
  });
});

describe("ZM-Seite: Quartal, obwohl jährlich gemeldet wird (#2717)", () => {
  const zeilen = [{ ustId: "ATU12345678", art: "S", betrag: 100_000 }];
  const umsatz = { zeilen, naechste: { zeilen, berichtigt: false } };
  const falsch = { ...umsatz, issues: [{ tone: "error", text: "2026 meldest du jährlich.", zeitraum: jahr }] };

  it("nennt keine Frist und bietet weder Senden noch Vermerken an, nur den Weg zum Kalenderjahr", () => {
    const richtig = seite(umsatz);
    for (const text of ["Fällig am", "Schon anders abgegeben?", "Meldung an das BZSt"]) expect(richtig).toContain(text);
    const html = seite(falsch);
    for (const text of ["Fällig am", "Schon anders abgegeben?", "Meldung an das BZSt"]) expect(html).not.toContain(text);
    expect(html).toContain("Zur Meldung Kalenderjahr 2026");
  });

  it("die Pfeile nennen das eigene Kalenderjahr nicht Vorjahr oder Folgejahr", () => {
    expect(pfeile(seite({ ...falsch, period: { year: 2026, month: 43 }, zurueck: jahr, vor: jahr }))).toEqual(["Kalenderjahr 2026", "Kalenderjahr 2026"]);
    expect(pfeile(seite({ period: jahr, zeitraeume: [jahr], zurueck: { year: 2025, month: 45 }, vor: { year: 2027, month: 45 } }))).toEqual([
      "Vorjahr 2025",
      "Folgejahr 2027",
    ]);
  });
});
