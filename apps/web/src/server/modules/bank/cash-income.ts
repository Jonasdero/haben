import { insertCashEntry } from "./settlement-store.ts";
import {
  BAREINNAHME_BEHANDLUNG_KEYS,
  bareinnahmeFehler,
  bareinnahmePosting,
  bareinnahmeText,
  type BareinnahmeAngabe,
  type Cents,
  inBasisPoints,
  inCents,
  istSphaerenEinnahme,
  kalenderjahr,
  sphaerenAktiv,
  sphaerenEinnahmeFehler,
} from "@haben/core";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import type { Tx } from "../../db/index.ts";
import { openBooks, post } from "../buchhaltung/index.ts";
import { loadCostCenterCodes, ohneSphaere, SPHAERE_ANLEGEN, type CostCenterCodes } from "../kostenstellen/index.ts";
import { kleinunternehmerForMonth } from "../stammdaten/index.ts";
import { CashError, nextNumber, type CashEntry } from "./cash.ts";
import { lockCash } from "./cash-lock.ts";

/*
 * Bareinnahme ohne Rechnung im Kassenbuch (#276), etwa die Tagessumme eines Marktstands: Kasse an Erlöse mit der
 * Steuerbehandlung am Tag der Bareinnahme (packages/core/src/bareinnahme.ts). Storno über reverseCashEntry (cash.ts).
 */

/** Behandlung und Satz einer Bareinnahme, wie im Formular gewählt; welche gilt, prüft bareinnahmeFehler */
export const bareinnahmeSteuerSchema = z.object({
  behandlung: z.enum(BAREINNAHME_BEHANDLUNG_KEYS),
  steuersatz: inBasisPoints(z.number().int().min(0).max(10_000)),
});

/** Kostenstellen einer Bareinnahme (#3770); gespeichert ist nur ihre Kennung an den Zeilen der Buchung */
export const bareinnahmeKostenSchema = z.object({ kost1Id: z.uuid().nullish(), kost2Id: z.uuid().nullish() });

type Books = Awaited<ReturnType<typeof openBooks>>;

/**
 * Kennungen der gewählten Kostenstellen; mit eingeschalteten Sphären braucht die Einnahme eine KOST1 mit Sphäre (#3325).
 * Sperrt die Kostenstellen, deshalb vor der ersten Buchung aufrufen (prepareCostCenterCodes).
 */
export async function bareinnahmeKostenstellen(
  tx: Tx,
  books: Books,
  { kost1Id, kost2Id }: z.infer<typeof bareinnahmeKostenSchema>,
  ort: string,
): Promise<CostCenterCodes> {
  const kostenstellen = await loadCostCenterCodes(tx, { kost1Id, kost2Id });
  const problem = await ohneSphaere(tx, books, [{ ort, kost1Id }]);
  if (problem) throw new CashError(`${problem}. Wähle eine KOST1 mit Sphäre. ${SPHAERE_ANLEGEN}.`);
  return kostenstellen;
}

export const cashIncomeInputSchema = z.object({
  date: z.iso.date(),
  /** Cent, immer positiv: Geld kommt in die Kasse */
  amount: inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000)),
  /** Pflicht: Ohne Rechnung ist die Notiz der Nachweis, etwa „Weihnachtsmarkt 28.11., Tagessumme“ */
  text: z.string().trim().min(1, "Notiz fehlt: Wofür ist die Einnahme?").max(300),
  steuer: bareinnahmeSteuerSchema,
  ...bareinnahmeKostenSchema.shape,
});

export type CashIncomeInput = z.input<typeof cashIncomeInputSchema>;

/** Bareinnahme ohne Rechnung buchen: fortlaufende Nummer, Buchung am Tag der Bareinnahme */
export async function createCashIncome(actor: string, input: CashIncomeInput, today: string): Promise<CashEntry> {
  const parsed = cashIncomeInputSchema.parse(input);
  if (parsed.date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  const angabe: BareinnahmeAngabe = parsed.steuer;
  return withActor(actor, async (tx) => {
    // Erst die Kasse, dann die Buchungen sperren (lockCash)
    await lockCash(tx);
    const books = await openBooks(tx);
    const kostenstellen = await bareinnahmeKostenstellen(tx, books, parsed, "Bareinnahme");
    return bookCashIncome(tx, books, { date: parsed.date, amount: parsed.amount, text: parsed.text, angabe, kostenstellen });
  });
}

/**
 * Bucht eine Bareinnahme ohne Rechnung in einer laufenden Transaktion, nach dem Sperren der Kasse; auch für den Teil einer
 * aufgeteilten Barzahlung über dem Rechnungsbetrag (cash-invoice.ts). Prüft die Behandlung gegen Kleinunternehmer-Stand und Sphären.
 */
export async function bookCashIncome(
  tx: Tx,
  books: Books,
  input: { date: string; amount: Cents; text: string; angabe: BareinnahmeAngabe; kostenstellen: CostCenterCodes },
): Promise<CashEntry> {
  const { date, amount, text, angabe, kostenstellen } = input;
  // Stand am Ende des Monats der Bareinnahme, wie die Voranmeldung ihn liest (computeVatFigures)
  const kleinunternehmer = await kleinunternehmerForMonth(kalenderjahr(date), Number(date.slice(5, 7)), tx);
  const fehler = sphaerenEinnahmeFehler(angabe.behandlung, sphaerenAktiv(books)) ?? bareinnahmeFehler(angabe, kleinunternehmer);
  if (fehler) throw new CashError(fehler);
  const id = crypto.randomUUID();
  const journalEntryId = await post(tx, books, {
    date,
    // Die Art vorn wie bei der Bank (kategoriebuchung)
    description: istSphaerenEinnahme(angabe.behandlung) ? `${bareinnahmeText(angabe)} · ${text}` : `${text} · ${bareinnahmeText(angabe)}`,
    sourceType: "kasse",
    sourceId: id,
    lines: bareinnahmePosting(angabe, amount, books.kontenrahmen, kostenstellen),
  });
  const [row] = await insertCashEntry(tx, {
    id,
    number: await nextNumber(tx),
    date,
    amount,
    kind: "einnahme",
    text,
    taxTreatment: angabe.behandlung,
    taxRate: angabe.steuersatz,
    journalEntryId,
  });
  return row!;
}
