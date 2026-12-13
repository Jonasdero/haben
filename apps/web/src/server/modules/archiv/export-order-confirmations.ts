import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { csv, type CsvValue, money } from "./csv.ts";
import { safeName, uniquePath } from "./export-paths.ts";
import type { ArchiveFile } from "./export-zip.ts";

export async function* orderConfirmationFiles(year: number): AsyncGenerator<ArchiveFile> {
  const table = schema.orderConfirmations;
  const confirmations = await db
    .select({ id: table.id, number: table.number, issueDate: table.issueDate, document: table.document })
    .from(table)
    .where(eq(table.numberYear, year))
    .orderBy(asc(table.issueDate), asc(table.numberCounter));
  if (!confirmations.length) return;

  const paths = new Set<string>();
  const rows: CsvValue[][] = [];
  const folder = "auftragsbestaetigungen";
  for (const { id, number, issueDate, document } of confirmations) {
    // Je Zeile geladen wie bei Rechnungen und Angeboten, damit nicht alle PDFs eines Jahres zugleich im Speicher liegen;
    // die Zeile gibt es, denn die Tabelle ist nur anhängbar, und pdf ist Pflicht
    const [file] = await db.select({ pdf: table.pdf }).from(table).where(eq(table.id, id));
    const { pdf } = file!;
    const path = uniquePath(paths, `${folder}/${safeName(number, 60)}.pdf`);
    yield { path, content: pdf, compress: false };
    const { buyer, quoteReference, totals, currency } = document;
    rows.push([
      number,
      issueDate,
      buyer.name,
      quoteReference?.number,
      money(totals.net),
      money(totals.tax),
      money(totals.gross),
      currency ?? "EUR",
      createHash("sha256").update(pdf).digest("hex"),
      path.slice(folder.length + 1),
      id,
    ]);
  }
  yield {
    path: `${folder}/${folder}.csv`,
    content: csv(["Nummer", "Datum", "Kunde", "Angebot", "Netto", "USt", "Brutto", "Währung", "SHA-256 PDF", "Datei PDF", "ID"], rows),
    compress: true,
  };
}
