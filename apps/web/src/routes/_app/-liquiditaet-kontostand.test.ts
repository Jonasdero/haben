import { liquiditaetsVorschau } from "@haben/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// Seite der Liquiditätsvorschau mit gemockten Karten: Ohne bekannten Kontostand startet die Vorschau bei 0 €, dann warnt sie nicht
const daten = vi.hoisted(() => ({ bekannt: true, mindestbestand: 5000_00 }));
vi.mock("../../server/functions/liquiditaet.ts", () => ({ getLiquiditaet: vi.fn() }));
vi.mock("../../components/MindestbestandKarte.tsx", () => ({ MindestbestandKarte: () => null }));
vi.mock("../../components/LohnVorschauKarte.tsx", () => ({ LohnVorschauKarte: () => null }));
vi.mock("../../components/ZahlungsverhaltenKarte.tsx", () => ({ ZahlungsverhaltenKarte: () => null }));
vi.mock("../../components/LiquiditaetHinweise.tsx", () => ({ LiquiditaetHinweise: () => null }));
vi.mock("../../components/BalanceChart.tsx", () => ({ BalanceChart: () => null }));
vi.mock("../../components/LiquiditaetSzenario.tsx", () => ({ SzenarioHinweis: () => null, SzenarioWahl: () => null, szenarioKunde: () => "" }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  linkOptions: <T>(options: T) => options,
  useNavigate: () => vi.fn(),
  createFileRoute: () => (options: object) => ({
    options,
    useRouteContext: () => ({ user: { role: "inhaber" } }),
    useSearch: () => ({}),
    useLoaderData: () => ({
      vorschau: liquiditaetsVorschau({ heute: "2026-12-01", horizont: "13w", start: 1000_00, posten: [] }),
      szenario: null,
      kunden: [],
      planposten: [],
      konten: { konten: [], bestandIds: [], bestand: 1000_00, ruecklage: 0, bekannt: daten.bekannt },
      mindestbestand: daten.mindestbestand,
      hinweise: [],
      lohn: "auto",
      zahlungsverhalten: true,
    }),
  }),
}));

const { Route } = await import("./auswertungen_.liquiditaet.tsx");
const seite = (bekannt: boolean) => {
  daten.bekannt = bekannt;
  return renderToStaticMarkup(createElement(Route.options.component as () => ReactNode));
};

it("warnt in Hinweis und Tabelle nur mit bekanntem Kontostand", () => {
  expect(seite(true)).toContain("Kontostand unterschreitet Mindestbestand");
  expect(seite(true)).toContain("Unter Mindestbestand");
  expect(seite(false)).not.toContain("Kontostand unterschreitet Mindestbestand");
  expect(seite(false)).not.toContain("Unter Mindestbestand");
});
