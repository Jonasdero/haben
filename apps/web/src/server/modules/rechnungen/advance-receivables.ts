import { advanceReceivables, isKapitalgesellschaft, type DeferredSettlement } from "@haben/core";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { advancePayments } from "./advance-payments.ts";

/** Nur der Nettoanteil der Zahlung erhöht vor Leistung die erhaltenen Anzahlungen. */
async function settlementsAt(ids: string[], cutoff: string, q: Db | Tx): Promise<DeferredSettlement[]> {
  const payments = await advancePayments(ids, q, { cutoff });
  return payments.map(({ invoiceId, date, amount, kind, shares }) => ({
    invoiceId,
    date,
    amount,
    kind: kind === "payment" ? "payment" : "writeOff",
    net: shares.reduce((sum, share) => sum + share.base, 0),
  }));
}

/** Nur der additive Bilanzweg; Quelle für OPOS, Journalgegenprobe und Restlaufzeiten. */
export async function advanceReceivablesAt(cutoff: string, q: Db | Tx = db) {
  const [company] = await q.select({ rechtsform: schema.company.rechtsform }).from(schema.company).where(eq(schema.company.id, 1));
  if (!company || !isKapitalgesellschaft(company.rechtsform)) return advanceReceivables([], [], [], cutoff);
  const i = schema.invoices;
  const invoices = await q
    .select({
      id: i.id,
      correctsId: i.correctsId,
      replacesInvoiceId: i.replacesInvoiceId,
      kind: i.kind,
      variant: i.variant,
      advanceType: i.advanceType,
      number: sql<string>`coalesce(${i.number},'')`,
      party: sql<string>`coalesce(${i.buyer}->>'name',${schema.contacts.name},'–')`,
      issueDate: i.issueDate,
      dueDate: i.dueDate,
      serviceFrom: i.serviceFrom,
      serviceTo: i.serviceTo,
      serviceDate: i.serviceDate,
      gross: i.gross,
    })
    .from(i)
    .leftJoin(schema.contacts, eq(schema.contacts.id, i.contactId))
    .where(and(eq(i.status, "final"), eq(i.advanceAccounting, "deferred")))
    .orderBy(asc(i.createdAt), asc(i.id));
  const ids = invoices.map((i) => i.id);
  if (!ids.length) return advanceReceivables([], [], [], cutoff);
  const deductions = await q
    .select({ invoiceId: schema.invoiceLines.invoiceId, advanceId: schema.invoiceLines.deductionOf })
    .from(schema.invoiceLines)
    .where(and(inArray(schema.invoiceLines.invoiceId, ids), isNotNull(schema.invoiceLines.deductionOf)));
  return advanceReceivables(
    invoices.map(({ serviceDate, serviceTo, serviceFrom, ...invoice }) => ({
      ...invoice,
      performanceDate: serviceDate ?? serviceTo ?? serviceFrom ?? invoice.issueDate,
    })),
    await settlementsAt(ids, cutoff, q),
    deductions.map((d) => ({ ...d, advanceId: d.advanceId! })),
    cutoff,
  );
}
