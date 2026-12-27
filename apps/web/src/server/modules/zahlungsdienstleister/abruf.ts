import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { fehlertext } from "../../fehlertext.ts";
import { type AbrufAnbieter, type AbrufAusloeser, bewerteUmsatzlauf, mitAbrufprotokoll } from "../abrufprotokoll/index.ts";
import { BankError, keinAbrufStillgelegt, kontenOhneAbruf, recordRefusedBatch, storeBatch, zuordnenNachImport } from "../bank/index.ts";
import { type Abgerufen, leerAbgerufen, nachAbruf, standVorAbruf } from "./abrufstand.ts";
import type { Fenster, Lieferung } from "./adapter.ts";
import { erneuereZugang } from "./zugang-erneuern.ts";
import { bereinigeOAuth } from "./oauth.ts";
import { abrufFaellig, type Rhythmus } from "./regeln.ts";
import { alleVerbindungen, kontoDerVerbindung, ladeVerbindung, type Verbindung } from "./verbindungen.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";

/*
 * Gemeinsamer Abruf der Zahlungsdienstleister (#1729): holt über den Adapter die Bewegungen seit dem letzten Anlauf und übernimmt
 * sie ins Konto der Verbindung.
 *
 * - Wie weit der Abruf zurückgreift und wo der nächste beginnt, sagt der Adapter; schon übernommene Bewegungen erkennt Haben an
 *   ihrer Kennung.
 * - Gespeichert wird über `storeBatch` mit der Kontokennung beim Anbieter als Quelle (Konto der Art „psp“). Umsätze, die vor der
 *   Quellenbindung aus dem CSV-Export kamen, verbindet `storeBatch` über den Dubletten-Hash mit ihrer Kennung, statt sie neu
 *   anzulegen; eine Lieferung, die der Vertrag ablehnt, speichert nichts und steht mit Grund im Importprotokoll.
 * - Den lückenlos abgerufenen Zeitraum (`covered_from`, `covered_to`), erweitert auch ein Abruf ohne neue Umsätze (abrufstand.ts, #4137).
 * - Ein Fehler landet an der Verbindung (lastError) und im Ergebnis; der nächste Lauf versucht es erneut.
 * - Ohne Konto in Haben ist nichts gespeichert: Der Startpunkt bleibt, sonst holte kein späterer Abruf diese Umsätze mehr.
 */

/** Urheber im Protokoll für den automatischen Abruf, je Anbieter wie vor #1729 */
export const syncActor = (provider: string) => `system:${provider}abruf`;

export interface AbrufErgebnis {
  /** Bewegungen aus dem Abruf */
  entries: number;
  /** Neu angelegte Umsätze im Konto des Dienstleisters */
  added: number;
  /** null: kein Konto des Dienstleisters vorhanden */
  accountName: string | null;
  /** Konto des Laufs, für den Bezug im Abrufprotokoll (#2874) */
  accountId: string | null;
  /** Zeitraum der übernommenen Lieferung */
  periodFrom: string | null;
  periodTo: string | null;
  /** false: ein Teil des Zeitraums blieb offen (Konflikt, Lücke) */
  complete: boolean;
  messages: string[];
  error: string | null;
  /** Der Abruf lief, ein Konto wurde aber wegen eines Konflikts angehalten: teilweise (#2874) */
  konflikt?: boolean;
}

const laufend = new Map<string, Promise<AbrufErgebnis>>();

/** Anbieter des Protokolls; die Adapter heißen wie ihre Werte */
function anbieterVon(provider: string): AbrufAnbieter {
  if (provider === "stripe" || provider === "paypal" || provider === "ebay") return provider;
  throw new ZahlungsdienstleisterError(`Für „${provider}“ gibt es keinen Abruf.`);
}

/**
 * Ein Abruf je Verbindung zur Zeit: Zeitplan und „Jetzt abrufen“ können zusammenfallen. Läuft schon einer, bekommt der zweite
 * dessen Ergebnis, statt dieselben Umsätze gleichzeitig anzulegen.
 */
