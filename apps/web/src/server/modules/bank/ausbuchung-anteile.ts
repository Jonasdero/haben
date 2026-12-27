import {
  andererMix,
  erfasstVorAusbuchung,
  kost1Negiert,
  kost1Summe,
  mitAllenSaetzen,
  settlementTaxShares,
  type BasisPoints,
  type Cents,
  type InvoiceTotals,
  type TaxShare,
} from "@haben/core";
import { sql } from "drizzle-orm";
import type { Tx } from "../../db/index.ts";
import { type Ausfall, ausbuchungKost1, invoiceTotalsById, rechnungKost1 } from "../rechnungen/index.ts";
import { korrekturStaende, restNachKorrekturen } from "./rest-nach-korrekturen.ts";
import { erfasstAuf, invoiceTaxSharesWithKost1, invoiceTaxSharesWithRecorded } from "./settled-amounts.ts";

const summe = (betraege: readonly Cents[]) => betraege.reduce((sum, betrag) => sum + betrag, 0);

/**
 * Steueranteile von Skonto oder Forderungsausfall auf eine Rechnung, verteilt über den Rest nach ihren Korrekturen
 * (restNachKorrekturen), dazu die bis dahin erfassten (`recorded`), ob eine erstattete Korrektur den Rest gemindert hat und ob sie
 * zu jedem Satz in ihn passen (`passt`). Null, wenn sich der Rest nicht je Satz bestimmen lässt. Erst nach dem Sperren der Rechnung
 * aufrufen.
 *
 * `gleichtAus`: Bei Ist meldet nur eine Zahlung den Unterschied früherer Zahlungen zum Rest nach einer Korrektur (#3906). Ein Teil
 * lässt ihn für die nächste übrig, erst die Ausbuchung des ganzen Rests räumt „Umsatzsteuer nicht fällig“. Bei Soll meldet ihn
 * niemand nach. Ohne `gleichtAus` trägt die Ausbuchung nur ihren eigenen Anteil (erfasstVorAusbuchung), auch dann, wenn eine
 * Verrechnung wieder aufgehoben ist.
 */
export async function ausbuchungsAnteile(
  tx: Tx,
  invoiceId: string,
  totals: InvoiceTotals,
  amount: Cents,
  gleichtAus: boolean,
): Promise<{ shares: TaxShare[]; recorded: TaxShare[]; nachErstattung: boolean; passt: boolean } | null> {
  const { settled, bisher, mixe, nachVerrechnungen } = await erfasstAuf(tx, invoiceId, totals);
  const staende = await korrekturStaende(sql`select ${invoiceId}::uuid, ${invoiceId}::uuid, 'infinity'::timestamptz`, tx);
  const korrekturen = staende.get(invoiceId) ?? [];
  const korrekturTotals = await invoiceTotalsById(
    korrekturen.map((k) => k.id),
    tx,
  );
  const ausgebucht = amount + summe(bisher.filter((b) => !b.zahlung).map((b) => b.amount));
  const rest = restNachKorrekturen(totals, korrekturen, korrekturTotals, { ausgebucht, nachVerrechnungen });
  if (!rest) return null;
  const { entgelt, zuErledigen } = rest;
  const recorded = bisher.flatMap((b) => b.shares);
  const geaendert = [entgelt, zuErledigen, ...mixe].some((mix) => andererMix(totals, mix));
  const anteile = (alles: boolean) =>
    alles || !geaendert
      ? settlementTaxShares(zuErledigen, settled, recorded, amount)
      : settlementTaxShares(entgelt, settled, erfasstVorAusbuchung(entgelt, bisher), amount);
  const berechnet = anteile(gleichtAus);
  // Stellte eine Korrektur die ganze Rechnung auf einen neuen Satz um, trägt eine Zahlung von vor #3862 gar keinen Anteil. Der
  // Unterschied ist dann ihr ganzer Betrag; den kann nur eine Zahlung nachholen, die Ausbuchung ginge nicht auf.
  const shares = summe(berechnet.flatMap((s) => [s.base, s.tax])) === amount ? berechnet : anteile(false);
  // Stellt eine Korrektur Umsatz auf einen neuen Satz um, kann zum alten mehr ausfallen, als nach allen Korrekturen bleibt. Der
  // Überschuss träfe eine Kostenstelle, die sie nicht berührt (#4180).
  const jeSatz = (rate: BasisPoints, teile: readonly TaxShare[]) => summe(teile.flatMap((t) => (t.rate === rate ? [t.base, t.tax] : [])));
  const belege = [totals, ...korrekturen.map((k) => korrekturTotals.get(k.id)!)].flatMap((beleg) => beleg.taxes);
  const ausfall = [...bisher.filter((b) => !b.zahlung).flatMap((b) => b.shares), ...shares];
  const passt = shares.every(({ rate }) => jeSatz(rate, ausfall) <= jeSatz(rate, belege));
  // Mit einem neuen Satz mindert sie die Entgelte nicht (restNachKorrekturen), kann aber einer Kostenstelle ihren Umsatz genommen haben
  const nachErstattung = entgelt !== zuErledigen || (korrekturen.some((k) => k.erstattet !== 0) && passt);
  return {
    shares: entgelt !== zuErledigen || korrekturen.some((k) => k.offen < 0) ? mitAllenSaetzen(totals, shares) : shares,
    recorded,
    nachErstattung,
    passt,
  };
}

