import {
  distribute,
  gewinnermittlungAmTag,
  korrekturNachStand,
  nachKost1,
  schlussErloesPositionen,
  type InvoiceRevenuePosition,
  type Kost1Betrag,
  type TaxBreakdown,
} from "@haben/core";
import { and, asc, eq, inArray, lt, ne } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { abzuegeZurLeistung, anzahlungZurLeistung } from "./advance-deductions.ts";
import { bilanzWechsel } from "./advance-transition-plan.ts";
import { family } from "./advance-vat-kette.ts";
import { erloesKennung, erloesPositionen, fruehereVerteilung, gebuchteErloese } from "./erloese-wie-gebucht.ts";
import { abzuegeDerPositionen, belegpositionen, oderJeSatz, traegtKostenstelle, type Belegpositionen } from "./erloes-positionen.ts";
import { invoiceTotalsById } from "./invoice-taxes.ts";
import type { Invoice } from "./invoices.ts";

/*
 * Erlöse je Kostenstelle rund um eine Schlussrechnung (#4140), in der Währung ihres Belegs: nach den Abzügen, in ihren Korrekturen
 * und im Storno von beiden. Frühere Versionen verteilten auch eine Teilleistung nach den Leistungen und buchten eine Korrektur, wie
 * sie eingegeben ist. Was so gebucht ist, bleibt: Storno, Bilanzplan und die nächste Korrektur folgen der Buchung.
 */

type Erloese = InvoiceRevenuePosition[];

const { invoices } = schema;

const negiert = (erloese: Erloese): Erloese => erloese.map((erloes) => ({ ...erloes, net: -erloes.net }));

/** Von mehreren möglichen Verteilungen die gebuchte; die erste, wenn der Beleg noch nicht gebucht ist */
async function wieGebucht<T>(q: Db | Tx, belegId: string, varianten: [T, ...T[]], inEuro: (variante: T) => Erloese): Promise<T> {
  const kennungen = varianten.map((variante) => erloesKennung(inEuro(variante)));
  if (new Set(kennungen).size === 1) return varianten[0];
  const gebucht = await gebuchteErloese(q, belegId);
  return varianten[kennungen.findIndex((kennung) => gebucht.includes(kennung))] ?? varianten[0];
}

/** Ein Ersatz bucht nichts (advanceInvoicePosting): Der Erlös steht an der ersten Schlussrechnung der Kette */
async function gebuchteSchlussrechnung(q: Db | Tx, schlussrechnung: Invoice): Promise<Invoice> {
  if (!schlussrechnung.replacesInvoiceId) return schlussrechnung;
  const [ersetzt] = await q.select().from(invoices).where(eq(invoices.id, schlussrechnung.replacesInvoiceId));
  return gebuchteSchlussrechnung(q, ersetzt!);
}

/**
 * Erlöse der abgezogenen Teilleistungen samt ihren Korrekturen, je Kostenstelle in Euro. Was erst nach der Schlussrechnung
 * festgeschrieben ist, zählt nicht: Ihre Verteilung bleibt damit bei jedem Nachrechnen gleich (#3861).
 */
async function erloeseDerTeilleistungen(q: Db | Tx, abschlaege: string[], { lockedAt }: Invoice): Promise<Map<string, Erloese>> {
  const teilleistungen = await q
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(inArray(invoices.id, abschlaege), eq(invoices.advanceType, "teilleistung")));
  return new Map(
    await Promise.all(
      teilleistungen.map(async ({ id }) => {
        const belege = (await family(id, q)).filter((beleg) => beleg.lockedAt && (!lockedAt || beleg.lockedAt <= lockedAt));
        const summen = await invoiceTotalsById(
          belege.map((beleg) => beleg.id),
          q,
        );
        const erloese = belege.map(async (beleg) => {
          const { positionen, taxes, waehrung } = await belegpositionen(q, beleg, summen.get(beleg.id)!.taxes);
          return erloesPositionen(oderJeSatz(positionen, waehrung?.original ?? taxes), taxes, waehrung);
        });
        return [id, (await Promise.all(erloese)).flat()] as const;
      }),
    ),
  );
}

