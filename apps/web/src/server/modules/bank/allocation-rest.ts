// Zahlung unter oder über dem offenen Betrag: Zuordnung samt Ausbuchung des Rests bzw. Kursdifferenz

import { randomUUID } from "node:crypto";
import { BankError } from "./bank-error.ts";
import { type Cents, documentOpen, inCents, invoiceOpen } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { openBooks } from "../buchhaltung/index.ts";
import { schema, type Tx } from "../../db/index.ts";
import { gbrPartnerNumberSchema } from "../stammdaten/index.ts";
import { angezeigterRest, assertAngezeigterRest, bookPart, type Part } from "./allocation.ts";
import { type LockedTransaction, lockPaymentTargets, lockTransaction } from "./payment-booking.ts";
import { settledOn } from "./settled-amounts.ts";
import { bookWriteOff } from "./write-offs.ts";
import { ausbuchungsAnteile, ausfallNachErstattung } from "./ausbuchung-anteile.ts";
import { invoiceTotalsById, offeneKorrekturen } from "../rechnungen/index.ts";
import { ausbuchbarerRest } from "./ausbuchbarer-rest.ts";
import { reassignmentSource } from "./allocation-reassignment.ts";

export const restSchema = z.object({
  transactionId: z.uuid(),
  offen: angezeigterRest,
  partnerNumber: gbrPartnerNumberSchema.optional(),
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("invoice"), invoiceId: z.uuid() }),
    z.object({ kind: z.literal("document"), documentId: z.uuid() }),
  ]),
  rest: z.enum(["skonto", "forderungsausfall", "skontoErhalten", "kursdifferenz"]),
  /** Betrag, den der Knopf als Rest nennt: offener Betrag des Postens (nach `korrekturen`) minus Umsatz */
  restBetrag: inCents(z.number().int()),
  reassignsId: z.uuid().nullish(),
  /** Bei einem aufgeteilten Umsatz kann der Teil für die Kursdifferenz einen anderen Beleg haben. */
  restReassignsId: z.uuid().nullish(),
  /** Nur mit Skonto auf eine Rechnung: offene Korrekturen, die der Kunde vor dem Skonto abgezogen hat (#1398) */
  korrekturen: z.array(z.uuid()).min(1).max(19).optional(),
});

/** Die Bankseite nennt `restBetrag` immer (restSchema); ohne Anzeige, etwa in Tests, gibt es nichts zu vergleichen */
type RestInput = Omit<z.infer<typeof restSchema>, "restBetrag"> & { restBetrag?: Cents };

/**
 * Vergleicht den Rest, der auszubuchen wäre, mit dem angezeigten: Hat sich der Posten geändert (andere Zahlung, Aufhebung), hat
 * ihn niemand gesehen. Jeder Weg ruft das auf, sobald er den Rest unter der Sperre des Postens kennt, möglichst vor der ersten
 * Buchung; sonst meldet sich vorher eine Prüfung, die nur eine Folge der Änderung ist.
 */
type Vergleich = (rest: Cents) => void;

/**
 * Zahlung unter dem offenen Betrag: den offenen Teil des Umsatzes zuordnen und den Rest der Rechnung bzw. des
 * Belegs mit Datum des Umsatzes ausbuchen (Skonto gewährt, Forderungsausfall, Skonto erhalten). Wird die Zuordnung
 * aufgehoben, wird die Ausbuchung mit aufgehoben.
 */
export async function allocateWithRest(actor: string, input: RestInput): Promise<void> {
  await withActor(actor, async (tx) => {
    const company = await openBooks(tx);
    const bank = await lockTransaction(tx, input.transactionId);
    if (bank.open === 0) throw new BankError("Der Umsatz ist schon ganz zugeordnet.");
    assertAngezeigterRest(bank.open, input.offen);
    await bookWithRest(tx, company, bank, input, (rest) => assertAngezeigterRest(rest, input.restBetrag, "Auszubuchen wären"));
  });
}

