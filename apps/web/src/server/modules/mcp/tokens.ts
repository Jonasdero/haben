import { currentTokenOwners, requireTokenOwner, takeoverProblem, tokenEvent } from "../../token-responsibility.ts";
import { bearerToken, createApiToken, hashApiToken } from "@speicherstadt/auth-security/api-token";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { zugangName } from "../../zugang-name.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { externalDocumentSources } from "../rechnungen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";

/*
 * API-Tokens für KI-Assistenten über MCP (/api/mcp) und für die REST-API (/api/v1, #199). Lokale Clients (Claude Code,
 * Claude Desktop mit eigener Konfiguration, lokale Modelle, eigene Werkzeuge) schicken ein API-Token als Bearer-Header. Gespeichert
 * ist nur der Hash; das Token gibt es nur beim Anlegen. Eine Token-Verwaltung für beide Wege: was ein Token darf, sagen
 * allein seine Rechte (scopes), ein Schalter in den Firmendaten sperrt alle auf einmal.
 *
 * Alles hinter /api/mcp und /api/v1 kennt nur das Ergebnis von authenticateMcp (Zugang mit Rechten), nicht die Art der
 * Anmeldung: API-Token (hb_) oder Access-Token einer OAuth-Verbindung (hba_, oauth.ts). Das Adressbuch unter /api/carddav
 * (#3554) nimmt das API-Token als Passwort (authenticateBasicToken), weil Adressbuch-Apps nur Benutzer und Passwort kennen.
 */

export class McpError extends UserError {}

/**
 * Rechte eines Tokens. haben:lesen, haben:entwuerfe und haben:bankabruf gelten für die Werkzeuge über MCP, adressbuch:lesen für das Adressbuch per CardDAV, die
 * übrigen für die REST-API. Gebucht wird über ein Token nur mit eigenen Rechten: rechnungen:festschreiben schreibt
 * Entwürfe der einen externen Quelle fest, die beim Anlegen in Haben gewählt wird, samt Buchung, und versendet sie
 * (#1918), bereits bezahlte und mit dem Schalter finalizeUnpaid auch unbezahlte; lieferscheine:festschreiben vergibt für
 * Lieferscheine zur Rechnung derselben Quelle Nummer und PDF, ohne Buchung (#3646); belege:buchen bucht Belege ohne Klick mit
 * denselben Prüfungen wie in der Oberfläche (#439). rechnungen:mahnen mahnt überfällige Rechnungen derselben Quelle und
 * bucht nichts (#3562). Storno, Korrektur und ELSTER bleiben ein Klick in Haben.
 */
