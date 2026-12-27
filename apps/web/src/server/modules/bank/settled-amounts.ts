// Erledigte Beträge und Steueranteile von Zahlungen und Ausbuchungen auf Rechnungen und Belege

import { mitAllenSaetzen, recordedTaxShares, settlementTaxShares, type InvoiceTotals, type TaxShare } from "@haben/core";
import { sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";
import {
  gegenMix,
  invoiceTotalsById,
  mixeNachVerrechnungen,
  rechnungKost1,
  invoicePaymentGroup,
  paidByTarget,
  stornosWieGezahlt,
  verrechnungsZeilen,
} from "../rechnungen/index.ts";

/** Erledigter Betrag einer Rechnung bzw. eines Belegs innerhalb einer Transaktion (nach dem Sperren) */
export async function settledOn(tx: Db | Tx, column: "invoice_id" | "document_id", id: string): Promise<number> {
  const ids = column === "invoice_id" ? await invoicePaymentGroup(id, tx) : [id];
  const paid = await paidByTarget(column, ids, tx);
  return ids.reduce((sum, target) => sum + (paid.get(target) ?? 0), 0);
}

/**
 * Steueranteil einer weiteren Zahlung bzw. Kursdifferenz auf eine Rechnung, gegen das schon Erfasste (settlementTaxShares):
 * Alle zusammen ergeben so genau die Steuer der Rechnung. Ältere Zeilen ohne gespeicherten Anteil zählen, wie gebucht,
 * mit dem aus ihrem Betrag gerechneten. Skonto und Forderungsausfall rechnet ausbuchungsAnteile. Erst nach dem Sperren der
 * Rechnung aufrufen.
 */
export async function invoiceTaxShares(tx: Tx, invoiceId: string, totals: InvoiceTotals, amount: number): Promise<TaxShare[]> {
  return (await invoiceTaxSharesWithRecorded(tx, invoiceId, totals, amount)).shares;
}

/**
 * Wie invoiceTaxShares, dazu die bis dahin erfassten Anteile (`recorded`), aus denen sich die KOST1-Teile des Zuwachses ergeben
 * (#484). Eine Zahlung verteilt sich erst nach der Verrechnung einer Korrektur über den Rest nach ihr.
 */
export async function invoiceTaxSharesWithRecorded(
  tx: Tx,
  invoiceId: string,
  totals: InvoiceTotals,
  amount: number,
): Promise<{ shares: TaxShare[]; recorded: TaxShare[]; stornierte?: string }> {
  const { settled, bisher, nachVerrechnungen, stornierte } = await erfasstAuf(tx, invoiceId, totals);
  const zurueck = stornierte ? await zuErstatten(tx, stornierte) : undefined;
  const recorded = bisher.flatMap((b) => b.shares);
  return { shares: settlementTaxShares(zurueck ?? nachVerrechnungen(totals), settled, recorded, amount), recorded, stornierte: zurueck && stornierte };
}

/**
 * Zahlungen und Ausbuchungen auf eine Rechnung mit ihren Anteilen, dazu die Stände ihres Mix (mixeNachVerrechnungen) und
 * `nachVerrechnungen`, was von einem Mix nach ihren Verrechnungen bleibt; `stornierte` bei einem Storno die Rechnung, falls die
 * Erstattung die Sätze ihrer Zahlungen zurücknimmt (stornosWieGezahlt)
 */
export async function erfasstAuf(tx: Tx, invoiceId: string, totals: InvoiceTotals) {
  const ids = await invoicePaymentGroup(invoiceId, tx);
  const rows = await tx.execute<{
    zahlung: boolean;
    invoice_id: string;
    amount: number;
    tax_shares: TaxShare[] | null;
    tax_shares_invoice_id: string | null;
  }>(
    sql`select true as zahlung, invoice_id, amount, tax_shares, tax_shares_invoice_id from allocations where invoice_id in ${ids}
        union all select false, invoice_id, amount, tax_shares, tax_shares_invoice_id from write_offs where invoice_id in ${ids}
        union all select true, invoice_id, amount, tax_shares, tax_shares_invoice_id from cash_entries where invoice_id in ${ids}`,
  );
  const settled = [...rows].reduce((sum, r) => sum + Number(r.amount), 0);
  // Verrechnungen mindern das Entgelt um den Anteil der Gegenrechnung. Die Zahlungen verteilen sich danach über den Rest,
  // nicht über den vollen Mix: Bei zwei Steuersätzen trüge sonst der zurückgenommene Satz die Steuer mit (#877, Befund 2).
  // In der Reihenfolge, in der sie entstanden sind: Die Gegenzeile einer Aufhebung gibt das Entgelt wieder zurück
  const verrechnet = await verrechnungsZeilen(ids, tx);
  const gegen = verrechnet.length > 0 ? await invoiceTotalsById([...new Set(verrechnet.map((r) => r.counterInvoiceId))], tx) : new Map<string, InvoiceTotals>();
  const storniert = (await stornosWieGezahlt([invoiceId], tx)).get(invoiceId);
  const mixe = [...mixeNachVerrechnungen(totals, verrechnet, gegen), ...(storniert?.mixe ?? [])];
  const nachVerrechnungen = (mix: InvoiceTotals) => mixeNachVerrechnungen(mix, verrechnet, gegen)[0]!;
  const bisher = [...rows].map((r) => {
    // Wie Voranmeldung und EÜR (recordedTaxShares): ein Anteil zählt nur für die Rechnung, für die er gerechnet ist
    const gespeichert = r.tax_shares_invoice_id === r.invoice_id ? r.tax_shares : null;
    // Bis #3906 fehlte einer Ausbuchung die Zeile zu einem Satz, den die offene Korrektur ganz zurücknahm
    const stored = gespeichert && !r.zahlung ? mitAllenSaetzen(totals, gespeichert) : gespeichert;
    return { zahlung: r.zahlung, amount: Number(r.amount), shares: recordedTaxShares(totals, Number(r.amount), stored, mixe) };
  });
  return { settled, bisher, mixe, nachVerrechnungen, stornierte: storniert?.rechnung };
}

/**
 * Worüber sich die Erstattung auf ein Storno verteilt, wenn die Zahlungen andere Sätze tragen können als die stornierte Rechnung
 * (stornosWieGezahlt): über das, was sie erfasst haben, mit umgekehrtem Vorzeichen (§ 17 Abs. 2 Nr. 3 UStG). Die Zahlung nach
 * der Verrechnung trug etwa 19 % und 7 %, das Storno nennt nur 19 %; über das Storno verteilt bliebe Umsatzsteuer zu beiden
 * Sätzen stehen (#3862).
 * Ohne Zahlung undefined: Dann bleibt es beim Mix des Stornos.
 */
async function zuErstatten(tx: Tx, stornierte: string): Promise<InvoiceTotals | undefined> {
  const totals = (await invoiceTotalsById([stornierte], tx)).get(stornierte)!;
  const { settled, bisher } = await erfasstAuf(tx, stornierte, totals);
  return settled === 0 ? undefined : gegenMix(bisher.flatMap((b) => b.shares));
}

/** Gespeicherter Steueranteil einer Gegenzeile: genau umgekehrt */
export const negatedShares = (shares: TaxShare[] | null) => shares?.map((s) => ({ rate: s.rate, base: -s.base, tax: -s.tax })) ?? null;

/** Erledigter Betrag je Beleg (Zuordnungen und Ausbuchungen), Vorzeichen wie auf dem Konto */
export async function documentPayments(ids: string[], q: Db | Tx = db) {
  return paidByTarget("document_id", ids, q);
}

/**
 * Anteile einer Zahlung oder Ausbuchung samt ihrer KOST1-Teile (#484); `kost1` ist `undefined`, wenn die Erlöse der Rechnung
 * keine KOST1 tragen. Erst nach dem Sperren der Rechnung aufrufen.
 */
export async function invoiceTaxSharesWithKost1(tx: Tx, invoiceId: string, totals: InvoiceTotals, amount: number) {
  const { shares, recorded, stornierte } = await invoiceTaxSharesWithRecorded(tx, invoiceId, totals, amount);
  return { shares, kost1: await rechnungKost1(tx, invoiceId, recorded, shares, stornierte) };
}
