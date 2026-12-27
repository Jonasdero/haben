import type { PlanZeile } from "@haben/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlanAusgenommen } from "./PlanAusgenommen.tsx";
import { PlanTabelle } from "./PlanTabelle.tsx";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
}));

const z = (teil: Partial<PlanZeile> & Pick<PlanZeile, "kostenart" | "betraege">): PlanZeile => ({
  ...{ herkunft: "vorjahr", herkunftId: null, bezeichnung: "", basis: null, ausgenommen: null },
  ...teil,
});
const GRUND = "Nur in einem Monat und mehr als ein Viertel der Kostenart";
const POLICE = z({ kostenart: "versicherungen", herkunftId: "p", bezeichnung: "Haftpflicht AG", betraege: [90_000], ausgenommen: GRUND });

type Klick = ((zeile: PlanZeile) => void) | undefined;
const ausgenommen = (onUebernehmen: Klick, zeile = POLICE) =>
  renderToStaticMarkup(createElement(PlanAusgenommen, { form: "form43", zeilen: [zeile], busy: false, onUebernehmen }));
/** Die Planung mit geöffneter Zeile „Steuern, Versicherungen, Beiträge“ */
const tabelle = (zeilen: PlanZeile[], onAusnehmen: Klick, offen = "steuernVersicherungenBeitraege") =>
  renderToStaticMarkup(
    createElement(PlanTabelle, {
      ...{
        form: "form43",
        zeilen,
        monate: ["2027-01-01"],
        titel: "Plan 2027",
        jahr: "2027",
        offen,
        onAusnehmen,
        busy: false,
      },
    }),
  );

describe("Tabellen der Planung (#1611)", () => {
  it("bietet Einmaliges mit Grund zum Übernehmen an, wer nur liest, sieht keinen Knopf", () => {
    const html = ausgenommen(() => {});
    expect(html).toContain('aria-label="Haftpflicht AG übernehmen"');
    expect(html).toContain(GRUND);
    expect(html).toContain("übernimm es");
    expect(ausgenommen(undefined)).not.toMatch(/<button|übernimm es/);
  });

  it("lässt nur einzeln Übernommenes wieder ausnehmen", () => {
    const zeilen = [{ ...POLICE, ausgenommen: null }, z({ kostenart: "versicherungen", betraege: [12_000] })];
    expect(tabelle(zeilen, () => {}).match(/nicht einplanen"/g)).toHaveLength(1);
    expect(tabelle(zeilen, undefined)).not.toContain("<button");
  });

  it("nennt die Kostenart, wenn eine Zeile der BWA mehrere fasst, sonst nicht", () => {
    const versicherung = z({ kostenart: "versicherungen", betraege: [60_000] });
    const steuern = z({ kostenart: "betrieblicheSteuern", betraege: [42_000] });
    const beide = tabelle([versicherung, steuern, { ...POLICE, ausgenommen: null }], undefined);
    const herkunft = '<div class="small muted">Bisherige Buchungen';
    expect(beide).toContain(`<th scope="row">Versicherungen und Beiträge${herkunft}</div>`);
    expect(beide).toContain(`<th scope="row">Betriebliche Steuern${herkunft}</div>`);
    expect(beide).toContain(`Haftpflicht AG${herkunft} · Versicherungen und Beiträge</div>`);
    expect(tabelle([{ ...POLICE, ausgenommen: null }], undefined)).not.toContain("Versicherungen und Beiträge");
  });

  it("nennt einen Posten ohne Namen überall nach seiner Kostenart", () => {
    const fremd = z({ kostenart: "neutralAufwand", betraege: [12_000] });
    const zeile = tabelle([fremd], () => {}, "sonstigeAufwendungen");
    expect(zeile).toContain('<th scope="row">Sonstiger neutraler Aufwand<div class="small muted">Bisherige Buchungen</div>');
    expect(zeile).toContain('aria-label="Sonstiger neutraler Aufwand nicht einplanen"');
    const liste = ausgenommen(() => {}, { ...fremd, ausgenommen: "Betriebs- oder periodenfremd" });
    expect(liste).toContain(
      '<th scope="row">Sonstiger neutraler Aufwand<div class="small muted">Zinsen und sonstige Aufwendungen · Betriebs- oder periodenfremd',
    );
    expect(liste).toContain('aria-label="Sonstiger neutraler Aufwand übernehmen"');
    // Heißt die Zeile der BWA wie die Kostenart, steht der Name nur einmal da
    expect(ausgenommen(() => {}, z({ kostenart: "raum", betraege: [100], ausgenommen: GRUND }))).toContain(`Raumkosten<div class="small muted">${GRUND}`);
  });

  it("stellt „Nicht einplanen“ ans Ende der Zeile und unterscheidet gleichnamige Posten", () => {
    const zeilen = [
      { ...POLICE, ausgenommen: null },
      z({ kostenart: "betrieblicheSteuern", herkunftId: "p", bezeichnung: "Haftpflicht AG", betraege: [42_000] }),
    ];
    const html = tabelle(zeilen, () => {});
    expect(html.match(/aria-label="[^"]* nicht einplanen"/g)).toEqual([
      'aria-label="Haftpflicht AG, Versicherungen und Beiträge, nicht einplanen"',
      'aria-label="Haftpflicht AG, Betriebliche Steuern, nicht einplanen"',
    ]);
    expect(html.match(/<\/td><td class="num"><button/g)).toHaveLength(2);
    expect(html).toContain("Aktion");
    // Ohne einen Posten, den man ausnehmen kann, bleibt keine leere Spalte
    expect(tabelle([z({ kostenart: "versicherungen", betraege: [12_000] })], () => {})).not.toContain("Aktion");
  });
});