export const TOKEN_SCOPES = [
  "haben:lesen",
  "haben:entwuerfe",
  "haben:bankabruf",
  "kontakte:lesen",
  "kontakte:schreiben",
  "mandate:lesen",
  "mandate:schreiben",
  "rechnungen:lesen",
  "rechnungen:entwuerfe",
  "rechnungen:festschreiben",
  "rechnungen:mahnen",
  "rechnungen:extern",
  "rechnungen:vorlagen-anlegen",
  "rechnungen:vorlagen-bearbeiten",
  "angebote:lesen",
  "angebote:entwuerfe",
  "auftragsbestaetigungen:lesen",
  "auftragsbestaetigungen:anlegen",
  "lieferscheine:lesen",
  "lieferscheine:entwuerfe",
  "lieferscheine:festschreiben",
  "belege:lesen",
  "belege:anlegen",
  "belege:dateien",
  "belege:bearbeiten",
  "belege:buchen",
  "anlagen:lesen",
  "ist-kosten:lesen",
  "artikel:lesen",
  "artikel:schreiben",
  "leistungen:lesen",
  "leistungen:schreiben",
  "bank:lesen",
  "bank:importieren",
  "uebersicht:lesen",
  "webhooks:verwalten",
  "adressbuch:lesen",
] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** Beschreibung je Recht für Einstellungen und OpenAPI */
export const TOKEN_SCOPE_LABELS: Record<TokenScope, string> = {
  "haben:lesen": "KI-Assistent (MCP): Buchhaltung lesen",
  "haben:entwuerfe":
    "KI-Assistent (MCP): Buchhaltung lesen, Entwürfe für Rechnungen und Angebote anlegen und die selbst angelegten ändern; Festschreiben, Versenden und Löschen bleiben in Haben",
  "haben:bankabruf": "KI-Assistent (MCP): Buchhaltung lesen und den Abruf der Bankumsätze starten; TAN, Zuordnen und Buchen bleiben in Haben",
  "kontakte:lesen": "API: Kontakte lesen",
  "kontakte:schreiben": "API: Kontakte lesen, anlegen und ändern",
  "mandate:lesen": "API: SEPA-Lastschriftmandate der Kunden mit Kontoinhaber und IBAN lesen",
  "mandate:schreiben": "API: SEPA-Lastschriftmandate lesen, anlegen und widerrufen",
  "rechnungen:lesen": "API: Rechnungen, Entwürfe und Vorlagen für wiederkehrende Rechnungen lesen",
  "rechnungen:entwuerfe": "API: Rechnungen lesen, Entwürfe anlegen, ändern und löschen",
  "rechnungen:festschreiben":
    "API: Entwürfe einer externen Quelle festschreiben und auf Wunsch per E-Mail versenden; Abschlags- und Schlussrechnung, Storno und Korrektur bleiben in Haben",
  "rechnungen:mahnen": "API: Überfällige Rechnungen einer externen Quelle mahnen und die Mahnung auf Wunsch per E-Mail versenden; bucht nichts",
  "rechnungen:extern":
    "API: Ausgangsrechnungen und Stornos aus einem Fremdsystem einliefern und den Nummernkreis der Rechnungen lesen; übernommen und gebucht wird in Haben",
  "rechnungen:vorlagen-anlegen": "API: Vorlagen für wiederkehrende Rechnungen anlegen",
  "rechnungen:vorlagen-bearbeiten": "API: Pausierte Vorlagen ändern und Vorlagen ohne erzeugte Rechnungen löschen",
  "angebote:lesen": "API: Angebote und Entwürfe lesen",
  "angebote:entwuerfe": "API: Angebote lesen, Entwürfe anlegen, ändern und löschen",
  "auftragsbestaetigungen:lesen": "API: Auftragsbestätigungen und ihre PDFs lesen",
  "auftragsbestaetigungen:anlegen": "API: Auftragsbestätigungen festschreiben und lesen",
  "lieferscheine:lesen": "API: Lieferscheine und Entwürfe lesen",
  "lieferscheine:entwuerfe": "API: Lieferscheine lesen, Entwürfe anlegen, ändern und löschen",
  "lieferscheine:festschreiben":
    "API: Lieferschein-Entwürfe einer externen Quelle, die zu einer Rechnung gehören, festschreiben (Nummer und PDF); bucht nichts",
  "belege:lesen": "API: Belege lesen",
  "belege:anlegen": "API: Belege lesen und hochladen (landen als „Zu prüfen“)",
  "belege:dateien": "API: Belege lesen und ihre Dateien herunterladen, wie sie hochgeladen wurden",
  "belege:bearbeiten": "API: Belege lesen und ungebuchte Belege ändern (Lieferant, Datum, Positionen, Steuer); bucht nichts",
  "belege:buchen":
    "API: Belege lesen, die Buchungsvorschau mit Konten lesen und Belege ohne Klick in Haben buchen, mit denselben Prüfungen; Storno bleibt in Haben",
  "anlagen:lesen": "API: Anlagenverzeichnis lesen: Anlagen mit AfA, Restbuchwert und Beleg",
  "ist-kosten:lesen": "API: Gebuchte Ist-Kosten mit Kostenstellen lesen",
  "artikel:lesen": "API: Katalogartikel lesen",
  "artikel:schreiben": "API: Katalogartikel lesen, anlegen und ändern",
  "leistungen:lesen": "API: Leistungseinträge lesen",
  "leistungen:schreiben": "API: Leistungseinträge lesen, anlegen und löschen (Zeiterfassung)",
  "bank:lesen": "API: Bankumsätze aller Konten, auch privater, mit Gegenpartei, Verwendungszweck und Zuordnungen lesen; ordnet nichts zu und bucht nichts",
  "bank:importieren": "API: Bankumsätze in freigegebene Quellen liefern; liest keine Umsätze und bucht nichts",
  "uebersicht:lesen":
    "API: Stand auf einen Blick und offene Posten lesen: Summen, Fristen und einzelne offene Rechnungen und Belege mit Kunde oder Lieferant; keine einzelnen Bankumsätze",
  "webhooks:verwalten": "API: Eigene Webhooks anlegen, lesen, testen und löschen, nur für Ereignisse zu Daten, die das Token lesen darf",
  "adressbuch:lesen": "Adressbuch (CardDAV): Kontakte und Ansprechpartner mit Telefon, E-Mail, Anschrift, Webseite, Kundennummer und Funktion lesen",
};

