// Vorrat für die eindeutige Gegenbuchung eines Geldtransits (Bankliste, Sammelbestätigung #2856)
import { and, inArray, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { bankDuplicateProposalEligibleSql, bankOpenAmountSql as openAmountSql } from "../../db/bank-open.ts";

/**
 * Offene Umsätze aller eigenen Konten mit einem der Beträge im Zeitraum: der Vorrat, aus dem die Liste für mehrere
 * Umsätze auf einmal die eindeutige Gegenbuchung eines Geldtransits sucht (eindeutigeGegenbuchung im Core). Eine Abfrage,
 * nicht eine je Zeile.
 */
export async function offeneUebertragsKandidaten(amounts: readonly number[], von: string, bis: string, q: Db | Tx = db) {
  if (amounts.length === 0) return [];
  return q
    .select({
      id: schema.bankTransactions.id,
      bankAccountId: schema.bankTransactions.bankAccountId,
      bookingDate: schema.bankTransactions.bookingDate,
      amount: schema.bankTransactions.amount,
      counterpartyIban: schema.bankTransactions.counterpartyIban,
      // Gegenpartei und Zweck braucht die Liste, um die Gegenbuchung eines Kartenausgleichs zu erkennen (#521)
      counterpartyName: schema.bankTransactions.counterpartyName,
      purpose: schema.bankTransactions.purpose,
      open: openAmountSql.mapWith(Number),
    })
    .from(schema.bankTransactions)
    .where(
      and(
        inArray(schema.bankTransactions.amount, [...amounts]),
        // ±10 Tage: Gegenbuchung darf ±5 Tage entfernt liegen, ihre Rückprüfung auf weitere Partner wieder ±5 Tage
        sql`${schema.bankTransactions.bookingDate} between ${von}::date - 10 and ${bis}::date + 10`,
        sql`${schema.bankTransactions.bankAccountId} in (select id from bank_accounts where excluded_at is null)`,
        bankDuplicateProposalEligibleSql,
      ),
    );
}
