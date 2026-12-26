import { inCents, TIME_ORDER_MESSAGE } from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { assertHourArticle } from "./artikel.ts";
import { ServiceEntryError } from "./fehler.ts";
import { onActiveInvoice, withInvoice } from "./lesen.ts";

export { ServiceEntryError };
export * from "./lesen.ts";

/**
 * Abrechenbare Leistungen (#417): Zeiteinträge je Kunde. Die Dauer steht in Minuten (höchstens ein Tag), der
 * Stundensatz in Cent als Kopie vom Anlegen: Er kommt vom Kunden, ein eigener Satz am Eintrag geht vor, und eine
 * spätere Änderung am Kunden berührt bestehende Einträge nicht. Ein Eintrag mit Artikel (#2920) hat keinen eigenen Satz:
 * Offen gilt der Preis des Artikels, auf einer Rechnung der beim Abrechnen. Von außen (Kimai, Toggl) angelegte Einträge tragen
 * Quelle und Kennung; derselbe Aufruf zweimal ergibt einen Eintrag.
 */

export const isRealDate = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  // Jahre vor 1900 sind kein Arbeitstag; Postgres lehnt 0000 ab
  // Kein Buchungsjahr: Prüfung eines gültigen Datums
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && d.getUTCFullYear() >= 1900;
};

const clockMinute = z.number().int("Uhrzeit in ganzen Minuten").min(0, "Uhrzeit ungültig").max(1439, "Uhrzeit spätestens 23:59").nullable().optional();

export const serviceEntrySchema = z.object({
  contactId: z.string().uuid("Kunde fehlt"),
  workedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Datum hat die Form JJJJ-MM-TT")
    .refine(isRealDate, "Datum ungültig"),
  minutes: z
    .number()
    .int("Dauer in ganzen Minuten")
    .min(1, "Dauer fehlt")
    .max(24 * 60, "Dauer höchstens 24 Stunden")
    .optional(),
  /** Von und Bis in Minuten seit Mitternacht; dann ergibt sich die Dauer. null = ohne Uhrzeit, fehlt = siehe timeValues */
  startMinute: clockMinute,
  endMinute: clockMinute,
  description: z.string().trim().max(2000).default(""),
  /** Stundensatz in Cent; fehlt = der Satz des Kunden (beim Anlegen) bzw. unverändert (beim Ändern) */
  hourlyRateCents: inCents(z.number().int("Stundensatz in ganzen Cent").min(0, "Stundensatz nicht negativ").max(100_000_00, "Stundensatz zu hoch")).optional(),
  /** Artikel mit Stunden-Einheit; null = keiner, fehlt = keiner (beim Anlegen) bzw. unverändert (beim Ändern) */
  articleId: z.uuid("Artikel ungültig").nullable().optional(),
  /** Erfasst, aber nie in einem Rechnungsentwurf; fehlt = nein (beim Anlegen) bzw. unverändert (beim Ändern) */
  nonBillable: z.boolean().optional(),
  /** Abrechenbare Dauer in Minuten; null = die erfasste, fehlt = unverändert */
  billableMinutes: z
    .number()
    .int("Abrechenbare Dauer in ganzen Minuten")
    .min(1, "Abrechenbare Dauer fehlt")
    .max(24 * 60, "Abrechenbare Dauer höchstens 24 Stunden")
    .nullable()
    .optional(),
  /** Projekt als freier Text; keine Projektverwaltung */
  project: z.string().trim().max(200, "Projekt höchstens 200 Zeichen").optional(),
});

export type ServiceEntryInput = z.input<typeof serviceEntrySchema>;

interface TimeInput {
  minutes?: number | undefined;
  startMinute?: number | null | undefined;
  endMinute?: number | null | undefined;
}

