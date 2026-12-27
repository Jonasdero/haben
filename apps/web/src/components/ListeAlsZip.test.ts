import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ListeAlsZip } from "./ListeAlsZip.tsx";

/** Knopf über der gefilterten Liste (#4059) */
const zeige = (anzahl: number) => renderToStaticMarkup(createElement(ListeAlsZip, { adresse: "/api/belege-zip?status=alle", anzahl, art: "Belege" }));

it("lädt bis 500 Einträge herunter und nennt ihre Zahl", () => {
  expect(zeige(1)).toContain('href="/api/belege-zip?status=alle" download=""');
  expect(zeige(500)).toContain("Als ZIP herunterladen (500)</a>");
});

it("bittet über 500, den Zeitraum zu verkleinern, statt einen Teil herunterzuladen", () => {
  expect(zeige(501)).toBe('<p class="filter-zip">ZIP bis 500 Belege: Zeitraum verkleinern</p>');
});

it("fehlt ohne Einträge", () => {
  expect(zeige(0)).toBe("");
});
