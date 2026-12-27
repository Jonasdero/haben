import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EuFrage } from "../lib/eu-kunde.ts";
import { FestschreibenHinweise } from "./FestschreibenHinweise.tsx";

const hinweise = (euKunde: EuFrage) =>
  renderToStaticMarkup(createElement(FestschreibenHinweise, { open: true, earlierThanLast: null, numberDate: "2026-11-20", ustId: null, euKunde })).replace(
    /<[^>]+>/g,
    "",
  );

describe("Hinweise vor dem Festschreiben zu Kunden im EU-Ausland (#3656)", () => {
  it("nennt die offene Frage", () => {
    expect(hinweise({ land: "AT", offen: true, ohneSchwelle: false })).toContain("Es ist noch nicht geklärt, ob der Kunde Privatkunde ist und was er bekommt.");
  });

  it("nennt bei Live-Angeboten die Umsatzsteuer im Land des Kunden, auch ohne überschrittene Schwelle", () => {
    expect(hinweise({ land: "AT", offen: false, ohneSchwelle: true })).toContain(
      "Live-Angebot an einen Privatkunden in Österreich: Hier gilt ohne Schwelle die Umsatzsteuer im Land des Kunden.",
    );
  });

  it("schweigt sonst", () => {
    expect(hinweise({ land: "AT", offen: false, ohneSchwelle: false })).toBe("");
    expect(hinweise(null)).toBe("");
  });
});
