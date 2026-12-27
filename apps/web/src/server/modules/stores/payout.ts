import { formatEuro, formatRateMonth, providerMatcher } from "@haben/core";
import { and, asc, eq, inArray, like, or } from "drizzle-orm";
import { z } from "zod";
import { abrufbaresKonto, allocateExchangeDifferenceIn, allocateTransferIn, BankError, storeStatement } from "../bank/index.ts";
import { withActor } from "../../db/actor.ts";
import { bankDuplicateProposalEligibleSql, bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import type { Store } from "../../db/schema.ts";
import { gbrPartnerNumberSchema } from "../stammdaten/index.ts";
import { STORE_LABELS } from "./connections.ts";
import { archivedSettlements } from "./import.ts";
import { googlePayoutFits, googlePayoutOpening } from "./payout-opening.ts";

/*
 * Auszahlung eines App-Stores auf das Bankkonto. Keiner der Berichte nennt sie: Google zahlt den Monatsbetrag einige
 * Wochen nach dem Bericht, Apple alle Währungen eines Fiskalmonats gesammelt in Euro zum Kurs am Zahltag. Haben legt
 * deshalb aus dem Bankeingang die Auszahlung im Konto des Stores an und verbindet beide als Geldtransit. Welche
 * Monatsumsätze die Auszahlung bezahlt, wählst du; Haben schlägt die ältesten noch nicht ausgezahlten vor.
 *
 * - Bei Google darf der Eingang die gewählten Monatsbeträge um Guthaben aus dem Anfangsbestand übersteigen.
 * - Apple: Die Monatsumsätze sind mit dem Umsatzsteuer-Umrechnungskurs umgerechnet, die Zahlung mit Apples Kurs. Die
 *   Differenz bucht Haben als Kursdifferenz (Ertrag oder Aufwand) im Konto des Stores, damit es auf null geht. Eine
 *   Differenz über 10 % der Summe nimmt Haben nicht an: Dann fehlt meist ein Monat oder es ist einer zu viel gewählt.
 * - Auf einem Privatkonto steht an der Stelle der Bank die Privatentnahme (§ 4 Abs. 1 Satz 2 EStG, #2461); im Konto des
 *   Stores bleibt es beim Geldtransit, und die Kursdifferenz bucht Haben wie auf dem Geschäftskonto.
 */

/** Höchste Kursdifferenz bei Apple, als Anteil der gewählten Monatsumsätze */
const MAX_DIFFERENCE_SHARE = 0.1;

/** Feste Referenzen der Monatsumsätze (stores/reports.ts) */
const MONTHLY_REFERENCE: Record<Store, string> = { googleplay: "googleplay-earnings-%", appstore: "appstore-finance-%" };

/** Von welchem Store kommt ein Bankeingang, nach Gegenpartei oder (App Store) Verwendungszweck; null, wenn von keinem */
export function storeOfInflow(counterpartyName: string, purpose: string): Store | null {
  return (["googleplay", "appstore"] as const).find((provider) => providerMatcher({ provider })?.({ counterpartyName, purpose })) ?? null;
}

async function storeAccount(q: typeof db | Tx, store: Store) {
  const [account] = await q
    .select({ id: schema.bankAccounts.id, name: schema.bankAccounts.name })
    .from(schema.bankAccounts)
    .where(abrufbaresKonto(store))
    .orderBy(asc(schema.bankAccounts.createdAt))
    .limit(1);
  return account ?? null;
}

/** Monatsumsätze im Konto des Stores, die noch keine Auszahlung abdeckt, nach Datum */
async function unpaidMonths(q: typeof db | Tx, store: Store, accountId: string) {
  const covered = new Set(
    (await q.select({ covered: schema.storePayouts.covered }).from(schema.storePayouts).where(eq(schema.storePayouts.store, store))).flatMap((r) => r.covered),
  );
  const rows = await q
    .select({
      id: schema.bankTransactions.id,
      bookingDate: schema.bankTransactions.bookingDate,
      amount: schema.bankTransactions.amount,
      purpose: schema.bankTransactions.purpose,
      reference: schema.bankTransactions.bankReference,
      eligible: bankDuplicateProposalEligibleSql.mapWith(Boolean),
    })
    .from(schema.bankTransactions)
    .where(and(eq(schema.bankTransactions.bankAccountId, accountId), like(schema.bankTransactions.bankReference, MONTHLY_REFERENCE[store])))
    .orderBy(asc(schema.bankTransactions.bookingDate), asc(schema.bankTransactions.bankReference));
  const unpaid = rows.filter((r) => r.reference && !covered.has(r.reference)).map((r) => ({ ...r, reference: r.reference! }));
  const months = unpaid.filter((r) => r.eligible);
  const eligibleReferences = new Set(months.map((r) => r.reference));
  // Bei Apple darf eine Währung nicht fehlen. Ein Original mit derselben Referenz reicht aus.
  const blockedDates = new Set(store === "appstore" ? unpaid.filter((r) => !eligibleReferences.has(r.reference)).map((r) => r.bookingDate) : []);
  return { months, blockedDates };
}

/**
 * Vorschlag: bei Google zuerst die ältesten Monate mit genau passender Summe, sonst mit der kleinsten gedeckten Abweichung.
 * Bei Apple alle Umsätze der ältesten Monate, bis die Summe dem Eingang am nächsten kommt.
 */
function suggest(
  store: Store,
  months: { id: string; amount: number; bookingDate: string }[],
  payout: number,
  openingBalance: Awaited<ReturnType<typeof googlePayoutOpening>>,
): string[] {
  let sum = 0;
  // let: Die laufende Summe nach dem Stichtag gehört zum selben Abbruchpunkt wie die Gesamtsumme.
  let monthsAfterCutoff = 0;
  let best: { count: number; distance: number } = { count: 0, distance: Math.abs(payout) };
  for (const [i, month] of months.entries()) {
    sum += month.amount;
    if (openingBalance && month.bookingDate > openingBalance.cutoff) monthsAfterCutoff += month.amount;
    // Umsätze desselben Tages (Apple: Währungen eines Fiskalmonats) gehören zusammen
    if (months[i + 1]?.bookingDate === month.bookingDate) continue;
    const distance = Math.abs(payout - sum);
    if (store === "googleplay" && distance === 0) return months.slice(0, i + 1).map((m) => m.id);
    if (store === "googleplay" && !googlePayoutFits(sum, monthsAfterCutoff, payout, openingBalance?.amount ?? 0)) continue;
    if (distance < best.distance) best = { count: i + 1, distance };
  }
  return months.slice(0, best.count).map((m) => m.id);
}

/** Für die Bankseite: Kann dieser Umsatz als Auszahlung eines Stores übernommen werden, und welche Monate stehen offen? */
export async function storePayoutView(transactionId: string) {
  const [bank] = await db
    .select({
      id: schema.bankTransactions.id,
      amount: schema.bankTransactions.amount,
      bookingDate: schema.bankTransactions.bookingDate,
      counterpartyName: schema.bankTransactions.counterpartyName,
      text: schema.bankTransactions.purpose,
      purpose: schema.bankAccounts.purpose,
      open: bankOpenAmountSql.mapWith(Number),
    })
    .from(schema.bankTransactions)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, schema.bankTransactions.bankAccountId))
    .where(and(eq(schema.bankTransactions.id, transactionId), bankDuplicateProposalEligibleSql));
  if (!bank || bank.purpose === "zahlungsdienstleister" || bank.amount <= 0 || bank.open !== bank.amount) return null;
  const store = storeOfInflow(bank.counterpartyName, bank.text);
  if (!store) return null;
  const account = await storeAccount(db, store);
  if (!account) return { store, label: STORE_LABELS[store], accountName: null, privat: bank.purpose === "privat", openingBalance: null, months: [] };
  const { months, blockedDates } = await unpaidMonths(db, store, account.id);
  const openingBalance = store === "googleplay" ? await googlePayoutOpening(db, account.id, bank.bookingDate) : null;
  const firstBlocked = [...blockedDates].sort()[0];
  const allowedMonths = firstBlocked ? months.filter((month) => month.bookingDate < firstBlocked) : months;
  const suggested = new Set(suggest(store, allowedMonths, bank.amount, openingBalance));
  return {
    store,
    label: STORE_LABELS[store],
    accountName: account.name,
    openingBalance,
    /** Privatkonto: Der Eingang wird als Privatentnahme gebucht, nicht gegen die Bank (#2461) */
    privat: bank.purpose === "privat",
    months: months.map((m) => ({ id: m.id, bookingDate: m.bookingDate, amount: m.amount, purpose: m.purpose, suggested: suggested.has(m.id) })),
  };
}

