import { addDays, quoteReminderProblem } from "@haben/core";
import { and, asc, between, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { quoteFollowUpColumns, replacedBySql } from "./quotes-read.ts";

/*
 * Offene Angebote vor dem Ablauf (#4052): was „Zu erledigen“ meldet und wann „Nachfassen“ geht. Die Regeln stehen in
 * @haben/core (lebenszyklus.ts), hier kommen nur die Fakten aus der Datenbank. Gesendet wird immer von Hand (invoice-mail.ts).
 */

const { quotes } = schema;

/** Fakten für quoteReminderProblem */
const facts = {
  status: quotes.status,
  decision: quotes.decision,
  invoiceId: quotes.invoiceId,
  validUntil: quotes.validUntil,
  replacedBy: replacedBySql,
  followUpInvoice: quoteFollowUpColumns.invoice,
  followUpConfirmation: quoteFollowUpColumns.orderConfirmation,
};

type Facts = Pick<typeof quotes.$inferSelect, "status" | "decision" | "invoiceId" | "validUntil"> & {
  replacedBy: string | null;
  followUpInvoice: boolean;
  followUpConfirmation: boolean;
};

const problemOf = (quote: Facts, today: string) =>
  quoteReminderProblem(quote, { invoice: quote.followUpInvoice, orderConfirmation: quote.followUpConfirmation }, today);

/** Was gegen das Nachfassen spricht; null = in Ordnung */
export async function quoteReminderProblemOf(quoteId: string, today: string): Promise<string | null> {
  const [quote] = await db.select(facts).from(quotes).where(eq(quotes.id, quoteId));
  return quote ? problemOf(quote, today) : "Angebot nicht gefunden.";
}

/**
 * Angebote, an die „Zu erledigen“ erinnert, das früheste zuerst: offen, höchstens die eingestellten Tage vor dem Ablauf und
 * noch nicht nachgefasst. Ein gescheiterter Versand zählt nicht, ein erneut gesendetes Angebot auch nicht.
 */
export async function expiringQuotes(today: string) {
  const { quoteReminderDays: days } = await loadCompany();
  if (days === 0) return [];
  const rows = await db
    .select({ id: quotes.id, number: quotes.number, customer: sql<string | null>`${quotes.buyer} ->> 'name'`, ...facts })
    .from(quotes)
    .where(
      and(
        eq(quotes.status, "final"),
        isNull(quotes.decision),
        between(quotes.validUntil, today, addDays(today, days)),
        sql`not exists (select 1 from mail_log m where m.quote_id = quotes.id and m.kind = 'nachfassen' and m.ok)`,
      ),
    )
    .orderBy(asc(quotes.validUntil), asc(quotes.number));
  return rows
    .filter((quote) => problemOf(quote, today) === null)
    .map(({ id, number, validUntil, customer }) => ({ id, number: number!, validUntil, customer: customer ?? "" }));
}
