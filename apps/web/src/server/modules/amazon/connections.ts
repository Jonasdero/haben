import { AmazonSpApiError, AmazonSpClient, type AmazonSpClientOptions } from "@haben/import";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { today } from "../../today.ts";
import { berlinHour } from "../mail/index.ts";
import { AMAZON_INTERVALLE, AMAZON_PRUEF_STUNDE, type AmazonIntervall, type AmazonZeitplan, type LetztePruefung, naechstePruefung } from "./zeitplan-regeln.ts";

/*
 * Zugang zur Selling Partner API von Amazon (Einstellungen › Bank, #1947).
 *
 * Wer Haben betreibt, registriert sich im Solution Provider Portal als privater Entwickler, legt eine private App mit
 * der Rolle „Finance and Accounting“ an und autorisiert sie selbst; dabei zeigt Amazon das Refresh-Token
 * (https://developer-docs.amazon.com/sp-api/docs/self-authorization). Client-ID, Client-Secret und Refresh-Token liegen
 * zusammen AES-256-GCM-verschlüsselt in ciphertext. Beim Speichern prüft Haben sie mit einer Seite der Settlement
 * Reports. Nur Region EU.
 */

export class AmazonSpError extends UserError {}

/** Für Tests austauschbar: baut den API-Client */
let clientFactory = (options: AmazonSpClientOptions): AmazonSpClient => new AmazonSpClient(options);

export function setAmazonSpClientFactory(factory: (options: AmazonSpClientOptions) => AmazonSpClient) {
  clientFactory = factory;
}

export interface AmazonSpCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export function amazonSpClientFor(credentials: AmazonSpCredentials): AmazonSpClient {
  return clientFactory({ ...credentials, baseUrl: env().AMAZON_SP_API_URL, tokenUrl: env().AMAZON_LWA_TOKEN_URL });
}

async function loadRow() {
  const [row] = await db.select().from(schema.amazonSpConnections).where(eq(schema.amazonSpConnections.id, "amazon"));
  return row ?? null;
}

/** null, wenn sich der gespeicherte Zugang nicht mehr lesen lässt (#4189) */
function readCredentials(row: { ciphertext: Buffer }): AmazonSpCredentials | null {
  const text = gespeicherterZugang(row.ciphertext);
  return text === null ? null : (JSON.parse(text) as AmazonSpCredentials);
}

export async function loadAmazonSpConnection(): Promise<{ credentials: AmazonSpCredentials } | null> {
  const row = await loadRow();
  if (!row) return null;
  const credentials = readCredentials(row);
  if (!credentials) throw new AmazonSpError(ZUGANG_UNLESBAR);
  return { credentials };
}

export const amazonSpSettingsSchema = z.object({
  /** leer: den gespeicherten Wert behalten */
  clientId: z.string().trim().max(300).optional(),
  clientSecret: z.string().trim().max(300).optional(),
  refreshToken: z.string().trim().max(2000).optional(),
});

const NAMEN: Record<keyof AmazonSpCredentials, string> = { clientId: "Client-ID", clientSecret: "Client-Secret", refreshToken: "Refresh-Token" };

/** Meldung zu einem Fehler beim Prüfen; die Meldungen des Clients nennen keine Geheimnisse */
export function amazonFehlertext(error: unknown): string {
  return error instanceof AmazonSpApiError ? error.message : `Amazon nicht erreichbar: ${error instanceof Error ? error.message : String(error)}`;
}

/** Speichert den Zugang nach einer Prüfung bei Amazon; leere Felder behalten den gespeicherten Wert */
export async function saveAmazonSpConnection(actor: string, input: z.input<typeof amazonSpSettingsSchema>): Promise<void> {
  const data = amazonSpSettingsSchema.parse(input);
  const existing = await loadRow();
  const bisher = existing && readCredentials(existing);
  const credentials: AmazonSpCredentials = {
    clientId: data.clientId || bisher?.clientId || "",
    clientSecret: data.clientSecret || bisher?.clientSecret || "",
    refreshToken: data.refreshToken || bisher?.refreshToken || "",
  };
  const fehlt = (Object.keys(NAMEN) as (keyof AmazonSpCredentials)[]).filter((k) => !credentials[k]).map((k) => NAMEN[k]);
  if (fehlt.length > 0) throw new AmazonSpError(`${fehlt.join(", ")} fehlt.`);
  try {
    await amazonSpClientFor(credentials).pruefen();
  } catch (error) {
    throw new AmazonSpError(amazonFehlertext(error));
  }
  const values = {
    keyHint: credentials.clientId.slice(-4),
    ciphertext: encrypt(new TextEncoder().encode(JSON.stringify(credentials))),
    updatedAt: new Date(),
    // Am nicht mehr lesbaren Zugang (#4189) ist auch der Zeitplan gescheitert: Der Fehler ist behoben, und der Anlauf zählt nicht als Abruf
    ...(existing?.lastError && !bisher ? { lastError: null, lastCheckAt: null } : {}),
  };
  await withActor(actor, (tx) =>
    tx
      .insert(schema.amazonSpConnections)
      .values({ id: "amazon", ...values })
      .onConflictDoUpdate({ target: schema.amazonSpConnections.id, set: values }),
  );
}