export type StorePayoutView = NonNullable<Awaited<ReturnType<typeof storePayoutView>>>;

export const storePayoutSchema = z.object({
  transactionId: z.uuid(),
  partnerNumber: gbrPartnerNumberSchema.optional(),
  monthIds: z.array(z.uuid()).min(1).max(60),
});

/**
 * Apple: Jede Währung der gewählten Fiskalmonate mit einem Erlösanteil muss im Konto stehen. Fehlt eine (meist ohne Umrechnungskurs), steckt
 * ihr Erlösanteil in der Zahlung und landete sonst als Kursdifferenz statt als Umsatz an die Store-Gesellschaft.
 */
async function requireAllCurrencies(tx: Tx, accountId: string, chosen: { reference: string }[]) {
  const periods = [...new Set(chosen.map((m) => /^appstore-finance-(\d{4}-\d{2})-/.exec(m.reference)?.[1]).filter((p): p is string => !!p))];
  // Ein Erlösanteil von null (Verkauf und Rückgabe im selben Fiskalmonat) fehlt nicht, auch ohne Kurs
  const settlements = (await archivedSettlements("appstore", periods)).filter((s) => s.net !== 0);
  if (settlements.length === 0) return;
  const rows = await tx
    .select({ reference: schema.bankTransactions.bankReference, eligible: bankDuplicateProposalEligibleSql.mapWith(Boolean) })
    .from(schema.bankTransactions)
    .where(
      and(
        eq(schema.bankTransactions.bankAccountId, accountId),
        inArray(
          schema.bankTransactions.bankReference,
          settlements.map((s) => s.reference),
        ),
      ),
    );
  const present = new Set(rows.filter((row) => row.eligible).map((row) => row.reference));
  const missing = settlements.filter((s) => !present.has(s.reference));
  const blocked = new Set(rows.filter((row) => !row.eligible).map((row) => row.reference));
  const label = (s: (typeof settlements)[number]) => `${s.currency} (Fiskalmonat ${formatRateMonth(s.period)})`;
  const reviewed = missing.filter((s) => blocked.has(s.reference));
  if (reviewed.length > 0) {
    throw new BankError(`Kläre zuerst den Dublettenvermerk zum Erlösanteil ${reviewed.map(label).join(", ")}.`);
  }
  if (missing.length > 0) {
    throw new BankError(
      `Im Konto fehlt noch der Erlösanteil ${missing.map(label).join(", ")}, meist weil der Umsatzsteuer-Umrechnungskurs fehlt. Trage ihn unter Einstellungen › Fremdwährung ein und rufe die Berichte erneut ab; sonst bucht Haben den Anteil als Kursdifferenz.`,
    );
  }
}

