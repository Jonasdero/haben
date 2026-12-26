import {
  bareinnahmeAnteil,
  bareinnahmeText,
  cashBookContraAccounts,
  cashBookEvidence,
  cashBookRateText,
  cashEntryLabel,
  germanDay,
  kalenderjahrZeitraum,
  recordedTaxShares,
  takesCashFiles,
  type CashBookReportEntry,
  type CashBookTax,
  type Cents,
  type InvoiceTotals,
  wirtschaftsjahrZu,
  type WirtschaftsjahrEinstellung,
  type Zeitraum,
  zeitraumImDateinamen,
} from "@haben/core";
import { buildCashBookPdf, companyFilename } from "@haben/dokumente";
import { asc, between, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "../../db/index.ts";
import { openingCash } from "../buchhaltung/index.ts";
import { invoiceTotalsById, mixNachVerrechnungen } from "../rechnungen/index.ts";
import { cashEntryFiles } from "./cash-files.ts";
import { gbrPartnerDerBuchung, loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";

/*
 * Kassenbuch lesen: die Zeilen eines Zeitraums für Seite, CSV und PDF (#3363). Geschrieben wird in cash.ts, cash-invoice.ts
 * und cash-income.ts.
 */

/** Kassenbuch eines Kalenderjahres (Jahresarchiv) oder Zeitraums mit Anfangsbestand und Bestand nach jeder Zeile */
export async function cashBook(periode: number | Zeitraum) {
  // Kalenderjahr: Jahresarchiv (archiv/jahr.ts); die Seite gibt den Zeitraum im Wirtschaftsjahr vor (lib/kasse-auswahl.ts)
  const zeitraum = typeof periode === "number" ? kalenderjahrZeitraum(periode) : periode;
  const rows = await cashRows();
  // Eröffnungsbestand aus dem Journal (Eröffnung am ersten Tag des Wirtschaftsjahres) gehört zum Anfangsbestand seines Zeitraums
  const openings = await openingCash();
  const openingUntil = (date: string) => openings.filter((o) => o.date <= date).reduce((s, o) => s + o.amount, 0);
  const opening = rows.filter((r) => r.date < zeitraum.von).reduce((s, r) => s + r.amount, 0) + openingUntil(zeitraum.von);
  const reversed = new Set(rows.flatMap((r) => (r.reversesId ? [r.reversesId] : [])));
  const inPeriod = rows.filter((r) => r.date >= zeitraum.von && r.date <= zeitraum.bis);
  const files = await cashEntryFiles(inPeriod.map((r) => r.id));
  let balance = opening;
  const entries = inPeriod.map(({ createdAt, ...r }) => {
    balance += r.amount;
    const entry = { ...r, reversed: reversed.has(r.id) };
    return {
      ...entry,
      recordedOn: germanDay(createdAt),
      balance,
      takesFiles: takesCashFiles(entry),
      files: files.filter((file) => file.cashEntryId === r.id).map(({ id, filename }) => ({ id, filename })),
    };
  });
  const company = await loadCompany();
  const { rechtsform, kontenrahmen: companyKontenrahmen } = company;
  const kontenrahmen = (await kontenrahmenOfYear(zeitraum.von, wirtschaftsjahrEinstellung(company))) ?? companyKontenrahmen;
  const current = rows.reduce((s, r) => s + r.amount, 0) + openingUntil("9999-12-31");
  return { zeitraum, rechtsform, kontenrahmen, opening, closing: balance, current, entries };
}

/**
 * Kontenrahmen, in dem das Wirtschaftsjahr des Tages gebucht ist (#2880): je Jahr genau einer, auch wenn der Betrieb danach
 * umgestellt hat (post)
 */
export async function kontenrahmenOfYear(datum: string, einstellung: WirtschaftsjahrEinstellung) {
  const { von, bis } = wirtschaftsjahrZu(datum, einstellung);
  const { kontenrahmen, date } = schema.journalEntries;
  const [entry] = await db
    .select({ kontenrahmen })
    .from(schema.journalEntries)
    .where(between(date, von, bis))
    .limit(1);
  return entry?.kontenrahmen;
}

/** Alle Zeilen der Kasse nach Datum; der Beleg auch an der Gegenzeile, die selbst nur auf die stornierte Zeile verweist */
async function cashRows() {
  const original = alias(schema.cashEntries, "original");
  return db
    .select({
      id: schema.cashEntries.id,
      number: schema.cashEntries.number,
      date: schema.cashEntries.date,
      amount: schema.cashEntries.amount,
      kind: schema.cashEntries.kind,
      text: schema.cashEntries.text,
      documentId: schema.cashEntries.documentId,
      sourceDocumentId: schema.documents.id,
      documentNumber: schema.documents.invoiceNumber,
      invoiceId: schema.cashEntries.invoiceId,
      invoiceNumber: schema.invoices.number,
      partnerNumber: gbrPartnerDerBuchung(),
      partnerName: schema.gbrPartners.name,
      taxTreatment: schema.cashEntries.taxTreatment,
      taxRate: schema.cashEntries.taxRate,
      reversesId: schema.cashEntries.reversesId,
      createdAt: schema.cashEntries.createdAt,
      journalEntryId: schema.cashEntries.journalEntryId,
    })
    .from(schema.cashEntries)
    .leftJoin(original, eq(original.id, schema.cashEntries.reversesId))
    .leftJoin(schema.documents, eq(schema.documents.id, sql`coalesce(${schema.cashEntries.documentId}, ${original.documentId})`))
    .leftJoin(schema.invoices, eq(schema.invoices.id, schema.cashEntries.invoiceId))
    .leftJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.cashEntries.journalEntryId))
    .leftJoin(schema.gbrPartners, eq(schema.gbrPartners.id, gbrPartnerDerBuchung()))
    .orderBy(asc(schema.cashEntries.date), asc(schema.cashEntries.number));
}

