import { describe, expect, it } from "vitest";
import { totalsFromTaxes } from "./invoice.ts";
import {
  exchangeDifferencePosting,
  invoiceCashPaymentPosting,
  invoicePaymentPosting,
  invoicePosting,
  invoiceWriteOffPosting,
  ACCOUNTS,
  type Kontenrahmen,
  type PostingLine,
} from "./posting.ts";
import { paidTaxShares, settlementTaxShares, type TaxShare } from "./steueranteile.ts";
import { folgeKost1, kost1Negiert, type Kost1Betrag } from "./steuer-kost1.ts";
import { advanceReportingPosting } from "./anzahlung-bilanz.ts";
import { istSteuerkonto } from "./steuerkonten.ts";

/*
 * KOST1 an Folgebuchungen (#484, 2a-2): Zahlung, Kasse, Kursdifferenz, Skonto und Forderungsausfall teilen Steuer und
 * Bemessungsgrundlage nach den Erlösen der Rechnung. Der Saldo (Soll minus Haben) und die Bemessungsgrundlage je Konto und Schlüssel bleiben die der Buchung ohne KOST1;
 * bei gegenläufigen Teilen dürfen Soll und Haben einzeln wachsen.
 */

type Summe = [saldo: number, basis: number];
const aggregiere = (zeilen: readonly PostingLine[]) => {
  const summen = new Map<string, Summe>();
  for (const l of zeilen) {
    const s = summen.get(`${l.account}|${l.taxCode}`) ?? [0, 0];
    summen.set(`${l.account}|${l.taxCode}`, [s[0] + l.debit - l.credit, s[1] + (l.basis ?? 0)]);
  }
  return summen;
};
const je = (zeilen: readonly PostingLine[], konto: string, feld: "debit" | "credit") => {
  const m = new Map<string | null, number>();
  for (const l of zeilen.filter((z) => z.account === konto && z[feld] !== 0)) m.set(l.kost1 ?? null, (m.get(l.kost1 ?? null) ?? 0) + l[feld]);
  return m;
};

// 19 %: 6 000 € auf A, 4 000 € auf B; 7 %: 1 000 € auf A; 0 %: 500 € auf A und 500 € auf B
const totals = totalsFromTaxes([
  { rate: 1900, base: 10_000_00, tax: 1_900_00 },
  { rate: 700, base: 1_000_00, tax: 70_00 },
  { rate: 0, base: 1_000_00, tax: 0 },
]);
const gewichte = new Map<number, Kost1Betrag[]>([
  [
    1900,
    [
      { kost1: "A", betrag: 6_000_00 },
      { kost1: "B", betrag: 4_000_00 },
    ],
  ],
  [700, [{ kost1: "A", betrag: 1_000_00 }]],
  [
    0,
    [
      { kost1: "A", betrag: 500_00 },
      { kost1: "B", betrag: 500_00 },
    ],
  ],
]);

/** Drei Teilzahlungen über das ganze Brutto, wie die Aufrufer sie rechnen (Zuwachs des kumulierten Stands) */
function zahlungen(betraege: number[], kr: Kontenrahmen, mitKost: boolean) {
  const stand: TaxShare[] = [];
  const alle: PostingLine[][] = [];
  let erledigt = 0;
  for (const betrag of betraege) {
    const anteile = settlementTaxShares(totals, erledigt, stand, betrag);
    const kost1 = mitKost ? folgeKost1(gewichte, stand, anteile) : undefined;
    alle.push(invoicePaymentPosting(totals, betrag, kr, "ist", anteile, "regulaer", kost1));
    stand.push(...anteile);
    erledigt += betrag;
  }
  return alle;
}

