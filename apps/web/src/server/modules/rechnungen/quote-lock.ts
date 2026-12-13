import { quoteEditProblem } from "@haben/core";
import { eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import type { Quote } from "./quote-draft-schema.ts";
import { QuoteError } from "./quote-error.ts";

/*
 * Sperren eines Angebots für die Transaktion: der Entwurf zum Ändern, jedes Angebot für Antwort und Rechnung. Mehrere Angebote
 * in fester Reihenfolge sperrt lockQuotes (quote-billing.ts).
 */

/** Sperrt den Entwurf für die Transaktion; auch für seine Anhänge (quote-attachments.ts) */
export async function lockDraft(tx: Tx, id: string): Promise<Quote> {
  const [quote] = await tx.select().from(schema.quotes).where(eq(schema.quotes.id, id)).for("update");
  if (!quote) throw new QuoteError("Angebot nicht gefunden.");
  const problem = quoteEditProblem(quote);
  if (problem) throw new QuoteError(problem);
  return quote;
}

export async function lockQuote(tx: Tx, id: string): Promise<Quote> {
  const [quote] = await tx.select().from(schema.quotes).where(eq(schema.quotes.id, id)).for("update");
  if (!quote) throw new QuoteError("Angebot nicht gefunden.");
  return quote;
}