/** Was an Dauer und Uhrzeiten nicht zusammenpasst, mit dem Feld dazu; null, wenn alles passt. Auch für die REST-API */
export function timeProblem({ minutes, startMinute, endMinute }: TimeInput): { field: "minutes" | "start" | "end"; message: string } | null {
  if (typeof startMinute !== typeof endMinute || (startMinute === null) !== (endMinute === null)) {
    return { field: startMinute == null ? "start" : "end", message: "Von und Bis gehören zusammen" };
  }
  if (startMinute == null || endMinute == null) return minutes === undefined ? { field: "minutes", message: "Dauer fehlt" } : null;
  if (endMinute <= startMinute) return { field: "end", message: TIME_ORDER_MESSAGE };
  if (minutes !== undefined && minutes !== endMinute - startMinute) return { field: "minutes", message: "Die Dauer passt nicht zu Von und Bis" };
  return null;
}

const ARTICLE_RATE_MESSAGE = "Mit Artikel kommt der Satz aus dem Artikel. Ohne eigenen Stundensatz senden oder den Artikel entfernen.";

/** Eingabe des Moduls: wie das Schema, Dauer und Uhrzeiten geprüft, die Dauer ausgerechnet */
function withDuration<T extends z.output<typeof serviceEntrySchema>>(data: T): T & { minutes: number } {
  const problem = timeProblem(data);
  if (problem) throw new ServiceEntryError(problem.message);
  if (data.articleId && data.hourlyRateCents !== undefined) throw new ServiceEntryError(ARTICLE_RATE_MESSAGE);
  const { startMinute, endMinute } = data;
  return { ...data, minutes: startMinute != null && endMinute != null ? endMinute - startMinute : data.minutes! };
}

/**
 * Uhrzeiten beim Ändern eines vorhandenen Eintrags: Ein Aufruf ohne sie (ein Zeiterfassungsprogramm oder Umzug, der nur
 * die Dauer kennt) behält sie bei gleicher Dauer; bei anderer passten sie nicht mehr und fallen weg.
 */
function timeValues({ minutes, startMinute, endMinute }: TimeInput & { minutes: number }) {
  const e = schema.serviceEntries;
  if (startMinute !== undefined) return { startMinute, endMinute: endMinute ?? null };
  return {
    startMinute: sql<number | null>`case when ${e.minutes} = ${minutes} then ${e.startMinute} end`,
    endMinute: sql<number | null>`case when ${e.minutes} = ${minutes} then ${e.endMinute} end`,
  };
}

const externalSchema = serviceEntrySchema.extend({
  source: z.string().trim().min(1, "Quelle fehlt").max(40),
  externalId: z.string().trim().min(1, "Kennung fehlt").max(200),
});

export type ExternalServiceEntryInput = z.input<typeof externalSchema>;

/** Sperrt den Eintrag und lehnt ab, wenn er auf einer Rechnung steht, die gilt: erst den Entwurf löschen bzw. die Rechnung stornieren */
async function lockOpenEntry(tx: Tx, id: string): Promise<{ id: string; contactId: string; articleId: string | null }> {
  const [entry] = await tx
    .select({
      id: schema.serviceEntries.id,
      contactId: schema.serviceEntries.contactId,
      articleId: schema.serviceEntries.articleId,
      number: schema.invoices.number,
      status: schema.invoices.status,
      billed: onActiveInvoice,
    })
    .from(schema.serviceEntries)
    .leftJoin(schema.invoices, withInvoice)
    .where(eq(schema.serviceEntries.id, id))
    .for("update", { of: schema.serviceEntries });
  if (!entry) throw new ServiceEntryError("Eintrag nicht gefunden.");
  if (entry.billed) {
    throw new ServiceEntryError(
      entry.status === "draft"
        ? "Der Eintrag steht auf einem Rechnungsentwurf. Lösche den Entwurf, dann lässt er sich wieder ändern."
        : `Der Eintrag ist mit der Rechnung ${entry.number} abgerechnet. Erst ein Storno der Rechnung macht ihn wieder änderbar.`,
    );
  }
  return entry;
}

