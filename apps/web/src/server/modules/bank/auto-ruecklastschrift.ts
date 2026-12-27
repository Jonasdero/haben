// Eindeutig erkannte Rücklastschriften ohne Klick buchen (#3603), an Bankkonten mit eingeschalteter Zuordnung

import {
  carriesDirectDebitReference,
  type CollectedDirectDebit,
  directDebitReturnCandidates,
  findUnambiguousDirectDebitReturn,
  isDirectDebitCredit,
} from "@haben/core";
import { and, asc, eq, gt, isNull, lt, lte, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { bankDuplicateProposalEligibleSql, bankOpenAmountSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { type AutoLauf, type Meldung, zeitraumGemeldet } from "./auto-meldungen.ts";
import { zugeordnet } from "./auto-umsaetze.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "./auto-zuordnung-kennzeichen.ts";
import { externeHerkunft } from "./externe-herkunft.ts";
import { allocateDirectDebitReturn, collectedDirectDebits } from "./lastschrift-abgleich.ts";

/**
 * Ganz offene, nie zugeordnete Abgänge in Euro, zu denen Haben einen Vorschlag machen darf, die ältesten zuerst, auf allen
 * Konten der Firma. Ohne Zahlungsdienstleister: Dort kommen keine Lastschriften aus Haben an, und Rückbuchungen ordnet eine
 * Person zu (#3714).
 */
async function offeneAbgaenge() {
  const t = schema.bankTransactions;
  const a = schema.bankAccounts;
  return db
    .select({
      id: t.id,
      bankAccountId: t.bankAccountId,
      bookingDate: t.bookingDate,
      amount: t.amount,
      counterpartyName: t.counterpartyName,
      purpose: t.purpose,
      bankReference: t.bankReference,
      endToEndId: t.endToEndId,
      type: t.type,
      counterpartyIban: t.counterpartyIban,
    })
    .from(t)
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .where(
      and(
        isNull(a.excludedAt),
        ne(a.purpose, "zahlungsdienstleister"),
        lt(t.amount, 0),
        eq(t.currency, "EUR"),
        sql`${bankOpenAmountSql} = ${t.amount}`,
        bankDuplicateProposalEligibleSql,
        notExists(db.select({ id: schema.allocations.id }).from(schema.allocations).where(eq(schema.allocations.transactionId, t.id))),
      ),
    )
    .orderBy(asc(t.bookingDate), asc(t.id));
}

const umsatzFelder = {
  amount: schema.bankTransactions.amount,
  bookingDate: schema.bankTransactions.bookingDate,
  counterpartyIban: schema.bankTransactions.counterpartyIban,
  purpose: schema.bankTransactions.purpose,
  bankReference: schema.bankTransactions.bankReference,
  endToEndId: schema.bankTransactions.endToEndId,
};

/** Umsätze, die mit einer nicht aufgehobenen Zuordnung genau den Betrag der Lastschrift auf ihre Rechnung zahlen, bis zu diesem Tag */
async function zahlungenMitBetrag(item: CollectedDirectDebit, bis: string) {
  const z = schema.allocations;
  const gegenzeile = alias(z, "gegenzeile");
  const t = schema.bankTransactions;
  return db
    .select(umsatzFelder)
    .from(z)
    .innerJoin(t, eq(t.id, z.transactionId))
    .where(
      and(
        eq(z.invoiceId, item.invoiceId),
        eq(z.amount, item.amount),
        lte(t.bookingDate, bis),
        isNull(z.reversesId),
        notExists(db.select({ id: gegenzeile.id }).from(gegenzeile).where(eq(gegenzeile.reversesId, z.id))),
      ),
    );
}

/**
 * Eingänge in Euro bis zu diesem Tag, die nicht ganz auf Rechnungen gebucht sind: offene und anders verbuchte, etwa eine
 * doppelte Gutschrift auf Geldtransit
 */
async function eingaengeOhneRechnung(bis: string) {
  const t = schema.bankTransactions;
  const z = schema.allocations;
  const aufRechnungen = sql`(select coalesce(sum(${z.amount}), 0) from ${z} where ${z.transactionId} = ${t.id} and ${z.invoiceId} is not null)`;
  return db
    .select(umsatzFelder)
    .from(t)
    .where(and(gt(t.amount, 0), lte(t.bookingDate, bis), eq(t.currency, "EUR"), sql`${t.amount} > ${aufRechnungen}`));
}

/**
 * Ob der Einzug selbst die Rechnung bezahlt hat. `gutgeschrieben` heißt nur, dass sie bezahlt ist: Hat der Kunde selbst
 * überwiesen und wartet die Gutschrift noch auf ihre Zuordnung, stünde eine bezahlte Rechnung nach der Buchung offen.
 * Sicher ist die Referenz der Lastschrift oder die Summe eines Sammlers mit mehreren Rechnungen, ohne IBAN oder mit der
 * eigenen; steht eine andere da, kann der Kunde beide Rechnungen zusammen überwiesen haben. Kann ein anderer Eingang bis
 * zur Rückgabe die Gutschrift sein, offen oder anders verbucht, entscheidet eine Person.
 */
async function durchEinzugBezahlt({ umsatz, item, items, eigeneIbans }: Ruecklastschrift): Promise<boolean> {
  const istSammelgutschrift = (zahlung: { amount: number; counterpartyIban: string | null }) =>
    zahlung.amount > item.amount && (!zahlung.counterpartyIban || eigeneIbans.includes(zahlung.counterpartyIban));
  const zahlungen = (await zahlungenMitBetrag(item, umsatz.bookingDate)).filter(
    (zahlung) => isDirectDebitCredit(zahlung, item, items) && (carriesDirectDebitReference(zahlung, item) || istSammelgutschrift(zahlung)),
  );
  return zahlungen.length > 0 && !(await eingaengeOhneRechnung(umsatz.bookingDate)).some((eingang) => isDirectDebitCredit(eingang, item, items));
}

interface Ruecklastschrift {
  umsatz: Awaited<ReturnType<typeof offeneAbgaenge>>[number];
  item: CollectedDirectDebit;
  /** Alle Lastschriften aus Haben, für die Summe des Sammlers */
  items: CollectedDirectDebit[];
  eigeneIbans: string[];
}

/**
 * Die Abgänge dieser Konten, die eindeutig eine Lastschrift zurückgeben. Kann ein zweiter offener Abgang dieselbe meinen,
 * auch ungenau oder auf einem anderen Konto, bleiben beide einer Person.
 */
async function eindeutigeRuecklastschriften(kontoIds: readonly string[]): Promise<Ruecklastschrift[]> {
  const items = await collectedDirectDebits();
  if (!items.some((item) => item.state === "gutgeschrieben")) return [];
  const konten = await db.select({ iban: schema.bankAccounts.iban }).from(schema.bankAccounts);
  const eigeneIbans = konten.flatMap(({ iban }) => iban ?? []);
  const abgaenge = (await offeneAbgaenge()).map((umsatz) => ({ umsatz, kandidaten: directDebitReturnCandidates(umsatz, items) }));
  const treffer = abgaenge.flatMap(({ umsatz, kandidaten }) => {
    if (kandidaten.length === 0 || !kontoIds.includes(umsatz.bankAccountId)) return [];
    const item = findUnambiguousDirectDebitReturn(umsatz, items, eigeneIbans)?.item;
    return item && abgaenge.filter((abgang) => abgang.kandidaten.includes(item)).length === 1 ? [{ umsatz, item, items, eigeneIbans }] : [];
  });
  if (treffer.length === 0) return [];
  const extern = await externeHerkunft(treffer.map(({ umsatz }) => umsatz.id));
  return treffer.filter(({ umsatz }) => !extern.has(umsatz.id));
}

/**
 * Bucht jede eindeutige Rücklastschrift wie „Rechnung wieder öffnen“ (`allocateDirectDebitReturn`), jede in ihrer eigenen
 * Transaktion. In einen gemeldeten Zeitraum bucht die Automatik wie bei den Zahlungseingängen nicht (auto-zuordnung.ts).
 */
export async function ruecklastschriftenBuchen(kontoIds: readonly string[]): Promise<AutoLauf> {
  if (kontoIds.length === 0) return { gebucht: 0, meldungen: [] };
  const gebucht: string[] = [];
  const meldungen: Meldung[] = [];
  for (const ruecklastschrift of await eindeutigeRuecklastschriften(kontoIds)) {
    if (!(await durchEinzugBezahlt(ruecklastschrift))) continue;
    const { umsatz, item } = ruecklastschrift;
    if (await periodReported(db, umsatz.bookingDate)) {
      meldungen.push(zeitraumGemeldet(umsatz));
      continue;
    }
    try {
      await allocateDirectDebitReturn(AUTO_ZUORDNUNG_ACTOR, umsatz.id, undefined, item.id);
      gebucht.push(umsatz.id);
    } catch (error) {
      // Hat ein anderer Lauf oder eine Person den Umsatz inzwischen zugeordnet, ist nichts schiefgegangen
      if (await zugeordnet([umsatz.id])) continue;
      meldungen.push({
        umsatzId: umsatz.id,
        text: `Automatische Zuordnung (Rücklastschrift): ${error instanceof Error ? error.message : "Unbekannter Fehler"}`,
      });
    }
  }
  return { gebucht: gebucht.length, meldungen };
}
