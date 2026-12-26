import { describe, expect, it } from "vitest";
import { computeEuer } from "./euer.ts";
import {
  aufladungFehler,
  aufladungPosting,
  direktKategorienFuer,
  guthabenVerrechnungPosting,
  kategorieAnteil,
  kategorieArt,
  kategorieFehler,
  kategoriePosting,
  kategorieAnzeige,
  kategorienMitKonto,
  kategorieText,
  kategorieVorschlag,
  type KategorieAngabe,
} from "./direkt-kategorie.ts";

/*
 * Direkt buchen mit Kategorie und Steuersatz (Roadmap Platz 1, #324): ein Bankumsatz ohne Beleg auf eine Einnahme- oder
 * Ausgabekategorie. Beispiel aus dem Issue: Zahlung eines Privatkunden über 119,00 € mit 19 %, SKR03 8400.
 */

const balanced = (lines: { debit: number; credit: number }[]) => lines.reduce((s, l) => s + l.debit, 0) === lines.reduce((s, l) => s + l.credit, 0);

const erloese19: KategorieAngabe = { kategorie: "erloese", steuersatz: 1900 };

/*
 * Nicht steuerbare Einnahme (#1131): echter Schadenersatz ohne Leistungsaustausch (UStAE 1.3 Abs. 1), etwa die Erstattung
 * einer Plattform für verlorene Ware; Konto SKR03 2742, SKR04 4970 „Versicherungsentschädigungen und
 * Schadenersatzleistungen“ (DATEV-Kontenrahmen 2026), ohne Steuerschlüssel.
 */
const nichtSteuerbar: KategorieAngabe = { kategorie: "nichtSteuerbar", steuersatz: 0 };
const steuerfrei: KategorieAngabe = { kategorie: "steuerfrei", steuersatz: 0, exemption: { number: "14", letter: "a" } };

describe("kategorieFehler", () => {
  it("Einnahme mit 19 % oder 7 % ist buchbar, mit anderem Satz nicht", () => {
    expect(kategorieFehler(erloese19, false)).toBeNull();
    expect(kategorieFehler({ kategorie: "erloese", steuersatz: 700 }, false)).toBeNull();
    expect(kategorieFehler({ kategorie: "erloese", steuersatz: 1600 }, false)).toMatch(/19 % oder 7 %/);
    // Steuerfrei, Reverse Charge, Ausfuhr: nur mit Rechnung (Pflichtangaben, Zusammenfassende Meldung)
    expect(kategorieFehler({ kategorie: "erloese", steuersatz: 0 }, false)).toMatch(/Rechnung/);
  });

  it("Kleinunternehmer buchen Einnahmen ohne Umsatzsteuer (§ 19 UStG)", () => {
    expect(kategorieFehler({ kategorie: "erloese", steuersatz: 0 }, true)).toBeNull();
    expect(kategorieFehler(erloese19, true)).toMatch(/Kleinunternehmer/);
  });

  it("Ausgaben ohne Beleg haben keine Vorsteuer (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG)", () => {
    expect(kategorieFehler({ kategorie: "telefon", steuersatz: 0 }, false)).toBeNull();
    expect(kategorieFehler({ kategorie: "telefon", steuersatz: 1900 }, false)).toMatch(/Vorsteuer/);
  });

  it("Nicht steuerbare Einnahme und Karten-Cashback: für beide Profile nur ohne Steuersatz (#2374)", () => {
    for (const kategorie of ["nichtSteuerbar", "kartenCashback"] as const) {
      expect(kategorieFehler({ kategorie, steuersatz: 0 }, false)).toBeNull();
      expect(kategorieFehler({ kategorie, steuersatz: 1900 }, false)).toMatch(/keine Umsatzsteuer/);
      expect(kategorieFehler({ kategorie, steuersatz: 0 }, true)).toBeNull();
      expect(kategorieFehler({ kategorie, steuersatz: 1900 }, true)).toMatch(/keine Umsatzsteuer/);
    }
  });

  it("Steuerfreie Einnahme braucht die einschlägige Vorschrift und hat keine Umsatzsteuer (#1216)", () => {
    expect(kategorieFehler(steuerfrei, false)).toBeNull();
    expect(kategorieFehler(steuerfrei, true)).toBeNull();
    expect(kategorieFehler({ ...steuerfrei, exemption: undefined }, false)).toMatch(/Befreiungsvorschrift/);
    expect(kategorieFehler({ ...steuerfrei, exemption: { number: "1", letter: "a" } }, false)).toMatch(/Befreiungsvorschrift/);
    expect(kategorieFehler({ ...steuerfrei, steuersatz: 1900 }, false)).toMatch(/keine Umsatzsteuer/);
    expect(kategorieFehler({ ...steuerfrei, exemption: { number: "8", letter: "a" } }, false)).toMatch(/Hilfsumsatz/);
    expect(kategorieFehler({ ...steuerfrei, exemption: { number: "8", letter: "a" }, ancillary: false }, false)).toBeNull();
    expect(kategorieFehler({ ...steuerfrei, exemption: { number: "13", letter: "i" } }, false)).toMatch(/Befreiungsvorschrift/);
    expect(kategorieFehler({ ...steuerfrei, exemption: { number: "16", letter: "n" } }, false)).toBeNull();
  });

  it("lehnt Kategorien ab, die einen Beleg oder ein Verzeichnis brauchen, und unbekannte", () => {
    for (const kategorie of ["anlage", "hardware", "einfuhrumsatzsteuer", "bewirtung", "geschenke"]) {
      expect(kategorieFehler({ kategorie: kategorie as KategorieAngabe["kategorie"], steuersatz: 0 }, false)).toMatch(/Beleg/);
    }
    expect(kategorieFehler({ kategorie: "gibtsnicht" as KategorieAngabe["kategorie"], steuersatz: 0 }, false)).toMatch(/Kategorie/);
  });
});