/** Der Stundensatz des Kunden; wirft, wenn es den Kunden nicht gibt, er keiner (nur Lieferant) oder archiviert ist */
async function contactRate(tx: Tx, contactId: string): Promise<number | null> {
  const [contact] = await tx
    .select({ rate: schema.contacts.hourlyRateCents, isCustomer: schema.contacts.isCustomer, archivedAt: schema.contacts.archivedAt })
    .from(schema.contacts)
    .where(eq(schema.contacts.id, contactId));
  if (!contact) throw new ServiceEntryError("Kunde nicht gefunden.");
  if (!contact.isCustomer) throw new ServiceEntryError("Der Kontakt ist kein Kunde.");
  if (contact.archivedAt !== null) throw new ServiceEntryError("Der Kunde ist archiviert.");
  return contact.rate;
}

/** Werte der neuen Felder beim Anlegen: ohne Angabe nicht „nicht abrechenbar“, ohne abrechenbare Dauer, ohne Projekt */
const vorgaben = (data: { nonBillable?: boolean; billableMinutes?: number | null; project?: string }) => ({
  nonBillable: data.nonBillable ?? false,
  billableMinutes: data.billableMinutes ?? null,
  project: data.project ?? "",
});

/** Satz beim Ändern: mit Artikel keiner, ohne der genannte, nach dem Entfernen des Artikels der des Kunden; sonst unverändert */
async function changedRate(
  tx: Tx,
  entry: { articleId: string | null },
  data: { contactId: string; articleId?: string | null | undefined; hourlyRateCents?: number | undefined },
): Promise<number | null | undefined> {
  const articleId = data.articleId === undefined ? entry.articleId : data.articleId;
  if (articleId !== null) {
    // Ein Satz ohne articleId zählt hier nicht (ein wiederholter Umzug sendet ihn mit); beide zusammen lehnt withDuration ab
    // Der Artikel, den der Eintrag schon hat, darf inzwischen archiviert sein
    if (articleId !== entry.articleId) await assertHourArticle(tx, articleId);
    return null;
  }
  if (data.hourlyRateCents !== undefined || entry.articleId === null) return data.hourlyRateCents;
  const [contact] = await tx.select({ rate: schema.contacts.hourlyRateCents }).from(schema.contacts).where(eq(schema.contacts.id, data.contactId));
  return contact?.rate ?? null;
}

export async function createServiceEntry(actor: string, input: ServiceEntryInput): Promise<string> {
  const data = withDuration(serviceEntrySchema.parse(input));
  return withActor(actor, async (tx) => {
    const contactDefault = await contactRate(tx, data.contactId);
    if (data.articleId) await assertHourArticle(tx, data.articleId);
    const rate = data.articleId ? null : (data.hourlyRateCents ?? contactDefault);
    const [created] = await tx
      .insert(schema.serviceEntries)
      .values({ ...data, ...vorgaben(data), hourlyRateCents: rate, createdBy: actor })
      .returning({ id: schema.serviceEntries.id });
    return created!.id;
  });
}

export async function updateServiceEntry(actor: string, id: string, input: ServiceEntryInput): Promise<void> {
  const data = withDuration(serviceEntrySchema.parse(input));
  await withActor(actor, async (tx) => {
    const entry = await lockOpenEntry(tx, id);
    // Ein Eintrag bleibt änderbar, auch wenn der Kunde inzwischen archiviert ist; ein anderer Kunde muss passen
    if (entry.contactId !== data.contactId) await contactRate(tx, data.contactId);
    await tx
      .update(schema.serviceEntries)
      .set({ ...data, ...timeValues(data), hourlyRateCents: await changedRate(tx, entry, data), updatedAt: sql`now()` })
      .where(eq(schema.serviceEntries.id, id));
  });
}

