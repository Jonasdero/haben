import type { AdvanceVatChange, InvoiceTotals } from "@haben/core";
import { inArray, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { invoiceTotalsById } from "./invoice-taxes.ts";

type Invoice = typeof schema.invoices.$inferSelect;
type InvoiceLine = typeof schema.invoiceLines.$inferSelect;

/** Festgeschriebene Korrektur- und Stornokette, ohne irgendeinen alten Beleg zu verändern. */
export async function family(originalId: string, q: Db | Tx): Promise<Invoice[]> {
  const ids = await q.execute<{ id: string }>(sql`with recursive chain as (
    select id from invoices where id = ${originalId}
    union select i.id from invoices i join chain c on i.corrects_id = c.id or (i.variant is null and i.replaces_invoice_id = c.id)
      where i.status = 'final'
  ) select id from chain`);
  return q
    .select()
    .from(schema.invoices)
    .where(
      inArray(
        schema.invoices.id,
        [...ids].map((r) => r.id),
      ),
    );
}

/** Beleg, den es noch nicht gibt: Die Buchungsvorschau (#3743) rechnet den Plan damit, als wäre er festgeschrieben */
export interface NeuerBeleg {
  invoice: Invoice;
  totals: InvoiceTotals;
  lines: InvoiceLine[];
}

/** Kette des Originals im Plan (ManagedAdvancePlan), aus der sich die KOST1 der Umbuchungen ergibt (umbuchungKost1, #3909) */
export interface Kette {
  original: Invoice;
  /** Alle Belege, auch Ersatzrechnungen und Papierstornos: Auf jedem können Zahlungen stehen */
  invoices: Invoice[];
  totals: Map<string, InvoiceTotals>;
  /** Die Stornos und Korrekturen, die der Plan zählt */
  korrekturen: Invoice[];
  /** Tag, ab dem der Plan das Entgelt versteuert, nicht die Zahlungen (nur Soll); null, solange keine Leistung zählt */
  ausgefuehrtAm: string | null;
  /** Bis zur Rückzahlung gehaltene Steuer (advanceVatSchedule, „held“) */
  gehalten: AdvanceVatChange[];
  neu?: NeuerBeleg;
}

/** Die Kette des Originals mit ihren Steuerzeilen, samt dem neuen Beleg, wenn er zu ihr gehört */
export async function kette(originalId: string, q: Db | Tx, neu: NeuerBeleg | undefined) {
  const invoices = await family(originalId, q);
  const totals = await invoiceTotalsById(
    invoices.map((i) => i.id),
    q,
  );
  if (neu && (neu.invoice.id === originalId || invoices.some((i) => i.id === neu.invoice.correctsId))) {
    invoices.push(neu.invoice);
    totals.set(neu.invoice.id, neu.totals);
  }
  return { invoices, totals };
}