/** Ein Recht schließt ein anderes mit ein: wer schreiben darf, darf auch lesen */
const IMPLIED: Partial<Record<TokenScope, TokenScope>> = {
  "haben:entwuerfe": "haben:lesen",
  "haben:bankabruf": "haben:lesen",
  "kontakte:schreiben": "kontakte:lesen",
  "mandate:schreiben": "mandate:lesen",
  "rechnungen:entwuerfe": "rechnungen:lesen",
  "rechnungen:festschreiben": "rechnungen:lesen",
  "rechnungen:mahnen": "rechnungen:lesen",
  "angebote:entwuerfe": "angebote:lesen",
  "auftragsbestaetigungen:anlegen": "auftragsbestaetigungen:lesen",
  "lieferscheine:entwuerfe": "lieferscheine:lesen",
  "lieferscheine:festschreiben": "lieferscheine:lesen",
  "belege:anlegen": "belege:lesen",
  "belege:dateien": "belege:lesen",
  "belege:bearbeiten": "belege:lesen",
  "belege:buchen": "belege:lesen",
  "artikel:schreiben": "artikel:lesen",
  "leistungen:schreiben": "leistungen:lesen",
};

/**
 * Rechte, die nur für die eine Quelle (externalSource) gelten, die beim Anlegen gewählt wird; keins schließt ein anderes
 * ein. Gespeichert ist die Quelle in mcp_tokens.finalize_source, benannt nach dem ersten dieser Rechte.
 */
export const QUELLEN_RECHTE = ["rechnungen:festschreiben", "rechnungen:mahnen", "lieferscheine:festschreiben"] as const satisfies readonly TokenScope[];

const brauchtQuelle = (scopes: readonly TokenScope[]) => scopes.some((scope) => (QUELLEN_RECHTE as readonly TokenScope[]).includes(scope));

export function hasScope(granted: readonly TokenScope[], needed: TokenScope): boolean {
  return granted.some((scope) => scope === needed || IMPLIED[scope] === needed);
}

const TOKEN_PREFIX = "hb_";
/** Access-Tokens einer OAuth-Verbindung (oauth.ts); gelten eine Stunde */
export const OAUTH_ACCESS_PREFIX = "hba_";

