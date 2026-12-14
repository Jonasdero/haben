import { recordedTaxShares, type TaxShare } from "@haben/core";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { invoicePaymentGroups } from "./advance-payment-group.ts";
import { invoiceTotalsById } from "./invoice-taxes.ts";
import { mixNachVerrechnungen } from "./verrechnung-steuermix.ts";

/*
 * Zahlungsstand von Rechnungen und Belegen aus den Nebenbüchern der Bank (Zuordnungen, Ausbuchungen, Kassenbuch,
 * Verrechnungen), nur lesend. Geschrieben werden sie in bank; gelesen wird hier, weil rechnungen unter bank steht und
 * Liste und Festschreiben den Stand brauchen.
 */

/**
 * Die IDs als ein Array-Parameter (`= any(…)`) statt als Liste: Der Treiber nimmt höchstens 65 533 Parameter je Abfrage,
 * und die Abfragen hier nennen die IDs je Tabelle; die Belegliste fragt alle Bankbelege auf einmal ab (#2187)
 */
const inIds = (ids: string[]) => sql`= any(${sql.param(ids)}::uuid[])`;

/**
 * Erledigter Betrag je Rechnung bzw. Beleg: Zuordnungen und Ausbuchungen (Skonto, Forderungsausfall), Vorzeichen
 * wie auf dem Konto. Ausbuchungen bewegen kein Geld, zählen für „offen“ aber wie eine Zahlung. Bei Rechnungen auch die
 * Bareinnahmen im Kassenbuch (samt Gegenzeilen) und die Verrechnung mit einer Kundenkorrektur (#877); bar bezahlte Belege
 * sind schon beim Buchen bezahlt und zählen hier nicht.
 *
 * Mit `bis` zählt nur, was bis einschließlich dieses Tages wirkt (offene Posten zum Stichtag, #1110): Zuordnungen an
 * ihrem eigenen Tag, sonst am Buchungstag des Umsatzes (#782).
 */
export async function paidByTarget(column: "invoice_id" | "document_id", ids: string[], q: Db | Tx = db, bis?: string): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const col = sql.raw(column);
  const alle = inIds(ids);
  const bisTag = (spalte: string) => (bis ? sql` and ${sql.raw(spalte)} <= ${bis}` : sql``);
  const cash = column === "invoice_id" ? sql`union all select invoice_id as id, amount from cash_entries where invoice_id ${alle}${bisTag("date")}` : sql``;
  // Verrechnungen: zwischen Belegen (#274) und zwischen Ausgangsrechnung und Kundenkorrektur (#877)
  const verrechnet =
    column === "document_id"
      ? sql`union all select document_id as id, amount from document_settlements where document_id ${alle}${bisTag("date")}`
      : sql`union all select invoice_id as id, amount from invoice_settlements where invoice_id ${alle}${bisTag("date")}`;
  const zuordnungen = bis
    ? sql`select a.${col} as id, a.amount from allocations a join bank_transactions b on b.id = a.transaction_id
          where a.${col} ${alle} and coalesce(a.date, b.booking_date) <= ${bis}`
    : sql`select ${col} as id, amount from allocations where ${col} ${alle}`;
  const ausbuchungen = bis
    ? sql`union all select ${col} as id, amount from write_offs where ${col} ${alle} and date <= ${bis}`
    : sql`union all select ${col} as id, amount from write_offs where ${col} ${alle}`;
  const rows = await q.execute<{ id: string; paid: string }>(
    sql`select id, sum(amount) as paid from (
          ${zuordnungen}
          ${ausbuchungen}
          ${verrechnet}
          ${cash}
        ) settled group by 1`,
  );
  return new Map([...rows].map((r) => [r.id, Number(r.paid)]));
}

export async function invoicePayments(ids: string[], q: Db | Tx = db, bis?: string) {
  // Der Zahlungszeitpunkt kann vor dem Ausstellungsdatum des Belegs liegen, um dessen Leistung es geht.
  const groups = await invoicePaymentGroups(ids, q, bis !== undefined);
  const paid = await paidByTarget("invoice_id", [...new Set([...groups.values()].flat())], q, bis);
  return new Map(
    [...groups]
      .filter(([, group]) => group.some((id) => paid.has(id)))
      .map(([id, group]) => [id, group.reduce((sum, target) => sum + (paid.get(target) ?? 0), 0)]),
  );
}

/** Ausgebuchte Beträge je Rechnung (Skonto und Forderungsausfall, Gegenzeilen abgezogen) */
export async function invoiceWrittenOff(ids: string[], q: Db | Tx = db): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await q
    .select({ id: schema.writeOffs.invoiceId, sum: sql<string>`sum(${schema.writeOffs.amount})` })
    .from(schema.writeOffs)
    .where(inArray(schema.writeOffs.invoiceId, ids))
    .groupBy(schema.writeOffs.invoiceId);
  return new Map(rows.filter((r) => Number(r.sum) !== 0).map((r) => [r.id!, Number(r.sum)]));
}

