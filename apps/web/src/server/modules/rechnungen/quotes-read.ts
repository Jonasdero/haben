import { quoteStatus as coreQuoteStatus, type QuoteListStatus } from "@haben/core";
import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import type { ExternalReference } from "./external-reference.ts";
import { invoiceDocumentTotalsById } from "./invoice-taxes.ts";
import { quoteChoices } from "./quote-choices.ts";
import type { Quote } from "./quote-draft-schema.ts";

/*
 * Angebote lesen: eines mit Positionen, Kontakt und Rechnungen, die Liste und die Suche über die externe Referenz. quoteBilling
 * liest nur den Stand der Abrechnung; den Bezug einer Rechnung zum Angebot und das Sperren regelt quote-billing.ts.
 */

export type { QuoteListStatus };

export async function findQuoteIdByReference(reference: ExternalReference): Promise<string | undefined> {
  const { quotes } = schema;
  const [quote] = await db
    .select({ id: quotes.id })
    .from(quotes)
    .where(and(eq(quotes.externalSource, reference.externalSource), eq(quotes.externalId, reference.externalId)));
  return quote?.id;
}

export async function getQuote(id: string, q: Db | Tx = db) {
  const [quote] = await q.select().from(schema.quotes).where(eq(schema.quotes.id, id));
  if (!quote) return null;
  const lines = await q.select().from(schema.quoteLines).where(eq(schema.quoteLines.quoteId, id)).orderBy(asc(schema.quoteLines.position));
  const [contact] = quote.contactId ? await q.select().from(schema.contacts).where(eq(schema.contacts.id, quote.contactId)) : [];
  const [invoice] = quote.invoiceId
    ? await q
        .select({ id: schema.invoices.id, number: schema.invoices.number, status: schema.invoices.status })
        .from(schema.invoices)
        .where(eq(schema.invoices.id, quote.invoiceId))
    : [];
  return {
    quote,
    lines,
    contact: contact ?? null,
    invoice: invoice ?? null,
    billing: await quoteBilling(id, quote.invoiceId, q),
    choices: await quoteChoices(id, q),
  };
}

/**
 * Rechnungen zu einem Angebot: Abschläge, Schlussrechnung und die Rechnung aus dem Angebot (auch ältere, die nur über
 * quotes.invoice_id verknüpft sind), mit Stornostatus
 */
export async function quoteBilling(quoteId: string, invoiceId: string | null, q: Db | Tx = db) {
  const rows = await q
    .select({
      id: schema.invoices.id,
      number: schema.invoices.number,
      status: schema.invoices.status,
      variant: schema.invoices.variant,
      paymentPlanRow: schema.invoices.paymentPlanRow,
      issueDate: schema.invoices.issueDate,
      gross: schema.invoices.gross,
      cancelled: sql<boolean>`exists (select 1 from invoices s where s.corrects_id = ${schema.invoices.id} and s.kind = 'storno' and s.status = 'final')`,
    })
    .from(schema.invoices)
    .where(
      and(
        eq(schema.invoices.kind, "rechnung"),
        invoiceId ? or(eq(schema.invoices.quoteId, quoteId), eq(schema.invoices.id, invoiceId)) : eq(schema.invoices.quoteId, quoteId),
      ),
    )
    .orderBy(asc(schema.invoices.issueDate), asc(schema.invoices.createdAt));
  // Beträge in der Währung des Angebots: Die Rechnungen daraus stehen in derselben Währung (#516)
  const totals = await invoiceDocumentTotalsById(
    rows.map((r) => r.id),
    q,
  );
  return rows.map((r) => ({ ...r, gross: totals.get(r.id)?.gross ?? r.gross }));
}

/** Status für die Liste; Regeln in @haben/core (lebenszyklus.ts) */
export function quoteStatus(quote: Pick<Quote, "status" | "decision" | "invoiceId" | "validUntil">, today: string): QuoteListStatus {
  return coreQuoteStatus(quote, today);
}

/** Angebotsliste; mit id nur dieses eine Angebot (REST-API), wie listInvoices */
export async function listQuotes(today: string, id?: string) {
  const rows = await db
    .select({
      id: schema.quotes.id,
      status: schema.quotes.status,
      number: schema.quotes.number,
      contactId: schema.quotes.contactId,
      issueDate: schema.quotes.issueDate,
      validUntil: schema.quotes.validUntil,
      net: schema.quotes.net,
      gross: schema.quotes.gross,
      currency: schema.quotes.currency,
      decision: schema.quotes.decision,
      invoiceId: schema.quotes.invoiceId,
      invoiceNumber: sql<string | null>`(select i.number from invoices i where i.id = ${schema.quotes.invoiceId})`,
      contactName: schema.contacts.name,
      buyerName: sql<string | null>`${schema.quotes.buyer} ->> 'name'`,
    })
    .from(schema.quotes)
    .leftJoin(schema.contacts, eq(schema.contacts.id, schema.quotes.contactId))
    .where(id ? eq(schema.quotes.id, id) : undefined)
    .orderBy(sql`${schema.quotes.number} desc nulls first`, desc(schema.quotes.createdAt));
  return rows.map((row) => ({ ...row, customer: row.buyerName ?? row.contactName ?? "–", listStatus: quoteStatus(row, today) }));
}
