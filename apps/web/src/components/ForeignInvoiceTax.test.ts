import type { TaxTreatment } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nurNetto, offeredTreatments, startZeilen, TaxSection, type TaxRow } from "./ForeignInvoiceTax.tsx";

const render = (treatment: TaxTreatment, rows: TaxRow[], kleinunternehmer = treatment === "kleinunternehmer") =>
  renderToStaticMarkup(
    createElement(TaxSection, {
      treatment,
      onTreatment: () => {},
      kleinunternehmer,
      exemptionReason: "",
      onExemptionReason: () => {},
      foreignPlace: null,
      onForeignPlace: () => {},
      assetDisposal: false,
      onAssetDisposal: () => {},
      rows,
      onRows: () => {},
    }),
  );

// Ausgangsrechnung hochladen (#1880): Ohne deutsche Umsatzsteuer gilt 0 %, einzutragen ist nur der Nettobetrag
describe("Steuer der hochgeladenen Ausgangsrechnung (#1880)", () => {
  it("fragt bei einer Behandlung ohne deutsche Umsatzsteuer nur den Nettobetrag ab", () => {
    for (const treatment of ["steuerfrei", "kleinunternehmer", "reverse_charge", "drittland", "eu_sonstige", "ig_lieferung", "ausfuhr"] as const) {
      const html = render(treatment, [{ rate: "0", net: "500,00", tax: "0,00" }]);
      expect(html).toContain("Netto (€)");
      expect(html).toContain('value="500,00"');
      expect(html).toContain("gilt 0 %");
      expect(html).not.toContain("Steuersatz");
      expect(html).not.toContain("Steuer 1 (€)");
      expect(html).not.toContain("Weiteren Steuersatz");
    }
  });

  it.each([true, false])("bietet nicht steuerbaren Schadensersatz für Kleinunternehmer=%s an", (kleinunternehmer) => {
    const html = render("nicht_steuerbar", [{ rate: "0", net: "500,00", tax: "0,00" }], kleinunternehmer);
    expect(html).toContain('value="nicht_steuerbar"');
    expect(html).toContain("Kein Leistungsaustausch");
  });

  it("regulär bleiben Steuersatz, Netto und Steuer je Zeile", () => {
    const html = render("regulaer", [{ rate: "1900", net: "100,00", tax: "19,00" }]);
    for (const text of ["Steuersatz 1", "Netto 1 (€)", "Steuer 1 (€)", "Weiteren Steuersatz"]) expect(html).toContain(text);
  });

  it("versteckt keinen Satz über 0 %, den eine E-Rechnung bei einer Sonderbehandlung nennt", () => {
    const html = render("steuerfrei", [{ rate: "1900", net: "100,00", tax: "19,00" }]);
    expect(html).toContain("Steuersatz 1");
    expect(html).toContain("Steuer 1 (€)");
    expect(html).not.toContain("Netto (€)");
  });

  it("fasst beim Wechsel die Zeilen zu einer zu 0 % ohne Steuer zusammen", () => {
    expect(nurNetto([{ rate: "1900", net: "1.000,00", tax: "190,00" }])).toEqual([{ rate: "0", net: "1.000,00", tax: "0,00" }]);
    expect(
      nurNetto([
        { rate: "1900", net: "100,00", tax: "19,00" },
        { rate: "700", net: "50,50", tax: "3,54" },
      ]),
    ).toEqual([{ rate: "0", net: "150,50", tax: "0,00" }]);
    // Eine leere oder unlesbare Zeile zählt nicht mit; bleibt nichts, bleibt das Feld leer
    expect(
      nurNetto([
        { rate: "1900", net: "", tax: "" },
        { rate: "700", net: "20,00", tax: "1,40" },
      ]),
    ).toEqual([{ rate: "0", net: "20,00", tax: "0,00" }]);
    expect(nurNetto([{ rate: "1900", net: "", tax: "" }])).toEqual([{ rate: "0", net: "", tax: "0,00" }]);
  });

  it("lässt einen unlesbaren Betrag stehen, statt ihn still aus der Summe zu nehmen", () => {
    expect(
      nurNetto([
        { rate: "1900", net: "1.000,00", tax: "190,00" },
        { rate: "700", net: "5O,00", tax: "3,50" },
      ]),
    ).toEqual([{ rate: "0", net: "5O,00", tax: "0,00" }]);
  });

  it("beginnt ohne E-Rechnung regulär mit 19 %, sonst mit 0 %; aus der E-Rechnung bleiben die Sätze, wie gelesen", () => {
    expect(startZeilen([], "regulaer")).toEqual([{ rate: "1900", net: "", tax: "" }]);
    expect(startZeilen([], "kleinunternehmer")).toEqual([{ rate: "0", net: "", tax: "0,00" }]);
    expect(startZeilen([], "steuerfrei")).toEqual([{ rate: "0", net: "", tax: "0,00" }]);
    expect(startZeilen([{ rate: 0, net: 50_000, tax: 0 }], "steuerfrei")).toEqual([{ rate: "0", net: "500,00", tax: "0,00" }]);
    expect(startZeilen([{ rate: 1900, net: 10_000, tax: 1900 }], "kleinunternehmer")).toEqual([{ rate: "1900", net: "100,00", tax: "19,00" }]);
  });
});

