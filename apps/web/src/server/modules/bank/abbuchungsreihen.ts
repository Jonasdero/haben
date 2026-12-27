/*
 * Regelmäßige Abbuchungen als Vorschlag für einen Dauerbeleg (#4063). Hier steht, welche Umsätze zählen und wann ein Vorschlag
 * entfällt; die Regel selbst ist `erkenneAbbuchungen` (core). Angelegt wird ein Dauerbeleg nur im Formular
 * (belege/vorlage-aus-umsatz.ts). Die Dauerbelege liest bank direkt, weil es unter belege steht (wie dauerbeleg-vorschlaege.ts).
 */
import {
  type Abbuchung,
  type Abbuchungsreihe,
  addMonthsAnchored,
  dauerbelegPasstZurReihe,
  dauerbelegSummen,
  erkenneAbbuchungen,
  gegenparteiSchluessel,
  type OwnAccount,
  suggestDirectBooking,
  suggestSozialversicherung,
  TAX_OFFICE,
} from "@haben/core";
import { and, eq, gt, sql, type SQL } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { bankAccountIncludedSql, bankDuplicateProposalEligibleSql, bankNeutralizedSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { ownAccounts } from "./accounts.ts";
import { BankError } from "./bank-error.ts";
import { learnedDirectSuggestions } from "./learned-suggestions.ts";

export type { Abbuchungsreihe };

/** Zuordnungen, die einen Dauerbeleg nicht ausschließen: ein Beleg oder direkt auf eine Kategorie. Alles andere ist Transit, Steuer, Darlehen, Lohn, Gebühr oder privat. */
const MIT_BELEG = sql`('document', 'kategorie')`;

/** So weit reicht die Suche zurück: drei Jahre, damit zwei jährliche Abbuchungen auch bei einem lange nicht eingelesenen Konto zählen */
const RUECKBLICK_MONATE = 37;
/** Ein Konto ohne neuen Umsatz seit so vielen Monaten gilt als aufgegeben, dort steht keine Abbuchung mehr aus */
const KONTO_STILL_MONATE = 12;

/** Gewerbesteuer an die Gemeinde: Deren Kasse zieht auch Gebühren und Mieten ein, erst der Verwendungszweck sagt es */
const GEWERBESTEUER = /gewerbesteuer|\bgewst\b/i;

type Zeile = Abbuchung & { bankAccountId: string; purpose: string; andersGebucht: boolean; ohneDauerbeleg: boolean; zugeordnet: boolean };

const vorMonaten = (heute: string, monate: number) => addMonthsAnchored(heute, -monate, Number(heute.slice(8)));

/** Gegenpartei in der Abfrage, nur für die Vorauswahl; genau gruppiert gegenparteiSchluessel (core) */
const parteiSql = (t: Pick<typeof schema.bankTransactions, "counterpartyIban" | "counterpartyName">) =>
  sql<string>`coalesce(nullif(upper(regexp_replace(${t.counterpartyIban}, '\\s', '', 'g')), ''), lower(regexp_replace(btrim(${t.counterpartyName}), '\\s+', ' ', 'g')))`;

/**
 * Abgänge in Euro, deren Gegenpartei und Betrag mehrfach vorkommen; `nur` engt auf eine Gruppe ein. Dubletten, verrechnete
 * Umsätze und private oder ausgeschlossene Konten zählen nicht.
 */
async function ladeAbbuchungen(heute: string, nur?: SQL): Promise<Zeile[]> {
  const t = schema.bankTransactions;
  const gezaehlt = db
    .select({ id: t.id, anzahl: sql<number>`count(*) over (partition by ${t.amount}, ${parteiSql(t)})`.as("anzahl") })
    .from(t)
    .where(and(sql`${t.amount} < 0`, eq(t.currency, "EUR"), sql`${t.bookingDate} >= ${vorMonaten(heute, RUECKBLICK_MONATE)}`, nur))
    .as("gezaehlt");
  const mehrfach = db.select({ id: gezaehlt.id }).from(gezaehlt).where(gt(gezaehlt.anzahl, 1));
  const gueltig = sql`a.transaction_id = ${t}.id and a.reverses_id is null and not exists (select 1 from allocations r where r.reverses_id = a.id)`;
  const rows = await db
    .select({
      id: t.id,
      bankAccountId: t.bankAccountId,
      bookingDate: t.bookingDate,
      amount: t.amount,
      counterpartyName: t.counterpartyName,
      counterpartyIban: t.counterpartyIban,
      purpose: t.purpose,
      eingelesenBis: sql<string>`greatest((select max(x.booking_date) from bank_transactions x where x.bank_account_id = ${t}.bank_account_id), ${vorMonaten(heute, KONTO_STILL_MONATE)}::date)::text`,
      zugeordnet: sql<boolean>`exists (select 1 from allocations a where ${gueltig})`,
      andersGebucht: sql<boolean>`exists (select 1 from allocations a where ${gueltig} and a.kind not in ${MIT_BELEG})`,
      // Aus einem Dauerbeleg, dann gibt es ihn schon; oder mit selbst geschuldeter Steuer (§ 13b, Erwerb), die ein Dauerbeleg nicht trägt
      ohneDauerbeleg: sql<boolean>`exists (select 1 from allocations a join documents d on d.id = a.document_id
        where ${gueltig} and (d.recurring_document_id is not null or d.reverse_charge is not null))`,
    })
    .from(t)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, t.bankAccountId))
    .where(
      and(
        // Als Liste, nicht als Join: Den Umfang der Zählung schätzt Postgres falsch, bei 50.000 Umsätzen liefe die Abfrage Minuten
        sql`${t.id} = any(array(${mehrfach}))`,
        bankAccountIncludedSql("bank_transactions.bank_account_id"),
        sql`${schema.bankAccounts.purpose} <> 'privat'`,
        sql`not ${bankNeutralizedSql}`,
        bankDuplicateProposalEligibleSql,
      ),
    );
  return rows;
}

