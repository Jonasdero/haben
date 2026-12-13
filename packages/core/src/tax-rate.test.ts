import { describe, expect, it } from "vitest";
import { documentPosting } from "./document-posting.ts";
import { documentSplitPosting } from "./document-split.ts";
import { documentWriteOffPosting } from "./document-write-off.ts";
import { euerZuordnung } from "./journal-euer.ts";
import { kennzahlenAusJournal } from "./journal-kennzahlen.ts";
import { zeilenFuersJournal } from "./kontenaenderungen.ts";
import { ACCOUNTS, inputTaxCode, inputTaxAccount, type Kontenrahmen, type Versteuerung } from "./posting.ts";
import { averageRateLabel, customRateProblem, CUSTOM_RATE_LABEL, formatTaxRate, isCustomRate, parseTaxRate, isTableRate, taxRatesOn } from "./tax-rate.ts";

/*
 * Eigener Steuersatz am Eingangsbeleg (#696), etwa der Durchschnittssatz eines Land- oder Forstwirts (§ 24 UStG,
 * https://www.gesetze-im-internet.de/ustg_1980/__24.html): Lesen in Basispunkten ohne Gleitkommazahl, Grenzen, und die
 * Buchung auf „Abziehbare Vorsteuer“ (DATEV SKR03 1570, SKR04 1400) mit Kz 66, in beiden Kontenrahmen.
 */

describe("parseTaxRate", () => {
  it.each([
    ["7,8", 780],
    ["7,8 %", 780],
    ["7.8", 780],
    ["5,5", 550],
    ["0,01", 1],
    ["25", 2500],
    ["25,00 %", 2500],
    ["19", 1900],
    ["0", 0],
    [" 9,0 ", 900],
  ])("„%s“ → %i Basispunkte", (text, rate) => {
    expect(parseTaxRate(text)).toEqual({ rate });
  });

  it("rechnet ohne Gleitkommazahl: 0,07 und 8,29 bleiben genau", () => {
    // Mit parseFloat(text) * 100 wäre 8,29 → 828,9999… und 0,07 → 7,000000001
    expect(parseTaxRate("8,29")).toEqual({ rate: 829 });
    expect(parseTaxRate("0,07")).toEqual({ rate: 7 });
  });

  it("leer ist kein Fehler, sondern nichts", () => {
    expect(parseTaxRate("")).toEqual({ empty: true });
    expect(parseTaxRate(" % ")).toEqual({ empty: true });
  });

  it.each(["25,01", "26", "100"])("„%s“ liegt über 25 %%", (text) => {
    expect(parseTaxRate(text)).toEqual({ error: "Höchstens 25 %." });
  });

  it.each(["7,825", "-7", "7,8,1", "abc", "1.000", "7 8"])("„%s“ ist keine Zahl mit höchstens zwei Nachkommastellen", (text) => {
    expect(parseTaxRate(text)).toEqual({ error: "Eine Zahl wie 7,8 mit höchstens zwei Nachkommastellen." });
  });
});

describe("Vorgaben und eigener Satz", () => {
  const rates = (date: string) => taxRatesOn(date).map((entry) => entry.rate);

  it("19, 7 und 0 % gelten heute; ein eigener Satz ist alles andere", () => {
    expect(rates("2026-09-15")).toEqual([1900, 700, 0]);
    expect([1900, 700, 0].map((rate) => isCustomRate(rate, "2026-09-15"))).toEqual([false, false, false]);
    expect([780, 550, 1, 2500, 1600, 500].map((rate) => isCustomRate(rate, "2026-09-15"))).toEqual([true, true, true, true, true, true]);
  });

  it("vom 1.7. bis 31.12.2020 gelten 16 % und 5 % (§ 28 UStG), 19 % und 7 % davor und danach", () => {
    expect(rates("2020-06-30")).toEqual([1900, 700, 0]);
    expect(rates("2020-07-01")).toEqual([1600, 500, 0]);
    expect(rates("2020-12-31")).toEqual([1600, 500, 0]);
    expect(rates("2021-01-01")).toEqual([1900, 700, 0]);
    expect(isCustomRate(1600, "2020-07-01")).toBe(false);
    expect(isCustomRate(1900, "2020-07-01")).toBe(true);
    expect(isCustomRate(1600, "2021-01-01")).toBe(true);
  });

  it("jede Zeile der Tabelle nennt ihre Quelle; 16 % und 5 % sind Tabellensätze, 7,8 % nicht", () => {
    expect(taxRatesOn("2020-08-01").map((entry) => [entry.kind, entry.source.slice(0, 15)])).toEqual([
      ["standard", "§ 28 Abs. 1 USt"],
      ["reduced", "§ 28 Abs. 2 USt"],
      ["zero", "steuerfreie und"],
    ]);
    expect([1900, 1600, 700, 500, 0, 780].map(isTableRate)).toEqual([true, true, true, true, true, false]);
  });

  it("zeigt den Satz mit Komma und geschütztem Leerzeichen", () => {
    expect([780, 1900, 550, 1].map(formatTaxRate)).toEqual(["7,8 %", "19 %", "5,5 %", "0,01 %"]);
    expect(CUSTOM_RATE_LABEL).toBe("Eigener Satz, § 24 UStG");
    expect(averageRateLabel(780)).toBe("7,8 % ist der Durchschnittssatz eines Land- oder Forstwirts (§ 24 UStG)");
  });
});

