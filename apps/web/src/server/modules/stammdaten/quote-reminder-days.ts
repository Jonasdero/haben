import { eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import { loadCompany } from "./company.ts";

/** Tage vor dem Ablauf, ab denen „Zu erledigen“ an offene Angebote erinnert (#4052); 0 = gar nicht */
export async function setQuoteReminderDays(actor: string, quoteReminderDays: number): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ quoteReminderDays, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}
