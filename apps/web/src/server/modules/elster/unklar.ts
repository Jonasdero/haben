import type { ElsterResult } from "@haben/elster";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { decrypt, encrypt } from "../../crypto.ts";
import { isReadOnly, withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { type ElsterAntwort, laufenderAuftrag, UnklarError, verwaisteAbschliessen } from "./auftrag.ts";
import type { ElsterVorgang } from "./elster-gateway.ts";

/*
 * Unklare Echtübermittlungen (#2941). Endet der Server oder ERiC ohne Antwort (#3825), nachdem ERiC die Daten bekommen
 * hat, weiß niemand, ob ELSTER sie hat. Abfragen lässt sich das nicht: Das Transferticket entsteht erst beim Übermitteln und
 * ging mit der Antwort verloren (ERiC-Entwicklerhandbuch 45.2.6.0, Kap. 6.2.5), eine Statusabfrage gibt es nur für
 * ElsterBereitstellung (Kap. 9.15.1).
 *
 * - Vor der Übergabe an ERiC speichert das Gateway verschlüsselt am Auftrag, was gesendet wird: Danach steht der
 *   Entwurf vielleicht auf anderen Zahlen, und festgeschrieben werden muss, was beim Finanzamt liegt.
 * - Bis zur Klärung lehnt die Sendesperre der Abgabe jedes echte Senden und jeden Vermerk ab; Prüfen und Testen gehen.
 * - Der Nutzer fragt nach und klärt (klaerung.ts): angekommen schreibt den gespeicherten Stand fest, nicht angekommen gibt
 *   das Senden frei.
 * - Hat ELSTER die Daten angenommen, aber das Protokoll ließ sich nicht speichern, gilt dasselbe. Transferticket und
 *   Protokoll-PDF bleiben am Auftrag, und „angekommen“ trägt sie nach; „nicht angekommen“ gibt es dann nicht.
 */

/** Ein Versuch, wie ihn das Protokoll einer Abgabe festhält */
export interface Versuch<T> {
  vorgang: ElsterVorgang;
  result: ElsterResult;
  xml: string;
  daten: T;
  /** Wann gesendet wurde; bei einer geklärten Übermittlung liegt das vor der Klärung */
  am: Date;
}

/**
 * Eine Art von Abgabe und wie ihr Versuch protokolliert und bei Erfolg festgeschrieben wird. `daten` trägt alles, was das
 * Protokoll braucht, als JSON: Nach einem Neustart kommt es aus dem Auftrag, auch aus einer älteren Version. Wer `daten`
 * ändert, liest den alten Aufbau weiter.
 */
export interface Abgabeart<T, A extends AbgabeName = AbgabeName> {
  art: A;
  /** Wie die Abgabe in Meldungen und an der Klärung heißt, etwa „Umsatzsteuer-Voranmeldung November 2026“ */
  titel: (daten: T) => string;
  /** Gibt einen Hinweis für den Nutzer zurück, wenn das Festschreiben einen ergibt (Dauerfristverlängerung) */
  protokollieren: (tx: Tx, versuch: Versuch<T>) => Promise<string | null | undefined>;
}

export type AbgabeName = "ustva" | "dauerfrist" | "zm" | "jahreserklaerung" | "lsta" | "lstb" | "kapest" | "nachricht";

/** Spalten, die das Protokoll jeder Abgabe hat */
export const protokollSpalten = ({ vorgang, result, xml, am }: Versuch<unknown>) => ({
  kind: vorgang,
  ok: result.ok,
  code: result.code,
  message: result.message,
  transferTicket: result.transferTicket ?? null,
  requestXml: xml,
  responseXml: result.responseXml,
  serverResponseXml: result.serverResponseXml,
  protocolPdf: result.pdf ? Buffer.from(result.pdf) : null,
  createdAt: am,
});

/** Inhalt von `elster_jobs.ciphertext` */
export interface Sendestand {
  art: AbgabeName;
  xml: string;
  daten: unknown;
  /** Was ERiC geantwortet hat, für das Protokoll nach der Klärung; das PDF in Base64. Fehlt nach einem Neustart */
  beleg?: { responseXml: string; serverResponseXml: string; pdf: string | null };
}

const verschluesselt = (stand: Sendestand) => encrypt(new TextEncoder().encode(JSON.stringify(stand)));

/** Der gespeicherte Stand; null, wenn er sich nicht lesen lässt, etwa nach einer Wiederherstellung ohne den alten HABEN_ENCRYPTION_KEY */
export function sendestandLesen(ciphertext: Uint8Array): Sendestand | null {
  try {
    return JSON.parse(new TextDecoder().decode(decrypt(ciphertext))) as Sendestand;
  } catch {
    return null;
  }
}

/**
 * Hält am laufenden Auftrag fest, was gleich an ERiC geht. Scheitert das, wird nicht gesendet. Ohne Auftrag (Tests, die das
 * Gateway direkt aufrufen) gibt es nach einem Neustart auch nichts zu klären.
 */
export async function sendestandSpeichern(actor: string, sperre: string, titel: string, stand: Sendestand): Promise<void> {
  const id = laufenderAuftrag();
  if (!id) return;
  await withActor(actor, (tx) =>
    tx
      .update(schema.elsterJobs)
      .set({ lockKey: sperre, title: titel, handedOverAt: new Date(), ciphertext: verschluesselt(stand) })
      .where(eq(schema.elsterJobs.id, id)),
  );
}

/**
 * Die Antwort von ERiC ist protokolliert: In derselben Transaktion bekommt der Auftrag sein Ergebnis. Endet der Server,
 * bevor er abgeschlossen ist, gilt er damit als fertig und nicht als unklar.
 */
export async function sendestandErledigt(tx: Tx, result: ElsterResult): Promise<void> {
  const id = laufenderAuftrag();
  if (!id) return;
  await tx
    .update(schema.elsterJobs)
    .set({ result: antwort(result), ciphertext: null })
    .where(eq(schema.elsterJobs.id, id));
}

const antwort = ({ ok, code, message, transferTicket }: ElsterResult): ElsterAntwort => ({ ok, code, message, transferTicket: transferTicket ?? null });

/** Sperrt die Abgabe, bis der Nutzer sie klärt, und bewahrt auf, was ERiC geantwortet hat */
function zuKlaeren(message: string, result: ElsterResult, stand: Sendestand, cause?: unknown): UnklarError {
  const { responseXml, serverResponseXml, pdf } = result;
  const beleg = { responseXml, serverResponseXml, pdf: pdf ? Buffer.from(pdf).toString("base64") : null };
  return new UnklarError({ message, result: antwort(result), ciphertext: verschluesselt({ ...stand, beleg }) }, { cause });
}

/** ERiC bekam die Daten, bestätigt hat ELSTER sie nicht */
export const ohneBestaetigung = (result: ElsterResult, stand: Sendestand) =>
  zuKlaeren(
    `Eine Bestätigung von ELSTER fehlt: ${result.message.replace(/[.\s]+$/, "")}. Ob ELSTER die Daten erhalten hat, ist unbekannt. Frag beim Empfänger nach, bevor du erneut sendest.`,
    result,
    stand,
  );

/** ELSTER hat die Daten, das Protokoll ließ sich nicht speichern */
export const nichtGespeichert = (result: ElsterResult, stand: Sendestand, cause: unknown) =>
  zuKlaeren(
    `ELSTER hat die Daten angenommen (Transferticket ${result.transferTicket ?? "unbekannt"}), Haben konnte das aber nicht speichern. Bitte nicht erneut senden: Lade die Seite neu und kläre die Übermittlung an der Abgabe.`,
    result,
    stand,
    cause,
  );

/** Was die Oberfläche an der Abgabe zeigt */
export interface UnklareUebermittlung {
  id: string;
  titel: string;
  am: Date;
  /** neustart: Der Server endete beim Senden; ohne-bestaetigung: ERiC; nicht-gespeichert: ELSTER hat sie angenommen */
  grund: "neustart" | "ohne-bestaetigung" | "nicht-gespeichert";
  transferTicket: string | null;
  /** Hat ELSTER sie angenommen und Haben kann sie nachtragen, bleibt nur das: Freigegeben ginge sie sicher doppelt hinaus */
  nurNachtragen: boolean;
}

const grundLaut = (result: ElsterAntwort | null): UnklareUebermittlung["grund"] => {
  if (!result) return "neustart";
  return result.ok ? "nicht-gespeichert" : "ohne-bestaetigung";
};

/** ELSTER hat die Daten angenommen, und Haben kann den gesendeten Stand noch festschreiben */
export const nurNachtragen = (result: ElsterAntwort | null, ciphertext: Uint8Array | null) => Boolean(result?.ok && ciphertext && sendestandLesen(ciphertext));

/** Bedingung für Aufträge, die noch jemand klären muss */
export const ungeklaert = and(eq(schema.elsterJobs.status, "unknown"), isNull(schema.elsterJobs.acknowledgedAt));

/** ERiC bekam die Daten, ein Ergebnis steht noch nicht da */
const ohneAntwort = and(eq(schema.elsterJobs.status, "running"), isNotNull(schema.elsterJobs.handedOverAt), isNull(schema.elsterJobs.result));

/**
 * Für Einstellungen, von denen abhängt, was abzugeben ist: Hält die Sendesperren bis zum Ende der Transaktion, sodass eine
 * Übermittlung erst danach beginnt und die neue Einstellung sieht. Lehnt ab, statt zu warten, solange unter einer davon
 * gesendet wird oder eine Übermittlung ungeklärt ist.
 */
export async function sendesperrenFreiHalten(tx: Tx, sperren: readonly string[]): Promise<void> {
  if (sperren.length === 0) return;
  const zeilen = sql.join(
    sperren.map((sperre) => sql`(${sperre})`),
    sql`, `,
  );
  const [{ frei } = { frei: false }] = await tx.execute<{ frei: boolean }>(
    sql`select bool_and(pg_try_advisory_xact_lock(hashtext(s.sperre))) as frei from (values ${zeilen}) as s(sperre)`,
  );
  if (!frei) throw new UserError("Eine Meldung, die davon abhängt, wird gerade gesendet. Warte auf das Ergebnis und speichere dann noch einmal.");
  const j = schema.elsterJobs;
  const [offen] = await tx
    .select({ titel: j.title })
    .from(j)
    .where(and(inArray(j.lockKey, [...sperren]), or(ungeklaert, ohneAntwort)))
    .limit(1);
  if (offen) throw new UserError(`Ob die Übermittlung „${offen.titel ?? ""}“ angekommen ist, ist unklar. Kläre das zuerst an der Abgabe.`);
}

/**
 * Die unklare Übermittlung je Sendesperre, sonst null; der Schlüssel ist frei, etwa das Formular. Aufträge, deren Prozess weg
 * ist, werden vorher abgeschlossen.
 */
export async function unklareUebermittlungen<K extends string>(sperren: Record<K, string>): Promise<Record<K, UnklareUebermittlung | null>> {
  const sendesperren = Object.values<string>(sperren);
  if (!isReadOnly()) await verwaisteAbschliessen({ sendesperren });
  const j = schema.elsterJobs;
  const rows = await db
    .select({ id: j.id, sperre: j.lockKey, titel: j.title, am: j.handedOverAt, result: j.result, ciphertext: j.ciphertext })
    .from(j)
    .where(and(inArray(j.lockKey, sendesperren), ungeklaert));
  const unter = (sperre: string) => {
    const row = rows.find((r) => r.sperre === sperre);
    if (!row) return null;
    const result = row.result as ElsterAntwort | null;
    return {
      id: row.id,
      titel: row.titel ?? "",
      am: row.am!,
      grund: grundLaut(result),
      transferTicket: result?.transferTicket ?? null,
      nurNachtragen: nurNachtragen(result, row.ciphertext),
    };
  };
  return Object.fromEntries(Object.entries<string>(sperren).map(([k, sperre]) => [k, unter(sperre)])) as Record<K, UnklareUebermittlung | null>;
}

export const unklareUebermittlung = async (sperre: string): Promise<UnklareUebermittlung | null> => (await unklareUebermittlungen({ sperre })).sperre;

const zeitpunkt = (am: Date) => `${am.toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" })} Uhr`;

/**
 * Lehnt das echte Senden und Vermerken ab, solange eine frühere Übermittlung derselben Abgabe unklar ist; unter der Sendesperre
 * aufrufen. Dort zählt auch ein laufender Auftrag, den ERiC bekam und zu dem kein Protokoll steht: Er endete eben unklar und
 * speichert das gerade, oder er läuft noch und verlor nur die Verbindung, die seine Sperre hielt.
 */
export async function unklareAblehnen(sperre: string): Promise<void> {
  if (!isReadOnly()) await verwaisteAbschliessen({ sendesperren: [sperre] });
  const j = schema.elsterJobs;
  // Eine Abfrage für beides: Sonst könnte ein Auftrag dazwischen unklar enden und keiner der zwei auffallen
  const [offen] = await db
    .select({ titel: j.title, am: j.handedOverAt, result: j.result })
    .from(j)
    .where(and(eq(j.lockKey, sperre), or(ungeklaert, ohneAntwort)))
    .limit(1);
  if (!offen?.am) return;
  const uebermittlung = `die Übermittlung vom ${zeitpunkt(offen.am)} (${offen.titel ?? ""})`;
  const stand =
    grundLaut(offen.result as ElsterAntwort | null) === "nicht-gespeichert"
      ? `ELSTER hat ${uebermittlung} angenommen, Haben konnte das aber nicht speichern.`
      : `Ob ${uebermittlung} angekommen ist, ist unklar.`;
  throw new UserError(`${stand} Kläre das zuerst an der Abgabe; lade dafür die Seite neu.`);
}