describe("customRateProblem: was gegen einen eigenen Satz spricht", () => {
  const doc = {
    rates: [1900, 780],
    date: "2026-09-15",
    averageTaxRateApplies: true,
    vorsteuerAbzug: true,
    reverseCharge: null,
    currency: "EUR",
    category: "wareneinkauf",
  };

  it("ohne eigenen Satz und mit Bestätigung nichts", () => {
    expect(customRateProblem({ ...doc, rates: [1900, 700, 0], averageTaxRateApplies: false })).toBeNull();
    expect(customRateProblem(doc)).toBeNull();
  });

  it("ohne Bestätigung § 24 keine Vorsteuer, mit Hinweis auf ausländische Umsatzsteuer", () => {
    expect(customRateProblem({ ...doc, averageTaxRateApplies: false })).toBe(
      "7,8 %: Bestätige den Durchschnittssatz nach § 24 UStG. Ausländische Umsatzsteuer ist keine Vorsteuer. Wähle dort 0 % und lass die Steuer im Aufwand.",
    );
  });

  it("ohne Vorsteuerabzug (Kleinunternehmer) braucht es keine Bestätigung: die Steuer ist Aufwand", () => {
    expect(customRateProblem({ ...doc, averageTaxRateApplies: false, vorsteuerAbzug: false })).toBeNull();
  });

  it("16 % ist nur im 2. Halbjahr 2020 eine Vorgabe; davor und danach braucht er die Bestätigung", () => {
    expect(customRateProblem({ ...doc, rates: [1600, 500], date: "2020-10-01", averageTaxRateApplies: false })).toBeNull();
    expect(customRateProblem({ ...doc, rates: [1600], date: "2021-01-01", averageTaxRateApplies: false })).toMatch(/^16\u00a0%: Bestätige/);
  });

  it("lehnt ab, was nicht passt: zwei eigene Sätze, § 13b, Erwerb, Fremdwährung, Einfuhrumsatzsteuer, außerhalb der Grenzen", () => {
    expect(customRateProblem({ ...doc, rates: [780, 550] })).toBe("Höchstens ein eigener Satz je Beleg.");
    expect(customRateProblem({ ...doc, reverseCharge: "eu" })).toMatch(/^Bei § 13b und innergemeinschaftlichem Erwerb gelten nur der Regelsatz/);
    expect(customRateProblem({ ...doc, reverseCharge: "ig_erwerb" })).toMatch(/^Bei § 13b und innergemeinschaftlichem Erwerb gelten nur der Regelsatz/);
    expect(customRateProblem({ ...doc, currency: "USD" })).toMatch(/^Einen eigenen Satz gibt es nur bei Belegen in Euro/);
    expect(customRateProblem({ ...doc, category: "einfuhrumsatzsteuer" })).toMatch(/Einfuhrumsatzsteuer/);
    expect(customRateProblem({ ...doc, rates: [2501] })).toBe("Ein eigener Satz liegt zwischen 0,01 und 25 %.");
    expect(customRateProblem({ ...doc, rates: [780.5] })).toBe("Ein eigener Satz liegt zwischen 0,01 und 25 %.");
  });
});

