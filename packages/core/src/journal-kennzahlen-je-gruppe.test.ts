import { describe, expect, it } from "vitest";
import { kategoriePosting } from "./direkt-kategorie.ts";
import { totalsFromTaxes, type InvoiceTotals } from "./invoice.ts";
import { JOURNAL_KENNZAHLEN, kennzahlenAusJournal, kennzahlenAusJournalJeGruppe, type JournalKennzahlen, type JournalZeile } from "./journal-kennzahlen.ts";
import { roundHalfAwayFromZero, type BasisPoints } from "./money.ts";
import { ACCOUNTS, invoicePaymentPosting, invoicePosting, type Kontenrahmen, type PostingLine, type Versteuerung } from "./posting.ts";
import { nachKost1, type Kost1JeSatz } from "./steuer-kost1.ts";

/*
 * Kennzahlen je Gruppe (#484, Stufe 2a-3): Die Summe über alle Gruppen ist `kennzahlenAusJournal`, je Kennzahl, weil dieselbe
 * Schleife beide rechnet. Die Buchungen kommen aus den Funktionen, mit denen Haben bucht; die KOST1 an den Zeilen ist die Gruppe.
 */

const KONTENRAHMEN: Kontenrahmen[] = ["SKR03", "SKR04"];
const VERSTEUERUNG: Versteuerung[] = ["ist", "soll"];

const jeKost1 = (z: JournalZeile) => z.kost1 ?? null;
const ohneNull = (k: JournalKennzahlen) => Object.fromEntries(Object.entries(k).filter(([, v]) => v !== 0));

function summeDerGruppen(gruppen: ReadonlyMap<unknown, JournalKennzahlen>): JournalKennzahlen {
  const summe = Object.fromEntries(JOURNAL_KENNZAHLEN.map((f) => [f, 0])) as JournalKennzahlen;
  for (const k of gruppen.values()) for (const f of JOURNAL_KENNZAHLEN) summe[f] += k[f];
  return summe;
}

function pruefeSumme(kr: Kontenrahmen, versteuerung: Versteuerung, buchungen: readonly (readonly JournalZeile[])[], fall: string) {
  const gruppen = kennzahlenAusJournalJeGruppe(kr, versteuerung, buchungen, jeKost1);
  const gesamt = kennzahlenAusJournal(kr, versteuerung, buchungen);
  for (const f of JOURNAL_KENNZAHLEN) expect(summeDerGruppen(gruppen)[f], `${fall}: ${f}`).toBe(gesamt[f]);
}

function totals(...taxes: { rate: BasisPoints; base: number }[]): InvoiceTotals {
  return totalsFromTaxes(taxes.map(({ rate, base }) => ({ rate, base, tax: roundHalfAwayFromZero((base * rate) / 10_000) })));
}

const STEUERSAETZE: BasisPoints[][] = [[1900], [700], [1900, 700], [1900, 0]];

describe.each(KONTENRAHMEN)("Kennzahlen je Gruppe (%s)", (kr) => {
  it("Soll: Rechnung mit Positionen in zwei KOST1 trennt Bemessungsgrundlage und Steuer je Gruppe", () => {
    const t = totals({ rate: 1900, base: 100_000 });
    const lines = invoicePosting(t, kr, "soll", "regulaer", false, [
      { taxRate: 1900, net: 60_000, kost1: "A" },
      { taxRate: 1900, net: 40_000, kost1: "B" },
    ]);
    const gruppen = kennzahlenAusJournalJeGruppe(kr, "soll", [lines], jeKost1);
    expect([...gruppen.keys()].sort()).toEqual(["A", "B"]);
    expect(ohneNull(gruppen.get("A")!)).toEqual({ kz81: 60_000, tax81: 11_400 });
    expect(ohneNull(gruppen.get("B")!)).toEqual({ kz81: 40_000, tax81: 7_600 });
  });

  it("Zeilen ohne KOST1 bilden die Gruppe null; ohne jede KOST1 ist das die ganze Kennzahl", () => {
    const lines = kategoriePosting({ kategorie: "erloese", steuersatz: 1900 }, 11_900, kr);
    const gruppen = kennzahlenAusJournalJeGruppe(kr, "soll", [lines], jeKost1);
    expect([...gruppen.keys()]).toEqual([null]);
    expect(gruppen.get(null)).toEqual(kennzahlenAusJournal(kr, "soll", [lines]));
  });

  it("Ist: Rechnung auf Ziel zählt in keiner Gruppe, die Zahlung je KOST1 ihres Anteils (auch mit der Rechnung als eigene Buchung)", () => {
    const t = totals({ rate: 1900, base: 100_000 });
    const positionen = [
      { taxRate: 1900 as const, net: 70_000, kost1: "A" },
      { taxRate: 1900 as const, net: 30_000, kost1: null },
    ];
    const rechnung = invoicePosting(t, kr, "ist", "regulaer", false, positionen);
    expect(kennzahlenAusJournalJeGruppe(kr, "ist", [rechnung], jeKost1).size).toBe(0);
    const teile = nachKost1(t.taxes[0]!.tax, [
      { kost1: "A", betrag: 70_000 },
      { kost1: null, betrag: 30_000 },
    ]);
    const basen = nachKost1(t.taxes[0]!.base, [
      { kost1: "A", betrag: 70_000 },
      { kost1: null, betrag: 30_000 },
    ]);
    const kost1: Kost1JeSatz = new Map([[1900, teile.map((x, i) => ({ kost1: x.kost1, tax: x.betrag, base: basen[i]!.betrag }))]]);
    const zahlung = invoicePaymentPosting(t, t.gross, kr, "ist", undefined, "regulaer", kost1);
    const gruppen = kennzahlenAusJournalJeGruppe(kr, "ist", [rechnung, zahlung], jeKost1);
    expect(ohneNull(gruppen.get("A")!)).toEqual({ kz81: 70_000, tax81: 13_300 });
    expect(ohneNull(gruppen.get(null)!)).toEqual({ kz81: 30_000, tax81: 5_700 });
  });

  it("eine Umbuchung der Steuersalden auf Verrechnungskonten zählt in keiner Gruppe, auch mit KOST1 an ihren Zeilen", () => {
    const a = ACCOUNTS[kr];
    const umbuchung: JournalZeile[] = [
      { account: a.ust[1900], debit: 1_900, credit: 0, taxCode: "USt19", kost1: "A" },
      { account: a.ustVorauszahlung, debit: 0, credit: 1_900, taxCode: null, kost1: "A" },
    ];
    expect(kennzahlenAusJournalJeGruppe(kr, "soll", [umbuchung], jeKost1).size).toBe(0);
    expect(ohneNull(kennzahlenAusJournal(kr, "soll", [umbuchung]))).toEqual({});
  });
});

