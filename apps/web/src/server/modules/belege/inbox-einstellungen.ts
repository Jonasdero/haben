import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { encrypt } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { loadMailSettings } from "../mail/index.ts";
import { normalizeSenders } from "./inbox-absender.ts";
import { IMAP_PRESETS, InboxError } from "./inbox-imap.ts";

/** Einstellungen am Postfach für Belege: Zugang über IMAP oder Microsoft 365, Ordner, Absender und was nach dem Abruf geschieht */

const HOST = /^[A-Za-z0-9.-]+$/;
const MAILBOX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const inboxSettingsSchema = z
  .object({
    /** IMAP mit Passwort oder Microsoft 365 über Graph mit dem Zugang aus dem E-Mail-Versand */
    transport: z.enum(["imap", "graph"]).default("imap"),
    host: z.string().trim().max(253).nullish(),
    port: z.number().int().min(1).max(65535).nullish(),
    secure: z.boolean().nullish(),
    /** Bei IMAP der Benutzername, bei Microsoft 365 die Adresse des Postfachs */
    username: z.string().trim().max(320),
    /** leer: das gespeicherte Passwort behalten */
    password: z.string().max(500).optional(),
    folder: z.string().trim().min(1, "Ordner fehlt").max(200).default("INBOX"),
    /** Ordner für Ausgangsrechnungen aus Fremdsystemen; leer: aus */
    outboundFolder: z
      .string()
      .trim()
      .max(200)
      .nullish()
      .transform((value) => value || null),
    /** Adresse oder Domain je Eintrag; leer: jeder Absender */
    allowedSenders: z
      .array(z.string().max(320))
      .max(200)
      .default([])
      .transform(normalizeSenders)
      .refine((list) => list.every((entry) => /^[^\s,;<>]+$/.test(entry)), "Je Eintrag eine Adresse oder Domain ohne Leerzeichen"),
    /** Was nach dem Ablegen mit der Mail im Postfach geschieht */
    afterFetch: z.enum(["seen", "move", "delete"]).default("seen"),
    /** Zielordner bei „move“ */
    archiveFolder: z
      .string()
      .trim()
      .max(200)
      .nullish()
      .transform((value) => value || null),
    enabled: z.boolean().default(true),
  })
  .superRefine((s, ctx) => {
    if (s.transport === "graph") {
      if (!MAILBOX.test(s.username)) ctx.addIssue({ code: "custom", path: ["username"], message: "Adresse des Postfachs fehlt, z. B. rechnungen@firma.de" });
      return;
    }
    if (!s.host) ctx.addIssue({ code: "custom", path: ["host"], message: "Server fehlt" });
    else if (!HOST.test(s.host)) ctx.addIssue({ code: "custom", path: ["host"], message: "Nur der Servername, z. B. imap.gmail.com" });
    if (s.port == null) ctx.addIssue({ code: "custom", path: ["port"], message: "Port fehlt" });
    if (s.secure == null) ctx.addIssue({ code: "custom", path: ["secure"], message: "Verschlüsselung fehlt" });
    if (!s.username) ctx.addIssue({ code: "custom", path: ["username"], message: "Benutzername fehlt" });
  })
  .refine((s) => s.afterFetch !== "move" || !!s.archiveFolder, {
    path: ["archiveFolder"],
    message: "Zielordner fehlt",
  })
  .refine(
    (s) => s.afterFetch !== "move" || !s.archiveFolder || ![s.folder, s.outboundFolder].some((f) => f?.toLowerCase() === s.archiveFolder?.toLowerCase()),
    {
      path: ["archiveFolder"],
      message: "Der Zielordner muss ein anderer sein als Eingangs- und Ausgangsordner",
    },
  )
  .refine((s) => !s.outboundFolder || s.outboundFolder.toLowerCase() !== s.folder.toLowerCase(), {
    path: ["outboundFolder"],
    message: "Ausgangsordner und Eingangsordner müssen verschieden sein",
  });

export type InboxSettingsInput = z.input<typeof inboxSettingsSchema>;
export type InboxSettings = typeof schema.inboxSettings.$inferSelect;

export const GRAPH_FEHLT = "Für Microsoft 365 nutzt Haben den Zugang aus dem E-Mail-Versand. Richte dort zuerst den Versand über Microsoft 365 ein.";

export async function loadInboxSettings(): Promise<InboxSettings | null> {
  const [row] = await db.select().from(schema.inboxSettings).where(eq(schema.inboxSettings.id, 1));
  return row ?? null;
}

/** Für die Oberfläche: alles außer dem Passwort, dazu ob der E-Mail-Versand über Microsoft 365 läuft */
export async function inboxSummary() {
  const settings = await loadInboxSettings();
  const last = await db.select().from(schema.inboxMessages).orderBy(desc(schema.inboxMessages.createdAt)).limit(5);
  const mail = await loadMailSettings();
  return {
    settings: settings
      ? {
          transport: settings.transport,
          host: settings.host,
          port: settings.port,
          secure: settings.secure,
          username: settings.username,
          folder: settings.folder,
          outboundFolder: settings.outboundFolder,
          allowedSenders: settings.allowedSenders,
          afterFetch: settings.afterFetch,
          archiveFolder: settings.archiveFolder,
          enabled: settings.enabled,
          lastRunAt: settings.lastRunAt,
          lastRejected: settings.lastRejected,
          lastError: settings.lastError,
        }
      : null,
    last,
    presets: IMAP_PRESETS,
    graphBereit: mail?.transport === "graph",
  };
}

/** Zugang je Weg: bei Microsoft 365 weder Server noch Passwort, bei IMAP das neue oder das gespeicherte Passwort */
async function zugang(data: z.output<typeof inboxSettingsSchema>, password: string | undefined, existing: InboxSettings | null) {
  if (data.transport === "graph") {
    if ((await loadMailSettings())?.transport !== "graph") throw new InboxError(GRAPH_FEHLT);
    return { host: null, port: null, secure: null, ciphertext: null };
  }
  const kept = existing?.transport === "imap" ? existing.ciphertext : null;
  if (!password && !kept) throw new InboxError("Passwort fehlt.");
  return {
    host: data.host!,
    port: data.port!,
    secure: data.secure!,
    ciphertext: password ? encrypt(new TextEncoder().encode(password)) : kept!,
  };
}

export async function saveInboxSettings(actor: string, input: InboxSettingsInput): Promise<void> {
  const { password, ...parsed } = inboxSettingsSchema.parse(input);
  const existing = await loadInboxSettings();
  const values = {
    ...parsed,
    ...(await zugang(parsed, password, existing)),
    archiveFolder: parsed.afterFetch === "move" ? parsed.archiveFolder : null,
    updatedAt: new Date(),
  };
  await withActor(actor, (tx) =>
    tx
      .insert(schema.inboxSettings)
      .values({ id: 1, ...values })
      .onConflictDoUpdate({ target: schema.inboxSettings.id, set: values }),
  );
}

export async function deleteInboxSettings(actor: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(schema.inboxSettings).where(eq(schema.inboxSettings.id, 1)));
}