const ACCOUNT: Record<
  Kontenrahmen,
  { goods: string; inputTax19: string; inputTax16: string; inputTax5: string; custom: string; payables: string; discounts: string }
> = {
  SKR03: { goods: "3200", inputTax19: "1576", inputTax16: "1575", inputTax5: "1568", custom: "1570", payables: "1600", discounts: "3730" },
  SKR04: { goods: "5200", inputTax19: "1406", inputTax16: "1405", inputTax5: "1403", custom: "1400", payables: "3300", discounts: "5730" },
};

const totals = (taxes: { rate: number; base: number; tax: number }[]) => {
  const net = taxes.reduce((s, t) => s + t.base, 0);
  const tax = taxes.reduce((s, t) => s + t.tax, 0);
  return { net, tax, gross: net + tax, taxes };
};

describe.each(["SKR03", "SKR04"] as const)("Buchung mit eigenem Satz, %s", (kr) => {
  const k = ACCOUNT[kr];

  it("Steuerschlüssel VStAndere, Konto „Abziehbare Vorsteuer“", () => {
    expect(inputTaxCode(780)).toBe("VStAndere");
    expect(inputTaxCode(1)).toBe("VStAndere");
    expect(() => inputTaxCode(2501)).toThrow(RangeError);
    expect(inputTaxAccount(kr, 780)).toBe(k.custom);
    expect(inputTaxAccount(kr, 1900)).toBe(k.inputTax19);
    expect(ACCOUNTS[kr].vorsteuer.custom).toBe(k.custom);
  });

  it("19 % und 7,8 % auf einem Beleg: je Satz das eigene Vorsteuerkonto", () => {
    const lines = documentPosting(
      totals([
        { rate: 1900, base: 10_000, tax: 1_900 },
        { rate: 780, base: 25_000, tax: 1_950 },
      ]),
      "wareneinkauf",
      kr,
      "einzelunternehmen",
      "bank",
    );
    expect(lines).toEqual([
      { account: k.goods, debit: 10_000, credit: 0, taxCode: "VSt19" },
      { account: k.inputTax19, debit: 1_900, credit: 0, taxCode: "VSt19" },
      { account: k.goods, debit: 25_000, credit: 0, taxCode: "VStAndere" },
      { account: k.custom, debit: 1_950, credit: 0, taxCode: "VStAndere" },
      { account: k.payables, debit: 0, credit: 38_850, taxCode: null },
    ]);
  });

  it.each(["ist", "soll"] as const)("Kz 66 zählt die Vorsteuer zum eigenen Satz (%s), auch die Minderung einer Gutschrift", (versteuerung: Versteuerung) => {
    const invoice = documentPosting(totals([{ rate: 780, base: 25_000, tax: 1_950 }]), "wareneinkauf", kr, "einzelunternehmen", "bank");
    const creditNote = documentPosting(totals([{ rate: 780, base: -5_000, tax: -390 }]), "wareneinkauf", kr, "einzelunternehmen", "bank");
    expect(kennzahlenAusJournal(kr, versteuerung, [invoice]).kz66).toBe(1_950);
    expect(kennzahlenAusJournal(kr, versteuerung, [invoice, creditNote]).kz66).toBe(1_560);
  });

  it("ohne Vorsteuerabzug brutto als Aufwand, nichts in Kz 66", () => {
    const lines = documentPosting(totals([{ rate: 780, base: 25_000, tax: 1_950 }]), "wareneinkauf", kr, "einzelunternehmen", "bank", false);
    expect(lines).toEqual([
      { account: k.goods, debit: 26_950, credit: 0, taxCode: "keineVSt" },
      { account: k.payables, debit: 0, credit: 26_950, taxCode: null },
    ]);
    expect(kennzahlenAusJournal(kr, "soll", [lines]).kz66).toBe(0);
  });

  // DATEV Dok.-Nr. 1029365, Kap. 4.1: SKR03 1575/1568 und SKR04 1405/1403 sind seit dem Jahreswechsel 2023/2024 gelöscht
  // bzw. reserviert. Die Buchung kontiert mit der heutigen Ausgabe auf „Abziehbare Vorsteuer“ (1570/1400); erst das
  // Journal setzt sie für ein Buchungsjahr bis 2023 auf die damaligen Konten (zeilenFuersJournal)
  it("16 % und 5 % (2. Halbjahr 2020) mit eigenem Schlüssel, kontiert auf „Abziehbare Vorsteuer“, Kz 66", () => {
    expect([inputTaxCode(1600), inputTaxCode(500)]).toEqual(["VSt16", "VSt5"]);
    const lines = documentPosting(
      totals([
        { rate: 1600, base: 10_000, tax: 1_600 },
        { rate: 500, base: 20_000, tax: 1_000 },
      ]),
      "wareneinkauf",
      kr,
      "einzelunternehmen",
      "bank",
    );
    expect(lines).toEqual([
      { account: k.goods, debit: 10_000, credit: 0, taxCode: "VSt16" },
      { account: k.custom, debit: 1_600, credit: 0, taxCode: "VSt16" },
      { account: k.goods, debit: 20_000, credit: 0, taxCode: "VSt5" },
      { account: k.custom, debit: 1_000, credit: 0, taxCode: "VSt5" },
      { account: k.payables, debit: 0, credit: 32_600, taxCode: null },
    ]);
    expect(kennzahlenAusJournal(kr, "soll", [lines]).kz66).toBe(2_600);
  });

  it("im Journal bis Buchungsjahr 2023 auf 1575/1568 bzw. 1405/1403, ab 2024 auf „Abziehbare Vorsteuer“", () => {
    const zeilen = [
      { account: k.custom, debit: 1_600, credit: 0, taxCode: "VSt16" },
      { account: k.custom, debit: 1_000, credit: 0, taxCode: "VSt5" },
      { account: k.custom, debit: 780, credit: 0, taxCode: "VStAndere" },
    ];
    const konten = (jahr: number, ursprungsjahr?: number, z = zeilen) =>
      zeilenFuersJournal(kr, { jahr, herkunft: "document", ursprungsjahr, zeilen: z }).map((zeile) => zeile.account);
    expect(konten(2020)).toEqual([k.inputTax16, k.inputTax5, k.custom]);
    expect(konten(2023)).toEqual([k.inputTax16, k.inputTax5, k.custom]);
    expect(konten(2024)).toEqual([k.custom, k.custom, k.custom]);
    // Gegenbuchung 2026 zu einer Buchung von 2020: auf die Konten von 2026, also „Abziehbare Vorsteuer“
    const alt = [
      { account: k.inputTax16, debit: 0, credit: 1_600, taxCode: "VSt16" },
      { account: k.inputTax5, debit: 0, credit: 1_000, taxCode: "VSt5" },
    ];
    expect(konten(2026, 2020, alt)).toEqual([k.custom, k.custom]);
    expect(konten(2020, 2020, alt)).toEqual([k.inputTax16, k.inputTax5]);
    // Auf „Abziehbare Vorsteuer“ zählen VSt16 und VSt5 in Kz 66 wie der eigene Satz
    const lines = zeilen.map((zeile) => ({ ...zeile }));
    expect(kennzahlenAusJournal(kr, "soll", [[...lines, { account: k.payables, debit: 0, credit: 3_380, taxCode: null }]]).kz66).toBe(3_380);
  });

  it("die Anlage EÜR zeigt sie als Vorsteuer", () => {
    expect(euerZuordnung(kr, k.custom, "sonst", false, "VStAndere")).toBe("vorsteuer");
  });

  it("§ 13b lehnt einen eigenen Satz ab", () => {
    expect(() =>
      documentPosting(totals([{ rate: 780, base: 10_000, tax: 780 }]), "beratung", kr, "einzelunternehmen", "bank", true, undefined, 0, "eu"),
    ).toThrow(RangeError);
  });

  it("Aufteilung: je Position der Steuerschlüssel, die Vorsteuer zum eigenen Satz auf „Abziehbare Vorsteuer“", () => {
    const lines = documentSplitPosting(
      totals([{ rate: 780, base: 30_000, tax: 2_340 }]),
      [
        { category: "wareneinkauf", taxRate: 780, net: 25_000, tax: 1_950 },
        { category: "buero", taxRate: 780, net: 5_000, tax: 390 },
      ],
      kr,
      "einzelunternehmen",
      "bank",
    );
    expect(lines.filter((l) => l.account === k.custom)).toEqual([{ account: k.custom, debit: 2_340, credit: 0, taxCode: "VStAndere" }]);
    expect(lines.filter((l) => l.taxCode === "VStAndere" && l.account !== k.custom).reduce((s, l) => s + l.debit, 0)).toBe(30_000);
  });

  it("Skonto erhalten mindert die Vorsteuer auf demselben Konto", () => {
    // 2 % Skonto auf 269,50 €: 5,39 € weniger gezahlt, davon 0,39 € Vorsteuer
    const lines = documentWriteOffPosting(totals([{ rate: 780, base: 25_000, tax: 1_950 }]), -539, kr, true);
    expect(lines).toContainEqual({ account: k.custom, debit: 0, credit: 39, taxCode: "VStAndere" });
    expect(kennzahlenAusJournal(kr, "soll", [lines]).kz66).toBe(-39);
  });
});

