import { type EuRechnung, euSchwelle } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children }: { to: string; params: { id: string }; children: unknown }) =>
    createElement("a", { href: to.replace("$id", params.id) }, children as never),
}));

import { EuSchwelleAbschnitt } from "./EuSchwelleAbschnitt.tsx";

const rechnung = (
  id: string,
  land: string,
  leistungstag: string,
  netto: number,
  einordnung: EuRechnung["einordnung"] = "schwelle",
  ohneErsatz: EuRechnung["ohneErsatz"] = null,
): EuRechnung => ({
  id,
  nummer: `RE-${id}`,
  kunde: "Leopold Beispiel",
  land,
  leistungstag,
  netto,
  einordnung,
  ohneErsatz,
});

function abschnitt(rechnungen: EuRechnung[] | null) {
  const stand = rechnungen && { ...euSchwelle(rechnungen, 2026), rechnungen };
  const html = renderToStaticMarkup(createElement(EuSchwelleAbschnitt, { stand }));
  const zeilen = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, zeile]) =>
    [...zeile!.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, zelle]) => zelle!.replace(/<[^>]+>/g, "").replace(/\s/g, " ")),
  );
  return { html, zeilen, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

describe("Privatkunden in anderen EU-Ländern auf der Seite Umsatzsteuer (#3656)", () => {
  it("zeigt je Land Vorjahr und laufendes Jahr, nach Einordnung getrennt", () => {
    const { zeilen } = abschnitt([
      rechnung("1", "AT", "2026-03-01", 342_000),
      rechnung("2", "FR", "2025-05-01", 210_000),
      rechnung("3", "FR", "2026-04-01", 9_900, "ohne_schwelle"),
      rechnung("4", "DK", "2026-05-01", 50_000, "ungeklaert"),
    ]);
    expect(zeilen.slice(0, 8)).toEqual([
      ["Land", "2025", "2026"],
      ["Zählt zur Schwelle von 10.000,00 €"],
      ["Österreich", "0,00 €", "3.420,00 €"],
      ["Frankreich", "2.100,00 €", "0,00 €"],
      ["Zusammen", "2.100,00 €", "3.420,00 €"],
      ["Live online, ohne Schwelle"],
      ["Frankreich", "0,00 €", "99,00 €"],
      ["Ungeklärt, noch nicht mitgezählt"],
    ]);
  });

  it("trennt die Gruppen auch für Screenreader: je Einordnung ein eigener Tabellenteil, das Land als Zeilenkopf", () => {
    const { html } = abschnitt([rechnung("1", "AT", "2026-03-01", 342_000), rechnung("4", "DK", "2026-05-01", 50_000, "ungeklaert")]);
    const laender = html.slice(0, html.indexOf("</table>"));
    expect(laender.match(/<tbody>/g)).toHaveLength(2);
    expect(laender).toContain('<th scope="row">Österreich</th>');
  });

  it("nennt das Ergebnis vorläufig, solange Rechnungen ungeklärt sind, und verlinkt eine einzelne im Satz", () => {
    const eine = abschnitt([rechnung("1", "AT", "2026-03-01", 342_000), rechnung("4", "DK", "2026-05-01", 50_000, "ungeklaert")]);
    expect(eine.text).toContain("vorläufig, 1 Rechnung ungeklärt");
    expect(eine.html).toMatch(/Bei Rechnung <a href="\/rechnungen\/4">RE-4<\/a> ist nicht geklärt/);
    expect(eine.text).toContain("Nachholen lässt sich die Antwort nur mit einer Ersatzrechnung.");
    expect(eine.text).not.toContain("selbst dazu");
  });

  it.each([
    ["kleinunternehmer", "Rechnungen aus deiner Zeit als Kleinunternehmer (§ 19 UStG)", "nach § 19 UStG"],
    ["korrektur", "Rechnungen mit Rechnungskorrektur", "mit Rechnungskorrektur"],
    ["abschlag", "Abschlags- und Schlussrechnungen", "Abschlags- oder Schlussrechnung"],
  ] as const)("rät nicht zur Ersatzrechnung, wo sie nicht hilft: %s", (grund, rechnungen, kennzeichen) => {
    const { text, zeilen } = abschnitt([rechnung("1", "AT", "2025-11-10", 70_000, "ungeklaert", grund)]);
    expect(text).toContain("Vorläufig: 1 Rechnung ungeklärt");
    expect(text).toContain(`Bei ${rechnungen} lässt sich die Antwort auch mit einer Ersatzrechnung nicht nachholen.`);
    expect(text).toContain("Rechne Digitales und Ware an Privatkunden daraus selbst dazu.");
    expect(text).not.toContain("nur mit einer Ersatzrechnung");
    expect(zeilen.at(-1)![3]).toBe(`Ungeklärt${kennzeichen}`);
  });

  it("nennt beides, wenn eine Ersatzrechnung nur bei einem Teil hilft, und zeigt in der Liste, wo nicht", () => {
    const { text, zeilen } = abschnitt([
      rechnung("1", "AT", "2026-04-01", 50_000, "ungeklaert"),
      rechnung("2", "AT", "2026-03-01", 40_000, "ungeklaert", "korrektur"),
      rechnung("3", "AT", "2026-02-01", 90_000, "schwelle", "korrektur"),
      rechnung("4", "AT", "2025-11-10", 70_000, "ungeklaert", "kleinunternehmer"),
    ]);
    expect(text).toContain(
      "Nachholen lässt sich die Antwort nur mit einer Ersatzrechnung. Bei Rechnungen aus deiner Zeit als Kleinunternehmer (§ 19 UStG) " +
        "und Rechnungen mit Rechnungskorrektur lässt sich die Antwort auch mit einer Ersatzrechnung nicht nachholen.",
    );
    const einordnungen = ["Ungeklärt", "Ungeklärtmit Rechnungskorrektur", "Zählt zur Schwelle", "Ungeklärtnach § 19 UStG"];
    expect(zeilen.slice(-4).map((zeile) => zeile[3])).toEqual(einordnungen);
  });

  it("nennt beide Jahre: Auch ein Vorjahr über der Schwelle entscheidet über das laufende", () => {
    const { text } = abschnitt([rechnung("1", "AT", "2025-03-01", 700_000, "ungeklaert"), rechnung("2", "DK", "2025-05-01", 500_000, "ungeklaert")]);
    expect(text).toContain("Bei 2 Rechnungen ist nicht geklärt");
    expect(text).toContain("Zählten alle mit, wären es 2025 12.000,00 € und 2026 0,00 €.");
  });

  // Grenzen wie TrimmedList (DESIGN.md, Aufklappen)
  it.each([
    [6, 6, null],
    [7, 5, "2 weitere"],
    [20, 5, "15 weitere"],
    [21, 5, "Alle 21 Rechnungen"],
  ])("zeigt bei %i Rechnungen %i Zeilen und den Rest unter „%s“", (anzahl, zeilen, knopf) => {
    const { html, text } = abschnitt(Array.from({ length: anzahl }, (_, i) => rechnung(String(i + 1), "AT", "2026-03-01", 10_000)));
    expect(html.match(/href="\/rechnungen\//g)).toHaveLength(zeilen);
    if (knopf) expect(text).toContain(knopf);
    else expect(html).not.toContain("<button");
  });

  it("setzt „n weitere“ als Zeile hinter die ersten fünf: Aufgeklappt stehen die übrigen darunter, nicht über dem Knopf", () => {
    const { html, zeilen } = abschnitt(Array.from({ length: 7 }, (_, i) => rechnung(String(i + 1), "AT", "2026-03-01", 10_000)));
    expect(zeilen.at(-1)).toEqual(["2 weitere"]);
    expect(html.lastIndexOf("2 weitere")).toBeLessThan(html.lastIndexOf("</tbody>"));
  });

  it("steht offen, sobald etwas zu tun ist", () => {
    expect(abschnitt([rechnung("1", "AT", "2026-03-01", 799_999)]).html).not.toMatch(/<details[^>]* open/);
    expect(abschnitt([rechnung("1", "AT", "2026-03-01", 800_000)]).html).toMatch(/<details[^>]* open/);
  });

  it("sagt ohne solche Umsätze „Betrifft dich nicht“ und Kleinunternehmern, dass Haben es nicht unterstützt", () => {
    expect(abschnitt([]).text).toContain("Betrifft dich nicht");
    expect(abschnitt([]).zeilen).toEqual([]);
    expect(abschnitt(null).text).toContain("Für Kleinunternehmer nicht unterstützt");
  });
});
