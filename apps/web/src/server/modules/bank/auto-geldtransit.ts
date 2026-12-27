// Umbuchungen zwischen eigenen Konten ohne Klick als Geldtransit buchen (#4057), wenn beide Konten es eingeschaltet haben

import { eindeutigeGegenbuchung } from "@haben/core";
import { and, asc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { BESTAETIGEN_HOECHSTENS } from "../../../lib/bestaetigen-grenze.ts";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { datumGesperrt, periodReported } from "../buchhaltung/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { ownAccounts } from "./accounts.ts";
import { type AutoLauf, zeitraumGemeldet } from "./auto-meldungen.ts";
import { ohneOffenenKonflikt, zugeordnet } from "./auto-umsaetze.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "./auto-zuordnung-kennzeichen.ts";
import { externeHerkunft } from "./externe-herkunft.ts";
import { openItems } from "./offene-posten.ts";
import { lockTransactions } from "./payment-booking.ts";
import { listTransactions, offeneMitBetrag } from "./transaction-list.ts";
import { allocateTransferIn } from "./transfers.ts";
import { offeneUebertragsKandidaten } from "./uebertrag-kandidaten.ts";
import { mitHinweisen } from "./umsatzauswahl.ts";
import { vorschlagsverteilung } from "./vorschlaege-verteilen.ts";

/** Eingeschaltet, weder stillgelegt noch ausgeschlossen, wie bei den Zahlungseingängen (auto-zuordnung.ts) */
const mitAutomatik = (konto: Record<"autoTransferEnabled" | "closedOn" | "excludedAt", AnyPgColumn>) =>
  and(eq(konto.autoTransferEnabled, true), isNull(konto.closedOn), isNull(konto.excludedAt));

interface Seite {
  id: string;
  bankAccountId: string;
  bookingDate: string;
  amount: number;
  counterpartyName: string;
}

interface Paar {
  abgang: Seite;
  zugang: Seite;
}

/**
 * Paare in Euro, deren Seiten sich gegenseitig als Gegenkonto nennen und beide nie zugeordnet waren: Wer eine Zuordnung
 * aufhebt, hat entschieden. Strenger als der Vorschlag, dem die IBAN auf einer Seite reicht und den ein ungeklärter Konflikt aus
 * dem Bankabruf nicht aufhält. Ob das Paar offen und eindeutig ist, sagt danach der Vorschlag selbst (`vorgeschlagen`).
 */
async function moeglichePaare(): Promise<Paar[]> {
  const ab = alias(schema.bankTransactions, "ab");
  const zu = alias(schema.bankTransactions, "zu");
  const vonKonto = alias(schema.bankAccounts, "von_konto");
  const nachKonto = alias(schema.bankAccounts, "nach_konto");
  const seite = (t: typeof ab | typeof zu) => ({
    id: t.id,
    bankAccountId: t.bankAccountId,
    bookingDate: t.bookingDate,
    amount: t.amount,
    counterpartyName: t.counterpartyName,
  });
  const nieZugeordnet = (t: typeof ab | typeof zu) =>
    notExists(db.select({ id: schema.allocations.id }).from(schema.allocations).where(eq(schema.allocations.transactionId, t.id)));
  return db
    .select({ abgang: seite(ab), zugang: seite(zu) })
    .from(ab)
    .innerJoin(vonKonto, and(eq(vonKonto.id, ab.bankAccountId), mitAutomatik(vonKonto)))
    .innerJoin(nachKonto, and(eq(nachKonto.iban, ab.counterpartyIban), mitAutomatik(nachKonto)))
    .innerJoin(
      zu,
      and(
        eq(zu.bankAccountId, nachKonto.id),
        eq(zu.counterpartyIban, vonKonto.iban),
        sql`${zu.amount} = -${ab.amount}`,
        sql`${zu.bookingDate} between ${ab.bookingDate} - 5 and ${ab.bookingDate} + 5`,
      ),
    )
    .where(
      and(
        sql`${ab.amount} < 0`,
        eq(ab.currency, "EUR"),
        eq(zu.currency, "EUR"),
        nieZugeordnet(ab),
        nieZugeordnet(zu),
        ohneOffenenKonflikt(ab.id),
        ohneOffenenKonflikt(zu.id),
      ),
    )
    .orderBy(asc(ab.bookingDate), asc(ab.id), asc(zu.id));
}

/**
 * Die Paare, die auch die Liste auf beiden Seiten genau so vorschlägt: ganz offen, ohne Dublettenverdacht, ohne zweite
 * Möglichkeit, weder als Umbuchung noch als Zahlung eines offenen Postens über denselben Betrag
 */
async function vorgeschlagen(paare: readonly Paar[]): Promise<Paar[]> {
  const ids = [...new Set(paare.flatMap(({ abgang, zugang }) => [abgang.id, zugang.id]))];
  const konten = [...new Set(paare.flatMap(({ abgang, zugang }) => [abgang.bankAccountId, zugang.bankAccountId]))];
  const [umsaetze, items, own, extern] = await Promise.all([
    listTransactions(konten, "offen", "", undefined, undefined, ids),
    openItems(),
    ownAccounts(),
    externeHerkunft(ids),
  ]);
  const gegenbuchung = new Map(
    (await mitHinweisen(umsaetze, items, own, own)).flatMap(({ id, bestaetigung }) =>
      bestaetigung && "transfer" in bestaetigung ? [[id, bestaetigung.transfer.counterpartId] as const] : [],
    ),
  );
  return paare.filter(
    ({ abgang, zugang }) =>
      gegenbuchung.get(abgang.id) === zugang.id && gegenbuchung.get(zugang.id) === abgang.id && !extern.has(abgang.id) && !extern.has(zugang.id),
  );
}

/**
 * Ob beide Seiten noch so vorgeschlagen würden wie bei der Auswahl: Seitdem kann ein Import einen zweiten Umsatz gebracht haben
 * oder eine Rechnung oder ein Beleg über den Betrag offen geworden sein
 */
async function nochVorgeschlagen(tx: Tx, { abgang, zugang }: Paar): Promise<boolean> {
  const own = await ownAccounts(tx);
  const [von, bis] = [abgang.bookingDate, zugang.bookingDate].toSorted();
  const vorrat = await offeneUebertragsKandidaten([abgang.amount, zugang.amount], von!, bis!, tx);
  const selbst = vorrat.find((umsatz) => umsatz.id === abgang.id);
  if (!selbst || eindeutigeGegenbuchung(selbst, (id) => own.find((k) => k.id === id)?.iban, vorrat)?.id !== zugang.id) return false;
  const seiten = (await offeneMitBetrag([abgang.amount, zugang.amount], tx)).filter(({ id }) => id === abgang.id || id === zugang.id);
  const posten = await vorschlagsverteilung(await openItems(tx), own, tx)(seiten);
  return seiten.length === 2 && seiten.every(({ id }) => !posten.get(id)?.length);
}

/**
 * Bucht beide Seiten wie „Beide Seiten als Geldtransit buchen“; false, wenn eine inzwischen zugeordnet ist, ein Konto den Haken
 * nicht mehr hat oder ein weiterer Umsatz oder offener Posten in Frage kommt. Die Sperre an den Konten, vor der an den Umsätzen
 * wie beim Import, hält Haken und Umsätze bis zur Buchung so.
 */
function paarBuchen({ abgang, zugang }: Paar): Promise<boolean> {
  return withActor(AUTO_ZUORDNUNG_ACTOR, async (tx) => {
    const a = schema.bankAccounts;
    const konten = await tx
      .select({ id: a.id })
      .from(a)
      .where(and(inArray(a.id, [abgang.bankAccountId, zugang.bankAccountId]), mitAutomatik(a)))
      .orderBy(asc(a.id))
      .for("share");
    if (konten.length !== 2) return false;
    const ids = [abgang.id, zugang.id];
    await lockTransactions(tx, ids);
    if ((await zugeordnet(ids, tx)) || !(await nochVorgeschlagen(tx, { abgang, zugang }))) return false;
    await allocateTransferIn(tx, { transactionId: abgang.id, counterpartId: zugang.id });
    return true;
  });
}

/** Die erste Seite in einem schon gemeldeten Zeitraum; dorthin bucht die Automatik wie bei den Zahlungseingängen nicht */
async function schonGemeldet({ abgang, zugang }: Paar): Promise<Seite | null> {
  if (await periodReported(db, abgang.bookingDate)) return abgang;
  return (await periodReported(db, zugang.bookingDate)) ? zugang : null;
}

/** Vor der Eröffnung, in einem abgeschlossenen Jahr oder nach einem Wechsel des Kontenrahmens: Dorthin bucht auch niemand von Hand, also ohne Meldung */
async function unbuchbar({ abgang, zugang }: Paar): Promise<boolean> {
  const firma = await loadCompany();
  return (await datumGesperrt(db, firma, abgang.bookingDate)) !== null || (await datumGesperrt(db, firma, zugang.bookingDate)) !== null;
}

async function umbuchungBuchen(paar: Paar): Promise<AutoLauf> {
  if (await unbuchbar(paar)) return { gebucht: 0, meldungen: [] };
  const gemeldet = await schonGemeldet(paar);
  if (gemeldet) return { gebucht: 0, meldungen: [zeitraumGemeldet(gemeldet)] };
  try {
    return { gebucht: (await paarBuchen(paar)) ? 2 : 0, meldungen: [] };
  } catch (error) {
    const { id, counterpartyName, bookingDate } = paar.abgang;
    const umbuchung = `${counterpartyName || "ohne Gegenpartei"} vom ${formatDate(bookingDate)}`;
    const text = `Automatische Zuordnung (Umbuchung ${umbuchung}): ${error instanceof Error ? error.message : "Unbekannter Fehler"}`;
    return { gebucht: 0, meldungen: [{ umsatzId: id, text }] };
  }
}

/** Bucht jedes eindeutige Paar in seiner eigenen Transaktion, die ältesten zuerst; gezählt werden Umsätze, also zwei je Paar */
export async function umbuchungenBuchen(): Promise<AutoLauf> {
  const paare = await moeglichePaare();
  const bloecke = Array.from({ length: Math.ceil(paare.length / BESTAETIGEN_HOECHSTENS) }, (_, i) =>
    paare.slice(i * BESTAETIGEN_HOECHSTENS, (i + 1) * BESTAETIGEN_HOECHSTENS),
  );
  const laeufe: AutoLauf[] = [];
  for (const block of bloecke) for (const paar of await vorgeschlagen(block)) laeufe.push(await umbuchungBuchen(paar));
  return { gebucht: laeufe.reduce((summe, lauf) => summe + lauf.gebucht, 0), meldungen: laeufe.flatMap((lauf) => lauf.meldungen) };
}
