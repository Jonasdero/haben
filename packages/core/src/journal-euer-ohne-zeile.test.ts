import { describe, expect, it } from "vitest";
import { form43Zeile } from "./bwa.ts";
import { euerErgebnis } from "./euer.ts";
import { euerAusZeilen, istEuerEinnahme, kontenOhneEuerZeile, leereEuerAusJournal, ohneEuerZeile, sonstigeNachKontoart } from "./journal-euer.ts";
import type { JournalZeile } from "./journal-kennzahlen.ts";
import { KAPG_STEUER_KONTEN } from "./koerperschaft.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, type Kontenrahmen } from "./posting.ts";
import { STEUER_KONTEN } from "./steuerzahlung.ts";

/*
 * Erfolgskonten ohne eigene Zeile der EÜR (#2650): Eine Kanzlei bucht im DATEV-Stapel auf Konten, die Haben selbst nie
 * bebucht. Bei GmbH und UG zählt die Übersicht nach Zahlung sie nach der Kontoart als sonstige Einnahmen bzw. Ausgaben; im
 * Einzelunternehmen und in der GbR lehnt der Import sie ab (ohneEuerZeile). Alle Beträge sind erfunden.
 */

const KONTENRAHMEN: Kontenrahmen[] = ["SKR03", "SKR04"];
/**
 * Konten ohne Zeile der EÜR im DATEV-Kontenrahmen 2026: SKR03 4127 „Geschäftsführergehälter“, 8600 „Sonstige Erlöse
 * betrieblich und regelmäßig“; SKR04 6827 „Abschluss- und Prüfungskosten“, 4830 „Sonstige betriebliche Erträge“
 */
const OHNE = { SKR03: { aufwand: "4127", ertrag: "8600" }, SKR04: { aufwand: "6827", ertrag: "4830" } } as const;

const zeile = (account: string, debit: number, credit: number): JournalZeile => ({ account, debit, credit, taxCode: null });
/** „soll an haben“ wie ein DATEV-Buchungssatz */
const satz = (soll: string, haben: string, betrag: number): JournalZeile[] => [zeile(soll, betrag, 0), zeile(haben, 0, betrag)];
/** Wirkung einer Buchung in der Übersicht nach Zahlung einer GmbH bzw. eines Einzelunternehmens */
const gmbh = (kr: Kontenrahmen, zeilen: JournalZeile[]) => euerAusZeilen(kr, zeilen, "sonst", leereEuerAusJournal(), false, true).zeilen;
const einzel = (kr: Kontenrahmen, zeilen: JournalZeile[]) => euerAusZeilen(kr, zeilen, "sonst", leereEuerAusJournal(), false).zeilen;

