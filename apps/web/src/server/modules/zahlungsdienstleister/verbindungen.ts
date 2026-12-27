import { and, asc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { PaymentProvider } from "@haben/core";
import { z } from "zod";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { today } from "../../today.ts";
import { dateiGesperrteKonten, keineExterneQuelle, openConflicts, providerKontoAnlegen, sachkontoAuswahl } from "../bank/index.ts";
import { type PspAdapter, STANDARD_SCHRITTE } from "./adapter.ts";
import { ANBIETER, adapterFuer } from "./anbieter.ts";
import { configHinweise, gleicheConfig } from "./config-hinweise.ts";
import { RHYTHMEN, type Rhythmus } from "./regeln.ts";
import { oauthEingabe, oauthStand } from "./oauth.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";
import { freiesKonto, gebundenesKonto, gewaehltesKonto, kontoNachBindung, kontoSperren } from "./verbindung-konto.ts";
import { eigenesTestkonto, modusBeibehalten, testHinweis } from "./testkonto.ts";

/*
 * Verbindungen zu Zahlungsdienstleistern speichern, prüfen, lesen und entfernen (#1729; eingerichtet auf der Bankseite, #1951). Eine Zeile in
 * psp_connections je Verbindung; was beim Anbieter anders ist, entscheidet sein Adapter (anbieter.ts). Der Zugang liegt
 * AES-256-GCM-verschlüsselt in ciphertext, nie im Klartext in der Datenbank, im Protokoll oder in einer Meldung.
 */

type Row = typeof schema.pspConnections.$inferSelect;

export interface Verbindung {
  row: Row;
  adapter: PspAdapter;
  zugang: unknown;
  config: unknown;
}

function adapterOderFehler(provider: string): PspAdapter {
  const adapter = adapterFuer(provider);
  if (!adapter) throw new ZahlungsdienstleisterError(`Für „${provider}“ gibt es keinen Abruf.`);
  return adapter;
}

/** Config des Adapters prüfen; die erste Meldung als UserError am Feld */
function configLesen(adapter: PspAdapter, roh: unknown): unknown {
  const parsed = adapter.configSchema.safeParse(roh ?? {});
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  throw new ZahlungsdienstleisterError(issue.message, { felder: issue.path.map(String) });
}

/** Auch mit einem nicht mehr lesbaren Zugang (#4189): dann ist `zugang` null */
async function ladeGespeicherte(id: string): Promise<(Omit<Verbindung, "zugang"> & { zugang: unknown | null }) | null> {
  const [row] = await db.select().from(schema.pspConnections).where(eq(schema.pspConnections.id, id));
  if (!row) return null;
  const adapter = adapterOderFehler(row.provider);
  const text = gespeicherterZugang(row.ciphertext);
  return { row, adapter, zugang: text === null ? null : adapter.zugangLesen(text), config: configLesen(adapter, row.config) };
}

export async function ladeVerbindung(id: string): Promise<Verbindung | null> {
  const verbindung = await ladeGespeicherte(id);
  if (verbindung?.zugang === null) throw new ZahlungsdienstleisterError(ZUGANG_UNLESBAR);
  return verbindung;
}

export async function alleVerbindungen(): Promise<Row[]> {
  return db.select().from(schema.pspConnections).orderBy(asc(schema.pspConnections.createdAt), asc(schema.pspConnections.id));
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tag als JJJJ-MM-TT");

export const verbindungSchema = z.object({
  /** fehlt: neue Verbindung */
  id: z.uuid().optional(),
  provider: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1, "Name fehlt").max(100),
  /** Konto des Zahlungsdienstleisters in Haben; leer: das älteste noch freie Konto des Anbieters */
  bankAccountId: z.uuid().nullable().default(null),
  /** Geheime Felder des Adapters; leer: gespeicherte behalten */
  eingabe: z.record(z.string(), z.string().max(500)).default({}),
  /** Nicht geheime Einstellungen des Adapters */
  config: z.record(z.string(), z.unknown()).default({}),
  /** Erster Tag, den der Abruf holt */
  fetchFrom: day,
  /** Wie oft der Zeitplan abruft */
  rhythmus: z.enum(RHYTHMEN).default("taeglich"),
});

/** Die Verbindung, die dieses Konto beim Anbieter schon abruft, außer der mit der Kennung id; null, wenn es keine gibt */
async function verbindungZumKonto(adapter: PspAdapter, accountId: string, id: string | null) {
  const [andere] = await db
    .select({ id: schema.pspConnections.id, name: schema.pspConnections.name, bankAccountId: schema.pspConnections.bankAccountId })
    .from(schema.pspConnections)
    .where(
      and(
        eq(schema.pspConnections.provider, adapter.provider),
        eq(schema.pspConnections.accountId, accountId),
        id ? ne(schema.pspConnections.id, id) : sql`true`,
      ),
    );
  return andere ?? null;
}

const schonVerbundenText = (adapter: PspAdapter, name: string) => `Dieses ${adapter.name}-Konto ist schon als „${name}“ verbunden.`;

/** Fehler, wenn eine andere Verbindung schon dieses Konto beim Anbieter abruft */
async function kontoBeimAnbieterFrei(adapter: PspAdapter, accountId: string, id: string | null) {
  const andere = await verbindungZumKonto(adapter, accountId, id);
  if (andere) throw new ZahlungsdienstleisterError(schonVerbundenText(adapter, andere.name));
}

/**
 * Speichert eine Verbindung. Ein neuer Zugang wird beim Anbieter geprüft und liefert die Kontokennung; gehört er zu einem
 * anderen Konto, beginnt der Abruf wieder am gewählten Tag, weil der Stand des alten Kontos nichts über das neue sagt.
 * Geänderte Einstellungen ohne neuen Zugang prüft der Anbieter mit dem gespeicherten, damit „Bearbeiten“ dieselben
 * Hinweise bekommt wie die Einrichtung (etwa fehlende Rechte für neue Metadaten, #1915).
 * Ist der gespeicherte Zugang nicht mehr lesbar (#4189), braucht es wie beim ersten Eintragen alle Felder.
 * Gibt die Kennung der Verbindung und die Hinweise der Prüfung zurück.
 */
export async function speichereVerbindung(actor: string, input: z.input<typeof verbindungSchema>): Promise<{ id: string; hinweise: string[] }> {
  const data = verbindungSchema.parse(input);
  const adapter = adapterOderFehler(data.provider);
  if (data.fetchFrom > today()) throw new ZahlungsdienstleisterError("Der erste Tag des Abrufs liegt in der Zukunft.", { felder: ["fetchFrom"] });
  const config = configLesen(adapter, data.config);
  const fehler = adapter.einstellungFehler?.({ fetchFrom: data.fetchFrom, config }, today());
  if (fehler) throw new ZahlungsdienstleisterError(fehler, { felder: ["fetchFrom"] });
  const existing = data.id ? await ladeGespeicherte(data.id) : null;
  if (data.id && !existing) throw new ZahlungsdienstleisterError("Die Verbindung gibt es nicht mehr.");
  if (existing && existing.row.provider !== adapter.provider) throw new ZahlungsdienstleisterError("Der Anbieter einer Verbindung lässt sich nicht ändern.");
  const id = existing?.row.id ?? null;
  const gewaehlt = data.bankAccountId ? await gewaehltesKonto(data.bankAccountId, adapter.provider, id, existing?.row.bankAccountId ?? null) : null;
  const eingabe = await oauthEingabe(actor, data.provider, data.eingabe, config);
  const neuerZugang = adapter.zugangAusEingabe(
    eingabe,
    config,
    existing && existing.zugang !== null ? { zugang: existing.zugang, config: existing.config } : null,
  );
  const zugang = neuerZugang ?? existing!.zugang;
  const pruefung = neuerZugang ? await adapter.pruefen(neuerZugang, config) : null;
  // Geänderte Einstellungen ohne neuen Zugang: Hinweise mit dem gespeicherten
  const configGeaendert = !pruefung && !gleicheConfig(existing!.config, config);
  const hinweise = configGeaendert ? await configHinweise(adapter, zugang, config) : (pruefung?.hinweise ?? []);
  const accountId = pruefung?.accountId ?? existing!.row.accountId;
  if (existing) modusBeibehalten(adapter, existing.row.accountId, accountId);
  await kontoBeimAnbieterFrei(adapter, accountId, id);
  const gebunden = await kontoNachBindung(adapter, accountId, { id, gewaehlt, bisher: existing?.row.bankAccountId ?? null });
  eigenesTestkonto(adapter.provider, accountId, gewaehlt, [gebunden?.id, existing?.row.bankAccountId]);
  const anderesKonto = existing !== null && existing.row.accountId !== accountId;
  const bankAccountId =
    gewaehlt ?? gebunden?.id ?? (anderesKonto ? null : existing?.row.bankAccountId) ?? (await freiesKonto(db, adapter.provider, id, accountId))?.id ?? null;
  // Ein Konto, eine Quelle (#306): hat das Konto des Abrufs schon eine externe Quelle, keine Verbindung
  if (bankAccountId) await keineExterneQuelle(db, [bankAccountId]);
  const startGeaendert = existing?.row.abrufStart !== data.fetchFrom;
  const values = {
    provider: adapter.provider,
    name: data.name,
    bankAccountId,
    accountId,
    keyHint: pruefung?.keyHint ?? existing!.row.keyHint,
    config: config as Record<string, string | number | boolean | null>,
    ciphertext: encrypt(new TextEncoder().encode(JSON.stringify(zugang))),
    ...(pruefung ? { zugangGueltigBis: pruefung.gueltigBis ?? null } : {}),
    abrufStart: data.fetchFrom,
    rhythmus: data.rhythmus,
    // Ein anderer Start oder ein anderes Konto beginnt wieder am gewählten Tag
    fetchFrom: anderesKonto || startGeaendert || !existing ? data.fetchFrom : existing.row.fetchFrom,
    ...(anderesKonto ? { coveredFrom: null, coveredTo: null } : {}),
    ...(anderesKonto || neuerZugang ? { lastError: null } : {}),
    // Ohne Fehler gilt last_sync_at als erfolgreicher Abruf (BWA, kontoAbdeckung); der fehlgeschlagene Anlauf oder der Abruf
    // eines anderen Kontos ist keiner. Der Zeitplan ruft dann gleich ab.
    ...(anderesKonto || (neuerZugang && existing?.row.lastError) ? { lastSyncAt: null } : {}),
    updatedAt: new Date(),
  };
  const gespeichert = await withActor(actor, async (tx) => {
    if (values.bankAccountId) await kontoSperren(tx, values.bankAccountId, existing?.row.bankAccountId ?? null);
    // Vor dem neuen Konto, dessen Eintrag die Sperre des Audit-Logs nimmt: dieselbe Reihenfolge wie im Abruf (verbindungBesteht)
    if (id) await tx.select({ id: schema.pspConnections.id }).from(schema.pspConnections).where(eq(schema.pspConnections.id, id)).for("update");
    // Ohne freies Konto legt die Verbindung ihr eigenes an, mit ihrem Namen; erst wenn alle neun Verrechnungskonten belegt sind, Fehler
    if (!values.bankAccountId) values.bankAccountId = (await providerKontoAnlegen(tx, { name: data.name, provider: adapter.provider as PaymentProvider })).id;
    if (id) {
      await tx.update(schema.pspConnections).set(values).where(eq(schema.pspConnections.id, id));
      return id;
    }
    const [neu] = await tx.insert(schema.pspConnections).values(values).returning({ id: schema.pspConnections.id });
    return neu!.id;
  });
  return { id: gespeichert, hinweise };
}

/**
 * Prüft einen neuen Zugang beim Anbieter, ohne etwas zu speichern (Schritt „Zugang“ der Einrichtung, #1951): erkannte
 * Kontokennung, ob dieses Konto beim Anbieter schon als Verbindung besteht, und das Konto in Haben, das „Automatisch“
 * nähme. Hält die Quellenbindung (#306) das Konto beim Anbieter schon an einem Konto in Haben, ist es dieses (gebunden).
 */
export async function zugangPruefen(provider: string, eingabe: Record<string, string>, rohConfig: unknown, actor = "") {
  const adapter = adapterOderFehler(provider);
  const config = configLesen(adapter, rohConfig);
  const zugang = adapter.zugangAusEingabe(await oauthEingabe(actor, provider, eingabe, config), config, null);
  const pruefung = await adapter.pruefen(zugang, config);
  const verbindungId = eingabe._oauthTicket ? ((await oauthStand(actor, eingabe._oauthTicket)).verbindungId ?? null) : null;
  const verbunden = await verbindungZumKonto(adapter, pruefung.accountId, verbindungId);
  // Schon verbunden: Speichern lehnte ab, ein Konto in Haben gibt es dann nicht zu wählen
  const gebunden = verbunden ? null : await gebundenesKonto(adapter, pruefung.accountId, verbindungId);
  const frei = verbunden || gebunden ? null : await freiesKonto(db, adapter.provider, verbindungId, pruefung.accountId);
  return {
    accountId: pruefung.accountId,
    keyHint: pruefung.keyHint,
    gueltigBis: pruefung.gueltigBis ?? null,
    hinweise: pruefung.hinweise ?? [],
    schonVerbunden: verbunden && { ...verbunden, text: schonVerbundenText(adapter, verbunden.name) },
    /** Konto in Haben, das „Automatisch“ nimmt; null: Speichern legt eines mit dem Namen der Verbindung an */
    konto: gebunden ?? frei,
    gebunden: gebunden !== null,
    /** Nur Testdaten (#4175): immer ein eigenes Konto, keines zu wählen */
    testdaten: testHinweis(adapter.provider, pruefung.accountId) !== null,
  };
}

/** Entfernt die Verbindung ganz; übernommene Umsätze bleiben im Konto stehen */
export async function entferneVerbindung(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(schema.pspConnections).where(eq(schema.pspConnections.id, id)));
}

