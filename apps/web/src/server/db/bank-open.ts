import { sql } from "drizzle-orm";
import * as schema from "./schema.ts";

/**
 * Für Abfragen auf `bank_transactions`: Der Umsatz steckt in einer gültigen Verrechnung mit einem gegenläufigen Umsatz
 * (#457, Funktion haben_bank_neutralized in drizzle/). Er gilt dann als erledigt, ohne Zuordnung und ohne Buchung.
 */
// Tabelle ausdrücklich nennen: in der Spaltenliste schreibt drizzle nur "id", das träfe in Unterabfragen a.id.
// Beide Funktionen verlangen einen Eintrag zum Umsatz. Ob es einen gibt, steht hier davor (#4129), sonst ruft PostgreSQL sie für
// jede Zeile auf. `case` legt die Reihenfolge fest, mit `and` dürfte PostgreSQL die Funktion vorziehen (Handbuch, 4.2.14).
// Zwei `exists` statt eines `or` darin: Nur eine einfache Gleichheit prüft PostgreSQL über eine Hashtabelle.
export const bankNeutralizedSql = sql<boolean>`(case
  when exists (select 1 from bank_neutralizations vn where vn.transaction_id = ${schema.bankTransactions}.id)
    or exists (select 1 from bank_neutralizations vn where vn.counter_transaction_id = ${schema.bankTransactions}.id)
  then haben_bank_neutralized(${schema.bankTransactions}.id) else false end)`;
export const bankDuplicateConfirmedSql = sql<boolean>`(case
  when exists (select 1 from bank_duplicate_reviews vd where vd.transaction_id = ${schema.bankTransactions}.id)
  then haben_bank_duplicate(${schema.bankTransactions}.id) else false end)`;

/**
 * Noch nicht erledigter Teil eines Umsatzes: Betrag minus Zuordnungen, null bei einem verrechneten Umsatz. Bankabgleich,
 * Kontenliste und die Vorprüfung der Voranmeldung rechnen damit gleich.
 */
export const bankOpenAmountSql = sql<number>`(case when ${bankNeutralizedSql} or ${bankDuplicateConfirmedSql} then 0 else ${schema.bankTransactions.amount} - coalesce((select sum(a.amount) from allocations a where a.transaction_id = ${schema.bankTransactions}.id), 0) end)`;

/** Der Umsatz steht auf keinem nicht stornierten Kontoauszug (#2546) */
export const bankOhneAuszugSql = sql<boolean>`not exists (select 1 from bank_statement_transactions v
  where v.transaction_id = ${schema.bankTransactions}.id
    and not exists (select 1 from bank_statement_cancellations c where c.statement_id = v.statement_id))`;

/**
 * Für Abfragen auf `bank_transactions` und `bank_imports`: das Konto gehört zu dieser Firma. Ein ausgeschlossenes Konto
 * (#462) fehlt in Abgleich, Vorprüfung und Jahresauswahl der Auswertungen; seine Umsätze bleiben in der Datenbank. Für das Jahresarchiv gilt
 * `bankAccountArchivedSql`.
 */
export const bankAccountIncludedSql = (accountIdColumn: string) =>
  sql.raw(`${accountIdColumn} not in (select id from bank_accounts where excluded_at is not null)`);

/**
 * Für das Jahresarchiv: das Konto gehört zu dieser Firma, oder ein Umsatz des ausgeschlossenen Kontos war schon einmal
 * zugeordnet, verrechnet oder ausgebucht (#580). Das ist dann aufgehoben (Trigger), bleibt aber samt Gegenzeile stehen und braucht
 * im Archiv seine Umsätze.
 */
export const bankAccountArchivedSql = (accountIdColumn: string) =>
  sql.raw(`${accountIdColumn} in (select k.id from bank_accounts k where k.excluded_at is null or exists (
    select 1 from bank_transactions u where u.bank_account_id = k.id and (
      exists (select 1 from allocations z where z.transaction_id = u.id)
      or exists (select 1 from bank_neutralizations v where u.id in (v.transaction_id, v.counter_transaction_id))
      or exists (select 1 from write_offs w where w.transaction_id = u.id))))`);

/**
 * Für Abfragen auf `bank_transactions`: Der Umsatz gilt als „privat, kein Betriebsvorgang“ (#1088). Die Kennzeichnung
 * wirkt nur, solange das Konto privat ist und der Umsatz ganz offen: Auf einem Geschäftskonto oder mit einer
 * Zuordnung ist er wieder ein offener Posten; die Zeile in `bank_private_marks` bleibt und gilt wieder, wenn beides
 * zurückkehrt.
 */
export const bankPrivateMarkedSql = sql<boolean>`(exists (select 1 from ${schema.bankPrivateMarks} m where m.transaction_id = ${schema.bankTransactions}.id)
  and exists (select 1 from bank_accounts pa where pa.id = ${schema.bankTransactions}.bank_account_id and pa.purpose = 'privat')
  and ${bankOpenAmountSql} = ${schema.bankTransactions}.amount)`;

/** Gegenteil von `bankPrivateMarkedSql`: Ein gekennzeichneter Umsatz zählt weder im Bankabgleich noch in der Vorprüfung als offen */
export const bankNotPrivateMarkedSql = sql<boolean>`not ${bankPrivateMarkedSql}`;

/** Die Originalimporte und spätere Wiederbeobachtungen gelten als gleichwertiger Abrufnachweis. */
export const separateDuplicateFetchesSql = sql<boolean>`not haben_bank_shared_fetch(dupe.transaction_id, dupe.original_transaction_id)`;

/** Offener Verdacht; ein später belegter gemeinsamer Abruf entkräftet ihn ohne Änderung des Auditverlaufs. */
export const bankDuplicatePendingSql = sql<boolean>`not ${bankDuplicateConfirmedSql} and exists (
  select 1 from bank_duplicate_reviews dupe
  where dupe.transaction_id = ${schema.bankTransactions}.id and haben_active_bank_duplicate_decision(dupe.id) is null
    and not dupe.manual and ${separateDuplicateFetchesSql}
)`;

/** Ein offener oder bestätigter Dublettenvermerk schließt den Umsatz aus Zuordnungsvorschlägen aus. */
export const bankDuplicateProposalEligibleSql = sql<boolean>`not (${bankDuplicateConfirmedSql} or (${bankDuplicatePendingSql}))`;

/**
 * Ein Import mit Inhalt: Der Eintrag eines abgelehnten Abrufs (`recordRefusedBatch`) hat weder Zeitraum noch Umsätze und
 * zählt nicht als letzter Import (Kontostand, Saldenfolge). Ohne diese Bedingung käme er bei `desc(periodTo)` zuerst. Ebenso
 * der Eintrag zu einem Umsatz, den Haben nach einem Konflikt übernommen hat (`resolveConflict`): ohne Zeitraum und Salden.
 */
export const echterImport = sql`not (${schema.bankImports.periodTo} is null and ${schema.bankImports.added} = 0 and ${schema.bankImports.skipped} = 0)
  and not exists (select 1 from import_resolutions r join bank_transactions t on t.id = r.transaction_id where t.import_id = ${schema.bankImports.id})`;
