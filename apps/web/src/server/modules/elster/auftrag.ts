import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { isUniqueViolation, reportInternalError, UserError, userMessage } from "../../errors.ts";

/*
 * Übermittlungen an ELSTER im Hintergrund (#1300). Ein ERiC-Lauf dauert bis zu zwei Minuten; in der offenen Anfrage
 * brach jeder Proxy mit kürzerer Wartezeit sie mit 502, 504 oder 524 ab, und niemand wusste, ob sie angekommen war.
 *
 * - Die Server-Funktion legt einen Auftrag an und antwortet sofort mit seiner ID; die Oberfläche fragt `auftragStand` ab.
 * - Je Abgabe (`schluessel`) läuft höchstens ein Auftrag: Ein zweiter Klick bekommt den laufenden, statt einen zweiten
 *   zu starten (eindeutiger Index auf laufende Aufträge).
 * - Wer einen Auftrag ausführt, hält dafür eine Advisory-Sperre in einer offenen Transaktion, gesetzt vor dem Anlegen und
 *   gelöst erst nach dem Abschließen. Bei Verbindungsverlust kann die Arbeit trotzdem weiterlaufen: Die lokalen
 *   Aufträge bleiben deshalb bis zum Ende der Arbeit registriert, unabhängig von der Sperrverbindung.
 * - Verwaist wird ein Prüfen, Testen oder Abrufen zum Fehler (erneut versuchen schadet nicht), eine Echtübermittlung
 *   „unklar“: ERiC kann sie schon an ELSTER übergeben haben, die Antwort ist verloren. Automatisch wiederholt wird sie
 *   nie. Der nächste Sendeversuch derselben Abgabe weist einmal darauf hin, erst ein weiterer sendet.
 */

type Vorgang = (typeof schema.elsterJobs.$inferSelect)["operation"];

/** Antwort der Server-Funktion; `ergebnis` gibt es nur für den Typ, damit die Oberfläche weiß, was am Ende kommt */
export interface Auftrag<R> {
  auftrag: string;
  ergebnis?: R;
}

export type AuftragStand = { status: "laeuft" } | { status: "fertig"; ergebnis: object | null } | { status: "fehler" | "unklar"; meldung: string };

/** Wer verwaiste Aufträge abschließt; eine Person war es nicht */
const SYSTEM = "system:elster-auftrag";

const sperre = (id: string) => `haben.elster-auftrag.${id}`;

// Pool: 10 Verbindungen. Auftrag und Sendesperre halten je eine; Arbeit und Statusabfragen brauchen weitere.
// Mehr Arbeit wird sofort abgelehnt, statt die HTTP-Anfrage auf eine freie Verbindung warten zu lassen.
const aktiveAuftraege = new Set<string>();
const MAX_AUFTRAEGE = 2;

export const UNKLAR =
  "Der Server wurde während der Übermittlung neu gestartet. Ob ELSTER die Daten erhalten hat, ist unbekannt. Steht die Abgabe in Haben nicht als übermittelt, frag beim Finanzamt nach, bevor du erneut sendest.";
const ABGEBROCHEN = "Der Server wurde während des Vorgangs neu gestartet. Bitte erneut versuchen.";

/**
 * Startet `arbeit` im Hintergrund und gibt die ID des Auftrags zurück, sobald er angelegt ist. Läuft für `schluessel`
 * schon ein Auftrag mit demselben Vorgang, kommt dessen ID; mit einem anderen eine Meldung.
 */
export async function starteAuftrag<R>(options: { schluessel: string; vorgang: Vorgang; actor: string; arbeit: () => Promise<R> }): Promise<Auftrag<R>> {
  const { vorgang, actor } = options;
  // Nachrichtentexte können länger als ein Btree-Eintrag sein und gehören nicht nochmals ins Audit-Log.
  const schluessel = createHash("sha256").update(options.schluessel).digest("hex");
  await verwaisteAbschliessen(schluessel);
  if (vorgang === "send") await unklareMelden(schluessel, actor);
  const vorhanden = await laufender(schluessel, vorgang);
  if (vorhanden) return { auftrag: vorhanden };
  if (aktiveAuftraege.size >= MAX_AUFTRAEGE)
    throw new UserError("Es laufen bereits mehrere ELSTER-Vorgänge. Bitte warte ein Ergebnis ab und versuche es erneut.");

  const id = randomUUID();
  aktiveAuftraege.add(id);
  let ausfuehrungBegonnen = false;
  let gestartet = false;
  let angelegtMelden = (_fehler?: unknown) => {};
  const angelegt = new Promise<void>((resolve, reject) => {
    angelegtMelden = (fehler) => (fehler === undefined ? resolve() : reject(fehler));
  });
  const lauf = db.transaction(async (tx) => {
    ausfuehrungBegonnen = true;
    try {
      // Die Sperre steht, bevor jemand die Zeile sieht; lokal hält zusätzlich das Register die laufende Arbeit fest.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sperre(id)}))`);
      await withActor(actor, (w) => w.insert(schema.elsterJobs).values({ id, key: schluessel, operation: vorgang }));
      gestartet = true;
      angelegtMelden();
      // Ein Fehler der Arbeit endet im Auftrag, nicht in der Transaktion: Sie hält nur die Sperre
      await abschliessen(id, actor, await ausfuehren(options.arbeit));
    } finally {
      aktiveAuftraege.delete(id);
    }
  });
  lauf.catch((error: unknown) => {
    // Die Transaktion kann vor der Arbeit enden (Verbindung weg). Erst das Ende der Arbeit räumt das Register auf.
    // Scheitert schon BEGIN, wird der Callback nie aufgerufen und muss hier ausgetragen werden.
    if (!ausfuehrungBegonnen) aktiveAuftraege.delete(id);
    if (gestartet) reportInternalError("ELSTER-Auftrag", error);
    else angelegtMelden(error);
  });

  try {
    await angelegt;
    return { auftrag: id };
  } catch (error) {
    if (!isUniqueViolation(error, "elster_jobs_running")) throw error;
    const vorhanden = await laufender(schluessel, vorgang);
    if (vorhanden) return { auftrag: vorhanden };
    throw new UserError("Der vorige Vorgang ist eben fertig geworden. Bitte erneut versuchen.");
  }
}

