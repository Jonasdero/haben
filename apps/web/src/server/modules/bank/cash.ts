import { insertCashEntry } from "./settlement-store.ts";
import { storeCashFile } from "./cash-files.ts";
import { lockCash } from "./cash-lock.ts";
import type { BankDatei } from "./datei-pruefen.ts";
import { UserError } from "../../errors.ts";
import {
  BAREINNAHME_BEHANDLUNGEN,
  CASH_BOOKINGS,
  cashPosting,
  formatEuro,
  invoiceCashPaymentPosting,
  istSphaerenEinnahme,
  recordedTaxShares,
  reverseManualPosting,
  zeilenWieHeute,
  type CashBooking,
  type Cents,
  type Kontenrahmen,
  type PostingLine,
  inCents,
  kalenderjahr,
} from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { openBooks, openingCash, post, reverseLinesIn } from "../buchhaltung/index.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { gbrPartnerForPosting, gbrPartnerNumberSchema, versteuerungForYear } from "../stammdaten/index.ts";
import { invoiceTotalsById, lockInvoice, zeilenZurRechnung } from "../rechnungen/index.ts";
import { negatedShares } from "./settled-amounts.ts";
import { reverseWriteOffRow } from "./write-offs.ts";

/**
 * Kassenbuch: fortlaufend nummeriert, nur anhängen, Korrektur per Storno. Der Bestand darf an keinem
 * Tag negativ werden; eine Zeile, die das bewirken würde, lehnt Haben ab. Bareinnahmen auf Rechnungen: cash-invoice.ts, ohne Rechnung: cash-income.ts.
 */

export class CashError extends UserError {}

export type CashEntry = typeof schema.cashEntries.$inferSelect;

export const cashInputSchema = z.object({
  kind: z.enum(Object.keys(CASH_BOOKINGS) as [CashBooking, ...CashBooking[]]),
  date: z.iso.date(),
  /** Cent, immer positiv; die Richtung folgt aus der Art */
  amount: inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000)),
  text: z.string().trim().max(300).default(""),
  partnerNumber: gbrPartnerNumberSchema.optional(),
});

export type CashInput = z.input<typeof cashInputSchema>;

/**
 * Bewegungen der Kasse je Tag: die Zeilen des Kassenbuchs und der Kassenbestand aus einer Eröffnung (aus dem
 * DATEV-Stapel, openingCash). Die Eröffnung hat keine eigene Zeile; sie ist der Anfangsbestand.
 */
async function cashByDay(q: Db | Tx): Promise<Map<string, Cents>> {
  const rows = await q
    .select({ date: schema.cashEntries.date, sum: sql<string>`sum(${schema.cashEntries.amount})` })
    .from(schema.cashEntries)
    .groupBy(schema.cashEntries.date);
  const days = new Map(rows.map((r) => [r.date, Number(r.sum)]));
  for (const o of await openingCash(q)) days.set(o.date, (days.get(o.date) ?? 0) + o.amount);
  return days;
}

/** Bestand laut Kassenbuch über alle Zeilen, wie „Bestand heute“ auf der Seite Kasse */
export const cashBalance = async (q: Db | Tx = db): Promise<Cents> => [...(await cashByDay(q)).values()].reduce((sum, amount) => sum + amount, 0);

/**
 * Warum der Bestand mit der neuen Bewegung an einem Tag ab ihrem Datum negativ würde; null = er reicht. Ohne Sperre, auch
 * für die Vorschau „So wird gebucht“ (#1975); wer bucht, sperrt vorher das Kassenbuch.
 */
export async function kassenbestandProblem(q: Db | Tx, date: string, amount: Cents): Promise<string | null> {
  if (amount > 0) return null;
  const days = await cashByDay(q);
  days.set(date, (days.get(date) ?? 0) + amount);
  // Bestand am Ende jedes Tages, aufsteigend
  let balance = 0;
  for (const [day, sum] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    balance += sum;
    // Erster Tag ab der neuen Bewegung, an dem der Bestand unter null fiele
    if (day >= date && balance < 0) {
      const [y, m, d] = day.split("-");
      return `Der Kassenbestand würde am ${d}.${m}.${y} negativ (${formatEuro(balance)}). Erfasse vorher die Einlage oder Abhebung.`;
    }
  }
  return null;
}

async function assertNeverNegative(tx: Tx, date: string, amount: Cents) {
  const problem = await kassenbestandProblem(tx, date, amount);
  if (problem) throw new CashError(problem);
}