// § 13b und Erwerb buchen nur 19 % und 7 % (document-posting.ts); auch für eine Leistung im 2. Halbjahr 2020 bleibt es wie vor
// #696 dabei, 16 % und 5 % dort sind #2171
describe("§ 13b und Erwerb: Vorgaben 19 % und 7 % unabhängig vom Tag der Leistung", () => {
  const rc = { date: "2020-11-10", averageTaxRateApplies: false, vorsteuerAbzug: true, reverseCharge: "eu", currency: "EUR", category: "beratung" };
  it("19 % im November 2020 ist bei § 13b kein eigener Satz", () => {
    expect(isCustomRate(1900, "2020-11-10", true)).toBe(false);
    expect(customRateProblem({ ...rc, rates: [1900, 700] })).toBeNull();
  });
  it("16 % lehnt § 13b ab, mit Meldung statt Abbruch beim Buchen", () => {
    expect(isCustomRate(1600, "2020-11-10", true)).toBe(true);
    expect(customRateProblem({ ...rc, rates: [1600] })).toBe("Bei § 13b und innergemeinschaftlichem Erwerb gelten nur der Regelsatz und der ermäßigte Satz.");
  });
  it("die Vorgaben bei § 13b sind 19 % und 7 %, auch 2020", () => {
    expect(taxRatesOn("2020-11-10", true).map((entry) => entry.rate)).toEqual([1900, 700]);
    expect(taxRatesOn("2026-11-20", true).map((entry) => entry.rate)).toEqual([1900, 700]);
  });
});

