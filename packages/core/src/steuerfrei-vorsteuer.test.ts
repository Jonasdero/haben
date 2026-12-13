import { describe, expect, it } from "vitest";
import { ebilanzPosition } from "./ebilanz.ts";
import { classifyTurnover } from "./gesamtumsatz.ts";
import type { InvoiceTotals } from "./invoice.ts";
import { euerZuordnung } from "./journal-euer.ts";
import { kennzahlenAusJournal } from "./journal-kennzahlen.ts";
import { ACCOUNT_NAMES } from "./kontennamen.ts";
import { outgoingTaxClassification, outgoingTaxDetailConflict, VORSTEUER_BEFREIUNGEN } from "./outgoing-tax.ts";
import { outgoingTaxIssues } from "./outgoing-tax-policy.ts";
import { ACCOUNTS, invoicePaymentPosting, invoicePosting, type Kontenrahmen } from "./posting.ts";
import { TAX_TREATMENTS, treatmentIssues, treatmentNote } from "./treatment.ts";

/*
 * Steuerfreie Umsätze mit Vorsteuerabzug nach § 4 Nr. 2 bis 7 UStG (#2883), etwa Lieferungen zur Ausrüstung oder
 * Versorgung von Luftfahrzeugen (§ 8 Abs. 2 UStG): Erlöskonto SKR03 8150 bzw. SKR04 4150, Kz 43 der Voranmeldung
 * (Anleitung zur UStVA 2026: „Weitere steuerfreie Umsätze mit Vorsteuerabzug“), der Vorsteuerabzug bleibt
 * (§ 15 Abs. 3 Nr. 1 Buchst. a UStG).
 */

const T = "steuerfrei_vorsteuer";
const KONTO: Record<Kontenrahmen, string> = { SKR03: "8150", SKR04: "4150" };
const netto = (base: number): InvoiceTotals => ({ net: base, tax: 0, gross: base, taxes: [{ rate: 0, base, tax: 0 }] });
const ohneNull = (k: Record<string, number>) => Object.fromEntries(Object.entries(k).filter(([, v]) => v !== 0));

describe.each(["SKR03", "SKR04"] as const)("Steuerfrei mit Vorsteuerabzug (%s)", (kr) => {
  const t = netto(1_200_000);

  it("bucht auf das Konto für § 4 Nr. 2 bis 7 und meldet bei Soll Kz 43", () => {
    const lines = invoicePosting(t, kr, "soll", T);
    expect(lines[1]).toMatchObject({ account: KONTO[kr], credit: 1_200_000, taxCode: "SteuerfreiVSt" });
    expect(ACCOUNTS[kr].erloeseSonder[T]).toBe(KONTO[kr]);
    expect(ACCOUNT_NAMES[kr][KONTO[kr]]).toBe("Sonstige steuerfreie Umsätze (z. B. § 4 Nr. 2 bis 7 UStG)");
    expect(ohneNull(kennzahlenAusJournal(kr, "soll", [lines]))).toEqual({ kz43: 1_200_000 });
  });

  it("bei Ist trägt die Zahlung die Bemessungsgrundlage für Kz 43 wie bei der Ausfuhr", () => {
    const rechnung = invoicePosting(t, kr, "ist", T);
    expect(ohneNull(kennzahlenAusJournal(kr, "ist", [rechnung]))).toEqual({});
    const zahlung = invoicePaymentPosting(t, t.gross, kr, "ist", undefined, T);
    expect(ohneNull(kennzahlenAusJournal(kr, "ist", [zahlung]))).toEqual({ kz43: 1_200_000 });
  });

  it("EÜR: steuerfreie Einnahme", () => {
    expect(euerZuordnung(kr, KONTO[kr])).toBe("einnahmenSteuerfrei");
  });

  it("E-Bilanz: steuerfreie Umsätze nach § 4 Nr. 2 bis 7", () => {
    expect(ebilanzPosition(kr, KONTO[kr], -1_200_000)).toMatch(/\.taxExemptUStG4_2til7$/);
  });
});

