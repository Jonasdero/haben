import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { EnableBankingClient, type Aspsp, type EnableBankingClientOptions } from "@haben/import";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { BankError } from "./bank-error.ts";
import { decrypt, encrypt } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { env } from "../../env.ts";
import { fehlertext } from "../../fehlertext.ts";

/* Zugang zu Enable Banking: Application ID und Schlüssel aus den Einstellungen oder der Umgebung, API-Client und Bankliste. */

/** Längste Zustimmung nach PSD2; viele Banken erlauben 180 Tage */
const MAX_CONSENT_DAYS = 180;

/** Bankliste je Land, zwischengespeichert; ein neuer Zugang leert sie */
let bankCache: { country: string; at: number; banks: Aspsp[] } | null = null;

/** Zugang aus der Umgebung (ENABLE_BANKING_APP_ID mit ENABLE_BANKING_KEY oder ENABLE_BANKING_KEY_FILE) */
export function envCredentials(): { applicationId: string; privateKey: string } | null {
  const e = env();
  if (!e.ENABLE_BANKING_APP_ID) return null;
  let privateKey = e.ENABLE_BANKING_KEY?.replace(/\\n/g, "\n");
  if (!privateKey && e.ENABLE_BANKING_KEY_FILE) privateKey = readFileSync(e.ENABLE_BANKING_KEY_FILE, "utf8");
  return privateKey ? { applicationId: e.ENABLE_BANKING_APP_ID, privateKey } : null;
}

export async function loadSettingsRow() {
  const [row] = await db.select().from(schema.enableBankingSettings).where(eq(schema.enableBankingSettings.id, 1));
  return row ?? null;
}

/** Zugangsdaten der Enable-Banking-Anwendung: zuerst aus den Einstellungen, sonst aus der Umgebung; null, wenn nicht eingerichtet */
async function credentials(): Promise<{ applicationId: string; privateKey: string } | null> {
  const row = await loadSettingsRow();
  if (row) return { applicationId: row.applicationId, privateKey: decrypt(row.ciphertext).toString("utf8") };
  return envCredentials();
}

export async function enableBankingConfigured(): Promise<boolean> {
  try {
    return (await credentials()) !== null;
  } catch {
    return false;
  }
}

export const enableBankingSettingsSchema = z.object({
  applicationId: z
    .string()
    .trim()
    .min(1, "Application ID fehlt")
    .max(100)
    .regex(/^[A-Za-z0-9-]+$/, "Nur die Application ID, z. B. aus dem Dateinamen der .pem"),
  /** leer: den gespeicherten Schlüssel behalten */
  privateKey: z.string().max(20_000).optional(),
});

/** Der gespeicherte Schlüssel; nach einem neuen HABEN_ENCRYPTION_KEY eine Meldung statt eines Fehlers der Entschlüsselung */
function gespeicherterSchluessel(ciphertext: Uint8Array): string {
  try {
    return decrypt(ciphertext).toString("utf8");
  } catch (error) {
    throw new BankError(`Der gespeicherte Schlüssel für Enable Banking ist nicht lesbar: ${fehlertext(error)}. Bitte die .pem-Datei neu eintragen.`);
  }
}

/** Prüft den Schlüssel und den Zugang bei Enable Banking und speichert beides verschlüsselt. */
export async function saveEnableBankingSettings(actor: string, input: z.input<typeof enableBankingSettingsSchema>): Promise<void> {
  const data = enableBankingSettingsSchema.parse(input);
  const existing = await loadSettingsRow();
  const pem = data.privateKey?.trim() ? `${data.privateKey.trim()}\n` : existing ? gespeicherterSchluessel(existing.ciphertext) : null;
  if (!pem) throw new BankError("Der private Schlüssel (.pem) fehlt.");
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "rsa") throw new Error(`erwartet RSA, nicht ${key.asymmetricKeyType}`);
  } catch (error) {
    throw new BankError(`Der Schlüssel ist keine gültige .pem-Datei von Enable Banking: ${fehlertext(error)}`);
  }
  try {
    await clientFactory({ applicationId: data.applicationId, privateKey: pem, baseUrl: env().ENABLE_BANKING_API_URL }).aspsps("DE");
  } catch (error) {
    throw new BankError(`Enable Banking lehnt den Zugang ab: ${fehlertext(error)}. Passen Application ID und Schlüssel zusammen?`);
  }
  const values = { applicationId: data.applicationId, ciphertext: encrypt(new TextEncoder().encode(pem)), updatedAt: new Date() };
  await withActor(actor, (tx) =>
    tx
      .insert(schema.enableBankingSettings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: schema.enableBankingSettings.id, set: values }),
  );
  bankCache = null;
}

/** Entfernt den Zugang aus den Einstellungen; ein Zugang aus der Umgebung gilt danach wieder. */
export async function deleteEnableBankingSettings(actor: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(schema.enableBankingSettings).where(eq(schema.enableBankingSettings.id, 1)));
  bankCache = null;
}

/** Für Tests austauschbar: baut den API-Client */
let clientFactory = (options: EnableBankingClientOptions) => new EnableBankingClient(options);

export function setEnableBankingClientFactory(factory: (options: EnableBankingClientOptions) => EnableBankingClient) {
  clientFactory = factory;
}

export async function client(): Promise<EnableBankingClient> {
  let creds;
  try {
    creds = await credentials();
  } catch (error) {
    throw new BankError(`Der Schlüssel für Enable Banking ist nicht lesbar: ${fehlertext(error)}`);
  }
  if (!creds) throw new BankError("Der automatische Abruf ist nicht eingerichtet (Einstellungen › Bank).");
  return clientFactory({ ...creds, baseUrl: env().ENABLE_BANKING_API_URL });
}

/** Banken eines Landes, eine Stunde zwischengespeichert */
export async function listBanks(country = "DE") {
  if (!bankCache || bankCache.country !== country || Date.now() - bankCache.at > 60 * 60 * 1000) {
    try {
      bankCache = { country, at: Date.now(), banks: await (await client()).aspsps(country) };
    } catch (error) {
      throw new BankError(`Bankliste nicht abrufbar: ${fehlertext(error)}`);
    }
  }
  return bankCache.banks
    .map((bank) => ({
      name: bank.name,
      country: bank.country,
      logo: bank.logo ?? null,
      psuTypes: bank.psu_types ?? ["personal"],
      maxConsentDays: Math.min(MAX_CONSENT_DAYS, Math.floor((bank.maximum_consent_validity ?? MAX_CONSENT_DAYS * 86_400) / 86_400)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}