describe("direktKategorienFuer", () => {
  it("Einnahmen und die Ausgabekategorien, die ohne Beleg gehen", () => {
    const keys = direktKategorienFuer().map((k) => k.value);
    expect(keys[0]).toBe("erloese");
    expect(keys[1]).toBe("nichtSteuerbar");
    expect(keys[2]).toBe("kartenCashback");
    expect(kategorieArt("nichtSteuerbar")).toBe("einnahme");
    expect(kategorieArt("kartenCashback")).toBe("einnahme");
    expect(keys).toContain("telefon");
    expect(keys).toContain("sonstiges");
    expect(keys).not.toContain("anlage");
    expect(keys).not.toContain("bewirtung");
    // Bankgebühren gibt es schon als eigene Art unter „Direkt buchen“
    expect(keys).not.toContain("geldverkehr");
    expect(kategorieArt("erloese")).toBe("einnahme");
    expect(kategorieArt("telefon")).toBe("ausgabe");
  });
});

describe("kategorieAnteil", () => {
  it("rechnet Netto und Steuer aus dem Bruttobetrag, ein Storno hebt sich genau auf", () => {
    expect(kategorieAnteil(erloese19, 119_00)).toEqual({ base: 100_00, tax: 19_00 });
    expect(kategorieAnteil({ kategorie: "erloese", steuersatz: 700 }, 10_70)).toEqual({ base: 10_00, tax: 70 });
    // 9,99 € zu 19 %: Steuer 1,60 €, Netto 8,39 €
    expect(kategorieAnteil(erloese19, 9_99)).toEqual({ base: 8_39, tax: 1_60 });
    expect(kategorieAnteil(erloese19, -9_99)).toEqual({ base: -8_39, tax: -1_60 });
    expect(kategorieAnteil({ kategorie: "erloese", steuersatz: 0 }, 50_00)).toEqual({ base: 50_00, tax: 0 });
    expect(kategorieAnteil({ kategorie: "telefon", steuersatz: 0 }, -35_70)).toEqual({ base: -35_70, tax: 0 });
    expect(kategorieAnteil(nichtSteuerbar, 12_50)).toEqual({ base: 12_50, tax: 0 });
    expect(kategorieAnteil({ kategorie: "kartenCashback", steuersatz: 0 }, 25)).toEqual({ base: 25, tax: 0 });
  });
});