export const mcpTokenInputSchema = z
  .object({
    name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(80),
    days: z.union([z.literal(30), z.literal(90), z.literal(365)]),
    /** Ohne Angabe wie vor der REST-API: nur der KI-Assistent liest */
    scopes: z
      .array(z.enum(TOKEN_SCOPES))
      .min(1, "Bitte mindestens ein Recht wählen.")
      .default(["haben:lesen"])
      .transform((scopes) => TOKEN_SCOPES.filter((scope) => scopes.includes(scope))),
    /** Nur mit einem Recht aus QUELLEN_RECHTE: die externe Quelle, für deren Belege es gilt */
    finalizeSource: z.string().trim().max(50).nullish(),
    /** Nur mit rechnungen:festschreiben: auch Entwürfe festschreiben, die nicht „Bereits bezahlt“ sind; ohne Angabe aus */
    finalizeUnpaid: z.boolean().default(false),
  })
  .refine((input) => !brauchtQuelle(input.scopes) || !!input.finalizeSource, {
    message: "Bitte die Quelle wählen, für deren Rechnungen die Rechte gelten.",
    path: ["finalizeSource"],
  })
  .transform(({ finalizeSource, finalizeUnpaid, ...input }) => ({
    ...input,
    finalizeSource: brauchtQuelle(input.scopes) ? finalizeSource! : null,
    finalizeUnpaid: input.scopes.includes("rechnungen:festschreiben") && finalizeUnpaid,
  }));

export interface McpAccess {
  tokenId: string;
  /** Name des Zugangs, für Protokoll und Anzeige */
  clientName: string;
  scopes: TokenScope[];
  /** Externe Quelle für die Rechte aus QUELLEN_RECHTE, sonst null */
  finalizeSource: string | null;
  /** Mit rechnungen:festschreiben: auch Entwürfe, die nicht „Bereits bezahlt“ sind */
  finalizeUnpaid: boolean;
}

/**
 * Akteur im Audit-Log für alles, was ein Token schreibt: api:<Token-ID>:<Name>. Der Name ist frei wählbar und nicht
 * eindeutig (etwa nach Widerruf und Neuanlage); die ID steht vorn und hat feste Länge, so bleibt der Akteur eindeutig, auch
 * wenn der Name einen Doppelpunkt enthält. Über sie führt das Audit-Log von token_events zu Anlage, Verantwortlichem und
 * Widerruf. Ältere Einträge mit api:<Name> bleiben, wie sie sind (Hash-Kette).
 */
export const tokenActor = (access: Pick<McpAccess, "tokenId" | "clientName">) => `api:${access.tokenId}:${access.clientName}`;

export async function mcpEnabled(): Promise<boolean> {
  return (await loadCompany()).mcpEnabled;
}

export async function setMcpEnabled(actor: string, enabled: boolean): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ mcpEnabled: enabled, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

/** Legt ein Token an; den Klartext gibt es nur in dieser Antwort. */
export async function createMcpToken(input: z.input<typeof mcpTokenInputSchema>, now = new Date(), actor?: string): Promise<{ id: string; token: string }> {
  const { name, days, scopes, finalizeSource, finalizeUnpaid } = mcpTokenInputSchema.parse(input);
  if (!(await mcpEnabled())) throw new McpError("Erst den Zugang für KI-Assistenten und API einschalten.");
  if (finalizeSource && !(await externalDocumentSources()).includes(finalizeSource)) {
    throw new McpError(`Aus der Quelle „${finalizeSource}“ gibt es noch keine Rechnungen oder Lieferscheine.`);
  }
  const { token, hash, display } = createApiToken(TOKEN_PREFIX);
  if (!actor) throw new McpError("Der verantwortliche Inhaber fehlt.");
  const row = await withActor(actor, async (tx) => {
    await requireTokenOwner(tx, actor);
    const [created] = await tx
      .insert(schema.mcpTokens)
      .values({
        name,
        createdBy: actor,
        responsibleId: actor,
        tokenHash: hash,
        prefix: display,
        scopes,
        finalizeSource,
        finalizeUnpaid,
        createdAt: now,
        expiresAt: new Date(now.getTime() + days * 86_400_000),
      })
      .returning({ id: schema.mcpTokens.id });
    await tokenEvent(tx, actor, "api", created!.id, "angelegt", actor);
    // mcp_tokens hat kein Audit-Log: Dass dieses Token auch unbezahlte Entwürfe festschreibt, also ohne Klick offene
    // Rechnungen bucht, steht als eigenes Ereignis im Änderungsprotokoll. Zurückgenommen wird es nur mit dem Widerruf.
    if (finalizeUnpaid) await tokenEvent(tx, actor, "api", created!.id, "unbezahlt-freigegeben", actor);
    return created!;
  });
  return { id: row.id, token };
}

