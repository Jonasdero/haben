import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { isUniqueViolation } from "../../errors.ts";
import { sha256Of, storeFile } from "../../storage.ts";
import { costCentersByCode, type CostCenterCodes } from "../kostenstellen/index.ts";
import { ocrTextSpeichern } from "../textebene/index.ts";
import { melden } from "../webhooks/index.ts";
import type { DocumentInput } from "./beleg-schema.ts";
import { updateDocumentIn } from "./beleg-speichern.ts";
import { findDocumentByReference, type DocumentReference } from "./external-reference.ts";
import { vorgabePosition } from "./kostenstellen-vorgabe.ts";
import { schreibePositionen, sperreEigeneKonten, sperreKostenstellen } from "./positionen.ts";

/**
 * Beleg mit dieser Datei; nach einem Storno mit Neuerfassung (#237) der neueste, also die Neuerfassung. Belege aus einem
 * Dauerbeleg zählen nicht: Sie teilen sich den Vertrag, der als eigener Beleg hochgeladen werden darf.
 */
async function latestWithFile(tx: Tx, sha256: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: schema.documents.id })
    .from(schema.documents)
    .where(and(eq(schema.documents.sha256, sha256), isNull(schema.documents.recurringDocumentId)))
    .orderBy(desc(schema.documents.uploadedAt))
    .limit(1);
  return row?.id ?? null;
}

export interface UploadResult {
  id: string;
  /** Kein neuer Beleg: dieselbe Datei oder dieselbe externe Referenz gab es schon, id ist dieser Beleg */
  duplicate: boolean;
}

export interface UploadOptions {
  /** Nimmt Auslesung und Textebene entgegen, die nach der Antwort weiterlaufen; ohne wartet der Upload darauf */
  background?: (work: Promise<void>) => void;
  reference?: DocumentReference;
  note?: string;
  /** OCR-Text aus der REST-API (#1685); er füllt nur die Lücke, wenn die Datei selbst keinen Text hat */
  ocrText?: string;
  /** Duplikat (#1295): Diese Felder stehen am Beleg, ausgelesen wird dann nichts */
  fields?: DocumentInput;
  /** Kennungen als Vorgabe für alle betrieblichen Positionen (REST-API, #3501); nicht zusammen mit `fields` */
  kostenstellen?: Partial<CostCenterCodes>;
}

type InsertDocumentResult = { id: string; duplicate: true } | { id: string; duplicate: false; hatOcrText: boolean };

/**
 * Legt die Datei unter der Sperre bis zum Commit der Belegzeile ab, mit `fields` gleich ausgefüllt, sonst mit den
 * Kostenstellen (Kennungen) als Vorgabe an einer leeren Position (#3501).
 */
export async function insertDocument(
  actor: string,
  row: { bytes: Uint8Array; filename: string; mimeType: string; note: string; reference: DocumentReference | null; ocrText?: string },
  fields: DocumentInput | null,
  kostenstellen: Partial<CostCenterCodes> = {},
): Promise<InsertDocumentResult> {
  const { bytes, reference, ocrText, ...values } = row;
  // Vor dem Speichern: Wer dieselbe Referenz erneut schickt, hinterlässt keine zweite Datei
  const known = reference && (await findDocumentByReference(reference));
  if (known) return { id: known.id, duplicate: true };

  const mitVorgabe = Boolean(kostenstellen.kost1 || kostenstellen.kost2);
  return withActor<InsertDocumentResult>(actor, async (tx) => {
    // Geprüft, bevor die Datei gespeichert wird; ein vorhandener Beleg geht vor, auch wenn die Kostenstelle inzwischen archiviert ist
    const vorhanden = mitVorgabe ? await latestWithFile(tx, sha256Of(bytes)) : null;
    if (vorhanden) return { id: vorhanden, duplicate: true };
    const vorgabe = mitVorgabe ? await costCentersByCode(tx, kostenstellen) : {};
    const sha256 = await storeFile(bytes, tx);
    const existing = await latestWithFile(tx, sha256);
    if (existing) return { id: existing, duplicate: true };
    // Das Anlegen schreibt ins Audit-Log; die eigenen Konten der Positionen deshalb vorher sperren (sperreEigeneKonten)
    if (fields) {
      await sperreEigeneKonten(tx, fields.positions ?? []);
      await sperreKostenstellen(tx, fields.positions ?? []);
    }
    const [created] = await tx
      .insert(schema.documents)
      .values({ ...values, sha256, size: bytes.byteLength, ...reference })
      // Eindeutig ist die Datei nur außerhalb der Neuerfassungen und Dauerbelege (documents_sha256)
      .onConflictDoNothing({
        target: schema.documents.sha256,
        where: sql`${schema.documents.replacesDocumentId} is null and ${schema.documents.recurringDocumentId} is null`,
      })
      .returning({ id: schema.documents.id });
    if (!created) return { id: (await latestWithFile(tx, sha256))!, duplicate: true };
    const hatOcrText = ocrText ? await ocrTextSpeichern(tx, created.id, ocrText) : false;
    if (fields) await updateDocumentIn(tx, created.id, fields);
    else if (mitVorgabe) await schreibePositionen(tx, created.id, vorgabePosition(vorgabe));
    await melden(tx, "beleg.hochgeladen", created.id);
    return { id: created.id, duplicate: false, hatOcrText };
  }).catch(async (error: unknown) => {
    // Gleichzeitig mit derselben Referenz angelegt: der andere Beleg gilt. Eine dritte Anfrage könnte die eigene Datei gerade nutzen.
    const winner = reference && isUniqueViolation(error, "documents_external_ref") ? await findDocumentByReference(reference) : null;
    if (!winner) throw error;
    return { id: winner.id, duplicate: true };
  });
}
