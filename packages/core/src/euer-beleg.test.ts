import { describe, expect, it } from "vitest";
import { allocateSplitTax } from "./document-split.ts";
import { documentEuer, journalDocumentEuerEffects } from "./euer-beleg.ts";
import { PRIVATENTNAHME } from "./kontenplan.ts";

/*
 * Wirkung eines Belegs in der EÜR, wie documentEuer sie ohne Zahlstand liefert: Reihenfolge der Aufwandszeilen,
 * Rundung der Bewirtung und Summen über die Kontierungszeilen.
 */

describe("documentEuer: Wirkung je Kontierungszeile", () => {
  it("mit Entnahmezeile: erst die übrigen Zeilen, dann die Bewirtung je Journalzeile zusammengefasst und zu 70 % gerundet", () => {
    const totals = { net: 11_002, tax: 2_090, gross: 13_092, taxes: [{ rate: 1900, base: 11_002, tax: 2_090 }] };
    const splits = allocateSplitTax(
      [
        { category: "bewirtung", taxRate: 1900, net: 3_501, account: "4651" },
        { category: "telefon", taxRate: 1900, net: 2_000 },
        { category: "bewirtung", taxRate: 1900, net: 2_000, account: "4652" },
        { category: "bewirtung", taxRate: 1900, net: 2_501, account: "4651" },
        { category: PRIVATENTNAHME, taxRate: 1900, net: 1_000 },
      ],
      [{ taxRate: 1900, net: totals.net, tax: totals.tax }],
    );
    const wirkung = documentEuer({ kind: "document", date: "2026-09-15", paid: totals.gross, totals, category: "bewirtung", splits }, totals.gross);
    // 4651: 35,01 € + 25,01 € = 60,02 €, davon 70 % = 42,01 € (je Zeile gerundet wären es 42,02 €); 4652: 14,00 € von
    // 20,00 €. Die nicht abziehbare Vorsteuer je Konto ist 0 und bleibt als eigene Journalzeile stehen.
    expect(wirkung).toEqual({
      expenses: [
        { category: "telefon", amount: 2_000 },
        { category: "bewirtung", amount: 4_201 },
        { category: "bewirtung", amount: 0 },
        { category: "bewirtung", amount: 1_400 },
        { category: "bewirtung", amount: 0 },
      ],
      vorsteuer: 1_900,
      bewirtungNichtAbziehbar: 1_801 + 600,
      geschenkeNichtAbziehbar: 0,
      privateUst: 0,
    });
  });

  it("ohne Entnahmezeile: Bewirtung je Zeile gerundet, Geschenke brutto, Anlage und Einfuhrumsatzsteuer ohne Aufwand", () => {
    const totals = {
      net: 10_000,
      tax: 1_330,
      gross: 11_330,
      taxes: [
        { rate: 1900, base: 7_000, tax: 1_330 },
        { rate: 0, base: 3_000, tax: 0 },
      ],
    };
    const splits = allocateSplitTax(
      [
        { category: "bewirtung", taxRate: 1900, net: 1_001 },
        { category: "software", taxRate: 1900, net: 2_000 },
        { category: "geschenkeNichtAbziehbar", taxRate: 1900, net: 1_000 },
        { category: "anlage", taxRate: 1900, net: 2_000 },
        { category: "einfuhrumsatzsteuer", taxRate: 1900, net: 999 },
        { category: "bewirtung", taxRate: 0, net: 3_000 },
      ],
      totals.taxes.map((r) => ({ taxRate: r.rate, net: r.base, tax: r.tax })),
    );
    const wirkung = documentEuer({ kind: "document", date: "2026-09-15", paid: totals.gross, totals, category: "software", splits }, totals.gross);
    expect(wirkung).toEqual({
      // 70 % von 10,01 € und von 30,00 €, in der Reihenfolge der Zeilen
      expenses: [
        { category: "bewirtung", amount: 701 },
        { category: "software", amount: 2_000 },
        { category: "bewirtung", amount: 2_100 },
      ],
      // Die Einfuhrumsatzsteuer zählt mit Netto und Steuer (9,99 € + 1,90 €)
      vorsteuer: 190 + 380 + 190 + 380 + 999 + 190,
      bewirtungNichtAbziehbar: 300 + 900,
      geschenkeNichtAbziehbar: 1_000,
      privateUst: 0,
    });
  });
});

describe("journalDocumentEuerEffects", () => {
  it("geparkte Vorsteuer ohne Eintrag für eine Zahlung: dort keine Vorsteuer, der Aufwand bleibt", () => {
    const zeilen = [
      { account: "4920", debit: 3_501, credit: 0, taxCode: "VSt19" },
      { account: "1576", debit: 665, credit: 0, taxCode: null },
      { account: "1800", debit: 1_785, credit: 0, taxCode: null },
    ];
    const events = [
      { id: "p1", paid: 2_975, reversesId: null },
      { id: "p2", paid: 2_976, reversesId: null },
    ];
    const effects = journalDocumentEuerEffects("SKR03", zeilen, -5_951, "sonst", events, new Map([["p1", 332]]));
    expect(effects.get("p1")).toMatchObject({ expenses: [{ category: "telefon", amount: 1_751 }], vorsteuer: 332 });
    expect(effects.get("p2")).toMatchObject({ expenses: [{ category: "telefon", amount: 1_750 }], vorsteuer: 0 });
  });
});
