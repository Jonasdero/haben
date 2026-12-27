import { formatEuro } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Der Vermerk-Stand braucht weder Router noch Serverfunktion; beides kommt nur im Formular vor
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: async () => {} }) }));
vi.mock("../../lib/heute.ts", () => ({ useHeute: () => "2026-11-13" }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => async () => ({ ok: true }) }));
vi.mock("../../server/functions/annual.ts", () => ({ fileAnnualElsewhere: () => {} }));

import { AbgabeVermerken, type JahresvermerkStand } from "./AbgabeVermerken.tsx";
import { fristHinweis } from "./vermerk-frist.ts";

const VERMERKT: JahresvermerkStand = {
  id: "vermerk-1",
  filedOn: "2026-09-29",
  transferTicket: "ELSTER-2026-0004711",
  note: "Die Umsatzsteuererklärung 2025 haben wir im ELSTER-Portal abgegeben, weil der Belegabruf dort schneller war.",
  amount: 123456,
  hasPdf: true,
};

const render = (vermerkt: JahresvermerkStand) =>
  renderToStaticMarkup(createElement(AbgabeVermerken, { art: "ust", year: 2025, berechnet: 123456, vermerkt, meldung: null, melden: () => {} }));

/** Die erste Zeile, darunter Begründung und Protokoll */
const kopf = (html: string) => html.slice(0, html.indexOf("</p>"));
const darunter = (html: string) => html.slice(html.indexOf("</p>"));

describe("Vermerk-Karte: kompakter Kopf, Begründung und Protokoll offen darunter (#871, #355)", () => {
  it("nennt im Kopf den Weg und das Transferticket, den Betrag nennt die Erklärung selbst", () => {
    const kopfHtml = kopf(render(VERMERKT));
    expect(kopfHtml).toContain("Außerhalb von Haben");
    expect(kopfHtml).not.toContain(formatEuro(123456));
    expect(kopfHtml).toContain("ELSTER-2026-0004711");
  });

  it("wiederholt Stand und Tag nicht: Beides nennt der Status der Erklärung (TaxReturnCard)", () => {
    expect(render(VERMERKT)).not.toContain("29.09.2026");
    expect(render(VERMERKT)).not.toContain('class="status');
    // Fehlt der Tag, fehlt er auch dort; dann sagt es der Vermerk
    expect(kopf(render({ ...VERMERKT, filedOn: null }))).toContain("Tag der Abgabe nicht vermerkt");
  });

  it("sagt, was Haben rechnet, wenn etwas anderes abgegeben ist", () => {
    expect(kopf(render({ ...VERMERKT, amount: 100000 }))).toContain(`Haben rechnet ${formatEuro(123456)}`);
  });

  it("sagt, wenn der Betrag nicht vermerkt ist", () => {
    expect(kopf(render({ ...VERMERKT, amount: null }))).toContain("Betrag nicht vermerkt");
  });

  it("lässt die Begründung nicht im Kopf stehen, sondern offen darunter", () => {
    const html = render(VERMERKT);
    expect(kopf(html)).not.toContain("ELSTER-Portal");
    expect(darunter(html)).toContain("ELSTER-Portal");
  });

  it("klappt nichts zu: kein details, kein summary (#355)", () => {
    expect(render(VERMERKT)).not.toMatch(/<details|<summary/);
  });

  it("bietet keinen zweiten Vermerk an (#871)", () => {
    expect(render(VERMERKT)).not.toContain("<button");
  });

  it("legt das Übermittlungsprotokoll zur Begründung", () => {
    const html = render(VERMERKT);
    expect(kopf(html)).not.toContain("Übermittlungsprotokoll");
    expect(darunter(html)).toContain("Übermittlungsprotokoll");
    expect(darunter(html)).toContain('href="/api/protokoll/vermerk-1"');
  });

  it("lässt den Protokollverweis weg, wenn kein PDF vorliegt", () => {
    const html = render({ ...VERMERKT, hasPdf: false });
    expect(html).not.toContain("Übermittlungsprotokoll");
  });
});

describe("Vermerk im Dialog: was er für die Frist heißt (Design 3-5)", () => {
  it("nennt die Frist erledigt, wenn nichts anderes offen ist", () => {
    expect(fristHinweis(0)).toContain("Die Frist ist damit erledigt");
  });

  it("nennt sie mit offenen Betrieben erst erledigt, wenn alle abgegeben sind", () => {
    expect(fristHinweis(1)).toContain("erledigt, sobald alle Betriebe abgegeben sind");
    expect(fristHinweis(2)).not.toContain("damit erledigt");
  });
});
