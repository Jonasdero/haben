import { describe, expect, it } from "vitest";
import { bemessungNachSteuerteilen, kennzahlenAusJournal, kennzahlenAusJournalJeGruppe, type JournalZeile } from "./journal-kennzahlen.ts";
import { ACCOUNTS, invoiceWriteOffPosting, type Kontenrahmen } from "./posting.ts";

/*
 * Bemessung von Skonto und Forderungsausfall je KOST1 (#484): Die Erlösschmälerung trägt keine KOST1, ihre Steuerzeilen schon.
 */

const summe = (zeilen: readonly JournalZeile[], feld: "debit" | "credit" | "basis") => zeilen.reduce((s, z) => s + (z[feld] ?? 0), 0);

describe.each(["SKR03", "SKR04"] as Kontenrahmen[])("bemessungNachSteuerteilen (%s)", (kr) => {
  const a = ACCOUNTS[kr];
  const ausfall = (steuer: { kost1: string | null; betrag: number }[], netto: number, extra: Partial<JournalZeile> = {}): JournalZeile[] => [
    { account: a.forderungen, debit: 0, credit: netto + steuer.reduce((s, t) => s + t.betrag, 0), taxCode: null },
    { account: a.forderungsverluste, debit: netto, credit: 0, taxCode: "USt19", ...extra },
    ...steuer.map((t) => ({ account: a.ust[1900], debit: t.betrag, credit: 0, taxCode: "USt19" as const, kost1: t.kost1 })),
  ];

  it("teilt die Erlösschmälerung im Verhältnis der Steuer je KOST1; die Teile ergeben genau die Zeile", () => {
    const teile = bemessungNachSteuerteilen(
      kr,
      ausfall(
        [
          { kost1: "A", betrag: 1_900 },
          { kost1: "B", betrag: 3_800 },
        ],
        30_001,
      ),
    );
    const zeilen = teile.filter((z) => z.account === a.forderungsverluste);
    expect(zeilen.map((z) => [z.kost1, z.debit])).toEqual([
      ["A", 10_000],
      ["B", 20_001],
    ]);
    expect(summe(zeilen, "debit")).toBe(30_001);
    expect(teile).toHaveLength(2 + 2 + 1);
  });

  it("ohne Steuerzeile teilt die Zeile nach den Erlösen der Rechnung je KOST1; die Teile ergeben genau die Zeile", () => {
    const skonto: JournalZeile[] = [
      { account: a.forderungen, debit: 0, credit: 10_001, taxCode: null },
      { account: a.forderungsverluste, debit: 10_001, credit: 0, taxCode: "USt0", basis: 10_001 },
    ];
    const erloese = [
      { kost1: "A", betrag: 30_000 },
      { kost1: "B", betrag: 20_000 },
      { kost1: "A", betrag: 10_000 },
    ];
    const zeilen = bemessungNachSteuerteilen(kr, skonto, erloese).filter((z) => z.account === a.forderungsverluste);
    expect(zeilen.map((z) => [z.kost1, z.debit, z.basis])).toEqual([
      ["A", 6_667, 6_667],
      ["B", 3_334, 3_334],
    ]);
    expect(summe(zeilen, "debit")).toBe(10_001);
    // Ohne Erlöse (Buchung ohne Rechnung, Rechnung ohne KOST1) bleibt die Zeile
    expect(bemessungNachSteuerteilen(kr, skonto)).toEqual(skonto);
  });

  it("ein Steueranteil ohne KOST1 zählt als Gruppe null mit", () => {
    const zeilen = bemessungNachSteuerteilen(
      kr,
      ausfall(
        [
          { kost1: "A", betrag: 1_900 },
          { kost1: null, betrag: 1_900 },
        ],
        20_000,
      ),
    ).filter((z) => z.account === a.forderungsverluste);
    expect(zeilen.map((z) => [z.kost1 ?? null, z.debit]).sort()).toEqual([
      [null, 10_000],
      ["A", 10_000],
    ]);
  });

  it("rundet je Teil und behält die Summe, auch bei der Bemessungsgrundlage `basis`", () => {
    const zeilen = bemessungNachSteuerteilen(
      kr,
      ausfall(
        [
          { kost1: "A", betrag: 100 },
          { kost1: "B", betrag: 100 },
          { kost1: "C", betrag: 100 },
        ],
        1_000,
        { basis: -1_000 },
      ),
    ).filter((z) => z.account === a.forderungsverluste);
    expect(zeilen.map((z) => z.debit)).toEqual([333, 334, 333]);
    expect(summe(zeilen, "debit")).toBe(1_000);
    expect(summe(zeilen, "basis")).toBe(-1_000);
  });

  it("lässt Zeilen mit eigener KOST1 unberührt", () => {
    const zeilen = ausfall(
      [
        { kost1: "A", betrag: 1_900 },
        { kost1: "B", betrag: 1_900 },
      ],
      20_000,
      { kost1: "C" },
    );
    expect(bemessungNachSteuerteilen(kr, zeilen)).toEqual(zeilen);
  });

  it("lässt Zeilen ohne Steuerzeile desselben Schlüssels unberührt", () => {
    const zeilen = ausfall([{ kost1: "A", betrag: 700 }], 10_000).map((z) => (z.account === a.ust[1900] ? { ...z, taxCode: "USt7" as const } : z));
    expect(bemessungNachSteuerteilen(kr, zeilen)).toEqual(zeilen);
  });

  it("verändert die Kennzahlen insgesamt nicht, verschiebt sie aber in die Gruppen der Steuer", () => {
    const zeilen = ausfall(
      [
        { kost1: "A", betrag: 1_900 },
        { kost1: "B", betrag: 3_800 },
      ],
      30_001,
    );
    const geteilt = bemessungNachSteuerteilen(kr, zeilen);
    expect(kennzahlenAusJournal(kr, "soll", [geteilt])).toEqual(kennzahlenAusJournal(kr, "soll", [zeilen]));
    const gruppen = kennzahlenAusJournalJeGruppe(kr, "soll", [geteilt], (z) => z.kost1 ?? null);
    expect([...gruppen.keys()].sort()).toEqual(["A", "B"]);
    expect(gruppen.get("A")).toMatchObject({ kz81: -10_000, kz50: 10_000, tax81: -1_900 });
  });
  it("teilt nichts, wenn eine Bemessungszeile desselben Schlüssels eine KOST1 trägt: die Zeile ohne KOST1 bleibt in Gruppe null", () => {
    const erloes = (netto: number, kost1: string | null): JournalZeile[] => [
      { account: a.erloese[1900], debit: 0, credit: netto, taxCode: "USt19", kost1 },
      { account: a.ust[1900], debit: 0, credit: netto * 0.19, taxCode: "USt19", kost1 },
    ];
    const zeilen: JournalZeile[] = [
      { account: a.forderungen, debit: 35_700, credit: 0, taxCode: null },
      ...erloes(10_000, "A"),
      ...erloes(10_000, "B"),
      ...erloes(10_000, null),
    ];
    expect(bemessungNachSteuerteilen(kr, zeilen)).toEqual(zeilen);
    const gruppen = kennzahlenAusJournalJeGruppe(kr, "soll", [zeilen], (z) => z.kost1 ?? null);
    expect(gruppen.get(null)).toMatchObject({ kz81: 10_000, tax81: 1_900 });
  });
});

