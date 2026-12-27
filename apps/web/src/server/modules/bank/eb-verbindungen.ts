import { desc, eq } from "drizzle-orm";
import { BankError } from "./bank-error.ts";
import { abgelaufen } from "./eb-abrufstand.ts";
import { DAY } from "./abruf-beginn.ts";
import { client, enableBankingConfigured } from "./eb-zugang.ts";
import { verwaisteVormerkungenLoeschen } from "./vormerkungen.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { gespeicherterZugang } from "../../crypto.ts";

/* Verbindungen über Enable Banking: Liste für die Bankseite, Trennen und Beenden abgelöster Zustimmungen. */

/** Hinweis zum Erneuern der Zustimmung so viele Tage vor Ablauf */
export const RENEW_WARNING_DAYS = 14;

/** Verbindungen für die Bankseite, ohne Sitzungskennung */
export async function listConnections() {
  const rows = await db
    .select({
      id: schema.bankConnections.id,
      aspspName: schema.bankConnections.aspspName,
      psuType: schema.bankConnections.psuType,
      status: schema.bankConnections.status,
      validUntil: schema.bankConnections.validUntil,
      accounts: schema.bankConnections.accounts,
      releasedAccounts: schema.bankConnections.releasedAccounts,
      lastSyncAt: schema.bankConnections.lastSyncAt,
      lastError: schema.bankConnections.lastError,
      createdAt: schema.bankConnections.createdAt,
    })
    .from(schema.bankConnections)
    .orderBy(desc(schema.bankConnections.createdAt));
  // Namen wie unter Bank: umbenannte Konten nicht mit dem Namen vom Verbinden zeigen
  const known = await db
    .select({ id: schema.bankAccounts.id, name: schema.bankAccounts.name, excludedAt: schema.bankAccounts.excludedAt })
    .from(schema.bankAccounts);
  const names = new Map(known.map((a) => [a.id, a.name]));
  const excluded = new Set(known.filter((a) => a.excludedAt).map((a) => a.id));
  return rows
    .filter((r) => r.status !== "wartet")
    .map(({ releasedAccounts, ...r }) => ({
      ...r,
      // Eine offene Wahl ruft nie ab, ihr Ablauf steht deshalb nicht in der Zeile (#2168)
      status: r.status === "wahl" && abgelaufen(r.validUntil) ? ("abgelaufen" as const) : r.status,
      /** „Konten wählen“ ohne neue Anmeldung: Haben kennt mehr als ein freigegebenes Konto (#2168) */
      kontenwahl: (r.status === "wahl" || r.status === "aktiv") && !abgelaufen(r.validUntil) && releasedAccounts.length > 1,
      accounts: r.accounts.map((a) => ({ ...a, name: names.get(a.bankAccountId) ?? a.name, excluded: excluded.has(a.bankAccountId) })),
      validUntil: r.validUntil?.toISOString() ?? null,
      lastSyncAt: r.lastSyncAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      renewSoon: r.status === "aktiv" && r.validUntil !== null && r.validUntil.getTime() - Date.now() < RENEW_WARNING_DAYS * DAY,
    }));
}

/** Sitzung einer Zustimmung; keine, wenn sie mit einem früheren HABEN_ENCRYPTION_KEY verschlüsselt ist: Dann läuft sie einfach aus */
export function sitzungVon({ ciphertext }: { ciphertext: Buffer | null }): string[] {
  const sitzung = ciphertext && gespeicherterZugang(ciphertext);
  return sitzung ? [sitzung] : [];
}

/** Beendet abgelöste Zustimmungen auch bei Enable Banking; schlägt das fehl, laufen sie einfach aus */
export async function zustimmungenBeenden(sitzungen: string[]): Promise<void> {
  if (sitzungen.length === 0 || !(await enableBankingConfigured())) return;
  for (const sitzung of sitzungen) await (await client()).deleteSession(sitzung).catch(() => undefined);
}

/** Trennt eine Verbindung: Zustimmung bei Enable Banking beenden und Eintrag löschen. Umsätze bleiben. */
export async function removeConnection(actor: string, id: string): Promise<void> {
  const [connection] = await db.select().from(schema.bankConnections).where(eq(schema.bankConnections.id, id));
  if (!connection) throw new BankError("Verbindung nicht gefunden.");
  await zustimmungenBeenden(sitzungVon(connection));
  await withActor(actor, async (tx) => {
    await tx.delete(schema.bankConnections).where(eq(schema.bankConnections.id, id));
    await verwaisteVormerkungenLoeschen(tx);
  });
}