/** mulberry32: kleiner deterministischer Zufallsgenerator, wie in steuer-kost1-invariante.test.ts */
function zufall(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ganz = (von: number, bis: number) => von + Math.floor(next() * (bis - von + 1));
  const wahl = <T>(liste: readonly T[]): T => liste[ganz(0, liste.length - 1)]!;
  return { next, ganz, wahl };
}

describe.each(KONTENRAHMEN)("Summe der Gruppen ist die Kennzahl insgesamt, über erzeugte Journale (%s)", (kr) => {
  it.each(VERSTEUERUNG)("%s: je Kennzahl, mit Rechnungen, Zahlungen, Direktbuchungen und Verrechnung", (versteuerung) => {
    const z = zufall(kr === "SKR03" ? 31 : 32);
    const a = ACCOUNTS[kr];
    const kostenstellen = [null, "A", "B", "C"] as const;
    for (let i = 0; i < 200; i++) {
      const buchungen: PostingLine[][] = [];
      for (let n = z.ganz(1, 6); n > 0; n--) {
        const art = z.ganz(0, 3);
        if (art <= 1) {
          const saetze = z.wahl<BasisPoints[]>(STEUERSAETZE);
          const positionen = saetze.flatMap((taxRate) =>
            Array.from({ length: z.ganz(1, 3) }, () => ({ taxRate, net: z.ganz(1, 500_000), kost1: z.wahl(kostenstellen) })),
          );
          const t = totals(...saetze.map((rate) => ({ rate, base: positionen.filter((p) => p.taxRate === rate).reduce((s, p) => s + p.net, 0) })));
          buchungen.push(invoicePosting(t, kr, versteuerung, "regulaer", false, positionen));
          if (art === 1) {
            const kost1: Kost1JeSatz = new Map(
              t.taxes.map(({ rate, base, tax }) => {
                const gewichte = positionen.filter((p) => p.taxRate === rate).map((p) => ({ kost1: p.kost1, betrag: p.net }));
                const steuer = nachKost1(tax, gewichte);
                const basen = nachKost1(base, gewichte);
                return [rate, steuer.map((x, k) => ({ kost1: x.kost1, tax: x.betrag, base: basen[k]!.betrag }))];
              }),
            );
            buchungen.push(invoicePaymentPosting(t, z.next() < 0.5 ? t.gross : -t.gross, kr, versteuerung, undefined, "regulaer", kost1));
          }
        } else if (art === 2) {
          const kost1 = z.wahl(kostenstellen);
          const erloes = z.next() < 0.5;
          buchungen.push(
            kategoriePosting(
              erloes ? { kategorie: "erloese", steuersatz: z.wahl([1900, 700]) } : { kategorie: "buero", steuersatz: 0 },
              (erloes ? 1 : -1) * z.ganz(100, 900_000),
              kr,
              kost1 ? { kost1 } : undefined,
            ),
          );
        } else {
          buchungen.push([
            { account: a.ust[1900], debit: z.ganz(1, 9_999), credit: 0, taxCode: "USt19", kost1: z.wahl(kostenstellen) },
            { account: a.ustVorauszahlung, debit: 0, credit: z.ganz(1, 9_999), taxCode: null, kost1: null },
          ]);
        }
      }
      pruefeSumme(kr, versteuerung, buchungen, `${kr} ${versteuerung} #${i}`);
    }
  });
});
