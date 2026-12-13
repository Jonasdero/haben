import { and, asc, eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { loadFile, sha256Of, sniff, storeFile } from "../../storage.ts";
import { DocumentError } from "./document-error.ts";
import { documentFileProblem } from "./documents.ts";

/**
 * Ausgangsrechnungen, die auf das Übernehmen warten: aus dem Ordner für Ausgangsrechnungen des Postfachs (#660) oder über die
 * REST-API eingeliefert (#297). Abgelegt wird das PDF mit Absender und Betreff bzw. dem Namen des Tokens; gebucht wird erst,
 * wenn der Nutzer die Angaben geprüft hat (Rechnungen, „Zu übernehmen“).
 */

export type OutgoingRow = typeof schema.inboxOutgoing.$inferSelect;

type Quelle = Pick<typeof schema.inboxOutgoing.$inferInsert, "herkunft" | "sender" | "subject" | "receivedAt" | "angaben">;

/**
 * Legt ein PDF als wartende Ausgangsrechnung ab. Dieselbe Datei ein zweites Mal, auch eine verworfene oder übernommene, ist
 * ein Duplikat: Dann bleibt der vorhandene Eintrag, wie er ist (sha256 ist eindeutig, auch bei gleichzeitigen Anfragen).
 */
async function ablegen(actor: string, file: { bytes: Uint8Array; filename: string }, quelle: Quelle): Promise<{ row: OutgoingRow; duplicate: boolean }> {
  const problem = documentFileProblem(file);
  if (problem) throw new DocumentError(problem.message);
  const type = sniff(file.bytes)!;
  if (type.kind !== "pdf") throw new DocumentError(`${file.filename}: Ausgangsrechnungen übernimmt Haben nur als PDF.`);
  const sha256 = sha256Of(file.bytes);
  const known = await outgoingBySha256(sha256);
  if (known) return { row: known, duplicate: true };
  await storeFile(file.bytes);
  const [inserted] = await withActor(actor, (tx) =>
    tx
      .insert(schema.inboxOutgoing)
      .values({
        sha256,
        filename: file.filename.slice(0, 200),
        mimeType: type.mimeType,
        size: file.bytes.byteLength,
        ...quelle,
        sender: quelle.sender.slice(0, 500),
        subject: quelle.subject.slice(0, 500),
      })
      .onConflictDoNothing({ target: schema.inboxOutgoing.sha256 })
      .returning(),
  );
  if (inserted) return { row: inserted, duplicate: false };
  return { row: (await outgoingBySha256(sha256))!, duplicate: true };
}

/** Der Eintrag zu einer Datei, gleich in welchem Stand; je Datei gibt es höchstens einen */
export async function outgoingBySha256(sha256: string): Promise<OutgoingRow | null> {
  const [row] = await db.select().from(schema.inboxOutgoing).where(eq(schema.inboxOutgoing.sha256, sha256));
  return row ?? null;
}

/** Legt einen Anhang aus dem Ordner für Ausgangsrechnungen des Postfachs als wartende Ausgangsrechnung ab */
export async function ablegenAusgang(
  actor: string,
  file: { bytes: Uint8Array; filename: string },
  mail: { sender: string; subject: string; receivedAt: Date | null },
): Promise<{ duplicate: boolean }> {
  const { duplicate } = await ablegen(actor, file, { herkunft: "email", ...mail });
  return { duplicate };
}

/**
 * Eine Ausgangsrechnung oder ein Storno, das ein Fremdsystem über die REST-API einliefert (#297): wartet wie eine aus dem
 * Postfach, mit dem Namen des Tokens als Absender und den mitgeschickten Angaben für das Formular
 */
export function einliefernAusgang(
  actor: string,
  file: { bytes: Uint8Array; filename: string },
  api: { tokenName: string; angaben: Record<string, unknown> | null },
): Promise<{ row: OutgoingRow; duplicate: boolean }> {
  return ablegen(actor, file, { herkunft: "api", sender: api.tokenName, subject: "", receivedAt: new Date(), angaben: api.angaben });
}

/** Ein Eintrag mit seinem Stand, gleich ob wartend, übernommen oder verworfen */
export async function outgoingEntry(id: string): Promise<OutgoingRow | null> {
  const [row] = await db.select().from(schema.inboxOutgoing).where(eq(schema.inboxOutgoing.id, id));
  return row ?? null;
}

/** Wartende Ausgangsrechnungen, die älteste zuerst */
export async function listOutgoing(): Promise<OutgoingRow[]> {
  return db.select().from(schema.inboxOutgoing).where(eq(schema.inboxOutgoing.status, "offen")).orderBy(asc(schema.inboxOutgoing.createdAt));
}

/** Das PDF einer wartenden Ausgangsrechnung für das Übernehmen-Formular */
export async function outgoingFile(id: string): Promise<{ row: OutgoingRow; bytes: Uint8Array }> {
  const [row] = await db
    .select()
    .from(schema.inboxOutgoing)
    .where(and(eq(schema.inboxOutgoing.id, id), eq(schema.inboxOutgoing.status, "offen")));
  if (!row) throw new UserError("Diese Ausgangsrechnung wartet nicht mehr auf das Übernehmen.");
  return { row, bytes: new Uint8Array(await loadFile(row.sha256)) };
}

/** Vor dem Buchen: Der Eintrag muss noch warten, sonst entstünde aus derselben Datei eine zweite Rechnung */
export async function assertOutgoingOpen(id: string): Promise<void> {
  await outgoingFile(id);
}

/**
 * Beim Übernehmen: Eintrag erledigt, mit der entstandenen Rechnung. Mit `inTx` in der Transaktion, die bucht: Wartet der
 * Eintrag nicht mehr (etwa gleichzeitig in einem zweiten Fenster übernommen oder verworfen) oder scheitert das Markieren,
 * entsteht auch keine Rechnung.
 */
export async function markOutgoingAdopted(actor: string, id: string, invoiceId: string, inTx?: Tx): Promise<void> {
  const mark = (tx: Tx) =>
    tx
      .update(schema.inboxOutgoing)
      .set({ status: "uebernommen", invoiceId })
      .where(and(eq(schema.inboxOutgoing.id, id), eq(schema.inboxOutgoing.status, "offen")))
      .returning({ id: schema.inboxOutgoing.id });
  const done = inTx ? await mark(inTx) : await withActor(actor, mark);
  if (done.length === 0) throw new UserError("Diese Ausgangsrechnung wartet nicht mehr auf das Übernehmen.");
}

/** Verwerfen: Die Datei wird nicht übernommen und weder vom Abruf noch über die REST-API wieder angeboten */
export async function discardOutgoing(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    // Erst die Kette im Audit-Log, dann die Zeile: Wer bucht, hält die Kette schon, wenn er den Eintrag markiert
    await tx.execute(sql`select haben_lock_audit_chain()`);
    await tx
      .update(schema.inboxOutgoing)
      .set({ status: "verworfen" })
      .where(and(eq(schema.inboxOutgoing.id, id), eq(schema.inboxOutgoing.status, "offen")));
  });
}