describe.each(["SKR03", "SKR04"] as const)("Zahlung mit KOST1 (%s)", (kr) => {
  const gesamt = totals.gross;
  const ohne = (b: number[]) => zahlungen(b, kr, false).flat();
  const mit = (b: number[]) => zahlungen(b, kr, true).flat();

  it("Ist: Summe je Konto und Schlüssel wie ohne KOST1, auch mit 0-%-Anteil", () => {
    const teile = [3_333_33, 4_444_44, gesamt - 3_333_33 - 4_444_44];
    expect(aggregiere(mit(teile))).toEqual(aggregiere(ohne(teile)));
  });

  it("drei Teilzahlungen: danach steht UNF je KOST1 auf der Steuer der Rechnung, nicht mehr nicht fällig", () => {
    const rechnung = invoicePosting(totals, kr, "ist", "regulaer", false, [
      { taxRate: 1900, net: 6_000_00, kost1: "A" },
      { taxRate: 1900, net: 4_000_00, kost1: "B" },
      { taxRate: 700, net: 1_000_00, kost1: "A" },
      { taxRate: 0, net: 500_00, kost1: "A" },
      { taxRate: 0, net: 500_00, kost1: "B" },
    ]);
    const teile = [3_333_33, 4_444_44, gesamt - 3_333_33 - 4_444_44];
    const zeilen = [...rechnung, ...mit(teile)].filter((l) => istSteuerkonto(kr, l.account));
    // Je Konto und KOST1 ist die nicht fällige Steuer ausgeglichen: Rechnung (Haben) gegen Zahlungen (Soll)
    const unf = new Set<string>(Object.values(ACCOUNTS[kr].ustNichtFaellig));
    const saldo = new Map<string, number>();
    for (const l of zeilen.filter((z) => unf.has(z.account))) {
      const k = `${l.account}|${l.kost1 ?? ""}`;
      saldo.set(k, (saldo.get(k) ?? 0) + l.debit - l.credit);
    }
    expect(saldo.size).toBeGreaterThan(2);
    for (const [k, s] of saldo) expect(s, k).toBe(0);
  });

  it("zwei KOST1 am Satz: Teile mit KOST1 und euerGruppierung, einzelne Teile ohne Gruppierung", () => {
    const zeilen = invoicePaymentPosting(
      totals,
      gesamt,
      kr,
      "ist",
      paidTaxShares(totals, gesamt),
      "regulaer",
      folgeKost1(gewichte, [], paidTaxShares(totals, gesamt)),
    );
    const ust = zeilen.filter((l) => l.taxCode === "USt19");
    expect(ust.filter((l) => l.credit).map((l) => [l.kost1, l.credit, l.basis, l.euerGruppierung])).toEqual([
      ["A", 1_140_00, 6_000_00, 0],
      ["B", 760_00, 4_000_00, 0],
    ]);
    // 7 %: nur ein Teil, eine Zeile mit KOST1 ohne Gruppierung
    expect(zeilen.filter((l) => l.taxCode === "USt7" && l.credit).map((l) => [l.kost1, l.euerGruppierung])).toEqual([["A", undefined]]);
  });

  it("0 %: Forderungszeile trägt den Anteil ohne KOST1, je KOST1 eine Zeile ohne Betrag mit Bemessungsgrundlage", () => {
    const zeilen = invoicePaymentPosting(
      totals,
      gesamt,
      kr,
      "ist",
      paidTaxShares(totals, gesamt),
      "regulaer",
      folgeKost1(gewichte, [], paidTaxShares(totals, gesamt)),
    );
    const ust0 = zeilen.filter((l) => l.taxCode === "USt0");
    expect(ust0.map((l) => [l.kost1 ?? null, l.debit, l.credit, l.basis])).toEqual([
      [null, 0, gesamt, 0],
      ["A", 0, 0, 500_00],
      ["B", 0, 0, 500_00],
    ]);
  });

  it("0 % nur umgehängt: je KOST1 die Bemessungsgrundlage, ohne KOST1 keine Meldung", () => {
    const shares = [{ rate: 0, base: 0, tax: 0 }];
    const umgehaengt = new Map([
      [
        0,
        [
          { kost1: null, base: -100_00, tax: 0 },
          { kost1: "A", base: 100_00, tax: 0 },
        ],
      ],
    ]);
    const ust0 = (kost1?: typeof umgehaengt) => invoicePaymentPosting(totals, gesamt, kr, "ist", shares, "regulaer", kost1).filter((l) => l.taxCode === "USt0");
    expect(ust0(umgehaengt).map((l) => [l.kost1 ?? null, l.debit, l.credit, l.basis])).toEqual([
      [null, 0, gesamt, -100_00],
      ["A", 0, 0, 100_00],
    ]);
    expect(ust0()).toEqual([]);
  });

  it("Rücklastschrift: der Zuwachs rückwärts spiegelt die Zahlung je KOST1", () => {
    const betraege = [3_333_33, 4_444_44];
    const stand: TaxShare[] = [];
    const a1 = settlementTaxShares(totals, 0, stand, betraege[0]!);
    const k1 = folgeKost1(gewichte, stand, a1);
    stand.push(...a1);
    const a2 = settlementTaxShares(totals, betraege[0]!, stand, betraege[1]!);
    const k2 = folgeKost1(gewichte, stand, a2);
    stand.push(...a2);
    const zahlung2 = invoicePaymentPosting(totals, betraege[1]!, kr, "ist", a2, "regulaer", k2);
    // Rücklastschrift der zweiten Zahlung: negativer Betrag, Stand wie nach beiden Zahlungen
    const ruck = settlementTaxShares(totals, betraege[0]! + betraege[1]!, stand, -betraege[1]!);
    const rueck = invoicePaymentPosting(totals, -betraege[1]!, kr, "ist", ruck, "regulaer", folgeKost1(gewichte, stand, ruck));
    for (const konto of new Set(zahlung2.filter((l) => istSteuerkonto(kr, l.account)).map((l) => l.account))) {
      for (const feld of ["debit", "credit"] as const) {
        const gegen = feld === "debit" ? "credit" : "debit";
        expect(je(rueck, konto, gegen), `${konto} ${feld}`).toEqual(je(zahlung2, konto, feld));
      }
    }
    expect(k1.size).toBeGreaterThan(0);
  });

  it("Kasse bei Ist und Kursdifferenz tragen dieselben Teile", () => {
    const anteile = paidTaxShares(totals, gesamt);
    const kost1 = folgeKost1(gewichte, [], anteile);
    const kasse = invoiceCashPaymentPosting(totals, gesamt, kr, "ist", anteile, "regulaer", kost1);
    const bank = invoicePaymentPosting(totals, gesamt, kr, "ist", anteile, "regulaer", kost1);
    expect(kasse.map((l) => ({ ...l, account: "x" }))).toEqual(bank.map((l) => ({ ...l, account: "x" })));
    const kurs = exchangeDifferencePosting({ kind: "invoice", totals, versteuerung: "ist", shares: anteile, kost1 }, gesamt, kr);
    const ohneKost = exchangeDifferencePosting({ kind: "invoice", totals, versteuerung: "ist", shares: anteile }, gesamt, kr);
    expect(aggregiere(kurs)).toEqual(aggregiere(ohneKost));
    expect(kurs.some((l) => l.kost1 === "A" && istSteuerkonto(kr, l.account))).toBe(true);
  });

  it.each(["skonto", "forderungsausfall"] as const)("%s bei Soll: Steuer je KOST1, Erlösschmälerung ohne, Summen wie ohne", (kind) => {
    const anteile = paidTaxShares(totals, 1_000_00);
    const kost1 = folgeKost1(gewichte, [], anteile);
    const mitK = invoiceWriteOffPosting(kind, totals, 1_000_00, kr, "soll", "regulaer", anteile, kost1);
    const ohneK = invoiceWriteOffPosting(kind, totals, 1_000_00, kr, "soll", "regulaer", anteile);
    expect(aggregiere(mitK)).toEqual(aggregiere(ohneK));
    expect(mitK.filter((l) => l.kost1 === "A" && l.taxCode === "USt19").length).toBeGreaterThan(0);
    expect(mitK.filter((l) => l.kost2).length).toBe(0);
    expect(mitK.filter((l) => l.account === ACCOUNTS[kr][kind === "skonto" ? "skontiGewaehrt" : "forderungsverluste"] && l.kost1)).toEqual([]);
  });

  it("Anzahlung: Meldebasis je KOST1 mit derselben Summe", () => {
    const anteile = [{ rate: 0, base: 1_000_00, tax: 0 }];
    const kost1 = folgeKost1(gewichte, [], anteile);
    const mitK = advanceReportingPosting(anteile, kr, "ig_lieferung", kost1);
    expect(mitK.map((l) => [l.kost1 ?? null, l.basis])).toEqual([
      ["A", 500_00],
      ["B", 500_00],
    ]);
    expect(advanceReportingPosting(anteile, kr, "ig_lieferung").map((l) => l.basis)).toEqual([1_000_00]);
    expect(advanceReportingPosting(anteile, kr, "ig_lieferung", kost1Negiert(kost1)).length).toBe(1);
  });
});

