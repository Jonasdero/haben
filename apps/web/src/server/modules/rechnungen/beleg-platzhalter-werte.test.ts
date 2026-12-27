import { paymentSentence, texts, type Buyer, type InvoiceDocument, type QuoteDocument } from "@haben/dokumente";
import { describe, expect, it } from "vitest";
import { BELEG_PLATZHALTER } from "@haben/core";
import { angebotMitPlatzhaltern, angebotsWerte, kundenNamen, rechnungMitPlatzhaltern, rechnungsWerte } from "./beleg-platzhalter.ts";

// Werte der Platzhalter in Einleitung und Hinweis (#1334), unabhängig von der Datenbank
const rechnung = (extra: Partial<InvoiceDocument> = {}) =>
  ({
    kind: "rechnung",
    number: "RE-2026-0042",
    issueDate: "2026-11-02",
    dueDate: "2026-11-16",
    currency: "EUR",
    language: "de",
    serviceFrom: "2026-10-01",
    serviceTo: "2026-10-31",
    seller: { name: "Mustermann Wartung", iban: "de89370400440532013000", bic: "COBADEFFXXX" },
    buyer: { name: "Hausverwaltung Musterhof GmbH" },
    totals: { net: 10_000, tax: 1_900, gross: 11_900 },
    ...extra,
  }) as InvoiceDocument;

/** Firmendaten ohne eigenen Satz unter der Summe (#1211) */
const vorgabe = { zahlungssatz: "", schlusssatzAngebot: "" };