export function abrufen(actor: string, id: string, now = new Date(), ausloeser: AbrufAusloeser = "hand"): Promise<AbrufErgebnis> {
  const schon = laufend.get(id);
  if (schon) return schon;
  const lauf = abrufenEinmal(actor, id, now, ausloeser).finally(() => laufend.delete(id));
  laufend.set(id, lauf);
  return lauf;
}

/**
 * Den Fehler von vor dem Abruf löschen, der noch steht, weil sich „Abruf ab“ währenddessen änderte. Ohne Fehler gälte last_sync_at
 * als erfolgreicher Abruf ab dem neuen Tag, deshalb leer: Der Zeitplan ruft dann gleich ab (wie in speichereVerbindung).
 */
function altenFehlerLoeschen(actor: string, row: Verbindung["row"], fehler: string) {
  const c = schema.pspConnections;
  return withActor(actor, (tx) =>
    tx
      .update(c)
      .set({ lastError: null, lastSyncAt: null })
      .where(and(eq(c.id, row.id), eq(c.accountId, row.accountId), eq(c.lastError, fehler))),
  );
}

async function abrufenEinmal(actor: string, id: string, now: Date, ausloeser: AbrufAusloeser): Promise<AbrufErgebnis> {
  const ergebnis = await protokolliert(actor, id, now, ausloeser);
  // Wie beim Bankabruf: nach dem Lauf, damit ein Fehler der Automatik den Abruf nicht scheitern lässt
  if (ergebnis.added > 0) await zuordnenNachImport();
  return ergebnis;
}

async function protokolliert(actor: string, id: string, now: Date, ausloeser: AbrufAusloeser): Promise<AbrufErgebnis> {
  const verbindung = await ladeVerbindung(id);
  if (!verbindung) throw new ZahlungsdienstleisterError("Die Verbindung ist nicht eingerichtet (Bank › Konto verbinden).");
  return mitAbrufprotokoll(
    actor,
    { anbieter: anbieterVon(verbindung.adapter.provider), verbindungId: id, verbindungName: verbindung.row.name, ausloeser },
    () => abrufenMitVerbindung(actor, verbindung, id, now, ausloeser),
    (result) =>
      bewerteUmsatzlauf({
        neu: result.added,
        fehler: result.error !== null && !result.konflikt,
        unvollstaendig: !result.complete || result.accountName === null || result.konflikt === true,
        meldung: [...new Set([result.error, ...result.messages].filter((m): m is string => Boolean(m)))].join("\n") || null,
        bezug: result.accountId
          ? [
              {
                art: "konto" as const,
                kontoId: result.accountId,
                kontoName: result.accountName ?? "",
                von: result.periodFrom,
                bis: result.periodTo,
                neu: result.added,
              },
            ]
          : [],
      }),
  );
}

/** Den Stand nach dem Abruf festhalten; hat jemand währenddessen Konto oder ersten Tag geändert, gilt die Einstellung (#4137) */
function standFesthalten(actor: string, { row }: Verbindung, values: Partial<typeof schema.pspConnections.$inferInsert>) {
  const { id, accountId, abrufStart } = schema.pspConnections;
  return withActor(actor, (tx) =>
    tx
      .update(schema.pspConnections)
      .set(values)
      .where(and(eq(id, row.id), eq(accountId, row.accountId), eq(abrufStart, row.abrufStart))),
  );
}

