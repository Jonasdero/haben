import { describe, expect, it } from "vitest";
import {
  fixedRate,
  inEuVatArea,
  kundenUstIdSperre,
  TAX_TREATMENT_KEYS,
  TAX_TREATMENTS,
  treatmentIssues,
  treatmentNote,
  type TaxTreatment,
} from "./treatment.ts";

// #2557: Die Aufrufer fragen diese Eigenschaften ab statt „regulaer“ zu vergleichen; die Tabelle hält den heutigen Stand fest
describe("Eigenschaften je Behandlung", () => {
  it("nur „regulaer“ weist Steuer aus, schuldet sie und lässt 19 %, 7 % und 0 % zu", () => {
    const eigenschaften = Object.fromEntries(
      TAX_TREATMENT_KEYS.map((key) => {
        const { showsVat, vatPayable, rates, category, note } = TAX_TREATMENTS[key];
        return [key, { showsVat, vatPayable, rates, fixedRate: fixedRate(key), category, hasNote: note !== null }];
      }),
    );
    const ohneSteuer = { showsVat: false, vatPayable: false, rates: [0], fixedRate: 0, hasNote: true };
    expect(eigenschaften).toEqual({
      regulaer: { showsVat: true, vatPayable: true, rates: [1900, 700, 0], fixedRate: null, category: null, hasNote: false },
      reverse_charge: { ...ohneSteuer, category: "AE" },
      bauleistung_13b: { ...ohneSteuer, category: "AE" },
      drittland: { ...ohneSteuer, category: "O" },
      nicht_steuerbar: { ...ohneSteuer, category: "O" },
      eu_sonstige: { ...ohneSteuer, category: "O" },
      ig_lieferung: { ...ohneSteuer, category: "K" },
      ausfuhr: { ...ohneSteuer, category: "G" },
      steuerfrei_vorsteuer: { ...ohneSteuer, category: "E" },
      steuerfrei: { ...ohneSteuer, category: "E" },
      kleinunternehmer: { ...ohneSteuer, category: "E" },
    });
  });

  it("ohne Kategorie keine Befreiung: Kategorie nach dem Satz und kein Hinweis gehören zusammen", () => {
    for (const key of TAX_TREATMENT_KEYS) {
      const { category, note } = TAX_TREATMENTS[key];
      expect(category === null, key).toBe(note === null);
    }
  });
});

