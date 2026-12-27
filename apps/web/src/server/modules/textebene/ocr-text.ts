import { and, eq } from "drizzle-orm";
import { db, schema, type Tx } from "../../db/index.ts";

/*
 * OCR-Text, den ein Dokumentenarchiv beim Beleg-Upload über die API mitschickt (#1685). Er kommt von außen, nicht aus der
 * Datei; die eigene Herkunft hält ihn von der Textebene getrennt.
 */

/** Herkunft in `file_texts.source` */
export const HERKUNFT_API_OCR = "api-ocr";

/** Legt den Text zum neuen Beleg ab, in derselben Transaktion: Die Auslesung danach findet ihn sicher vor. */
export async function ocrTextSpeichern(tx: Tx, documentId: string, ocrText: string): Promise<boolean> {
  // PostgreSQL speichert kein NUL in text
  const text = ocrText.replaceAll("\0", "").trim();
  if (!text) return false;
  await tx.insert(schema.fileTexts).values({ documentId, source: HERKUNFT_API_OCR, text });
  return true;
}

/** Mitgeschickter Text zu einer Datei; über ihren Hash, damit ihn auch die Neuerfassung nach einem Storno bekommt */
export async function ocrTextZuDatei(sha256: string): Promise<string | null> {
  const [row] = await db
    .select({ text: schema.fileTexts.text })
    .from(schema.fileTexts)
    .innerJoin(schema.documents, eq(schema.documents.id, schema.fileTexts.documentId))
    .where(and(eq(schema.documents.sha256, sha256), eq(schema.fileTexts.source, HERKUNFT_API_OCR)))
    .limit(1);
  return row?.text ?? null;
}