/**
 * Anteile und KOST1-Teile des Rests, den ein Schritt zusammen mit einer Zahlung als Skonto oder Forderungsausfall ausbucht, wenn
 * eine erstattete Korrektur ihn gemindert hat; vor der Zahlung zu rechnen. Zahlung (zahlungMitAusbuchung) und Ausbuchung (`vorgabe`
 * in bookWriteOff) nehmen dann beide diese Anteile, so gehen sie je Satz und je KOST1 zusammen auf. Sonst undefined: Die Zahlung
 * verteilt sich für sich, die Ausbuchung danach trägt den Rest. Ebenso nur die KOST1, wenn mehr ausfällt, als zu einem Satz bleibt.
 */
export async function ausfallNachErstattung(tx: Tx, invoiceId: string, rest: Cents): Promise<Ausfall | undefined> {
  if (rest <= 0) return undefined;
  const totals = (await invoiceTotalsById([invoiceId], tx)).get(invoiceId)!;
  const anteile = await ausbuchungsAnteile(tx, invoiceId, totals, rest, false);
  if (!anteile?.nachErstattung) return undefined;
  const { shares, recorded, passt } = anteile;
  return { invoiceId, shares, kost1: passt ? await ausbuchungKost1(tx, invoiceId, recorded, shares, false) : undefined };
}

/**
 * Anteile und KOST1-Teile einer Zahlung, mit `ausfall` (ausfallNachErstattung) nur, was nach ihm von der Rechnung übrig ist. Für
 * sich verteilt ginge sie über die volle Rechnung: Bei Ist meldete sie auch vom ausgefallenen Teil den Satz (#4136) und die
 * Kostenstelle (#4180), die die Korrektur zurücknahm, und die Ausbuchung könnte das nicht mehr berichtigen.
 */
export async function zahlungMitAusbuchung(tx: Tx, invoiceId: string, totals: InvoiceTotals, amount: Cents, ausfall?: Ausfall) {
  if (!ausfall) return invoiceTaxSharesWithKost1(tx, invoiceId, totals, amount);
  const ausgebucht = summe(ausfall.shares.flatMap((a) => [a.base, a.tax]));
  const { shares: zusammen, recorded } = await invoiceTaxSharesWithRecorded(tx, invoiceId, totals, amount + ausgebucht);
  const shares = zusammen.map((s) => {
    const weg = ausfall.shares.filter((a) => a.rate === s.rate);
    return { rate: s.rate, base: s.base - summe(weg.map((a) => a.base)), tax: s.tax - summe(weg.map((a) => a.tax)) };
  });
  if (!ausfall.kost1) return { shares, kost1: await rechnungKost1(tx, invoiceId, recorded, shares) };
  const beides = await rechnungKost1(tx, invoiceId, recorded, zusammen);
  return { shares, kost1: beides && kost1Summe(beides, kost1Negiert(ausfall.kost1)!) };
}
