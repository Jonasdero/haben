import { eq, or, sql } from "drizzle-orm";
import { simpleParser } from "mailparser";
import { createHash } from "node:crypto";
import { decrypt } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { DocumentError } from "./document-error.ts";
import { uploadDocument } from "./documents.ts";
import { ablegenAusgang } from "./inbox-ausgang.ts";
import { senderAllowed } from "./inbox-absender.ts";
import { MAX_MAIL_SIZE } from "../../grenzen.ts";
import { clean, errorText, isBeleg, settle } from "./inbox-danach.ts";
import { GRAPH_FEHLT, type InboxSettings, loadInboxSettings } from "./inbox-einstellungen.ts";
import { graphConnector } from "./inbox-graph.ts";
import { type Connector, type InboxConnection, imapConnect, InboxError } from "./inbox-imap.ts";
import { graphTokenProvider, loadMailSettings } from "../mail/index.ts";

/**
 * Belege per E-Mail: Haben ruft ein Postfach über IMAP oder Microsoft Graph ab, legt die Anhänge ungelesener Mails als
 * Belege ab (E-Rechnungen gelesen, sonst KI-Auslesung wie beim Hochladen) und markiert die Mail
 * danach als gelesen, verschiebt sie in einen Ordner oder löscht sie, je nach Einstellung. Jede Mail steht mit ihrer Message-ID genau einmal im Abrufprotokoll.
 */

export { InboxError };
export {
  deleteInboxSettings,
  inboxSettingsSchema,
  type InboxSettingsInput,
  inboxSummary,
  loadInboxSettings,
  saveInboxSettings,
} from "./inbox-einstellungen.ts";

export const INBOX_ACTOR = "system:belege-mail";

/** Je Lauf höchstens so viele Mails; der Rest folgt beim nächsten Abruf */
const MAX_MESSAGES = 50;

/** Im Test ein Postfach im Speicher statt IMAP oder Graph */
const testHook: { connector: Connector | null } = { connector: null };

export function setInboxConnectorForTests(next: Connector | null): void {
  testHook.connector = next;
}

/**
 * Öffnet einen Ordner des Postfachs auf dem eingestellten Weg. Für Microsoft 365 meldet sich Haben mit der App aus dem
 * E-Mail-Versand an; ist der auf SMTP umgestellt, bricht der Abruf mit einer Meldung ab.
 */
async function opener(settings: InboxSettings): Promise<(folder: string) => Promise<InboxConnection>> {
  if (settings.transport === "graph") {
    const mail = await loadMailSettings();
    if (mail?.transport !== "graph") throw new InboxError(GRAPH_FEHLT);
    const test = testHook.connector;
    if (test) return (folder) => test(settings, "", folder);
    return graphConnector(settings.username, { tokenProvider: graphTokenProvider(mail) });
  }
  const password = new TextDecoder().decode(decrypt(settings.ciphertext!));
  return (folder) => (testHook.connector ?? imapConnect)(settings, password, folder);
}

export interface InboxRunResult {
  messages: number;
  documents: number;
  duplicates: number;
  skipped: number;
  /** Mails nicht freigegebener Absender, ungelesen im Postfach gelassen */
  rejected: number;
  /** Mails ohne Anhang, der ein Beleg sein kann, ungelesen im Postfach gelassen */
  withoutReceipt?: number;
  /** Nur mit Ausgangsordner: neue Ausgangsrechnungen, die auf „Übernehmen“ warten */
  outgoing?: number;
}

type Direction = "eingang" | "ausgang";

const FAILED = "Verarbeitung fehlgeschlagen: ";
/** Eintrag von recordFailure: keine Belege, nur der Grund; der Mail kann ein neuer Versuch folgen */
const isRetryable = (row: { skipped: string[]; documentIds: string[] }) => row.documentIds.length === 0 && !!row.skipped[0]?.startsWith(FAILED);
/** Schlüssel in inbox_messages; dieselbe Mail im Ausgangsordner hat einen eigenen, sonst verdrängt die Kopie im Eingang sie */
const keyOf = (messageId: string, direction: Direction = "eingang") => (direction === "ausgang" ? `ausgang: ${messageId}` : messageId).slice(0, 998);
/** Schlüssel für das Nachholen einer Mail, deren erster Versuch fehlschlug */
const retryKey = (messageId: string, n: number) => `${messageId.slice(0, 970)}${n === 1 ? " (nachgeholt)" : ` (nachgeholt ${n})`}`;

/**
 * Der Schlüssel, unter dem diese Mail jetzt ins Abrufprotokoll kommt: der erste freie. null, wenn sie schon
 * abgelegt ist. Verarbeitung und Fehlerprotokoll nehmen denselben Schlüssel, sonst verschluckt
 * `onConflictDoNothing` den Eintrag eines Fehlschlags nach einem Nachholen.
 */
