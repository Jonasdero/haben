// Geldtransit über eine gemeinsame Referenz (#1949): Bankumsatz und Umsatz im Konto des Zahlungsdienstleisters nennen dieselbe Kennung

import {
  aufKontoAngeboten,
  bankKennungen,
  gegenbuchungUeberReferenz,
  gemeinsameReferenz,
  mitReferenzabgleich,
  type OwnAccount,
  type ReferenzSeite,
} from "@haben/core";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { bankDuplicateProposalEligibleSql, bankNotPrivateMarkedSql, bankOpenAmountSql as openAmountSql } from "../../db/bank-open.ts";

type Umsatz = Omit<ReferenzSeite, "provider"> & { id: string; bankAccountId: string };

/** Umsätze dieser Konten, die ein Vorschlag sein dürfen, mit dem, was der Abgleich liest; `auchPrivat` samt den als privat gekennzeichneten */
async function kandidaten(konten: readonly OwnAccount[], auswahl: SQL | undefined, { auchPrivat = false, q = db }: { auchPrivat?: boolean; q?: Db | Tx } = {}) {
  if (konten.length === 0) return [];
  return q
    .select({
      id: schema.bankTransactions.id,
      bankAccountId: schema.bankTransactions.bankAccountId,
      bookingDate: schema.bankTransactions.bookingDate,
      amount: schema.bankTransactions.amount,
      currency: schema.bankTransactions.currency,
      counterpartyName: schema.bankTransactions.counterpartyName,
      purpose: schema.bankTransactions.purpose,
      bankReference: schema.bankTransactions.bankReference,
      endToEndId: schema.bankTransactions.endToEndId,
      open: openAmountSql.mapWith(Number),
      provider: schema.bankAccounts.provider,
    })
    .from(schema.bankTransactions)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, schema.bankTransactions.bankAccountId))
    .where(
      and(
        inArray(
          schema.bankTransactions.bankAccountId,
          konten.map((konto) => konto.id),
        ),
        auswahl,
        bankDuplicateProposalEligibleSql,
        auchPrivat ? undefined : bankNotPrivateMarkedSql,
      ),
    );
}

/** Höchstens fünf Tage vor oder nach diesem Umsatz, wie beim Geldtransit */
const zeitnah = (umsatz: { bookingDate: string }) =>
  sql`${schema.bankTransactions.bookingDate} between ${umsatz.bookingDate}::date - 5 and ${umsatz.bookingDate}::date + 5`;

/** Umsätze mit dem Gegenbetrag (± 5 Tage) auf diesen privaten Konten, auch schon als privat gekennzeichnete (#2864) */
export const gegenbetraegePrivat = (umsatz: { bookingDate: string; amount: number }, konten: readonly OwnAccount[]) =>
  kandidaten(konten, and(eq(schema.bankTransactions.amount, -umsatz.amount), zeitnah(umsatz)), { auchPrivat: true });

export type ReferenzTreffer = { gegenbuchung: Awaited<ReturnType<typeof kandidaten>>[number]; referenz: string; konto: OwnAccount };

const aufDerBank = (konten: readonly OwnAccount[]) => konten.filter((konto) => !konto.provider);
/** Ohne private Konten beim Dienstleister (#2864): Dorthin gibt es vom Bankkonto keinen Geldtransit, nur Entnahme und Einlage */
const beimDienstleister = (konten: readonly OwnAccount[]) => konten.filter((konto) => konto.purpose !== "privat" && mitReferenzabgleich(konto.provider));

/** Die Kennungen eines Umsatzes: beim Dienstleister seine eigene, auf der Bank alle, die er für einen Dienstleister nennt */
const kennungenFuer = (dienstleister: readonly OwnAccount[]) => (umsatz: Umsatz & Pick<ReferenzSeite, "provider">) =>
  umsatz.provider ? (umsatz.endToEndId ? [umsatz.endToEndId] : []) : [...new Set(dienstleister.flatMap((konto) => bankKennungen(konto.provider, umsatz)))];

/** Findet zu einem Umsatz die mit einer gemeinsamen Kennung, ohne ihn mit jedem gleich hohen zu vergleichen */
function nachKennung<T extends Umsatz & Pick<ReferenzSeite, "provider">>(umsaetze: readonly T[], kennungenVon: ReturnType<typeof kennungenFuer>) {
  const index = new Map<string, T[]>();
  for (const umsatz of umsaetze) {
    for (const kennung of kennungenVon(umsatz)) {
      const bisher = index.get(kennung);
      if (bisher) bisher.push(umsatz);
      else index.set(kennung, [umsatz]);
    }
  }
  return (umsatz: Parameters<typeof kennungenVon>[0]): T[] => kennungenVon(umsatz).flatMap((kennung) => index.get(kennung) ?? []);
}

/**
 * Das Gegenstück zu jedem Umsatz, von der Bank und vom Konto des Dienstleisters aus, mit höchstens drei Abfragen für alle. Es
 * zählt nur, wenn es auf beiden Seiten eindeutig ist, auch gegenüber Umsätzen, die der Aufrufer nicht kennt (andere Konten,
 * Suche): Nennen zwei Bankumsätze dieselbe Kennung oder einer zwei Kennungen mit je einem Gegenstück, bekommt keiner eines.
 * Umsätze auf einem privaten Konto fehlen, dort bietet der Abgleich keinen Geldtransit an (#873); Gegenstück können sie sein.
 */