/** Der Erlös der Schlussrechnung (null) und der Anteil jedes Abschlags daran je Kostenstelle, wie sie gebucht ist */
export async function schlussVerteilung(q: Db | Tx, schlussrechnung: Invoice) {
  const gebuchte = await gebuchteSchlussrechnung(q, schlussrechnung);
  const summen = (await invoiceTotalsById([gebuchte.id], q)).get(gebuchte.id)!;
  const { positionen: eingegeben, lines, taxes, waehrung } = await belegpositionen(q, gebuchte, summen.taxes);
  const abzuege = abzuegeDerPositionen(lines, gebuchte.priceMode);
  const teilleistungen = await erloeseDerTeilleistungen(q, [...abzuege.keys()], gebuchte);
  const rest = waehrung?.original ?? taxes;
  const positionen = oderJeSatz(eingegeben, [...rest, ...[...abzuege.values()].flat()]);
  const verteilung = await wieGebucht(
    q,
    gebuchte.id,
    [
      schlussErloesPositionen(positionen, rest, abzuege, teilleistungen),
      schlussErloesPositionen(positionen, rest, abzuege),
      schlussErloesPositionen(fruehereVerteilung(positionen), rest, abzuege),
    ],
    (variante) => erloesPositionen(variante.get(null)!, taxes, waehrung),
  );
  return { verteilung, abzuege, teilleistungen, waehrung };
}

/** Die Anzahlungen, deren Erlös der Bilanzplan zu den Kostenstellen der Schlussrechnung holt (schlussAbschlagKostenstellen) */
async function bilanzierteAnzahlungen(q: Db | Tx, abschlaege: string[]): Promise<Set<string>> {
  const { company } = await bilanzWechsel(q);
  const anzahlungen = await q
    .select({ id: invoices.id, issueDate: invoices.issueDate })
    .from(invoices)
    .where(and(inArray(invoices.id, abschlaege), eq(invoices.advanceAccounting, "deferred")));
  return new Set(anzahlungen.filter(({ issueDate }) => gewinnermittlungAmTag(company!, issueDate) === "bilanz").map(({ id }) => id));
}

/** Die Anzahlungen, die Kz 43 und 48 mit der Schlussrechnung melden, also bei deren Kostenstellen */
async function anzahlungenZurLeistung(q: Db | Tx, abschlaege: string[]): Promise<Set<string>> {
  const anzahlungen = await q
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(inArray(invoices.id, abschlaege), anzahlungZurLeistung(invoices)));
  return new Set(anzahlungen.map(({ id }) => id));
}

/** Der Abzug eines Abschlags dort, wo dessen Erlös gebucht ist; ohne Angabe ohne Kostenstelle */
const woGebucht = (abzug: readonly TaxBreakdown[], erloese: Erloese = []): Erloese =>
  abzug.flatMap(({ rate, base }) => {
    const teile = erloese.filter(({ taxRate }) => taxRate === rate);
    const anteile = distribute(
      base,
      teile.map(({ net }) => net),
    );
    const ohne = base - anteile.reduce((summe, anteil) => summe + anteil, 0);
    return [...teile.map((teil, i) => ({ ...teil, net: anteile[i]! })), { taxRate: rate, net: ohne }];
  });

async function verteilteKorrektur(q: Db | Tx, { id }: Invoice, eingabe: Belegpositionen, stand: { berechnet: Erloese; gebucht: Erloese }) {
  const { taxes, waehrung } = eingabe;
  const steuern = [...(waehrung?.original ?? taxes)];
  const positionen = oderJeSatz(eingabe.positionen, steuern);
  const [eingegeben, frueher] = [positionen, fruehereVerteilung(positionen)].map((p) => erloesPositionen(p, steuern));
  const gebucht = await wieGebucht(q, id, [korrekturNachStand(eingegeben!, stand), eingegeben!, frueher!], (variante) =>
    erloesPositionen(variante, taxes, waehrung),
  );
  return { berechnet: eingegeben!, gebucht };
}

/**
 * Eine Korrektur zur Schlussrechnung nach dem Stand davor (korrekturNachStand); `eingabe` fehlt, wenn sie gespeichert ist.
 * `mitDerSchlussrechnung`: die Abschläge, deren Erlös bei den Kostenstellen der Schlussrechnung steht
 */
async function korrekturErloese(
  q: Db | Tx,
  schlussrechnung: Invoice,
  korrektur: Invoice,
  eingabe?: Belegpositionen,
  mitDerSchlussrechnung = bilanzierteAnzahlungen,
): Promise<Erloese> {
  const { verteilung, abzuege, teilleistungen } = await schlussVerteilung(q, schlussrechnung);
  const beiIhr = await mitDerSchlussrechnung(q, [...abzuege.keys()]);
  const stand = {
    berechnet: [...verteilung.values()].flat(),
    gebucht: [...verteilung].flatMap(([id, erloese]) => (id === null || beiIhr.has(id) ? erloese : woGebucht(abzuege.get(id)!, teilleistungen.get(id)))),
  };
  const fruehere = await q
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.correctsId, schlussrechnung.id),
        eq(invoices.kind, "korrektur"),
        eq(invoices.status, "final"),
        ne(invoices.id, korrektur.id),
        korrektur.lockedAt ? lt(invoices.lockedAt, korrektur.lockedAt) : undefined,
      ),
    )
    .orderBy(asc(invoices.lockedAt), asc(invoices.id));
  const summen = await invoiceTotalsById(
    [korrektur, ...fruehere].map(({ id }) => id),
    q,
  );
  const bestand = (beleg: Invoice) => belegpositionen(q, beleg, summen.get(beleg.id)!.taxes);
  for (const beleg of fruehere) {
    const { berechnet, gebucht } = await verteilteKorrektur(q, beleg, await bestand(beleg), stand);
    stand.berechnet.push(...berechnet);
    stand.gebucht.push(...gebucht);
  }
  return (await verteilteKorrektur(q, korrektur, eingabe ?? (await bestand(korrektur)), stand)).gebucht;
}

