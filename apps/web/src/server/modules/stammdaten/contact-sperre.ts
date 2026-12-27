import { asc, inArray } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";

/**
 * Sperrt Kontakte, die der Vorgang gleich ändert oder auf die er gleich verweist, nach ihrer id und vor dem ersten Schreiben.
 * Danach hält er die Audit-Kette; sperrte er den Kontakt erst dann, warteten er und eine Änderung daran im Kreis (#4049,
 * docs/architektur.md: Reihenfolge der Sperren). `no key update` statt `update`: Belege, die nur auf den Kontakt verweisen,
 * halten die Kette oft schon und dürfen hier nicht warten. Erst das Schreiben von Debitor oder Kreditor (Unique-Index) wartet
 * auf neue Verweise. Der Export nennt einen Kontakt je Buchung, gesperrt wird jeder einmal: Postgres nimmt höchstens 65.534
 * Parameter je Abfrage.
 */
export async function lockContacts(tx: Tx, ids: readonly string[]): Promise<void> {
  const { contacts } = schema;
  const einmal = [...new Set(ids)];
  if (einmal.length > 0) await tx.select({ id: contacts.id }).from(contacts).where(inArray(contacts.id, einmal)).orderBy(asc(contacts.id)).for("no key update");
}
