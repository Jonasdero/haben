import { eq } from "drizzle-orm";
import { z } from "zod";
import { KARTEN, KARTEN_AB_WERK, type Karte, kartenLesen } from "../../../lib/uebersicht-karten.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";

/** Jede Karte genau einmal, damit in der gespeicherten Liste nur fehlt, was ein späteres Update bringt */
export const overviewCardsSchema = z
  .array(z.object({ id: z.enum(KARTEN.map(({ id }) => id)), sichtbar: z.boolean() }))
  .refine((karten) => karten.length === KARTEN.length && new Set(karten.map(({ id }) => id)).size === KARTEN.length, "Jede Karte muss genau einmal vorkommen.");

/** Reihenfolge und Sichtbarkeit der Karten auf der Übersicht dieses Benutzers (#4067) */
export async function loadOverviewCards(userId: string): Promise<readonly Karte[]> {
  const [row] = await db.select({ overviewCards: schema.user.overviewCards }).from(schema.user).where(eq(schema.user.id, userId));
  return kartenLesen(row?.overviewCards ?? null);
}

/** Wie ab Werk gewählt, bleibt nichts gespeichert: Ändert ein Update die Vorgabe, gilt dann die neue */
export async function saveOverviewCards(userId: string, karten: readonly Karte[]): Promise<void> {
  const abWerk = KARTEN_AB_WERK.every(({ id, sichtbar }, index) => karten[index]?.id === id && karten[index].sichtbar === sichtbar);
  await withActor(userId, (tx) =>
    tx
      .update(schema.user)
      .set({ overviewCards: abWerk ? null : [...karten] })
      .where(eq(schema.user.id, userId)),
  );
}
