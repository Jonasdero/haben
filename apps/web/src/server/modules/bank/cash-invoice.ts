import { insertCashEntry } from "./settlement-store.ts";
import { advancePaymentDateProblem, formatEuro, invoiceCashPaymentPosting, invoiceOpen, type Cents, type SkontoZahlfrist, inCents } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { openBooks, post } from "../buchhaltung/index.ts";
import { invoicePaymentPostingMode, invoiceTotalsById, lockInvoice, paymentProcedure, zeilenZurRechnung } from "../rechnungen/index.ts";
import { angezeigterRest, assertAngezeigterRest } from "./allocation.ts";
import { openItems } from "./offene-posten.ts";
import { ausfallNachErstattung, zahlungMitAusbuchung } from "./ausbuchung-anteile.ts";
import { settledOn } from "./settled-amounts.ts";
import { bookWriteOff } from "./write-offs.ts";
import { CashError, nextNumber, type CashEntry } from "./cash.ts";
import { lockCash } from "./cash-lock.ts";
import { bareinnahmeKostenSchema, bareinnahmeKostenstellen, bareinnahmeSteuerSchema, bookCashIncome } from "./cash-income.ts";

/*
 * Bareinnahme auf eine Ausgangsrechnung im Kassenbuch: gebucht wie die Zuordnung eines Bankumsatzes zur Rechnung, nur
 * Kasse statt Bank (invoiceCashPaymentPosting). Teilzahlungen gehen, eine Überzahlung nicht; ein Rest lässt sich wie im
 * Bankabgleich als gewährtes Skonto ausbuchen. Storno über reverseCashEntry (cash.ts).
 */

const cashInvoiceFields = z.object({
  invoiceId: z.uuid(),
  date: z.iso.date(),
  /** Cent, immer positiv: Geld kommt in die Kasse */
  amount: inCents(z.number().int().min(1, "Betrag fehlt").max(100_000_000)),
  text: z.string().trim().max(300).default(""),
  /** Rest der Rechnung als gewährtes Skonto ausbuchen, mit Datum der Bareinnahme (wie „Rest als Skonto“ im Bankabgleich) */
  skonto: z.boolean().default(false),
  /** Mit Skonto Pflicht: Rest, den das Formular nennt (CashInvoiceFields); wäre jetzt ein anderer auszubuchen, wird nichts gebucht */
  restBetrag: angezeigterRest,
  /**
   * Aufteilen (#455): was der Kunde über den Rechnungsbetrag hinaus gibt, etwa Trinkgeld, als weitere Bareinnahme mit
   * eigener Steuerbehandlung; nur wenn die Rechnung damit ganz bezahlt ist
   */
  extra: z
    .object({
      amount: inCents(z.number().int().min(1, "Betrag der weiteren Einnahme fehlt").max(100_000_000)),
      steuer: bareinnahmeSteuerSchema,
      text: z.string().trim().max(250).default(""),
      ...bareinnahmeKostenSchema.shape,
    })
    .optional(),
});

/** Ein Formular von vor dem Update nennt den Rest nicht; ohne ihn fiele der Vergleich still weg */
export const cashInvoiceInputSchema = cashInvoiceFields.refine((i) => !i.skonto || i.restBetrag !== undefined, {
  error: "Der Rest fehlt, der als Skonto auszubuchen ist. Lade die Seite neu.",
  path: ["restBetrag"],
});

export type CashInvoiceInput = z.input<typeof cashInvoiceInputSchema>;

/** Sperrt die Rechnung und prüft, dass sich der Betrag bar kassieren lässt; liefert, was vor der Bareinnahme offen ist */
async function lockCashInvoice(tx: Tx, input: z.output<typeof cashInvoiceInputSchema>) {
  const invoice = await lockInvoice(tx, input.invoiceId);
  if (invoice?.status !== "final") throw new CashError("Rechnung nicht gefunden.");

  if (invoice.kind === "storno") throw new CashError("Eine Stornorechnung lässt sich nicht bar kassieren.");
  if (invoice.currency !== "EUR") throw new CashError("Bar kassieren geht nur bei Rechnungen in Euro.");
  const dateProblem = advancePaymentDateProblem(invoice, input.date, input.amount, await paymentProcedure(invoice, tx));
  if (dateProblem) throw new CashError(dateProblem);
  // Eine Zahlung nach belegter Leistung bleibt auch vor dem Rechnungsdatum erlaubt (#455), wie im Bankabgleich:
  // Der Kunde hat bar bezahlt, die Rechnung kam später. Die EÜR zählt den tatsächlichen Zufluss (§ 11 Abs. 1 EStG).
  const [storno] = await tx
    .select({ id: schema.invoices.id })
    .from(schema.invoices)
    .where(and(eq(schema.invoices.correctsId, invoice.id), eq(schema.invoices.kind, "storno"), eq(schema.invoices.status, "final")));
  if (storno) throw new CashError(`Rechnung ${invoice.number} ist storniert.`);
  const open = invoiceOpen({ ...invoice, paid: await settledOn(tx, "invoice_id", invoice.id), cancelled: false });
  if (open <= 0) throw new CashError(`Rechnung ${invoice.number} ist nicht mehr offen.`);
  if (input.amount > open) {
    throw new CashError(`Rechnung ${invoice.number} ist nur noch über ${formatEuro(open)} offen; mehr lässt sich nicht bar kassieren.`);
  }
  if (input.skonto) {
    assertAngezeigterRest(open - input.amount, input.restBetrag, "Auszubuchen wären");
    if (input.amount === open) throw new CashError("Es bleibt kein Rest, der als Skonto auszubuchen wäre.");
  }
  if (input.extra && input.amount !== open) {
    throw new CashError(`Eine weitere Einnahme geht nur, wenn Rechnung ${invoice.number} damit ganz bezahlt ist (offen ${formatEuro(open)}).`);
  }
  return { invoice, open };
}

