import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { MAX_DOCUMENT_SIZE, type FileProblem } from "../../grenzen.ts";
import { loadFile, sniff } from "../../storage.ts";

export { MAX_DOCUMENT_SIZE };

/** Dateiname, wie Haben ihn speichert: ohne Steuerzeichen (Postgres-Text nimmt kein NUL an, sonst scheitert der Upload), höchstens 200 Zeichen */
// biome-ignore lint/suspicious/noControlCharactersInRegex: Steuerzeichen sind hier gesucht
export const dateiname = (name: string) => name.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200);

/** Was gegen die Datei als Beleg spricht, oder null; dieselben Regeln für Upload, E-Mail und REST-API */
export function documentFileProblem(file: { bytes: Uint8Array; filename: string }): FileProblem | null {
  if (file.bytes.byteLength === 0) return { kind: "leer", message: `${file.filename}: Die Datei ist leer.` };
  if (file.bytes.byteLength > MAX_DOCUMENT_SIZE) return { kind: "zu_gross", message: `${file.filename}: größer als 20 MB.` };
  if (!sniff(file.bytes)) return { kind: "format", message: `${file.filename}: Erlaubt sind PDF, JPEG, PNG, WebP, HEIC und E-Rechnungs-XML.` };
  return null;
}

/**
 * Datei eines Belegs, wie sie hochgeladen wurde; null, wenn es den Beleg nicht gibt. Fehlt sie im Speicher oder passt sie
 * nicht zu ihrem SHA-256, wirft es. Liest nur: getDocument gäbe eine unterbrochene Auslesung wieder frei.
 */
export async function loadDocumentFile(id: string): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const [doc] = await db
    .select({ sha256: schema.documents.sha256, filename: schema.documents.filename })
    .from(schema.documents)
    .where(eq(schema.documents.id, id));
  return doc ? { bytes: await loadFile(doc.sha256), filename: doc.filename } : null;
}
