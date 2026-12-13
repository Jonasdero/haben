import { eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { DeliveryNoteError } from "./delivery-note-error.ts";
import { freieZeile } from "./delivery-notes-frei.ts";

/*
 * Storno und Korrektur eines festgeschriebenen Lieferscheins (#2711). Der Beleg selbst bleibt unverändert: Ein Storno ist
 * eine eigene Zeile, eine Korrektur ein Entwurf mit `replacesId`, der beim Festschreiben den alten ersetzt. Beides läuft
 * unter der Sperre des Nummernkreises, damit ein gleichzeitig festgeschriebener Ersatz nicht durchrutscht.
 */

const drafts = schema.deliveryNoteDrafts;
const finals = schema.deliveryNotes;
const cancellations = schema.deliveryNoteCancellations;

/** SQL: Der Lieferschein ist weder storniert noch ersetzt (#2711); `alias` ist der feste Tabellen-Alias der Abfrage. */
export function activeDeliveryNote(alias: string) {
  return sql`not exists (select 1 from ${cancellations} c where c.delivery_note_id = ${sql.raw(`${alias}.id`)})
    and not exists (select 1 from ${finals} r where r.replaces_id = ${sql.raw(`${alias}.id`)})`;
}

/** Der Lieferschein, den ein Storno oder eine Korrektur ändern will: vorhanden und noch ohne Storno oder Ersatz */
export async function changeableNote(tx: Tx, id: string) {
  const [note] = await tx.select().from(finals).where(eq(finals.id, id)).for("share");
  if (!note) throw new DeliveryNoteError("Lieferschein nicht gefunden.");
  const [cancelled] = await tx.select({ date: cancellations.date }).from(cancellations).where(eq(cancellations.deliveryNoteId, id));
  if (cancelled) throw new DeliveryNoteError(`Lieferschein ${note.number} ist schon storniert.`);
  const [replacement] = await tx.select({ number: finals.number }).from(finals).where(eq(finals.replacesId, id));
  if (replacement) throw new DeliveryNoteError(`Lieferschein ${note.number} wurde durch Lieferschein ${replacement.number} ersetzt; ändere den neueren.`);
  return note;
}

/**
 * Storno eines festgeschriebenen Lieferscheins: eigene Zeile, der Beleg bleibt mit Nummer und PDF erhalten. Ein
 * Korrekturentwurf dazu muss zuerst verschwinden, sonst liefe er ins Leere.
 */
export async function cancelDeliveryNote(actor: string, id: string, today: string): Promise<{ date: string }> {
  return withActor(actor, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.lieferscheine'))`);
    await changeableNote(tx, id);
    const [draft] = await tx.select({ id: drafts.id }).from(drafts).where(eq(drafts.replacesId, id));
    if (draft) throw new DeliveryNoteError("Für den Lieferschein gibt es einen Korrekturentwurf. Schreibe ihn fest oder lösche ihn zuerst.");
    await tx.insert(cancellations).values({ deliveryNoteId: id, date: today });
    return { date: today };
  });
}

/**
 * Korrektur eines festgeschriebenen Lieferscheins: Entwurf mit seinen Mengen, der ihn beim Festschreiben ersetzt. Gibt es
 * schon einen, öffnet der Aufruf ihn wieder, statt einen zweiten anzulegen.
 */
export async function correctDeliveryNote(actor: string, id: string, today: string): Promise<{ id: string }> {
  return withActor(actor, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.lieferscheine'))`);
    const note = await changeableNote(tx, id);
    const [existing] = await tx.select({ id: drafts.id }).from(drafts).where(eq(drafts.replacesId, id));
    if (existing) return existing;
    const frei = note.orderConfirmationId === null;
    const { buyer } = note.document;
    const [row] = await tx
      .insert(drafts)
      .values({
        orderConfirmationId: note.orderConfirmationId,
        // Ohne Bestätigung (#390): derselbe Kunde, sonst der eingetippte Empfänger, wie er auf dem alten steht
        ...(frei
          ? note.contactId
            ? { contactId: note.contactId }
            : {
                recipient: {
                  name: buyer.name,
                  ...(buyer.adresszusatz ? { adresszusatz: buyer.adresszusatz } : {}),
                  strasse: buyer.strasse,
                  plz: buyer.plz,
                  ort: buyer.ort,
                  land: buyer.land,
                },
              }
          : {}),
        replacesId: id,
        issueDate: today,
        deliveryDate: note.document.deliveryDate,
        note: note.document.note ?? "",
        deliveryAddress: note.document.deliveryAddress ?? null,
        // Angehängter Text aus der REST-API (#2433) gehört zur Lieferung und bleibt an der Position
        lines: note.document.lines.map((line) =>
          frei ? freieZeile(line) : { position: line.position, quantity: line.quantity, ...(line.addedDetail ? { detail: line.addedDetail } : {}) },
        ),
      })
      .returning({ id: drafts.id });
    return row!;
  });
}