/** Bareinnahme auf eine Rechnung buchen; mit `skonto` den Rest als gewährtes Skonto ausbuchen */
export async function createCashInvoiceEntry(actor: string, input: CashInvoiceInput, today: string): Promise<CashEntry> {
  const parsed = cashInvoiceInputSchema.parse(input);
  if (parsed.date > today) throw new CashError("Das Datum liegt in der Zukunft.");
  return withActor(actor, async (tx) => {
    // Erst die Kasse, dann Rechnung und Buchungen sperren (lockCash)
    await lockCash(tx);
    const books = await openBooks(tx);
    const { invoice, open } = await lockCashInvoice(tx, parsed);
    const extraKostenstellen = parsed.extra && (await bareinnahmeKostenstellen(tx, books, parsed.extra, "Weitere Einnahme"));
    const totals = (await invoiceTotalsById([invoice.id], tx)).get(invoice.id)!;
    const ausfall = parsed.skonto ? await ausfallNachErstattung(tx, invoice.id, open - parsed.amount) : undefined;
    const { shares: taxShares, kost1 } = await zahlungMitAusbuchung(tx, invoice.id, totals, parsed.amount, ausfall);
    const id = crypto.randomUUID();
    const text = parsed.text || `Rechnung ${invoice.number} · ${invoice.buyer?.name ?? ""}`.replace(/ · $/, "");
    const journalEntryId = await post(tx, books, {
      date: parsed.date,
      description: text,
      sourceType: "kasse",
      sourceId: id,
      lines: await zeilenZurRechnung(
        tx,
        invoice,
        invoiceCashPaymentPosting(
          totals,
          parsed.amount,
          books.kontenrahmen,
          await invoicePaymentPostingMode(invoice, tx),
          taxShares,
          invoice.taxTreatment,
          kost1,
        ),
      ),
    });
    const [row] = await insertCashEntry(
      tx,
      {
        id,
        number: await nextNumber(tx),
        date: parsed.date,
        amount: parsed.amount,
        kind: "rechnung",
        text,
        invoiceId: invoice.id,
        taxShares,
        taxSharesInvoiceId: invoice.id,
        journalEntryId,
      },
      ausfall,
    );
    // Der ganze Rest, wie im Formular: Mindern offene Korrekturen ihn, weist das Ausbuchen ab und nennt den möglichen Betrag (#2136)
    if (parsed.skonto) {
      const skonto = { kind: "skonto", invoiceId: invoice.id, date: parsed.date, cashEntryId: id, amount: open - parsed.amount } as const;
      await bookWriteOff(tx, books, skonto, ausfall && { taxShares: ausfall.shares });
    }
    // Der Teil über dem Rechnungsbetrag ist eine eigene Zeile mit der nächsten Nummer, gebucht wie eine Bareinnahme ohne
    // Rechnung; scheitert sie (etwa am Kleinunternehmer-Stand), bucht die Transaktion auch den Rechnungsteil nicht
    if (parsed.extra && extraKostenstellen) {
      await bookCashIncome(tx, books, {
        date: parsed.date,
        amount: parsed.extra.amount,
        text: `${parsed.extra.text || "Weitere Einnahme"} zu Rechnung ${invoice.number}`,
        angabe: parsed.extra.steuer,
        kostenstellen: extraKostenstellen,
      });
    }
    return row!;
  });
}

export interface CashInvoiceCandidate {
  id: string;
  number: string;
  date: string;
  customer: string;
  open: Cents;
  /** Skonto je Stufe, nur solange die Rechnung noch ganz offen ist (wie im Bankabgleich) */
  skonto: SkontoZahlfrist[];
  /** Eine offene Korrektur mindert den Rest: Skonto als ganzer Rest geht dann nicht (#2136) */
  offeneKorrektur: boolean;
}

/** Offene Ausgangsrechnungen in Euro, die sich bar kassieren lassen: dieselben offenen Posten wie im Bankabgleich */
export async function cashInvoiceCandidates(): Promise<CashInvoiceCandidate[]> {
  const items = await openItems();
  return items
    .filter((i) => i.type === "invoice" && i.currency === "EUR" && i.open > 0)
    .map((i) => ({
      id: i.id,
      number: i.number,
      date: i.date,
      customer: i.partyName,
      open: i.open,
      skonto: i.skonto ?? [],
      offeneKorrektur: (i.openCorrections?.length ?? 0) > 0,
    }))
    .sort((a, b) => a.number.localeCompare(b.number));
}

export { documentPaymentList, invoicePaymentList, type InvoicePayment } from "../rechnungen/index.ts";