type Abschluss = { status: "completed"; result: unknown } | { status: "error"; message: string };

async function ausfuehren(arbeit: () => Promise<unknown>): Promise<Abschluss> {
  try {
    return { status: "completed", result: (await arbeit()) ?? null };
  } catch (error) {
    return { status: "error", message: userMessage(error) ?? reportInternalError("ELSTER-Auftrag", error) };
  }
}

function abschliessen(id: string, actor: string, abschluss: Abschluss) {
  return withActor(actor, (tx) =>
    tx
      .update(schema.elsterJobs)
      .set({ ...abschluss, finishedAt: new Date() })
      .where(eq(schema.elsterJobs.id, id)),
  );
}

/** Der Auftrag, der für `schluessel` gerade läuft; ein zweiter Klick wartet auf ihn */
async function laufender(schluessel: string, vorgang: Vorgang): Promise<string | undefined> {
  const [row] = await db
    .select({ id: schema.elsterJobs.id, vorgang: schema.elsterJobs.operation })
    .from(schema.elsterJobs)
    .where(and(eq(schema.elsterJobs.key, schluessel), eq(schema.elsterJobs.status, "running")));
  if (!row) return undefined;
  if (row.vorgang !== vorgang) throw new UserError("Für diese Abgabe läuft gerade ein anderer Vorgang. Bitte warte sein Ergebnis ab.");
  return row.id;
}

/** Eine unklare Echtübermittlung derselben Abgabe meldet der nächste Sendeversuch einmal, statt zu senden */
async function unklareMelden(schluessel: string, actor: string): Promise<void> {
  const [unklar] = await withActor(actor, (tx) =>
    tx
      .update(schema.elsterJobs)
      .set({ acknowledgedAt: new Date() })
      .where(and(eq(schema.elsterJobs.key, schluessel), eq(schema.elsterJobs.status, "unknown"), isNull(schema.elsterJobs.acknowledgedAt)))
      .returning({ createdAt: schema.elsterJobs.createdAt }),
  );
  if (!unklar) return;
  throw new UserError(
    `Die Übermittlung vom ${unklar.createdAt.toLocaleString("de-DE", { timeZone: "Europe/Berlin" })} brach mit einem Neustart des Servers ab. Ob ELSTER die Daten erhalten hat, ist unbekannt. Frag beim Finanzamt nach; ist sie nicht angekommen, sende erneut.`,
  );
}

/**
 * Schließt laufende Aufträge ab, deren Prozess nicht mehr lebt: Echtübermittlungen als unklar, alles andere als Fehler.
 * Ohne Filter alle (Scheduler); gibt die Zahl zurück.
 */
export async function verwaisteAbschliessen(schluessel?: string, id?: string): Promise<number> {
  const laufende = await db
    .select({ id: schema.elsterJobs.id, vorgang: schema.elsterJobs.operation })
    .from(schema.elsterJobs)
    .where(
      and(
        eq(schema.elsterJobs.status, "running"),
        schluessel ? eq(schema.elsterJobs.key, schluessel) : undefined,
        id ? eq(schema.elsterJobs.id, id) : undefined,
      ),
    );
  let verwaist = 0;
  for (const auftrag of laufende) {
    // Eine verlorene Datenbankverbindung beendet weder die App noch den ERiC-Worker.
    if (aktiveAuftraege.has(auftrag.id)) continue;
    const geschlossen = await withActor(SYSTEM, async (tx) => {
      // Lokale Arbeit ist ausgeschlossen; die Sperre schützt noch laufende Verbindungen. Der Status wird erneut geprüft.
      const [{ frei } = { frei: false }] = await tx.execute<{ frei: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${sperre(auftrag.id)})) as frei`);
      if (!frei) return 0;
      const abschluss = auftrag.vorgang === "send" ? { status: "unknown" as const, message: UNKLAR } : { status: "error" as const, message: ABGEBROCHEN };
      const rows = await tx
        .update(schema.elsterJobs)
        .set({ ...abschluss, finishedAt: new Date() })
        .where(and(eq(schema.elsterJobs.id, auftrag.id), eq(schema.elsterJobs.status, "running")))
        .returning({ id: schema.elsterJobs.id });
      return rows.length;
    });
    verwaist += geschlossen;
  }
  return verwaist;
}

/** Stand eines Auftrags für die Oberfläche; ein verwaister wird dabei abgeschlossen */
export async function auftragStand(id: string): Promise<AuftragStand> {
  await verwaisteAbschliessen(undefined, id);
  const [row] = await db.select().from(schema.elsterJobs).where(eq(schema.elsterJobs.id, id));
  if (!row) throw new UserError("Der Vorgang ist nicht bekannt.");
  if (row.status === "running") return { status: "laeuft" };
  if (row.status === "completed") return { status: "fertig", ergebnis: row.result as object | null };
  return { status: row.status === "unknown" ? "unklar" : "fehler", meldung: row.message ?? ABGEBROCHEN };
}
