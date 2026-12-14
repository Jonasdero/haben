import { generatedPdf } from "./erzeugtes-pdf.ts";

/** Für Tests: das PDF einer Rechnung oder eines Angebots, wie es jede Lesestelle bekommt (Spalte, sonst Dokumentenspeicher) */
export async function pdfOf(row: { pdf: Uint8Array | null; pdfSha256: string | null }): Promise<Buffer> {
  const pdf = await generatedPdf(row.pdf, row.pdfSha256);
  if (!pdf) throw new Error("Zu dieser Zeile ist kein PDF gespeichert.");
  return pdf;
}
