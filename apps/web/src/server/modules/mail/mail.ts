import { desc, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { markenversand, type MarkenAbsender } from "../stammdaten/index.ts";
import { melden } from "../webhooks/index.ts";
import { env } from "../../env.ts";
import { errorCause, logFailure } from "./error-cause.ts";
import { MailError } from "./errors.ts";
import { loadReminderSettings, systemRecipient } from "./owner.ts";
import { loadMailSettings } from "./settings.ts";
import { ablegen, CHECK_INSTANCE, zusammensetzen } from "./ablage.ts";
import { ladeSignatur, mitSignatur } from "./signatur.ts";
import { type MailBild, type Sender, type OutgoingMail, transportFor } from "./transport.ts";

export { MailError } from "./errors.ts";
export {
  deleteMailSettings,
  loadMailSettings,
  mailCommonSchema,
  mailSettingsSchema,
  mailSettingsSummary,
  putMailTemplates,
  mailTargetChanged,
  saveMailSettings,
  saveMailSignature,
  saveMailTemplates,
  SMTP_PRESETS,
} from "./settings.ts";
export type { MailSettingsInput } from "./settings.ts";
export { mailSignatureSchema, mailTemplatesSchema } from "./vorlagen-schema.ts";
export { escapeHtml } from "./html.ts";
export { ladeSignatur, mitSignatur, signaturText } from "./signatur.ts";
export { setMailTransportForTests } from "./transport.ts";
export { setSentFolderForTests } from "./ablage.ts";

/**
 * E-Mail: Einstellungen und Versand mit Protokoll. Erinnerungen an Fristen (finanzamt/fristen-mail.ts) und die
 * Prüfwert-Mail (auswertungen/pruefwert-mail.ts) senden hierüber. Der Versandweg (SMTP, auch Gmail mit
 * App-Passwort, oder Microsoft Graph) steckt hinter `transport.ts`. Der Systemversand nutzt nur die Umgebung.
 */

export const MAIL_ACTOR = "system:mail";

export interface Message {
  kind: "test" | "fristen" | "rechnung" | "mahnung" | "angebot" | "nachfassen" | "pruefwert";
  /** ein oder mehrere Empfänger, durch Komma getrennt */
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  html: string;
  attachments?: { filename: string; content: Buffer | string; contentType: string }[];
  /** Eingebettete Bilder des HTML-Teils (#4021); sie stehen nicht als Anhang im Protokoll */
  bilder?: MailBild[];
  reminderKeys?: string[];
  /** Beim Zusammenstellen der Nachricht gewählter Weg für Mails an den Inhaber. */
  systemversand?: boolean;
  /** Absender des Markenprofils (#245); was leer ist, kommt aus den Einstellungen */
  absender?: MarkenAbsender;
  invoiceId?: string;
  dunningId?: string;
  quoteId?: string;
}

/** Name im Absender: der eingetragene, sonst der Firmenname, damit Kunden nicht „Haben“ als Absender sehen */
export function senderName(fromName: string, companyName: string): string {
  return fromName.trim() || companyName.trim() || "Haben";
}

/**
 * Zugang mit dem Absender eines Markenprofils (#245), leere Felder aus den Einstellungen. Lehnt der Server die Adresse ab,
 * bleibt es beim Fehler: Unter dem Absender der Firma ginge der Beleg unter der falschen Marke hinaus. Beim Zugang der Instanz
 * (#2758) bestimmt der Betreiber die Adresse, von der Marke gelten dann Name und Antwortadresse.
 */
export function mitAbsender<S extends Pick<Sender, "fromAddress" | "fromName" | "replyTo"> & { managed?: boolean }>(
  settings: S,
  marke: MarkenAbsender | null | undefined,
): S {
  if (!marke) return settings;
  return {
    ...settings,
    fromAddress: (!settings.managed && marke.mailFromAddress) || settings.fromAddress,
    fromName: marke.mailFromName || settings.fromName,
    replyTo: marke.mailReplyTo || settings.replyTo,
  };
}

type Versand = { error: string | null; sentFolder: string | null; sentFolderError: string | null };

/** Eine Antwort des SMTP-Servers kann Teile eines Zugangs aus der Umgebung enthalten. Sie käme in Protokoll und Oberfläche. */
function sendError(settings: Sender, error: unknown): string {
  if ("system" in settings) {
    logFailure("Systemversand", errorCause(error));
    return "Der Systemversand ist fehlgeschlagen. Bitte den Betreiber fragen.";
  }
  if (settings.managed) {
    logFailure("E-Mail-Zugang der Instanz", errorCause(error));
    return `Der E-Mail-Versand ist fehlgeschlagen. ${CHECK_INSTANCE}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Schickt die Mail über den eingestellten Weg. Mit Ordner für gesendete Mails (nur SMTP, #2326) gehen genau die Bytes
 * hinaus, die Haben danach im Postfach ablegt; ohne Ordner baut nodemailer die Nachricht wie bisher selbst.
 */
async function versenden(settings: Sender, mail: OutgoingMail): Promise<Versand> {
  const ablage = !("system" in settings) && settings.transport === "smtp" && settings.sentFolder !== "";
  try {
    if (!ablage) {
      await transportFor(settings).sendMail(mail);
      return { error: null, sentFolder: null, sentFolderError: null };
    }
    const { raw, envelope } = await zusammensetzen(mail);
    await transportFor(settings).sendMail({ ...mail, raw, envelope });
    const sentFolderError = await ablegen(settings, raw);
    return { error: null, sentFolder: sentFolderError ? null : settings.sentFolder, sentFolderError };
  } catch (e) {
    return { error: sendError(settings, e), sentFolder: null, sentFolderError: null };
  }
}

/** Auch nach einer längeren Prüfung die Zieladresse vor dem Versand neu ermitteln. Kein Ausweichen bei einem Fehler des eigenen Zugangs. */
async function senderFor(message: Message): Promise<Sender | null> {
  const settings = await loadMailSettings();
  if (message.systemversand !== undefined) {
    const gewechselt = message.systemversand !== !settings || (settings && settings.reminderTo !== message.to);
    const gestoppt = settings && ((message.kind === "fristen" && !settings.remindersEnabled) || (message.kind === "pruefwert" && !settings.pruefwertMail));
    if (gewechselt || gestoppt) throw new MailError("Die E-Mail-Einstellungen haben sich geändert. Die Nachricht wurde nicht gesendet.");
  }
  if (settings) return mitAbsender(settings, message.absender);
  if (!["test", "fristen", "pruefwert"].includes(message.kind) || message.cc || message.bcc || message.attachments?.length || message.bilder?.length)
    return null;
  const { HABEN_SYSTEM_SMTP_URL: system, HABEN_SYSTEM_MAIL_FROM: fromAddress } = env();
  if (!system || !fromAddress || message.to !== (await systemRecipient())) return null;
  return { system, transport: "smtp", fromAddress, fromName: "Haben", replyTo: "" };
}

/** Nur lesen: loadCompany legt die Zeile an und schriebe so beim Versand ins Änderungsprotokoll */
async function firmenname(): Promise<string> {
  const [company] = await db.select({ name: schema.company.name }).from(schema.company).where(eq(schema.company.id, 1));
  return company?.name ?? "";
}

/** Sendet und protokolliert; Fehler des Servers kommen als Ergebnis zurück, nicht als Ausnahme, ebenso eine gescheiterte Ablage */
export async function send(actor: string, message: Message): Promise<{ ok: boolean; error: string | null; sentFolderError: string | null }> {
  const settings = await senderFor(message);
  if (!settings) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet.");
  const anhaenge = [...(message.attachments ?? []), ...(message.bilder ?? [])];
  const { error, sentFolder, sentFolderError } = await versenden(settings, {
    from: { name: senderName(settings.fromName, await firmenname()), address: settings.fromAddress },
    to: message.to,
    ...(message.cc ? { cc: message.cc } : {}),
    ...(message.bcc ? { bcc: message.bcc } : {}),
    ...(settings.replyTo ? { replyTo: settings.replyTo } : {}),
    subject: message.subject,
    text: message.text,
    html: message.html,
    ...(anhaenge.length > 0 ? { attachments: anhaenge } : {}),
  });
  await withActor(actor, async (tx) => {
    if (error === null && message.kind === "rechnung" && message.invoiceId) await melden(tx, "rechnung.versendet", message.invoiceId);
    await tx.insert(schema.mailLog).values({
      kind: message.kind,
      transport: settings.transport,
      recipient: message.to,
      subject: message.subject,
      ok: error === null,
      error,
      sentFolder,
      sentFolderError,
      reminderKeys: error === null ? (message.reminderKeys ?? []) : [],
      cc: message.cc ?? null,
      bcc: message.bcc ?? null,
      invoiceId: message.invoiceId ?? null,
      dunningId: message.dunningId ?? null,
      quoteId: message.quoteId ?? null,
      attachments: (message.attachments ?? []).map((a) => a.filename),
    });
  });
  return { ok: error === null, error, sentFolderError };
}

export const baseUrl = () => env().BETTER_AUTH_URL.replace(/\/$/, "");

const markenTestText = (name: string, { managed, fromAddress }: { managed?: boolean; fromAddress: string }) =>
  `Diese Test-Mail kommt von Haben (${baseUrl()}) mit dem Absender des Markenprofils „${name}“` +
  (managed
    ? ". Die Absenderadresse gibt die Konfiguration der Instanz vor."
    : `: ${fromAddress}. Steht dort eine andere Adresse, hat dein E-Mail-Anbieter sie ersetzt.`);

/**
 * Test-Mail an die Adresse für Erinnerungen, über den eigenen Zugang mit der Signatur (#4021), die Kunden sehen. Mit `profil`
 * unter Absender und Signatur des Markenprofils (#245), dafür braucht es den eigenen Zugang.
 */
export async function sendTestMail(actor: string, profil?: string) {
  const settings = await loadReminderSettings();
  const zugang = settings && "system" in settings ? null : settings;
  if (!settings || (profil && !zugang)) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet.");
  const marke = profil ? await markenversand(db, profil) : null;
  const text =
    marke && zugang
      ? markenTestText(marke.name, mitAbsender(zugang, marke))
      : `Diese Test-Mail kommt von Haben (${baseUrl()}). Der E-Mail-Zugang funktioniert.`;
  const result = await send(actor, {
    kind: "test",
    to: settings.reminderTo,
    systemversand: !zugang,
    ...(marke ? { absender: marke } : {}),
    subject: marke ? `Haben: Test-Mail für „${marke.name}“` : "Haben: Test-Mail",
    ...mitSignatur(text, await ladeSignatur(zugang, marke, await firmenname())),
  });
  // Empfänger und Zugang sind dieselben wie bei der Test-Mail des Zugangs. Am Beleg läge es auch am Kunden oder am Anhang, dort bleibt es bei der Meldung.
  if (!result.error || !marke?.mailFromAddress || zugang?.managed) return result;
  const rat = `Geht die Test-Mail unter „E-Mail-Versand“ hinaus, erlaubt dein Anbieter ${marke.mailFromAddress} für diesen Zugang wahrscheinlich nicht.`;
  return { ...result, error: `${result.error.replace(/[.\s]*$/, ".")} ${rat}` };
}

/** Stunde in Berlin, damit Erinnerungen nicht nachts kommen */
export const berlinHour = (now: Date) =>
  Number(
    new Intl.DateTimeFormat("de-DE", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/Berlin" }).formatToParts(now).find((p) => p.type === "hour")!.value,
  );

export async function lastMails(limit = 5) {
  return db
    .select({
      kind: schema.mailLog.kind,
      subject: schema.mailLog.subject,
      ok: schema.mailLog.ok,
      error: schema.mailLog.error,
      sentFolder: schema.mailLog.sentFolder,
      sentFolderError: schema.mailLog.sentFolderError,
      createdAt: schema.mailLog.createdAt,
    })
    .from(schema.mailLog)
    .orderBy(desc(schema.mailLog.createdAt))
    .limit(limit);
}