// Bestand (docs/entwicklung.md, „Neue Systemkonten“): Vor #696 waren SKR03 1570/1575/1568 und SKR04 1400/1405/1403 für
// Umbuchungen frei. Eine alte Zeile dort ohne den Schlüssel des neuen Kontos zählt weiter nicht als Vorsteuer, weder in
// Kz 66 noch in der EÜR; nur Buchungen mit VStAndere, VSt16 oder VSt5 tun es
describe.each(["SKR03", "SKR04"] as const)("neue Vorsteuerkonten und alte Umbuchungen %s", (kr) => {
  const konten = { custom: ACCOUNTS[kr].vorsteuer.custom, sechzehn: ACCOUNTS[kr].vorsteuer[1600], fuenf: ACCOUNTS[kr].vorsteuer[500] };
  const umbuchung = (account: string, taxCode: string | null) => [
    { account, debit: 5_000, credit: 0, taxCode },
    { account: ACCOUNTS[kr].bank, debit: 0, credit: 5_000, taxCode: null },
  ];
  it("eine alte Umbuchung ohne Schlüssel zählt nicht in Kz 66 und nicht als EÜR-Vorsteuer", () => {
    for (const account of Object.values(konten)) {
      expect(kennzahlenAusJournal(kr, "soll", [umbuchung(account, null) as never]).kz66 ?? 0).toBe(0);
      expect(euerZuordnung(kr, account, "sonst", false, null)).not.toBe("vorsteuer");
    }
  });
  it("mit dem Schlüssel des Kontos zählt sie", () => {
    expect(kennzahlenAusJournal(kr, "soll", [umbuchung(konten.custom, "VStAndere") as never]).kz66).toBe(5_000);
    expect(kennzahlenAusJournal(kr, "soll", [umbuchung(konten.sechzehn, "VSt16") as never]).kz66).toBe(5_000);
    expect(kennzahlenAusJournal(kr, "soll", [umbuchung(konten.fuenf, "VSt5") as never]).kz66).toBe(5_000);
    expect(euerZuordnung(kr, konten.custom, "sonst", false, "VStAndere")).toBe("vorsteuer");
  });
});