describe("ohne KOST1 bytegleich", () => {
  it("fehlende, leere und KOST1-lose Teile buchen wie die Zahlung ohne Angabe", () => {
    const anteile = paidTaxShares(totals, 5_000_00);
    const alt = invoicePaymentPosting(totals, 5_000_00, "SKR04", "ist", anteile);
    const ohneKost = new Map([[1900, [{ kost1: null, base: anteile.find((s) => s.rate === 1900)!.base, tax: anteile.find((s) => s.rate === 1900)!.tax }]]]);
    expect(invoicePaymentPosting(totals, 5_000_00, "SKR04", "ist", anteile, "regulaer", new Map())).toEqual(alt);
    expect(invoicePaymentPosting(totals, 5_000_00, "SKR04", "ist", anteile, "regulaer", ohneKost)).toEqual(alt);
    expect(folgeKost1(new Map([[1900, [{ kost1: null, betrag: 5 }]]]), [], anteile).size).toBe(0);
  });

  it("Teile, die nicht auf den Anteil aufgehen, werden nicht verwendet", () => {
    const anteile = paidTaxShares(totals, 5_000_00);
    const falsch = new Map([[1900, [{ kost1: "A", base: 1, tax: 1 }]]]);
    expect(invoicePaymentPosting(totals, 5_000_00, "SKR04", "ist", anteile, "regulaer", falsch)).toEqual(
      invoicePaymentPosting(totals, 5_000_00, "SKR04", "ist", anteile),
    );
  });
});

