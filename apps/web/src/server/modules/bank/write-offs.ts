// Ausbuchungen: Skonto, Forderungsausfall, erhaltenes Skonto und Kursdifferenz samt Aufhebung
import { insertWriteOff } from "./settlement-store.ts";
import { ausbuchbarerRest } from "./ausbuchbarer-rest.ts";
import { ausbuchungsAnteile } from "./ausbuchung-anteile.ts";
import { BankError } from "./bank-error.ts";
import {
  type Kontenrahmen,
  advanceReportingPosting,
  kost1Negiert,
  documentOpen,
  formatEuro,
  exchangeDifferencePosting,
  invoiceWriteOffPosting,
  nichtFaelligOhneKost1,
  WRITE_OFF_KINDS,
  invoiceOpen,
  type PostingLine,
  type TaxShare,
  inCents,
} from "@haben/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { openBooks, post, reverseLinesIn } from "../buchhaltung/index.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import {
  igMinderungVorLieferung,
  invoicePaymentPostingMode,
  invoiceTotalsById,
  invoicePostingMode,
  lockInvoice,
  paymentsReportVat,
  abgrenzendesOriginal,
  ausbuchungKost1,
  unbilledAdvanceRequest,
  zeilenZurRechnung,
} from "../rechnungen/index.ts";
import { belegTotals, freigabeNachziehen } from "../umsatzsteuer/index.ts";
import { belegSkontoPosting } from "./skonto-vorsteuer.ts";
import { hatEntnahmezeile, skontoMoeglich } from "./skonto-moeglich.ts";
import { vorsteuerAusgleich } from "./vorsteuer-ausgleich.ts";
import { assertNotCancelled } from "./payment-booking.ts";
import { invoiceTaxSharesWithKost1, negatedShares, settledOn } from "./settled-amounts.ts";

export const writeOffSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum(["skonto", "forderungsausfall"]),
    invoiceId: z.uuid(),
    date: z.iso.date(),
    amount: inCents(z.number().int()).optional(),
    /** Ausbuchbarer Rest, den die Person vor sich hatte; ohne Angabe wird er nicht verglichen */
    ausbuchbar: inCents(z.number().int()).optional(),
  }),
  z.object({ kind: z.literal("skontoErhalten"), documentId: z.uuid(), date: z.iso.date(), amount: inCents(z.number().int()).optional() }),
]);

export type WriteOffInput = z.infer<typeof writeOffSchema>;

/** Kursdifferenz: nur zusammen mit einer Zahlung (allocateWithRest), auf eine Rechnung oder einen Beleg in Fremdwährung */
type ExchangeDifferenceInput = { kind: "kursdifferenz"; date: string; transactionId: string } & ({ invoiceId: string } | { documentId: string });

/** Was eine Ausbuchung bucht: Betrag, Zeilen, Text und das Ziel in write_offs */
interface Ausbuchung {
  amount: number;
  meldung?: { date: string; lines: PostingLine[] };
  lines: PostingLine[];
  description: string;
  target: { invoiceId: string | null; documentId: string | null; taxShares?: TaxShare[]; taxSharesInvoiceId?: string };
}

/** Kursdifferenz auf eine Rechnung in Fremdwährung: der ganze offene Rest */
async function kursdifferenzRechnung(tx: Tx, company: Awaited<ReturnType<typeof openBooks>>, input: { invoiceId: string }): Promise<Ausbuchung> {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice?.status !== "final") throw new BankError("Rechnung nicht gefunden.");
  if (invoice.currency === "EUR") throw new BankError("Eine Kursdifferenz gibt es nur bei Rechnungen in Fremdwährung.");
  const amount = invoiceOpen({ ...invoice, paid: await settledOn(tx, "invoice_id", invoice.id), cancelled: false });
  const totals = (await invoiceTotalsById([invoice.id], tx)).get(invoice.id)!;
  const { shares: taxShares, kost1 } = await invoiceTaxSharesWithKost1(tx, invoice.id, totals, amount);
  const lines = await zeilenZurRechnung(
    tx,
    invoice,
    exchangeDifferencePosting(
      {
        kind: "invoice",
        totals,
        versteuerung: await invoicePaymentPostingMode(invoice, tx),
        shares: taxShares,
        treatment: invoice.taxTreatment,
        kost1,
      },
      amount,
      company.kontenrahmen,
    ),
  );
  return {
    amount,
    lines,
    description: `Kursdifferenz · Rechnung ${invoice.number}`,
    target: { invoiceId: invoice.id, documentId: null, taxShares, taxSharesInvoiceId: invoice.id },
  };
}

