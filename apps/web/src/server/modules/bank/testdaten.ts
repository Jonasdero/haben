import { and, eq, isNotNull, like } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import { STRIPE_TESTKONTO } from "../../../lib/stripe-testkonto.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { BankError } from "./bank-error.ts";

/**
 * Konten mit Testdaten von Stripe (#4175): aus einer Verbindung, auch vor dem ersten Abruf, oder aus der Quelle, auch nach dem
 * Entfernen der Verbindung.
 */
export async function testkonten(q: Tx | Db = db): Promise<string[]> {
  const { importSources: s, pspConnections: c } = schema;
  const test = `%${STRIPE_TESTKONTO}`;
  const rows = await union(
    q
      .select({ id: c.bankAccountId })
      .from(c)
      .where(and(eq(c.provider, "stripe"), like(c.accountId, test), isNotNull(c.bankAccountId))),
    q
      .select({ id: s.bankAccountId })
      .from(s)
      .where(and(eq(s.provider, "stripe"), like(s.externalAccountId, test))),
  );
  return rows.flatMap(({ id }) => (id ? [id] : []));
}

/** Echte Umsätze aus einer Datei ließen sich von Testdaten nicht mehr trennen; das Konto ist gesperrt */
export async function keineTestdatenImKonto(tx: Tx, accountId: string) {
  if ((await testkonten(tx)).includes(accountId)) throw new BankError("Das Konto enthält Testdaten von Stripe und nimmt keine Datei an.");
}
