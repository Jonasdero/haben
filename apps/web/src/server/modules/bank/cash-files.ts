import { CASH_BOOKINGS, cashEntryLabel, type CashBooking, germanDay, takesCashFiles } from "@haben/core";
import { buildCashVoucherPdf, type CashVoucher, companyFilename } from "@haben/dokumente";
import { asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { gepruefteDateiAblegen } from "../../datei-pruefen.ts";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { gbrPartnerDerBuchung, loadCompany } from "../stammdaten/index.ts";
import { BankError } from "./bank-error.ts";
import { lockCash } from "./cash-lock.ts";
import { type BankDatei, dateiPruefen } from "./datei-pruefen.ts";

/*
 * Belege zu Einlage, Entnahme, Abhebung und Einzahlung (#3377): eine angehängte Datei, etwa der Automatenbeleg, und der
 * Eigenbeleg als PDF. Ohne Fremdbeleg ist ein Eigenbeleg zu erstellen (GoBD, BMF vom 28.11.2019, Rz. 61). Die Dateien
 * stehen in einer eigenen Tabelle, die versiegelte Kassenzeile ändert sich nicht.
 */

const f = schema.cashEntryFiles;

/** Die Zeile mit der Angabe, ob sie storniert ist */
async function entryWithReversal(q: Db | Tx, id: string) {
  const reversal = alias(schema.cashEntries, "reversal");
  const [row] = await q
    .select({ entry: schema.cashEntries, reversalId: reversal.id })
    .from(schema.cashEntries)
    .leftJoin(reversal, eq(reversal.reversesId, schema.cashEntries.id))
    .where(eq(schema.cashEntries.id, id));
  return row && takesCashFiles({ ...row.entry, reversed: row.reversalId !== null }) ? row.entry : null;
}

/** Datei prüfen und ablegen; wer dazu bucht, ruft es vor dem ersten Audit-Eintrag auf (Dateisperre vor der Sperre der Hash-Kette) */
export const storeCashFile = (tx: Tx, file: BankDatei) => gepruefteDateiAblegen(tx, file, dateiPruefen(file, "Beleg"));

/** Beleg nachträglich an eine Kassenzeile hängen; ersetzen und löschen geht nicht, auch nicht in der Datenbank */
export async function addCashEntryFile(actor: string, cashEntryId: string, file: BankDatei): Promise<void> {
  await withActor(actor, async (tx) => {
    // Dieselbe Sperre wie der Storno: Danach nimmt die Zeile nichts mehr an
    await lockCash(tx);
    if (!(await entryWithReversal(tx, cashEntryId))) {
      throw new BankError("Einen Beleg nehmen nur Einlage, Entnahme, Abhebung und Einzahlung, die nicht storniert sind.");
    }
    const added = await tx
      .insert(f)
      .values({ cashEntryId, ...(await storeCashFile(tx, file)) })
      .onConflictDoNothing()
      .returning({ id: f.id });
    if (!added.length) throw new BankError("Diese Datei hängt schon an der Kassenzeile.");
  });
}

export async function cashEntryFile(id: string) {
  const [file] = await db.select({ filename: f.filename, sha256: f.sha256, mimeType: f.mimeType }).from(f).where(eq(f.id, id));
  return file ?? null;
}

/** Dateien je Kassenzeile in der Reihenfolge, in der sie dazukamen */
export async function cashEntryFiles(ids: string[]) {
  if (!ids.length) return [];
  return db
    .select({ cashEntryId: f.cashEntryId, id: f.id, filename: f.filename, sha256: f.sha256, mimeType: f.mimeType })
    .from(f)
    .where(inArray(f.cashEntryId, ids))
    .orderBy(asc(f.createdAt), asc(f.id));
}

/** Angaben des Eigenbelegs zu einer Kassenzeile; null, wo es keinen gibt */
export async function cashVoucher(id: string, today: string): Promise<CashVoucher | null> {
  const entry = await entryWithReversal(db, id);
  if (!entry) return null;
  const { name, strasse, plz, ort, rechtsform } = await loadCompany();
  const [partner] = await db
    .select({ number: gbrPartnerDerBuchung(), name: schema.gbrPartners.name })
    .from(schema.journalEntries)
    .innerJoin(schema.gbrPartners, eq(schema.gbrPartners.id, gbrPartnerDerBuchung()))
    .where(eq(schema.journalEntries.id, entry.journalEntryId!));
  return {
    firma: { name, strasse, plz, ort },
    number: entry.number,
    date: entry.date,
    recordedOn: germanDay(entry.createdAt),
    label: cashEntryLabel(entry.kind, rechtsform),
    amount: entry.amount,
    // Ohne Eingabe trägt die Zeile nur ihre Art (createCashEntry); dann bleibt der Anlass zum Ausfüllen frei
    reason: entry.text === CASH_BOOKINGS[entry.kind as CashBooking].label ? "" : entry.text,
    partner: partner ? `${partner.number} ${partner.name}` : "",
    stand: today,
  };
}

/** Eigenbeleg als PDF, bei jedem Abruf neu erstellt und nicht gespeichert */
export async function cashVoucherFile(id: string, today: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const voucher = await cashVoucher(id, today);
  if (!voucher) return null;
  return { pdf: buildCashVoucherPdf(voucher), filename: companyFilename(`Eigenbeleg-Kasse-${voucher.number}`, voucher.firma.name, "pdf") };
}
