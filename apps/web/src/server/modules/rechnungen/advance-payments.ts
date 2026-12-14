import { recordedTaxShares, type TaxShare } from "@haben/core";
import { sql, type SQL } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { invoiceTotalsById } from "./invoice-taxes.ts";

/**
 * Zahlungsanteile für Anzahlungsplan, Rückgewähr und offene Posten. Kursänderungen zwischen Leistung und Zahlung
 * ändern das Entgelt nicht (UStAE 16.4 Abs. 1 Satz 2). Für Anzahlungen vor Leistung gilt der Beschluss in #3064:
 * Der Kursausgleich zählt hier wie bezahlt, der Kurserfolg bleibt am Zahltag.
 * https://github.com/Speicherstadt/haben/issues/3064#issuecomment-7676199851
 */
export async function advancePayments(ids: string[], q: Db | Tx, mode: "plan" | { cutoff: string }) {
  const totals = await invoiceTotalsById(ids, q);
  const until = (date: SQL) => (mode === "plan" ? sql`` : sql` and ${date} <= ${mode.cutoff}`);
  // Nur der Plan braucht die Verrechnung alter Korrekturen. Sie ist kein Zufluss.
  const settlements =
    mode === "plan"
      ? sql`union all select invoice_id, date::text, amount, null, null, 'settlement' from invoice_settlements where invoice_id in ${ids}`
      : sql``;
  // Gegenzeile einer Aufhebung am eigenen Tag wie im Journal (#782), sonst am Buchungstag des Umsatzes
  const bankDate = sql`coalesce(a.date, b.booking_date)`;
  const rows = await q.execute<{
    invoice_id: string;
    date: string;
    amount: string;
    tax_shares: TaxShare[] | null;
    tax_shares_invoice_id: string | null;
    kind: "payment" | "skonto" | "forderungsausfall" | "settlement";
  }>(sql`select a.invoice_id, ${bankDate}::text as date, a.amount, a.tax_shares, a.tax_shares_invoice_id, 'payment' as kind
    from allocations a join bank_transactions b on b.id = a.transaction_id where a.invoice_id in ${ids}${until(bankDate)}
    union all select invoice_id, date::text, amount, tax_shares, tax_shares_invoice_id, 'payment'
      from cash_entries where invoice_id in ${ids}${until(sql`date`)}
    union all select invoice_id, date::text, amount, tax_shares, tax_shares_invoice_id,
      case when kind = 'kursdifferenz' then 'payment' else kind end
      from write_offs where invoice_id in ${ids}${until(sql`date`)}
    ${settlements}`);
  return [...rows].map((row) => {
    // bigint kommt als Text aus dem Treiber, recordedTaxShares vergleicht Zahlen (#2587).
    const amount = Number(row.amount);
    const stored = row.tax_shares_invoice_id === row.invoice_id ? row.tax_shares : null;
    const shares = recordedTaxShares(totals.get(row.invoice_id)!, amount, stored);
    return { invoiceId: row.invoice_id, date: row.date, kind: row.kind, amount, shares };
  });
}
