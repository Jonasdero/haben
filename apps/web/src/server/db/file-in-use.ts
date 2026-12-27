import { sql } from "drizzle-orm";
import type { Db, Tx } from "./index.ts";

/** Eine Spalte, deren SHA-256 auf eine Datei im Dokumentenspeicher zeigt, mit dem Dateinamen des Datensatzes */
export interface FileReference {
  table: string;
  column: string;
  nameColumn: string;
  /** Was die Datei ist, für Befunde in „Kette prüfen“ und der Wochenmail */
  label: string;
  /**
   * Spalte, in der der Inhalt bei Zeilen aus der Zeit vor der Ablage im Speicher steht (#2835). Ist sie gefüllt, gehört zum
   * SHA-256 keine Datei: Die Zeile zählt dann weder als Nutzung noch für die Vollprüfung.
   */
  inlineColumn?: string;
}

/**
 * Alle Verweise auf Dateien im Dokumentenspeicher (Ablage nach Inhalt, also derselbe SHA-256 für dieselbe Datei).
 * Vollprüfung, Aufräumen und fileInUse lesen von hier; der Test-Restore (deploy/backup/pruefen) hat eine
 * Kopie, die pruefen.test.ts vergleicht. file-in-use.test.ts vergleicht die Liste mit allen SHA-256-Spalten im Schema.
 */
export const FILE_REFERENCES: readonly FileReference[] = [
  { table: "shareholder_resolutions", column: "sha256", nameColumn: "filename", label: "Gesellschafterbeschluss-Vorlage" },
  { table: "shareholder_resolution_files", column: "sha256", nameColumn: "filename", label: "Unterschriebenes Gesellschafterprotokoll" },
  { table: "bank_statements", column: "sha256", nameColumn: "filename", label: "Kontoauszug" },
  { table: "allocation_files", column: "sha256", nameColumn: "filename", label: "Beleg einer Direktbuchung" },
  { table: "cash_entry_files", column: "sha256", nameColumn: "filename", label: "Beleg einer Kassenzeile" },
  { table: "documents", column: "sha256", nameColumn: "filename", label: "Beleg" },
  { table: "archive_files", column: "sha256", nameColumn: "filename", label: "Archivdatei" },
  { table: "lexoffice_voucher_files", column: "sha256", nameColumn: "filename", label: "Datei aus dem Umzug" },
  { table: "legacy_order_files", column: "sha256", nameColumn: "filename", label: "Auftrags-PDF aus dem Umzug" },
  { table: "legacy_dunning_files", column: "sha256", nameColumn: "filename", label: "Mahnung aus dem Umzug" },
  { table: "legacy_vat_report_files", column: "sha256", nameColumn: "filename", label: "Voranmeldung aus dem Umzug" },
  { table: "postfach_documents", column: "sha256", nameColumn: "filename", label: "Bescheid aus dem Postfach" },
  { table: "invoice_attachments", column: "sha256", nameColumn: "filename", label: "Anhang einer Rechnung" },
  { table: "invoice_post_attachments", column: "sha256", nameColumn: "filename", label: "Nachgereichter Anhang einer Rechnung" },
  { table: "quote_attachments", column: "sha256", nameColumn: "filename", label: "Anhang eines Angebots" },
  { table: "quote_default_attachments", column: "sha256", nameColumn: "filename", label: "Standardanhang der Angebote" },
  { table: "recurring_invoice_attachments", column: "sha256", nameColumn: "filename", label: "Anhang einer wiederkehrenden Rechnung" },
  { table: "vat_return_filings", column: "sha256", nameColumn: "filename", label: "Protokoll einer Voranmeldung" },
  { table: "zm_filings", column: "sha256", nameColumn: "filename", label: "Protokoll einer Zusammenfassenden Meldung" },
  { table: "sv_portal_filings", column: "protokoll_sha256", nameColumn: "protokoll_dateiname", label: "Protokoll aus dem SV-Meldeportal" },
  { table: "recurring_documents", column: "sha256", nameColumn: "filename", label: "Vertrag eines Dauerbelegs" },
  { table: "sepa_mandate_files", column: "sha256", nameColumn: "filename", label: "Lastschriftmandat" },
  { table: "contact_files", column: "sha256", nameColumn: "filename", label: "Unterlage am Kontakt" },
  { table: "fastbill_receipts", column: "sha256", nameColumn: "filename", label: "Ausgabenbeleg aus FastBill vor dem Archivieren" },
  { table: "inbox_outgoing", column: "sha256", nameColumn: "filename", label: "Ausgangsrechnung zum Übernehmen" },
  // Erzeugte Dokumente (#2835); ohne eigenen Dateinamen steht die Nummer oder das Datum im Befund
  { table: "invoices", column: "pdf_sha256", nameColumn: "number", label: "PDF einer Rechnung", inlineColumn: "pdf" },
  { table: "quotes", column: "pdf_sha256", nameColumn: "number", label: "PDF eines Angebots", inlineColumn: "pdf" },
  { table: "order_confirmations", column: "pdf_sha256", nameColumn: "number", label: "PDF einer Auftragsbestätigung", inlineColumn: "pdf" },
  { table: "delivery_notes", column: "pdf_sha256", nameColumn: "number", label: "PDF eines Lieferscheins", inlineColumn: "pdf" },
  { table: "dunnings", column: "pdf_sha256", nameColumn: "date", label: "PDF einer Mahnung", inlineColumn: "pdf" },
  { table: "payslips", column: "sha256", nameColumn: "zahltag", label: "PDF einer Lohnabrechnung", inlineColumn: "pdf" },
];

