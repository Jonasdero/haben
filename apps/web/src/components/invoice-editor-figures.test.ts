import { describe, expect, it } from "vitest";
import { editorFieldErrors, editorNumber, previewTotalsOf } from "./invoice-editor-figures.ts";

describe("Fälligkeit im Rechnungseditor (#2849)", () => {
  it.each([
    ["0", true, "2026-12-10"],
    ["120", true, "2027-04-09"],
    ["14", true, "2026-12-24"],
    ["121", false, ""],
    ["-5", false, ""],
    ["1.5", false, ""],
    ["14 Tage", false, ""],
    ["", false, ""],
    [" ", false, ""],
  ])("zeigt bei %s Tagen nur für ein gültiges Zahlungsziel eine Fälligkeit", (paymentTermDays, termValid, dueDate) => {
    const state = {
      bundesland: null,
      corrects: null,
      initial: { issueDate: "2026-12-10" },
      issueDate: "2026-12-10",
      lastFinalized: {},
      numberCounters: {},
      numberFormat: "RE-{JJJJ}-{NR}",
      numberRunning: false,
      numberPerCustomer: false,
      paymentTermDays,
      quote: false,
      validUntil: "",
      contactId: "",
      kind: "rechnung",
      taxTreatment: "regulaer",
    } as Parameters<typeof editorNumber>[0];
    expect(editorNumber(state, null)).toMatchObject({ termValid, dueDate });
  });
});

describe("Summen im Editor einer Rechnungskorrektur (#2079)", () => {
  const line = (unitPrice: number) => ({ quantity: 1000, unitPrice, taxRate: 1900 as const });

  it("zeigt die Steuer aus dem Gesamtstand, wie sie festgeschrieben wird, auch im Dialog „Festschreiben“", () => {
    // Rechnung 100,00 €: −0,50 € für sich −0,10 € Steuer, auf dem Stand 99,50 € → 18,91 € nur −0,09 €
    const basis = [{ rate: 1900, base: 10_000, tax: 1_900 }];
    expect(previewTotalsOf([line(-50)], "netto", null, basis)).toMatchObject({ net: -50, tax: -9, gross: -59 });
  });

  it("rechnet ohne Gesamtstand (Rechnung, Angebot) wie bisher", () => {
    expect(previewTotalsOf([line(-50)], "netto", null, null)).toMatchObject({ net: -50, tax: -10, gross: -60 });
  });
});

describe("Fehler am Hinweis zur Steuerbefreiung im Editor (#2883)", () => {
  const leer = { name: "", strasse: "", plz: "", ort: "", land: "DE", adresszusatz: "" };
  const fehler = (taxTreatment: string, taxNote: string) =>
    editorFieldErrors(
      { lines: [], delivery: { art: "kunde", ...leer }, kind: "rechnung", taxTreatment, contactId: "k", issueDate: "2026-09-25" } as never,
      { validUntilOk: true, termValid: true } as never,
      { taxIssues: [], taxNote } as never,
    ).exemption;

  it("verlangt bei „steuerfrei mit Vorsteuerabzug“ wie bei „steuerfrei“ einen Hinweis, denn ohne ihn scheitert das Festschreiben", () => {
    expect(fehler("steuerfrei", "")).not.toBeNull();
    expect(fehler("steuerfrei_vorsteuer", "")).not.toBeNull();
    expect(fehler("steuerfrei_vorsteuer", "Steuerfrei nach § 4 Nr. 3 UStG.")).toBeNull();
  });

  it("schlägt bei „steuerfrei mit Vorsteuerabzug“ eine Vorschrift aus § 4 Nr. 2 bis 7 vor, nicht § 4 Nr. 14", () => {
    expect(fehler("steuerfrei", "")).toContain("§ 4 Nr. 14 UStG");
    expect(fehler("steuerfrei_vorsteuer", "")).toContain("§ 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG");
  });
});