describe("Behandlung „steuerfrei mit Vorsteuerabzug“", () => {
  it("E-Rechnung Kategorie E mit Hinweis, ohne Steuerausweis", () => {
    expect(TAX_TREATMENTS[T]).toMatchObject({ category: "E", showsVat: false, vatPayable: false });
    expect(treatmentNote(T, "")).toBe("Steuerfreier Umsatz mit Vorsteuerabzug nach § 4 Nr. 2 bis 7 UStG.");
  });

  it("die Auswahl der Vorschrift liefert Hinweis und Zuordnung zu § 4 Nr. 2", () => {
    const luft = VORSTEUER_BEFREIUNGEN.find((b) => b.key === "luftfahrt")!;
    expect(luft.note).toBe("Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.");
    expect(luft.exemption).toEqual({ number: "2" });
    expect(VORSTEUER_BEFREIUNGEN.find((b) => b.key === "seeschifffahrt")!.note).toBe("Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 1 UStG.");
  });

  it("ohne Hinweis zur Vorschrift lässt sich die Rechnung nicht festschreiben", () => {
    expect(treatmentIssues(T, { rates: [0], exemptionReason: "" })).toContain(
      "Bei steuerfreien Umsätzen bitte die Vorschrift angeben, z. B. „Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG“",
    );
    expect(treatmentIssues(T, { rates: [0], exemptionReason: "Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG." })).toEqual([]);
    expect(treatmentIssues(T, { rates: [1900], exemptionReason: "x" })).toContain("Bei der gewählten Umsatzsteuer müssen alle Positionen 0 % haben");
  });

  it("nicht für Kleinunternehmer: deren Umsätze schließen den Vorsteuerabzug aus (§ 15 Abs. 2 Satz 1 Nr. 1 UStG)", () => {
    expect(outgoingTaxIssues(T, null, true)).not.toEqual([]);
    expect(outgoingTaxIssues(T, null, false)).toEqual([]);
  });

  it("nimmt nur eine Vorschrift aus § 4 Nr. 2 bis 7 an, auch über die API (§ 15 Abs. 3 Nr. 1 Buchst. a UStG)", () => {
    const mit = (number: string, letter?: string) => ({ exemption: { number, letter }, ancillary: null, foreignPlace: null, assetDisposal: false });
    expect(outgoingTaxIssues(T, mit("2"), false)).toEqual([]);
    expect(outgoingTaxIssues(T, mit("7"), false)).toEqual([]);
    expect(outgoingTaxIssues(T, mit("4b"), false)).toEqual([]);
    expect(outgoingTaxIssues(T, mit("14", "a"), false)).toEqual([
      "Steuerfrei mit Vorsteuerabzug gilt nur für § 4 Nr. 2 bis 7 UStG; für andere Befreiungen bitte „Steuerfreie Leistung“ wählen",
    ]);
    expect(outgoingTaxIssues(T, mit("1", "a"), false)).not.toEqual([]);
    expect(outgoingTaxIssues(T, mit("8", "a"), false)).not.toEqual([]);
  });

  it("Gesamtumsatz: auch § 4 Nr. 4a (Umsatzsteuerlager) zählt mit, § 19 Abs. 2 Satz 1 zieht es nicht ab", () => {
    const details = { exemption: { number: "4a" }, ancillary: null, foreignPlace: null, assetDisposal: false };
    expect(outgoingTaxIssues(T, details, false)).toEqual([]);
    expect(classifyTurnover(outgoingTaxClassification(T, details)).decision).toBe("included");
  });

  it("Gesamtumsatz: § 4 Nr. 2 zählt mit, auch ohne Zuordnung", () => {
    const details = { exemption: { number: "2" }, ancillary: null, foreignPlace: null, assetDisposal: false };
    expect(classifyTurnover(outgoingTaxClassification(T, details)).decision).toBe("included");
    expect(classifyTurnover(outgoingTaxClassification(T, null)).decision).toBe("included");
    expect(outgoingTaxDetailConflict(T, details, { ...details, exemption: { number: "3" } })).toBe("exemption");
  });

  it("Gesamtumsatz: § 4 Nr. 3 bis 7 mit eigenem Hinweis zählt auch ohne Zuordnung mit (§ 19 Abs. 2 Satz 1 zieht Nr. 2 bis 7 nie ab)", () => {
    // https://www.gesetze-im-internet.de/ustg_1980/__19.html: abgezogen werden nur § 4 Nr. 8 Buchst. i, Nr. 9 Buchst. b, Nr. 11 bis 29
    // und Hilfsumsätze nach Nr. 8 Buchst. a bis h, Nr. 9 Buchst. a und Nr. 10. „Andere Vorschrift“ im Editor setzt keine Zuordnung.
    const eigenerHinweis = { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false };
    expect(classifyTurnover(outgoingTaxClassification(T, eigenerHinweis)).decision).toBe("included");
  });
});