/**
 * Prüfung für den Storno einer Eröffnung mit Kassenbestand (reverseManualEntry): sperrt das Kassenbuch und lehnt ab,
 * wenn der Bestand ohne den Eröffnungsbestand an einem Tag negativ würde.
 */
export async function checkCashReversal(tx: Tx, date: string, amount: Cents): Promise<void> {
  await lockCash(tx);
  await assertNeverNegative(tx, date, amount);
}

export async function nextNumber(tx: Tx): Promise<number> {
  const [row] = await tx.select({ max: sql<number | null>`max(${schema.cashEntries.number})` }).from(schema.cashEntries);
  return Number(row?.max ?? 0) + 1;
}

export interface ImportedCashEntry {
  date: string;
  amount: Cents;
  text: string;
  journalEntryId: string;
}

/** Originalbewegungen nur im Nebenbuch ergänzen; keine zweite Journalbuchung oder zusätzliche Zahlungsprojektion. */
export async function addImportedCashEntries(tx: Tx, entries: ImportedCashEntry[]): Promise<void> {
  // Der Aufrufer sperrt die Kasse vor seinem ersten Audit-Eintrag; die Sperre ist mehrfach aufrufbar.
  await lockCash(tx);
  // Exportreihenfolge ist beliebig. Wie bei nativen Buchungen zählt der Tagesendbestand, also Eingänge vor Ausgängen.
  const ordered = [...entries].sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  for (const entry of ordered) {
    await insertCashEntry(tx, { ...entry, number: await nextNumber(tx), kind: "import" });
  }
  // Das ganze Paket zählt: Ein späterer Eingang kann einen schon vorhandenen späteren Ausgang decken.
  if (ordered.length > 0) await assertNeverNegative(tx, ordered[0]!.date, 0);
}

/** Zeile für einen bar bezahlten Beleg; die Buchung „an Kasse“ macht der Beleg selbst */
export async function addDocumentCashEntry(tx: Tx, doc: { id: string; date: string; gross: Cents; text: string; journalEntryId: string }): Promise<void> {
  await lockCash(tx);
  await assertNeverNegative(tx, doc.date, -doc.gross);
  await insertCashEntry(tx, {
    number: await nextNumber(tx),
    date: doc.date,
    amount: -doc.gross,
    kind: "beleg",
    text: doc.text,
    documentId: doc.id,
    journalEntryId: doc.journalEntryId,
  });
}

/**
 * Gegenzeile für einen stornierten, bar bezahlten Beleg (#237): das Geld kommt rechnerisch in die Kasse zurück. Die
 * Gegenbuchung „Kasse an …“ macht der Storno des Belegs selbst; die Zeile verweist auf die ursprüngliche.
 */
export async function reverseDocumentCashEntry(tx: Tx, input: { documentId: string; date: string; text: string; journalEntryId: string }): Promise<void> {
  await lockCash(tx);
  const [original] = await tx.select().from(schema.cashEntries).where(eq(schema.cashEntries.documentId, input.documentId));
  if (!original) throw new CashError("Zum Beleg gibt es keine Zeile im Kassenbuch.");
  // Bei einer bar erstatteten Gutschrift ist die Gegenzeile ein Ausgang; auch sie darf den Bestand nicht ins Minus bringen
  await assertNeverNegative(tx, input.date, -original.amount);
  await insertCashEntry(tx, {
    number: await nextNumber(tx),
    date: input.date,
    amount: -original.amount,
    kind: "beleg",
    text: `${input.text} (Nr. ${original.number})`,
    reversesId: original.id,
    journalEntryId: input.journalEntryId,
  });
}

async function postCash(
  tx: Tx,
  input: { id: string; date: string; amount: Cents; kind: CashBooking; text: string; partnerNumber?: number; reversesId?: string | null },
) {
  const books = await openBooks(tx);
  const { kind } = CASH_BOOKINGS[input.kind];
  const gbrMovement = books.rechtsform === "gbr" && kind === "privat";
  const gbrPartnerNumber = input.reversesId ? null : await gbrPartnerForPosting(tx, gbrMovement, input.partnerNumber);
  // Beim Storno die Zeilen der ursprünglichen Bewegung drehen: Sie stehen auf demselben Konto, sonst bliebe eine stornierte
  // Entnahme stehen und käme als Einlage noch einmal dazu (und umgekehrt)
  const lines = input.reversesId
    ? reverseManualPosting(cashPosting(kind, -input.amount, books.kontenrahmen, books.rechtsform))
    : cashPosting(kind, input.amount, books.kontenrahmen, books.rechtsform);
  return post(tx, books, {
    date: input.date,
    description: input.text,
    sourceType: "kasse",
    sourceId: input.id,
    reversesId: input.reversesId,
    gbrPartnerNumber,
    lines,
  });
}