async function abrufenMitVerbindung(actor: string, verbindung: Verbindung, id: string, now: Date, ausloeser: AbrufAusloeser): Promise<AbrufErgebnis> {
  const { row, adapter } = verbindung;
  const result: AbrufErgebnis = {
    entries: 0,
    added: 0,
    accountName: null,
    accountId: null,
    periodFrom: null,
    periodTo: null,
    complete: true,
    messages: [],
    error: null,
  };
  const stillgelegt = await stillgelegtesKonto(row.bankAccountId);
  if (stillgelegt) {
    result.accountName = stillgelegt.name;
    result.messages.push(keinAbrufStillgelegt(stillgelegt));
    return result;
  }
  const fenster = adapter.fenster(row.fetchFrom, now);
  const startNachFehler = adapter.standNachFehler === "bisher" ? row.fetchFrom : fenster.dateFrom;
  try {
    const zugang = adapter.zugangErneuern ? await erneuereZugang(actor, id, now) : verbindung.zugang;
    const lieferung = await adapter.holen(zugang, verbindung.config, { ...fenster, accountId: row.accountId, now });
    result.entries = lieferung.eintraege;
    result.messages.push(...lieferung.hinweise);
    const stand = await uebernehmen(actor, verbindung, lieferung, fenster, now, result);
    await standFesthalten(actor, verbindung, { lastSyncAt: now, lastError: null, fetchFrom: startNachFehler, ...stand });
    if (row.lastError !== null) await altenFehlerLoeschen(actor, row, row.lastError);
  } catch (error) {
    const meldung = `Abruf fehlgeschlagen: ${fehlertext(error)}`;
    // Ein Konflikt hält nur das Konto an; der Abruf selbst lief (#2874)
    result.konflikt = error instanceof BankError;
    // Nach Zeitplan zählt der Fehlschlag als Anlauf; der nächste Versuch kommt nach einem Tag (abrufFaellig)
    await standFesthalten(actor, verbindung, { lastError: meldung, fetchFrom: startNachFehler, ...(ausloeser === "zeitplan" ? { lastSyncAt: now } : {}) });
    result.error = meldung;
  }
  return result;
}

/** Die Lieferung ins Konto der Verbindung übernehmen, gibt den neuen Stand der Verbindung zurück; ohne Konto in Haben bleibt er */
async function uebernehmen(actor: string, verbindung: Verbindung, lieferung: Lieferung, fenster: Fenster, now: Date, result: AbrufErgebnis) {
  const { row, adapter } = verbindung;
  const konto = await kontoDerVerbindung(actor, row);
  if (!konto) {
    result.messages.push(
      `Für ${adapter.name} gibt es noch kein Konto. Lege es unter Bank › Konto verbinden › Zahlungsdienstleister hinzufügen an; dann übernimmt Haben die Umsätze.`,
    );
    return undefined;
  }
  result.accountName = konto.name;
  result.messages.push(...lieferung.meldungen);
  const stand = await standVorAbruf(row);
  const abgerufen = lieferung.leer ? leerAbgerufen(stand, fenster) : await speichern(actor, verbindung, konto.id, mitStand(lieferung, stand.bis), now, result);
  return {
    ...nachAbruf(stand, abgerufen, fenster, now),
    fetchFrom: adapter.naechsterStart({ ...fenster, fetchFrom: row.fetchFrom }, now, lieferung),
  };
}

/**
 * Das Konto der Verbindung, wenn es stillgelegt ist (#2899). Dann fragt auch „Jetzt abrufen“ und „Alle abrufen“ den Anbieter
 * nicht: kein Anlauf, kein Fehler an der Verbindung, der Startpunkt bleibt für das Wiederaufnehmen.
 */
async function stillgelegtesKonto(bankAccountId: string | null) {
  if (!bankAccountId) return null;
  const [konto] = await db
    .select({ name: schema.bankAccounts.name, closedOn: schema.bankAccounts.closedOn })
    .from(schema.bankAccounts)
    .where(eq(schema.bankAccounts.id, bankAccountId));
  return konto?.closedOn ? { name: konto.name, closedOn: konto.closedOn } : null;
}

const mitStand = (lieferung: Lieferung, coveredTo: string): Lieferung => ({ ...lieferung, input: { ...lieferung.input, coveredTo } });

