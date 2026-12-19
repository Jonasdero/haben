import { formatEuro } from "@haben/core";
import { DatevParseError, isDatevFile, otherDatevExportName, parseDatevBuchungsstapel, type DatevBooking, type DatevHeader } from "@haben/import";
import { asc, inArray, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { sha256Of, sniff, storeFile } from "../../storage.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { datevStackOverlap } from "./datev-abgleich.ts";
import { stapelJahr } from "./jahr.ts";

/*
 * Ablegen im Archiv: Eine Datei wird erst gelesen (prepareArchiveFile), dann gegen Archiv und Upload geprüft
 * (archiveProblems) und zuletzt mit allen Dateien desselben Uploads in einer Transaktion abgelegt (addArchiveFiles).
 * So übernimmt Haben einen Upload ganz oder gar nicht (#2593).
 */

export const MAX_ARCHIVE_SIZE = 100 * 1024 * 1024;

export const ARCHIVE_KINDS = {
  datev: "DATEV-Buchungsstapel",
  idea: "IDEA-Export",
  elster: "ELSTER-Protokoll",
  kontoauszug: "Kontoauszug",
  storebericht: "Finanzbericht eines App-Stores",
  sonstiges: "Sonstiges",
} as const;

export type ArchiveKind = keyof typeof ARCHIVE_KINDS;

export class ArchiveError extends UserError {}

/** Rückmeldung je Datei von „Ins Archiv legen“; `notice` ist ein Hinweis ohne Fehler, etwa Jahre ohne Buchungen */
export type ArchiveUploadResult = { filename: string; bookings?: number; warnings?: string[]; notice?: string; error?: string };

/** Notiz an den Originaldateien des BuchhaltungsButler-Imports */
export const BB_ORIGINAL_NOTE = "BuchhaltungsButler-Originalexport";

const EXTENSION_TYPES: Record<string, string> = {
  csv: "text/csv",
  txt: "text/plain",
  zip: "application/zip",
  xml: "application/xml",
  json: "application/json",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function mimeTypeOf(bytes: Uint8Array, filename: string): string {
  const sniffed = sniff(bytes);
  if (sniffed) return sniffed.mimeType;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "application/zip";
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return "application/gzip";
  const extension = filename.toLowerCase().split(".").pop() ?? "";
  return EXTENSION_TYPES[extension] ?? "application/octet-stream";
}

/** Eine gelesene Datei, bereit zum Ablegen; `meta` nur beim Buchungsstapel */
export interface ArchiveItem {
  /** Die Bytes, oder woher sie beim Ablegen kommen: eine Datei aus dem Formular (formDateien), die das Ablegen erneut liest */
  bytes: Uint8Array | Pick<Blob, "arrayBuffer">;
  size: number;
  mimeType: string;
  filename: string;
  kind: ArchiveKind;
  year: number;
  note: string;
  sha256: string;
  meta: { header: DatevHeader; dateFrom: string; dateTo: string; bookings: number; warnings: string[] } | null;
  bookings: DatevBooking[];
  warnings: string[];
}

/** Eine Datei zum Ablegen; ohne Jahr gilt bei einem Buchungsstapel das Jahr aus seinem Kopf (stapelJahr) */
export interface ArchiveFileInput {
  bytes: Uint8Array;
  filename: string;
  kind: ArchiveKind;
  year: number | null;
  note?: string;
  /** Beginnmonat des Wirtschaftsjahres der Firma (ohne Angabe Januar) */
  beginnMonat?: number;
}

/**
 * Liest eine Datei, ohne etwas abzulegen. Ein DATEV-Buchungsstapel wird zeilenweise gelesen; andere DATEV-Exporte
 * (Formatkategorie nicht 21) liegen unter der gewählten Art, statt „DATEV-Buchungsstapel“ unter Sonstiges.
 */
export function prepareArchiveFile(file: ArchiveFileInput, maxBytes = MAX_ARCHIVE_SIZE): ArchiveItem {
  if (file.bytes.byteLength === 0) throw new ArchiveError(`${file.filename}: Datei ist leer.`);
  if (file.bytes.byteLength > maxBytes) throw new ArchiveError(`${file.filename}: größer als ${Math.floor(maxBytes / 1024 / 1024)} MB.`);
  let kind = file.kind;
  let year = file.year;
  let meta: ArchiveItem["meta"] = null;
  let bookings: DatevBooking[] = [];
  let warnings: string[] = [];

  // Nur der Buchungsstapel wird zeilenweise gelesen; andere DATEV-Exporte bleiben reine Originale
  const otherExport = otherDatevExportName(file.bytes);
  if (otherExport && kind === "datev") {
    kind = "sonstiges";
    warnings = [`Das ist ein DATEV-Export „${otherExport}“, kein Buchungsstapel. Abgelegt als ${ARCHIVE_KINDS.sonstiges}.`];
  } else if (!otherExport && isDatevFile(file.bytes)) {
    kind = "datev";
  }

  if (kind === "datev") {
    let stack: ReturnType<typeof parseDatevBuchungsstapel>;
    try {
      stack = parseDatevBuchungsstapel(file.bytes);
    } catch (error) {
      if (error instanceof DatevParseError) throw new ArchiveError(`${file.filename}: ${error.message}`);
      throw error;
    }
    bookings = stack.bookings;
    warnings = stack.warnings;
    if (bookings.length === 0) throw new ArchiveError(`${file.filename}: Der Buchungsstapel enthält keine Buchungen.`);
    const dates = bookings.map((b) => b.date).sort();
    year ??= stapelJahr(stack.header.fiscalYearStart, file.beginnMonat ?? 1);
    meta = { header: stack.header, dateFrom: dates[0]!, dateTo: dates[dates.length - 1]!, bookings: bookings.length, warnings };
  }

  // Ohne Jahr zählt die Datei weder im Abgleich noch im Jahresexport
  if (year === null) throw new ArchiveError(`${file.filename}: Bitte das Geschäftsjahr angeben.`);
  return {
    bytes: file.bytes,
    size: file.bytes.byteLength,
    mimeType: mimeTypeOf(file.bytes, file.filename),
    filename: file.filename,
    kind,
    year,
    note: file.note ?? "",
    sha256: sha256Of(file.bytes),
    meta,
    bookings,
    warnings,
  };
}

/**
 * Storno per Generalumkehr: „G“ oder „1“ in „Generalumkehr“ bzw. „Generalumkehr (GU)“ (DATEV-Format, Buchungsstapel,
 * Feld 118: https://developer.datev.de/de/file-formats/details/datev-format/format-description/booking-batch). Das ist
 * die Gegenbuchung, nicht dieselbe Buchung.
 */
const generalReversal = (b: DatevBooking) =>
  Object.entries(b.raw).some(([title, value]) => {
    if (!title.startsWith("Generalumkehr")) return false;
    const v = value.trim().toUpperCase();
    return v === "1" || v === "G";
  });

/**
 * Felder, in denen zwei Buchungen übereinstimmen müssen, um dieselbe zu sein. Auch Kostenstellen und EU-Angaben: Eine
 * festgeschriebene Buchung, in der nur sie falsch sind, storniert die Kanzlei per Generalumkehr und bucht sie neu.
 */
const sameFields = (b: DatevBooking) =>
  [
    b.date,
    b.amount,
    b.side,
    b.currency,
    b.account,
    b.contraAccount,
    b.buKey,
    b.voucherField1,
    b.voucherField2,
    b.text,
    b.costCenter1,
    b.costCenter2,
    b.euVatId,
    b.euTaxRate ?? "",
  ].join("\u0000");

/** Ein Storno per Generalumkehr ist nie dieselbe Buchung wie eine ohne, auch wenn die Felder gleich sind */
const bookingKey = (b: DatevBooking) => (generalReversal(b) ? `${sameFields(b)}\u0000GU` : sameFields(b));

/**
 * Je stornierte Buchung, wie oft der Upload sie per Generalumkehr storniert. Der Storno steht in der Datei mit den
 * Feldern der stornierten Buchung und getauschtem Soll/Haben: So exportiert die Kanzlei aus DATEV, und so summiert
 * datevSalden ihn gegen das Original. Jeder Storno erklärt ein weiteres Vorkommen der Buchung in einem anderen Stapel:
 * Dann war der Beleg doppelt gebucht. Ein zweimal exportierter Zeitraum brächte auch den Storno zweimal und fällt daran
 * auf.
 */
function reversalsIn(items: readonly ArchiveItem[]): Map<string, number> {
  const reversals = new Map<string, number>();
  for (const item of items) {
    for (const booking of item.bookings) {
      if (!generalReversal(booking)) continue;
      const key = sameFields({ ...booking, side: booking.side === "S" ? "H" : "S" });
      reversals.set(key, (reversals.get(key) ?? 0) + 1);
    }
  }
  return reversals;
}

/**
 * Was gegen das Ablegen spricht, je Datei in derselben Reihenfolge; null heißt ablegbar. Gegen das Archiv: dieselbe
 * Datei und, beim Buchungsstapel, ein überschneidender Zeitraum. Innerhalb des Uploads: dieselbe Datei zweimal und
 * dieselbe Buchung in zwei Stapeln, etwa ein Monat, der zweimal exportiert wurde, außer ein Storno per Generalumkehr im
 * Upload erklärt sie (reversalsIn). Überschneiden dürfen sich die Stapel
 * eines Uploads: Die Kanzlei liefert ein Jahr als viele Stapel mit nachgebuchten Belegen früherer Monate.
 */
export async function archiveProblems(q: Db | Tx, items: readonly ArchiveItem[]): Promise<(string | null)[]> {
  if (items.length === 0) return [];
  const hashes = items.map((i) => i.sha256);
  const stored = await q
    .select({ sha256: schema.archiveFiles.sha256, filename: schema.archiveFiles.filename })
    .from(schema.archiveFiles)
    .where(inArray(schema.archiveFiles.sha256, hashes));
  const known = new Map(stored.map((r) => [r.sha256, r.filename]));
  const files = new Map<string, string>();
  // Je Buchung die erste Fundstelle; die Datei zählt nach ihrer Stelle im Upload, denn aus Ordnern einer ZIP können zwei
  // verschiedene Stapel denselben Namen tragen
  const rows = new Map<string, { file: number; filename: string; row: number }>();
  const reversals = reversalsIn(items);
  const problems: (string | null)[] = [];
  for (const [file, item] of items.entries()) {
    const archived = known.get(item.sha256);
    const twice = files.get(item.sha256);
    if (!twice) files.set(item.sha256, item.filename);
    let problem = archived
      ? `${item.filename}: liegt schon im Archiv (als ${archived}).`
      : twice
        ? `${item.filename}: dieselbe Datei wie ${twice} in diesem Upload.`
        : item.meta
          ? await datevOverlap(q, item.filename, item.meta.dateFrom, item.meta.dateTo)
          : null;
    for (const booking of item.bookings) {
      const key = bookingKey(booking);
      const first = rows.get(key);
      if (!first) rows.set(key, { file, filename: item.filename, row: booking.row });
      else if (first.file !== file && !problem) {
        const open = reversals.get(key) ?? 0;
        if (open > 0) reversals.set(key, open - 1);
        else
          problem = `${item.filename}: Zeile ${booking.row} ist dieselbe Buchung wie Zeile ${first.row} in ${first.filename} (${formatDate(booking.date)}, ${formatEuro(booking.amount)}, „${booking.text}“). Ist derselbe Zeitraum zweimal exportiert?`;
      }
    }
    problems.push(problem);
  }
  return problems;
}

/** Zeiträume der schon übernommenen Stapel vergleichen, nicht nur einzelne Buchungstage; die Meldung oder null */
async function datevOverlap(q: Db | Tx, filename: string, from: string, to: string): Promise<string | null> {
  const fileFrom = sql<string>`${schema.archiveFiles.meta} ->> 'dateFrom'`;
  const [overlap] = await q
    .select({ filename: schema.archiveFiles.filename, from: fileFrom, to: sql<string>`${schema.archiveFiles.meta} ->> 'dateTo'` })
    .from(schema.archiveFiles)
    .where(datevStackOverlap(from, to))
    // Stets der früheste, damit die Meldung bei mehreren Treffern dieselbe ist
    .orderBy(fileFrom, asc(schema.archiveFiles.filename))
    .limit(1);
  return overlap
    ? `${filename}: Der Zeitraum ${from} bis ${to} überschneidet sich mit ${overlap.filename} (${overlap.from} bis ${overlap.to}). Jeder Zeitraum darf nur einmal übernommen werden.`
    : null;
}

export async function assertNoDatevOverlap(q: Db | Tx, filename: string, from: string, to: string): Promise<void> {
  const problem = await datevOverlap(q, filename, from, to);
  if (problem) throw new ArchiveError(problem);
}

async function insertArchiveFile(tx: Tx, item: ArchiveItem): Promise<string> {
  const [row] = await tx
    .insert(schema.archiveFiles)
    .values({
      kind: item.kind,
      year: item.year,
      filename: item.filename.slice(0, 200),
      sha256: item.sha256,
      mimeType: item.mimeType,
      size: item.size,
      note: item.note.slice(0, 500),
      meta: item.meta,
    })
    .returning({ id: schema.archiveFiles.id });
  const fileId = row!.id;
  // In Blöcken, damit große Stapel die Parametergrenze von Postgres nicht reißen
  for (let i = 0; i < item.bookings.length; i += 1000) {
    await tx.insert(schema.datevBookings).values(
      item.bookings.slice(i, i + 1000).map((b) => ({
        fileId,
        row: b.row,
        date: b.date,
        amount: b.amount,
        side: b.side,
        currency: b.currency,
        account: b.account,
        contraAccount: b.contraAccount,
        buKey: b.buKey,
        voucherField1: b.voucherField1,
        voucherField2: b.voucherField2,
        text: b.text,
        documentLink: b.documentLink,
        raw: b.raw,
      })),
    );
  }
  return fileId;
}

/** Legt die Dateien eines Uploads in einer Transaktion ab; wirft ArchiveError, wenn eine nicht (mehr) ablegbar ist */
export async function addArchiveFiles(actor: string, items: readonly ArchiveItem[]): Promise<string[]> {
  return withActor(actor, async (tx) => {
    for (const item of items) {
      const bytes = item.bytes instanceof Uint8Array ? item.bytes : new Uint8Array(await item.bytes.arrayBuffer());
      if ((await storeFile(bytes, tx)) !== item.sha256)
        throw new ArchiveError(`${item.filename}: Die Datei hat sich nach dem Prüfen verändert. Bitte erneut hochladen.`);
    }
    // Zwei gleichzeitige Uploads sähen sonst beide noch keinen Stapel und würden beide übernommen
    if (items.some((i) => i.meta)) await tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.archive.datev'))`);
    const problem = (await archiveProblems(tx, items)).find((p) => p !== null);
    if (problem) throw new ArchiveError(problem);
    const ids: string[] = [];
    for (const item of items) ids.push(await insertArchiveFile(tx, item));
    return ids;
  });
}

/** Legt eine Originaldatei unverändert ins Archiv, ein Buchungsstapel wird zusätzlich zeilenweise übernommen */
export async function addArchiveFile(
  actor: string,
  file: ArchiveFileInput,
  maxBytes = MAX_ARCHIVE_SIZE,
): Promise<{ id: string; year: number; bookings: number; warnings: string[] }> {
  const item = prepareArchiveFile({ beginnMonat: (await loadCompany()).wirtschaftsjahrBeginn, ...file }, maxBytes);
  const [problem] = await archiveProblems(db, [item]);
  if (problem) throw new ArchiveError(problem);
  const [id] = await addArchiveFiles(actor, [item]);
  return { id: id!, year: item.year, bookings: item.bookings.length, warnings: item.warnings };
}
