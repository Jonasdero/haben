import type { EuConsumerDetails, TaxTreatment } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EuKundeFields, euKundeHinweis } from "./EuKundeFields.tsx";
import { EMPTY_DETAILS, OutgoingTaxFields } from "./OutgoingTaxFields.tsx";

function felder(euLand: string | undefined, euConsumer?: EuConsumerDetails, treatment: TaxTreatment = "regulaer", leistungsort?: string) {
  return renderToStaticMarkup(
    createElement(OutgoingTaxFields, {
      treatment,
      details: { ...EMPTY_DETAILS, ...(euConsumer && { euConsumer }), foreignPlace: leistungsort ? { country: leistungsort, noForeignVat: false } : null },
      exemptionReason: "",
      kleinunternehmer: false,
      euLand,
      onTreatmentChange: () => {},
      onDetailsChange: () => {},
      onReasonChange: () => {},
    }),
  );
}

const euKundeLabel = (foreignPlace: { country: string; noForeignVat: boolean }) =>
  renderToStaticMarkup(
    createElement(EuKundeFields, { land: "AT", treatment: "eu_sonstige", values: { ...EMPTY_DETAILS, foreignPlace }, disabled: false, update: () => {} }),
  ).match(/>(Kunde [^<]*)</)![1];

describe("Privatkunde und Art der Leistung in den Steuerfeldern (#3656)", () => {
  it("fragt nur, wenn das Formular ein Land nennt", () => {
    expect(felder(undefined)).not.toContain("Kunde in");
    expect(felder("AT")).toContain("Kunde in Österreich");
  });

  it("nennt bei „EU: Dienstleistung ohne Reverse Charge“ den Leistungsort: Dort zählt er, nicht die Anschrift", () => {
    expect(felder("FR", undefined, "eu_sonstige", "FR")).toContain("Kunde (Leistungsort Frankreich)");
    // Solange er fehlt, steht dort das Land der Anschrift und kein Leistungsort, den niemand eingetragen hat
    expect(felder("AT", undefined, "eu_sonstige")).toContain("Kunde in Österreich");
  });

  it("nennt auch mit wieder geleertem Land keinen Leistungsort, den niemand eingetragen hat", () => {
    expect(euKundeLabel({ country: "", noForeignVat: false })).toBe("Kunde in Österreich");
    expect(euKundeLabel({ country: "", noForeignVat: true })).toBe("Kunde in Österreich");
  });

  it("fragt nach der Art der Leistung erst beim Privatkunden", () => {
    expect(felder("AT")).not.toContain("Art der Leistung");
    expect(felder("AT", { isPrivateCustomer: false, supplyKind: null })).not.toContain("Art der Leistung");
    expect(felder("AT", { isPrivateCustomer: true, supplyKind: null })).toContain("Art der Leistung");
  });

  it("sagt, was die Antwort bewirkt", () => {
    const leistung = (supplyKind: EuConsumerDetails["supplyKind"]) => euKundeHinweis({ isPrivateCustomer: true, supplyKind }).leistung.replace(/\s/g, " ");
    expect(leistung("electronic_or_distance")).toContain("Zählt zur Schwelle von 10.000,00 € im Jahr");
    expect(leistung("virtual_event")).toContain("ohne Schwelle die Umsatzsteuer im Land des Kunden");
    expect(leistung("other_supply")).toContain("Zählt nicht zur Schwelle");
    expect(leistung(null)).toContain("Nach dem Festschreiben lässt sich die Antwort nicht mehr ändern");
  });

  it("spricht bei einer fremden Rechnung vom Übernehmen", () => {
    expect(euKundeHinweis(undefined, "Übernehmen").kunde).toContain("Nach dem Übernehmen lässt sich die Antwort nicht mehr ändern");
  });
});