describe("Platzhalter in Einleitung und Hinweis (#1334)", () => {
  it("hat für jeden angebotenen Platzhalter einen Wert", () => {
    expect(Object.keys(rechnungsWerte(rechnung())).sort()).toEqual(Object.keys(BELEG_PLATZHALTER).sort());
  });

  it("setzt Werte in Einleitung und Hinweis ein, IBAN in Vierergruppen; Unbekanntes und das übrige Blatt bleiben", () => {
    const doc = rechnungMitPlatzhaltern(rechnung({ intro: "{art} {nummer} vom {datum} für {kunde}", note: "IBAN {iban}, BIC {bic}, {gibtsnicht}" }), vorgabe);
    expect(doc.intro).toBe("Rechnung RE-2026-0042 vom 02.11.2026 für Hausverwaltung Musterhof GmbH");
    expect(doc.note).toBe("IBAN DE89 3704 0044 0532 0130 00, BIC COBADEFFXXX, {gibtsnicht}");
    expect(doc.number).toBe("RE-2026-0042");
  });

  it("übernimmt den Zahlungslink aus den Firmendaten, ohne Eintrag bleibt das Feld weg (#1912)", () => {
    const zahlungslink = "https://paypal.me/muster/{betrag}";
    expect(rechnungMitPlatzhaltern(rechnung(), { ...vorgabe, zahlungslink, zahlungslinkText: "Per PayPal" }).paymentLink).toEqual({
      vorlage: zahlungslink,
      text: "Per PayPal",
    });
    expect(rechnungMitPlatzhaltern(rechnung(), { ...vorgabe, zahlungslink: "", zahlungslinkText: "Per PayPal" })).not.toHaveProperty("paymentLink");
  });

  it("nennt den Leistungszeitraum, ein einzelnes Leistungsdatum oder nichts", () => {
    expect(rechnungsWerte(rechnung()).leistungszeitraum).toBe("01.10.2026 – 31.10.2026");
    expect(rechnungsWerte(rechnung({ serviceTo: undefined })).leistungszeitraum).toBe("01.10.2026");
    expect(rechnungsWerte(rechnung({ serviceFrom: "2026-10-31" })).leistungszeitraum).toBe("31.10.2026");
    expect(rechnungsWerte(rechnung({ serviceFrom: undefined, serviceTo: undefined })).leistungszeitraum).toBe("");
  });

  it("formatiert nach Sprache und Währung der Rechnung; Schlussrechnung heißt so", () => {
    const en = rechnungsWerte(rechnung({ language: "en", currency: "USD", variant: "schluss" }));
    expect(en.art).toBe("Final invoice");
    expect(en.datum).toBe(rechnungsWerte(rechnung({ language: "en" })).datum);
    expect(en.betrag).toContain("USD");
    expect(rechnungsWerte(rechnung({ variant: "schluss" })).art).toBe("Schlussrechnung");
  });

  it("lässt IBAN und BIC ohne Bankkonto leer; ein Entwurf ohne Nummer zeigt ENTWURF", () => {
    const werte = rechnungsWerte(rechnung({ number: "", seller: { name: "Mustermann Wartung" } as InvoiceDocument["seller"] }));
    expect({ iban: werte.iban, bic: werte.bic, nummer: werte.nummer }).toEqual({ iban: "", bic: "", nummer: "ENTWURF" });
  });

  // Persönliche Anrede (#3129): die Anrede der Person am Beleg, sonst „Guten Tag“, nie aus dem Namen abgeleitet
  describe("{anrede}", () => {
    const mit = (ansprechpartner: Buyer["ansprechpartner"]) =>
      ({ buyer: { name: "Hausverwaltung Musterhof GmbH", ansprechpartner } }) as Partial<InvoiceDocument>;

    it("setzt die Anrede der Person am Beleg in Einleitung und Hinweis ein", () => {
      const doc = rechnungMitPlatzhaltern(
        rechnung({
          ...mit({ name: "Mara Muster", anrede: "Sehr geehrte Frau Muster" }),
          intro: "{anrede}, vielen Dank für Ihren Auftrag.",
          note: "{anrede}, {ansprechpartner}",
        }),
        vorgabe,
      );
      expect(doc.intro).toBe("Sehr geehrte Frau Muster, vielen Dank für Ihren Auftrag.");
      expect(doc.note).toBe("Sehr geehrte Frau Muster, Mara Muster");
    });

    it("nennt „Guten Tag“ ohne Person, ohne Anrede und bei einem Namen mit „Frau“ ohne Anrede", () => {
      for (const buyer of [{}, mit(undefined), mit({ name: "Mara Muster" }), mit({ name: "Frau Mara Muster", anrede: "" })]) {
        expect(rechnungsWerte(rechnung(buyer)).anrede).toBe("Guten Tag");
      }
      expect(rechnungMitPlatzhaltern(rechnung({ ...mit({ name: "Frau Mara Muster" }), intro: "{anrede}, vielen Dank." }), vorgabe).intro).toBe(
        "Guten Tag, vielen Dank.",
      );
    });

    it("nimmt ohne Person die Anrede des Kunden, mit Person nur deren (#3847)", () => {
      const kunde = (ansprechpartner?: Buyer["ansprechpartner"]) =>
        rechnung({ buyer: { name: "Mara Muster Fotografie", anrede: "Sehr geehrte Frau Muster", ansprechpartner } as Buyer });
      expect(rechnungsWerte(kunde()).anrede).toBe("Sehr geehrte Frau Muster");
      expect(rechnungsWerte(kunde({ name: "Jonas Beispiel", anrede: "Hallo Jonas" })).anrede).toBe("Hallo Jonas");
      expect(rechnungsWerte(kunde({ name: "Jonas Beispiel" })).anrede).toBe("Guten Tag");
    });

    it("gilt im Angebot und im eigenen Satz unter der Summe", () => {
      const doc = { ...rechnung(mit({ name: "Mara Muster", anrede: "Sehr geehrte Frau Muster" })), validUntil: "2026-11-30" } as unknown as QuoteDocument;
      const saetze = {
        ...vorgabe,
        belegtexte: {
          "rechnung.zahlung.ueberweisung": { de: "{anrede}, bitte zahlen." },
          "angebot.schlusssatz": { de: "{anrede}, wir freuen uns auf Ihren Auftrag." },
        },
      };
      expect(angebotsWerte(doc).anrede).toBe("Sehr geehrte Frau Muster");
      expect(angebotMitPlatzhaltern(doc, saetze).closingText).toBe("Sehr geehrte Frau Muster, wir freuen uns auf Ihren Auftrag.");
      expect(rechnungMitPlatzhaltern(doc as unknown as InvoiceDocument, saetze).paymentText).toBe("Sehr geehrte Frau Muster, bitte zahlen.");
    });

    it("bleibt aus dem Versand heraus: E-Mail-Vorlagen und Mahnungen bekommen keinen Wert (kundenNamen)", () => {
      expect(kundenNamen({ name: "Musterhof", ansprechpartner: { name: "Mara Muster", anrede: "Sehr geehrte Frau Muster" } } as Buyer)).toEqual({
        kunde: "Musterhof",
        kundennummer: "",
        ansprechpartner: "Mara Muster",
      });
    });
  });

  it("kennt beim Angebot {gueltig}, aber keine Fälligkeit", () => {
    const angebot = {
      ...rechnung({ intro: "{art} {nummer}, gültig bis {gueltig}{faellig}" }),
      validUntil: "2026-11-30",
    } as unknown as QuoteDocument;
    expect(angebotMitPlatzhaltern(angebot, vorgabe).intro).toBe("Angebot RE-2026-0042, gültig bis 30.11.2026");
  });
});

