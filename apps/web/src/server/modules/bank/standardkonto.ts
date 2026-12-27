import { asc, eq, or } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import { BankError } from "./bank-error.ts";

/**
 * Standardkonto (#3755): das Konto, das „Bank“ beim Öffnen zeigt, wenn die Adresse keines nennt. Die Wahl gilt für die
 * Installation, nicht je Benutzer. Stilllegen und Ausschließen nehmen sie zurück (konto-stilllegen.ts,
 * konto-ausschliessen.ts); höchstens eines lässt die Datenbank zu (Index bank_accounts_one_default).
 */

export const defaultAccountSchema = z.object({ id: z.uuid(), openByDefault: z.boolean() });

export async function setDefaultAccount(actor: string, input: z.input<typeof defaultAccountSchema>): Promise<void> {
  const { id, openByDefault } = defaultAccountSchema.parse(input);
  const t = schema.bankAccounts;
  await withActor(actor, async (tx) => {
    // Altes und neues Standardkonto gleich zusammen und nach ID, wie die Automatik ihre Konten (auto-geldtransit.ts)
    const konten = await tx
      .select()
      .from(t)
      .where(or(eq(t.id, id), eq(t.openByDefault, true)))
      .orderBy(asc(t.id))
      .for("update");
    const account = konten.find((konto) => konto.id === id);
    if (!account) throw new BankError("Konto nicht gefunden.");
    if (openByDefault) {
      if (account.excludedAt) throw new BankError(`${account.name} ist ausgeschlossen und lässt sich nicht beim Öffnen zeigen.`);
      if (account.closedOn) throw new BankError(`${account.name} ist stillgelegt und lässt sich nicht beim Öffnen zeigen.`);
      // Zuerst die alte Wahl zurücknehmen, der Index lässt nur eine zu
      await tx.update(t).set({ openByDefault: false }).where(eq(t.openByDefault, true));
    }
    await tx.update(t).set({ openByDefault }).where(eq(t.id, id));
  });
}
