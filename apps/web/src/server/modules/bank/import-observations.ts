import { and, eq, inArray, or, sql } from "drizzle-orm";
import { inBloecken, ZEILEN_JE_BLOCK } from "../../db/in-bloecken.ts";
import { schema, type Tx } from "../../db/index.ts";
import { unter } from "./auto-umsaetze.ts";

type Observation = {
  ids?: readonly string[];
  hashes?: readonly { dedupHash: string; currency: string }[];
  /** Nur sperren, nicht als wieder geliefert zurückgeben: Umsätze, auf die der Import erst nach dem Audit verweist */
  alsoLock?: readonly string[];
};

/**
 * Vor dem Audit alle Umsätze, auf die der Import verweist, gemeinsam nach ID sperren, wie bei einer Verrechnung. Liefert nur
 * die wieder gelieferten (`ids`, `hashes`).
 */
export async function lockImportObservations(
  tx: Tx,
  accountId: string,
  days: readonly string[],
  { ids = [], hashes = [], alsoLock = [] }: Observation = {},
): Promise<string[]> {
  // Der alte Dubletten-Hash enthält keine Währung. Einen Abruf nur mit passender Währung belegen.
  const groups = new Map<string, Set<string>>();
  for (const { dedupHash, currency } of hashes) {
    const group = groups.get(currency) ?? new Set<string>();
    group.add(dedupHash);
    groups.set(currency, group);
  }
  const t = schema.bankTransactions;
  const observedIds = new Set(ids);
  // Kennungen und Hashes je als ein Array-Parameter statt in Blöcken: Die Sperre braucht eine Abfrage, damit die ID-Reihenfolge für alle gilt
  const filter = or(
    days.length ? inArray(t.bookingDate, days) : undefined,
    observedIds.size || alsoLock.length ? unter(t.id, [...observedIds, ...alsoLock]) : undefined,
    ...[...groups].map(([currency, group]) => and(eq(t.currency, currency), sql`${t.dedupHash} = any(${sql.param([...group])}::text[])`)),
  );
  if (!filter) return [];
  const rows = await tx
    .select({ id: t.id, currency: t.currency, hash: t.dedupHash })
    .from(t)
    .where(and(eq(t.bankAccountId, accountId), filter))
    .orderBy(t.id)
    .for("key share");
  return rows.filter(({ id, currency, hash }) => observedIds.has(id) || groups.get(currency)?.has(hash)).map(({ id }) => id);
}

/** Neue Zeilen sind bereits über ihren Import verbunden, hier nur wieder gelieferte Zeilen speichern. */
export async function recordImportObservations(tx: Tx, bankImportId: string, ids: string[]) {
  const rows = [...new Set(ids)].map((transactionId) => ({ bankImportId, transactionId }));
  await inBloecken(rows, (block) => tx.insert(schema.bankImportTransactions).values(block), ZEILEN_JE_BLOCK);
}