/** Einlage, Entnahme, Abhebung von der Bank oder Einzahlung auf die Bank, auf Wunsch gleich mit ihrem Beleg (#3377) */
export async function createCashEntry(actor: string, input: CashInput, today: string, file?: BankDatei): Promise<CashEntry> {
  const parsed = cashInputSchema.parse(input);
  if (parsed.date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  const booking = CASH_BOOKINGS[parsed.kind];
  const amount = booking.sign * parsed.amount;
  const text = parsed.text || booking.label;
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    await assertNeverNegative(tx, parsed.date, amount);
    const stored = file && (await storeCashFile(tx, file));
    const id = crypto.randomUUID();
    const journalEntryId = await postCash(tx, { id, date: parsed.date, amount, kind: parsed.kind, text, partnerNumber: parsed.partnerNumber });
    const [row] = await insertCashEntry(tx, { id, number: await nextNumber(tx), date: parsed.date, amount, kind: parsed.kind, text, journalEntryId });
    if (stored) await tx.insert(schema.cashEntryFiles).values({ cashEntryId: id, ...stored });
    return row!;
  });
}

/**
 * Storno einer Zeile ohne Beleg: Gegenzeile mit heutigem Datum und Gegenbuchung. Bei einer Bareinnahme auf eine Rechnung
 * ist die Rechnung danach wieder offen (reverseBookedCashEntry).
 */
export async function reverseCashEntry(actor: string, id: string, today: string): Promise<CashEntry> {
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const [original] = await tx.select().from(schema.cashEntries).where(eq(schema.cashEntries.id, id));
    if (!original || original.reversesId) throw new CashError("Kassenbuchung nicht gefunden.");
    if (original.kind === "import")
      throw new CashError("Diese Kassenbewegung wurde mit fremden Originalbuchungen übernommen. Eine Korrektur muss zuerst mit diesen abgestimmt werden.");
    if (original.kind === "beleg") throw new CashError("Bar bezahlte Belege sind gebucht und lassen sich hier nicht stornieren.");
    const [already] = await tx.select({ id: schema.cashEntries.id }).from(schema.cashEntries).where(eq(schema.cashEntries.reversesId, id));
    if (already) throw new CashError("Die Kassenbuchung ist bereits storniert.");
    const date = today < original.date ? original.date : today;
    await assertNeverNegative(tx, date, -original.amount);
    if (original.kind === "rechnung" || original.kind === "einnahme") return reverseBookedCashEntry(tx, original, date);
    const reversalId = crypto.randomUUID();
    const text = `Storno Nr. ${original.number}: ${original.text}`;
    const journalEntryId = await postCash(tx, {
      id: reversalId,
      date,
      amount: -original.amount,
      kind: original.kind as CashBooking,
      text,
      reversesId: original.journalEntryId,
    });
    const [row] = await insertCashEntry(tx, {
      id: reversalId,
      number: await nextNumber(tx),
      date,
      amount: -original.amount,
      kind: original.kind,
      text,
      reversesId: original.id,
      journalEntryId,
    });
    return row!;
  });
}

/**
 * Zeilen einer Bareinnahme auf eine Rechnung, wie Haben sie heute bucht (bei Ist mit der Bemessungsgrundlage, #552), wenn
 * sie auf jedem Konto dasselbe ergeben; sonst wie gebucht (zeilenWieHeute). So trägt auch der Storno einer älteren Buchung
 * ohne Bemessungsgrundlage sie (#1116). Der Anteil je Satz wie in der Voranmeldung aus dem Kassenbuch (recordedTaxShares).
 */
