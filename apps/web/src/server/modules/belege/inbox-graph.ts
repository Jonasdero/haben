import { randomUUID } from "node:crypto";
import { MAX_MAIL_SIZE } from "../../grenzen.ts";
import type { TokenProvider } from "../mail/index.ts";
import { type InboxConnection, InboxError, type MailHead, mayCarryReceipt } from "./inbox-imap.ts";

/**
 * Der Abruf aus einem Postfach in Microsoft 365 über Graph, mit derselben Schnittstelle wie IMAP. Die App meldet sich
 * mit dem Zugang aus dem E-Mail-Versand an (App-only) und braucht die Anwendungsberechtigung `Mail.ReadWrite`: lesen,
 * als gelesen markieren, verschieben, löschen. Die Nummern der Mails vergibt die Verbindung selbst, Graph kennt nur
 * Kennungen als Text. Quellen: Microsoft Graph v1.0, „List messages“, „Get MIME content of a message“, „message: move“,
 * „Delete message“, „List mailFolders“ und „Well-known folder names“.
 */

export interface GraphInboxDeps {
  tokenProvider: TokenProvider;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** Wie beim Versand (`GRAPH_URL` in mail/graph/send.ts); ein eigener Wert, damit der Abruf das Mail-Modul nicht lädt */
const GRAPH_URL = "https://graph.microsoft.com/v1.0";
const TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 30_000;
/** Mails je Seite der Liste, der Höchstwert von Graph: Mails ohne Beleg und fremder Absender bleiben ungelesen liegen, jede Seite ist eine Anfrage je Lauf */
const PAGE_SIZE = 1000;
/** Höchstens so viele Seiten je Liste: 50.000 ungelesene Mails, eine Liste, die nicht endet, bricht ab */
const MAX_PAGES = 50;

/** Ordnernamen, die Graph ohne Suche kennt; „INBOX“ ist der Name aus IMAP und die Vorgabe im Formular */
const WELL_KNOWN = new Map([
  ["inbox", "inbox"],
  ["posteingang", "inbox"],
  ["archive", "archive"],
  ["archiv", "archive"],
  ["deleteditems", "deleteditems"],
  ["gelöschte elemente", "deleteditems"],
  ["junkemail", "junkemail"],
  ["junk-e-mail", "junkemail"],
]);

/** Code und Text aus dem Fehlerkörper von Graph: `{ "error": { "code": "...", "message": "..." } }` */
function errorDetail(text: string): string {
  try {
    const error = (JSON.parse(text) as { error?: { code?: unknown; message?: unknown } }).error;
    return [error?.code, typeof error?.message === "string" ? error.message.slice(0, 200) : undefined].filter((v) => typeof v === "string").join(": ");
  } catch {
    return "";
  }
}

function reasonFor(status: number, mailbox: string): string {
  if (status === 401) return "Die Anmeldung der App bei Microsoft 365 wurde abgelehnt. Prüfe den Zugang unter E-Mail-Versand.";
  if (status === 403)
    return `Die App darf das Postfach ${mailbox} nicht lesen. Prüfe die Berechtigung Mail.ReadWrite (Application) und ob das Postfach für die App freigegeben ist. Änderungen wirken erst nach bis zu 2 Stunden.`;
  if (status === 404) return `Das Postfach ${mailbox} oder der Ordner wurde nicht gefunden.`;
  if (status === 429) return "Microsoft 365 ist überlastet (zu viele Anfragen). Der nächste Abruf versucht es wieder.";
  if (status >= 500) return `Microsoft 365 ist gerade nicht erreichbar (HTTP ${status}).`;
  return `Microsoft 365 hat die Anfrage abgelehnt (HTTP ${status}).`;
}

/** Deutsche Meldung zu einer abgelehnten Anfrage; Code und Anfrage-ID dahinter, damit der Microsoft-Support sie findet */
function graphInboxError(status: number, text: string, mailbox: string, requestId: string | null): InboxError {
  const reason = reasonFor(status, mailbox);
  const info = [errorDetail(text), requestId ? `Anfrage-ID ${requestId}` : ""].filter(Boolean).join(", ");
  return new InboxError(info ? `${reason} (${info})` : reason);
}

/** `Retry-After` als Sekunden oder Datum (wie in mail/graph/send.ts); ohne lesbare Angabe wartet der nächste Versuch eine, dann zwei Sekunden */
function retryAfterMs(header: string | null, attempt: number, now = Date.now()): number {
  const value = header?.trim();
  if (!value) return 1000 * 2 ** (attempt - 1);
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? 1000 * 2 ** (attempt - 1) : Math.max(0, date - now);
}

/** OData-Text in einfachen Anführungszeichen: ein Apostroph wird verdoppelt */
const odataString = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** Anfragen an Graph für ein Postfach, mit Anmeldung, Zeitlimit und Wiederholung bei Überlastung */
function graphClient(mailbox: string, deps: GraphInboxDeps) {
  const fetchFn = deps.fetchFn ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const base = `${GRAPH_URL}/users/${encodeURIComponent(mailbox)}`;

  async function send(url: string, init: { method?: string; body?: unknown }): Promise<Response> {
    const token = await deps.tokenProvider();
    return fetchFn(url, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        "client-request-id": randomUUID(),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error: unknown) => {
      throw new InboxError(`Keine Verbindung zu Microsoft 365: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /** Eine Anfrage; bei 429 und 503 bis zu drei Versuche, solange Microsoft eine Wartezeit nennt, die in den Rahmen passt */
  async function request(url: string, init: { method?: string; body?: unknown } = {}, attempt = 1, waited = 0): Promise<Response> {
    const response = await send(url, init);
    if (response.ok) return response;
    const text = await response.text().catch(() => "");
    const wait = retryAfterMs(response.headers.get("retry-after"), attempt);
    if ((response.status === 429 || response.status === 503) && attempt < MAX_ATTEMPTS && waited + wait <= MAX_WAIT_MS) {
      await sleep(wait);
      return request(url, init, attempt + 1, waited + wait);
    }
    throw graphInboxError(response.status, text, mailbox, response.headers.get("request-id"));
  }

  const json = async <T>(url: string): Promise<T> => (await (await request(url)).json()) as T;

  /**
   * Alle Einträge einer Liste, Seite für Seite über `@odata.nextLink`. Die Anmeldung geht nur an Graph selbst (feste Hosts,
   * docs/adr/mail-graph.md): Zeigt der Link woandershin, bricht der Abruf ab, ebenso nach MAX_PAGES Seiten.
   */
  async function all<T>(url: string, pages = 1): Promise<T[]> {
    const page = await json<{ value: T[]; "@odata.nextLink"?: string }>(url);
    const next = page["@odata.nextLink"];
    if (!next) return page.value;
    if (URL.parse(next)?.origin !== new URL(GRAPH_URL).origin)
      throw new InboxError("Microsoft 365 hat auf einen anderen Server verwiesen; der Abruf bricht ab.");
    if (pages >= MAX_PAGES) throw new InboxError(`Die Liste aus dem Postfach ${mailbox} hat mehr als ${MAX_PAGES} Seiten; der Abruf bricht ab.`);
    return [...page.value, ...(await all<T>(next, pages + 1))];
  }
  return { mailbox, base, request, json, all };
}

type Client = ReturnType<typeof graphClient>;

/** Kennung eines Ordners aus seinem Pfad, Teile durch „/“ getrennt; der erste Teil darf ein bekannter Name wie „INBOX“ sein */
async function folderId({ mailbox, base, json }: Client, path: string): Promise<string> {
  const parts = path
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  const id = await parts.reduce<Promise<string | null>>(async (previous, name, index) => {
    const parent = await previous;
    const known = index === 0 ? WELL_KNOWN.get(name.toLowerCase()) : undefined;
    if (known) return known;
    const list = parent === null ? `${base}/mailFolders` : `${base}/mailFolders/${encodeURIComponent(parent)}/childFolders`;
    const found = await json<{ value: { id: string }[] }>(`${list}?$filter=${encodeURIComponent(`displayName eq ${odataString(name)}`)}&$select=id`);
    const next = found.value[0]?.id;
    if (!next) throw new InboxError(`Den Ordner „${path}“ gibt es im Postfach ${mailbox} nicht.`);
    return next;
  }, Promise.resolve(null));
  if (id === null) throw new InboxError("Ordner fehlt.");
  return id;
}

/** Liest höchstens MAX_MAIL_SIZE Bytes; null, wenn es mehr sind */
async function readLimited(reader: ReadableStreamDefaultReader<Uint8Array>, chunks: Uint8Array[] = [], size = 0): Promise<Buffer | null> {
  const { done, value } = await reader.read();
  if (done) return Buffer.concat(chunks);
  if (size + value.byteLength > MAX_MAIL_SIZE) {
    await reader.cancel().catch(() => {});
    return null;
  }
  chunks.push(value);
  return readLimited(reader, chunks, size + value.byteLength);
}

/** Quelltext der Mail, beim Lesen begrenzt: Graph nennt die Größe nicht vorab */
async function mime({ base, request }: Client, id: string): Promise<Buffer | null> {
  const response = await request(`${base}/messages/${encodeURIComponent(id)}/$value`);
  const reader = response.body?.getReader();
  if (reader) return readLimited(reader);
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.byteLength > MAX_MAIL_SIZE ? null : bytes;
}

type HeadersOnly = {
  internetMessageHeaders?: { name: string; value: string }[];
  internetMessageId?: string;
  subject?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  receivedDateTime?: string;
};

/**
 * Nur die Kopfzeilen, als Quelltext ohne Inhalt; so wie IMAP sie bei einer zu großen Mail liefert. Mails aus der eigenen
 * Organisation haben in Exchange keine Transport-Kopfzeilen: Dann ergänzt Haben Message-ID, Absender, Betreff und Datum aus
 * den Feldern der Mail, sonst bekämen alle solchen Mails denselben Schlüssel im Abrufprotokoll.
 */
async function headers({ base, json }: Client, id: string): Promise<Buffer> {
  const message = await json<HeadersOnly>(
    `${base}/messages/${encodeURIComponent(id)}?$select=internetMessageHeaders,internetMessageId,subject,from,receivedDateTime`,
  );
  const lines = message.internetMessageHeaders ?? [];
  const has = (name: string) => lines.some((header) => header.name.toLowerCase() === name.toLowerCase());
  const sender = message.from?.emailAddress;
  const fallback: [string, string | undefined][] = [
    ["Message-ID", message.internetMessageId],
    // Name in Anführungszeichen (RFC 5322, quoted-string): sonst läse mailparser „Shop: Buchhaltung“ als Gruppe ohne Adresse
    ["From", sender?.address ? (sender.name ? `"${sender.name.replace(/["\\]/g, "\\$&")}" <${sender.address}>` : sender.address) : undefined],
    ["Subject", message.subject],
    ["Date", message.receivedDateTime ? new Date(message.receivedDateTime).toUTCString() : undefined],
  ];
  const added = fallback.filter((entry): entry is [string, string] => !!entry[1] && !has(entry[0])).map(([name, value]) => ({ name, value }));
  return Buffer.from(`${[...lines, ...added].map((header) => `${header.name}: ${header.value.replace(/[\r\n]+/g, " ")}\r\n`).join("")}\r\n`);
}