async function earlierRows(base: string) {
  const prefix = retryKey(base, 1).slice(0, -1);
  const rows = await db
    .select({
      messageId: schema.inboxMessages.messageId,
      skipped: schema.inboxMessages.skipped,
      documentIds: schema.inboxMessages.documentIds,
    })
    .from(schema.inboxMessages)
    .where(or(eq(schema.inboxMessages.messageId, base), sql`starts_with(${schema.inboxMessages.messageId}, ${prefix})`));
  // Nur Schlüssel aus retryKey; eine andere Mail kann eine Message-ID haben, die genauso beginnt
  return rows.filter((row) => row.messageId === base || /^(?:\)| [1-9]\d*\))$/.test(row.messageId.slice(prefix.length)));
}

async function freeKey(base: string): Promise<string | null> {
  const earlier = await earlierRows(base);
  // inbox_messages ist nur zu ergänzen: der Eintrag eines Fehlschlags bleibt stehen,
  // und wer die Mail wieder auf ungelesen setzt, holt sie unter einem eigenen Schlüssel nach
  if (earlier.some((row) => !isRetryable(row))) return null;
  const taken = new Set(earlier.map((row) => row.messageId));
  if (!taken.has(base)) return base;
  let n = 1;
  while (taken.has(retryKey(base, n))) n++;
  return retryKey(base, n);
}

/** Meldung beim Verbinden: ein Server ohne STARTTLS bekommt eine verständliche Erklärung statt der englischen der Bibliothek */
export function connectErrorText(e: unknown): string {
  const text = errorText(e);
  // Nur die Meldung von imapflow bei doSTARTTLS ohne Angebot des Servers; ein gescheiterter Handshake (Zertifikat) bleibt, wie er ist
  if (/does not support STARTTLS/i.test(text)) {
    return "Der Server bietet kein STARTTLS an. Wähle „TLS“ (meist Port 993) oder einen Server mit STARTTLS; ohne Verschlüsselung ruft Haben kein Postfach ab.";
  }
  return text;
}

async function processMessage(
  actor: string,
  source: { bytes: Buffer; tooLarge: boolean },
  background: ((work: Promise<void>) => void) | undefined,
  direction: Direction = "eingang",
) {
  const mail = await simpleParser(source.bytes);
  const messageId = messageIdOf(mail, source.bytes);
  const key = await freeKey(keyOf(messageId, direction));
  if (!key) return null;

  const from = mail.from?.value[0];
  const sender = clean(from ? (from.name ? `${from.name} <${from.address ?? ""}>` : (from.address ?? "")) : "");
  const subject = clean(mail.subject ?? "");
  const documentIds: string[] = [];
  const skipped: string[] = [];
  let created = 0;
  let duplicates = 0;
  const attachments = source.tooLarge ? [] : mail.attachments.filter(isBeleg);
  if (source.tooLarge) skipped.push(`Mail größer als ${MAX_MAIL_SIZE / 1024 / 1024} MB, Anhänge bitte einzeln hochladen`);
  else if (attachments.length === 0) skipped.push("keine Anhänge");
  for (const [index, attachment] of attachments.entries()) {
    const filename = clean(attachment.filename ?? "").trim() || `Anhang-${index + 1}`;
    const file = { bytes: new Uint8Array(attachment.content), filename };
    try {
      if (direction === "ausgang") {
        // Kein Beleg: die Datei wartet in der Liste der Rechnungen, bis der Nutzer die Angaben geprüft hat
        const result = await ablegenAusgang(actor, file, { sender, subject, receivedAt: mail.date ?? null });
        if (result.duplicate) duplicates++;
        else created++;
        continue;
      }
      const result = await uploadDocument(actor, file, { background });
      if (result.duplicate) duplicates++;
      else {
        documentIds.push(result.id);
        created++;
      }
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      skipped.push(error.message);
    }
  }
  await withActor(actor, async (tx) => {
    for (const id of documentIds) {
      // Herkunft am Beleg vermerken, solange er noch nicht gebucht ist
      await tx
        .update(schema.documents)
        .set({ note: `Per E-Mail von ${sender}${subject ? `, Betreff „${subject}“` : ""}`.slice(0, 1000) })
        .where(eq(schema.documents.id, id));
    }
    await tx
      .insert(schema.inboxMessages)
      .values({
        messageId: key,
        sender: sender.slice(0, 500),
        subject: subject.slice(0, 500),
        receivedAt: mail.date ?? null,
        direction,
        documentIds,
        duplicates,
        skipped,
      })
      .onConflictDoNothing({ target: schema.inboxMessages.messageId });
  });
  return { documents: created, duplicates, skipped: skipped.length };
}