/** Kursdifferenz auf einen Beleg in Fremdwährung: der ganze offene Rest */
async function kursdifferenzBeleg(tx: Tx, company: Awaited<ReturnType<typeof openBooks>>, input: { documentId: string; date: string }): Promise<Ausbuchung> {
  const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, input.documentId)).for("update");
  if (doc?.status !== "gebucht") throw new BankError("Der Beleg muss erst gebucht sein.");
  if (doc.currency === "EUR") throw new BankError("Eine Kursdifferenz gibt es nur bei Belegen in Fremdwährung.");
  await assertNotCancelled(tx, doc.id);
  const amount = documentOpen(doc.gross, await settledOn(tx, "document_id", doc.id));
  const lines = exchangeDifferencePosting({ kind: "document" }, amount, company.kontenrahmen);
  // Die Steuer bleibt beim Kurs des Belegs; der ausgeglichene Anteil geht trotzdem vom Zwischenkonto, wenn dort
  // etwas steht: geparkte Vorsteuer (#693) oder eine Gutschrift „erstattet bereits Bezahltes“ (#786). Vor der
  // Ausführung bleibt er dort und wird mit ihr frei (§ 16 Abs. 6 UStG)
  lines.push(...(await vorsteuerAusgleich(tx, doc, await belegTotals(tx, doc), amount, company.kontenrahmen, input.date, true)));
  return {
    amount,
    lines,
    description: `Kursdifferenz · Beleg ${doc.invoiceNumber || doc.filename} · ${doc.supplierName}`,
    target: { invoiceId: null, documentId: doc.id },
  };
}

/** Die eine Kategorie des Belegs aus seinen Positionen (#1975), beim Altbestand die am Beleg */
async function belegKategorieVon(tx: Tx, id: string): Promise<string | null> {
  const [row] = await tx
    .select({ category: belegKategorieSql(schema.documents.id, schema.documents.category) })
    .from(schema.documents)
    .where(eq(schema.documents.id, id));
  return row?.category ?? null;
}

/** Erhaltenes Skonto auf einen Beleg samt Minderung der Vorsteuer (§ 17 Abs. 1 Satz 2 UStG) */
async function skontoErhalten(
  tx: Tx,
  company: Awaited<ReturnType<typeof openBooks>>,
  input: { documentId: string; date: string; amount?: number },
): Promise<Ausbuchung> {
  const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, input.documentId)).for("update");
  if (doc?.status !== "gebucht") throw new BankError("Der Beleg muss erst gebucht sein.");
  if (doc.payment !== "bank") throw new BankError("Der Beleg ist privat oder bar bezahlt; dort gibt es nichts auszubuchen.");
  await assertNotCancelled(tx, doc.id);
  // Dieselbe Prüfung wie in der Überweisungsliste (sepa-transfers.ts): Beide Stellen fragen skontoMoeglich (#1975), damit
  // ein angebotenes Skonto sich auch ausbuchen lässt. Eine Entnahmezeile ist ein Privatanteil, auch ohne Prozentwert am Beleg.
  const skonto = skontoMoeglich({
    reverseCharge: doc.reverseCharge,
    privateShare: doc.privateShare,
    entnahmezeile: await hatEntnahmezeile(doc.id, tx),
    category: await belegKategorieVon(tx, doc.id),
  });
  if (!skonto.moeglich) throw new BankError(skonto.grund ?? "Skonto auf diesen Beleg wird nicht unterstützt.");
  const open = documentOpen(doc.gross, await settledOn(tx, "document_id", doc.id));
  const amount = input.amount ?? open;
  if (open === 0 || Math.sign(open) !== Math.sign(amount) || Math.abs(amount) > Math.abs(open)) {
    throw new BankError(`Der Beleg ist nur noch über ${formatEuro(Math.abs(open))} offen.`);
  }
  // Gutschrift „erstattet bereits Bezahltes“ (#786) und Skonto vor der Ausführung (#693): Die Steuerzeile schreibt den
  // Anteil vom Zwischenkonto ab; aus dem Betrag dieses Skontos allein gerechnet bliebe ein Cent darauf stehen
  const lines = await belegSkontoPosting(tx, doc, amount, company.kontenrahmen, input.date);
  return {
    amount,
    lines,
    description: `Skonto erhalten · Beleg ${doc.invoiceNumber || doc.filename} · ${doc.supplierName}`,
    target: { invoiceId: null, documentId: doc.id },
  };
}

