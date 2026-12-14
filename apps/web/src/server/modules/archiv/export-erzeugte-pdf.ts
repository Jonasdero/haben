import { generatedPdf } from "../../erzeugtes-pdf.ts";

/**
 * PDF eines erzeugten Dokuments für das Jahresarchiv: aus der Spalte, sonst aus dem Dokumentenspeicher (#2835). Ist die
 * Datei dort nicht lesbar (fehlt oder verändert), entsteht das Archiv ohne sie und FEHLER.txt nennt das Dokument mit
 * `label` („Rechnung RE-2026-001“), wie bei Belegen und Anhängen; null auch für eine Zeile ohne PDF.
 */
export async function archivePdf(
  row: { pdf: Uint8Array | null; sha256: string | null } | undefined,
  label: string,
  problems: string[],
): Promise<Buffer | null> {
  if (!row) return null;
  try {
    return await generatedPdf(row.pdf, row.sha256);
  } catch (error) {
    problems.push(`${label}: PDF nicht lesbar – ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
