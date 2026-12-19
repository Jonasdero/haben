import { describe, expect, it } from "vitest";
import { allocateSplitTax, documentSplitPosting, type DocumentSplitLine } from "./document-split.ts";
import { totalsFromTaxes } from "./invoice.ts";
import { VOLLER_ABZUG } from "./vorsteuerabzug.ts";
import type { Kontenrahmen } from "./posting.ts";

/*
 * Mehrere Betriebe mit verschiedenem Vorsteuerabzug (#484): Telefon zu 80,00 € netto und 15,20 € Steuer, je zur Hälfte
 * im Betrieb „PV“ (mit Abzug, KOST1 PV) und „Lehre“ (ohne Abzug, KOST1 LEHRE).
 */
const konten = {
  SKR03: { telefon: "4920", vorsteuer: "1576", verbindlichkeiten: "1600", entnahme: "1800" },
  SKR04: { telefon: "6805", vorsteuer: "1406", verbindlichkeiten: "3300", entnahme: "2100" },
} as const;

const pv = (net: number, vorsteuerAnteil: number | null = VOLLER_ABZUG): DocumentSplitLine => ({
  category: "telefon",
  taxRate: 1900,
  net,
  kost1: "PV",
  vorsteuerAnteil,
});
const lehre = (net: number, vorsteuerAnteil: number | null = 0): DocumentSplitLine => ({ ...pv(net, vorsteuerAnteil), kost1: "LEHRE" });

function buche(lines: DocumentSplitLine[], taxes: { base: number; tax: number }[], kr: Kontenrahmen, rest: unknown[] = []) {
  const amounts = taxes.map((t) => ({ taxRate: 1900, net: t.base, tax: t.tax }));
  const totals = totalsFromTaxes(taxes.map((t) => ({ rate: 1900, base: t.base, tax: t.tax })));
  return documentSplitPosting(totals, allocateSplitTax(lines, amounts), kr, "einzelunternehmen", "bank", ...(rest as []));
}

describe.each(["SKR03", "SKR04"] as const)("documentSplitPosting mit gemischtem Abzug (%s)", (kr) => {
  const k = konten[kr];

  it("zieht nur die Steuer der Position im Betrieb mit Abzug ab, die andere ist Aufwand", () => {
    const zeilen = buche([pv(4_000), lehre(4_000)], [{ base: 8_000, tax: 1_520 }], kr);
    expect(zeilen).toEqual([
      { account: k.telefon, debit: 4_000, credit: 0, taxCode: "VSt19", kost1: "PV" },
      { account: k.telefon, debit: 4_760, credit: 0, taxCode: "keineVSt", kost1: "LEHRE" },
      { account: k.vorsteuer, debit: 760, credit: 0, taxCode: "VSt19", kost1: "PV" },
      { account: k.verbindlichkeiten, debit: 0, credit: 9_520, taxCode: null },
    ]);
  });

  it("bucht dieselbe Summe, egal in welcher Reihenfolge die Positionen stehen", () => {
    const a = buche([pv(5_000), lehre(3_000)], [{ base: 8_000, tax: 1_520 }], kr);
    const b = buche([lehre(3_000), pv(5_000)], [{ base: 8_000, tax: 1_520 }], kr);
    const vorsteuer = (z: typeof a) => z.filter((l) => l.account === k.vorsteuer).reduce((s, l) => s + l.debit, 0);
    expect(vorsteuer(a)).toBe(950);
    expect(vorsteuer(b)).toBe(950);
  });

  it("lässt einen Satz mit Entnahme nur die betriebliche Steuer der Position mit Abzug abziehen", () => {
    // 10,00 € Entnahme trägt 1,90 € Steuer; der Betrieb mit Abzug 40,00 € netto, der ohne 40,00 € netto
    const lines: DocumentSplitLine[] = [pv(4_000), lehre(4_000), { category: "privatentnahme", taxRate: 1900, net: 1_000 }];
    const zeilen = buche(lines, [{ base: 9_000, tax: 1_710 }], kr);
    expect(zeilen.filter((l) => l.account === k.vorsteuer).reduce((s, l) => s + l.debit, 0)).toBe(760);
    expect(zeilen.filter((l) => l.account === k.entnahme).reduce((s, l) => s + l.debit, 0)).toBe(1_190);
    expect(zeilen.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("dreht bei einer Gutschrift die Seiten", () => {
    const zeilen = buche([pv(-4_000), lehre(-4_000)], [{ base: -8_000, tax: -1_520 }], kr);
    expect(zeilen.find((l) => l.account === k.vorsteuer)).toMatchObject({ debit: 0, credit: 760, kost1: "PV" });
    expect(zeilen.find((l) => l.account === k.telefon && l.taxCode === "keineVSt")).toMatchObject({ debit: 0, credit: 4_760, kost1: "LEHRE" });
    expect(zeilen.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("bucht bei einheitlichem Anteil wie ohne Angabe an den Positionen (bytegleich)", () => {
    const mit = buche([pv(4_000), { ...pv(4_000), kost1: "LEHRE" }], [{ base: 8_000, tax: 1_520 }], kr);
    const ohne = buche(
      [
        { category: "telefon", taxRate: 1900, net: 4_000, kost1: "PV" },
        { category: "telefon", taxRate: 1900, net: 4_000, kost1: "LEHRE" },
      ],
      [{ base: 8_000, tax: 1_520 }],
      kr,
    );
    expect(mit).toEqual(ohne);
  });

  it("nimmt für einen anderen Satz ohne gemischte Zeilen den Anteil am Satz", () => {
    const lines: DocumentSplitLine[] = [pv(4_000), lehre(4_000), { category: "telefon", taxRate: 700, net: 1_000, kost1: "PV", vorsteuerAnteil: 0 }];
    const amounts = [
      { taxRate: 1900, net: 8_000, tax: 1_520 },
      { taxRate: 700, net: 1_000, tax: 70 },
    ];
    const totals = totalsFromTaxes([
      { rate: 1900, base: 8_000, tax: 1_520, vorsteuerAnteil: null },
      { rate: 700, base: 1_000, tax: 70, vorsteuerAnteil: 0 },
    ]);
    const zeilen = documentSplitPosting(totals, allocateSplitTax(lines, amounts), kr, "einzelunternehmen", "bank");
    expect(zeilen.filter((l) => l.account === k.vorsteuer).map((l) => [l.taxCode, l.debit])).toEqual([["VSt19", 760]]);
  });

  it.each([
    { name: "§ 13b", rest: [true, "eu"] },
    { name: "geparkte Vorsteuer", rest: [true, null, false, true] },
    { name: "erstattet Bezahltes", rest: [true, null, true] },
  ])("lehnt gemischten Abzug bei $name ab", ({ rest }) => {
    const gutschrift = rest[2] === true;
    const vz = gutschrift ? -1 : 1;
    const lines = [pv(4_000 * vz), lehre(4_000 * vz)];
    const taxes = [{ base: 8_000 * vz, tax: 1_520 * vz }];
    expect(() => buche(lines, taxes, kr, rest)).toThrow(/teile den Beleg auf/);
  });

  it("lehnt andere Anteile als 0 und 100 % im selben Satz ab", () => {
    expect(() => buche([pv(4_000, 5_000), lehre(4_000)], [{ base: 8_000, tax: 1_520 }], kr)).toThrow(RangeError);
  });
});
