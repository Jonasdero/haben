import { type EuRechnung, euSchwelle } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Ziel des Links sichtbar machen: Pfad und Anker wie im Browser
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, hash, children }: { to: string; params?: { zeitraum?: string }; hash?: string; children: unknown }) =>
    createElement("a", { href: `${to.replace("$zeitraum", params?.zeitraum ?? "")}${hash ? `#${hash}` : ""}` }, children as never),
}));

import { EuSchwelleHinweise } from "./EuSchwelleHinweise.tsx";

const rechnung = (netto: number, einordnung: EuRechnung["einordnung"] = "schwelle", mehr: Partial<EuRechnung> = {}): EuRechnung => ({
  id: String(netto),
  nummer: "RE-2026-014",
  kunde: "Leopold Beispiel",
  land: "AT",
  leistungstag: "2026-11-20",
  netto,
  einordnung,
  ohneErsatz: null,
  ...mehr,
});

function hinweise(rechnungen: EuRechnung[], heute = "2026-11-25") {
  const html = renderToStaticMarkup(
    createElement(EuSchwelleHinweise, { stand: euSchwelle(rechnungen, Number(heute.slice(0, 4))), zeitraum: { year: 2026, month: 11 }, heute }),
  );
  return { html, text: html.replace(/<[^>]+>/g, "").replace(/\s/g, " ") };
}

describe("Hinweise in der Übersicht zu Privatkunden im EU-Ausland (#3656)", () => {
  it("steht ab 8.000 € und verlinkt die Summen auf der Seite Umsatzsteuer", () => {
    expect(hinweise([rechnung(799_999)]).html).toBe("");
    const { html, text } = hinweise([rechnung(800_000)]);
    expect(text).toContain("2026 zählen 8.000,00 € zur Schwelle von 10.000,00 €.");
    expect(text).not.toContain("One-Stop-Shop");
    expect(html).toContain('href="/umsatzsteuer/2026-11#eu-schwelle"');
  });

  it("nennt beim Überschreiten die Rechnung und die Anmeldung beim BZSt bis zum 10. des Folgemonats", () => {
    const { html, text } = hinweise([rechnung(1_000_001)]);
    expect(text).toContain("Mit Rechnung RE-2026-014 (Leistung am 20.11.2026) liegst du 2026 über 10.000,00 €.");
    expect(text).toContain("Melde dich bis zum Donnerstag, 10. Dezember 2026 zum One-Stop-Shop beim BZSt");
    expect(html).toContain('href="https://www.bzst.de/');
    expect(hinweise([rechnung(1_000_001)], "2026-12-10").text).toContain("Nächster Schritt");
  });

  it("sagt nach der Frist, dass eine Anmeldung erst ab dem nächsten Quartal gilt", () => {
    const { text } = hinweise([rechnung(1_000_001)], "2026-12-11");
    expect(text).not.toContain("Nächster Schritt");
    expect(text).toContain("war bis zum Donnerstag, 10. Dezember 2026 möglich. Eine neue Anmeldung gilt ab dem nächsten Quartal");
  });

  it("nennt im Folgejahr das Vorjahr und bis zum 10. Januar die Frist für Dezember", () => {
    const { text } = hinweise([rechnung(1_000_001)], "2027-01-10");
    expect(text).toContain("2026 waren es 10.000,01 €, mehr als 10.000,00 €. Deshalb gilt 2027 von der ersten Rechnung an");
    expect(text).toContain("wirkt die Anmeldung bis zum Sonntag, 10. Januar 2027 noch zurück");
    expect(hinweise([rechnung(1_000_001)], "2027-01-11").text).not.toContain("noch zurück");
  });

  it("steht bei Leistungen ohne Schwelle ab dem ersten Euro", () => {
    const { text } = hinweise([rechnung(100, "ohne_schwelle")]);
    expect(text).toContain("Live online in Österreich: 1,00 € im Jahr 2026. Hier gilt ohne Schwelle die Umsatzsteuer im Land des Kunden.");
    expect(text).toContain("Haben rechnet ausländische Steuersätze noch nicht aus.");
  });

  it("nennt bei Leistungen ohne Schwelle die Frist und den Verzicht auf die Schwelle, wenn sie noch gilt", () => {
    const { text } = hinweise([rechnung(100, "ohne_schwelle")]);
    expect(text).toContain("Er gilt ab der ersten Leistung, wenn du dich bis zum 10. des Folgemonats anmeldest, sonst ab dem nächsten Quartal.");
    expect(text).toContain("Das BZSt wertet die Anmeldung als Verzicht auf die Schwelle.");
    const darueber = hinweise([rechnung(1_000_001), rechnung(100, "ohne_schwelle")]).text;
    expect(darueber).not.toContain("Verzicht auf die Schwelle");
    expect(darueber.match(/One-Stop-Shop beim BZSt/g)).toHaveLength(1);
  });

  it("nennt ungeklärte Rechnungen nur zusammen mit einem anderen Hinweis", () => {
    expect(hinweise([rechnung(5_000_000, "ungeklaert")]).html).toBe("");
    expect(hinweise([rechnung(800_000), rechnung(12_300, "ungeklaert")]).text).toContain("Dazu kommen 123,00 € aus Rechnungen");
  });
});