describe("treatmentIssues", () => {
  it("Reverse Charge braucht beide USt-IdNrn. und einen Kunden im Ausland", () => {
    expect(treatmentIssues("reverse_charge", { rates: [0], sellerUstId: "DE123456789", buyerUstId: "ATU12345678", buyerCountry: "AT" })).toEqual([]);
    expect(treatmentIssues("reverse_charge", { rates: [1900], buyerCountry: "DE" })).toEqual([
      "Bei der gewählten Umsatzsteuer müssen alle Positionen 0 % haben",
      "Reverse Charge braucht deine USt-IdNr. in den Firmendaten",
      "Reverse Charge braucht die USt-IdNr. des Kunden",
      "Reverse Charge gilt nur für Kunden im EU-Ausland",
    ]);
  });

  // #1433: Die Leistung geht mit Art S in die ZM; was ERiC dort abweist oder der Aufbau des Landes nicht hergibt, sperrt schon
  // das Festschreiben, solange sich die Nummer noch berichtigen lässt
  it("Reverse Charge nur mit einer USt-IdNr. im Aufbau des Landes und nach den Regeln der ZM (#1433)", () => {
    const rechnung = { rates: [0], sellerUstId: "DE123456789" };
    expect(treatmentIssues("reverse_charge", { ...rechnung, buyerUstId: "ATU1234", buyerCountry: "AT" })).toEqual([
      "ATU1234: eine USt-IdNr. aus Österreich hat nach AT ein U und acht Ziffern",
    ]);
    expect(treatmentIssues("reverse_charge", { ...rechnung, buyerUstId: "atu 1234 5678", buyerCountry: "AT" })).toEqual([]);
    expect(treatmentIssues("reverse_charge", { ...rechnung, buyerUstId: "CHE-123.456.789 MWST", buyerCountry: "CH" })).toEqual([
      "CHE123456789MWST: kein Länderkennzeichen eines anderen EU-Mitgliedstaats",
    ]);
    expect(treatmentIssues("reverse_charge", { ...rechnung, buyerUstId: "XI123456789", buyerCountry: "GB" })).toEqual([
      "XI123456789: nordirische USt-IdNr. nur bei Lieferungen, nicht bei sonstigen Leistungen",
    ]);
  });

  it("Storno und Korrektur einer Rechnung mit Reverse Charge auch mit einer solchen USt-IdNr. (#1433)", () => {
    // Vor #1433 ließ sich jede Nummer festschreiben; die Rechnung muss sich zurücknehmen lassen
    const gutschrift = { rates: [0], sellerUstId: "DE123456789", correctsInvoice: true };
    expect(treatmentIssues("reverse_charge", { ...gutschrift, buyerUstId: "ATU1234", buyerCountry: "AT" })).toEqual([]);
    expect(treatmentIssues("reverse_charge", { ...gutschrift, buyerUstId: "CHE123456789MWST", buyerCountry: "CH" })).toEqual([]);
    expect(treatmentIssues("reverse_charge", { ...gutschrift, buyerUstId: "XI123456789", buyerCountry: "GB" })).toEqual([]);
  });

  // § 1 Abs. 2a UStG: Monaco gilt als Gebiet Frankreichs; Unternehmen dort haben eine französische USt-IdNr.
  it("innergemeinschaftliche Lieferung an einen Kunden in Monaco mit französischer USt-IdNr.", () => {
    expect(treatmentIssues("ig_lieferung", { rates: [0], sellerUstId: "DE123456789", buyerUstId: "FR40303265045", buyerCountry: "MC" })).toEqual([]);
  });

  it("innergemeinschaftliche Lieferung nur mit einer USt-IdNr. im Aufbau des Landes (#1413)", () => {
    expect(treatmentIssues("ig_lieferung", { rates: [0], sellerUstId: "DE123456789", buyerUstId: "ATU1234", buyerCountry: "AT" })).toEqual([
      "ATU1234: eine USt-IdNr. aus Österreich hat nach AT ein U und acht Ziffern",
    ]);
  });

  it("Storno und Korrektur einer innergemeinschaftlichen Lieferung ohne den Aufbau, aber mit den Regeln von ERiC (#1413)", () => {
    const gutschrift = { rates: [0], sellerUstId: "DE123456789", buyerCountry: "AT", correctsInvoice: true };
    expect(treatmentIssues("ig_lieferung", { ...gutschrift, buyerUstId: "ATU1234" })).toEqual([]);
    expect(treatmentIssues("ig_lieferung", { ...gutschrift, buyerUstId: "AT1234" })).toEqual([
      "AT1234: nach dem Länderkennzeichen 5 bis 12 Buchstaben, Ziffern, + oder *",
    ]);
  });

  it("Ausfuhrlieferung nicht an einen Kunden in Monaco, das zum Gemeinschaftsgebiet gehört", () => {
    expect(treatmentIssues("ausfuhr", { rates: [0], sellerUstId: "DE123456789", buyerCountry: "MC" })).toEqual([
      expect.stringContaining("Ausfuhrlieferung nur an Kunden außerhalb der EU"),
    ]);
  });

  it("steuerfrei braucht die Vorschrift", () => {
    expect(treatmentIssues("steuerfrei", { rates: [0] })).toHaveLength(1);
    expect(treatmentIssues("steuerfrei", { rates: [0], exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" })).toEqual([]);
  });

  it("ohne 0 % in allen Positionen sagt die Meldung es, ohne den langen Namen der Auswahl zu wiederholen", () => {
    expect(treatmentIssues("drittland", { rates: [1900] })).toEqual(["Bei der gewählten Umsatzsteuer müssen alle Positionen 0 % haben"]);
  });

  it("regulär prüft nichts", () => {
    expect(treatmentIssues("regulaer", { rates: [1900, 0] })).toEqual([]);
  });
});

describe("Bauleistung nach § 13b im Inland (#1934)", () => {
  const rechnung = { rates: [0], buyerUstId: "DE123456788", buyerCountry: "DE" };

  it("trägt den Pflichthinweis nach § 14a Abs. 5 UStG und in der E-Rechnung Kategorie AE mit VATEX-EU-AE", () => {
    expect(TAX_TREATMENTS.bauleistung_13b).toMatchObject({ category: "AE", reasonCode: "VATEX-EU-AE" });
    expect(treatmentNote("bauleistung_13b")).toBe("Steuerschuldnerschaft des Leistungsempfängers.");
  });

  it("braucht einen Kunden in Deutschland mit USt-IdNr., aber nicht die eigene USt-IdNr.", () => {
    // EN 16931 BR-AE-02: Kategorie AE verlangt beim Käufer BT-48 (oder BT-47); beim Verkäufer genügt die Steuernummer
    // (BT-32), geprüft mit dem KoSIT-Validator in #1934
    expect(treatmentIssues("bauleistung_13b", rechnung)).toEqual([]);
    expect(treatmentIssues("bauleistung_13b", { rates: [1900], buyerCountry: "AT" })).toEqual([
      "Bei der gewählten Umsatzsteuer müssen alle Positionen 0 % haben",
      "Bauleistung im Inland braucht die USt-IdNr. des Kunden (für die E-Rechnung)",
      "Bauleistung im Inland nur an Kunden in Deutschland",
    ]);
  });

  it("prüft die deutsche USt-IdNr. samt Prüfziffer, bei Storno und Korrektur nur, ob sie da ist", () => {
    for (const id of ["DE1234", "DE123456789", "ATU12345678"]) {
      expect(treatmentIssues("bauleistung_13b", { ...rechnung, buyerUstId: id }), id).toEqual([
        `${id}: keine gültige deutsche USt-IdNr. (DE und neun Ziffern mit Prüfziffer)`,
      ]);
    }
    expect(treatmentIssues("bauleistung_13b", { ...rechnung, buyerUstId: "DE1234", correctsInvoice: true })).toEqual([]);
  });
});

describe("Namen der Behandlungen", () => {
  // #2223: label steht in der gruppierten Auswahl ohne Ort, die Gruppe trägt ihn; kurz fügt ihn vorn an. Drittland und
  // Leistungsort EU teilen sich Gegenstand und Folge, nur der Ort trennt sie; ihre labels bleiben verschieden, weil die
  // Auswahl alle Namen in einer Liste trägt (Tastatur und Screenreader)
  it("labels sind kurz, ohne Paragrafen (die stehen im Hinweis unter der Auswahl) und ohne Ort", () => {
    const labels = Object.values(TAX_TREATMENTS).map((treatment) => treatment.label);
    expect(labels.filter((label) => label.length > 60 || label.includes("§"))).toEqual([]);
    expect(labels.filter((label) => /^(Inland|EU|Nicht-EU-Ausland|Außerhalb der EU)[:,\s]/.test(label))).toEqual([]);
  });

  it("kurze Formen unterscheiden sich in den ersten 30 Zeichen (am Handy sieht man nicht mehr) und bleiben ohne Paragrafen", () => {
    const kurze = Object.values(TAX_TREATMENTS).map((treatment) => treatment.kurz);
    expect(new Set(kurze.map((kurz) => kurz.slice(0, 30))).size).toBe(kurze.length);
    expect(kurze.filter((kurz) => kurz.length > 70 || kurz.includes("§"))).toEqual([]);
  });

  it("kurze Form nennen den Ort vor dem Namen der Auswahl", () => {
    const ort = (key: TaxTreatment) => {
      const kurz = TAX_TREATMENTS[key].kurz;
      const label = TAX_TREATMENTS[key].label;
      return kurz.endsWith(label) ? kurz.slice(0, kurz.length - label.length) : null;
    };
    for (const key of TAX_TREATMENT_KEYS) {
      expect(ort(key), key).toMatch(/^(Inland: |EU: |Nicht-EU-Ausland: )$/);
    }
    // Am selben Ort stehen die Behandlungen derselben Gruppe; die Auswahl gruppiert so (OutgoingTaxFields.tsx)
    expect(ort("drittland")).toBe(ort("ausfuhr"));
    expect(ort("reverse_charge")).toBe(ort("eu_sonstige"));
    expect(ort("eu_sonstige")).toBe(ort("ig_lieferung"));
    expect(new Set(TAX_TREATMENT_KEYS.map((key) => ort(key))).size).toBe(3);
  });
});

describe("inEuVatArea", () => {
  it("Mitgliedstaaten und Monaco, nicht die Schweiz, Liechtenstein oder Großbritannien", () => {
    expect(["DE", "FR", "ie", "MC"].map(inEuVatArea)).toEqual([true, true, true, true]);
    expect(["CH", "LI", "GB", "AD", ""].map(inEuVatArea)).toEqual([false, false, false, false, false]);
  });
});

describe("treatmentNote", () => {
  it("trennt die geklärte EU-B2C-Leistung von B2B-Reverse-Charge", () => {
    // § 3a Abs. 3 Nr. 3 UStG: Ein geklärter ausländischer Leistungsort ist kein Nachweis für B2B-Reverse-Charge.
    // https://www.gesetze-im-internet.de/ustg_1980/__3a.html
    expect(TAX_TREATMENTS).toHaveProperty("eu_sonstige.category", "O");
    expect(TAX_TREATMENTS).toHaveProperty("eu_sonstige.reasonCode", "VATEX-EU-O");
  });

  it("eigener Text vor Standardtext", () => {
    expect(treatmentNote("regulaer")).toBeNull();
    expect(treatmentNote("kleinunternehmer")).toContain("§ 19 UStG");
    expect(treatmentNote("steuerfrei", " Steuerfrei nach § 4 Nr. 21 UStG ")).toBe("Steuerfrei nach § 4 Nr. 21 UStG");
  });
});

describe("kundenUstIdSperre", () => {
  it("sperrt bei Reverse Charge und Lieferung dieselben Nummern wie treatmentIssues", () => {
    for (const treatment of ["reverse_charge", "ig_lieferung"] as const) {
      for (const ustId of ["ATU1234", "DE123456788", "CHE123456789", "XI123456789", "ATU12345678"]) {
        const issues = treatmentIssues(treatment, { rates: [0], sellerUstId: "DE123456788", buyerUstId: ustId, buyerCountry: "AT" });
        const sperre = kundenUstIdSperre(treatment, ustId);
        expect(sperre === null ? [] : [sperre], `${treatment} ${ustId}`).toEqual(issues.filter((i) => i.startsWith(ustId)));
      }
    }
  });

  it("nennt den Aufbau, Nordirland nur bei einer Leistung", () => {
    expect(kundenUstIdSperre("reverse_charge", "ATU1234")).toBe("ATU1234: eine USt-IdNr. aus Österreich hat nach AT ein U und acht Ziffern");
    expect(kundenUstIdSperre("reverse_charge", "XI123456789")).toMatch(/^XI123456789: nordirische/);
    expect(kundenUstIdSperre("ig_lieferung", "XI123456789")).toBeNull();
    expect(kundenUstIdSperre("reverse_charge", "ATU12345678")).toBeNull();
  });

  it("Storno und Korrektur: bei Reverse Charge keine Sperre, bei der Lieferung ohne den Aufbau", () => {
    expect(kundenUstIdSperre("reverse_charge", "CHE123456789", true)).toBeNull();
    expect(kundenUstIdSperre("ig_lieferung", "ATU1234", true)).toBeNull();
    expect(kundenUstIdSperre("ig_lieferung", "CHE123456789", true)).toMatch(/kein Länderkennzeichen/);
  });
});

describe("Nicht steuerbarer Schadensersatz", () => {
  it("verwendet Kategorie O und einen eigenen Hinweis ohne Leistungsort", () => {
    expect(TAX_TREATMENTS.nicht_steuerbar).toMatchObject({
      category: "O",
      reasonCode: "VATEX-EU-O",
      note: expect.stringContaining("Kein Leistungsaustausch"),
    });
    expect(treatmentIssues("nicht_steuerbar", { rates: [0] })).toEqual([]);
    expect(treatmentIssues("nicht_steuerbar", { rates: [1900] })).toContain("Bei der gewählten Umsatzsteuer müssen alle Positionen 0 % haben");
  });
});

// #2557: Die Vorschau des Dauerbelegs (RecurringPreview) zeigt den Hinweis jetzt allein nach
// treatmentNote; im Formular bleibt der Befreiungsgrund stehen, wenn man von „steuerfrei“ zurück auf „regulaer“ wechselt
describe("treatmentNote", () => {
  it("regulär kein Hinweis, auch wenn noch ein Befreiungsgrund übergeben wird", () => {
    expect(treatmentNote("regulaer", "Steuerfrei nach § 4 Nr. 21 UStG")).toBeNull();
  });
});