const laden = async (q: Db | Tx, id: string) => (await q.select().from(invoices).where(eq(invoices.id, id)))[0]!;

/** Die Schlussrechnung, wenn der Beleg sie oder eine ihrer Korrekturen mindert oder storniert */
async function schlussrechnungVon(
  q: Db | Tx,
  { correctsId }: Pick<Invoice, "correctsId">,
): Promise<{ schlussrechnung: Invoice; korrektur?: Invoice } | undefined> {
  if (!correctsId) return;
  const original = await laden(q, correctsId);
  if (original.kind === "rechnung") return original.variant === "schluss" ? { schlussrechnung: original } : undefined;
  const kette = original.kind === "korrektur" ? await schlussrechnungVon(q, original) : undefined;
  return kette && { ...kette, korrektur: original };
}

/**
 * Die Erlöse einer Korrektur zu einer Schlussrechnung oder des Stornos von beiden, wie sie zu buchen sind. undefined, wenn der Beleg
 * zu keiner Schlussrechnung gehört; ohne Kostenstelle `erloese` undefined, dann bucht er wie ohne Kostenstellen.
 */
export async function folgebelegErloese(q: Db | Tx, beleg: Invoice, eingabe?: Belegpositionen): Promise<{ erloese: Erloese | undefined } | undefined> {
  if (beleg.kind === "rechnung") return;
  const kette = await schlussrechnungVon(q, beleg);
  if (!kette) return;
  const { schlussrechnung, korrektur } = kette;
  const erloese =
    beleg.kind === "korrektur"
      ? await korrekturErloese(q, schlussrechnung, beleg, eingabe)
      : negiert(korrektur ? await korrekturErloese(q, schlussrechnung, korrektur) : (await schlussVerteilung(q, schlussrechnung)).verteilung.get(null)!);
  return { erloese: traegtKostenstelle(erloese) ? erloese : undefined };
}

/**
 * Die Erlöse einer Korrektur zu einer Schlussrechnung oder ihres Stornos je Kostenstelle in Euro, wie Kz 43 und 48 sie zählen: Eine
 * Anzahlung steht dort mit der Schlussrechnung bei deren Kostenstellen, auch wenn ihr Erlös bei EÜR ohne Kostenstelle gebucht ist.
 * undefined für jeden anderen Beleg.
 */
export async function korrekturNachLeistung(q: Db | Tx, belegId: string): Promise<Erloese | undefined> {
  const beleg = await laden(q, belegId);
  const kette = await schlussrechnungVon(q, beleg);
  const korrektur = beleg.kind === "korrektur" ? beleg : kette?.korrektur;
  if (!kette || !korrektur) return;
  const eingabe = await belegpositionen(q, korrektur, (await invoiceTotalsById([korrektur.id], q)).get(korrektur.id)!.taxes);
  const verteilt = await korrekturErloese(q, kette.schlussrechnung, korrektur, eingabe, anzahlungenZurLeistung);
  const erloese = erloesPositionen(verteilt, eingabe.taxes, eingabe.waehrung);
  return korrektur === beleg ? erloese : negiert(erloese);
}

/**
 * Was eine Schlussrechnung in Kz 43 und 48 über ihre eigenen Erlöse hinaus zählt: die abgezogenen Anzahlungen in Euro, je KOST1 wie
 * ihre Leistungen verteilt (schlussVerteilung). Bei ihrem Storno mit umgekehrtem Vorzeichen, leer für Belege ohne solchen Abzug.
 */
export async function anzahlungenNachLeistung(q: Db | Tx, belegId: string): Promise<Kost1Betrag[]> {
  const abzuege = await abzuegeZurLeistung([belegId], q);
  if (abzuege.length === 0) return [];
  const beleg = await laden(q, belegId);
  const { verteilung } = await schlussVerteilung(q, (await schlussrechnungVon(q, beleg))?.schlussrechnung ?? beleg);
  const gewichte = (id: string) => (verteilung.get(id) ?? []).map(({ kost1, net }) => ({ kost1: kost1 ?? null, betrag: net }));
  return abzuege.flatMap(({ anzahlungId, net }) => nachKost1(-net, gewichte(anzahlungId)));
}