async function chosenMonths(tx: Tx, store: Store, accountId: string, monthIds: string[]) {
  // Zwei gleichzeitige Übernahmen sähen sonst dieselben Monate als offen.
  await tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.id, accountId)).for("update");
  // Dublettenentscheidungen sperren die Umsätze ebenfalls nach ID; ihre Wirkung erst danach ermitteln.
  await tx
    .select({ id: schema.bankTransactions.id })
    .from(schema.bankTransactions)
    .where(and(eq(schema.bankTransactions.bankAccountId, accountId), inArray(schema.bankTransactions.id, monthIds)))
    .orderBy(asc(schema.bankTransactions.id))
    .for("update");
  const { months, blockedDates } = await unpaidMonths(tx, store, accountId);
  const chosen = months.filter((month) => monthIds.includes(month.id));
  if (chosen.length !== new Set(monthIds).size)
    throw new BankError("Ein gewählter Monat ist schon ausgezahlt oder gehört nicht zu diesem Konto oder hat einen Dublettenvermerk.");
  if (store === "appstore") {
    await requireAllCurrencies(tx, accountId, chosen);
    if (chosen.some((m) => blockedDates.has(m.bookingDate))) throw new BankError("Kläre zuerst den Dublettenvermerk zum Erlösanteil des Fiskalmonats.");
  }
  return chosen;
}