/*
 * Forderungsausfall auf eine Rechnung mit einer gegenläufigen Position auf eigener
 * KOST1 (Gutschriftzeile, wie in #3397 „Gegenläufige Teile“). Die Steuerzeilen stehen auf beiden Seiten des Kontos; die
 * Bemessung je KOST1 muss dasselbe Vorzeichen wie ihre Steuer haben: A mindert Kz 81 um 100 €, B erhöht sie um 20 €.
 * Erwartung von Hand aus den Teilen, nicht aus dem Code.
 */
describe.each(["SKR03", "SKR04"] as Kontenrahmen[])("bemessungNachSteuerteilen mit gegenläufiger KOST1 (%s)", (kr) => {
  it("Forderungsausfall: Bemessung je KOST1 folgt dem Vorzeichen ihrer Steuer", () => {
    const kost1 = new Map([
      [
        1900,
        [
          { kost1: "A", base: 10_000, tax: 1_900 },
          { kost1: "B", base: -2_000, tax: -380 },
        ],
      ],
    ]);
    const zeilen: JournalZeile[] = invoiceWriteOffPosting(
      "forderungsausfall",
      undefined as never,
      9_520,
      kr,
      "soll",
      "regulaer",
      [{ rate: 1900, base: 8_000, tax: 1_520 }],
      kost1,
    );
    const gruppen = kennzahlenAusJournalJeGruppe(kr, "soll", [bemessungNachSteuerteilen(kr, zeilen)], (z) => z.kost1 ?? null);
    expect(gruppen.get("A")).toMatchObject({ kz81: -10_000, tax81: -1_900 });
    expect(gruppen.get("B")).toMatchObject({ kz81: 2_000, tax81: 380 });
  });

  it("rundet mit negativem Gewicht je Teil und behält die Summe", () => {
    const zeilen = [
      { account: ACCOUNTS[kr].forderungsverluste, debit: 1_001, credit: 0, taxCode: "USt19" as const },
      { account: ACCOUNTS[kr].ust[1900], debit: 300, credit: 0, taxCode: "USt19" as const, kost1: "A" },
      { account: ACCOUNTS[kr].ust[1900], debit: 0, credit: 100, taxCode: "USt19" as const, kost1: "B" },
    ];
    const teile = bemessungNachSteuerteilen(kr, zeilen).filter((z) => z.account === ACCOUNTS[kr].forderungsverluste);
    expect(teile.map((z) => [z.kost1, z.debit])).toEqual([
      ["A", 1_502],
      ["B", -501],
    ]);
    expect(summe(teile, "debit")).toBe(1_001);
  });

  it("lässt die Zeile unverändert, wenn die Gewichte zusammen 0 ergeben", () => {
    const zeilen = [
      { account: ACCOUNTS[kr].forderungsverluste, debit: 1_000, credit: 0, taxCode: "USt19" as const },
      { account: ACCOUNTS[kr].ust[1900], debit: 190, credit: 0, taxCode: "USt19" as const, kost1: "A" },
      { account: ACCOUNTS[kr].ust[1900], debit: 0, credit: 190, taxCode: "USt19" as const, kost1: "B" },
    ];
    expect(bemessungNachSteuerteilen(kr, zeilen)).toEqual(zeilen);
  });
});