// Eigener Satz unter der Summe aus den Firmendaten (#1211): dieselben Platzhalter, nur auf Belegen in Deutsch
describe("Eigener Satz unter der Summe (#1211)", () => {
  const saetze = {
    ...vorgabe,
    belegtexte: {
      "rechnung.zahlung.ueberweisung": { de: "Bitte {betrag} bis {faellig} an {iban}, {gibtsnicht}." },
      "angebot.schlusssatz": { de: "Gilt bis {gueltig}{faellig}." },
    },
  };
  const angebot = (extra: Partial<InvoiceDocument> = {}) => ({ ...rechnung(extra), validUntil: "2026-11-30" }) as unknown as QuoteDocument;

  it("setzt die Werte in den Zahlungssatz und den Schlusssatz ein", () => {
    expect(rechnungMitPlatzhaltern(rechnung(), saetze).paymentText).toBe("Bitte 119,00\u00a0€ bis 16.11.2026 an DE89 3704 0044 0532 0130 00, {gibtsnicht}.");
    expect(angebotMitPlatzhaltern(angebot(), saetze).closingText).toBe("Gilt bis 30.11.2026.");
  });

  it("setzt ohne eigenen Satz und auf englischen Belegen keinen", () => {
    expect(rechnungMitPlatzhaltern(rechnung(), vorgabe)).not.toHaveProperty("paymentText");
    expect(angebotMitPlatzhaltern(angebot(), vorgabe)).not.toHaveProperty("closingText");
    expect(rechnungMitPlatzhaltern(rechnung({ language: "en" }), saetze)).not.toHaveProperty("paymentText");
    expect(angebotMitPlatzhaltern(angebot({ language: "en" }), saetze)).not.toHaveProperty("closingText");
  });

  it("ignoriert migrierte Legacy-Texte nach dem Zurücksetzen", () => {
    expect(rechnungMitPlatzhaltern(rechnung(), { zahlungssatz: "Bitte bis {faellig} zahlen.", schlusssatzAngebot: "Gilt bis {gueltig}." })).not.toHaveProperty(
      "paymentText",
    );
    expect(angebotMitPlatzhaltern(angebot(), { zahlungssatz: "", schlusssatzAngebot: "Gilt bis {gueltig}." })).not.toHaveProperty("closingText");
  });

  it("nimmt die Vorgabe, wenn vom Satz nach dem Einsetzen nichts bleibt, etwa {gueltig} auf einer Rechnung", () => {
    expect(rechnungMitPlatzhaltern(rechnung(), { ...vorgabe, belegtexte: { "rechnung.zahlung.ueberweisung": { de: "{gueltig}" } } })).not.toHaveProperty(
      "paymentText",
    );
    expect(
      rechnungMitPlatzhaltern(rechnung(), { ...vorgabe, belegtexte: { "rechnung.zahlung.ueberweisung": { de: "{gueltig} {gueltig}" } } }),
    ).not.toHaveProperty("paymentText");
    expect(angebotMitPlatzhaltern(angebot(), { ...vorgabe, belegtexte: { "angebot.schlusssatz": { de: "{faellig}" } } })).not.toHaveProperty("closingText");
  });

  it("hinterlässt bei leeren Werten keine doppelten Leerzeichen", () => {
    const ohneZeitraum = rechnung({ serviceFrom: undefined, serviceTo: undefined });
    expect(
      rechnungMitPlatzhaltern(ohneZeitraum, {
        ...vorgabe,
        belegtexte: { "rechnung.zahlung.ueberweisung": { de: "Leistung {leistungszeitraum} bis {faellig} zahlen." } },
      }).paymentText,
    ).toBe("Leistung bis 16.11.2026 zahlen.");
  });

  it("löst eigene Zahlungstexte passend zu Status, Zahlungsart und Sprache auf", () => {
    const eigene = {
      ...vorgabe,
      belegtexte: {
        "rechnung.zahlung.ueberweisung": { de: "Zahle bis {faellig}.", en: "Please transfer the amount by {faellig}, quoting the invoice number." },
        "rechnung.zahlung.bereits_bezahlt": { de: "Bezahlt am {bezahlt_am}{bezahlt_ueber}.", en: "{bezahlt_ueber} on {bezahlt_am}." },
        "rechnung.zahlung.lastschrift": { de: "{betrag} am {einzugsdatum} von {iban}, {mandatsreferenz}, {glaeubiger_id}." },
        "rechnung.storno": { de: "Diese Rechnung ist storniert." },
        "rechnung.korrektur": { de: "Diese Rechnung ist berichtigt." },
        "rechnung.zahlung.keine": { de: "Es ist nichts zu zahlen." },
        "angebot.schlusssatz": { en: "Valid through {gueltig}." },
      },
    };
    const storno = rechnungMitPlatzhaltern(rechnung({ kind: "storno" }), eigene);
    expect(paymentSentence(storno, texts("de"))).toBe("Diese Rechnung ist storniert.");
    const korrektur = rechnungMitPlatzhaltern(rechnung({ kind: "korrektur", totals: { net: -10_000, tax: -1_900, gross: -11_900, taxes: [] } }), eigene);
    expect(paymentSentence(korrektur, texts("de"))).toBe("Diese Rechnung ist berichtigt.");
    const ohneZahlbetrag = rechnungMitPlatzhaltern(rechnung({ totals: { net: 0, tax: 0, gross: 0, taxes: [] } }), eigene);
    expect(paymentSentence(ohneZahlbetrag, texts("de"))).toBe("Es ist nichts zu zahlen.");
    expect(paymentSentence(rechnungMitPlatzhaltern(rechnung({ dueDate: "2027-01-04", language: "en" }), eigene), texts("en"))).toBe(
      "Please transfer the amount by 4 Jan 2027, quoting the invoice number.",
    );
    const barBezahlt = rechnungMitPlatzhaltern(rechnung({ paidPayment: { paidOn: "2026-11-02", paidVia: "bar" } }), eigene);
    expect(paymentSentence(barBezahlt, texts("de"))).toBe("Bezahlt am 02.11.2026 bar bezahlt.");
    const karteBezahlt = rechnungMitPlatzhaltern(rechnung({ paidPayment: { paidOn: "2026-11-02", paidVia: "Karte" }, language: "en" }), eigene);
    expect(paymentSentence(karteBezahlt, texts("en"))).toBe("paid via Karte on 2 Nov 2026.");
    expect(
      paymentSentence(
        rechnungMitPlatzhaltern(
          rechnung({
            directDebit: { mandateReference: "MANDAT-1", creditorId: "DE98ZZZ09999999999", debtorIban: "DE89370400440532013000", collectionDate: "2026-11-16" },
          }),
          eigene,
        ),
        texts("de"),
      ),
    ).toBe("119,00 € am 16.11.2026 von DE89 3704 0044 0532 0130 00, MANDAT-1, DE98ZZZ09999999999.");
    expect(angebotMitPlatzhaltern(angebot({ language: "en" }), eigene).closingText).toBe("Valid through 30 Nov 2026.");
  });
});
