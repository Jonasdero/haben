import { describe, expect, it } from "vitest";
import { kategoriePosting } from "./direkt-kategorie.ts";
import { allocateSplitTax, documentSplitPosting, type DocumentSplitLine } from "./document-split.ts";
import { totalsFromTaxes } from "./invoice.ts";
import { documentPosting, invoicePosting, PRIVATENTNAHME, type ExpenseCategory, type PostingLine } from "./posting.ts";
import type { SteuerDerKorrektur } from "./steuer-kost1.ts";

/*
 * KOST1 an Steuerzeilen bei der Entstehung (#484): Umsatzsteuer, Vorsteuer, § 13b, Erwerb und die Zwischenkonten tragen die
 * KOST1 ihrer Erlös- oder Aufwandszeile, nie KOST2. Ohne KOST bleibt jede Buchung wie vorher.
 */

const summeSeite = (lines: PostingLine[], accounts: readonly string[], seite: "debit" | "credit") =>
  lines.filter((l) => accounts.includes(l.account)).reduce((s, l) => s + l[seite], 0);

describe("invoicePosting: Umsatzsteuer je KOST1 der Erlöse", () => {
  const totals = totalsFromTaxes([
    { rate: 1900, base: 10_000, tax: 1_900 },
    { rate: 700, base: 5_000, tax: 350 },
  ]);
  const positionen = [
    { taxRate: 1900 as const, net: 6_000, kost1: "A", kost2: "X" },
    { taxRate: 1900 as const, net: 4_000, kost1: "B" },
    { taxRate: 700 as const, net: 5_000, kost1: "A" },
  ];

  it("SKR03 Soll: die Steuer je Satz geteilt, ein einzelner Teil bleibt eine Zeile, KOST2 nie an der Steuer", () => {
    const lines = invoicePosting(totals, "SKR03", "soll", "regulaer", false, positionen);
    expect(lines).toEqual([
      { account: "1400", debit: 17_250, credit: 0, taxCode: null },
      { account: "8400", debit: 0, credit: 6_000, taxCode: "USt19", kost1: "A", kost2: "X", euerGruppierung: 0 },
      { account: "8400", debit: 0, credit: 4_000, taxCode: "USt19", kost1: "B", euerGruppierung: 0 },
      { account: "1776", debit: 0, credit: 1_140, taxCode: "USt19", kost1: "A", euerGruppierung: 0 },
      { account: "1776", debit: 0, credit: 760, taxCode: "USt19", kost1: "B", euerGruppierung: 0 },
      { account: "8300", debit: 0, credit: 5_000, taxCode: "USt7", kost1: "A" },
      { account: "1771", debit: 0, credit: 350, taxCode: "USt7", kost1: "A" },
    ]);
  });

  it("SKR04 Ist: ‚Umsatzsteuer nicht fällig‘ trägt die KOST1 ebenso", () => {
    const lines = invoicePosting(totals, "SKR04", "ist", "regulaer", false, positionen);
    expect(lines.filter((l) => l.account === "3816" || l.account === "3811")).toEqual([
      { account: "3816", debit: 0, credit: 1_140, taxCode: "USt19", kost1: "A", euerGruppierung: 0 },
      { account: "3816", debit: 0, credit: 760, taxCode: "USt19", kost1: "B", euerGruppierung: 0 },
      { account: "3811", debit: 0, credit: 350, taxCode: "USt7", kost1: "A" },
    ]);
  });

  it("Summe je Konto und Steuerschlüssel bleibt die der Buchung ohne KOST", () => {
    for (const [kr, versteuerung, konten] of [
      ["SKR03", "soll", ["1776", "1771"]],
      ["SKR04", "ist", ["3816", "3811"]],
    ] as const) {
      const mit = invoicePosting(totals, kr, versteuerung, "regulaer", false, positionen);
      const ohne = invoicePosting(totals, kr, versteuerung);
      expect(summeSeite(mit, konten, "credit")).toBe(summeSeite(ohne, konten, "credit"));
      expect(mit.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    }
  });

  it("ungerade Beträge: die Steuer teilt sich ohne Rest, auch bei Storno (Vorzeichen gedreht)", () => {
    const krumm = totalsFromTaxes([{ rate: 1900, base: 3_335, tax: 634 }]);
    const teile = [
      { taxRate: 1900 as const, net: 1_111, kost1: "A" },
      { taxRate: 1900 as const, net: 2_224, kost1: "B" },
    ];
    const steuer = (l: PostingLine[]) => l.filter((z) => z.account === "1776");
    expect(steuer(invoicePosting(krumm, "SKR03", "soll", "regulaer", false, teile)).map((z) => [z.kost1, z.credit])).toEqual([
      ["A", 211],
      ["B", 423],
    ]);
    const storno = totalsFromTaxes([{ rate: 1900, base: -3_335, tax: -634 }]);
    const stornoTeile = teile.map((t) => ({ ...t, net: -t.net }));
    expect(steuer(invoicePosting(storno, "SKR03", "soll", "regulaer", false, stornoTeile)).map((z) => [z.kost1, z.debit])).toEqual([
      ["A", 211],
      ["B", 423],
    ]);
  });

  it("nur KOST2 oder keine Kostenstelle: eine Steuerzeile ohne Schlüssel kost1, bytegleich wie ohne Positionen", () => {
    const nurKost2 = [
      { taxRate: 1900 as const, net: 6_000, kost2: "X" },
      { taxRate: 1900 as const, net: 4_000, kost2: "Y" },
      { taxRate: 700 as const, net: 5_000 },
    ];
    const steuer = invoicePosting(totals, "SKR03", "soll", "regulaer", false, nurKost2).filter((l) => l.account === "1776" || l.account === "1771");
    expect(steuer).toEqual([
      { account: "1776", debit: 0, credit: 1_900, taxCode: "USt19" },
      { account: "1771", debit: 0, credit: 350, taxCode: "USt7" },
    ]);
    const ohnePositionen = [
      { taxRate: 1900 as const, net: 10_000 },
      { taxRate: 700 as const, net: 5_000 },
    ];
    for (const [kr, versteuerung] of [
      ["SKR03", "soll"],
      ["SKR04", "ist"],
    ] as const) {
      expect(JSON.stringify(invoicePosting(totals, kr, versteuerung, "regulaer", false, ohnePositionen))).toBe(
        JSON.stringify(invoicePosting(totals, kr, versteuerung)),
      );
    }
  });
});

describe("invoicePosting: Korrektur hängt Umsatz auf eine andere KOST1 um", () => {
  const totals = totalsFromTaxes([
    { rate: 1900, base: 0, tax: 0 },
    { rate: 700, base: -5_000, tax: -350 },
  ]);
  const positionen = [
    { taxRate: 1900 as const, net: -10_000 },
    { taxRate: 1900 as const, net: 10_000, kost1: "B" },
    { taxRate: 700 as const, net: -5_000, kost1: "A" },
  ];
  const steuer = (kr: "SKR03" | "SKR04", versteuerung: "ist" | "soll", vorgabe?: SteuerDerKorrektur) =>
    invoicePosting(totals, kr, versteuerung, "regulaer", false, positionen, undefined, vorgabe).filter((l) =>
      ["1776", "1771", "3816", "3811"].includes(l.account),
    );

  it.each([
    ["SKR03", "soll", "1776", "1771"],
    ["SKR04", "ist", "3816", "3811"],
  ] as const)("%s %s: je KOST1 eine Steuerzeile, auch wenn sie zusammen null sind", (kr, versteuerung, konto19, konto7) => {
    expect(steuer(kr, versteuerung, "jeErloes")).toEqual([
      { account: konto19, debit: 0, credit: 1_900, taxCode: "USt19", kost1: "B", euerGruppierung: 0 },
      { account: konto19, debit: 1_900, credit: 0, taxCode: "USt19", euerGruppierung: 0 },
      { account: konto7, debit: 350, credit: 0, taxCode: "USt7", kost1: "A" },
    ]);
  });

  it("eine Rechnung mit denselben Positionen bucht zu 19 % keine Steuer", () => {
    expect(steuer("SKR03", "soll").map((l) => l.account)).toEqual(["1771"]);
  });

  it("das Storno einer Korrektur bucht die vorgegebenen Teile, auch gegen den Erlös je KOST1", () => {
    const vorgabe: SteuerDerKorrektur = new Map([[700, [{ kost1: null, base: 0, tax: -350 }]]]);
    expect(steuer("SKR03", "soll", vorgabe)).toEqual([{ account: "1771", debit: 350, credit: 0, taxCode: "USt7" }]);
  });

  it("zu 0 % entsteht keine Steuerzeile", () => {
    const null0 = positionen.slice(0, 2).map((p) => ({ ...p, taxRate: 0 as const }));
    const lines = invoicePosting(totalsFromTaxes([{ rate: 0, base: 0, tax: 0 }]), "SKR03", "soll", "regulaer", false, null0, undefined, "jeErloes");
    expect(lines.map((l) => l.account)).toEqual(["8290", "8290"]);
  });
});

describe("documentPosting: die KOST1 der Kontierung an den Steuerzeilen", () => {
  const totals = totalsFromTaxes([{ rate: 1900, base: 10_000, tax: 1_900 }]);
  const kost = { kost1: "A", kost2: "X" };

  it("Vorsteuer (SKR03) und Vorsteuer geparkt (SKR04) tragen KOST1, der Aufwand beide", () => {
    const normal = documentPosting(totals, "software", "SKR03", "einzelunternehmen", "bank", true, undefined, 0, null, false, false, kost);
    expect(normal.find((l) => l.account === "1576")).toEqual({ account: "1576", debit: 1_900, credit: 0, taxCode: "VSt19", kost1: "A" });
    expect(normal.find((l) => l.account === "4964")).toMatchObject({ kost1: "A", kost2: "X" });
    expect(normal.find((l) => l.account === "1600")).toEqual({ account: "1600", debit: 0, credit: 11_900, taxCode: null });
    const geparkt = documentPosting(totals, "software", "SKR04", "einzelunternehmen", "bank", true, undefined, 0, null, false, true, kost);
    expect(geparkt.find((l) => l.account === "1434")).toEqual({ account: "1434", debit: 1_900, credit: 0, taxCode: "VSt19", kost1: "A" });
  });

  it("§ 13b (SKR03 und SKR04) und Erwerb: Umsatzsteuer und Vorsteuer daraus mit KOST1", () => {
    const rc = totalsFromTaxes([{ rate: 1900, base: 10_000, tax: 1_900 }]);
    const eu = documentPosting({ ...rc, gross: 10_000 }, "software", "SKR03", "einzelunternehmen", "bank", true, undefined, 0, "eu", false, false, kost);
    expect(eu.filter((l) => l.account === "1787" || l.account === "1577")).toEqual([
      { account: "1577", debit: 1_900, credit: 0, taxCode: "VSt13b", kost1: "A" },
      { account: "1787", debit: 0, credit: 1_900, taxCode: "RC13bEU", kost1: "A" },
    ]);
    const bau = documentPosting({ ...rc, gross: 10_000 }, "software", "SKR04", "einzelunternehmen", "bank", true, undefined, 0, "bau", false, false, kost);
    expect(bau.filter((l) => l.account === "3837" || l.account === "1407").map((l) => l.kost1)).toEqual(["A", "A"]);
    const ige = documentPosting(
      { ...rc, gross: 10_000 },
      "software",
      "SKR03",
      "einzelunternehmen",
      "bank",
      true,
      undefined,
      0,
      "ig_erwerb",
      false,
      false,
      kost,
    );
    expect(ige.filter((l) => l.account === "1574" || l.account === "1774")).toEqual([
      { account: "1574", debit: 1_900, credit: 0, taxCode: "VStIGE", kost1: "A" },
      { account: "1774", debit: 0, credit: 1_900, taxCode: "IGE19", kost1: "A" },
    ]);
  });

  it("§ 13b und Erwerb mit Privatanteil: die Entnahme trägt keine KOST, nur Aufwand und Steuerzeilen (Review #3380)", () => {
    const rc = { ...totalsFromTaxes([{ rate: 1900, base: 10_000, tax: 1_900 }]), gross: 10_000 };
    for (const [kontenrahmen, entnahme] of [
      ["SKR03", "1800"],
      ["SKR04", "2100"],
    ] as const) {
      for (const art of ["eu", "ig_erwerb"] as const) {
        const lines = documentPosting(rc, "software", kontenrahmen, "einzelunternehmen", "bank", true, undefined, 30, art, false, false, kost);
        // 30 % von 100,00 € netto mit Steuerschlüssel auf der Entnahme, dazu 30 % der Steuer ohne Schlüssel
        const privat = lines.filter((l) => l.account === entnahme);
        expect(privat.map((l) => l.debit).sort((x, y) => x - y)).toEqual([570, 3_000]);
        expect(privat.map((l) => [l.kost1 ?? null, l.kost2 ?? null])).toEqual([
          [null, null],
          [null, null],
        ]);
      }
    }
  });

  it("§ 13b geparkt: die Parkkonten tragen KOST1", () => {
    const rc = totalsFromTaxes([{ rate: 1900, base: 10_000, tax: 1_900 }]);
    const geparkt = documentPosting({ ...rc, gross: 10_000 }, "software", "SKR03", "einzelunternehmen", "bank", true, undefined, 0, "eu", false, true, kost);
    expect(geparkt.filter((l) => l.account === "1725" || l.account === "1548").map((l) => [l.account, l.kost1, l.kost2])).toEqual([
      ["1548", "A", undefined],
      ["1725", "A", undefined],
    ]);
  });

  it("Gutschrift: die gedrehten Seiten tragen KOST1 ebenso", () => {
    const gutschrift = totalsFromTaxes([{ rate: 1900, base: -10_000, tax: -1_900 }]);
    const lines = documentPosting(gutschrift, "software", "SKR03", "einzelunternehmen", "bank", true, undefined, 0, null, false, false, kost);
    expect(lines.find((l) => l.account === "1576")).toEqual({ account: "1576", debit: 0, credit: 1_900, taxCode: "VSt19", kost1: "A" });
  });

  it("ohne Kostenstelle bytegleich, auch mit nur KOST2 keine KOST1 an der Steuer", () => {
    const ohne = documentPosting(totals, "software", "SKR03", "einzelunternehmen", "bank");
    expect(ohne.find((l) => l.account === "1576")).toEqual({ account: "1576", debit: 1_900, credit: 0, taxCode: "VSt19" });
    const nurKost2 = documentPosting(totals, "software", "SKR03", "einzelunternehmen", "bank", true, undefined, 0, null, false, false, { kost2: "X" });
    expect(nurKost2.find((l) => l.account === "1576")).toEqual({ account: "1576", debit: 1_900, credit: 0, taxCode: "VSt19" });
  });
});

describe("documentSplitPosting: Steuerzeilen je KOST1 aus den Zeilen", () => {
  const amounts = [{ taxRate: 1900, net: 10_000, tax: 1_900 }];
  const totals = totalsFromTaxes([{ rate: 1900, base: 10_000, tax: 1_900 }]);
  const zeilen: DocumentSplitLine[] = [
    { category: "software", taxRate: 1900, net: 6_000, kost1: "A", kost2: "X" },
    { category: "buero", taxRate: 1900, net: 4_000, kost1: "B" },
  ];

  it("Vorsteuer je KOST1 aus der abziehbaren Steuer der Zeile; SKR03 und SKR04", () => {
    for (const [kr, konto] of [
      ["SKR03", "1576"],
      ["SKR04", "1406"],
    ] as const) {
      const lines = documentSplitPosting(totals, allocateSplitTax(zeilen, amounts), kr, "einzelunternehmen", "bank");
      expect(lines.filter((l) => l.account === konto)).toEqual([
        { account: konto, debit: 1_140, credit: 0, taxCode: "VSt19", kost1: "A", euerGruppierung: 0 },
        { account: konto, debit: 760, credit: 0, taxCode: "VSt19", kost1: "B", euerGruppierung: 0 },
      ]);
    }
  });

  it("mit Entnahme: die Entnahme trägt keine Vorsteuer, die Zeilen teilen nur die abziehbare", () => {
    const mitEntnahme: DocumentSplitLine[] = [
      { category: "software", taxRate: 1900, net: 4_000, kost1: "A" },
      { category: "buero", taxRate: 1900, net: 4_000, kost1: "B" },
      { category: PRIVATENTNAHME as ExpenseCategory, taxRate: 1900, net: 2_000, kost1: "A" },
    ];
    const lines = documentSplitPosting(totals, allocateSplitTax(mitEntnahme, amounts), "SKR03", "einzelunternehmen", "bank");
    const vorsteuer = lines.filter((l) => l.account === "1576");
    expect(vorsteuer.map((l) => [l.kost1, l.debit])).toEqual([
      ["A", 760],
      ["B", 760],
    ]);
    // abziehbar ist nur der betriebliche Teil: 1 900 − 380 Entnahme
    expect(summeSeite(lines, ["1576"], "debit")).toBe(1_520);
    expect(lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("§ 13b: Vorsteuer aus der abziehbaren, Umsatzsteuer aus der ganzen Steuer je KOST1; geparkt ebenso", () => {
    const rc = { ...totals, gross: 10_000 };
    const lines = documentSplitPosting(rc, allocateSplitTax(zeilen, amounts), "SKR03", "einzelunternehmen", "bank", true, "eu");
    expect(lines.filter((l) => l.account === "1577" || l.account === "1787").map((l) => [l.account, l.kost1, l.taxCode, l.debit || l.credit])).toEqual([
      ["1577", "A", "VSt13b", 1_140],
      ["1577", "B", "VSt13b", 760],
      ["1787", "A", "RC13bEU", 1_140],
      ["1787", "B", "RC13bEU", 760],
    ]);
    const geparkt = documentSplitPosting(rc, allocateSplitTax(zeilen, amounts), "SKR04", "einzelunternehmen", "bank", true, "eu", false, true);
    expect(geparkt.filter((l) => l.account === "1434" || l.account === "3865").map((l) => [l.account, l.kost1])).toEqual([
      ["1434", "A"],
      ["1434", "B"],
      ["3865", "A"],
      ["3865", "B"],
    ]);
  });

  it("§ 13b mit Entnahme: die selbst geschuldete Steuer enthält auch die der Entnahme", () => {
    const mitEntnahme: DocumentSplitLine[] = [
      { category: "software", taxRate: 1900, net: 8_000, kost1: "A" },
      { category: PRIVATENTNAHME as ExpenseCategory, taxRate: 1900, net: 2_000 },
    ];
    const lines = documentSplitPosting({ ...totals, gross: 10_000 }, allocateSplitTax(mitEntnahme, amounts), "SKR03", "einzelunternehmen", "bank", true, "eu");
    expect(lines.filter((l) => l.account === "1787").map((l) => [l.kost1 ?? null, l.credit])).toEqual([
      ["A", 1_520],
      [null, 380],
    ]);
    expect(lines.filter((l) => l.account === "1577").map((l) => [l.kost1, l.debit])).toEqual([["A", 1_520]]);
  });

  it("Gutschrift: negative Zeilen ergeben gedrehte Steuerzeilen je KOST1", () => {
    const g = totalsFromTaxes([{ rate: 1900, base: -10_000, tax: -1_900 }]);
    const gz = zeilen.map((z) => ({ ...z, net: -z.net }));
    const lines = documentSplitPosting(g, allocateSplitTax(gz, [{ taxRate: 1900, net: -10_000, tax: -1_900 }]), "SKR03", "einzelunternehmen", "bank");
    expect(lines.filter((l) => l.account === "1576").map((l) => [l.kost1, l.credit])).toEqual([
      ["A", 1_140],
      ["B", 760],
    ]);
  });

  it("ohne KOST1 eine Steuerzeile wie bisher, auch bei Kostenstellen nur in KOST2", () => {
    const ohne: DocumentSplitLine[] = zeilen.map(({ category, taxRate, net }) => ({ category, taxRate, net }));
    const nurKost2: DocumentSplitLine[] = ohne.map((z, i) => ({ ...z, kost2: i ? "Y" : "X" }));
    for (const eingabe of [ohne, nurKost2]) {
      const lines = documentSplitPosting(totals, allocateSplitTax(eingabe, amounts), "SKR03", "einzelunternehmen", "bank");
      expect(lines.filter((l) => l.account === "1576")).toEqual([{ account: "1576", debit: 1_900, credit: 0, taxCode: "VSt19" }]);
    }
  });
});

describe("kategoriePosting: die Umsatzsteuer trägt die KOST1 des Erlöses", () => {
  it.each([
    ["SKR03", "8400", "1776"],
    ["SKR04", "4400", "3806"],
  ] as const)("%s: KOST1 an Erlös und Steuer, KOST2 nur am Erlös", (kr, erloes, ust) => {
    const lines = kategoriePosting({ kategorie: "erloese", steuersatz: 1900 }, 11_900, kr, { kost1: "A", kost2: "X" });
    expect(lines.find((l) => l.account === erloes)).toMatchObject({ kost1: "A", kost2: "X" });
    expect(lines.find((l) => l.account === ust)).toEqual({ account: ust, debit: 0, credit: 1_900, taxCode: "USt19", kost1: "A" });
  });

  it("ohne KOST1 bleibt die Steuerzeile wie bisher", () => {
    const lines = kategoriePosting({ kategorie: "erloese", steuersatz: 1900 }, 11_900, "SKR03", { kost2: "X" });
    expect(lines.find((l) => l.account === "1776")).toEqual({ account: "1776", debit: 0, credit: 1_900, taxCode: "USt19" });
    expect(kategoriePosting({ kategorie: "erloese", steuersatz: 1900 }, 11_900, "SKR03").find((l) => l.account === "1776")).toEqual({
      account: "1776",
      debit: 0,
      credit: 1_900,
      taxCode: "USt19",
    });
  });
});