async function cashLinesWieHeute(tx: Tx, original: CashEntry, kontenrahmen: Kontenrahmen, gebucht: PostingLine[]): Promise<PostingLine[]> {
  // Versteuerung des Kalenderjahres der Ursprungsbuchung (Umsatzsteuer)
  const year = kalenderjahr(original.date);
  if (!original.invoiceId) return gebucht;
  // Eine Buchung mit KOST1 (#484) ist im heutigen Format gebucht; die Gegenbuchung dreht genau ihre Zeilen
  if (gebucht.some((l) => l.kost1)) return gebucht;
  const [invoice] = await tx
    .select({ taxTreatment: schema.invoices.taxTreatment, lexofficeVoucherId: schema.invoices.lexofficeVoucherId, correctsId: schema.invoices.correctsId })
    .from(schema.invoices)
    .where(eq(schema.invoices.id, original.invoiceId));
  const totals = (await invoiceTotalsById([original.invoiceId], tx)).get(original.invoiceId);
  if (!invoice || !totals) return gebucht;
  const stored = original.taxSharesInvoiceId === original.invoiceId ? original.taxShares : null;
  const shares = recordedTaxShares(totals, original.amount, stored);
  const versteuerung = await versteuerungForYear(year, tx);
  return zeilenWieHeute(
    gebucht,
    await zeilenZurRechnung(tx, invoice, invoiceCashPaymentPosting(totals, original.amount, kontenrahmen, versteuerung, shares, invoice.taxTreatment)),
  );
}

/**
 * Gegenzeile einer Bareinnahme auf eine Rechnung oder ohne Rechnung (GoBD: nichts wird überschrieben): Die Gegenbuchung
 * dreht die Zeilen der ursprünglichen Buchung (Forderungen an Kasse, bei Ist auch die Umsatzsteuer zurück auf „nicht fällig“), der
 * Steueranteil geht genau zurück. Ein mit der Bareinnahme als Skonto ausgebuchter Rest wird am selben Tag mit aufgehoben,
 * wie beim Aufheben einer Zuordnung im Bankabgleich; ohne die Zahlung wäre er falsch.
 */
async function reverseBookedCashEntry(tx: Tx, original: CashEntry, date: string): Promise<CashEntry> {
  if (original.invoiceId) await lockInvoice(tx, original.invoiceId);
  if (!original.journalEntryId) throw new CashError("Zur Bareinnahme gibt es keine Buchung.");
  // Vor der Zahlung, wie beim Aufheben im Bankabgleich (reverseAllocationIn)
  const linked = await tx
    .select()
    .from(schema.writeOffs)
    .where(and(eq(schema.writeOffs.cashEntryId, original.id), isNull(schema.writeOffs.reversesId)))
    .for("update");
  for (const writeOff of linked) await reverseWriteOffRow(tx, writeOff, date);
  const reversalId = crypto.randomUUID();
  const storno = `Storno Nr. ${original.number}:`;
  const text = `${storno} ${original.text}`;
  const lines = await tx.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, original.journalEntryId));
  const [entry] = await tx
    .select({ kontenrahmen: schema.journalEntries.kontenrahmen })
    .from(schema.journalEntries)
    .where(eq(schema.journalEntries.id, original.journalEntryId));
  const books = await openBooks(tx);
  const kontenrahmen = (entry?.kontenrahmen ?? books.kontenrahmen) as Kontenrahmen;
  const gebucht = lines.map((l) => ({
    account: l.account,
    debit: l.debit,
    credit: l.credit,
    taxCode: l.taxCode as PostingLine["taxCode"],
    basis: l.basis,
    kost1: l.kost1,
    kost2: l.kost2,
    euerGruppierung: l.euerGruppierung,
  }));
  const journalEntryId = await post(tx, books, {
    date,
    // Die Art vorn wie bei der Einnahme (bookCashIncome)
    description: istSphaerenEinnahme(original.taxTreatment) ? `${storno} ${BAREINNAHME_BEHANDLUNGEN[original.taxTreatment]} · ${original.text}` : text,
    sourceType: "kasse",
    sourceId: reversalId,
    reversesId: original.journalEntryId,
    // Nach einem Wechsel des Kontenrahmens mit den Konten derselben Rolle im neuen Rahmen
    lines: reverseLinesIn(kontenrahmen, books.kontenrahmen, await cashLinesWieHeute(tx, original, kontenrahmen, gebucht)),
  });
  const [row] = await insertCashEntry(tx, {
    id: reversalId,
    number: await nextNumber(tx),
    date,
    amount: -original.amount,
    kind: original.kind,
    text,
    invoiceId: original.invoiceId,
    // Ohne Rechnung (#276): dieselbe Behandlung, damit Voranmeldung und EÜR den Storno wie die Einnahme zuordnen
    taxTreatment: original.taxTreatment,
    taxRate: original.taxRate,
    taxShares: negatedShares(original.taxShares),
    taxSharesInvoiceId: original.taxSharesInvoiceId,
    reversesId: original.id,
    journalEntryId,
  });
  return row!;
}

export { cashBook, cashBookCsv, cashBookFile, cashBookFiles } from "./cash-book.ts";