function messageIdOf(mail: { messageId?: string }, bytes: Buffer) {
  return clean(mail.messageId ?? "").trim() || `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/**
 * Eine Mail, an der die Verarbeitung scheitert, wird mit dem Fehler protokolliert und danach
 * als gelesen markiert. Sonst stünde sie bei jedem Abruf wieder vorn und hielte alle späteren auf.
 */
async function recordFailure(actor: string, bytes: Buffer, error: unknown, direction: Direction = "eingang") {
  const mail = await simpleParser(bytes).catch(() => null);
  const from = mail?.from?.value[0];
  const key = await freeKey(keyOf(mail ? messageIdOf(mail, bytes) : messageIdOf({}, bytes), direction));
  if (!key) return;
  await withActor(actor, (tx) =>
    tx
      .insert(schema.inboxMessages)
      .values({
        messageId: key,
        sender: clean(from?.address ?? "").slice(0, 500),
        subject: clean(mail?.subject ?? "").slice(0, 500),
        receivedAt: mail?.date ?? null,
        direction,
        documentIds: [],
        duplicates: 0,
        skipped: [`${FAILED}${errorText(error)}`.slice(0, 1000)],
      })
      .onConflictDoNothing({ target: schema.inboxMessages.messageId }),
  );
}

/**
 * Freigegebene Mails verarbeiten und danach gelesen markieren, verschieben oder löschen. Mails anderer Absender und Mails ohne möglichen
 * Beleg bleiben ungelesen; von ihnen werden nur Umschlag und Struktur gelesen und die Anzahl gezählt, nichts gespeichert.
 */
async function fetchFolder(
  settings: InboxSettings,
  open: (folder: string) => Promise<InboxConnection>,
  actor: string,
  background: ((work: Promise<void>) => void) | undefined,
  result: InboxRunResult,
  problems: string[],
  direction: Direction = "eingang",
) {
  const connection = await open(direction === "ausgang" ? settings.outboundFolder! : settings.folder);
  try {
    let handled = 0;
    for await (const { uid, sender, receiptAttachment } of connection.envelopes(await connection.unseen())) {
      if (handled >= MAX_MESSAGES) break;
      if (!senderAllowed(sender, settings.allowedSenders)) {
        result.rejected++;
        continue;
      }
      // Ohne möglichen Beleg bleibt die Mail ungelesen und unverändert, wie die eines nicht freigegebenen Absenders
      if (!(receiptAttachment && (await (connection.receipt?.(uid) ?? true)))) {
        result.withoutReceipt = (result.withoutReceipt ?? 0) + 1;
        continue;
      }
      handled++;
      const source = await connection.source(uid);
      let done: Awaited<ReturnType<typeof processMessage>>;
      let ok = true;
      try {
        done = await processMessage(actor, source, background, direction);
      } catch (failure) {
        // Lässt sich nicht einmal der Fehler speichern (Datenbank weg), bricht der Lauf ab und die Mail bleibt ungelesen
        await recordFailure(actor, source.bytes, failure, direction);
        done = { documents: 0, duplicates: 0, skipped: 1 };
        ok = false;
      }
      // Erst nach dem Ablegen oder Protokollieren
      const problem = await settle(connection, settings, uid, source, ok);
      if (problem) problems.push(problem);
      if (!done) continue;
      result.messages++;
      if (direction === "ausgang") result.outgoing = (result.outgoing ?? 0) + done.documents;
      else result.documents += done.documents;
      result.duplicates += done.duplicates;
      result.skipped += done.skipped;
    }
  } finally {
    await connection.close();
  }
}

/** Ruft das Postfach einmal ab: den Ordner für Eingangsrechnungen und, falls eingerichtet, den für Ausgangsrechnungen */
export async function fetchInbox(actor: string, background?: (work: Promise<void>) => void): Promise<InboxRunResult> {
  const settings = await loadInboxSettings();
  if (!settings) throw new InboxError("Es ist kein Postfach für Belege eingerichtet.");
  const result: InboxRunResult = { messages: 0, documents: 0, duplicates: 0, skipped: 0, rejected: 0 };
  let error: string | null = null;
  const problems: string[] = [];
  const open = await opener(settings).catch((e: unknown) => {
    error = connectErrorText(e);
    return null;
  });
  if (open) {
    try {
      await fetchFolder(settings, open, actor, background, result, problems);
    } catch (e) {
      error = connectErrorText(e);
    }
  }
  // Der Ausgangsordner hängt nicht am Eingangsordner: scheitert der eine, wird der andere trotzdem abgerufen
  if (settings.outboundFolder && open) {
    try {
      await fetchFolder(settings, open, actor, background, result, problems, "ausgang");
    } catch (e) {
      error = error ?? `Ausgangsordner „${settings.outboundFolder}“: ${connectErrorText(e)}`;
    }
  }
  // Ein Mail, die sich nicht verschieben oder löschen ließ, hält den Abruf nicht an; der Fehler steht danach in lastError
  const settleError = problems[0] ? `${problems[0]}${problems.length > 1 ? ` (und ${problems.length - 1} weitere)` : ""}` : null;
  await db
    .update(schema.inboxSettings)
    .set({ lastRunAt: new Date(), lastRejected: result.rejected, lastError: error ?? settleError })
    .where(eq(schema.inboxSettings.id, 1));
  if (error) throw new InboxError(`Abruf fehlgeschlagen: ${error}`);
  return result;
}

/** Für den stündlichen Hintergrundjob */
export async function runDueInboxFetch(): Promise<InboxRunResult | null> {
  const settings = await loadInboxSettings();
  if (!settings?.enabled) return null;
  return fetchInbox(INBOX_ACTOR, (work) => void work.catch((e: unknown) => console.error("KI-Auslesung", e)));
}