/**
 * Ausgebuchtes Entgelt einer Rechnung, gesamt und je Steuersatz: Skonto und Forderungsausfall, Gegenzeilen abgezogen.
 * Ohne Kursdifferenz, die nur den Euro-Betrag einer bezahlten Fremdwährungsforderung ausgleicht und kein Entgelt mindert.
 * Die Anteile je Satz wie in Voranmeldung und EÜR (recordedTaxShares): gespeichert, sonst nach dem Mix der Rechnung
 * nach ihren Verrechnungen. Mit `bis` nur, was bis einschließlich dieses Tages gebucht ist, Aufhebungen eingeschlossen.
 */
export async function invoiceEntgeltWrittenOff(id: string, q: Db | Tx = db, bis?: string): Promise<{ amount: number; shares: TaxShare[] }> {
  const rows = await q
    .select({ amount: schema.writeOffs.amount, taxShares: schema.writeOffs.taxShares, taxSharesInvoiceId: schema.writeOffs.taxSharesInvoiceId })
    .from(schema.writeOffs)
    .where(
      and(
        eq(schema.writeOffs.invoiceId, id),
        inArray(schema.writeOffs.kind, ["skonto", "forderungsausfall"]),
        bis ? lte(schema.writeOffs.date, bis) : undefined,
      ),
    );
  if (rows.length === 0) return { amount: 0, shares: [] };
  const totals = (await invoiceTotalsById([id], q)).get(id)!;
  // Nach Verrechnungen gilt der Rest-Mix, wie in Voranmeldung, EÜR und Bankabgleich (mixNachVerrechnungen)
  const mixe = (await mixNachVerrechnungen(new Map([[id, totals]]), q)).get(id) ?? [totals];
  const jeSatz = new Map<number, TaxShare>();
  for (const row of rows) {
    for (const share of recordedTaxShares(totals, row.amount, row.taxSharesInvoiceId === id ? row.taxShares : null, mixe)) {
      const bisher = jeSatz.get(share.rate) ?? { rate: share.rate, base: 0, tax: 0 };
      jeSatz.set(share.rate, { rate: share.rate, base: bisher.base + share.base, tax: bisher.tax + share.tax });
    }
  }
  return { amount: rows.reduce((sum, row) => sum + row.amount, 0), shares: [...jeSatz.values()] };
}

/** Als Forderungsausfall ausgebuchte Beträge je Rechnung (Gegenzeilen abgezogen) */
export async function invoiceLosses(ids: string[], q: Db | Tx = db, bis?: string): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await q
    .select({ id: schema.writeOffs.invoiceId, sum: sql<string>`sum(${schema.writeOffs.amount})` })
    .from(schema.writeOffs)
    .where(and(inArray(schema.writeOffs.invoiceId, ids), eq(schema.writeOffs.kind, "forderungsausfall"), bis ? lte(schema.writeOffs.date, bis) : undefined))
    .groupBy(schema.writeOffs.invoiceId);
  return new Map(rows.map((r) => [r.id!, Number(r.sum)]));
}

/**
 * Datum der letzten Zahlung oder Ausbuchung je Rechnung (Bank, Kasse, Skonto, Forderungsausfall), für „Bezahlt am …“;
 * wie invoicePayments über die Zahlungsgruppe, damit der Ersatz-Schluss die Zahlungen am alten Schluss mitzählt (#750)
 */
export async function invoiceLastSettledOn(ids: string[], q: Db | Tx = db): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const groups = await invoicePaymentGroups(ids, q);
  const byTarget = await letzterTagJeZiel("invoice_id", [...new Set([...groups.values()].flat())], q);
  const result = new Map<string, string>();
  for (const [id, group] of groups) {
    // JJJJ-MM-TT: das späteste Datum ist das letzte nach dem Sortieren
    const last = group
      .flatMap((target) => byTarget.get(target) ?? [])
      .sort()
      .at(-1);
    if (last) result.set(id, last);
  }
  return result;
}

/**
 * Datum der letzten Zahlung, Ausbuchung (Skonto) oder Verrechnung je Beleg, für „Bezahlt am …“ in der Belegliste (#2187);
 * dieselbe Abfrage wie bei der Rechnung, statt der Kasse mit den Verrechnungen zwischen Belegen (wie paidByTarget)
 */
export async function documentLastSettledOn(ids: string[], q: Db | Tx = db): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  return letzterTagJeZiel("document_id", ids, q);
}