type CashBook = Awaited<ReturnType<typeof cashBook>>;
type CashBookEntry = CashBook["entries"][number];

/** Die Zeilen des Berichts mit Bezeichnung, Nummer des Vorgangs und enthaltener Umsatzsteuer, in der Reihenfolge des Kassenbuchs */
async function reportEntries(book: CashBook): Promise<CashBookReportEntry[]> {
  const taxesOf = await includedTaxes(book.entries);
  const contraAccountsOf = await contraAccounts(book);
  return book.entries.map((e) => ({
    number: e.number,
    date: e.date,
    recordedOn: e.recordedOn,
    label: cashEntryLabel(e.kind, book.rechtsform),
    text: e.text,
    reference: e.invoiceNumber ?? e.documentNumber ?? "",
    amount: e.amount,
    balance: e.balance,
    contraAccounts: contraAccountsOf(e),
    taxes: taxesOf(e),
    taxNote: e.taxTreatment && e.taxTreatment !== "regulaer" ? bareinnahmeText({ behandlung: e.taxTreatment, steuersatz: 0 }) : "",
    evidence: cashBookEvidence({ takesFiles: e.takesFiles, hasEvidence: e.files.length > 0 || e.sourceDocumentId !== null || e.invoiceId !== null }),
    reversed: e.reversed,
    partner: e.partnerName ? `${e.partnerNumber} ${e.partnerName}` : "",
  }));
}

/**
 * Gegenkonten je Zeile, wie sie im Journal stehen. Eine übernommene Bewegung hat weder Beleg noch Steuersatz, ihre Steuer
 * steht nicht als Umsatzsteuer an der Zeile; dort bleibt das Steuerkonto deshalb stehen.
 */
