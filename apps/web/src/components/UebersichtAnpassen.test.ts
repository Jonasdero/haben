import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("../server/functions/uebersicht.ts", () => ({ saveOverviewCardsFn: () => undefined }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => () => undefined }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({}) }));
import { KARTEN_AB_WERK } from "../lib/uebersicht-karten.ts";
import { KartenFormular } from "./UebersichtAnpassen.tsx";
import type { KartenInhalt } from "./UebersichtKarten.tsx";

const RUHT = { busy: false, notice: null, run: async () => true };

/** Fenster „Übersicht anpassen“ (#4067) */
const hinweise = (inhalt: KartenInhalt, gespeichert = KARTEN_AB_WERK) =>
  [
    ...renderToStaticMarkup(createElement(KartenFormular, { onClose: () => {}, gespeichert, inhalt, aktion: RUHT })).matchAll(
      /class="field-hint"[^>]*>([^<]*)</g,
    ),
  ].map((treffer) => treffer[1]);

it("sagt bei einer Karte ohne Inhalt, wann sie erscheint: Sonst wirkte der gesetzte Haken kaputt", () => {
  expect(hinweise({ kennzahlen: "Karte", voranmeldungen: null, rechnungen: "Karte" })).toEqual(["Erscheint, sobald du Voranmeldungen abgeben musst."]);
  expect(hinweise({ kennzahlen: null, voranmeldungen: "Karte", rechnungen: "Karte" })).toEqual(["Erscheint, sobald es Zahlen gibt."]);
});

it("steht ohne Hinweise da, wenn alle Karten etwas zeigen", () => {
  expect(hinweise({ kennzahlen: "Karte", voranmeldungen: "Karte", rechnungen: "Karte" })).toEqual([]);
});

it("verspricht bei einer ausgeblendeten Karte nichts: Sie erscheint auch mit Inhalt nicht", () => {
  const ohneVoranmeldungen = KARTEN_AB_WERK.map((karte) => ({ ...karte, sichtbar: karte.id !== "voranmeldungen" }));
  expect(hinweise({ kennzahlen: "Karte", voranmeldungen: null, rechnungen: "Karte" }, ohneVoranmeldungen)).toEqual([]);
});
