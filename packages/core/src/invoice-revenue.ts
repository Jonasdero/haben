import { foreignToEuro } from "./currency.ts";
import type { TaxBreakdown } from "./invoice.ts";
import { roundHalfAwayFromZero, type BasisPoints, type Cents } from "./money.ts";
import { distribute, type DocumentDiscountShare } from "./rabatt.ts";

type Kostenstellen = { kost1?: string | null; kost2?: string | null };
export type KostenstellenBetrag = Kostenstellen & { betrag: Cents };

/** Positionsnetto in der Währung der Rechnung, nach Positionsrabatt und vor Gesamtrabatt. */
export interface InvoiceRevenuePosition extends Kostenstellen {
  taxRate: BasisPoints;
  net: Cents;
  deductionOf?: string | null;
  /** Gesamtrabatt des Belegs (documentDiscountShare); fehlt er, folgt der Abzug allein dem Verhältnis der Positionen */
  discount?: DocumentDiscountShare | undefined;
}

export interface Erloeswaehrung {
  kurs: string;
  original: readonly TaxBreakdown[];
}

interface Kostenstellenerloes extends Kostenstellen {
  net: Cents;
  rabattbasis: Cents;
  discount?: DocumentDiscountShare | undefined;
}

/** Vergleichbar je KOST1 und KOST2 */
export const gruppe = ({ kost1, kost2 }: Kostenstellen) => JSON.stringify([kost1 ?? null, kost2 ?? null]);

function gruppiere(positionen: readonly InvoiceRevenuePosition[]) {
  const saetze = new Map<BasisPoints, Map<string, Kostenstellenerloes>>();
  for (const { taxRate, net, deductionOf, discount, kost1, kost2 } of positionen) {
    const teile = saetze.get(taxRate) ?? new Map<string, Kostenstellenerloes>();
    saetze.set(taxRate, teile);
    const key = gruppe({ kost1, kost2 });
    const teil: Kostenstellenerloes = teile.get(key) ?? { net: 0, rabattbasis: 0, ...(kost1 ? { kost1 } : {}), ...(kost2 ? { kost2 } : {}) };
    teile.set(key, teil);
    teil.net += net;
    if (deductionOf) continue;
    teil.rabattbasis += net;
    teil.discount = discount;
  }
  return saetze;
}

/** Bei gleichgerichteten Grundlagen darf der Abzug keine Kostenstelle über ihren Betrag hinaus mindern. */
export function verteileErloesabzug(rabatt: Cents, grundlagen: Cents[]): Cents[] {
  const vorzeichen = Math.sign(rabatt);
  const summe = grundlagen.reduce((sum, basis) => sum + basis, 0);
  if (rabatt === 0 || grundlagen.some((basis) => basis * vorzeichen < 0) || Math.abs(summe) < Math.abs(rabatt)) {
    return distribute(rabatt, grundlagen);
  }
  return verteileGleichgerichtet(rabatt, grundlagen);
}

function verteileGleichgerichtet(ziel: Cents, grundlagen: Cents[]): Cents[] {
  const vorzeichen = Math.sign(ziel);
  const gesamt = grundlagen.reduce((summe, basis) => summe + BigInt(Math.abs(basis)), 0n);
  const abzug = BigInt(Math.abs(ziel));
  // let: Der Cursor kumuliert die Centgrundlage, damit erst an der jeweiligen Gesamtsumme gerundet wird.
  let laufendeBasis = 0n;
  // let: Der gerundete vorherige Stand ist die Basis für die Differenz der nächsten Kostenstelle.
  let bisher = 0n;
  return grundlagen.map((basis) => {
    laufendeBasis += BigInt(Math.abs(basis));
    const bisHier = (2n * abzug * laufendeBasis + gesamt) / (2n * gesamt);
    const anteil = bisHier - bisher;
    bisher = bisHier;
    return anteil === 0n ? 0 : Number(anteil) * vorzeichen;
  });
}

/**
 * Gesamtrabatt eines Satzes je Kostenstelle. Heben sich die Grundlagen ganz oder fast auf (Umhängen in einer Korrektur),
 * sagt ihre Summe nichts über den Rabatt der einzelnen Kostenstelle: Dann zählt der Anteil aus dem Beleg. Den Rundungsrest
 * trägt die betragsmäßig größte Grundlage, wie bei `distribute`; negierte Eingaben ergeben negierte Anteile.
 */