/**
 * Kann die Mail laut ihren Anhängen einen Beleg enthalten? Dieselbe Regel wie bei IMAP (`mayCarryReceipt`): Typ und „inline“ jedes
 * Anhangs, ohne Inhalt. Eine angehängte Mail (itemAttachment) hat keinen Typ und gilt wie eine weitergeleitete als möglich.
 */
async function receiptAttachments({ base, all }: Client, id: string): Promise<boolean> {
  const list = await all<{ contentType?: string | null; isInline?: boolean }>(
    `${base}/messages/${encodeURIComponent(id)}/attachments?$select=contentType,isInline`,
  );
  return mayCarryReceipt({
    type: "multipart/mixed",
    childNodes: list.map((a) => ({ type: (a.contentType || "message/rfc822").toLowerCase(), disposition: a.isInline ? "inline" : "attachment" })),
  });
}

type ListEntry = { id: string; from?: { emailAddress?: { address?: string } }; hasAttachments?: boolean };

/** Alle ungelesenen Mails des Ordners, älteste zuerst */
async function unreadMessages({ base, all }: Client, folder: string): Promise<ListEntry[]> {
  // Graph verlangt, dass ein Feld in $orderby auch in $filter steht, und zwar zuerst
  const filter = encodeURIComponent("receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false");
  const first = `${base}/mailFolders/${encodeURIComponent(folder)}/messages?$filter=${filter}&$orderby=receivedDateTime%20asc&$select=id,from,hasAttachments&$top=${PAGE_SIZE}`;
  return all<ListEntry>(first);
}