/** Der Bankeingang einer Auszahlung, gesperrt: ganz offen, von Google Play oder App Store, auf einem Bankkonto */
async function storeInflow(tx: Tx, transactionId: string) {
  // Erst sperren, dann den Dublettenstand lesen: Eine vorherige Entscheidung kann beim Warten wirksam werden.
  await tx.select({ id: schema.bankTransactions.id }).from(schema.bankTransactions).where(eq(schema.bankTransactions.id, transactionId)).for("update");
  const [bank] = await tx
    .select({
      id: schema.bankTransactions.id,
      amount: schema.bankTransactions.amount,
      bookingDate: schema.bankTransactions.bookingDate,
      counterpartyName: schema.bankTransactions.counterpartyName,
      text: schema.bankTransactions.purpose,
      accountName: schema.bankAccounts.name,
      purpose: schema.bankAccounts.purpose,
      open: bankOpenAmountSql.mapWith(Number),
      eligible: bankDuplicateProposalEligibleSql.mapWith(Boolean),
    })
    .from(schema.bankTransactions)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, schema.bankTransactions.bankAccountId))
    .where(eq(schema.bankTransactions.id, transactionId));
  if (!bank) throw new BankError("Umsatz nicht gefunden.");
  if (!bank.eligible) throw new BankError("Kläre zuerst den Dublettenvermerk zum Zahlungseingang.");
  const store = storeOfInflow(bank.counterpartyName, bank.text);
  if (!store || bank.purpose === "zahlungsdienstleister" || bank.amount <= 0)
    throw new BankError("Das ist kein Eingang von Google Play oder App Store auf einem Bankkonto.");
  if (bank.open !== bank.amount) throw new BankError("Der Eingang muss noch ganz offen sein.");
  return { bank, store };
}

async function exchangeDifference(
  tx: Tx,
  store: Store,
  accountId: string,
  bank: { amount: number; bookingDate: string },
  chosen: { amount: number; bookingDate: string }[],
  sum: number,
): Promise<number> {
  const difference = bank.amount - sum;
  if (store === "googleplay") {
    // chosenMonths hält hier die Kontosperre. Zwei Auszahlungen können denselben Bestand nicht zugleich nutzen.
    const opening = difference > 0 ? await googlePayoutOpening(tx, accountId, bank.bookingDate) : null;
    const afterCutoff = opening ? chosen.reduce((total, month) => total + (month.bookingDate > opening.cutoff ? month.amount : 0), 0) : 0;
    if (googlePayoutFits(sum, afterCutoff, bank.amount, opening?.amount ?? 0)) return 0;
    throw new BankError(
      `Die gewählten Monate ergeben ${formatEuro(sum)}, der Eingang ${formatEuro(bank.amount)}. Der Eingang muss zu den Monatsbeträgen und einem gegebenenfalls verfügbaren Guthaben aus dem Anfangsbestand passen.`,
    );
  }
  if (sum <= 0 || Math.abs(difference) > Math.abs(sum) * MAX_DIFFERENCE_SHARE) {
    throw new BankError(
      `Die gewählten Monate ergeben ${formatEuro(sum)}, der Eingang ${formatEuro(bank.amount)}. Eine so große Kursdifferenz nimmt Haben nicht an; fehlt ein Monat oder ist einer zu viel gewählt?`,
    );
  }
  return difference;
}