function verteileGesamtrabatt(gesamt: Cents, gruppen: readonly Kostenstellenerloes[]): Cents[] {
  const grundlagen = gruppen.map((teil) => teil.rabattbasis);
  const anteil = gruppen.find((teil) => teil.discount)?.discount;
  if (!anteil || !(grundlagen.some((basis) => basis > 0) && grundlagen.some((basis) => basis < 0))) return verteileErloesabzug(gesamt, grundlagen);
  const abzuege = grundlagen.map((basis) => roundHalfAwayFromZero((basis * anteil.amount) / anteil.basis));
  const rest = gesamt - abzuege.reduce((summe, abzug) => summe + abzug, 0);
  const groesste = grundlagen.reduce((best, basis, i) => (Math.abs(basis) > Math.abs(grundlagen[best]!) ? i : best), 0);
  return abzuege.map((abzug, i) => (i === groesste ? abzug + rest : abzug));
}

/** Teilt nur das gebuchte Netto auf. Bemessungsgrundlage und Steuer des Satzes kommen aus den Belegsummen. */
export function invoiceRevenueShares(
  positionen: readonly InvoiceRevenuePosition[],
  steuern: readonly TaxBreakdown[],
  waehrung?: Erloeswaehrung,
): Map<BasisPoints, KostenstellenBetrag[]> {
  const saetze = gruppiere(positionen);
  const teile = (waehrung?.original ?? steuern).map(({ rate, base }) => {
    const gruppen = [...(saetze.get(rate)?.values() ?? [])];
    saetze.delete(rate);
    const nettoVorRabatt = gruppen.reduce((sum, teil) => sum + teil.net, 0);
    const rabatte = verteileGesamtrabatt(nettoVorRabatt - base, gruppen);
    const erloese = gruppen.flatMap(({ net, kost1, kost2 }, i) => {
      const betrag = net - rabatte[i]!;
      return betrag === 0 ? [] : [{ betrag, ...(kost1 ? { kost1 } : {}), ...(kost2 ? { kost2 } : {}) }];
    });
    if (erloese.reduce((sum, teil) => sum + teil.betrag, 0) !== base) {
      throw new RangeError("Die Rechnungspositionen passen nicht zur gebuchten Bemessungsgrundlage.");
    }
    return [rate, erloese] as const;
  });
  if (saetze.size) throw new RangeError("Die Rechnungspositionen enthalten einen Steuersatz ohne Belegsumme.");
  const jeSatz = new Map(teile);
  if (!waehrung) return jeSatz;
  return new Map(steuern.map(({ rate, base }) => [rate, erloeseInEuro(jeSatz.get(rate) ?? [], waehrung.kurs, base)]));
}

/**
 * Nimmt den Erlös einer Teilleistung dort weg, wo er steht: eine Leistung höchstens bis zu dem, was die Schlussrechnung dort
 * berechnet, einen Nachlass ganz. Fehlt er in der Schlussrechnung, bekommt `zeilen` dafür eine eigene. Berechnet sie zu dem
 * Satz weniger, als abgeht, oder ein Minus, bleibt hier alles auf null: Zwei KOST1 mit entgegengesetztem Vorzeichen passen in
 * keinen DATEV-Satz.
 */
function ziehtDortAb(base: Cents, zeilen: KostenstellenBetrag[], dort: readonly InvoiceRevenuePosition[]): Cents[] {
  const gesamt = zeilen.reduce((summe, { betrag }) => summe + betrag, 0);
  if (gesamt <= 0 || gesamt < base) return zeilen.map(() => 0);
  const erloese = new Map<string, Kostenstellen & { net: Cents }>();
  for (const { net, kost1, kost2 } of dort) {
    const bisher = erloese.get(gruppe({ kost1, kost2 }));
    erloese.set(gruppe({ kost1, kost2 }), { net: (bisher?.net ?? 0) + net, ...(kost1 ? { kost1 } : {}), ...(kost2 ? { kost2 } : {}) });
  }
  const genannt = new Set(zeilen.map(gruppe));
  const fehlend = [...erloese.values()].filter((erloes) => !genannt.has(gruppe(erloes)));
  zeilen.push(...fehlend.filter(({ net }) => net < 0).map(({ net: _, ...kostenstellen }) => ({ betrag: 0, ...kostenstellen })));
  const woanders = fehlend.filter(({ net }) => net > 0).reduce((summe, { net }) => summe + net, 0);
  const anteile = distribute(base, [...zeilen.map((zeile) => erloese.get(gruppe(zeile))?.net ?? 0), woanders]);
  return zeilen.map(({ betrag }, i) => Math.min(anteile[i]!, Math.max(betrag, 0)));
}