export function graphConnector(mailbox: string, deps: GraphInboxDeps) {
  const client = graphClient(mailbox, deps);
  const { base, request } = client;
  return async (folder: string): Promise<InboxConnection> => {
    const source = await folderId(client, folder);
    /** Nummer der Verbindung → Kennung und Kopf aus der Liste */
    const messages = new Map<number, { id: string; head: MailHead }>();
    const idOf = (uid: number) => {
      const entry = messages.get(uid);
      if (!entry) throw new InboxError(`Mail ${uid} ist nicht bekannt.`);
      return entry.id;
    };
    const targets = new Map<string, string>();
    return {
      unseen: async () => {
        messages.clear();
        for (const [index, message] of (await unreadMessages(client, source)).entries()) {
          const uid = index + 1;
          // hasAttachments zählt keine Anhänge mit isInline, auch kein PDF, das so verschickt wurde: solche Mails bleiben liegen (belege.md)
          messages.set(uid, {
            id: message.id,
            head: { uid, sender: message.from?.emailAddress?.address ?? "", receiptAttachment: message.hasAttachments !== false },
          });
        }
        return [...messages.keys()];
      },
      envelopes: async function* (uids) {
        for (const uid of uids) {
          const entry = messages.get(uid);
          if (entry) yield entry.head;
        }
      },
      receipt: (uid) => receiptAttachments(client, idOf(uid)),
      source: async (uid) => {
        const id = idOf(uid);
        const bytes = await mime(client, id);
        return bytes ? { bytes, tooLarge: false } : { bytes: await headers(client, id), tooLarge: true };
      },
      markSeen: async (uid) => {
        await request(`${base}/messages/${encodeURIComponent(idOf(uid))}`, { method: "PATCH", body: { isRead: true } });
      },
      move: async (uid, destination) => {
        const target = targets.get(destination) ?? (await folderId(client, destination));
        targets.set(destination, target);
        await request(`${base}/messages/${encodeURIComponent(idOf(uid))}/move`, { method: "POST", body: { destinationId: target } });
      },
      // Ausdrücklich nach „Gelöschte Elemente“ wie beim Löschen in Outlook; wohin ein DELETE führt, lässt die Doku von Graph offen
      remove: async (uid) => {
        await request(`${base}/messages/${encodeURIComponent(idOf(uid))}/move`, { method: "POST", body: { destinationId: "deleteditems" } });
      },
      close: async () => {},
    };
  };
}
