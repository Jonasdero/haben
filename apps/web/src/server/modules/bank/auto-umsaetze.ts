// Fragen an einen Umsatz, bevor die Automatik ihn bucht (auto-zuordnung.ts, auto-ruecklastschrift.ts, auto-geldtransit.ts, auto-gebuehren.ts)

import { and, eq, inArray, isNull, notExists, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db, schema, type Db, type Tx } from "../../db/index.ts";

/**
 * Die IDs als ein Array-Parameter statt als Liste: Alle offenen Eingänge können mehr sein, als der Treiber Parameter je
 * Abfrage nimmt (65 533), wie in rechnungen/zahlungsstand.ts
 */
export const unter = (spalte: AnyPgColumn, ids: readonly string[]): SQL => sql`${spalte} = any(${sql.param([...ids])}::uuid[])`;

/** Keine geänderte Lieferung zum Umsatz, die noch zu klären ist: Betrag oder Datum können sich noch ändern */
export function ohneOffenenKonflikt(transactionId: AnyPgColumn): SQL {
  const { importConflicts: c, importMovements: m, importResolutions: r } = schema;
  return notExists(
    db
      .select({ id: c.id })
      .from(c)
      .innerJoin(m, eq(m.id, c.movementId))
      .leftJoin(r, eq(r.conflictId, c.id))
      .where(and(eq(m.transactionId, transactionId), isNull(r.id))),
  );
}

/**
 * Ob einer der Umsätze eine Zuordnung hat oder hatte, etwa aus einem gleichzeitigen Lauf (Import und stündlicher Lauf) oder
 * von Hand
 */
export async function zugeordnet(transactionIds: string[], q: Db | Tx = db): Promise<boolean> {
  const { allocations } = schema;
  const [zeile] = await q.select({ id: allocations.id }).from(allocations).where(inArray(allocations.transactionId, transactionIds)).limit(1);
  return zeile !== undefined;
}