async function contraAccounts({ entries, kontenrahmen }: CashBook): Promise<(e: CashBookEntry) => string[]> {
  const ids = entries.flatMap((e) => (e.journalEntryId ? [e.journalEntryId] : []));
  if (ids.length === 0) return () => [];
  const { entryId, account, debit, credit } = schema.journalLines;
  const lines = await db.select({ entryId, account, debit, credit }).from(schema.journalLines).where(inArray(entryId, ids));
  const byEntry = new Map<string, typeof lines>(ids.map((id) => [id, []]));
  for (const line of lines) byEntry.get(line.entryId)?.push(line);
  return (e) => cashBookContraAccounts(kontenrahmen, byEntry.get(e.journalEntryId ?? "") ?? [], e.kind === "import");
}

/**
 * Im Betrag enthaltene Umsatzsteuer je Zeile: bei der Bareinnahme ohne Rechnung aus ihrem Satz, bei der Rechnung der
 * gebuchte Anteil der Zahlung, beim Beleg seine Beträge. Schuldet man die Steuer selbst (§ 13b, Erwerb), ist sie nicht
 * im bezahlten Betrag enthalten.
 */
async function includedTaxes(entries: readonly CashBookEntry[]): Promise<(e: CashBookEntry) => CashBookTax[]> {
  const invoiceIds = [...new Set(entries.flatMap((e) => (e.invoiceId ? [e.invoiceId] : [])))];
  const documentIds = [...new Set(entries.flatMap((e) => (e.sourceDocumentId ? [e.sourceDocumentId] : [])))];
  const totals = invoiceIds.length > 0 ? await invoiceTotalsById(invoiceIds) : new Map<string, InvoiceTotals>();
  // Nach einer Verrechnung gilt der Mix des Rests, wie in Voranmeldung und Zahlungsstand
  const mixes = await mixNachVerrechnungen(totals, db);
  const shares = new Map(
    invoiceIds.length > 0
      ? (
          await db
            .select({
              id: schema.cashEntries.id,
              invoiceId: schema.cashEntries.invoiceId,
              shares: schema.cashEntries.taxShares,
              sharesInvoiceId: schema.cashEntries.taxSharesInvoiceId,
            })
            .from(schema.cashEntries)
            .where(inArray(schema.cashEntries.invoiceId, invoiceIds))
        ).map((r) => [r.id, r.sharesInvoiceId === r.invoiceId ? r.shares : null] as const)
      : [],
  );
  const documentTaxes =
    documentIds.length > 0
      ? await db
          .select({
            documentId: schema.documentAmounts.documentId,
            rate: schema.documentAmounts.taxRate,
            tax: schema.documentAmounts.tax,
            reverseCharge: schema.documents.reverseCharge,
          })
          .from(schema.documentAmounts)
          .innerJoin(schema.documents, eq(schema.documents.id, schema.documentAmounts.documentId))
          .where(inArray(schema.documentAmounts.documentId, documentIds))
      : [];
  return (e) => {
    const taxes = (): CashBookTax[] => {
      if (e.taxTreatment && e.taxRate !== null) {
        return [{ rate: e.taxRate, tax: bareinnahmeAnteil({ behandlung: e.taxTreatment, steuersatz: e.taxRate }, e.amount).tax }];
      }
      const total = e.invoiceId ? totals.get(e.invoiceId) : undefined;
      if (total) return recordedTaxShares(total, e.amount, shares.get(e.id), mixes.get(e.invoiceId!));
      // Der Beleg verlässt die Kasse, seine Gegenzeile kommt zurück
      const sign = e.reversesId ? 1 : -1;
      return documentTaxes.filter((t) => t.documentId === e.sourceDocumentId && !t.reverseCharge).map((t) => ({ rate: t.rate, tax: sign * t.tax }));
    };
    return taxes()
      .filter((t) => t.rate !== 0)
      .map(({ rate, tax }) => ({ rate, tax }))
      .sort((a, b) => b.rate - a.rate);
  };
}

/** Gequotetes Textfeld; beginnt es mit = + - @, wird ein ' vorangestellt, damit Excel es nicht als Formel ausführt */
const csvText = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
const csvAmount = (cents: Cents) => (cents / 100).toFixed(2).replace(".", ",");