/** Finanzkasse und Gewerbesteuer, dazu offene Umsätze der Minijob-Zentrale und zwischen eigenen Konten */
function ohneBelegZuBuchen(t: Zeile, konten: OwnAccount[]): boolean {
  // Auch zugeordnet: Die Kfz-Steuer auf einer Kategorie bleibt eine Steuer
  if (TAX_OFFICE.test(t.counterpartyName) || GEWERBESTEUER.test(t.purpose)) return true;
  if (t.zugeordnet) return false;
  const konto = konten.find((k) => k.id === t.bankAccountId);
  return (
    // Jeder Betrag: Es geht um die Gegenpartei, nicht darum, ob gerade Beiträge offen sind
    suggestSozialversicherung(t, -t.amount) !== null || (konto !== undefined && suggestDirectBooking(t, konto, konten) !== null)
  );
}

/** Reihen, deren letzten Umsatz Haben aus früheren Buchungen ohne Beleg vorschlägt, etwa privat: nach einer Erhöhung auch zum neuen Betrag */
async function gelerntOhneBeleg(reihen: Abbuchungsreihe[], umsaetze: Zeile[]): Promise<Set<Abbuchungsreihe>> {
  const jeId = new Map(umsaetze.map((t) => [t.id, t]));
  const letzte = reihen.map((reihe) => ({ reihe, umsatz: jeId.get(reihe.transactionIds[0]!)! })).filter(({ umsatz }) => !umsatz.zugeordnet);
  const gelernt = await learnedDirectSuggestions(letzte.map(({ umsatz }) => umsatz));
  return new Set(letzte.filter(({ umsatz }) => (gelernt.get(umsatz.id)?.kind ?? "kategorie") !== "kategorie").map(({ reihe }) => reihe));
}