describe("kategoriePosting", () => {
  it("Zahlung eines Privatkunden mit 19 %, SKR03: Bank an Erlöse und Umsatzsteuer (fällig, Ist wie Soll)", () => {
    const lines = kategoriePosting(erloese19, 119_00, "SKR03");
    expect(lines).toEqual([
      { account: "1200", debit: 119_00, credit: 0, taxCode: null },
      { account: "8400", debit: 0, credit: 100_00, taxCode: "USt19" },
      { account: "1776", debit: 0, credit: 19_00, taxCode: "USt19" },
    ]);
    expect(balanced(lines)).toBe(true);
  });

  it("SKR04 mit 7 %", () => {
    expect(kategoriePosting({ kategorie: "erloese", steuersatz: 700 }, 10_70, "SKR04")).toEqual([
      { account: "1800", debit: 10_70, credit: 0, taxCode: null },
      { account: "4300", debit: 0, credit: 10_00, taxCode: "USt7" },
      { account: "3801", debit: 0, credit: 70, taxCode: "USt7" },
    ]);
  });

  it("Erstattung an einen Privatkunden (Ausgang) dreht die Seiten und mindert die Umsatzsteuer", () => {
    expect(kategoriePosting(erloese19, -119_00, "SKR03")).toEqual([
      { account: "1200", debit: 0, credit: 119_00, taxCode: null },
      { account: "8400", debit: 100_00, credit: 0, taxCode: "USt19" },
      { account: "1776", debit: 19_00, credit: 0, taxCode: "USt19" },
    ]);
  });

  it("Kleinunternehmer: Erlöse nach § 19 UStG ohne Steuer", () => {
    expect(kategoriePosting({ kategorie: "erloese", steuersatz: 0 }, 50_00, "SKR03")).toEqual([
      { account: "1200", debit: 50_00, credit: 0, taxCode: null },
      { account: "8192", debit: 0, credit: 50_00, taxCode: "KU" },
    ]);
    expect(kategoriePosting({ kategorie: "erloese", steuersatz: 0 }, 50_00, "SKR04").map((l) => l.account)).toEqual(["1800", "4184"]);
  });

  it.each([
    ["SKR03", "1200", "8100"],
    ["SKR04", "1800", "4100"],
  ] as const)("%s: §-4-Umsatz auf Bank und steuerfreie Erlöse ohne Steuerzeile buchen", (rahmen, bank, erloese) => {
    expect(kategoriePosting(steuerfrei, 150_00, rahmen)).toEqual([
      { account: bank, debit: 150_00, credit: 0, taxCode: null },
      { account: erloese, debit: 0, credit: 150_00, taxCode: "Steuerfrei" },
    ]);
  });

  it("Ausgabe auf eine Kategorie: Aufwand brutto an Bank, ohne Vorsteuer", () => {
    expect(kategoriePosting({ kategorie: "telefon", steuersatz: 0 }, -35_70, "SKR03")).toEqual([
      { account: "1200", debit: 0, credit: 35_70, taxCode: null },
      { account: "4920", debit: 35_70, credit: 0, taxCode: "keineVSt" },
    ]);
    expect(kategoriePosting({ kategorie: "telefon", steuersatz: 0 }, -35_70, "SKR04").map((l) => l.account)).toEqual(["1800", "6805"]);
  });

  it("wirft bei einer Angabe, die nicht buchbar ist", () => {
    expect(() => kategoriePosting({ kategorie: "telefon", steuersatz: 1900 }, -119_00, "SKR03")).toThrow(/Vorsteuer/);
  });

  it("Nicht steuerbare Einnahme: Bank an 2742 (SKR03) bzw. 4970 (SKR04), ohne Steuerschlüssel; Rückforderung dreht die Seiten (#1131)", () => {
    expect(kategoriePosting(nichtSteuerbar, 12_50, "SKR03")).toEqual([
      { account: "1200", debit: 12_50, credit: 0, taxCode: null },
      { account: "2742", debit: 0, credit: 12_50, taxCode: null },
    ]);
    expect(kategoriePosting(nichtSteuerbar, 12_50, "SKR04")).toEqual([
      { account: "1800", debit: 12_50, credit: 0, taxCode: null },
      { account: "4970", debit: 0, credit: 12_50, taxCode: null },
    ]);
    expect(kategoriePosting(nichtSteuerbar, -4_20, "SKR03")).toEqual([
      { account: "1200", debit: 0, credit: 4_20, taxCode: null },
      { account: "2742", debit: 4_20, credit: 0, taxCode: null },
    ]);
  });

  it("Karten-Cashback: Bank an 8603 (SKR03) bzw. 4830 (SKR04), ohne Steuerschlüssel; Rückforderung dreht die Seiten (#2374)", () => {
    const cashback: KategorieAngabe = { kategorie: "kartenCashback", steuersatz: 0 };
    expect(kategoriePosting(cashback, 25, "SKR03")).toEqual([
      { account: "1200", debit: 25, credit: 0, taxCode: null },
      { account: "8603", debit: 0, credit: 25, taxCode: null },
    ]);
    expect(kategoriePosting(cashback, 25, "SKR04")).toEqual([
      { account: "1800", debit: 25, credit: 0, taxCode: null },
      { account: "4830", debit: 0, credit: 25, taxCode: null },
    ]);
    expect(kategoriePosting(cashback, -10, "SKR04")).toEqual([
      { account: "1800", debit: 0, credit: 10, taxCode: null },
      { account: "4830", debit: 10, credit: 0, taxCode: null },
    ]);
    expect(kategorieVorschlag(cashback, 25, "SKR03", 2026)).toEqual([
      { konto: "8603", kontoName: "Sonstige betriebliche Erträge", betrag: 25, steuer: "ohne" },
    ]);
    expect(kategorieVorschlag(cashback, 25, "SKR04", 2026)).toEqual([
      { konto: "4830", kontoName: "Sonstige betriebliche Erträge", betrag: 25, steuer: "ohne" },
    ]);
  });

  it("Nicht steuerbare Einnahme mit Steuersatz wirft", () => {
    expect(() => kategoriePosting({ kategorie: "nichtSteuerbar", steuersatz: 1900 }, 11_90, "SKR03")).toThrow(/keine Umsatzsteuer/);
    expect(() => kategoriePosting({ kategorie: "kartenCashback", steuersatz: 1900 }, 25, "SKR03")).toThrow(/keine Umsatzsteuer/);
  });
});