/** Setzt das Konto einer Verbindung ohne gewähltes Konto auf das älteste freie des Anbieters; null, wenn es keins gibt */
export async function kontoDerVerbindung(actor: string, row: Row) {
  if (row.bankAccountId) {
    const [konto] = await db
      .select({ id: schema.bankAccounts.id, name: schema.bankAccounts.name })
      .from(schema.bankAccounts)
      .where(eq(schema.bankAccounts.id, row.bankAccountId));
    return konto ?? null;
  }
  const konto = await freiesKonto(db, row.provider, row.id, row.accountId);
  if (konto) {
    await withActor(actor, (tx) =>
      tx
        .update(schema.pspConnections)
        .set({ bankAccountId: konto.id })
        .where(and(eq(schema.pspConnections.id, row.id), isNull(schema.pspConnections.bankAccountId))),
    );
  }
  return konto;
}

/** Was die Oberfläche von einem Anbieter braucht, ohne Funktionen */
const anbieterFuerOberflaeche = (a: PspAdapter) => ({
  provider: a.provider,
  name: a.name,
  beschreibung: a.beschreibung,
  link: a.link,
  zugangName: a.zugangName,
  felder: a.felder,
  schritte: a.schritte ?? STANDARD_SCHRITTE,
  oauth: Boolean(a.oauth),
});