/** Entfernt den Zugang; übernommene Umsätze und das Protokoll bleiben */
export async function deleteAmazonSpConnection(actor: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(schema.amazonSpConnections).where(eq(schema.amazonSpConnections.id, "amazon")));
}

/** Bedingung für aktive Amazon-Konten, in die der Abruf schreiben kann */
export const amazonKontoBedingung = and(
  eq(schema.bankAccounts.purpose, "zahlungsdienstleister"),
  eq(schema.bankAccounts.provider, "amazon"),
  isNull(schema.bankAccounts.excludedAt),
  isNull(schema.bankAccounts.closedOn),
);

/** Gibt es ein aktives Amazon-Konto, in das der automatische Abruf schreiben kann? */
export async function hatAmazonKonten(): Promise<boolean> {
  const [konto] = await db.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(amazonKontoBedingung).limit(1);
  return konto !== undefined;
}

/** Der Zeitplan des automatischen Abrufs, oder null ohne Zugang */
export async function loadAmazonZeitplan(): Promise<AmazonZeitplan | null> {
  const row = await loadRow();
  if (!row) return null;
  return {
    intervall: row.pruefIntervall as AmazonIntervall,
    stunde: row.pruefStunde,
    aktiv: row.aktiv,
    lastCheckAt: row.lastCheckAt,
    lastError: readCredentials(row) ? row.lastError : ZUGANG_UNLESBAR,
    unvollstaendig: row.unvollstaendig,
  };
}

export const amazonZeitplanSchema = z.object({
  intervall: z.enum(AMAZON_INTERVALLE),
  /** Volle Stunde in deutscher Zeit */
  stunde: z.number().int().min(0).max(23),
  aktiv: z.boolean(),
});

/** Stellt den Zeitplan ein; der Abrufstand bleibt, damit ein Wechsel nicht sofort einen zweiten Lauf auslöst */
export async function saveAmazonZeitplan(actor: string, input: z.input<typeof amazonZeitplanSchema>): Promise<void> {
  const data = amazonZeitplanSchema.parse(input);
  const rows = await withActor(actor, (tx) =>
    tx
      .update(schema.amazonSpConnections)
      .set({ pruefIntervall: data.intervall, pruefStunde: data.stunde, aktiv: data.aktiv, zeitplanUpdatedAt: new Date() })
      .where(eq(schema.amazonSpConnections.id, "amazon"))
      .returning({ id: schema.amazonSpConnections.id }),
  );
  if (rows.length === 0) throw new AmazonSpError("Der Amazon-Zugang ist nicht eingerichtet (Einstellungen › Bank).");
}

/** Schreibt den Stand einer Prüfung; `updatedAt` bleibt unberührt, es gehört zum Zugang */
export async function updateAmazonZeitplan(actor: string, values: { lastCheckAt: Date; lastError: string | null; unvollstaendig: boolean }): Promise<void> {
  await withActor(actor, (tx) => tx.update(schema.amazonSpConnections).set(values).where(eq(schema.amazonSpConnections.id, "amazon")));
}

/** Für die Seite Verbindungen: Stand ohne Geheimnisse, Zeitplan und die Zahl der Amazon-Konten, in die der Abruf schreiben kann */
export async function amazonSpSummary() {
  const [row, konten] = await Promise.all([loadRow(), db.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(amazonKontoBedingung)]);
  const unlesbar = row !== null && !readCredentials(row);
  const jetzt = new Date();
  const intervall = (row?.pruefIntervall ?? "taeglich") as AmazonIntervall;
  const stunde = row?.pruefStunde ?? AMAZON_PRUEF_STUNDE;
  const letzte: LetztePruefung = {
    zeit: row?.lastCheckAt ?? null,
    fehlgeschlagen: (row?.lastError ?? null) !== null,
    unvollstaendig: row?.unvollstaendig ?? false,
  };
  return {
    configured: row !== null,
    /** Der gespeicherte Zugang lässt sich nicht mehr lesen und muss neu eingetragen werden (#4189) */
    unlesbar,
    keyHint: row?.keyHint ?? "",
    zeitplanUpdatedAt: row?.zeitplanUpdatedAt ?? null,
    konten: konten.length,
    pruefIntervall: intervall,
    pruefStunde: stunde,
    aktiv: row?.aktiv ?? false,
    lastCheckAt: row?.lastCheckAt ?? null,
    lastError: unlesbar ? ZUGANG_UNLESBAR : (row?.lastError ?? null),
    unvollstaendig: row?.unvollstaendig ?? false,
    naechstePruefung: row ? naechstePruefung(intervall, letzte, today(jetzt), berlinHour(jetzt), stunde, row.aktiv) : null,
  };
}

export async function amazonSpEingerichtet(): Promise<boolean> {
  return (await loadRow()) !== null;
}