/** Ordnet zu und bucht den Rest aus */
async function bookWithRest(
  tx: Tx,
  company: Awaited<ReturnType<typeof openBooks>>,
  bank: LockedTransaction,
  input: RestInput,
  vergleichen: Vergleich,
): Promise<void> {
  if (input.rest === "kursdifferenz") {
    return allocateWithExchangeDifference(tx, company, bank, vergleichen, input.target, input.reassignsId, input.restReassignsId, input.partnerNumber);
  }
  if (input.korrekturen) {
    if (input.target.kind !== "invoice" || input.rest !== "skonto") throw new BankError("Korrekturen gehen nur mit Skonto auf eine Rechnung.");
    return allocateWithCorrectionsAndSkonto(tx, company, bank, vergleichen, input.target.invoiceId, input.korrekturen, input.reassignsId, input.partnerNumber);
  }
  const isInvoice = input.target.kind === "invoice";
  if (isInvoice !== (input.rest !== "skontoErhalten")) throw new BankError("Skonto erhalten gilt für Belege, Skonto und Forderungsausfall für Rechnungen.");
  const part: Part =
    input.target.kind === "invoice"
      ? { kind: "invoice", invoiceId: input.target.invoiceId, amount: bank.open }
      : { kind: "document", documentId: input.target.documentId, amount: bank.open };
  const zugeordnet = { ...part, reassignsId: input.reassignsId, partnerNumber: input.partnerNumber };
  // Vor dem Rechnen, bookPart sperrte erst danach: Sonst gälte ein Stand von vor einer gleichzeitigen Erstattung oder Ausbuchung
  if (input.target.kind === "invoice") await lockPaymentTargets(tx, [{ ...input.target, counterpartyIban: bank.counterpartyIban }]);
  const ausfall =
    input.target.kind === "invoice"
      ? await ausfallNachErstattung(tx, input.target.invoiceId, (await ausbuchbarerRest(input.target.invoiceId, tx)).offen - bank.open)
      : undefined;
  const date = await bookPart(tx, company, bank, zugeordnet, null, { ausfall });
  const base = { date, transactionId: bank.id };
  // Der ganze Rest nach der Zahlung, wie angeboten: Mindern offene Korrekturen ihn, weist das Ausbuchen ab und nennt den
  // möglichen Betrag (#2136), statt still weniger auszubuchen und Rechnung und Korrektur offen zu lassen
  const ausgebucht = await bookWriteOff(
    tx,
    company,
    input.target.kind === "invoice"
      ? {
          ...base,
          kind: input.rest as "skonto" | "forderungsausfall",
          invoiceId: input.target.invoiceId,
          amount: (await ausbuchbarerRest(input.target.invoiceId, tx)).offen,
        }
      : { ...base, kind: "skontoErhalten", documentId: input.target.documentId },
    ausfall && { taxShares: ausfall.shares },
  );
  // Erst hier: Das Ausbuchen ermittelt den Rest nach der Zahlung selbst; weicht er ab, geht auch die Zuordnung zurück
  vergleichen(ausgebucht);
}

/**
 * Zahlung „Rechnung minus Korrektur minus Skonto“ (#1398): als Aufteilung jede Korrektur über ihren offenen Betrag und
 * die Rechnung über den Rest des Umsatzes, danach der Rest der Rechnung als gewährtes Skonto. Aufgehoben wird alles
 * zusammen (die Aufteilung samt Ausbuchung).
 */
async function allocateWithCorrectionsAndSkonto(
  tx: Tx,
  company: Awaited<ReturnType<typeof openBooks>>,
  bank: LockedTransaction,
  vergleichen: Vergleich,
  invoiceId: string,
  korrekturen: readonly string[],
  reassignsId?: string | null,
  partnerNumber?: number,
): Promise<void> {
  if (bank.amount <= 0) throw new BankError("Korrekturen und Skonto gibt es nur bei einem Zahlungseingang.");
  await lockPaymentTargets(
    tx,
    [invoiceId, ...korrekturen].map((id) => ({ kind: "invoice", invoiceId: id, counterpartyIban: bank.counterpartyIban })),
  );
  const [invoice] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
  if (invoice?.kind !== "rechnung" || invoice.status !== "final") throw new BankError("Rechnung nicht zuordenbar.");
  // Wie im Abgleich (skontoNachKorrektur): Skonto nur auf die noch ganz offene Rechnung
  if ((await settledOn(tx, "invoice_id", invoice.id)) !== 0)
    throw new BankError(`Rechnung ${invoice.number} ist schon teilweise bezahlt; Skonto gibt es nur auf den ganzen Betrag.`);
  // Alle offenen Korrekturen der Rechnung, nicht eine Auswahl: Eine übergangene bliebe offen, und ihre spätere Erstattung
  // minderte das Entgelt neben dem Skonto ein zweites Mal
  const parts: Part[] = (await offeneKorrekturen(invoice.id, tx)).map((k) => ({ kind: "invoice", invoiceId: k.id, amount: k.open }));
  const gewaehlt = new Set(korrekturen);
  if (parts.length !== gewaehlt.size || parts.some((p) => p.kind === "invoice" && !gewaehlt.has(p.invoiceId))) {
    throw new BankError("Die gewählten Korrekturen passen nicht zu den offenen Korrekturen der Rechnung. Bitte die Ansicht neu laden.");
  }
  const invoiceAmount = bank.open - parts.reduce((sum, p) => sum + p.amount, 0);
  const skonto = invoiceOpen({ ...invoice, paid: 0, cancelled: false }) - invoiceAmount;
  if (skonto <= 0) throw new BankError(`Die Zahlung deckt Rechnung ${invoice.number} samt Korrekturen; es bleibt kein Skonto.`);
  // Das Skonto mindert die Entgelte nach den Korrekturen (§ 17 Abs. 1 Satz 1 UStG, #1586), nicht den Mix der Rechnung. Es
  // bucht zuerst; die Zuordnung danach schließt die Rechnung ab und bekommt so genau den Rest (settlementTaxShares).
  const totals = (await invoiceTotalsById([invoice.id], tx)).get(invoice.id)!;
  const anteile = await ausbuchungsAnteile(tx, invoice.id, totals, skonto, false);
  if (!anteile) {
    throw new BankError(
      "Skonto nach einer Korrektur geht nur, wenn die Korrekturen keinen Steuersatz haben, den die Rechnung nicht hat. Teile den Umsatz auf und buche den Rest einzeln.",
    );
  }
  vergleichen(skonto);
  const source = await reassignmentSource(tx, bank.id, invoiceAmount, reassignsId);
  const date = source?.date ?? bank.bookingDate;
  await bookWriteOff(tx, company, { kind: "skonto", invoiceId, date, transactionId: bank.id, amount: skonto }, { taxShares: anteile.shares });
  const splitId = randomUUID();
  await bookPart(tx, company, bank, { kind: "invoice", invoiceId, amount: invoiceAmount, reassignsId, partnerNumber }, splitId);
  for (const part of parts) await bookPart(tx, company, bank, { ...part, partnerNumber }, splitId);
}