/**
 * Legt aus dem Bankeingang die Auszahlung im Konto des Stores an, verbindet beide als Geldtransit und bucht bei Apple die
 * Kursdifferenz. Alles in einer Transaktion: Passt etwas nicht, bleibt nichts zurück.
 */
export async function takeOverStorePayout(actor: string, input: z.input<typeof storePayoutSchema>): Promise<{ difference: number }> {
  const data = storePayoutSchema.parse(input);
  return withActor(actor, async (tx) => {
    const { bank, store } = await storeInflow(tx, data.transactionId);
    const label = STORE_LABELS[store];
    const account = await storeAccount(tx, store);
    if (!account) throw new BankError(`Für ${label} gibt es noch kein Konto. Lege es unter Bank › Konto verbinden › Zahlungsdienstleister hinzufügen an.`);
    const chosen = await chosenMonths(tx, store, account.id, data.monthIds);
    const sum = chosen.reduce((s, m) => s + m.amount, 0);
    const difference = await exchangeDifference(tx, store, account.id, bank, chosen, sum);

    const months = chosen.map((m) => m.reference);
    const payoutReference = `${store}-payout-${bank.id}`;
    const differenceReference = `${store}-kursdifferenz-${bank.id}`;
    const transactions = [
      {
        bookingDate: bank.bookingDate,
        amount: -bank.amount,
        currency: "EUR",
        counterpartyName: bank.accountName,
        purpose: `Auszahlung ${label} auf ${bank.accountName} für ${months.join(", ")}`,
        type: "Auszahlung",
        bankReference: payoutReference,
        index: 0,
      },
      ...(difference === 0
        ? []
        : [
            {
              bookingDate: bank.bookingDate,
              amount: difference,
              currency: "EUR",
              counterpartyName: label,
              purpose: `Kursdifferenz ${label}: Zahlung ${formatEuro(bank.amount)}, Monatsbeträge zum Umsatzsteuer-Umrechnungskurs ${formatEuro(sum)}`,
              type: "Kursdifferenz",
              bankReference: differenceReference,
              index: 1,
            },
          ]),
    ];
    await storeStatement(
      tx,
      { format: "store-payout", currency: "EUR", periodFrom: bank.bookingDate, periodTo: bank.bookingDate, transactions, warnings: [] },
      { filename: `Auszahlung ${label} ${bank.bookingDate}`, sha256: payoutReference },
      account.id,
    );
    const created = await tx
      .select({ id: schema.bankTransactions.id, reference: schema.bankTransactions.bankReference })
      .from(schema.bankTransactions)
      .where(
        and(
          eq(schema.bankTransactions.bankAccountId, account.id),
          or(eq(schema.bankTransactions.bankReference, payoutReference), eq(schema.bankTransactions.bankReference, differenceReference)),
        ),
      );
    const payout = created.find((r) => r.reference === payoutReference);
    const differenceRow = created.find((r) => r.reference === differenceReference);
    if (!payout || (difference !== 0 && !differenceRow)) throw new BankError("Die Auszahlung ist im Konto des Stores schon angelegt.");

    await allocateTransferIn(tx, { transactionId: bank.id, counterpartId: payout.id, partnerNumber: data.partnerNumber });
    if (differenceRow) await allocateExchangeDifferenceIn(tx, differenceRow.id);
    await tx.insert(schema.storePayouts).values({
      store,
      bankTransactionId: bank.id,
      payoutTransactionId: payout.id,
      differenceTransactionId: differenceRow?.id ?? null,
      covered: months,
    });
    return { difference };
  });
}