describe.each(KONTENRAHMEN)("GmbH und UG: Erfolgskonten ohne Zeile nach Kontoart (%s)", (kr) => {
  const a = ACCOUNTS[kr];
  const { aufwand, ertrag } = OHNE[kr];

  it("Aufwand ohne Zeile zählt als sonstige Ausgabe, im Einzelunternehmen wie bisher nicht", () => {
    expect(gmbh(kr, satz(aufwand, a.bank, 100_000))).toEqual({ sonstigeAusgaben: 100_000 });
    expect(einzel(kr, satz(aufwand, a.bank, 100_000))).toEqual({});
  });

  it("Ertrag ohne Zeile zählt als sonstige Einnahme", () => {
    expect(gmbh(kr, satz(a.bank, ertrag, 50_000))).toEqual({ sonstigeEinnahmen: 50_000 });
    expect(istEuerEinnahme("sonstigeEinnahmen")).toBe(true);
    expect(istEuerEinnahme("sonstigeAusgaben")).toBe(false);
  });

  it("Erstattung auf einem Aufwandskonto mindert die Ausgaben", () => {
    expect(gmbh(kr, satz(a.bank, aufwand, 10_000))).toEqual({ sonstigeAusgaben: -10_000 });
  });

  it("Konten mit eigener Zeile zählen wie bisher", () => {
    const software = EXPENSE_CATEGORIES.software[kr];
    expect(gmbh(kr, satz(software, a.bank, 20_000))).toEqual({ "ausgabe:software": 20_000 });
    expect(gmbh(kr, satz(a.bank, a.erloese[0], 30_000))).toEqual(einzel(kr, satz(a.bank, a.erloese[0], 30_000)));
  });

  it("Körperschaftsteuer und Solidaritätszuschlag zählen nicht, wie wenn Haben sie bucht", () => {
    const steuer = STEUER_KONTEN[kr];
    expect(sonstigeNachKontoart(kr, steuer.kst, 30_000)).toBeNull();
    expect(gmbh(kr, satz(steuer.kst, a.bank, 30_000))).toEqual({});
    expect(gmbh(kr, satz(steuer.soli, a.bank, 1_650))).toEqual({});
  });

  it("Bestandskonten und Ausbuchungen wirken nicht", () => {
    expect(gmbh(kr, satz(a.verbindlichkeiten, a.bank, 5_000))).toEqual({});
    // Skonto auf eine Forderung: in der Übersicht zählt nur die Zahlung
    expect(gmbh(kr, [zeile(a.bank, 9_700, 0), zeile(a.skontiGewaehrt, 300, 0), zeile(a.forderungen, 0, 10_000)])).toEqual({});
  });

  it("nennt für den Kontennachweis der BWA das Konto", () => {
    const summe = euerAusZeilen(kr, satz(aufwand, a.bank, 100_000), "sonst", leereEuerAusJournal(true), false, true);
    expect(summe.konten).toEqual([{ zeile: "sonstigeAusgaben", kontenrahmen: kr, konto: aufwand, betrag: 100_000 }]);
    expect(form43Zeile(kr, "sonstigeAusgaben")).toBe("verschiedeneKosten");
    expect(form43Zeile(kr, "sonstigeEinnahmen")).toBe("sonstigeErloese");
  });
});

/**
 * Gemischte Klassen (SKR03 2, SKR04 7): Einnahme oder Ausgabe nach dem GuV-Posten des Kontos im DATEV-Kontenrahmen 2026
 * (hgb.ts): SKR03 2700 „Sonstige Erträge“, 2300 „Sonstige Aufwendungen“; SKR04 7300 „Zinsen und ähnliche Aufwendungen“ unter „Sonstige Aufwendungen“;
 * SKR03 2146 und SKR04 7144 „Sonstige Aufwendungen oder Sonstige Erträge“ nach der Seite
 */
describe("GmbH und UG: gemischte Kontenklasse nach dem GuV-Posten", () => {
  it("2700 „Sonstige Erträge“ im Haben ist eine Einnahme", () => {
    expect(gmbh("SKR03", satz(ACCOUNTS.SKR03.bank, "2700", 5_000))).toEqual({ sonstigeEinnahmen: 5_000 });
  });

  it("eine Erstattung auf ein Aufwandskonto mindert die Ausgaben, wie in den Aufwandsklassen", () => {
    for (const [kr, konto] of [
      ["SKR03", "2300"],
      ["SKR04", "7300"],
    ] as const) {
      expect(ohneEuerZeile(kr, konto)).toBe(true);
      expect(gmbh(kr, satz(ACCOUNTS[kr].bank, konto, 3_000))).toEqual({ sonstigeAusgaben: -3_000 });
      expect(gmbh(kr, satz(konto, ACCOUNTS[kr].bank, 8_000))).toEqual({ sonstigeAusgaben: 8_000 });
    }
  });

  it("ein Konto mit zwei Posten zählt nach der Seite der Zeile", () => {
    for (const [kr, konto] of [
      ["SKR03", "2146"],
      ["SKR04", "7144"],
    ] as const) {
      expect(ohneEuerZeile(kr, konto)).toBe(true);
      expect(gmbh(kr, satz(ACCOUNTS[kr].bank, konto, 2_000))).toEqual({ sonstigeEinnahmen: 2_000 });
      expect(gmbh(kr, satz(konto, ACCOUNTS[kr].bank, 4_000))).toEqual({ sonstigeAusgaben: 4_000 });
    }
  });
});