export async function referenzGegenbuchungen(
  umsaetze: readonly Umsatz[],
  konten: readonly OwnAccount[],
  q: Db | Tx = db,
): Promise<Map<string, ReferenzTreffer>> {
  const dienstleister = beimDienstleister(konten);
  if (dienstleister.length === 0) return new Map();
  const quellen = new Map([...aufDerBank(konten), ...dienstleister].filter((k) => aufKontoAngeboten("geldtransit", k.purpose)).map((k) => [k.id, k]));
  const offene = umsaetze.flatMap((umsatz) => {
    const konto = quellen.get(umsatz.bankAccountId);
    return konto && umsatz.open === umsatz.amount ? [{ ...umsatz, provider: konto.provider ?? null }] : [];
  });
  const kennungenVon = kennungenFuer(dienstleister);
  const kennungen = new Set(offene.flatMap(kennungenVon));
  if (kennungen.size === 0) return new Map();
  // Ein Array-Parameter statt einer Liste: Alle gleich hohen Umsätze können mehr sein, als der Treiber Parameter je Abfrage nimmt
  const mitKennung = (gesucht: Iterable<string>) =>
    kandidaten(dienstleister, sql`${schema.bankTransactions.endToEndId} = any(${sql.param([...gesucht])}::text[])`, { q });
  const gesucht = await mitKennung(kennungen);
  if (gesucht.length === 0) return new Map();
  const gegenbetraege = [...new Set(gesucht.map((umsatz) => -umsatz.amount))];
  const bank = (await kandidaten(aufDerBank(konten), inArray(schema.bankTransactions.amount, gegenbetraege), { q })).filter((umsatz) =>
    kennungenVon(umsatz).some((kennung) => kennungen.has(kennung)),
  );
  // Nennt eine Bankzeile noch andere Kennungen, gehören auch deren Umsätze zum Vergleich
  const alle = new Set([...kennungen, ...bank.flatMap(kennungenVon)]);
  const dort = alle.size > kennungen.size ? await mitKennung(alle) : gesucht;
  const [ausDort, ausBank] = [nachKennung(dort, kennungenVon), nachKennung(bank, kennungenVon)];
  return new Map(
    offene.flatMap((umsatz) => {
      const [eigene, andere] = umsatz.provider ? [ausDort, ausBank] : [ausBank, ausDort];
      const treffer = gegenbuchungUeberReferenz(umsatz, andere(umsatz));
      const konto = konten.find((k) => k.id === treffer?.gegenbuchung.bankAccountId);
      if (!treffer || !konto || gegenbuchungUeberReferenz(treffer.gegenbuchung, eigene(treffer.gegenbuchung))?.gegenbuchung.id !== umsatz.id) return [];
      return [[umsatz.id, { ...treffer, konto }] as const];
    }),
  );
}

/**
 * Umsätze mit dem Gegenbetrag (± 5 Tage), die nach ihrer Referenz zu einem anderen offenen Umsatz gehören als zu diesem. Der
 * Vorschlag über Betrag und Datum lässt sie aus: Sonst verlöre der andere sein Gegenstück, und Haben schlüge an ihm wieder den
 * Beleg vor. Eine andere Kennung allein genügt dafür nicht.
 */
export async function anderswoVergeben(umsatz: Umsatz & { bookingDate: string }, konto: OwnAccount, konten: readonly OwnAccount[]): Promise<Set<string>> {
  const seiten = [aufDerBank(konten), beimDienstleister(konten)] as const;
  const [eigene, andere] = konto.provider ? seiten.toReversed() : seiten;
  const gegenstuecke = await kandidaten(andere!, and(eq(schema.bankTransactions.amount, -umsatz.amount), zeitnah(umsatz)));
  if (gegenstuecke.length === 0) return new Set();
  const gleiche = nachKennung(await kandidaten(eigene!, eq(schema.bankTransactions.amount, umsatz.amount)), kennungenFuer(beimDienstleister(konten)));
  const vergeben = gegenstuecke.filter((gegenstueck) => {
    const partner = gleiche(gegenstueck).filter((anderer) => gemeinsameReferenz(anderer, gegenstueck));
    return partner.length > 0 && partner.every((anderer) => anderer.id !== umsatz.id);
  });
  return new Set(vergeben.map((gegenstueck) => gegenstueck.id));
}

/** Umsätze dieser Konten über diesen Betrag, die über die Referenz schon ein Gegenstück haben */
export async function ueberReferenzVergeben(betrag: number, kontoIds: readonly string[], konten: readonly OwnAccount[]): Promise<Set<string>> {
  const umsaetze = await kandidaten(
    konten.filter((konto) => kontoIds.includes(konto.id)),
    eq(schema.bankTransactions.amount, betrag),
  );
  return new Set((await referenzGegenbuchungen(umsaetze, konten)).keys());
}