/**
 * Zahlung auf eine Rechnung bzw. einen Beleg in Fremdwährung, deren Euro-Betrag vom umgerechneten offenen Betrag abweicht.
 * Weniger als offen: Zahlung zuordnen, Rest als Kursdifferenz ausbuchen. Mehr als offen: als Aufteilung den offenen
 * Betrag auf die Rechnung bzw. den Beleg und den Überschuss als Kursdifferenz. Die Umsatzsteuer bleibt unverändert.
 */
async function allocateWithExchangeDifference(
  tx: Tx,
  company: Awaited<ReturnType<typeof openBooks>>,
  bank: LockedTransaction,
  vergleichen: Vergleich,
  target: z.infer<typeof restSchema>["target"],
  reassignsId?: string | null,
  restReassignsId?: string | null,
  partnerNumber?: number,
): Promise<void> {
  // Vor dem Lesen des offenen Betrags: Eine gerade laufende Aufhebung änderte ihn sonst noch vor der Buchung
  await lockPaymentTargets(tx, [{ ...target, counterpartyIban: bank.counterpartyIban }]);
  let open: number;
  if (target.kind === "invoice") {
    const [invoice] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, target.invoiceId));
    if (invoice?.status !== "final") throw new BankError("Rechnung nicht zuordenbar.");
    if (invoice.currency === "EUR") throw new BankError("Eine Kursdifferenz gibt es nur bei Rechnungen in Fremdwährung.");
    open = invoiceOpen({ ...invoice, paid: await settledOn(tx, "invoice_id", invoice.id), cancelled: false });
  } else {
    const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, target.documentId));
    if (doc?.status !== "gebucht") throw new BankError("Der Beleg muss erst gebucht sein.");
    if (doc.currency === "EUR") throw new BankError("Eine Kursdifferenz gibt es nur bei Belegen in Fremdwährung.");
    open = documentOpen(doc.gross, await settledOn(tx, "document_id", doc.id));
  }
  if (open === 0 || Math.sign(open) !== Math.sign(bank.open)) throw new BankError("Die Zahlung passt nicht zum offenen Betrag.");
  vergleichen(open - bank.open);
  const toTarget = (amount: number): Part =>
    target.kind === "invoice" ? { kind: "invoice", invoiceId: target.invoiceId, amount } : { kind: "document", documentId: target.documentId, amount };
  if (Math.abs(bank.open) <= Math.abs(open)) {
    const date = await bookPart(tx, company, bank, { ...toTarget(bank.open), reassignsId, partnerNumber }, null);
    if (bank.open !== open) {
      await bookWriteOff(tx, company, {
        kind: "kursdifferenz",
        date,
        transactionId: bank.id,
        ...(target.kind === "invoice" ? { invoiceId: target.invoiceId } : { documentId: target.documentId }),
      });
    }
  } else {
    // Wird die Aufteilung aufgehoben, dann ganz (reverseAllocation)
    const splitId = randomUUID();
    await bookPart(tx, company, bank, { ...toTarget(open), reassignsId, partnerNumber }, splitId);
    await bookPart(tx, company, bank, { kind: "kursdifferenz", amount: bank.open - open, reassignsId: restReassignsId, partnerNumber }, splitId);
  }
}
