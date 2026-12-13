import type { OwnInvoiceVerdict } from "@haben/core";
import { eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import { ownInvoiceHint, ownInvoiceRecord } from "./own-invoice.ts";
import { schreibePositionenAusBeleg } from "./positionen.ts";

/**
 * Ohne Felder aus E-Rechnung oder KI: nur der Hinweis auf die eigene Ausgangsrechnung aus der Textebene des PDFs;
 * ohne Erkennung bleibt der Beleg, wie er ist.
 */
export async function applyOwnInvoiceHint(actor: string, id: string, verdict: OwnInvoiceVerdict): Promise<void> {
  const hint = ownInvoiceHint(verdict);
  if (!hint) return;
  await withActor(actor, async (tx) => {
    const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, id)).for("update");
    if (!doc || doc.lockedAt) return;
    // Keine Ausgabe: die Positionen ohne Kategorie und ohne Privatanteil, die Beträge bleiben
    const amounts = await tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id));
    const fremd = doc.currency !== "EUR";
    await schreibePositionenAusBeleg(tx, id, { category: null, ownAccountId: null, privateShare: 0, fremd }, amounts);
    await tx
      .update(schema.documents)
      .set({
        category: null,
        ownAccountId: null,
        privateShare: 0,
        extractionStatus: "fertig",
        extractionError: hint,
        extraction: { eigeneRechnung: ownInvoiceRecord(verdict) },
        updatedAt: new Date(),
      })
      .where(eq(schema.documents.id, id));
  });
}