describe.each(KONTENRAHMEN)("Erfolgskonten ohne Zeile der EÜR (%s)", (kr) => {
  const a = ACCOUNTS[kr];
  const { aufwand, ertrag } = OHNE[kr];

  it("erkennt Aufwand und Ertrag ohne Zeile, nicht Konten mit Zeile und Bestandskonten", () => {
    expect(ohneEuerZeile(kr, aufwand)).toBe(true);
    expect(ohneEuerZeile(kr, ertrag)).toBe(true);
    expect(ohneEuerZeile(kr, STEUER_KONTEN[kr].kst)).toBe(true);
    expect(ohneEuerZeile(kr, EXPENSE_CATEGORIES.software[kr])).toBe(false);
    expect(ohneEuerZeile(kr, a.erloese[1900])).toBe(false);
    expect(ohneEuerZeile(kr, a.bank)).toBe(false);
  });

  it("ein eigenes Konto hat die Zeile seiner Elternkategorie", () => {
    const eigenes = kr === "SKR03" ? "4999" : "6999";
    expect(ohneEuerZeile(kr, eigenes)).toBe(true);
    expect(ohneEuerZeile(kr, eigenes, new Map([[eigenes, "software"]]))).toBe(false);
  });

  it("je Buchung die Konten ohne Zeile, ohne eine Ausbuchung", () => {
    expect(kontenOhneEuerZeile(kr, [zeile(aufwand, 100_000, 0), zeile(a.bank, 0, 50_000), zeile(ertrag, 0, 50_000)])).toEqual([aufwand, ertrag]);
    expect(kontenOhneEuerZeile(kr, [...satz(aufwand, a.bank, 1_000), ...satz(aufwand, a.bank, 2_000)])).toEqual([aufwand]);
    expect(kontenOhneEuerZeile(kr, [zeile(a.bank, 9_700, 0), zeile(a.skontiGewaehrt, 300, 0), zeile(a.forderungen, 0, 10_000)])).toEqual([]);
    expect(kontenOhneEuerZeile(kr, satz(EXPENSE_CATEGORIES.software[kr], a.bank, 1_000))).toEqual([]);
  });
});

describe("Übersicht mit sonstigen Einnahmen und Ausgaben", () => {
  it("zeigt die Zeilen nur mit Betrag und zählt sie in die Summen", () => {
    const monate = { einnahmen: Array<number>(12).fill(0), ausgaben: Array<number>(12).fill(0) };
    const keine = { bewirtungNichtAbziehbar: 0, geschenkeNichtAbziehbar: 0, gewerbesteuerNichtAbziehbar: 0 };
    const ohne = euerErgebnis(2026, new Map(), monate, keine);
    expect([...ohne.einnahmen, ...ohne.ausgaben].map((l) => l.key)).not.toContain("sonstigeAusgaben");
    const mit = euerErgebnis(
      2026,
      new Map([
        ["sonstigeEinnahmen", 5_000],
        ["sonstigeAusgaben", 100_000],
      ]),
      monate,
      keine,
    );
    expect(mit.einnahmen.find((l) => l.key === "sonstigeEinnahmen")).toMatchObject({ label: "Sonstige Einnahmen", amount: 5_000 });
    expect(mit.ausgaben.find((l) => l.key === "sonstigeAusgaben")).toMatchObject({ label: "Sonstige Ausgaben", amount: 100_000 });
    expect({ einnahmen: mit.totalEinnahmen, ausgaben: mit.totalAusgaben, gewinn: mit.gewinn }).toEqual({
      einnahmen: 5_000,
      ausgaben: 100_000,
      gewinn: -95_000,
    });
  });
});