describe("kategorieText", () => {
  it("nennt Kategorie und Steuersatz", () => {
    expect(kategorieText(erloese19)).toBe("Erlöse 19 %");
    expect(kategorieText({ kategorie: "erloese", steuersatz: 0 })).toBe("Erlöse (Kleinunternehmer)");
    expect(kategorieText({ kategorie: "telefon", steuersatz: 0 })).toBe("Telefon");
    expect(kategorieText(nichtSteuerbar)).toBe("Nicht steuerbare Einnahme");
    expect(kategorieText({ kategorie: "kartenCashback", steuersatz: 0 })).toBe("Karten-Cashback");
  });
});

describe("EÜR", () => {
  it("Einnahme: netto als steuerpflichtige Betriebseinnahme, Steuer als vereinnahmte Umsatzsteuer; Storno hebt auf", () => {
    const euer = computeEuer(2026, [
      { kind: "kategorie", date: "2026-03-10", amount: 119_00, kategorie: "erloese", steuersatz: 1900, group: "a" },
      { kind: "kategorie", date: "2026-03-11", amount: 10_70, kategorie: "erloese", steuersatz: 700, group: "b" },
      { kind: "kategorie", date: "2026-04-01", amount: 50_00, kategorie: "erloese", steuersatz: 1900, group: "c" },
      { kind: "kategorie", date: "2026-04-01", amount: -50_00, kategorie: "erloese", steuersatz: 1900, group: "c" },
    ]);
    expect(euer.einnahmen.find((l) => l.key === "einnahmenSteuerpflichtig")?.amount).toBe(110_00);
    expect(euer.einnahmen.find((l) => l.key === "vereinnahmteUst")?.amount).toBe(19_70);
    expect(euer.monthly.einnahmen[2]).toBe(110_00);
    expect(euer.gewinn).toBe(129_70);
  });

  it("Kleinunternehmer: Einnahme ohne Umsatzsteuer", () => {
    const euer = computeEuer(2026, [{ kind: "kategorie", date: "2026-03-10", amount: 50_00, kategorie: "erloese", steuersatz: 0 }]);
    expect(euer.einnahmen.find((l) => l.key === "einnahmenKleinunternehmer")?.amount).toBe(50_00);
    expect(euer.einnahmen.find((l) => l.key === "vereinnahmteUst")?.amount).toBe(0);
  });

  it("Nicht steuerbare Einnahme: Zeile „Umsatzsteuerfreie und nicht steuerbare Betriebseinnahmen“, Rückforderung mindert (#1131)", () => {
    const euer = computeEuer(2026, [
      { kind: "kategorie", date: "2026-01-06", amount: 12_50, kategorie: "nichtSteuerbar", steuersatz: 0 },
      { kind: "kategorie", date: "2026-01-22", amount: -4_20, kategorie: "nichtSteuerbar", steuersatz: 0 },
    ]);
    expect(euer.einnahmen.find((l) => l.key === "einnahmenSteuerfrei")?.amount).toBe(8_30);
    // Die Zeile für Kleinunternehmer erscheint nur, wenn es solche Einnahmen gibt
    expect(euer.einnahmen.find((l) => l.key === "einnahmenKleinunternehmer")?.amount ?? 0).toBe(0);
    expect(euer.einnahmen.find((l) => l.key === "vereinnahmteUst")?.amount).toBe(0);
  });

  it("Karten-Cashback bei Regelbesteuerung in Zeile 16 (einnahmenSteuerfrei), bei Kleinunternehmer in Zeile 12 (#2374)", () => {
    const regel = computeEuer(2026, [
      { kind: "kategorie", date: "2026-01-06", amount: 25, kategorie: "kartenCashback", steuersatz: 0 },
      { kind: "kategorie", date: "2026-01-22", amount: -10, kategorie: "kartenCashback", steuersatz: 0 },
    ]);
    expect(regel.einnahmen.find((l) => l.key === "einnahmenSteuerfrei")?.amount).toBe(15);
    expect(regel.einnahmen.find((l) => l.key === "einnahmenKleinunternehmer")?.amount ?? 0).toBe(0);
    expect(regel.einnahmen.find((l) => l.key === "vereinnahmteUst")?.amount).toBe(0);
    const ku = computeEuer(2026, [{ kind: "kategorie", date: "2026-01-06", amount: 25, kategorie: "kartenCashback", steuersatz: 0 }], undefined, undefined, [
      true,
    ]);
    expect(ku.einnahmen.find((l) => l.key === "einnahmenKleinunternehmer")?.amount).toBe(25);
    expect(ku.einnahmen.find((l) => l.key === "einnahmenSteuerfrei")?.amount ?? 0).toBe(0);
  });

  it("Nicht steuerbare Einnahme in einem Monat als Kleinunternehmer: Zeile 12 wie im Journal (#1131)", () => {
    // Etwa die Aufhebung einer Buchung aus der Zeit mit Regelbesteuerung im Monat nach dem Wechsel (euerZuordnung mit KU)
    const kleinunternehmerMonate = [true];
    const euer = computeEuer(
      2026,
      [{ kind: "kategorie", date: "2026-01-06", amount: -12_50, kategorie: "nichtSteuerbar", steuersatz: 0 }],
      undefined,
      undefined,
      kleinunternehmerMonate,
    );
    expect(euer.einnahmen.find((l) => l.key === "einnahmenKleinunternehmer")?.amount).toBe(-12_50);
    expect(euer.einnahmen.find((l) => l.key === "einnahmenSteuerfrei")?.amount ?? 0).toBe(0);
  });

  it("Ausgabe: brutto auf der Zeile der Kategorie, ohne Vorsteuer; eine Erstattung mindert sie", () => {
    const euer = computeEuer(2026, [
      { kind: "kategorie", date: "2026-05-02", amount: -35_70, kategorie: "telefon", steuersatz: 0 },
      { kind: "kategorie", date: "2026-05-20", amount: 5_70, kategorie: "telefon", steuersatz: 0 },
    ]);
    expect(euer.ausgaben.find((l) => l.key === "ausgabe:telefon")?.amount).toBe(30_00);
    expect(euer.ausgaben.find((l) => l.key === "vorsteuer")?.amount).toBe(0);
    expect(euer.monthly.ausgaben[4]).toBe(30_00);
    expect(euer.gewinn).toBe(-30_00);
  });
});