// #2557: nurNettoFeld fragt jetzt fixedRate(treatment) === 0 statt treatment !== "regulaer"
describe("hochgeladene Ausgangsrechnung, regulär zu 0 %", () => {
  it("regulär mit einer einzigen Zeile zu 0 % bleiben Steuersatz, Netto und Steuer wählbar", () => {
    const html = renderToStaticMarkup(
      createElement(TaxSection, {
        treatment: "regulaer",
        onTreatment: () => {},
        kleinunternehmer: false,
        exemptionReason: "",
        onExemptionReason: () => {},
        foreignPlace: null,
        onForeignPlace: () => {},
        assetDisposal: false,
        onAssetDisposal: () => {},
        rows: [{ rate: "0", net: "100,00", tax: "0,00" }],
        onRows: () => {},
      }),
    );
    for (const text of ["Steuersatz 1", "Netto 1 (€)", "Steuer 1 (€)", "Weiteren Steuersatz"]) expect(html).toContain(text);
  });
});

// #2014: Eine Fremdrechnung nach § 19 für eine Leistung aus der Kleinunternehmerzeit, übernommen nach dem Wechsel
describe("Fremdrechnung nach dem Wechsel zur Regelbesteuerung (#2014)", () => {
  it("bietet § 19 an, wenn die Leistung in die Kleinunternehmerzeit fällt, sonst nicht", () => {
    expect(offeredTreatments(false, true)).toContain("kleinunternehmer");
    expect(offeredTreatments(false, false)).not.toContain("kleinunternehmer");
    expect(offeredTreatments(false)).not.toContain("kleinunternehmer");
    expect(offeredTreatments(false, true)).toContain("regulaer");
  });

  it("lässt gewähltes § 19 stehen, wenn das Datum nicht mehr passt, und nennt im Hinweis den Grund", () => {
    expect(offeredTreatments(false, false, "kleinunternehmer")).toContain("kleinunternehmer");
    const html = renderToStaticMarkup(
      createElement(TaxSection, {
        treatment: "kleinunternehmer",
        onTreatment: () => {},
        kleinunternehmer: false,
        kleinunternehmerAmLeistungstag: false,
        exemptionReason: "",
        onExemptionReason: () => {},
        foreignPlace: null,
        onForeignPlace: () => {},
        assetDisposal: false,
        onAssetDisposal: () => {},
        rows: [{ rate: "0", net: "500,00", tax: "0,00" }],
        onRows: () => {},
      }),
    );
    expect(html).toContain('value="kleinunternehmer" selected=""');
    expect(html).toContain("Jahr vor Beginn der Regelbesteuerung");
  });

  it("erklärt im Hinweis, warum § 19 nach dem Wechsel noch gilt", () => {
    const html = renderToStaticMarkup(
      createElement(TaxSection, {
        treatment: "kleinunternehmer",
        onTreatment: () => {},
        kleinunternehmer: false,
        kleinunternehmerAmLeistungstag: true,
        exemptionReason: "",
        onExemptionReason: () => {},
        foreignPlace: null,
        onForeignPlace: () => {},
        assetDisposal: false,
        onAssetDisposal: () => {},
        rows: [{ rate: "0", net: "500,00", tax: "0,00" }],
        onRows: () => {},
      }),
    );
    expect(html).toContain("Abschn. 19.7 Abs. 1 UStAE");
  });
});

// #2883: Die Übernahme verlangt bei „Steuerfrei mit Vorsteuerabzug“ den Hinweis (treatmentIssues); ohne Feld ließe sie sich nicht abschließen
describe("hochgeladene Ausgangsrechnung, steuerfrei mit Vorsteuerabzug (#2883)", () => {
  it("fragt die Befreiungsvorschrift ab, als Pflichtfeld", () => {
    const html = render("steuerfrei_vorsteuer", [{ rate: "0", net: "500,00", tax: "0,00" }]);
    expect(html).toMatch(/Befreiungsvorschrift<\/label><input[^>]*required/);
  });
});