/** mulberry32: kleiner deterministischer Zufallsgenerator */
function zufall(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.each(["SKR03", "SKR04"] as const)("erzeugte Zahlungsfolgen (%s)", (kr) => {
  it("Saldo und Bemessungsgrundlage je Konto und Schlüssel wie ohne KOST1, Umsatzsteuer nicht fällig je KOST1 nach voller Zahlung 0", () => {
    const next = zufall(kr === "SKR03" ? 71 : 72);
    const ganz = (von: number, bis: number) => von + Math.floor(next() * (bis - von + 1));
    for (let i = 0; i < 300; i++) {
      const saetze = [1900, 700, 0].filter(() => next() < 0.7);
      if (saetze.length === 0) saetze.push(1900);
      const gruppen = ["A", "B", "C", null].filter(() => next() < 0.6);
      if (gruppen.length === 0) gruppen.push("A");
      const rows = saetze.map((rate) => {
        const base = ganz(1, 3) === 1 ? ganz(1, 100) : ganz(100, 5_000_000);
        return { rate, base, tax: Math.round((base * rate) / 10_000) };
      });
      const t = totalsFromTaxes(rows);
      const gew = new Map<number, Kost1Betrag[]>(
        rows.map((r) => {
          // Erlöse je KOST1 summieren sich auf die Bemessungsgrundlage des Satzes
          let rest = r.base;
          const teile = gruppen.map((kost1, n) => {
            // Gelegentlich ein Nachlass (negativer Erlös) auf einer Gruppe; die letzte Gruppe gleicht auf die Bemessungsgrundlage aus
            const anteil = Math.floor(rest * next());
            const betrag = n === gruppen.length - 1 ? rest : next() < 0.25 ? -anteil : anteil;
            rest -= betrag;
            return { kost1, betrag };
          });
          return [r.rate, teile];
        }),
      );
      // Zahlungen in zufällige Teile, die zusammen das Brutto ergeben
      const betraege: number[] = [];
      let offen = t.gross;
      while (offen > 0) {
        const klein = next() < 0.3; // Cent-Beträge als Zwischenzahlung
        const b = ganz(0, 2) === 0 ? offen : klein ? Math.min(offen, ganz(1, 5)) : Math.max(1, Math.floor(offen * next()));
        betraege.push(b);
        offen -= b;
      }
      const fall = `${kr} #${i} ${JSON.stringify({ rows, betraege })}`;
      const rechnung = invoicePosting(
        t,
        kr,
        "ist",
        "regulaer",
        false,
        rows.flatMap((r) => (gew.get(r.rate) ?? []).map((g) => ({ taxRate: r.rate, net: g.betrag, kost1: g.kost1 }))),
      );
      const stand: TaxShare[] = [];
      let erledigt = 0;
      const mit: PostingLine[] = [];
      const ohne: PostingLine[] = [];
      for (const b of betraege) {
        const anteile = settlementTaxShares(t, erledigt, stand, b);
        ohne.push(...invoicePaymentPosting(t, b, kr, "ist", anteile, "regulaer"));
        const kost1 = folgeKost1(gew, stand, anteile);
        mit.push(...invoicePaymentPosting(t, b, kr, "ist", anteile, "regulaer", kost1));
        stand.push(...anteile);
        erledigt += b;
      }
      expect(aggregiere(mit), fall).toEqual(aggregiere(ohne));
      const unf = new Set<string>(Object.values(ACCOUNTS[kr].ustNichtFaellig));
      const saldo = new Map<string, number>();
      for (const l of [...rechnung, ...mit].filter((z) => unf.has(z.account))) {
        const k = `${l.account}|${l.kost1 ?? ""}`;
        saldo.set(k, (saldo.get(k) ?? 0) + l.debit - l.credit);
      }
      for (const [k, s] of saldo) expect(s, `${fall} ${k}`).toBe(0);
    }
  });
});
