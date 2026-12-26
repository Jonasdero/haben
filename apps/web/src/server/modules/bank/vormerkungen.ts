import type { Vormerkung } from "@haben/import";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { echterImport } from "../../db/bank-open.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import type { BankConnectionAccount } from "../../db/schema.ts";
import { feldFilter, type TransactionFilter, UMSATZ_LISTENLIMIT, type UmsatzSuche } from "./transaction-list.ts";

/*
 * Vorgemerkte Umsätze (#1394): was die Bank beim letzten Abruf angekündigt, aber noch nicht gebucht hat. Sie sind kein
 * Umsatz und stehen in einer eigenen Tabelle, die weder Kontostand noch Vorschläge, Zuordnung, Buchungen oder Export lesen.
 * Jeder erfolgreiche Abruf gleicht sie in der Transaktion ab, in der er die gebuchten Umsätze speichert: Was die Bank nicht
 * mehr nennt, ist gebucht oder entfallen und verschwindet. Ohne Abruf gäbe es dafür keinen Anlass mehr; deshalb gehen sie mit
 * der Verbindung oder ihrem Zugang, dem Stilllegen und dem Ausschließen des Kontos.
 */

const v = schema.bankPendingTransactions;

/** Konten in einer Verbindung über Enable Banking, FinTS oder Vivid, weder ausgeschlossen noch stillgelegt; nur sie liefern Vormerkungen */
const inVerbindung = (
  status = sql`true`,
) => sql`${schema.bankAccounts.excludedAt} is null and ${schema.bankAccounts.closedOn} is null and ${schema.bankAccounts.id}::text in (
      select a ->> 'bankAccountId' from ${schema.bankConnections} c, jsonb_array_elements(c.accounts) a where ${status}
      union all select a ->> 'bankAccountId' from ${schema.fintsConnections} c, jsonb_array_elements(c.accounts) a where ${status}
      union all select a ->> 'bankAccountId' from ${schema.vividConnections} c, jsonb_array_elements(c.accounts) a where ${status})`;

type Zeile = Pick<typeof v.$inferSelect, "bookingDate" | "amount" | "counterpartyName" | "counterpartyIban" | "purpose">;

const schluessel = (z: Zeile) => JSON.stringify([z.bookingDate, z.amount, z.counterpartyName, z.counterpartyIban, z.purpose]);

/** Nur der Unterschied wird geschrieben: Der tägliche Abruf soll das Änderungsprotokoll nicht mit Gleichem füllen */
async function abgleichen(tx: Tx, bankAccountId: string, vorgemerkt: readonly Vormerkung[]): Promise<void> {
  // Erst die Sperre der Hash-Kette, die jede protokollierte Änderung bis zum Commit hält: Ein Trennen, Abwählen oder
  // Stilllegen ist danach entweder hier schon zu sehen oder läuft nach diesem Abruf und räumt dessen Zeilen selbst weg. Der
  // Status zählt nicht: Gelingt der Abruf nach einem abgelehnten Zugang, wird die Verbindung erst danach wieder aktiv
  await tx.execute(sql`select haben_lock_audit_chain()`);
  if ((await tx.$count(schema.bankAccounts, and(eq(schema.bankAccounts.id, bankAccountId), inVerbindung()))) === 0) return;
  const bisher = new Map<string, string[]>();
  for (const zeile of await tx.select().from(v).where(eq(v.bankAccountId, bankAccountId)))
    bisher.set(schluessel(zeile), [...(bisher.get(schluessel(zeile)) ?? []), zeile.id]);
  // Zwei gleiche Zahlungen sind zwei Vormerkungen: jede verbraucht eine gespeicherte Zeile. Mehr als die Liste
  // an gebuchten Umsätzen zeigt, nennt keine Bank; die Grenze hält eine fehlerhafte Antwort klein
  const neu = vorgemerkt
    .slice(0, UMSATZ_LISTENLIMIT)
    .map((u) => ({
      bankAccountId,
      bookingDate: u.date,
      amount: u.amount,
      counterpartyName: u.counterpartyName,
      counterpartyIban: u.counterpartyIban ?? null,
      purpose: u.purpose,
    }))
    .filter((zeile) => !bisher.get(schluessel(zeile))?.pop());
  const weg = [...bisher.values()].flat();
  if (weg.length > 0) await tx.delete(v).where(inArray(v.id, weg));
  if (neu.length > 0) await tx.insert(v).values(neu);
}

