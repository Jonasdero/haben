import { billableMinutes, formatEuro, formatQuantity, type InvoicedHours, timesheetMismatches } from "@haben/core";
import { type InvoiceDocument, type Letterhead, type TimesheetEntry, timesheetPdf } from "@haben/dokumente";
import { asc, eq } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { MAX_INVOICE_ATTACHMENTS } from "./attachment-limit.ts";
import { attachStoredToInvoice, listInvoiceAttachments, storeAttachmentFile } from "./attachments.ts";

/*
 * Stundennachweis als Anhang (#417, Teil 3): Eine Rechnung mit Leistungseinträgen (aus „Abrechnen“) bekommt beim
 * Festschreiben das PDF der abrechenbaren Einträge als Anhang (invoice_attachments). Damit ist er mit der Rechnung
 * gesperrt und im Jahresarchiv; ob er mitgeht, wählt man beim Versand wie bei jedem Anhang. Mit „Anhänge in die
 * E-Rechnung“ steht er mit den übrigen Anhängen auch im XML (BG-24, e-rechnung-unterlagen.ts, #1279). Einen Schalter am
 * Kontakt gibt es nicht (Tristan in #417, 16.11.2026). Die Einträge liest das Modul selbst wie leistungen-kunde.ts, um
 * die Modulgrenze zu leistungen nicht umzukehren.
 */

/**
 * Abrechenbare Einträge einer Rechnung, nach Arbeitstag und Beginn. lock beim Festschreiben: Bis dahin ändert niemand einen
 * Eintrag, danach sperrt sie haben_reject_billed_service_entry. Auch für den Nachweis zum Entwurf (draft-pdf.ts).
 */
export async function timesheetEntries(q: Db | Tx, invoiceId: string, lock = false): Promise<TimesheetEntry[]> {
  const query = q
    .select({
      workedOn: schema.serviceEntries.workedOn,
      startMinute: schema.serviceEntries.startMinute,
      endMinute: schema.serviceEntries.endMinute,
      minutes: schema.serviceEntries.minutes,
      billableMinutes: schema.serviceEntries.billableMinutes,
      nonBillable: schema.serviceEntries.nonBillable,
      description: schema.serviceEntries.description,
      project: schema.serviceEntries.project,
      hourlyRateCents: schema.serviceEntries.hourlyRateCents,
      articleId: schema.serviceEntries.articleId,
      billedRateCents: schema.serviceEntries.billedRateCents,
      billedDescription: schema.serviceEntries.billedDescription,
    })
    .from(schema.serviceEntries)
    .where(eq(schema.serviceEntries.invoiceId, invoiceId))
    .orderBy(asc(schema.serviceEntries.workedOn), asc(schema.serviceEntries.startMinute), asc(schema.serviceEntries.createdAt));
  // Nicht abrechenbare Einträge rechnet „Abrechnen“ nie ab; Dauer ist die abrechenbare, wie in den Positionen
  const rows = await (lock ? query.for("update") : query);
  return rows.map((e) => ({
    workedOn: e.workedOn,
    startMinute: e.startMinute,
    endMinute: e.endMinute,
    minutes: billableMinutes(e),
    description: e.description,
    project: e.project,
    // Ein Eintrag mit Artikel hat keinen eigenen Satz (#2920): es gilt der beim Abrechnen
    hourlyRateCents: e.billedRateCents ?? e.hourlyRateCents,
    position: e.billedDescription,
    articleId: e.articleId,
  }));
}

/**
 * Vor dem Festschreiben: Der Nachweis darf der Rechnung nicht widersprechen. Einträge auf einem Entwurf lassen sich nicht
 * ändern, die Positionen schon; je Stundensatz stimmen die Stunden mit den Positionen überein (timesheetMismatches). Und
 * neben den Anhängen von Hand muss Platz für ihn sein. Ohne Einträge nichts.
 */
export async function timesheetIssues(q: Db | Tx, invoiceId: string, lines: readonly InvoicedHours[]): Promise<string[]> {
  const entries = await timesheetEntries(q, invoiceId);
  if (entries.length === 0) return [];
  const fix = "Positionen an die Leistungen angleichen oder den Entwurf löschen und neu abrechnen";
  const billed = entries.map((e) => ({ minutes: e.minutes, hourlyRateCents: e.hourlyRateCents, articleId: e.articleId, billedDescription: e.position }));
  const issues = timesheetMismatches(billed, lines).map((m) => {
    const invoiced = m.invoiced === 0 ? "auf der Rechnung keine Position zu diesem Satz" : `${formatQuantity(m.invoiced)} Std. auf der Rechnung`;
    const at = m.description === undefined ? formatEuro(m.rateCents) : `${formatEuro(m.rateCents)} („${m.description}“)`;
    return `Stundennachweis passt nicht zu den Positionen: ${formatQuantity(m.entries)} Std. zu ${at} in den Leistungen, ${invoiced} (${fix})`;
  });
  if ((await listInvoiceAttachments(invoiceId, q)).length >= MAX_INVOICE_ATTACHMENTS) {
    issues.push(`Für den Stundennachweis ist kein Platz: höchstens ${MAX_INVOICE_ATTACHMENTS} Anhänge je Rechnung, einen davon entfernen`);
  }
  return issues;
}

/**
 * Beim Festschreiben, vor dem ersten Schreiben (wie PDF und XML der Rechnung, finalizeDraft): das PDF des Nachweises mit
 * Nummer, Datum, Sprache und Parteien der Rechnung; ohne Einträge keins.
 */
export async function renderTimesheet(
  tx: Tx,
  invoiceId: string,
  doc: InvoiceDocument,
  letterhead: Letterhead,
): Promise<{ filename: string; pdf: Uint8Array } | null> {
  const entries = await timesheetEntries(tx, invoiceId, true);
  const { number, issueDate, currency, language, seller, buyer } = doc;
  const pdf = timesheetPdf({ ...letterhead, number, issueDate, currency, ...(language ? { language } : {}), seller, buyer, entries });
  return pdf;
}

type StoredTimesheet = { filename: string; sha256: string; size: number };

/**
 * Legt das PDF des Nachweises im Dateispeicher ab, noch vor dem ersten Schreiben mit Audit-Eintrag: Das Schreiben der
 * Datei samt fsync hält so die Hash-Kette nicht auf, wie beim Rendern (finalizeDraft). Die Sperre auf den Hash hält bis
 * zum Ende der Transaktion; scheitert sie, bleibt die Datei unter ihrem Hash liegen, ohne Schaden (add in
 * attachment-store.ts).
 */
export async function storeTimesheet(tx: Tx, nachweis: { filename: string; pdf: Uint8Array } | null): Promise<StoredTimesheet | null> {
  if (!nachweis) return null;
  return storeAttachmentFile(tx, { filename: nachweis.filename, bytes: Buffer.from(nachweis.pdf) });
}

/**
 * Hängt den abgelegten Nachweis an, in der Transaktion des Festschreibens und vor dem Statuswechsel: Danach lehnt die
 * Datenbank neue Anhänge ab (invoice_attachments_locked). Eine Korrektur hat keine eigenen Einträge (sie bleiben an der
 * Rechnung) und übernimmt deren Nachweis mit den übrigen Anhängen (copyInvoiceAttachments).
 */
export async function attachTimesheet(tx: Tx, invoiceId: string, stored: StoredTimesheet | null): Promise<void> {
  if (stored) await attachStoredToInvoice(tx, invoiceId, [stored]);
}
