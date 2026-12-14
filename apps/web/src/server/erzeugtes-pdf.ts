import { lockFileUse } from "./db/file-in-use.ts";
import type { Tx } from "./db/index.ts";
import { loadFile, sha256Of, storeFile } from "./storage.ts";

/**
 * Erzeugte Dokumente (Rechnung, Angebot, Auftragsbestätigung, Lieferschein, Mahnung, Lohnabrechnung) liegen seit #2835
 * im Dokumentenspeicher; die Zeile trägt nur den SHA-256. Zeilen aus der Zeit davor behalten das PDF in ihrer Spalte.
 */

/**
 * Legt das PDF ab, bevor die Zeile mit seinem SHA-256 geschrieben wird, unter der Sperre auf den Hash wie bei Anhängen
 * (storeAttachmentFile). Scheitert die Ablage, scheitert die Transaktion; scheitert die Transaktion danach, bleibt die
 * Datei ohne Verweis liegen, ohne Schaden.
 */
export async function storeGeneratedPdf(tx: Tx, pdf: Uint8Array): Promise<string> {
  const sha256 = sha256Of(pdf);
  await lockFileUse(tx, sha256);
  await storeFile(pdf);
  return sha256;
}

/** Das PDF einer Zeile: aus der Spalte, sonst aus dem Speicher (dort gegen den SHA-256 geprüft); null ohne beides */
export async function generatedPdf(pdf: Uint8Array | null, sha256: string | null): Promise<Buffer | null> {
  if (pdf) return Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength);
  return sha256 ? loadFile(sha256) : null;
}

/** Das festgeschriebene PDF als Anhang einer E-Mail; die Aufrufer laden nur Zeilen mit PDF oder SHA-256 */
export async function generatedPdfAttachment(filename: string, row: { pdf: Uint8Array | null; pdfSha256: string | null }) {
  return { filename, content: (await generatedPdf(row.pdf, row.pdfSha256))!, contentType: "application/pdf" };
}
