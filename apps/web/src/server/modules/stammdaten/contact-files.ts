import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { removeFiles } from "../../datei-entfernen.ts";
import { gepruefteDateiAblegen, type HochgeladeneDatei, pdfOderBildPruefen } from "../../datei-pruefen.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { loadFile } from "../../storage.ts";
import { lockContacts } from "./contact-sperre.ts";

/**
 * Unterlagen am Kontakt (#4066): Vertrag, AVV, Vollmacht und was sonst zu keinem Beleg gehört. Bezeichnung und Datum sind
 * änderbar, die Datei bleibt, wie sie hochgeladen wurde; jede Änderung steht im Audit-Log. Nur für den Inhaber: Seite und
 * Datei sind für die Steuerberatung zu, im Änderungsprotokoll des Jahresarchivs fehlen Bezeichnung, Dateiname, Größe und
 * Prüfsumme (archiv/export-audit.ts). Haben prüft keine Aufbewahrungsfrist, die Seite weist beim Löschen darauf hin.
 */

export class ContactFileError extends UserError {}

const f = schema.contactFiles;

export const contactFileInputSchema = z.object({
  label: z.string().trim().min(1, "Bezeichnung fehlt").max(200, "Bezeichnung ist zu lang, höchstens 200 Zeichen"),
  date: z.iso.date("Datum fehlt oder gibt es nicht"),
});
export type ContactFileInput = z.infer<typeof contactFileInputSchema>;

export interface ContactFile {
  id: string;
  label: string;
  date: string;
  filename: string;
  size: number;
}

/** Unterlagen eines Kontakts, die mit dem jüngsten Datum zuerst */
export async function listContactFiles(contactId: string): Promise<ContactFile[]> {
  return db
    .select({
      id: f.id,
      label: f.label,
      date: f.date,
      filename: f.filename,
      size: f.size,
    })
    .from(f)
    .where(eq(f.contactId, contactId))
    .orderBy(desc(f.date), desc(f.createdAt), desc(f.id));
}

export async function loadContactFile(id: string): Promise<{ bytes: Uint8Array; filename: string; mimeType: string } | null> {
  const [file] = await db.select({ filename: f.filename, mimeType: f.mimeType, sha256: f.sha256 }).from(f).where(eq(f.id, id));
  return file ? { bytes: await loadFile(file.sha256), filename: file.filename, mimeType: file.mimeType } : null;
}

export async function addContactFile(actor: string, contactId: string, input: ContactFileInput, file: HochgeladeneDatei): Promise<string> {
  const values = contactFileInputSchema.parse(input);
  const checked = pdfOderBildPruefen(file, {
    art: "Unterlage",
    typen: ["pdf", "jpeg", "png", "webp", "heic"],
    fehler: (meldung) => new ContactFileError(meldung),
  });
  return withActor(actor, async (tx) => {
    // Wartet auf ein laufendes Löschen des Kontakts (#3830) und auf ein gleichzeitiges Hochladen am selben Kontakt
    await lockContacts(tx, [contactId]);
    const [contact] = await tx.select({ id: schema.contacts.id }).from(schema.contacts).where(eq(schema.contacts.id, contactId));
    if (!contact) throw new ContactFileError("Kontakt nicht gefunden.");
    const [same] = await tx
      .select({ label: f.label })
      .from(f)
      .where(and(eq(f.contactId, contactId), eq(f.sha256, checked.sha256)));
    if (same) throw new ContactFileError(`Diese Datei liegt schon am Kontakt, als „${same.label}“.`);
    const stored = await gepruefteDateiAblegen(tx, file, checked);
    const [created] = await tx
      .insert(f)
      .values({ contactId, ...values, ...stored, createdBy: actor })
      .returning({ id: f.id });
    return created!.id;
  });
}

/** Neue Bezeichnung oder neues Datum; Unverändertes zählt nicht als Änderung. false = gibt es nicht mehr, etwa in einem anderen Tab gelöscht */
export async function updateContactFile(actor: string, id: string, input: ContactFileInput): Promise<boolean> {
  const values = contactFileInputSchema.parse(input);
  return withActor(actor, async (tx) => {
    const [file] = await tx.select({ label: f.label, date: f.date }).from(f).where(eq(f.id, id)).for("update");
    if (!file) return false;
    if (file.label !== values.label || file.date !== values.date) await tx.update(f).set(values).where(eq(f.id, id));
    return true;
  });
}

/** Löscht eine Unterlage; die Datei geht mit, solange sie sonst niemand nutzt. Bezeichnung und Dateiname bleiben im Audit-Log. false = gab es nicht mehr */
export async function deleteContactFile(actor: string, id: string): Promise<boolean> {
  const [deleted] = await withActor(actor, (tx) => tx.delete(f).where(eq(f.id, id)).returning({ sha256: f.sha256 }));
  if (!deleted) return false;
  await removeFiles([deleted.sha256]);
  return true;
}
