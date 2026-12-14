import { describe, expect, it } from "vitest";
import { eindeutigeAngaben, steuerText } from "./fremdrechnung-eindeutig.ts";
import type { ForeignInvoiceProposal, ForeignRead } from "./fremdrechnung.ts";

/*
 * „Alle eindeutigen übernehmen“ (#2628): Eindeutig ist eine Datei nur, wenn das Formular nichts zu entscheiden hätte. Die
 * Steuerkategorien nach EN 16931 (UNCL 5305): S zu 19 % oder 7 % ist regulär, E beim Kleinunternehmer § 19 UStG; alles
 * andere bleibt beim Formular. Gebucht wird mit denselben Prüfungen wie im Formular (inbox-ausgang-eindeutig.test.ts).
 */

const KUNDE = "00000000-0000-4000-8000-000000000001";

const vorschlag = (over: Partial<ForeignInvoiceProposal> = {}): ForeignInvoiceProposal => ({
  from: "zugferd",
  number: "SHOP-1042",
  issueDate: "2026-11-30",
  dueDate: "2026-12-14",
  serviceFrom: "2026-11-28",
  serviceTo: "2026-11-28",
  taxTreatment: "regulaer",
  taxes: [{ rate: 1900, net: 2_513, tax: 477 }],
  assetDisposal: false,
  contactId: KUNDE,
  buyerName: "Webshop-Kunden",
  warnings: [],
  cancels: null,
  buyerOrderReference: "",
  sellerOrderReference: "",
  paymentReference: "PAYPAL-TEST-0001",
  ...over,
});

/** Nur, was die Entscheidung liest: Gutschrift und Steuerkategorien der E-Rechnung */
const datei = (taxes: { category: string; rate: number }[], isCreditNote = false): ForeignRead =>
  ({ invoice: { isCreditNote, taxes }, source: "zugferd", xml: "<xml/>" }) as unknown as ForeignRead;

const regulaer = { kleinunternehmer: false, faelligkeitGenannt: true };
const kleinunternehmer = { kleinunternehmer: true, faelligkeitGenannt: true };