/**
 * Widerruft ein Token. mcp_tokens hat kein Audit-Log; wer wann widerrufen hat, steht deshalb wie Anlegen und Übernehmen
 * in token_events. Ein schon widerrufenes Token ändert sich nicht und bekommt kein zweites Ereignis.
 */
export async function revokeMcpToken(actor: string, id: string, now = new Date()): Promise<void> {
  await withActor(actor, async (tx) => {
    const [revoked] = await tx
      .update(schema.mcpTokens)
      .set({ revokedAt: now })
      .where(and(eq(schema.mcpTokens.id, id), isNull(schema.mcpTokens.revokedAt)))
      .returning({ responsibleId: schema.mcpTokens.responsibleId });
    if (revoked) await tokenEvent(tx, actor, "api", id, "widerrufen", revoked.responsibleId);
  });
}

/** Alle Zugänge, gültige zuerst; widerrufene und abgelaufene bleiben zur Nachvollziehbarkeit sichtbar */
export async function listMcpTokens(now = new Date(), actor?: string) {
  const owners = await currentTokenOwners(db, now);
  const rows = await db
    .select({
      id: schema.mcpTokens.id,
      name: schema.mcpTokens.name,
      prefix: schema.mcpTokens.prefix,
      scopes: schema.mcpTokens.scopes,
      finalizeSource: schema.mcpTokens.finalizeSource,
      finalizeUnpaid: schema.mcpTokens.finalizeUnpaid,
      createdAt: schema.mcpTokens.createdAt,
      expiresAt: schema.mcpTokens.expiresAt,
      lastUsedAt: schema.mcpTokens.lastUsedAt,
      revokedAt: schema.mcpTokens.revokedAt,
      createdBy: schema.mcpTokens.createdBy,
      responsibleId: schema.mcpTokens.responsibleId,
      responsibleName: zugangName(schema.mcpTokens.responsibleId),
      disabledAt: schema.mcpTokens.disabledAt,
      disabledReason: schema.mcpTokens.disabledReason,
      /** Verbindung per OAuth (Connector in claude.ai) statt selbst angelegtem Token */
      oauth: sql<boolean>`${schema.mcpTokens.oauthClientId} is not null`,
    })
    .from(schema.mcpTokens)
    .leftJoin(schema.user, eq(schema.user.id, schema.mcpTokens.responsibleId))
    .orderBy(desc(schema.mcpTokens.createdAt));
  return rows
    .map((row) => ({
      ...row,
      status: row.revokedAt
        ? ("widerrufen" as const)
        : row.expiresAt <= now
          ? ("abgelaufen" as const)
          : row.disabledAt
            ? ("deaktiviert" as const)
            : row.responsibleId && owners.has(row.responsibleId)
              ? ("aktiv" as const)
              : ("unbestaetigt" as const),
    }))
    .map((row) => ({
      ...row,
      canTakeOver:
        (row.status === "deaktiviert" || row.status === "unbestaetigt") &&
        !!actor &&
        owners.has(actor) &&
        !takeoverProblem(owners, actor, row.responsibleId, !!row.disabledAt),
    }))
    .sort((a, b) => Number(a.status !== "aktiv") - Number(b.status !== "aktiv"));
}

/**
 * Prüft den Bearer-Header einer Anfrage an /api/mcp oder /api/v1. Null, wenn der Zugang ausgeschaltet ist oder das Token fehlt,
 * unbekannt, abgelaufen, widerrufen oder deaktiviert ist oder keinen aktuell bestätigten Verantwortlichen hat.
 */