/** Skonto oder Forderungsausfall auf eine Rechnung samt Korrektur der Umsatzsteuer */
async function rechnungAusbuchen(
  tx: Tx,
  company: Awaited<ReturnType<typeof openBooks>>,
  input: { kind: "skonto" | "forderungsausfall"; invoiceId: string; date: string; amount?: number; ausbuchbar?: number },
  vorgegebeneAnteile?: TaxShare[],
): Promise<Ausbuchung> {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice?.status !== "final") throw new BankError("Rechnung nicht gefunden.");

  if (invoice.kind === "storno") throw new BankError("Eine Stornorechnung lässt sich nicht ausbuchen.");
  const [storno] = await tx
    .select({ id: schema.invoices.id })
    .from(schema.invoices)
    .where(and(eq(schema.invoices.correctsId, invoice.id), eq(schema.invoices.kind, "storno"), eq(schema.invoices.status, "final")));
  if (storno) throw new BankError(`Rechnung ${invoice.number} ist storniert.`);
  if (input.kind === "forderungsausfall" && (await unbilledAdvanceRequest(invoice, input.date, tx))) {
    throw new BankError(
      "Diese Anzahlungsanforderung ist noch nicht bilanziert. Bitte storniere die Anforderung. Ein Preisnachlass gehört in die Schlussrechnung.",
    );
  }
  // Höchstens bis auf den Stand nach den offenen Korrekturen (#2136), gelesen unter der Sperre der Rechnung
  const { offen: open, korrekturen, rest } = await ausbuchbarerRest(invoice.id, tx);
  // Ein zweiter Klick oder ein zweiter Tab buchte denselben Teil sonst noch einmal aus, solange er in den neuen Rest passt
  if (input.ausbuchbar !== undefined && input.ausbuchbar !== rest) {
    throw new BankError(
      `Der ausbuchbare Betrag hat sich inzwischen geändert: Es sind jetzt höchstens ${formatEuro(rest)}, nicht ${formatEuro(input.ausbuchbar)}. Gebucht wurde nichts. Lade die Seite neu und prüfe den Betrag.`,
    );
  }
  const amount = input.amount ?? rest;
  if (rest === 0 || Math.sign(rest) !== Math.sign(amount) || Math.abs(amount) > Math.abs(rest)) {
    throw new BankError(
      korrekturen.length > 0
        ? `Rechnung ${invoice.number} ist nach den offenen Korrekturen nur noch über ${formatEuro(rest)} offen; mehr lässt sich nicht ausbuchen.`
        : `Rechnung ${invoice.number} ist nur noch über ${formatEuro(open)} offen.`,
    );
  }
  const totals = (await invoiceTotalsById([invoice.id], tx)).get(invoice.id)!;
  if (vorgegebeneAnteile && vorgegebeneAnteile.reduce((sum, s) => sum + s.base + s.tax, 0) !== amount) {
    throw new Error(`Vorgegebene Steueranteile ergeben nicht den ausgebuchten Betrag von Rechnung ${invoice.number}.`);
  }
  const versteuerung = await invoicePostingMode(invoice, tx);
  const gleichtAus = amount === rest && (await paymentsReportVat(invoice, tx));
  const berechnet = await ausbuchungsAnteile(tx, invoice.id, totals, amount, gleichtAus);
  const taxShares = vorgegebeneAnteile ?? berechnet?.shares;
  if (!taxShares) {
    throw new BankError(
      "Ausbuchen nach einer Korrektur geht nur, wenn die Korrekturen keinen Steuersatz haben, den die Rechnung nicht hat. Verrechne die Korrektur zuerst oder buche den Rest von Hand.",
    );
  }
  const kost1 = await ausbuchungKost1(tx, invoice.id, berechnet?.recorded ?? [], taxShares, gleichtAus);
  const zeilen = await zeilenZurRechnung(
    tx,
    invoice,
    invoiceWriteOffPosting(input.kind, totals, amount, company.kontenrahmen, versteuerung, invoice.taxTreatment, taxShares, kost1),
  );
  const lines = (await abgrenzendesOriginal(tx, invoice.id)) ? nichtFaelligOhneKost1(zeilen, company.kontenrahmen) : zeilen;
  const meldetag = igMinderungVorLieferung(invoice, input.date);
  return {
    amount,
    lines,
    meldung: meldetag
      ? { date: meldetag, lines: advanceReportingPosting(negatedShares(taxShares)!, company.kontenrahmen, "ig_lieferung", kost1Negiert(kost1)) }
      : undefined,
    description: `${WRITE_OFF_KINDS[input.kind]} · Rechnung ${invoice.number}`,
    target: { invoiceId: invoice.id, documentId: null, taxShares, taxSharesInvoiceId: invoice.id },
  };
}