describe("Eindeutige Ausgangsrechnung aus dem Fremdsystem", () => {
  it("S zu 19 %: übernimmt genau, was das Formular vorschlägt, regulär, mit Verwendungszweck", () => {
    expect(eindeutigeAngaben(vorschlag(), datei([{ category: "S", rate: 1900 }]), regulaer)).toEqual({
      angaben: {
        number: "SHOP-1042",
        issueDate: "2026-11-30",
        dueDate: "2026-12-14",
        serviceFrom: "2026-11-28",
        serviceTo: "2026-11-28",
        contactId: KUNDE,
        taxTreatment: "regulaer",
        exemptionReason: "",
        taxDetails: null,
        taxes: [{ rate: 1900, net: 2_513, tax: 477 }],
        buyerOrderReference: "",
        sellerOrderReference: "",
        paymentReference: "PAYPAL-TEST-0001",
      },
    });
  });

  // #2873: Nennen die Angaben der REST-API einen Verkauf aus dem Anlagevermögen, steht er im Formular auf „Ja“; die Übernahme ohne Formular behält ihn
  it("Verkauf aus dem Anlagevermögen aus den Angaben bleibt erhalten", () => {
    const result = eindeutigeAngaben(vorschlag({ assetDisposal: true }), datei([{ category: "S", rate: 1900 }]), regulaer);
    expect(result).toMatchObject({ angaben: { taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: true } } });
  });

  it("S zu 7 % und 19 % gemischt ist regulär", () => {
    const taxes = [
      { rate: 1900, net: 1_000, tax: 190 },
      { rate: 700, net: 1_000, tax: 70 },
    ];
    const ergebnis = eindeutigeAngaben(
      vorschlag({ taxes }),
      datei([
        { category: "S", rate: 1900 },
        { category: "S", rate: 700 },
      ]),
      regulaer,
    );
    expect(ergebnis).toMatchObject({ angaben: { taxTreatment: "regulaer", taxes } });
  });

  it("Kleinunternehmer mit Kategorie E: § 19 UStG", () => {
    const ergebnis = eindeutigeAngaben(
      vorschlag({ taxTreatment: "kleinunternehmer", taxes: [{ rate: 0, net: 2_990, tax: 0 }] }),
      datei([{ category: "E", rate: 0 }]),
      kleinunternehmer,
    );
    expect(ergebnis).toMatchObject({ angaben: { taxTreatment: "kleinunternehmer", taxes: [{ rate: 0, net: 2_990, tax: 0 }] } });
  });

  // O kann auch beim Kleinunternehmer „nicht steuerbar, Leistungsort im Ausland“ (§ 3a UStG) sein: anderes Erlöskonto
  it("Kleinunternehmer mit Kategorie O: nicht eindeutig", () => {
    expect(eindeutigeAngaben(vorschlag({ taxTreatment: "kleinunternehmer" }), datei([{ category: "O", rate: 0 }]), kleinunternehmer)).toEqual({
      grund: "Steuerkategorie O passt nicht eindeutig zur Kleinunternehmerregelung (§ 19 UStG).",
    });
  });

  it("Kleinunternehmer mit Kategorie S: nicht eindeutig", () => {
    expect(eindeutigeAngaben(vorschlag({ taxTreatment: "kleinunternehmer" }), datei([{ category: "S", rate: 1900 }]), kleinunternehmer)).toEqual({
      grund: "Steuerkategorie S passt nicht eindeutig zur Kleinunternehmerregelung (§ 19 UStG).",
    });
  });

  it.each([
    ["Z", 0],
    ["E", 0],
    ["O", 0],
    ["AE", 0],
    ["K", 0],
    ["G", 0],
    ["S", 0],
  ])("Regelbesteuerung mit Kategorie %s zu %i %%: nicht eindeutig, die Behandlung wählt der Mensch", (category, rate) => {
    expect(eindeutigeAngaben(vorschlag(), datei([{ category, rate }]), regulaer)).toEqual({
      grund: `Steuerkategorie ${category} zu ${rate / 100} % ist nicht eindeutig: Die Steuerbehandlung wählst du im Formular.`,
    });
  });

  it("eine Zeile außerhalb von S reicht, damit die ganze Rechnung ins Formular geht", () => {
    const ergebnis = eindeutigeAngaben(
      vorschlag(),
      datei([
        { category: "S", rate: 1900 },
        { category: "E", rate: 0 },
      ]),
      regulaer,
    );
    expect(ergebnis).toHaveProperty("grund");
  });

  it("ohne E-Rechnung oder mit unlesbarer: Formular", () => {
    expect(eindeutigeAngaben(vorschlag({ from: null }), null, regulaer)).toEqual({ grund: "Das PDF enthält keine E-Rechnung." });
    expect(eindeutigeAngaben(vorschlag({ from: null }), "unlesbar", regulaer)).toEqual({ grund: "Die E-Rechnung im PDF lässt sich nicht lesen." });
  });

  it("Storno und Gutschrift gehen einzeln", () => {
    const storno = vorschlag({ cancels: { invoiceId: KUNDE } as unknown as ForeignInvoiceProposal["cancels"] });
    expect(eindeutigeAngaben(storno, datei([{ category: "S", rate: 1900 }]), regulaer)).toEqual({
      grund: "Ein Storno oder eine Gutschrift übernimmst du einzeln.",
    });
    expect(eindeutigeAngaben(vorschlag(), datei([{ category: "S", rate: 1900 }], true), regulaer)).toEqual({
      grund: "Ein Storno oder eine Gutschrift übernimmst du einzeln.",
    });
  });

  it("jeder Hinweis des Vorschlags (Fremdwährung, Anzahlung, Abweichung der Angaben) ist der Grund", () => {
    const warnings = ["Die Rechnung lautet auf USD; Haben übernimmt hier nur Rechnungen in Euro.", "Fälligkeit: Datei 14.12.2026, REST-API 15.12.2026."];
    expect(eindeutigeAngaben(vorschlag({ warnings }), datei([{ category: "S", rate: 1900 }]), regulaer)).toEqual({ grund: warnings.join(" ") });
  });

  it("ohne eindeutigen Kunden: Formular, mit dem Namen von der Rechnung", () => {
    expect(eindeutigeAngaben(vorschlag({ contactId: null }), datei([{ category: "S", rate: 1900 }]), regulaer)).toEqual({
      grund: "Zu „Webshop-Kunden“ gibt es keinen eindeutigen Kunden.",
    });
    expect(eindeutigeAngaben(vorschlag({ contactId: null, buyerName: null }), datei([{ category: "S", rate: 1900 }]), regulaer)).toEqual({
      grund: "Die E-Rechnung nennt keinen Kunden, der zu einem Kontakt passt.",
    });
  });

  it("ohne Fälligkeit in Datei und Angaben: Formular, die 14 Tage des Vorschlags sind nur eine Annahme", () => {
    expect(eindeutigeAngaben(vorschlag(), datei([{ category: "S", rate: 1900 }]), { kleinunternehmer: false, faelligkeitGenannt: false })).toEqual({
      grund: "Die Rechnung nennt kein Fälligkeitsdatum.",
    });
  });

  // Ohne Leistungsdatum gälte das Rechnungsdatum als Monat der Leistung (leistungsdatum.ts), eine Annahme für den Menschen (§ 13 Abs. 1 Nr. 1 a UStG)
  it("ohne Leistungsdatum oder -zeitraum in Datei und Angaben (BT-72, BG-14): Formular", () => {
    expect(eindeutigeAngaben(vorschlag({ serviceFrom: null, serviceTo: null }), datei([{ category: "S", rate: 1900 }]), regulaer)).toEqual({
      grund: "Die Rechnung nennt kein Leistungsdatum und keinen Leistungszeitraum.",
    });
  });

  it("nur Beginn oder nur Ende des Leistungszeitraums reicht", () => {
    for (const zeitraum of [{ serviceTo: null }, { serviceFrom: null }]) {
      expect(eindeutigeAngaben(vorschlag(zeitraum), datei([{ category: "S", rate: 1900 }]), regulaer)).toHaveProperty("angaben");
    }
  });

  describe("steuerText", () => {
    it("Kleinunternehmer", () => expect(steuerText({ taxTreatment: "kleinunternehmer", taxes: [{ rate: 0, net: 2_990, tax: 0 }] })).toBe("§ 19 UStG"));
    it("ein Satz", () => expect(steuerText({ taxTreatment: "regulaer", taxes: [{ rate: 1900, net: 2_513, tax: 477 }] })).toBe("19 % USt"));
    it("zwei Sätze, der höhere zuerst", () =>
      expect(
        steuerText({
          taxTreatment: "regulaer",
          taxes: [
            { rate: 700, net: 5_000, tax: 350 },
            { rate: 1900, net: 10_000, tax: 1_900 },
          ],
        }),
      ).toBe("19 % und 7 % USt"));
  });
});