/**
 * Spalten mit einem SHA-256, zu dem keine Datei im Speicher (DOCUMENTS_DIR) gehört. Jede andere solche Spalte muss in
 * FILE_REFERENCES stehen, sonst übersieht die Vollprüfung ihre Dateien und fileInUse löscht sie womöglich (#857).
 */
export const HASHES_WITHOUT_FILE: Record<string, string> = {
  "archive_deliveries.sha256": "an ein Archiv gesendete Rechnungsdatei; PDF und XML stehen in invoices",
  "bank_imports.sha256": "Auszugsdatei wird nicht gespeichert",
  "beleg_layouts.sha256": "Typst-Quelltext steht in der Tabelle",
  "beleg_layouts.approved_sha256": "Freigabe des Quelltexts",
  "custom_fonts.sha256": "Schriftdatei steht in der Tabelle (bytea)",
  "invoices.xml_sha256": "XML steht in der Tabelle",
  "letterhead_profiles.background_sha256": "Briefpapier steht in der Tabelle (bytea, #245)",
  "letterhead_profiles.logo_sha256": "Logo steht in der Tabelle (bytea, #245)",
  "seal_contents.sha256": "Inhalt eines Siegels steht in der Tabelle (bytea, #2780)",
  "store_reports.sha256": "dieselbe Datei steht in archive_files (archive_file_id)",
};

/**
 * Vor dem Aufräumen gegen das tatsächlich installierte Schema prüfen. Der Katalog zeigt auch Spalten, für die der
 * App-Rolle ein Leserecht fehlt. Eine neue Spalte darf nicht unbemerkt Dateien zu Löschkandidaten machen.
 */
export async function fileReferencesMatchSchema(db: Db | Tx): Promise<boolean> {
  const columns = await db.execute<{ name: string }>(sql`
    select c.relname || '.' || a.attname as name
    from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'f', 'v', 'm')
      and not a.attisdropped and a.attname ilike '%sha256%'`);
  const known = new Set([...FILE_REFERENCES.map((r) => `${r.table}.${r.column}`), ...Object.keys(HASHES_WITHOUT_FILE)]);
  return columns.length === known.size && columns.every(({ name }) => known.has(name));
}

/** Die Vorschau braucht nur die Hashes, ohne Namen und Datensatznummern der Vollprüfung. */
export async function referencedHashes(db: Db): Promise<Set<string>> {
  const parts = FILE_REFERENCES.map((r) => sql`select ${sql.identifier(r.column)} as sha256 from ${sql.identifier(r.table)} where ${referencesFile(r)}`);
  const rows = await db.execute<{ sha256: string }>(sql.join(parts, sql` union all `));
  return new Set(rows.map(({ sha256 }) => sha256));
}

/** Bedingung, unter der eine Zeile auf eine Datei im Speicher verweist: Hash gesetzt und der Inhalt nicht in der Zeile */
export function referencesFile(r: FileReference) {
  const hash = sql`${sql.identifier(r.column)} is not null`;
  return r.inlineColumn ? sql`${hash} and ${sql.identifier(r.inlineColumn)} is null` : hash;
}

/** Ob ein Datensatz die Datei nutzt; gelöscht wird eine Datei erst, wenn keiner sie mehr braucht. */
export async function fileInUse(tx: Tx, sha256: string): Promise<boolean> {
  const uses = FILE_REFERENCES.map(
    (r) => sql`exists (select 1 from ${sql.identifier(r.table)} where ${sql.identifier(r.column)} = ${sha256} and ${referencesFile(r)})`,
  );
  const [use] = await tx.execute<{ used: boolean }>(sql`select ${sql.join(uses, sql` or `)} as used`);
  return Boolean(use?.used);
}

/**
 * Sperrt die Datei bis zum Ende der Transaktion für andere, die sie ablegen oder löschen. Ohne die Sperre kann ein
 * Löschen, dessen Prüfung den gerade entstehenden Datensatz noch nicht sieht, die Datei nach dessen Commit entfernen.
 */
export async function lockFileUse(tx: Tx, sha256: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`haben-datei:${sha256}`}, 0))`);
}

/**
 * Auch eine alte, verwaiste Datei kann gerade wieder hochgeladen werden. In diesem Fall belässt der Speicher die Datei
 * unverändert. Die Schonfrist alleine schützt daher nicht bis zum Commit. Ein Umzug mit Tausenden Dateien braucht dafür
 * eine gemeinsame Sperre statt Tausender Einzelsperren. Nur das Löschen sperrt exklusiv, je Datei.
 */
export async function lockFileCleanup(tx: Tx, mode: "store" | "cleanup"): Promise<void> {
  const key = sql`hashtext('haben.dateien-aufraeumen')`;
  await tx.execute(mode === "store" ? sql`select pg_advisory_xact_lock_shared(${key})` : sql`select pg_advisory_xact_lock(${key})`);
}

/** Vor jedem Löschen auf beide Arten der Ablage warten. Die nächste Abfrage braucht den Stand nach dem Warten. */
export async function lockFileRemoval(tx: Tx, sha256: string): Promise<void> {
  await lockFileUse(tx, sha256);
  await lockFileCleanup(tx, "cleanup");
}
