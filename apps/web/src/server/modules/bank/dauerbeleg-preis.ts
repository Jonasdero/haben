import { addDays, belegeMitAnderemBetrag, type Cents, dauerbelegSummen, PREIS_MAX_TAGE } from "@haben/core";
import { and, asc, between, eq, isNotNull, lt, type SQL } from "drizzle-orm";
import { bankAccountIncludedSql, bankDuplicateProposalEligibleSql, bankNotPrivateMarkedSql, bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { ownAccounts } from "./accounts.ts";
import { pendingDauerbelegItems } from "./dauerbeleg-vorschlaege.ts";
import { referenzGegenbuchungen } from "./geldtransit-referenz.ts";

/*
 * Anders abgebucht als im Dauerbeleg (#4053), nur lesend: der Hinweis am Umsatz und die Aufgabe der Übersicht. Welcher
 * Umsatz zu welchem Beleg passt, entscheidet belegeMitAnderemBetrag in @haben/core.
 */

type Umsatz = Pick<typeof schema.bankTransactions.$inferSelect, "amount" | "bookingDate" | "counterpartyIban" | "currency">;
type Offen = Awaited<ReturnType<typeof pendingDauerbelegItems>>;

/** Ein ungebuchter Beleg aus einem Dauerbeleg, für den ein anderer Betrag abgebucht wurde */
export interface DauerbelegPreis {
  belegId: string;
  dauerbelegId: string;
  name: string;
  termin: string;
  /** Betrag am Beleg */
  bisher: Cents;
  /** Abgebuchter Betrag */
  neu: Cents;
  /** Der Dauerbeleg trägt den neuen Betrag schon, nur der angelegte Beleg noch nicht */
  dauerbelegAngepasst: boolean;
  /** Ob der neue Betrag in den Dauerbeleg passt: nicht bei einem beendeten und nicht, wenn der Beleg auf § 13b oder Erwerb umgestellt ist */
  uebernehmbar: boolean;
}

function preiseZu(tx: Umsatz, offen: Offen): DauerbelegPreis[] {
  if (tx.currency !== "EUR") return [];
  const belege = offen.filter((b) => b.currency === "EUR").map((b) => ({ ...b, dauerbelegId: b.vorlage.id }));
  const neu = Math.abs(tx.amount);
  const preise = belegeMitAnderemBetrag(tx, belege).map(({ item, vorlage, selfAssessed }) => {
    const dauerbelegAngepasst = dauerbelegSummen(vorlage.amounts).gross === neu;
    return {
      belegId: item.id,
      dauerbelegId: vorlage.id,
      name: vorlage.name,
      termin: item.date,
      bisher: Math.abs(item.open),
      neu,
      dauerbelegAngepasst,
      uebernehmbar: !dauerbelegAngepasst && !selfAssessed && vorlage.status !== "beendet",
    };
  });
  // Ist einer der Dauerbelege schon angepasst, ist geklärt, welcher gemeint war
  const angepasst = preise.filter((p) => p.dauerbelegAngepasst);
  return angepasst.length > 0 ? angepasst : preise;
}

/**
 * Wann ein Umsatz den Hinweis trägt, für den Umsatz und die Übersicht dieselbe Bedingung: eine Abbuchung, ganz offen, ohne
 * Verdacht auf Doppelimport und ohne dieselbe Referenz im Konto des Dienstleisters (#1949), dort gehört der Beleg zur Zahlung
 */
async function umsaetzeMitHinweis(auswahl: SQL | undefined, offen: Offen, zaehlt: (preis: DauerbelegPreis) => boolean = () => true) {
  const { id, bankAccountId, amount, bookingDate, currency, counterpartyName, counterpartyIban, purpose, bankReference, endToEndId } = schema.bankTransactions;
  const umsaetze = await db
    .select({ id, bankAccountId, amount, bookingDate, currency, counterpartyName, counterpartyIban, purpose, bankReference, endToEndId, open: amount })
    .from(schema.bankTransactions)
    .where(and(auswahl, lt(amount, 0), isNotNull(counterpartyIban), eq(bankOpenAmountSql, amount), bankDuplicateProposalEligibleSql))
    .orderBy(asc(bookingDate), asc(id));
  const treffer = umsaetze.filter((tx) => preiseZu(tx, offen).some(zaehlt));
  if (treffer.length === 0) return [];
  const beimDienstleister = await referenzGegenbuchungen(treffer, await ownAccounts());
  return treffer.filter((tx) => !beimDienstleister.has(tx.id));
}

/** Für das Feld neben der Liste */
export async function dauerbelegPreise(umsatzId: string): Promise<DauerbelegPreis[]> {
  const offen = await pendingDauerbelegItems();
  const [umsatz] = await umsaetzeMitHinweis(eq(schema.bankTransactions.id, umsatzId), offen);
  return umsatz ? preiseZu(umsatz, offen) : [];
}

/** Nur, was die Übersicht zeigt: der älteste Umsatz und wie viele es sind. Alle wären bei vielen Dauerbelegen eines Lieferanten sehr groß */
export interface UmsaetzeMitNeuemPreis {
  anzahl: number;
  umsatzId: string;
  bookingDate: string;
  preise: Pick<DauerbelegPreis, "name" | "bisher" | "neu">[];
}

/** Für „Zu erledigen“: alle mit Hinweis, außer privat gekennzeichnet, Konto ausgeschlossen oder Dauerbeleg schon angepasst; ohne einen `null` */
export async function umsaetzeMitNeuemPreis(): Promise<UmsaetzeMitNeuemPreis | null> {
  // Ohne IBAN am Lieferanten passt keiner; dann bleibt der Übersicht die Abfrage der Umsätze erspart
  const offen = (await pendingDauerbelegItems()).filter((b) => b.item.partyIbans.length > 0);
  const termine = offen.map((b) => b.item.date).sort();
  const [erster] = termine;
  if (!erster) return null;
  const betroffen = await umsaetzeMitHinweis(
    and(
      between(schema.bankTransactions.bookingDate, addDays(erster, -PREIS_MAX_TAGE), addDays(termine.at(-1)!, PREIS_MAX_TAGE)),
      bankNotPrivateMarkedSql,
      bankAccountIncludedSql("bank_transactions.bank_account_id"),
    ),
    offen,
    (preis) => !preis.dauerbelegAngepasst,
  );
  const [aeltester] = betroffen;
  if (!aeltester) return null;
  const preise = preiseZu(aeltester, offen).map(({ name, bisher, neu }) => ({ name, bisher, neu }));
  return { anzahl: betroffen.length, umsatzId: aeltester.id, bookingDate: aeltester.bookingDate, preise };
}
