import { liquiditaetsVorschau } from "@haben/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { PlanpostenStand } from "../../server/modules/liquiditaet/index.ts";

/* Planposten auf der Seite der Liquiditätsvorschau (#2760) je Rolle: der Dialog aus der Adresse und der Hinweis auf abgelaufene */

const kaution: PlanpostenStand = {
  id: "11111111-1111-4111-8111-111111111111",
  version: 1,
  text: "Kaution",
  richtung: "aus",
  betrag: 180_000,
  ersterTermin: "2026-11-19",
  rhythmus: null,
  ende: null,
  sicherheit: "erwartet",
  abgelaufenAm: "2026-11-19",
  inVorschau: false,
};
const stand = vi.hoisted(() => ({ rolle: "inhaber", planposten: undefined as string | undefined }));

vi.mock("../../server/functions/liquiditaet.ts", () => ({ getLiquiditaet: vi.fn() }));
vi.mock("../../components/PlanpostenDialog.tsx", () => ({
  PlanpostenDialog: ({ planposten }: { planposten: PlanpostenStand | null }) => createElement("dialog", null, planposten?.text ?? "neu"),
}));
vi.mock("../../components/MindestbestandKarte.tsx", () => ({ MindestbestandKarte: () => null }));
vi.mock("../../components/LohnVorschauKarte.tsx", () => ({ LohnVorschauKarte: () => null }));
vi.mock("../../components/ZahlungsverhaltenKarte.tsx", () => ({ ZahlungsverhaltenKarte: () => null }));
vi.mock("../../components/LiquiditaetHinweise.tsx", () => ({ LiquiditaetHinweise: () => null }));
vi.mock("../../components/BalanceChart.tsx", () => ({ BalanceChart: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  linkOptions: <T>(options: T) => options,
  useNavigate: () => vi.fn(),
  createFileRoute: () => (options: object) => ({
    options,
    useRouteContext: () => ({ user: { role: stand.rolle } }),
    useSearch: () => ({ planposten: stand.planposten }),
    useLoaderData: () => ({
      vorschau: liquiditaetsVorschau({ heute: "2026-12-01", horizont: "13w", start: 0, posten: [] }),
      szenario: null,
      kunden: [],
      planposten: [kaution],
      konten: { konten: [], bestandIds: [], bestand: 0, ruecklage: 0, bekannt: true },
      mindestbestand: null,
      hinweise: [],
      lohn: "auto",
      zahlungsverhalten: true,
    }),
  }),
}));

const { Route } = await import("./auswertungen_.liquiditaet.tsx");
const seite = (rolle: string, planposten?: string) => {
  Object.assign(stand, { rolle, planposten });
  return renderToStaticMarkup(createElement(Route.options.component as () => ReactNode));
};
const dialog = (html: string) => /<dialog>(.*?)<\/dialog>/.exec(html)?.[1] ?? null;

it.each([
  ["inhaber", kaution.id, "Kaution"],
  ["inhaber", "neu", "neu"],
  // Aus einem alten Link: Diesen Planposten gibt es nicht mehr
  ["inhaber", "22222222-2222-4222-8222-222222222222", null],
  ["inhaber", undefined, null],
  ["steuerberatung", kaution.id, null],
  ["steuerberatung", "neu", null],
])("Dialog aus der Adresse: %s mit %s", (rolle, planposten, erwartet) => {
  expect(dialog(seite(rolle, planposten))).toBe(erwartet);
});

it("den Hinweis auf einen abgelaufenen bekommt nur, wer ihn ändern kann; den Status sehen beide", () => {
  const hinweis = "Planposten „Kaution“ ist abgelaufen, der letzte Termin war am 19.11.2026.";
  expect(seite("inhaber")).toContain(hinweis);
  expect(seite("steuerberatung")).not.toContain(hinweis);
  for (const rolle of ["inhaber", "steuerberatung"]) expect(seite(rolle)).toContain("letzter Termin 19.11.2026");
});