/**
 * Spätester Tag je Rechnung bzw. Beleg: Zuordnungen am Buchungstag des Umsatzes, Ausbuchungen, Kasse bzw. Verrechnungen.
 * Nur, was noch gilt: Gegenzeilen und aufgehobene Zeilen zählen nicht, sonst stünde nach einer Aufhebung deren Tag da (#2187)
 */
async function letzterTagJeZiel(column: "invoice_id" | "document_id", ids: string[], q: Db | Tx): Promise<Map<string, string>> {
  const col = sql.raw(column);
  const alle = inIds(ids);
  const gilt = (tabelle: string, alias: string) =>
    sql.raw(`${alias}.reverses_id is null and not exists (select 1 from ${tabelle} r where r.reverses_id = ${alias}.id)`);
  const dazu =
    column === "invoice_id"
      ? sql`union all select c.invoice_id as id, c.date as d from cash_entries c where c.invoice_id ${alle} and ${gilt("cash_entries", "c")}`
      : sql`union all select s.document_id as id, s.date as d from document_settlements s where s.document_id ${alle} and ${gilt("document_settlements", "s")}`;
  const rows = await q.execute<{ id: string; settled_on: string }>(
    sql`select id, max(d)::text as settled_on from (
          select a.${col} as id, t.booking_date as d from allocations a join bank_transactions t on t.id = a.transaction_id
            where a.${col} ${alle} and ${gilt("allocations", "a")}
          union all select w.${col} as id, w.date as d from write_offs w where w.${col} ${alle} and ${gilt("write_offs", "w")}
          ${dazu}
        ) settled group by 1`,
  );
  return new Map([...rows].map((r) => [r.id, r.settled_on]));
}

/**
 * Zahlungseingänge je Rechnung mit Tag und Betrag (Bank am Buchungstag des Umsatzes, Kasse), für die Zahlungsdauer in den
 * Auswertungen, dazu Rechnungsdatum und Fälligkeit der Rechnung, die der Kunde bezahlt hat. Wie `invoiceLastSettledOn` über
 * die Zahlungsgruppe und nur, was noch gilt: Gegenzeilen und aufgehobene Zeilen zählen nicht. Bei einer ersetzten Rechnung
 * zählen Datum und Frist der ursprünglichen, die Zahlungen können vor der Ersatzrechnung liegen. Ausbuchungen (Skonto,
 * Forderungsausfall) und Verrechnungen sind kein Geldeingang und fehlen.
 */
export async function invoicePaymentDates(
  ids: string[],
  q: Db | Tx = db,
): Promise<Map<string, { zahlungen: { datum: string; betrag: number }[]; issueDate: string; dueDate: string }>> {
  if (ids.length === 0) return new Map();
  const groups = await invoicePaymentGroups(ids, q);
  const alle = inIds([...new Set([...groups.values()].flat())]);
  const gilt = (tabelle: string, alias: string) =>
    sql.raw(`${alias}.reverses_id is null and not exists (select 1 from ${tabelle} r where r.reverses_id = ${alias}.id)`);
  const rows = await q.execute<{ id: string; datum: string; betrag: string }>(
    sql`select id, d::text as datum, sum(amount) as betrag from (
          select a.invoice_id as id, t.booking_date as d, a.amount from allocations a join bank_transactions t on t.id = a.transaction_id
            where a.invoice_id ${alle} and ${gilt("allocations", "a")}
          union all select c.invoice_id as id, c.date as d, c.amount from cash_entries c where c.invoice_id ${alle} and ${gilt("cash_entries", "c")}
        ) eingang group by id, d order by d`,
  );
  const jeZiel = new Map<string, { datum: string; betrag: number }[]>();
  for (const r of rows) jeZiel.set(r.id, [...(jeZiel.get(r.id) ?? []), { datum: r.datum, betrag: Number(r.betrag) }]);
  const rechnungen = new Map(
    (
      await q
        .select({
          id: schema.invoices.id,
          issueDate: schema.invoices.issueDate,
          dueDate: schema.invoices.dueDate,
          replacesId: schema.invoices.replacesInvoiceId,
        })
        .from(schema.invoices)
        .where(inArray(schema.invoices.id, [...new Set([...groups.values()].flat())]))
    ).map((r) => [r.id, r] as const),
  );
  return new Map(
    [...groups].map(([id, group]) => {
      const ursprung = group.flatMap((ziel) => rechnungen.get(ziel) ?? []).find((r) => !r.replacesId || !group.includes(r.replacesId))!;
      return [id, { zahlungen: group.flatMap((ziel) => jeZiel.get(ziel) ?? []), issueDate: ursprung.issueDate, dueDate: ursprung.dueDate }];
    }),
  );
}
