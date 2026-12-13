import { eq, max } from "drizzle-orm";
import { lastOtherBooking } from "./andere-importe.ts";
import { db, schema } from "../../db/index.ts";
import type { BankConnectionAccount } from "../../db/schema.ts";

/* Erster Tag eines Kontoabrufs über Enable Banking oder FinTS. */

/** Folgeabrufe überlappen, damit spät gebuchte Umsätze nicht verloren gehen; Doppelte erkennt der Hash */
const OVERLAP_DAYS = 7;
/** Ohne vorhandene Umsätze: ab dem gewählten Tag (Vorgabe Jahresbeginn), und wenn die Bank das ablehnt, die letzten 89 Tage */
const FALLBACK_HISTORY_DAYS = 89;

export const DAY = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/**
 * Beginn eines Folgeabrufs: sieben Tage vor dem letzten Abruf, aber nicht in Tage, die schon eine Datei abdeckt.
 * Sonst kämen deren Umsätze mit dem anders formatierten Verwendungszweck der API ein zweites Mal (wie beim
 * ersten Abruf, siehe syncStart). Reicht die Datei über heute hinaus, ab heute. Nie vor „Umsätze abrufen ab“:
 * Beim Umzug unter dem Jahr stehen die Tage davor in der alten Buchhaltung, und die Überlappung holte sie sonst
 * mit dem zweiten Abruf doch noch (z. B. erster Abruf ab 01.11., zweiter am 02.11. ab 26.10.).
 */
export function followUpStart(syncedTo: string, lastFileBooking: string | null, today: string, fetchFrom?: string): string {
  const overlap = addDays(syncedTo, -OVERLAP_DAYS);
  const afterFile = lastFileBooking ? addDays(lastFileBooking, 1) : null;
  const from = !afterFile || afterFile <= overlap ? overlap : afterFile > today ? today : afterFile;
  return fetchFrom && fetchFrom > from ? fetchFrom : from;
}

/**
 * Erster Abruf eines Kontos: ab dem beim Verbinden selbst gewählten Tag (Umzug unter dem Jahr), aber nie in Tage, die
 * schon Umsätze haben: Die Bank formatiert den Verwendungszweck in der API oft anders als in der Datei, dann passten
 * die Hashes nicht. Ohne gewählten Tag (Vorgabe im Formular, Verbindungen von vor Migration 0087) am Tag nach dem
 * letzten vorhandenen Umsatz, sonst ab Jahresbeginn.
 * fallback: die letzten 89 Tage, wenn die Bank einen weiter zurückliegenden Beginn ablehnt, nie vor dem gewählten Tag;
 * nicht im Anschluss an vorhandene Umsätze, dort ließe er still eine Lücke.
 */
export function firstSyncStart(latestBooking: string | null, fetchFrom: string | undefined, today: string): { from: string; fallback: string | null } {
  const afterLatest = latestBooking ? addDays(latestBooking, 1) : null;
  // Nahtlos an vorhandene Umsätze (auch wenn sie genau bis vor den gewählten Tag reichen);
  // ohne Rückfall, der ließe still eine Lücke dazwischen
  if (afterLatest && (!fetchFrom || afterLatest >= fetchFrom)) return { from: afterLatest, fallback: null };
  const from = fetchFrom ?? `${today.slice(0, 4)}-01-01`;
  const recent = addDays(today, -FALLBACK_HISTORY_DAYS);
  return { from, fallback: recent > from ? recent : null };
}

/** Erster Tag des Abrufs für ein Konto; format ist der Abrufweg, dessen eigene Importe nicht als Datei zählen */
export async function syncStart(
  account: BankConnectionAccount,
  today: string,
  format: "enablebanking" | "fints" = "enablebanking",
): Promise<{ from: string; fallback: string | null }> {
  if (account.syncedTo) {
    return { from: followUpStart(account.syncedTo, await lastOtherBooking(db, account.bankAccountId, format), today, account.fetchFrom), fallback: null };
  }
  const [latest] = await db
    .select({ date: max(schema.bankTransactions.bookingDate) })
    .from(schema.bankTransactions)
    .where(eq(schema.bankTransactions.bankAccountId, account.bankAccountId));
  return firstSyncStart(latest?.date ?? null, account.fetchFrom, today);
}
