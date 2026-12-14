import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { stornoUndErsatz } from "../rechnungen/index.ts";
import { csv, type CsvValue } from "./csv.ts";
import { safeName, uniquePath } from "./export-paths.ts";
import type { ArchiveFile } from "./export-zip.ts";
import { archivePdf } from "./export-erzeugte-pdf.ts";

/**
 * Festgeschriebene Lieferscheine des Jahres (#2479) als gespeichertes PDF, dazu eine Übersicht wie bei den
 * Auftragsbestätigungen. Storno und Ersatz stehen als Spalten daneben (#2711).
 */
export async function* deliveryNoteFiles(year: number, problems: string[]): AsyncGenerator<ArchiveFile> {
  const table = schema.deliveryNotes;
  const notes = await db
    .select({ id: table.id, number: table.number, issueDate: table.issueDate, document: table.document })
    .from(table)
    .where(eq(table.numberYear, year))
    .orderBy(asc(table.issueDate), asc(table.numberCounter));
  if (!notes.length) return;

  const { cancelled, replacedBy } = await stornoUndErsatz(notes.map((note) => note.id));

  const paths = new Set<string>();
  const rows: CsvValue[][] = [];
  const folder = "lieferscheine";
  for (const { id, number, issueDate, document } of notes) {
    const [row] = await db.select({ pdf: table.pdf, sha256: table.pdfSha256 }).from(table).where(eq(table.id, id));
    const pdf = await archivePdf(row, `Lieferschein ${number}`, problems);
    const path = pdf ? uniquePath(paths, `${folder}/${safeName(number, 60)}.pdf`) : "";
    if (pdf) yield { path, content: pdf, compress: false };
    rows.push([
      number,
      issueDate,
      document.deliveryDate,
      document.buyer.name,
      document.reference?.number ?? null,
      cancelled(id),
      replacedBy(id)?.number ?? null,
      pdf ? createHash("sha256").update(pdf).digest("hex") : (row?.sha256 ?? null),
      path.slice(folder.length + 1),
      id,
    ]);
  }
  yield {
    path: `${folder}/${folder}.csv`,
    content: csv(["Nummer", "Datum", "Lieferdatum", "Kunde", "Auftragsbestätigung", "Storniert", "Ersetzt durch", "SHA-256 PDF", "Datei PDF", "ID"], rows),
    compress: true,
  };
}