/**
 * Bucht den Rest einer Rechnung bzw. eines Belegs aus (ohne amount: den ganzen offenen Betrag). Prüft den offenen
 * Betrag wie eine Zuordnung, bucht Erlösschmälerung bzw. Forderungsverlust oder erhaltenes Skonto samt Korrektur der
 * Umsatzsteuer bzw. Vorsteuer (§ 17 UStG) und gibt den ausgebuchten Betrag zurück.
 */
export async function bookWriteOff(
  tx: Tx,
  company: Awaited<ReturnType<typeof openBooks>>,
  input: (WriteOffInput & { transactionId?: string; cashEntryId?: string }) | ExchangeDifferenceInput,
  /** Anteile je Satz, wenn derselbe Schritt sie schon vor der Zahlung gerechnet hat (allocateWithRest, Kasse; #1586, #4136) */
  vorgabe?: { taxShares: TaxShare[] },
): Promise<number> {
  let ausbuchung: Ausbuchung;
  if (input.kind === "kursdifferenz") {
    ausbuchung = "invoiceId" in input ? await kursdifferenzRechnung(tx, company, input) : await kursdifferenzBeleg(tx, company, input);
    if (ausbuchung.amount === 0) return 0;
  } else if (input.kind === "skontoErhalten") ausbuchung = await skontoErhalten(tx, company, input);
  else ausbuchung = await rechnungAusbuchen(tx, company, input, vorgabe?.taxShares);
  const { amount, lines, description, target } = ausbuchung;
  const [row] = await insertWriteOff(tx, {
    kind: input.kind,
    ...target,
    date: input.date,
    amount,
    transactionId: input.transactionId ?? null,
    cashEntryId: "cashEntryId" in input ? (input.cashEntryId ?? null) : null,
  });
  const quelle = { description, sourceType: "ausbuchung" as const, sourceId: row!.id };
  if (ausbuchung.meldung) {
    // Geldbewegung und offene Forderung am Ausbuchungstag, Kz 41 erst mit der zugehörigen Lieferung.
    await post(tx, company, { ...quelle, date: input.date, lines: lines.map((l) => ({ ...l, taxCode: null })) });
    await post(tx, company, { ...quelle, ...ausbuchung.meldung });
  } else {
    await post(tx, company, { ...quelle, date: input.date, lines });
  }
  // Skonto oder Kursdifferenz vor der Ausführung (#693): Die Freigabe zum Ausführungsdatum deckt nur noch, was wartet
  if (target.documentId) await freigabeNachziehen(tx, target.documentId, company, input.date);
  return amount;
}

/** Rest einer Rechnung oder eines Belegs ausbuchen, z. B. einen Forderungsausfall ohne Zahlung */
export async function writeOff(actor: string, input: WriteOffInput): Promise<void> {
  await withActor(actor, async (tx) => {
    await bookWriteOff(tx, await openBooks(tx), input);
  });
}

/** Ausbuchungen einer Rechnung bzw. eines Belegs, ohne Gegenzeilen, mit Merker „aufgehoben“ */
export async function listWriteOffs(target: { invoiceId: string } | { documentId: string }) {
  const rows = await db
    .select()
    .from(schema.writeOffs)
    .where("invoiceId" in target ? eq(schema.writeOffs.invoiceId, target.invoiceId) : eq(schema.writeOffs.documentId, target.documentId))
    .orderBy(asc(schema.writeOffs.createdAt));
  const reversed = new Set(rows.flatMap((r) => (r.reversesId ? [r.reversesId] : [])));
  return rows.filter((r) => !r.reversesId).map((r) => ({ ...r, reversed: reversed.has(r.id) }));
}

