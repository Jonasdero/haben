import { DEFAULT_OPTIONS } from "@haben/core";
import { describe, expect, it } from "vitest";
import { BEISPIEL_PNG, layoutBeispiele, musterMahnung, musterRechnung } from "./layout-beispiele.ts";
import { dunningPdfData, pdfData, templateInputs } from "./index.ts";
import { gmbhSeller, sampleBuyer } from "./samples.ts";
import type { Letterhead } from "./types.ts";

/*
 * Musteransicht der Layouts (#2057): musterRechnung und musterMahnung liefern dieselben Daten wie die Beispiele, nur mit
 * Briefkopf und Verkäufer des Aufrufers — Regressionstest, damit die Muster die Beispiele nicht auseinanderlaufen lassen.
 */

describe("Muster der Layoutauswahl (#2057)", () => {
  const kopf: Letterhead = {
    logo: { data: BEISPIEL_PNG, format: "png" },
    background: { data: BEISPIEL_PNG, format: "png" },
    accent: "#1F6F5C",
    options: { ...DEFAULT_OPTIONS },
  };
  // Der Kopf des ersten Beispiels in layout-beispiele.ts mit den Spalten der Pflichtangaben; der Test koppelt die Muster daran
  const rechnungsKopf: Letterhead = {
    ...kopf,
    options: { ...DEFAULT_OPTIONS, footerColumns: ["*{firma}*\nStraße: | {strasse}", "Steuernummer: | {steuernummer}"], footerAlignValues: true },
  };

  // Nur das Beispiel füllt die Felder zum Zahlungslink; im Muster stünde sonst ein Link, den der Nutzer nicht hat (#1912)
  const paymentLink = { vorlage: "https://paypal.me/mustermann/{betrag}{waehrung}", text: "Bezahlen per PayPal" };

  it("die Beispielrechnung kommt aus musterRechnung", () => {
    const beispiel = layoutBeispiele()[0]!;
    expect(templateInputs(pdfData({ ...musterRechnung(rechnungsKopf, gmbhSeller), paymentLink }), rechnungsKopf)).toEqual(beispiel.data);
  });

  it("die Beispielmahnung kommt aus musterMahnung", () => {
    const beispiel = layoutBeispiele().find((b) => b.name === "Mahnung")!;
    expect(templateInputs(dunningPdfData({ ...musterMahnung(kopf, gmbhSeller), paymentLink }), kopf)).toEqual(beispiel.data);
  });

  it("Briefkopf und Verkäufer kommen vom Aufrufer, der Rest bleibt Beispieldaten", () => {
    const verkaeufer = { ...gmbhSeller, name: "Anders GmbH" };
    const doc = musterRechnung({ ...kopf, accent: "#3366CC" }, verkaeufer);
    expect(doc.seller).toEqual(verkaeufer);
    expect(doc.accent).toBe("#3366CC");
    expect(doc.buyer).toEqual(sampleBuyer);
    expect(doc.lines.length).toBeGreaterThan(0);
  });
});