const CSV_COLUMNS = [
  "Nr.",
  "Datum",
  "Art",
  "Text",
  "Einnahme",
  "Ausgabe",
  "Bestand",
  "Beleg-ID",
  "Storno von",
  "Rechnung",
  "Steuer",
  "Belegnummer",
  "Umsatzsteuer",
  "Gegenkonto",
  "Erfasst",
  "Beleg in Haben",
];

/** Ein Stand des Kassenbuchs, aus dem CSV und PDF entstehen */
async function loadReport(periode: number | Zeitraum) {
  const book = await cashBook(periode);
  const { name } = await loadCompany();
  return { book, firma: name.trim(), entries: await reportEntries(book) };
}
type LoadedReport = Awaited<ReturnType<typeof loadReport>>;

/** Kassenbuch als CSV (Semikolon, Dezimalkomma, UTF-8 mit BOM), wie die übrigen Exporte */
export const cashBookCsv = async (periode: number | Zeitraum): Promise<string> => reportCsv(await loadReport(periode));

function reportCsv({ book, entries }: LoadedReport): string {
  const gbr = book.rechtsform === "gbr";
  const empty = csvText("");
  const lines = [
    [...CSV_COLUMNS, ...(gbr ? ["Beteiligtennummer", "Gesellschafter"] : [])].map(csvText),
    [
      ...[empty, csvText(book.zeitraum.von), csvText("Anfangsbestand"), empty],
      ...["", "", csvAmount(book.opening)],
      ...[empty, empty, empty, empty, empty, "", empty, empty, empty, ...(gbr ? [empty, empty] : [])],
    ],
    ...book.entries.map((e, i) => {
      const { label, taxes, taxNote, contraAccounts, evidence } = entries[i]!;
      return [
        String(e.number),
        csvText(e.date),
        csvText(label),
        csvText(e.text),
        e.amount > 0 ? csvAmount(e.amount) : "",
        e.amount < 0 ? csvAmount(-e.amount) : "",
        csvAmount(e.balance),
        csvText(e.documentId ?? ""),
        csvText(e.reversesId ?? ""),
        csvText(e.invoiceNumber ?? ""),
        csvText(taxNote || taxes.map((t) => cashBookRateText(t.rate)).join(" und ")),
        csvText(e.documentNumber ?? ""),
        taxes.length > 0 ? csvAmount(taxes.reduce((sum, t) => sum + t.tax, 0)) : "",
        csvText(contraAccounts.join(" und ")),
        csvText(e.recordedOn),
        csvText(evidence === null ? "" : evidence ? "ja" : "nein"),
        ...(gbr ? [e.partnerNumber ?? "", csvText(e.partnerName ?? "")] : []),
      ];
    }),
  ];
  return `\uFEFF${lines.map((l) => l.join(";")).join("\r\n")}\r\n`;
}

function reportPdf({ book, firma, entries }: LoadedReport, today: string): Uint8Array {
  const { zeitraum, kontenrahmen, opening, closing } = book;
  return buildCashBookPdf({ firma, kontenrahmen, zeitraum, stand: today, opening, closing, entries });
}

/** CSV und PDF für das Jahresarchiv aus demselben Stand, auch wenn währenddessen jemand bucht */
export async function cashBookFiles(periode: number | Zeitraum, today: string): Promise<{ csv: string; pdf: () => Uint8Array }> {
  const report = await loadReport(periode);
  return { csv: reportCsv(report), pdf: () => reportPdf(report, today) };
}

export type CashBookFile = { format: "csv"; csv: string; filename: string } | { format: "pdf"; pdf: Uint8Array; filename: string };

/** Download von der Seite Kasse, der Betrieb im Namen der Datei wie bei der BWA */
export async function cashBookFile(zeitraum: Zeitraum, format: "csv" | "pdf", today: string): Promise<CashBookFile> {
  const report = await loadReport(zeitraum);
  const filename = companyFilename(`Kassenbuch-${zeitraumImDateinamen(zeitraum)}`, report.firma, format);
  if (format === "csv") return { format, csv: reportCsv(report), filename };
  return { format, pdf: reportPdf(report, today), filename };
}
