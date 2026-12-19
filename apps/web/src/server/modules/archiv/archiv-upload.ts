import { entpackBudget } from "@haben/import/entpack-grenze";
import {
  addArchiveFiles,
  ArchiveError,
  archiveProblems,
  prepareArchiveFile,
  type ArchiveItem,
  type ArchiveKind,
  type ArchiveUploadResult,
} from "./archive-store.ts";
import { db } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { datevZipEntries } from "./datev-zip.ts";
import { fastbillDatevResults, isFastbillDatevZip, uploadFastbillDatev } from "./fastbill-datev.ts";

type UploadOptions = { kind: ArchiveKind; year: number | null; note: string; beginnMonat?: number };

/** Eine Datei des Uploads: gelesen oder mit dem Grund, warum nicht */
type Read = { item: ArchiveItem } | { filename: string; error: string };

function read(file: Parameters<typeof prepareArchiveFile>[0]): Read {
  try {
    return { item: prepareArchiveFile(file) };
  } catch (error) {
    if (!(error instanceof ArchiveError)) throw error;
    return { filename: file.filename, error: error.message };
  }
}

/**
 * Die Stapel einer DATEV-ZIP wie einzeln hochgeladene, Jahr aus ihrem Kopf. Ein anderer DATEV-Export darin (etwa
 * Debitoren/Kreditoren) liegt als Sonstiges im Jahr aus dem Formular oder, ohne es, im Jahr der Stapel, wenn sie alle
 * in einem Jahr liegen.
 */
function readDatevZip(zipName: string, entries: NonNullable<ReturnType<typeof datevZipEntries>>, options: UploadOptions): Read[] {
  const note = options.note || `Aus ${zipName}`;
  const stacks = entries.filter((e) => e.stack).map((e) => read({ ...e, kind: "datev", year: null, note, beginnMonat: options.beginnMonat }));
  const years = new Set(stacks.flatMap((s) => ("item" in s ? [s.item.year] : [])));
  const year = options.year ?? (years.size === 1 ? [...years][0]! : null);
  return [...stacks, ...entries.filter((e) => !e.stack).map((e) => read({ ...e, kind: "datev", year, note, beginnMonat: options.beginnMonat }))];
}

/**
 * „Ins Archiv legen“ (Schritt 4 des Umzugs) mit allen Dateien eines Uploads. Ein Upload ist eine Einheit (#2593): Haben
 * legt alle Dateien zusammen ab oder keine. Die Stapel eines Uploads dürfen sich untereinander überschneiden, denn eine
 * Kanzlei liefert ein Jahr als viele Stapel mit nachgebuchten Belegen früherer Monate; gegen das Archiv gilt der Zeitraum
 * wie bisher (archiveProblems). Eine DATEV-ZIP packt Haben aus, Art und Jahr aus dem Formular gelten für ihre Stapel
 * nicht. Die ZIP aus dem DATEV-Skript für FastBill (#2027) geht ihren eigenen Weg: Ihre Stapel legt Haben je Jahr ab.
 */
export async function archiveUploads(
  actor: string,
  files: Pick<File, "name" | "size" | "arrayBuffer">[],
  formular: UploadOptions,
): Promise<ArchiveUploadResult[]> {
  const options = { ...formular, beginnMonat: (await loadCompany()).wirtschaftsjahrBeginn };
  // Alle ZIPs eines Uploads teilen sich ein Entpack-Budget (packages/import/src/entpack-grenze.ts)
  const budget = entpackBudget(files.reduce((sum, file) => sum + file.size, 0));
  const fastbill: ArchiveUploadResult[] = [];
  const reads: Read[] = [];
  for (const source of files) {
    const file = { bytes: new Uint8Array(await source.arrayBuffer()), filename: source.name };
    try {
      if (isFastbillDatevZip(file.bytes)) {
        fastbill.push(...fastbillDatevResults(file.filename, await uploadFastbillDatev(actor, file.bytes, budget)));
        continue;
      }
      const zip = datevZipEntries(file.bytes, budget);
      if (zip) reads.push(...readDatevZip(file.filename, zip, options));
      else {
        const result = read({ ...file, ...options });
        // Nur die gelesenen Buchungsdaten behalten; das Original liest das Ablegen erneut aus dem Formular (formDateien).
        if ("item" in result) result.item.bytes = source;
        reads.push(result);
      }
    } catch (error) {
      if (!(error instanceof ArchiveError)) throw error;
      reads.push({ filename: file.filename, error: error.message });
    }
  }
  const items = reads.flatMap((r) => ("item" in r ? [r.item] : []));
  const problems = await archiveProblems(db, items);
  // In der Reihenfolge der Dateien; problems gehört zu items, also zu den gelesenen
  let next = 0;
  const rejected = reads.flatMap((r) => {
    if ("error" in r) return [r];
    const problem = problems[next++];
    return problem ? [{ filename: r.item.filename, error: problem }] : [];
  });
  if (rejected.length > 0) return [...fastbill, ...rejected, ...wholeUploadNotice(rejected.length, reads.length)];
  if (items.length === 0) return fastbill;
  try {
    await addArchiveFiles(actor, items);
  } catch (error) {
    // Ein gleichzeitiger Upload kann dazwischengekommen sein; die Prüfung in der Transaktion nennt den Grund
    if (!(error instanceof ArchiveError)) throw error;
    return [...fastbill, { filename: "", error: error.message }, ...wholeUploadNotice(1, reads.length)];
  }
  return [...fastbill, ...items.map((item) => ({ filename: item.filename, bookings: item.bookings.length, warnings: item.warnings }))];
}

/** Bei mehr als einer Datei: dass auch die übrigen nicht übernommen sind */
function wholeUploadNotice(rejected: number, total: number): ArchiveUploadResult[] {
  if (total < 2) return [];
  const verb = rejected === 1 ? "wurde" : "wurden";
  return [{ filename: "", error: `Keine Datei übernommen: Haben übernimmt einen Upload nur ganz, und ${rejected} von ${total} Dateien ${verb} abgelehnt.` }];
}
