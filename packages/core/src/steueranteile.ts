import { roundHalfAwayFromZero, type BasisPoints, type Cents } from "./money.ts";
import type { InvoiceTotals } from "./invoice.ts";

/* Anteile von Netto und Steuer je Satz, die auf Zahlungen und Ausbuchungen einer Rechnung entfallen. Teil von posting.ts. */

/** Netto und Steuer je Satz, die auf eine Zahlung oder Ausbuchung entfallen */
export interface TaxShare {
  rate: BasisPoints;
  base: Cents;
  tax: Cents;
}

/**
 * Anteil der Steuer je Satz, der auf eine (Teil-)Zahlung entfällt. Rundung so verteilt,
 * dass die Summe dem gerundeten Gesamtanteil entspricht.
 */
export function paidTaxShares(totals: InvoiceTotals, paid: Cents): TaxShare[] {
  if (totals.gross === 0) return [];
  const share = (value: Cents) => roundHalfAwayFromZero((value * paid) / totals.gross);
  const totalTax = share(totals.tax);
  const totalNet = paid - totalTax;
  const rows = totals.taxes.map((t) => ({ rate: t.rate, base: share(t.base), tax: t.rate === 0 || t.tax === 0 ? 0 : share(t.tax) }));
  // Netto-Rundungsrest auf den größten Basisposten; der Steuer-Rest nur auf den steuerpflichtigen Satz mit dem größten
  // Steuerbetrag — nie auf 0 % (§ 15 Abs. 1 Satz 1 Nr. 1, § 13 Abs. 1 Nr. 1 Buchst. b, § 17 Abs. 1 UStG, #2026)
  const largest = rows.reduce((best, row, i) => (Math.abs(row.base) > Math.abs(rows[best]!.base) ? i : best), 0);
  const largestTaxed = totals.taxes.reduce<number>(
    (best, t, i) => (t.rate !== 0 && t.tax !== 0 && (best < 0 || Math.abs(t.tax) > Math.abs(totals.taxes[best]!.tax)) ? i : best),
    -1,
  );
  if (rows[largest]) rows[largest]!.base += totalNet - rows.reduce((s, r) => s + r.base, 0);
  if (largestTaxed >= 0) rows[largestTaxed]!.tax += totalTax - rows.reduce((s, r) => s + r.tax, 0);
  return rows;
}

/**
 * Anteil einer weiteren Zahlung bzw. Ausbuchung auf eine Rechnung: der Anteil am dann Erledigten abzüglich dessen, was
 * die bisherigen schon erfasst haben. Einzeln gerundet ergäben 3 × 39,67 € auf 119 € nur 18,99 € Steuer; so ergeben alle
 * zusammen genau die Steuer der Rechnung, auch nach einer aufgehobenen Zahlung dazwischen.
 */
export function settlementTaxShares(totals: InvoiceTotals, settledBefore: Cents, recordedBefore: TaxShare[], amount: Cents): TaxShare[] {
  const targets = paidTaxShares(totals, settledBefore + amount);
  // Ein schon erfasster Satz, den der Mix nach einer Verrechnung nicht mehr hat, wird mit dieser Zahlung auf null berichtigt (#877)
  const entfallen = [...new Set(recordedBefore.map((r) => r.rate))]
    .filter((rate) => !targets.some((t) => t.rate === rate))
    .map((rate) => ({ rate, base: 0, tax: 0 }));
  return [...targets, ...entfallen].map((target) => {
    const recorded = recordedBefore.filter((r) => r.rate === target.rate);
    return {
      rate: target.rate,
      base: target.base - recorded.reduce((sum, r) => sum + r.base, 0),
      tax: target.tax - recorded.reduce((sum, r) => sum + r.tax, 0),
    };
  });
}

/**
 * Der Mix einer Rechnung nach Verrechnungen: Eine Verrechnung nimmt das Entgelt der Gegenrechnung weg, also genau deren
 * Steueranteile. Was übrig bleibt, ist der Mix, über den die Zahlungen verteilt werden. Ohne diesen Schritt trüge bei zwei
 * Steuersätzen der falsche Satz die Steuer (Befund aus dem Review zu #877): Die Zahlung verteilte sich anteilig auf die
 * ursprüngliche Rechnung, auch auf die Position, die die Korrektur zurückgenommen hat. Ein Satz, den erst die Gegenrechnung
 * einführt (eine Korrektur berichtigt 19 % auf 7 %), gehört zum Rest: Die Zahlung ist auch das Entgelt dafür (§ 13 Abs. 1
 * Nr. 1 Buchst. b, § 14c Abs. 1 Satz 2 mit § 17 Abs. 1 UStG, #3862).
 */
export function ohneSteueranteile(totals: InvoiceTotals, weggenommen: readonly TaxShare[]): InvoiceTotals {
  const weg = (rate: BasisPoints, feld: "base" | "tax") => weggenommen.filter((s) => s.rate === rate).reduce((sum, s) => sum + s[feld], 0);
  const neu = [...new Set(weggenommen.map((s) => s.rate))].filter((rate) => !totals.taxes.some((t) => t.rate === rate));
  const taxes = [...totals.taxes, ...neu.map((rate) => ({ rate, base: 0, tax: 0 }))]
    .map((t) => ({ rate: t.rate, base: t.base - weg(t.rate, "base"), tax: t.tax - weg(t.rate, "tax") }))
    .filter((t) => t.base !== 0 || t.tax !== 0);
  const tax = taxes.reduce((sum, t) => sum + t.tax, 0);
  const gross = taxes.reduce((sum, t) => sum + t.base + t.tax, 0);
  return { net: gross - tax, tax, gross, taxes };
}