/**
 * Fehler, wenn die Verbindung während des Abrufs entfernt oder geändert wurde: Ihr Konto kann schon einer anderen gehören. Sperrt
 * erst das Konto, dann die Verbindung, wie beim Speichern einer Verbindung, und beides vor `storeBatch`: Das nimmt die Sperre des
 * Audit-Logs, auf die auch das Entfernen einer Verbindung wartet.
 */
async function verbindungBesteht(tx: Tx, row: Verbindung["row"], kontoId: string) {
  const c = schema.pspConnections;
  await tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, kontoId)).for("update");
  const [besteht] = await tx
    .select({ id: c.id })
    .from(c)
    .where(and(eq(c.id, row.id), eq(c.accountId, row.accountId), eq(c.bankAccountId, kontoId)))
    .for("share");
  if (!besteht) throw new ZahlungsdienstleisterError("Die Verbindung wurde während des Abrufs geändert oder entfernt; übernommen ist nichts.");
}

/** Die Lieferung ins Konto übernehmen, gibt ihren Abrufstand zurück; abgelehnt steht sie mit Grund im Importprotokoll */
async function speichern(actor: string, { row }: Verbindung, kontoId: string, lieferung: Lieferung, now: Date, result: AbrufErgebnis): Promise<Abgerufen> {
  const sha256 = createHash("sha256")
    .update(new TextEncoder().encode(JSON.stringify(lieferung.inhalt)))
    .digest("hex");
  const input = {
    ...lieferung.input,
    binding: { provider: row.provider, externalAccountId: row.accountId, accountKind: "psp" as const },
    source: { filename: `${row.provider}-abruf-${now.toISOString().slice(0, 10)}.json`, sha256 },
  };
  let imported: Awaited<ReturnType<typeof storeBatch>>;
  try {
    imported = await withActor(actor, async (tx) => {
      await verbindungBesteht(tx, row, kontoId);
      return storeBatch(tx, input, kontoId);
    });
  } catch (error) {
    // Abgelehnt (Vertrag oder Konflikt): gespeichert ist nichts, der Grund steht wie bei Enable Banking im Importprotokoll
    if (error instanceof BankError) await withActor(actor, (tx) => recordRefusedBatch(tx, kontoId, input, error));
    throw error;
  }
  result.added = imported.added;
  result.accountId = imported.accountId;
  result.periodFrom = imported.periodFrom;
  result.periodTo = imported.periodTo;
  result.complete = imported.complete;
  result.messages.push(...imported.warnings);
  if (imported.quelle) result.messages.push(imported.quelle);
  if (imported.gap) result.messages.push(imported.gap);
  return { bis: imported.checkpoint, vollstaendig: imported.complete };
}

export interface Zeitplanergebnis {
  synced: number;
  added: number;
  messages: string[];
  errors: string[];
}

/** Automatischer Abruf aller Verbindungen: jede, deren letzter Anlauf lange genug her ist */
export async function runDuePspSyncs(now = new Date()): Promise<Zeitplanergebnis> {
  await bereinigeOAuth("system:pspabruf", now);
  const summary: Zeitplanergebnis = { synced: 0, added: 0, messages: [], errors: [] };
  const ohneAbruf = await kontenOhneAbruf();
  for (const row of await alleVerbindungen()) {
    if (row.bankAccountId && ohneAbruf.has(row.bankAccountId)) continue;
    const letzter = row.lastSyncAt ? { zeit: row.lastSyncAt, fehlgeschlagen: row.lastError !== null } : null;
    if (!abrufFaellig(row.rhythmus as Rhythmus, letzter, now)) continue;
    const actor = syncActor(row.provider);
    try {
      const result = await abrufen(actor, row.id, now, "zeitplan");
      summary.synced++;
      summary.added += result.added;
      summary.messages.push(...result.messages.map((m) => `${row.name}: ${m}`));
      if (result.error) summary.errors.push(`${row.name}: ${result.error}`);
    } catch (error) {
      summary.errors.push(`${row.name}: ${fehlertext(error)}`);
    }
  }
  return summary;
}