/**
 * Teilt den Erlös der Schlussleistung centgenau auf die Abzüge und den direkt gebuchten Rest auf. Eine Teilleistung hat ihren
 * Erlös schon gebucht: `teilleistungen` nennt ihn je Kostenstelle, dort geht sie zuerst ab (#4140). Was die Schlussrechnung dort
 * nicht berechnet, und jede Anzahlung, verteilt sich nach den übrigen Leistungen.
 */
export function schlussErloesPositionen(
  positionen: readonly InvoiceRevenuePosition[],
  rest: readonly TaxBreakdown[],
  abzuege: ReadonlyMap<string, readonly TaxBreakdown[]>,
  teilleistungen: ReadonlyMap<string, readonly InvoiceRevenuePosition[]> = new Map(),
): Map<string | null, InvoiceRevenuePosition[]> {
  const zuweisung = positionen.filter((zeile) => !zeile.deductionOf);
  const saetze = new Map<BasisPoints, Cents>(zuweisung.map(({ taxRate }) => [taxRate, 0]));
  for (const { rate, base } of [...rest, ...[...abzuege.values()].flat()]) saetze.set(rate, (saetze.get(rate) ?? 0) + base);
  const gesamt = [...saetze].map(([rate, base]) => ({ rate, base, tax: 0 }));
  const uebrig = invoiceRevenueShares(zuweisung, gesamt);
  const erloese = new Map<string | null, InvoiceRevenuePosition[]>();
  for (const [id, betraege] of [...abzuege].toSorted(([a], [b]) => Number(teilleistungen.has(b)) - Number(teilleistungen.has(a)))) {
    const anteile = betraege.flatMap(({ rate, base }) => {
      const zeilen = uebrig.get(rate) ?? [];
      const dort = ziehtDortAb(base, zeilen, teilleistungen.get(id)?.filter(({ taxRate }) => taxRate === rate) ?? []);
      const verteilung = verteileErloesabzug(
        base - dort.reduce((summe, betrag) => summe + betrag, 0),
        zeilen.map((z, i) => z.betrag - dort[i]!),
      );
      const verteilt = zeilen.flatMap((zeile, i) => {
        const { betrag: _, ...kostenstellen } = zeile;
        const net = dort[i]! + verteilung[i]!;
        zeile.betrag -= net;
        return net === 0 ? [] : [{ taxRate: rate, net, ...kostenstellen }];
      });
      // Ein Satz ohne Leistungsanteil bleibt sowohl am Abzug als auch im Schlussrest ohne Kostenstelle.
      const nichtZuordenbar = base - verteilt.reduce((summe, { net }) => summe + net, 0);
      if (nichtZuordenbar !== 0) {
        zeilen.push({ betrag: -nichtZuordenbar });
        uebrig.set(rate, zeilen);
        verteilt.push({ taxRate: rate, net: nichtZuordenbar });
      }
      return verteilt;
    });
    erloese.set(id, anteile);
  }
  erloese.set(
    null,
    [...uebrig].flatMap(([taxRate, teile]) => teile.map(({ betrag, ...kostenstellen }) => ({ taxRate, net: betrag, ...kostenstellen }))),
  );
  return erloese;
}

/** Kumuliert je Satz umrechnen und einen Korrektur-Rundungsrest auflösen. */
function erloeseInEuro(teile: readonly KostenstellenBetrag[], kurs: string, euroBasis: Cents): KostenstellenBetrag[] {
  // let: Die Umrechnung liest je Kostenstelle die kumulierte Fremdwährungsbasis.
  let laufend = 0;
  // let: Der letzte umgerechnete Stand bestimmt den Anteil der nächsten Kostenstelle.
  let euro = 0;
  const erloese = teile.map((teil) => {
    laufend += teil.betrag;
    const naechster = foreignToEuro(laufend, kurs);
    const betrag = naechster - euro;
    euro = naechster;
    return { ...teil, betrag };
  });
  const differenz = euroBasis - euro;
  if (differenz && laufend !== 0 && teile.every(({ betrag }) => Math.sign(betrag) === Math.sign(laufend))) {
    // Bei einer gleichgerichteten Korrektur darf die Differenz keinen gegenläufigen Erlös erzeugen.
    const verteilt = verteileGleichgerichtet(
      euroBasis,
      teile.map(({ betrag }) => betrag),
    );
    return teile.flatMap((teil, i) => (verteilt[i] === 0 ? [] : [{ ...teil, betrag: verteilt[i]! }]));
  }
  if (differenz && teile.length) {
    const groesster = teile.reduce((best, teil, i) => (Math.abs(teil.betrag) > Math.abs(teile[best]!.betrag) ? i : best), 0);
    erloese[groesster]!.betrag += differenz;
  } else if (differenz) erloese.push({ betrag: differenz });
  return erloese.filter(({ betrag }) => betrag !== 0);
}