describe("kategorieAnzeige (#1438)", () => {
  it("setzt bei Ausgaben die Nummer des Kontos in Klammern hinter die Bezeichnung, je Kontenrahmen", () => {
    expect(kategorieAnzeige({ kategorie: "telefon", steuersatz: 0 }, "SKR04")).toBe("Telefon (6805)");
    expect(kategorieAnzeige({ kategorie: "telefon", steuersatz: 0 }, "SKR03")).toBe("Telefon (4920)");
  });

  it("lässt Einnahmen ohne Nummer, ihr Erlöskonto hängt am Steuersatz", () => {
    expect(kategorieAnzeige(erloese19, "SKR03")).toBe("Erlöse 19 %");
    expect(kategorieAnzeige({ kategorie: "nichtSteuerbar", steuersatz: 0 }, "SKR04")).toBe("Nicht steuerbare Einnahme");
  });

  it("ändert den Buchungstext nicht: kategorieText bleibt bei der Bezeichnung", () => {
    expect(kategorieText({ kategorie: "telefon", steuersatz: 0 })).toBe("Telefon");
  });
});

describe("kategorienMitKonto (#1438)", () => {
  it("setzt die Nummer hinter die Ausgaben und lässt die Einnahmen, wie sie sind", () => {
    const liste = kategorienMitKonto(direktKategorienFuer(), "SKR04");
    expect(liste.find((k) => k.value === "telefon")?.label).toBe("Telefon (6805)");
    expect(liste.find((k) => k.value === "erloese")?.label).toBe("Erlöse");
    expect(liste.map((k) => k.value)).toEqual(direktKategorienFuer().map((k) => k.value));
  });
});