/** Speichert einen Abruf und gleicht in derselben Transaktion die Vormerkungen des Kontos ab; lehnt `speichern` ihn ab, bleibt der letzte Stand */
export function speichernMitVormerkungen<T>(
  actor: string,
  bankAccountId: string,
  vorgemerkt: readonly Vormerkung[],
  speichern: (tx: Tx) => Promise<T>,
): Promise<T> {
  return withActor(actor, async (tx) => {
    const gespeichert = await speichern(tx);
    await abgleichen(tx, bankAccountId, vorgemerkt);
    return gespeichert;
  });
}

/**
 * Nach dem Trennen, Abwählen, Stilllegen oder Ausschließen, einer abgelaufenen Zustimmung, einem abgelehnten Zugang oder einer TAN beim
 * Abruf im Hintergrund oder durch den KI-Assistenten: Vormerkungen der Konten, die kein Abruf mehr abgleicht. Käme die Buchung dann per Datei, stünden sie sonst daneben.
 */
export async function verwaisteVormerkungenLoeschen(tx: Tx): Promise<void> {
  // Zuerst die Sperre wie in abgleichen, sonst könnten sich beide verklemmen
  await tx.execute(sql`select haben_lock_audit_chain()`);
  const abgerufen = tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(inVerbindung(sql`c.status = 'aktiv'`));
  await tx.delete(v).where(notInArray(v.bankAccountId, abgerufen));
}

/**
 * Nach dem Verbinden: Vormerkungen der Konten, die bisher eine andere Verbindung abgerufen hat. Der erste Abruf kann an einer TAN
 * hängen oder scheitern; bis dahin gleicht sie niemand ab, obwohl das Konto schon in der neuen, aktiven Verbindung steht.
 *
 * @param bisher Konten, die diese Verbindung oder eine desselben Anbieters schon abgerufen hat: Sie behalten ihren letzten Stand
 */
export async function uebernommeneVormerkungenLoeschen(
  tx: Tx,
  konten: readonly BankConnectionAccount[],
  bisher: readonly BankConnectionAccount[],
): Promise<void> {
  const uebernommen = konten.map((k) => k.bankAccountId).filter((id) => !bisher.some((b) => b.bankAccountId === id));
  if (uebernommen.length === 0) return;
  // Zuerst die Sperre wie in abgleichen
  await tx.execute(sql`select haben_lock_audit_chain()`);
  await tx.delete(v).where(inArray(v.bankAccountId, uebernommen));
}

/**
 * Vormerkungen der Konten für die Bankseite, ohne Tag der Bank zuerst, dann die neueste. Zugeordnet, vorgeschlagen, als
 * Duplikat erkannt oder auf einem Kontoauszug sind sie nie; mit diesen Filtern fehlen sie. `stand`: Zeit des letzten
 * gespeicherten Abrufs, der die Zeile genannt hat.
 */
export async function listVormerkungen(accountIds: readonly string[], filter: TransactionFilter | "vorschlag", suche: UmsatzSuche) {
  const nurGebuchte = typeof suche !== "string" && (suche.dublette || suche.ohneAuszug);
  if (accountIds.length === 0 || filter === "zugeordnet" || filter === "vorschlag" || nurGebuchte) return [];
  const letzterAbruf = db
    .select({ zeit: sql`max(${schema.bankImports.createdAt})` })
    .from(schema.bankImports)
    .where(and(eq(schema.bankImports.bankAccountId, v.bankAccountId), inArray(schema.bankImports.format, ["enablebanking", "fints", "vivid"]), echterImport));
  const zeilen = await db
    .select({
      id: v.id,
      bankAccountId: v.bankAccountId,
      bookingDate: v.bookingDate,
      amount: v.amount,
      counterpartyName: v.counterpartyName,
      purpose: v.purpose,
      stand: sql`greatest(${v.createdAt}, (${letzterAbruf}))`.mapWith(v.createdAt),
    })
    .from(v)
    .where(and(inArray(v.bankAccountId, [...accountIds]), ...feldFilter(suche, v)))
    .orderBy(sql`${v.bookingDate} desc nulls first`, desc(v.createdAt), v.id);
  return zeilen.map((zeile) => ({ ...zeile, stand: zeile.stand.toISOString() }));
}

export type VorgemerkterUmsatz = Awaited<ReturnType<typeof listVormerkungen>>[number];
