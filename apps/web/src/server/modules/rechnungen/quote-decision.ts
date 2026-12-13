import { quoteDecisionProblem } from "@haben/core";
import { and, asc, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { activeDeliveryNote } from "./delivery-note-changes.ts";
import { storeQuoteChoices } from "./quote-choices.ts";
import { QuoteError } from "./quote-error.ts";
import { lockQuote } from "./quote-lock.ts";

/**
 * Nummer eines festgeschriebenen Lieferscheins zu einer Auftragsbestätigung des Angebots (#2479), sonst null. Ein stornierter
 * oder ersetzter hält die Antwort nicht mehr fest (#2711): Er zählt auch nicht mehr als geliefert.
 */
async function deliveredNote(tx: Tx, quoteId: string): Promise<string | null> {
  const notes = schema.deliveryNotes;
  const [row] = await tx
    .select({ number: notes.number })
    .from(notes)
    .innerJoin(schema.orderConfirmations, eq(schema.orderConfirmations.id, notes.orderConfirmationId))
    .where(and(eq(schema.orderConfirmations.quoteId, quoteId), activeDeliveryNote("delivery_notes")))
    .orderBy(asc(notes.createdAt))
    .limit(1);
  return row?.number ?? null;
}

/**
 * Antwort des Kunden festhalten oder zurücknehmen; nicht mehr, sobald eine Rechnung daraus entstanden ist. Mit der Annahme
 * die Auswahl optionaler und alternativer Positionen (`choices`, Positionsnummern), ohne Annahme fällt sie weg. Ist zum
 * Auftrag schon ein Lieferschein festgeschrieben, bleibt „angenommen“ (#2479).
 */
export async function setQuoteDecision(actor: string, id: string, decision: "angenommen" | "abgelehnt" | null, choices: number[] | null = null): Promise<void> {
  await withActor(actor, async (tx) => {
    const quote = await lockQuote(tx, id);
    const problem = quoteDecisionProblem(quote);
    if (problem) throw new QuoteError(problem);
    if (quote.decision === "angenommen" && decision !== "angenommen") {
      const note = await deliveredNote(tx, id);
      if (note) throw new QuoteError(`Zum Auftrag ist Lieferschein ${note} festgeschrieben; die Antwort „angenommen“ bleibt deshalb.`);
    }
    await tx
      .update(schema.quotes)
      .set({ decision, decidedAt: decision ? new Date() : null, updatedAt: new Date() })
      .where(eq(schema.quotes.id, id));
    if (decision !== "angenommen") await storeQuoteChoices(tx, id, []);
    else if (choices) await storeQuoteChoices(tx, id, choices);
  });
}