describe("kategorieVorschlag (#1440)", () => {
  it("zeigt Erlös und Umsatzsteuer mit Kontonummer und Steuerschlüssel, ohne die Bankzeile", () => {
    const zeilen = kategorieVorschlag({ kategorie: "erloese", steuersatz: 1900 }, 11900, "SKR03", 2026);
    expect(zeilen.map((z) => [z.konto, z.betrag, z.steuer])).toEqual([
      ["8400", 10000, "19 %"],
      ["1776", 1900, "19 %"],
    ]);
  });

  it("zeigt eine Ausgabe mit negativem Betrag und ohne Steuer", () => {
    const zeilen = kategorieVorschlag({ kategorie: "sonstiges", steuersatz: 0 }, -35, "SKR04", 2026);
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]?.betrag).toBe(-35);
    expect(zeilen[0]?.steuer).toBe("ohne");
    expect(zeilen[0]?.kontoName).not.toBe("");
  });

  // DATEV führt 8192 bzw. 4184 erst ab 2025 (#2043): Der Vorschlag nennt das Konto, auf dem die Buchung im Journal steht
  it.each([
    ["SKR03", "8195", "8192"],
    ["SKR04", "4185", "4184"],
  ] as const)("%s: Kleinunternehmererlöse für 2024 auf %s, für 2025 auf %s", (kr, bis2024, ab2025) => {
    const vorschlag = (jahr: number) =>
      kategorieVorschlag({ kategorie: "erloese", steuersatz: 0 }, 10_000, kr, jahr).map((z) => [z.konto, z.kontoName, z.betrag, z.steuer]);
    expect(vorschlag(2024)).toEqual([[bis2024, "Erlöse als Kleinunternehmer § 19 UStG", 10_000, "ohne"]]);
    expect(vorschlag(2025)).toEqual([[ab2025, "Erlöse als Kleinunternehmer § 19 UStG", 10_000, "ohne"]]);
  });
});