/** Hinweis des Adapters zur gespeicherten config; eine ungültige zeigt keinen */
function configHinweis(row: Row): string | null {
  const adapter = adapterFuer(row.provider);
  const parsed = adapter?.configSchema.safeParse(row.config);
  return adapter && parsed?.success ? (adapter.configHinweis?.(parsed.data) ?? null) : null;
}

/** Ob der Zugang lesbar ist; ist er es nicht (#4189), steht das statt des letzten Fehlers an der Verbindung */
function zugangStand(row: Row) {
  const unlesbar = gespeicherterZugang(row.ciphertext) === null;
  return { unlesbar, lastError: unlesbar ? ZUGANG_UNLESBAR : row.lastError };
}

/** Für Bankseite und Einrichtung: alle Verbindungen ohne Zugang, die Anbieter mit ihren Feldern und die Konten zur Auswahl */
export async function verbindungenUebersicht() {
  const [rows, konten, konflikte, abgerufen, sachkonten] = await Promise.all([
    alleVerbindungen(),
    db
      .select({
        id: schema.bankAccounts.id,
        name: schema.bankAccounts.name,
        provider: schema.bankAccounts.provider,
        marketplace: schema.bankAccounts.marketplace,
      })
      .from(schema.bankAccounts)
      .where(and(isNotNull(schema.bankAccounts.provider), isNull(schema.bankAccounts.excludedAt)))
      .orderBy(asc(schema.bankAccounts.createdAt)),
    openConflicts(),
    dateiGesperrteKonten(),
    sachkontoAuswahl(),
  ]);
  const kontoName = new Map(konten.map((k) => [k.id, k.name]));
  return {
    /** Vorschlag für „Abruf ab“ einer neuen Verbindung */
    heute: today(),
    anbieter: ANBIETER.map(anbieterFuerOberflaeche),
    konten: konten.filter((k) => ANBIETER.some((a) => a.provider === k.provider)),
    /** Alle Konten bei einem Zahlungsdienstleister, auch private und ohne Adapter: Einrichtung mit Datei (#2008) */
    alleKonten: konten,
    /** Konten mit einer Quelle (Abruf in Haben, auch Etsy, oder externe Quelle): keine Datei hinein (#1988); Amazon-Konten schon (#1947) */
    abgerufeneKonten: abgerufen,
    /** Auswahl „Sachkonto“ eines neuen Kontos: Bank-Sachkonto statt Verrechnungskonto (#1852 in #1853) */
    sachkonten,
    verbindungen: rows.map((row) => ({
      ...zugangStand(row),
      id: row.id,
      provider: row.provider,
      name: row.name,
      bankAccountId: row.bankAccountId,
      kontoName: row.bankAccountId ? (kontoName.get(row.bankAccountId) ?? null) : null,
      accountId: row.accountId,
      keyHint: row.keyHint,
      config: row.config,
      hinweis: testHinweis(row.provider, row.accountId) ?? configHinweis(row),
      /** Holt nur Testdaten (#4175) */
      testdaten: testHinweis(row.provider, row.accountId) !== null,
      // Die Wahl aus den Einstellungen, nicht der vorrückende Stand des Abrufs (der steht in naechsterAbrufAb)
      fetchFrom: row.abrufStart,
      naechsterAbrufAb: row.fetchFrom,
      rhythmus: row.rhythmus as Rhythmus,
      lastSyncAt: row.lastSyncAt,
      zugangGueltigBis: row.zugangGueltigBis,
      updatedAt: row.updatedAt,
      /** Offene Konflikte des Abrufs (#306): Bis sie geklärt sind, übernimmt Haben aus diesem Abruf nichts */
      konflikte: konflikte.filter((k) => k.provider === row.provider && row.bankAccountId !== null && k.bankAccountId === row.bankAccountId),
    })),
  };
}
