import { type Cents, type Kontenrahmen, type PostingLine, ueberzahlungFehler, ueberzahlungPosting, ueberzahlungText } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { BankError } from "./bank-error.ts";

/*
 * Überzahlung eines Kunden (#2333, packages/core/src/ueberzahlung.ts): Der Eingang über dem Rechnungsbetrag steht als
 * Zuordnung „ueberzahlung“ ohne Bezug auf Durchlaufende Posten, jede Rückzahlung als Zuordnung derselben Art mit Bezug
 * (overpayment_id). Offen ist, was die Überzahlung, ihre Gegenzeile, die Rückzahlungen und deren Gegenzeilen zusammen
 * ergeben; aufgehobene Zeilen heben sich so mit ihrer Gegenzeile auf.
 */

const a = schema.allocations;

/** Noch nicht zurückgezahlter Betrag einer Überzahlung (positiv) oder null, wenn die ID keine Überzahlung ist */
async function offenerBetrag(q: Db | Tx, overpaymentId: string): Promise<Cents | null> {
  const [row] = await q
    .select({ id: a.id })
    .from(a)
    .where(and(eq(a.id, overpaymentId), eq(a.kind, "ueberzahlung"), isNull(a.overpaymentId), isNull(a.reversesId)));
  if (!row) return null;
  const [summe] = await q
    .select({ offen: sql<number>`coalesce(sum(${a.amount}), 0)`.mapWith(Number) })
    .from(a)
    .where(sql`${a.id} = ${overpaymentId} or ${a.reversesId} = ${overpaymentId} or ${a.overpaymentId} = ${overpaymentId}`);
  return summe?.offen ?? 0;
}

/**
 * Buchung eines Teils eines Umsatzes als Überzahlung (Eingang) oder Rückzahlung (Ausgang mit Bezug). Sperrt die
 * Überzahlung, damit zwei Rückzahlungen zugleich sie nicht überziehen.
 */
export async function ueberzahlungBuchung(
  tx: Tx,
  kontenrahmen: Kontenrahmen,
  bank: { counterpartyName: string },
  overpaymentId: string | null | undefined,
  amount: Cents,
): Promise<{ lines: PostingLine[]; description: string; target: { overpaymentId?: string } }> {
  if (amount < 0 && overpaymentId) await tx.select({ id: a.id }).from(a).where(eq(a.id, overpaymentId)).for("update");
  const offen = amount < 0 && overpaymentId ? await offenerBetrag(tx, overpaymentId) : null;
  const fehler = ueberzahlungFehler(amount, overpaymentId, offen);
  if (fehler) throw new BankError(fehler);
  return {
    lines: ueberzahlungPosting(amount, kontenrahmen),
    description: ueberzahlungText(amount, bank.counterpartyName),
    target: amount < 0 && overpaymentId ? { overpaymentId } : {},
  };
}

/** Vor dem Aufheben: Eine Überzahlung mit Rückzahlungen bleibt, bis diese aufgehoben sind; sonst stünde sie im Minus */
export async function ueberzahlungAufhebenPruefen(tx: Tx, parts: { id: string; kind: string; overpaymentId: string | null; amount: Cents }[]) {
  for (const p of parts) {
    if (p.kind !== "ueberzahlung" || p.overpaymentId || p.amount <= 0) continue;
    const [rueck] = await tx
      .select({ summe: sql<number>`coalesce(sum(${a.amount}), 0)`.mapWith(Number) })
      .from(a)
      .where(eq(a.overpaymentId, p.id));
    if ((rueck?.summe ?? 0) !== 0) throw new BankError("Zu dieser Überzahlung ist eine Rückzahlung zugeordnet; hebe zuerst die Rückzahlung auf.");
  }
}

export type OffeneUeberzahlung = { id: string; datum: string; gegenpartei: string; betrag: Cents; offen: Cents };

/** Überzahlungen mit offenem Rest, älteste zuerst: die Auswahl für eine Rückzahlung */
export async function offeneUeberzahlungen(q: Db | Tx = db): Promise<OffeneUeberzahlung[]> {
  const rows = await q.execute<{ id: string; datum: string; gegenpartei: string; betrag: string; offen: string }>(sql`
    select u.id, coalesce(u.date, t.booking_date)::text as datum, t.counterparty_name as gegenpartei, u.amount as betrag,
      (select coalesce(sum(x.amount), 0) from allocations x where x.id = u.id or x.reverses_id = u.id or x.overpayment_id = u.id) as offen
    from allocations u join bank_transactions t on t.id = u.transaction_id
    where u.kind = 'ueberzahlung' and u.overpayment_id is null and u.reverses_id is null
    order by t.booking_date, u.created_at`);
  return [...rows]
    .map((r) => ({ id: r.id, datum: r.datum, gegenpartei: r.gegenpartei, betrag: Number(r.betrag), offen: Number(r.offen) }))
    .filter((r) => r.offen > 0);
}