/*
 * Eigenes Aufwandskonto (#270): Im Bankabgleich ersetzt es nur die Kontonummer der Ausgabe. Betrag, fehlende Vorsteuer
 * und die EÜR-Zeile bleiben an der Kategorie, weil das Konto seine Elternkategorie erbt; der Buchungstext auch.
 */
const eigenesKonto = { id: "8f14e45f-ea0b-4c1a-9f0d-6c1a2b3d4e5f", account: "4985", parentCategory: "telefon", name: "Werkstattbedarf" };
const mitKonto: KategorieAngabe = { kategorie: "telefon", steuersatz: 0, ownAccount: eigenesKonto };

describe("eigenes Aufwandskonto (#270)", () => {
  it("bucht die Ausgabe auf seine Nummer, Betrag und Steuer wie ohne Konto, in beiden Kontenrahmen", () => {
    expect(kategoriePosting(mitKonto, -35_70, "SKR03")).toEqual([
      { account: "1200", debit: 0, credit: 35_70, taxCode: null },
      { account: "4985", debit: 35_70, credit: 0, taxCode: "keineVSt" },
    ]);
    expect(kategoriePosting(mitKonto, -35_70, "SKR04")).toEqual([
      { account: "1800", debit: 0, credit: 35_70, taxCode: null },
      { account: "4985", debit: 35_70, credit: 0, taxCode: "keineVSt" },
    ]);
    expect(kategorieFehler(mitKonto, false)).toBeNull();
    // Die Gegenrichtung (Erstattung) dreht die Seiten wie bei der Kategorie, nur die Kontonummer ist eine andere
    const ohne = kategoriePosting({ kategorie: "telefon", steuersatz: 0 }, 5_70, "SKR03");
    const mit = kategoriePosting(mitKonto, 5_70, "SKR03");
    expect(mit.map((l) => l.account)).toEqual(["1200", "4985"]);
    expect(mit.map((l) => [l.debit, l.credit, l.taxCode])).toEqual(ohne.map((l) => [l.debit, l.credit, l.taxCode]));
  });

  it("gibt es nur bei Ausgaben, nicht bei einer Einnahme", () => {
    const einnahme: KategorieAngabe = { ...erloese19, ownAccount: eigenesKonto };
    expect(kategorieFehler(einnahme, false)).toBe("Ein eigenes Aufwandskonto gibt es nur bei Ausgaben.");
    expect(() => kategoriePosting(einnahme, 119_00, "SKR03")).toThrow(/nur bei Ausgaben/);
  });

  it("weist ein eigenes Aufwandskonto auch bei einem gültigen steuerfreien Erlös ab", () => {
    const steuerfrei: KategorieAngabe = { kategorie: "steuerfrei", steuersatz: 0, exemption: { number: "14", letter: "a" } };
    expect(kategorieFehler(steuerfrei, false)).toBeNull();
    expect(kategorieFehler({ ...steuerfrei, ownAccount: eigenesKonto }, false)).toBe("Ein eigenes Aufwandskonto gibt es nur bei Ausgaben.");
  });

  it("steht in Anzeige und Buchungsvorschlag mit Nummer und Namen, der Buchungstext bleibt die Kategorie", () => {
    expect(kategorieAnzeige(mitKonto, "SKR03")).toBe("Werkstattbedarf (4985)");
    expect(kategorieVorschlag(mitKonto, -35_70, "SKR03", 2026)).toEqual([{ konto: "4985", kontoName: "Werkstattbedarf", betrag: -35_70, steuer: "ohne" }]);
    expect(kategorieText(mitKonto)).toBe("Telefon");
    // Ohne eigenes Konto bleibt alles wie bisher
    expect(kategorieAnzeige({ kategorie: "telefon", steuersatz: 0 }, "SKR03")).toBe("Telefon (4920)");
    expect(kategorieVorschlag({ kategorie: "telefon", steuersatz: 0 }, -35_70, "SKR03", 2026)).toEqual([
      { konto: "4920", kontoName: "Telefon", betrag: -35_70, steuer: "ohne" },
    ]);
  });

  it("trägt eine Aufladung nicht, auch nicht als aufgelöste Angabe", () => {
    expect(aufladungFehler(mitKonto)).toBe("Eine Aufladung bucht auf das Konto ihrer Kategorie; ein eigenes Aufwandskonto gibt es hier nicht.");
  });
});