/**
 * Hebt eine Ausbuchung auf; gehört sie zu einer Zahlung, nur zusammen mit deren Zuordnung (im Bankabgleich). Gebucht
 * wird am Tag der Aufhebung (`date`): Zahlt der Kunde einen ausgebuchten Betrag doch, ist die Umsatzsteuer nach § 17
 * Abs. 2 Nr. 1 Satz 2 UStG im Monat des Zahlungseingangs erneut zu berichtigen, nicht rückwirkend im Monat der Ausbuchung.
 */
export async function reverseWriteOff(actor: string, id: string, date: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [row] = await tx.select().from(schema.writeOffs).where(eq(schema.writeOffs.id, id)).for("update");
    if (!row || row.reversesId) throw new BankError("Ausbuchung nicht gefunden.");
    if (row.transactionId) throw new BankError("Die Ausbuchung gehört zu einer Zahlung; hebe dort im Bankabgleich die Zuordnung auf.");
    if (row.cashEntryId) throw new BankError("Die Ausbuchung gehört zu einer Bareinnahme; storniere dort im Kassenbuch die Zeile.");
    const [already] = await tx.select({ id: schema.writeOffs.id }).from(schema.writeOffs).where(eq(schema.writeOffs.reversesId, id));
    if (already) throw new BankError("Die Ausbuchung ist bereits aufgehoben.");
    await reverseWriteOffRow(tx, row, date < row.date ? row.date : date);
  });
}

/**
 * Gegenzeile einer Ausbuchung; ohne Datum an ihrem eigenen. Mit einer Zuordnung zusammen trägt sie deren Aufhebungsdatum
 * (reverseAllocationIn), mit einer Bareinnahme das der Kasse (cash.ts).
 */
export async function reverseWriteOffRow(tx: Tx, row: typeof schema.writeOffs.$inferSelect, date = row.date) {
  if (row.invoiceId) await lockInvoice(tx, row.invoiceId);
  const [already] = await tx.select({ id: schema.writeOffs.id }).from(schema.writeOffs).where(eq(schema.writeOffs.reversesId, row.id));
  if (already) return;
  const entries = await tx
    .select()
    .from(schema.journalEntries)
    .where(and(eq(schema.journalEntries.sourceType, "ausbuchung"), eq(schema.journalEntries.sourceId, row.id), isNull(schema.journalEntries.reversesId)));
  const [reversal] = await insertWriteOff(tx, {
    kind: row.kind,
    invoiceId: row.invoiceId,
    documentId: row.documentId,
    date,
    amount: -row.amount,
    transactionId: row.transactionId,
    cashEntryId: row.cashEntryId,
    reversesId: row.id,
    taxShares: negatedShares(row.taxShares),
    taxSharesInvoiceId: row.taxSharesInvoiceId,
  });
  if (!entries.length) return;
  const books = await openBooks(tx);
  for (const entry of entries) {
    const lines = await tx.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, entry.id));
    await post(tx, books, {
      // Eine vorausgebuchte Kz-41-Minderung frühestens am Tag ihrer eigenen Meldezeile zurücknehmen.
      date: entries.length > 1 && entry.date > date ? entry.date : date,
      description: `Storno: ${entry.description}`,
      sourceType: "ausbuchung",
      sourceId: reversal!.id,
      lines: reverseLinesIn(
        entry.kontenrahmen as Kontenrahmen,
        books.kontenrahmen,
        lines.map((l) => ({
          account: l.account,
          debit: l.debit,
          credit: l.credit,
          taxCode: l.taxCode as PostingLine["taxCode"],
          basis: l.basis,
          kost1: l.kost1,
          kost2: l.kost2,
          euerGruppierung: l.euerGruppierung,
        })),
      ),
      reversesId: entry.id,
    });
  }
  // Aufgehobene Ausbuchung auf einen Beleg (#693): wie bei der Zuordnung die Freigabe zum Leistungsdatum nachziehen
  if (row.documentId) await freigabeNachziehen(tx, row.documentId, books, date);
}