/**
 * Ergebnisverwendung nach dem Jahresergebnis (§ 158 AktG, § 275 Abs. 4 HGB), DATEV-Kontenrahmen 2026: SKR03 2496
 * „Einstellungen in die gesetzliche Rücklage“ (S. 16), 2870 „Vorabausschüttung“, 0846 „Gesetzliche Rücklage“; SKR04 7765
 * „Einstellungen in die gesetzliche Rücklage“, 7790 „Vorabausschüttung“, 2930 „Gesetzliche Rücklage“ (wie hgb.test.ts und
 * bwa-form01.test.ts). Sie verteilen das Ergebnis, sie sind weder Aufwand noch Ertrag.
 */
const VERWENDUNG = {
  SKR03: { einstellung: "2496", ruecklage: "0846", vorab: "2870" },
  SKR04: { einstellung: "7765", ruecklage: "2930", vorab: "7790" },
} as const;

describe.each(KONTENRAHMEN)("GmbH und UG: Die Verwendung des Ergebnisses ist keine Einnahme oder Ausgabe (%s)", (kr) => {
  const v = VERWENDUNG[kr];

  it("Einstellung in die gesetzliche Rücklage einer UG (§ 5a Abs. 3 GmbHG)", () => {
    expect(sonstigeNachKontoart(kr, v.einstellung, 25_000)).toBeNull();
    expect(gmbh(kr, satz(v.einstellung, v.ruecklage, 25_000))).toEqual({});
  });

  it("Vorabausschüttung an Bank", () => {
    expect(gmbh(kr, satz(v.vorab, ACCOUNTS[kr].bank, 40_000))).toEqual({});
  });
});

/**
 * Personenkonten (DATEV-Kontenrahmen 2026, S. 36; personenkonten.ts): 10000–69999 Debitoren, 70000–99999 Kreditoren. Sie
 * sind Forderungen bzw. Verbindlichkeiten; die erste Ziffer ist nicht die Kontenklasse (hgb.ts und bwa-form01.ts ordnen nur
 * vierstellige Konten zu).
 */
describe("Personenkonten sind keine Erfolgskonten ohne Zeile", () => {
  it("SKR03: Debitor 40001 und Kreditor 80001, SKR04: Kreditor 70001", () => {
    expect(ohneEuerZeile("SKR03", "40001")).toBe(false);
    expect(ohneEuerZeile("SKR03", "80001")).toBe(false);
    expect(ohneEuerZeile("SKR04", "70001")).toBe(false);
  });

  it("SKR04, GmbH: Eingangsrechnung auf Kreditor 70001 und ihre Zahlung zählen die Ausgabe einmal, ohne sonstige Einnahmen", () => {
    expect(gmbh("SKR04", satz(EXPENSE_CATEGORIES.software.SKR04, "70001", 20_000))).toEqual({ "ausgabe:software": 20_000 });
    expect(gmbh("SKR04", satz("70001", ACCOUNTS.SKR04.bank, 20_000))).toEqual({});
  });
});

/**
 * Steuern vom Einkommen und Ertrag, die Haben selbst nicht bucht (Review #2787). DATEV-Kontenrahmen, GuV-Posten „Steuern
 * vom Einkommen und Ertrag“: SKR03 (Art.-Nr. 11174, Ausgabe 2023-01-03, S. 12; bwa-kostenart.ts nennt für 2026 S. 14,
 * „2200 bis 2283“) 2218 „Ausländische Steuer auf im Inland steuerfreie DBA-Einkünfte“, 2219 „Anrechnung/Abzug
 * ausländische Quellensteuer“, 2250/2255 Aufwendungen bzw. Erträge aus der Zuführung und Auflösung von latenten Steuern,
 * 2260/2265 Zuführung zu bzw. Auflösung von Steuerrückstellungen für Steuerstundung (BStBK); SKR04 (Art.-Nr. 11175,
 * Ausgabe 2023-01-03, S. 27; 2026 „7600 bis 7649“) 7638, 7639, 7645/7649, 7646/7648. Sie zählen nach sonstigeNachKontoart
 * wie Körperschaftsteuer und Kapitalertragsteuer nicht („Keine für … die Steuern vom Einkommen und Ertrag“); BWA Form 01
 * zeigt sie unter „Steuern vom Einkommen und Ertrag“. Konto, Seite: Aufwand im Soll, Ertrag im Haben gegen die Bank.
 */