/*
 * Verrechnung eines Belegs mit einer Aufladung (#1908): Verbindlichkeiten an das Aufwandskonto der Aufladung, brutto. Mit der
 * Aufladung zusammen bleibt auf jedem Aufwandskonto nichts stehen; den Aufwand trägt der Beleg.
 */
describe("guthabenVerrechnungPosting", () => {
  it.each([
    ["SKR03", "1600", "4920"],
    ["SKR04", "3300", "6805"],
  ] as const)("%s: Verbindlichkeiten an das Konto der Kategorie, die Gegenzeile umgekehrt", (kontenrahmen, verbindlichkeit, telefon) => {
    const zeilen = (amount: number) => guthabenVerrechnungPosting(amount, "telefon", kontenrahmen).map((l) => [l.account, l.debit, l.credit]);
    expect(zeilen(-30_00)).toEqual([
      [verbindlichkeit, 30_00, 0],
      [telefon, 0, 30_00],
    ]);
    expect(zeilen(30_00)).toEqual([
      [verbindlichkeit, 0, 30_00],
      [telefon, 30_00, 0],
    ]);
  });

  it("nimmt bei jeder Ausgabekategorie genau zurück, was die Aufladung gebucht hat", () => {
    const ausgaben = direktKategorienFuer().filter((k) => k.art === "ausgabe" && aufladungFehler({ kategorie: k.value, steuersatz: 0 }) === null);
    expect(ausgaben.length).toBeGreaterThan(10);
    for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
      for (const { value } of ausgaben) {
        const verrechnung = guthabenVerrechnungPosting(-119_01, value, kontenrahmen);
        expect(balanced(verrechnung), value).toBe(true);
        // In einer Buchung mit § 13b zählte eine Zeile mit keineVSt als nicht abziehbare Steuer und fehlte in der EÜR
        expect(
          verrechnung.map((l) => l.taxCode),
          value,
        ).toEqual([null, null]);
        const salden = new Map<string, number>();
        for (const l of [...aufladungPosting({ kategorie: value, steuersatz: 0 }, -119_01, kontenrahmen), ...verrechnung]) {
          salden.set(l.account, (salden.get(l.account) ?? 0) + l.debit - l.credit);
        }
        // Übrig bleibt nur die Bank an die Verbindlichkeit des Belegs
        expect(
          [...salden.values()].filter((s) => s !== 0).sort((a, b) => a - b),
          `${kontenrahmen} ${value}`,
        ).toEqual([-119_01, 119_01]);
      }
    }
  });
});