/** Bestehende Dauerbelege jeden Stands: Auch einen pausierten oder beendeten setzt man fort, statt ihn neu anzulegen */
async function bestehendeDauerbelege() {
  const r = schema.recurringDocuments;
  const rows = await db
    .select({
      amounts: r.amounts,
      supplierName: r.supplierName,
      contactName: schema.contacts.name,
      iban: schema.contacts.iban,
      recurrence: r.recurrence,
      nextDate: r.nextDate,
      anchorDay: r.anchorDay,
    })
    .from(r)
    .leftJoin(schema.contacts, eq(schema.contacts.id, r.supplierContactId));
  return rows.map(({ amounts, supplierName, contactName, ...d }) => ({
    ...d,
    amount: dauerbelegSummen(amounts).gross,
    namen: [supplierName, contactName ?? ""],
  }));
}

async function reihenAus(umsaetze: Zeile[]): Promise<Abbuchungsreihe[]> {
  if (umsaetze.length === 0) return [];
  const konten = await ownAccounts();
  // Eine einzige anders gebuchte Abbuchung sagt, was die ganze Reihe ist, auch die noch offenen Umsätze
  const gruppe = (t: Zeile) => `${gegenparteiSchluessel(t)}|${t.amount}`;
  const gesperrt = new Set(umsaetze.filter((t) => t.andersGebucht || t.ohneDauerbeleg || ohneBelegZuBuchen(t, konten)).map(gruppe));
  const reihen = erkenneAbbuchungen(umsaetze.filter((t) => !gesperrt.has(gruppe(t))));
  if (reihen.length === 0) return [];
  const [gelernt, dauerbelege, abgelehnt] = await Promise.all([
    gelerntOhneBeleg(reihen, umsaetze),
    bestehendeDauerbelege(),
    db.select({ counterparty: schema.recurringDocumentDismissals.counterparty }).from(schema.recurringDocumentDismissals),
  ]);
  const nichtMehr = new Set(abgelehnt.map((a) => a.counterparty));
  return reihen.filter((r) => !gelernt.has(r) && !nichtMehr.has(r.schluessel) && !dauerbelege.some((d) => dauerbelegPasstZurReihe(r, d)));
}

/** Alle Vorschläge, der nächste Termin zuerst */
export async function dauerbelegReihen(heute: string): Promise<Abbuchungsreihe[]> {
  return reihenAus(await ladeAbbuchungen(heute));
}

/** Der Vorschlag, zu dessen Reihe dieser Umsatz gehört */
export async function dauerbelegReiheZu(transactionId: string, heute: string): Promise<Abbuchungsreihe | null> {
  const t = schema.bankTransactions;
  const [umsatz] = await db
    .select({ amount: t.amount, partei: parteiSql(t) })
    .from(t)
    .where(eq(t.id, transactionId));
  if (!umsatz || umsatz.amount >= 0) return null;
  const reihen = await reihenAus(await ladeAbbuchungen(heute, and(eq(t.amount, umsatz.amount), sql`${parteiSql(t)} = ${umsatz.partei}`)));
  return reihen.find((r) => r.transactionIds.includes(transactionId)) ?? null;
}

/** „Nicht mehr vorschlagen“: gilt für die Gegenpartei des Umsatzes, auch bei anderem Betrag; ein zweites Mal ändert nichts */
export async function dauerbelegNichtVorschlagen(actor: string, transactionId: string): Promise<void> {
  const t = schema.bankTransactions;
  await withActor(actor, async (tx) => {
    const [umsatz] = await tx.select({ counterpartyName: t.counterpartyName, counterpartyIban: t.counterpartyIban }).from(t).where(eq(t.id, transactionId));
    const counterparty = umsatz && gegenparteiSchluessel(umsatz);
    if (!counterparty) throw new BankError("Umsatz nicht gefunden.");
    await tx.insert(schema.recurringDocumentDismissals).values({ counterparty }).onConflictDoNothing();
  });
}
