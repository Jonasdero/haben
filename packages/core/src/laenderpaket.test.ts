import { describe, expect, it } from "vitest";
import { kilometergeldDE } from "./kilometergeld.ts";
import { LAND_DE, sitzImInland } from "./laenderpaket.ts";
import { outgoingTaxIssues } from "./outgoing-tax-policy.ts";

const leistungsort = (country: string, postalCode?: string) => ({
  exemption: null,
  ancillary: null,
  foreignPlace: { country, postalCode, noForeignVat: true },
  assetDisposal: false,
});

describe("Ländervorgaben für Ausgangsbelege", () => {
  it("liefert die bisherigen deutschen Firmenvorgaben", () => {
    expect(LAND_DE.inland).toBe("DE");
    expect(LAND_DE.kilometergeld).toBe(kilometergeldDE);
    expect(LAND_DE.entfernungspauschale).toBe(true);
    expect(LAND_DE).toMatchObject({ homeofficePauschale: true, arbeitszimmerPauschale: true, gewinnFormular: "Anlage EÜR" });
    expect(LAND_DE.kilometergeld.kurz.replace(/\s/g, " ")).toBe("0,30 € je km mit dem Auto");
    expect(LAND_DE.firmenPlz.meldung).toBe("PLZ hat fünf Ziffern");
    expect(["10115", "1010", ""].map((plz) => LAND_DE.firmenPlz.muster.test(plz))).toEqual([true, false, true]);
    const ustId = LAND_DE.eigeneUstId;
    expect(ustId.beispiel).toBe("DE123456789");
    expect(ustId.meldung).toBe("USt-IdNr. hat die Form DE123456789");
    expect(ustId.formatieren("136.695.976")).toBe("DE136695976");
    expect(ustId.fehler("DE136695976")).toBeNull();
    expect(ustId.fehler("DE136695977")).toMatch(/Prüfziffer/);
    expect(ustId.fehler("")).toBeNull();
    expect(ustId.muster.test("DE136695977")).toBe(true);
    expect(ustId.muster.test("DE13669597")).toBe(false);
  });

  it("nennt den Sitz im Inland in deutschen Installationen wie bisher", () => {
    expect(sitzImInland("DE")).toBe("in Deutschland");
    expect(sitzImInland("AT")).toBe("im Inland (Österreich)");
  });

  it("prüft den bestätigten Leistungsort gegen das übergebene Inland", () => {
    expect(outgoingTaxIssues("eu_sonstige", leistungsort("NL"), false, "NL")).toEqual([expect.stringContaining("Leistungsort im EU-Ausland")]);
    expect(outgoingTaxIssues("eu_sonstige", leistungsort("FR"), false, "NL")).toEqual([]);
  });

  it.each(["27498", "78266"])("behandelt DE/%s weiter als umsatzsteuerliches Drittland", (plz) => {
    expect(outgoingTaxIssues("drittland", leistungsort("DE", plz), true, "DE")).toEqual([]);
    expect(outgoingTaxIssues("eu_sonstige", leistungsort("DE", plz), false, "DE")).not.toEqual([]);
  });
});