/**
 * Was vor einer Ausbuchung nach einer Korrektur als erfasst gilt, ob verrechnet (#3862), offen (#3906) oder erstattet (#4136), für
 * settlementTaxShares, wenn sie nur ihren eigenen Anteil trägt. Hat die Korrektur den Mix geändert (`rest`), tragen Zahlungen
 * davor noch die Sätze der vollen Rechnung. Umsatzsteuer meldet bei Soll nur die Ausbuchung, bei Ist nur die Zahlung: Holte die
 * Ausbuchung den Unterschied nach, minderte sie bei Soll das falsche Entgelt (§ 17 Abs. 2 Nr. 1 UStG), bei Ist meldete ihn
 * niemand mehr. Darum zählen Zahlungen mit ihrem Anteil am Rest, Ausbuchungen wie gebucht.
 */
export function erfasstVorAusbuchung(rest: InvoiceTotals, bisher: readonly { zahlung: boolean; amount: Cents; shares: TaxShare[] }[]): TaxShare[] {
  const bezahlt = bisher.filter((b) => b.zahlung).reduce((sum, b) => sum + b.amount, 0);
  return [...paidTaxShares(rest, bezahlt), ...bisher.filter((b) => !b.zahlung).flatMap((b) => b.shares)];
}

/**
 * Der Anteil einer Ausbuchung bei offener Korrektur mit allen Sätzen der Rechnung, fehlende mit null: Nimmt die Korrektur einen
 * Satz ganz zurück, trägt die Ausbuchung ihn nicht. Ohne die Zeile hielte recordedTaxShares den Anteil vor der Verrechnung für
 * unpassend; Voranmeldung, Anzahlungsplan und nächste Zahlung rechneten ihn über die volle Rechnung neu.
 */
export const mitAllenSaetzen = (totals: InvoiceTotals, anteile: readonly TaxShare[]): TaxShare[] => [
  ...anteile,
  ...totals.taxes.filter((t) => !anteile.some((a) => a.rate === t.rate)).map((t) => ({ rate: t.rate, base: 0, tax: 0 })),
];

/** Ob eine Verrechnung den Mix geändert hat: `mix` trägt andere Sätze oder Beträge als die Rechnung */
export const andererMix = (totals: InvoiceTotals, mix: InvoiceTotals): boolean =>
  mix.taxes.length !== totals.taxes.length || mix.taxes.some((m) => !totals.taxes.some((t) => t.rate === m.rate && t.base === m.base && t.tax === m.tax));

/**
 * Gespeicherter Anteil einer Zahlung bzw. Ausbuchung, wenn er zur Rechnung passt; sonst aus dem Betrag gerechnet (ältere
 * Zeilen ohne Anteil, wie gebucht). Für welche Rechnung er gerechnet ist, prüft der Aufrufer (tax_shares_invoice_id), damit
 * der Abgleich eine umgehängte Zahlung weiter als Abweichung meldet.
 *
 * Ohne Verrechnung passt er, wenn er dieselben Steuersätze hat und zusammen den Betrag ergibt. `rest` ist der Mix nach
 * Verrechnungen (#877), als Liste der aktuelle Rest und danach die früheren Stände; neu gerechnet wird über den aktuellen.
 * Nach einer Verrechnung passt jeder Anteil, dessen Sätze die Rechnung oder einer der Stände hat: Er kann einen weggefallenen
 * Satz zurücknehmen oder mehr tragen als seinen Betrag, weil er frühere Zahlungen ausgleicht (settlementTaxShares). Verworfen
 * holte die nächste Zahlung dasselbe noch einmal nach. Auch ein leerer passt: Stellte die Korrektur die ganze Rechnung auf
 * einen neuen Satz um, blieb vor #3862 kein Mix übrig, und die Zahlung buchte keine Steuer.
 */
export function recordedTaxShares(
  totals: InvoiceTotals,
  amount: Cents,
  stored: TaxShare[] | null | undefined,
  rest: InvoiceTotals | readonly InvoiceTotals[] = totals,
): TaxShare[] {
  const mixe = Array.isArray(rest) ? (rest as readonly InvoiceTotals[]) : [rest as InvoiceTotals];
  const computed = paidTaxShares(mixe[0] ?? totals, amount);
  if (!stored) return computed;
  if (mixe.some((mix) => andererMix(totals, mix))) {
    const bekannt = [totals, ...mixe].flatMap((mix) => mix.taxes.map((t) => t.rate));
    return stored.every((s) => bekannt.includes(s.rate)) ? stored : computed;
  }
  const rates = paidTaxShares(totals, amount);
  const fits =
    stored.length === rates.length &&
    rates.every((c) => stored.some((s) => s.rate === c.rate)) &&
    stored.reduce((sum, s) => sum + s.base + s.tax, 0) === amount;
  return fits ? stored : computed;
}