export async function authenticateMcp(request: Request, now = new Date()): Promise<McpAccess | null> {
  const token = bearerToken(request.headers, [TOKEN_PREFIX, OAUTH_ACCESS_PREFIX]);
  return token ? accessForToken(token, now) : null;
}

/**
 * Prüft die Anmeldung einer Adressbuch-App (HTTP Basic, RFC 7617): Das Passwort ist ein API-Token (hb_), der Benutzername
 * zählt nicht. Access-Tokens einer OAuth-Verbindung gelten hier nicht, sie laufen nach einer Stunde ab. Nur für
 * /api/carddav; MCP und REST-API bleiben beim Bearer-Header. Null wie bei authenticateMcp.
 */
export async function authenticateBasicToken(request: Request, now = new Date()): Promise<McpAccess | null> {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, "base64").toString("utf8");
  const password = decoded.slice(decoded.indexOf(":") + 1);
  // Die Form eines Tokens ist hb_ und Base64url; alles andere fragt die Datenbank gar nicht erst
  if (!decoded.includes(":") || !/^hb_[A-Za-z0-9_-]{16,200}$/.test(password)) return null;
  return accessForToken(password, now);
}

async function accessForToken(token: string, now: Date): Promise<McpAccess | null> {
  if (!(await mcpEnabled())) return null;
  // Gesucht wird über den Hash; ein Vergleich in konstanter Zeit ist damit nicht nötig. Ein OAuth-Access-Token gilt
  // zusätzlich nur bis access_expires_at, ein selbst angelegtes Token hat dort nichts stehen.
  const [row] = await db
    .select({
      id: schema.mcpTokens.id,
      name: schema.mcpTokens.name,
      scopes: schema.mcpTokens.scopes,
      finalizeSource: schema.mcpTokens.finalizeSource,
      finalizeUnpaid: schema.mcpTokens.finalizeUnpaid,
      responsibleId: schema.mcpTokens.responsibleId,
    })
    .from(schema.mcpTokens)
    .where(
      and(
        eq(schema.mcpTokens.tokenHash, hashApiToken(token)),
        isNull(schema.mcpTokens.revokedAt),
        isNull(schema.mcpTokens.disabledAt),
        gt(schema.mcpTokens.expiresAt, now),
        or(isNull(schema.mcpTokens.accessExpiresAt), gt(schema.mcpTokens.accessExpiresAt, now)),
      ),
    );
  if (!row?.responsibleId || !(await currentTokenOwners(db, now)).has(row.responsibleId)) return null;
  await db.update(schema.mcpTokens).set({ lastUsedAt: now }).where(eq(schema.mcpTokens.id, row.id));
  return {
    tokenId: row.id,
    clientName: row.name,
    scopes: row.scopes.filter((s): s is TokenScope => (TOKEN_SCOPES as readonly string[]).includes(s)),
    finalizeSource: row.finalizeSource,
    finalizeUnpaid: row.finalizeUnpaid,
  };
}

/** Explizite Übernahme, ohne Änderung des Geheimnisses, der Rechte oder Frist. */
export async function reactivateMcpToken(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await requireTokenOwner(tx, actor);
    const [token] = await tx.select().from(schema.mcpTokens).where(eq(schema.mcpTokens.id, id)).for("update");
    if (!token || token.revokedAt || token.expiresAt <= new Date()) throw new McpError("Nur ein deaktivierter, noch gültiger Token lässt sich übernehmen.");
    const problem = takeoverProblem(await currentTokenOwners(tx), actor, token.responsibleId, !!token.disabledAt);
    if (problem) throw new McpError(problem);
    await tx.update(schema.mcpTokens).set({ responsibleId: actor, disabledAt: null, disabledReason: null }).where(eq(schema.mcpTokens.id, id));
    await tokenEvent(tx, actor, "api", id, "reaktiviert", actor, token.responsibleId);
  });
}