const ERTRAGSTEUERN: Record<Kontenrahmen, readonly (readonly [konto: string, seite: "aufwand" | "ertrag"])[]> = {
  SKR03: [
    ["2218", "aufwand"],
    ["2219", "aufwand"],
    ["2250", "aufwand"],
    ["2255", "ertrag"],
    ["2260", "aufwand"],
    ["2265", "ertrag"],
  ],
  SKR04: [
    ["7638", "aufwand"],
    ["7639", "aufwand"],
    ["7645", "aufwand"],
    ["7646", "aufwand"],
    ["7648", "ertrag"],
    ["7649", "ertrag"],
  ],
};

describe.each(KONTENRAHMEN)("GmbH und UG: weitere Steuern vom Einkommen und Ertrag zählen nicht (%s)", (kr) => {
  it("auch keins der Steuerkonten, die Haben bei GmbH und UG selbst bucht", () => {
    const k = KAPG_STEUER_KONTEN[kr];
    for (const konto of [...k.kst, ...k.soli, ...k.gewst, ...k.kstVorjahre, ...k.soliWeitere, ...k.kapest, ...k.gewstVorjahre])
      expect([konto, sonstigeNachKontoart(kr, konto, 1_500)]).toEqual([konto, null]);
  });

  it.each(ERTRAGSTEUERN[kr])("Konto %s (%s) ist keine sonstige Einnahme oder Ausgabe", (konto, seite) => {
    const bank = ACCOUNTS[kr].bank;
    const buchung = seite === "aufwand" ? satz(konto, bank, 1_500) : satz(bank, konto, 1_500);
    expect(sonstigeNachKontoart(kr, konto, seite === "aufwand" ? 1_500 : -1_500)).toBeNull();
    expect(gmbh(kr, buchung)).toEqual({});
  });
});

/**
 * Review #2787, Runde 2: Nur die Steuern vom Einkommen und Ertrag zählen nicht, die sonstigen Steuern sind Aufwand; Umsatzerlöse
 * sind Einnahmen. DATEV-Kontenrahmen 2026, GuV-Posten „Sonstige Steuern“: SKR03 (Art.-Nr. 11174) 2285 „Steuernachzahlungen
 * Vorjahre für sonstige Steuern“ (S. 14, gleich nach den Steuern vom Einkommen und Ertrag), 4340 „Sonstige Betriebssteuern“
 * (S. 23); SKR04 (Art.-Nr. 11175, S. 28) 7650 „Sonstige Betriebssteuern“ (gleich nach 7649), 7690 „Steuernachzahlungen Vorjahre
 * für sonstige Steuern“. GuV-Posten „Umsatzerlöse“: SKR03 8510 „Provisionsumsätze“ (S. 27), SKR04 4560 „Provisionsumsätze“ (S. 15).
 */
const SONSTIGE_STEUERN: Record<Kontenrahmen, readonly string[]> = { SKR03: ["2285", "4340"], SKR04: ["7650", "7690"] };
const PROVISIONEN: Record<Kontenrahmen, string> = { SKR03: "8510", SKR04: "4560" };

describe.each(KONTENRAHMEN)("GmbH und UG: sonstige Steuern und Umsatzerlöse ohne Zeile (%s)", (kr) => {
  const bank = ACCOUNTS[kr].bank;

  it.each(SONSTIGE_STEUERN[kr])("Konto %s (sonstige Steuern) ist eine sonstige Ausgabe", (konto) => {
    expect(ohneEuerZeile(kr, konto)).toBe(true);
    expect(gmbh(kr, satz(konto, bank, 1_200))).toEqual({ sonstigeAusgaben: 1_200 });
  });

  it("Provisionsumsätze (Umsatzerlöse) sind eine sonstige Einnahme", () => {
    const konto = PROVISIONEN[kr];
    expect(ohneEuerZeile(kr, konto)).toBe(true);
    expect(gmbh(kr, satz(bank, konto, 7_000))).toEqual({ sonstigeEinnahmen: 7_000 });
  });
});