export async function deleteServiceEntry(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await lockOpenEntry(tx, id);
    await tx.delete(schema.serviceEntries).where(eq(schema.serviceEntries.id, id));
  });
}

/**
 * Legt einen Eintrag mit Quelle und Kennung an oder aktualisiert den vorhandenen mit derselben Kennung (ein Zeiterfassungs-
 * programm schickt dieselbe Zeile bei jedem Abruf). Ein vorhandener Satz bleibt, wenn der Aufruf keinen mitbringt.
 */
export async function upsertExternalServiceEntry(actor: string, input: ExternalServiceEntryInput): Promise<{ id: string; created: boolean }> {
  const { source, externalId, ...rest } = withDuration(externalSchema.parse(input));
  return withActor(actor, async (tx) => {
    // Ein schon abgerechneter Eintrag bleibt, wie er ist: ein erneuter Abruf aus dem Zeiterfassungsprogramm ändert ihn nicht, meldet aber keinen Fehler
    const [existing] = await tx
      .select({ id: schema.serviceEntries.id, articleId: schema.serviceEntries.articleId, billed: onActiveInvoice })
      .from(schema.serviceEntries)
      .where(and(eq(schema.serviceEntries.externalSource, source), eq(schema.serviceEntries.externalId, externalId)))
      .for("update");
    if (existing?.billed) return { id: existing.id, created: false };
    const contactDefault = await contactRate(tx, rest.contactId);
    // Ein genannter Artikel muss auch beim wiederholten Senden wählbar sein (#2920)
    if (rest.articleId) await assertHourArticle(tx, rest.articleId);
    // Behält der Eintrag seinen Artikel, zählt ein mitgesendeter Satz nicht
    const keepsArticle = rest.articleId === undefined && Boolean(existing?.articleId);
    const rate = rest.articleId ? null : (rest.hourlyRateCents ?? contactDefault);
    // Satz eines vorhandenen Eintrags: mit Artikel keiner, nach dem Entfernen der genannte oder der des Kunden, sonst nur der genannte
    const changedRateValue = rest.articleId ? null : rest.articleId === null && existing?.articleId ? rate : keepsArticle ? undefined : rest.hourlyRateCents;
    const [row] = await tx
      .insert(schema.serviceEntries)
      .values({ ...rest, ...vorgaben(rest), hourlyRateCents: rate, externalSource: source, externalId, createdBy: actor })
      .onConflictDoUpdate({
        target: [schema.serviceEntries.externalSource, schema.serviceEntries.externalId],
        set: {
          contactId: rest.contactId,
          workedOn: rest.workedOn,
          minutes: rest.minutes,
          ...timeValues(rest),
          description: rest.description,
          ...(changedRateValue === undefined ? {} : { hourlyRateCents: changedRateValue }),
          ...(rest.articleId === undefined ? {} : { articleId: rest.articleId }),
          ...(rest.nonBillable === undefined ? {} : { nonBillable: rest.nonBillable }),
          ...(rest.billableMinutes === undefined ? {} : { billableMinutes: rest.billableMinutes }),
          ...(rest.project === undefined ? {} : { project: rest.project }),
          updatedAt: sql`now()`,
        },
      })
      .returning({ id: schema.serviceEntries.id, created: sql<boolean>`(xmax = 0)` });
    return { id: row!.id, created: row!.created };
  });
}

/** Kennungen einer Quelle, deren Eintrag in Haben auf einer gültigen Rechnung steht; ein erneuter Abruf ändert sie nicht */
export async function billedExternalIds(source: string, externalIds: readonly string[]): Promise<Set<string>> {
  if (externalIds.length === 0) return new Set();
  const rows = await db
    .select({ id: schema.serviceEntries.externalId })
    .from(schema.serviceEntries)
    .where(and(eq(schema.serviceEntries.externalSource, source), inArray(schema.serviceEntries.externalId, [...externalIds]), onActiveInvoice));
  return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
}
