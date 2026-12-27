import { randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import { decrypt, encrypt, gespeicherterZugang } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { adapterFuer } from "./anbieter.ts";

const sealed = (value: unknown) => encrypt(Buffer.from(JSON.stringify(value)));
const read = (ciphertext: Uint8Array) =>
  JSON.parse(decrypt(ciphertext).toString("utf8")) as { eingabe: Record<string, string>; config: unknown; zugang?: unknown; verbindungId?: string };
const invalid = () => new UserError("Die Anmeldung ist abgelaufen oder gehört zu einem anderen Zugang. Bitte erneut verbinden.");

export async function bereinigeOAuth(actor: string, now: Date) {
  await withActor(actor, (tx) => tx.delete(schema.pspOAuth).where(lte(schema.pspOAuth.expiresAt, now)));
}

export async function starteOAuth(actor: string, provider: string, eingabe: Record<string, string>, config: unknown, now = new Date(), verbindungId?: string) {
  const adapter = adapterFuer(provider);
  if (!adapter?.oauth) throw new UserError("Dieser Anbieter unterstützt keine Anmeldung mit Weiterleitung.");
  const parsedConfig = adapter.configSchema.parse(config);
  if (verbindungId) {
    const [existing] = await db
      .select()
      .from(schema.pspConnections)
      .where(and(eq(schema.pspConnections.id, verbindungId), eq(schema.pspConnections.provider, provider)));
    if (!existing) throw invalid();
    if (JSON.stringify(adapter.configSchema.parse(existing.config)) === JSON.stringify(parsedConfig)) {
      // Nicht mehr lesbar (#4189): nichts zu ergänzen, der Anbieter nennt fehlende Felder wie beim ersten Verbinden
      const text = gespeicherterZugang(existing.ciphertext);
      const bisher = text === null ? {} : (adapter.zugangLesen(text) as Record<string, unknown>);
      eingabe = Object.fromEntries(
        adapter.felder.filter((f) => f.art === "geheim").map((f) => [f.name, eingabe[f.name]?.trim() || String(bisher[f.name] ?? "")]),
      );
    }
  }
  const id = randomBytes(32).toString("hex");
  const url = adapter.oauth.adresse(eingabe, parsedConfig, id);
  await withActor(actor, async (tx) => {
    await tx.delete(schema.pspOAuth).where(lte(schema.pspOAuth.expiresAt, now));
    await tx.insert(schema.pspOAuth).values({
      id,
      actor,
      provider,
      phase: "offen",
      expiresAt: new Date(now.getTime() + 15 * 60_000),
      ciphertext: sealed({ eingabe, config: parsedConfig, verbindungId }),
    });
  });
  return { url };
}

export async function beendeOAuth(actor: string, state: string, code: string, now = new Date()) {
  // Einmalig beanspruchen, bevor ein Code getauscht wird. Parallele oder wiederholte Rückleitungen tauschen ihn nie erneut.
  const row = await withActor(actor, async (tx) => {
    const [claimed] = await tx
      .update(schema.pspOAuth)
      .set({ phase: "tausch" })
      .where(and(eq(schema.pspOAuth.id, state), eq(schema.pspOAuth.actor, actor), eq(schema.pspOAuth.phase, "offen"), gt(schema.pspOAuth.expiresAt, now)))
      .returning();
    return claimed;
  });
  if (!row) throw invalid();
  const adapter = adapterFuer(row.provider);
  if (!adapter?.oauth) throw invalid();
  const pending = read(row.ciphertext);
  try {
    const zugang = await adapter.oauth.abschliessen(pending.eingabe, adapter.configSchema.parse(pending.config), code, now);
    // Nach erfolgreichem Callback ersetzt ein neues Ticket den State, der zuvor bei eBay lag.
    const ticket = randomBytes(32).toString("hex");
    await withActor(actor, async (tx) => {
      await tx.delete(schema.pspOAuth).where(eq(schema.pspOAuth.id, state));
      await tx.insert(schema.pspOAuth).values({
        id: ticket,
        actor,
        provider: row.provider,
        phase: "bereit",
        expiresAt: new Date(now.getTime() + 30 * 60_000),
        ciphertext: sealed({ eingabe: {}, config: pending.config, zugang, verbindungId: pending.verbindungId }),
      });
    });
    return { provider: row.provider, ticket };
  } catch {
    await withActor(actor, (tx) => tx.delete(schema.pspOAuth).where(eq(schema.pspOAuth.id, state)));
    throw new UserError("Der Anbieter konnte die Anmeldung nicht abschließen. Bitte erneut verbinden.");
  }
}

async function fertigeAnmeldung(actor: string, ticket: string) {
  const [row] = await db
    .select()
    .from(schema.pspOAuth)
    .where(
      and(eq(schema.pspOAuth.id, ticket), eq(schema.pspOAuth.actor, actor), eq(schema.pspOAuth.phase, "bereit"), gt(schema.pspOAuth.expiresAt, new Date())),
    );
  if (!row) throw invalid();
  return { row, value: read(row.ciphertext) };
}

export async function oauthStand(actor: string, ticket: string) {
  const { row, value } = await fertigeAnmeldung(actor, ticket);
  return {
    provider: row.provider,
    ticket,
    config: adapterFuer(row.provider)!.configSchema.parse(value.config) as Record<string, string | boolean>,
    verbindungId: value.verbindungId,
  };
}

/** Nur ein durch den Inhaber abgeschlossener OAuth-Lauf darf einen Tokenzugang in die Eingabe einsetzen. */
export async function oauthEingabe(actor: string, provider: string, eingabe: Record<string, string>, config: unknown) {
  const { _oauthZugang: _ignore, ...clean } = eingabe;
  if (!clean._oauthTicket) return clean;
  const { row, value } = await fertigeAnmeldung(actor, clean._oauthTicket);
  if (row.provider !== provider || JSON.stringify(adapterFuer(provider)!.configSchema.parse(config)) !== JSON.stringify(value.config)) throw invalid();
  return { ...clean, _oauthZugang: JSON.stringify(value.zugang) };
}
