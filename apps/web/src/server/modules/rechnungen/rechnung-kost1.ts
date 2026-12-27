// KOST1 der Folgebuchungen auf eine Rechnung (#484): Gewichte aus den Erlöszeilen ihrer eigenen Buchung im Journal

import {
  folgeKost1,
  invoiceRevenueShares,
  type Erloeswaehrung,
  type InvoiceRevenuePosition,
  type InvoiceTotals,
  istAnlagenabgangKonto,
  istRechnungsErloesKonto,
  type BasisPoints,
  type Kontenrahmen,
  type Kost1Betrag,
  kost1AlsGewichte,
  kost1Anteile,
  kost1DesBelegs,
  kost1WieRest,
  type Kost1JeSatz,
  kost1Negiert,
  kost1Summe,
  korrekturNachKost1,
  mitErloesOhneKost1,
  paidTaxShares,
  type SteuerDerKorrektur,
  type TaxShare,
} from "@haben/core";
import { eq, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { invoicePaymentGroup } from "./advance-payment-group.ts";
import { family } from "./advance-vat-kette.ts";
import { abgegrenzteErloese } from "./bilanz-kost1.ts";
import { invoiceTotalsById } from "./invoice-taxes.ts";
import { gebuchteAusbuchungen, gebuchteBelegsteuer, gebuchteUmbuchungen, gebuchteZahlungen, satzZumErloesSchluessel } from "./kost1-gebucht.ts";
import { korrekturenVon } from "./offene-korrekturen.ts";
import { anzahlungenNachLeistung, korrekturNachLeistung } from "./schluss-verteilung.ts";
import { verrechnetJeGegenrechnung, verrechnungsZeilen } from "./verrechnung-steuermix.ts";

type Gewichte = Map<BasisPoints, readonly Kost1Betrag[]>;

/**
 * Skonto oder Forderungsausfall auf die Rechnung, den derselbe Schritt gleich nach einer Zahlung bucht: Anteile je Satz und, falls
 * die Erlöse eine KOST1 tragen, deren Teile (ausbuchungKost1)
 */
export interface Ausfall {
  invoiceId: string;
  shares: TaxShare[];
  kost1?: Kost1JeSatz | undefined;
}

/**
 * Die Erlöse der Rechnung je Satz und KOST1, wie ihre eigene Buchung sie trägt: Zeilen auf Erlös- und Anlagenabgangskonten
 * mit Steuerschlüssel, mit dem Vorzeichen von Haben minus Soll. Eine Ersatzrechnung bucht nur die Gegenbuchung des
 * Papierstornos (restorePaperCancellation); deren Zeilen sind ihre Erlöse und zählen mit. Die Abgrenzung bei Bilanz und die
 * Zeilen der Anzahlung fallen weg: Sie tragen keinen Steuerschlüssel an den Erlösen. Bucht eine Rechnung nur die Abgrenzung,
 * kommen ihre Erlöse von dort (abgegrenzteErloese).
 */
async function buchungsErloese(q: Db | Tx, invoiceId: string): Promise<Map<BasisPoints, Kost1Betrag[]>> {
  const rows = await q.execute<{ kontenrahmen: string; account: string; tax_code: string; kost1: string | null; betrag: number }>(sql`
    select e.kontenrahmen, l.account, l.tax_code, l.kost1, sum(l.credit - l.debit)::bigint as betrag
      from journal_lines l
      join journal_entries e on e.id = l.entry_id
     where e.source_type = 'invoice' and e.source_id = ${invoiceId} and l.tax_code is not null
     group by e.kontenrahmen, l.account, l.tax_code, l.kost1`);
  const gewichte = new Map<BasisPoints, Kost1Betrag[]>();
  for (const r of rows) {
    const kr = r.kontenrahmen as Kontenrahmen;
    const betrag = Number(r.betrag);
    if (betrag === 0 || !(istRechnungsErloesKonto(kr, r.account) || istAnlagenabgangKonto(kr, r.account))) continue;
    const rate = satzZumErloesSchluessel(r.tax_code);
    gewichte.set(rate, [...(gewichte.get(rate) ?? []), { kost1: r.kost1, betrag }]);
  }
  return gewichte.size > 0 ? gewichte : abgegrenzteErloese(q, invoiceId);
}

/**
 * Die Erlöse des Belegs je Satz und KOST1, wie sie im Monat der Leistung zählen: gebucht, bei einer Schlussrechnung und ihrem
 * Storno samt den abgezogenen Anzahlungen (alle zu 0 %), bei ihrer Korrektur nach korrekturNachLeistung
 */
async function erloeseNachLeistung(q: Db | Tx, invoiceId: string): Promise<Gewichte> {
  const korrektur = await korrekturNachLeistung(q, invoiceId);
  if (!korrektur) {
    const erloese = await buchungsErloese(q, invoiceId);
    const anzahlungen = await anzahlungenNachLeistung(q, invoiceId);
    return anzahlungen.length > 0 ? new Map([...erloese, [0, [...(erloese.get(0) ?? []), ...anzahlungen]]]) : erloese;
  }
  const teile = (rate: BasisPoints) => korrektur.filter(({ taxRate }) => taxRate === rate).map(({ kost1, net }) => ({ kost1: kost1 ?? null, betrag: net }));
  return new Map(korrektur.map(({ taxRate }) => [taxRate, teile(taxRate)]));
}

/** Was die Korrektur einer Schlussrechnung im Monat der Leistung bei einer anderen KOST1 zählt, als sie bucht: zusammen 0, leer für andere Belege */
export async function korrekturUmgehaengt(q: Db | Tx, invoiceId: string): Promise<Kost1Betrag[]> {
  const korrektur = await korrekturNachLeistung(q, invoiceId);
  if (!korrektur) return [];
  const gebucht = [...(await buchungsErloese(q, invoiceId)).values()].flat();
  return [...korrektur.map(({ kost1, net }) => ({ kost1: kost1 ?? null, betrag: net })), ...gebucht.map(({ kost1, betrag }) => ({ kost1, betrag: -betrag }))];
}

/**
 * Erlöse und Umsatzsteuer der Rechnung je Satz und KOST1 nach ihren Verrechnungen, wie der Steuermix (mixeNachVerrechnungen,
 * #877): Eine Verrechnung nimmt den Anteil der Gegenrechnung weg, geteilt nach deren Erlösen, eine Aufhebung gibt ihn zurück.
 * Ohne diesen Schritt teilte die Zahlung den Rest einer Rechnung nach Erlösen, die die Korrektur schon zurückgenommen hat.
 * Mit `alleKorrekturen` geht jede Korrektur ganz ab, auch offen oder erstattet, für eine Ausbuchung: Sie mindert nur, was dem
 * Kunden nach den Korrekturen berechnet bleibt.
 */
export async function gewichteNachVerrechnungen(q: Db | Tx, invoiceId: string, alleKorrekturen = false): Promise<{ entgelt: Gewichte; steuer: Gewichte }> {
  const weg = verrechnetJeGegenrechnung(await verrechnungsZeilen(await invoicePaymentGroup(invoiceId, q), q));
  const ganz = alleKorrekturen ? await korrekturenVon([invoiceId], q) : [];
  const totals = await invoiceTotalsById([...new Set([invoiceId, ...weg.keys(), ...ganz])], q);
  for (const id of ganz) weg.set(id, -totals.get(id)!.gross);
  const entgelt = await buchungsErloese(q, invoiceId);
  const eigene = kost1DesBelegs(totals.get(invoiceId)!.taxes, entgelt, await istVonKorrektur(q, invoiceId));
  const steuer = new Map(kost1AlsGewichte(eigene).steuer);
  for (const [id, betrag] of weg) {
    const gegen = totals.get(id);
    if (!gegen?.gross) continue;
    const erloese = await buchungsErloese(q, id);
    const abgang = kost1AlsGewichte(kost1DesBelegs(gegen.taxes, erloese, true));
    const minus = (gewichte: Gewichte, rate: BasisPoints, anteil: number, teile: readonly Kost1Betrag[]) =>
      gewichte.set(rate, [...(gewichte.get(rate) ?? []), ...korrekturNachKost1(-anteil, teile, -betrag, gegen.gross)]);
    // Auch ein Satz, den erst die Korrektur einführt (#3862): Seine Erlöse stehen nur in ihrer Buchung
    for (const { rate, base, tax } of paidTaxShares(gegen, betrag)) {
      if (!erloese.has(rate)) continue;
      minus(entgelt, rate, base, abgang.entgelt.get(rate) ?? []);
      minus(steuer, rate, tax, abgang.steuer.get(rate) ?? []);
    }
  }
  return { entgelt, steuer };
}

export const traegtKost1 = (jeSatz: ReadonlyMap<BasisPoints, readonly { kost1: string | null }[]>) =>
  [...jeSatz.values()].some((teile) => teile.some(({ kost1 }) => kost1));

/**
 * Die Gewichte der Folgebuchungen auf die Rechnung: ihre Erlöse je Satz und KOST1 nach ihren Verrechnungen (gewichteNachVerrechnungen).
 * Trägt keine Zeile eine KOST1, ist das Ergebnis leer, und alle Folgebuchungen buchen wie bisher (D8).
 * Mit `ohneVerrechnung` sind es die Erlöse der Rechnung selbst: für ihren Umsatz im Monat der Leistung (erloeseNachLeistung), den
 * eine spätere Verrechnung nicht ändert. Mit `auchOhneKost1` bleiben auch Erlöse ganz ohne KOST1 als Gewicht bei `null`, statt eine leere Map
 * zu ergeben: für Belege, die neben anderen mit KOST1 gewogen werden.
 */
export async function rechnungKost1Gewichte(
  q: Db | Tx,
  invoiceId: string,
  { ohneVerrechnung = false, auchOhneKost1 = false }: { ohneVerrechnung?: boolean; auchOhneKost1?: boolean } = {},
): Promise<Gewichte> {
  const gewichte = ohneVerrechnung ? await erloeseNachLeistung(q, invoiceId) : (await gewichteNachVerrechnungen(q, invoiceId)).entgelt;
  return auchOhneKost1 || traegtKost1(gewichte) ? gewichte : new Map();
}

/**
 * Die KOST1-Teile einer Zahlung auf die Rechnung: `anteile` sind ihre Anteile je Satz, `vorher` die bis dahin erfassten
 * (invoiceTaxSharesWithRecorded). Ohne KOST1 an den Erlösen von Rechnung und Korrekturen `undefined`, dann bucht sie wie bisher.
 * Nach einer Korrektur rechnet die Zahlung gegen das, was frühere Zahlungen und Ausbuchungen je KOST1 gebucht haben (#3909): Mit
 * ihr steht bei jeder Kostenstelle die Steuer auf das Entgelt, das ihr nach der Verrechnung bleibt. Erledigt sie den Rest von
 * Rechnung und Korrekturen zusammen, auch als Erstattung oder vor der Verrechnung, trägt sie genau, was je KOST1 offen ist.
 * `stornierte`: Die Erstattung auf ein Storno nimmt zurück, was die Zahlungen auf diese Rechnung gebucht haben (zuErstatten), nach
 * einer Korrektur die letzte ebenso den ganzen Rest: Eine Erstattung der Korrektur kann beide Kostenstellen ausgeglichen haben.
 */
export async function rechnungKost1(
  q: Db | Tx,
  invoiceId: string,
  vorher: readonly TaxShare[],
  anteile: readonly TaxShare[],
  stornierte?: string,
): Promise<Kost1JeSatz | undefined> {
  if (stornierte) {
    const { entgelt, steuer } = kost1AlsGewichte(await gebuchteZahlungen(q, await invoicePaymentGroup(stornierte, q)));
    if (entgelt.size === 0) return undefined;
    const teile = folgeKost1(entgelt, vorher, anteile, { steuerGewichte: steuer });
    const rechnungen = await korrigierteRechnungen(q, invoiceId);
    return rechnungen ? new Map([...teile, ...kost1WieRest(anteile, (await offenJeKost1(q, rechnungen)).rest)]) : teile;
  }
  const { entgelt, steuer } = await gewichteNachVerrechnungen(q, invoiceId);
  const korrigiert = await korrigierteRechnungen(q, invoiceId);
  if (!korrigiert) return traegtKost1(entgelt) ? folgeKost1(entgelt, vorher, anteile) : undefined;
  const { rest, belege } = await offenJeKost1(q, korrigiert);
  if (!belege.some(traegtKost1)) return undefined;
  const gewichte = mitErloesOhneKost1(entgelt, belege);
  const gruppe = await invoicePaymentGroup(invoiceId, q);
  const gebucht = kost1Summe(await gebuchteZahlungen(q, gruppe), await gebuchteAusbuchungen(q, sql`invoice_id in ${gruppe}`));
  const eigene = folgeKost1(gewichte, vorher, anteile, { steuerGewichte: steuer, gebucht });
  return new Map([...eigene, ...kost1WieRest(anteile, rest, gewichte)]);
}

/**
 * Die KOST1-Teile eines Skontos oder Forderungsausfalls, sonst wie rechnungKost1. Nach einer Korrektur, ob offen, verrechnet oder
 * erstattet, trägt eine Ausbuchung nur ihren Anteil an dem, was danach bleibt; Zahlungen gleicht sie nicht aus, frühere
 * Ausbuchungen schon, wie bei den Sätzen (erfasstVorAusbuchung). Bleibt zu einem Satz nichts, gilt der Stand nach den
 * Verrechnungen. `ganzerRest`: Bei Ist räumt sie „Umsatzsteuer nicht fällig“ je KOST1 ganz.
 */
export async function ausbuchungKost1(
  q: Db | Tx,
  invoiceId: string,
  vorher: readonly TaxShare[],
  anteile: readonly TaxShare[],
  ganzerRest: boolean,
): Promise<Kost1JeSatz | undefined> {
  const gruppe = await korrigierteRechnungen(q, invoiceId);
  if (!gruppe) return rechnungKost1(q, invoiceId, vorher, anteile);
  const [davor, danach] = [await gewichteNachVerrechnungen(q, invoiceId), await gewichteNachVerrechnungen(q, invoiceId, true)];
  const bleibt = (rate: BasisPoints) => danach.entgelt.get(rate)?.reduce((summe, { betrag }) => summe + betrag, 0) !== 0;
  const mitRest = (alle: Gewichte, rest: Gewichte): Gewichte => new Map([...alle, ...[...rest].filter(([rate]) => bleibt(rate))]);
  const [entgelt, steuer] = [mitRest(davor.entgelt, danach.entgelt), mitRest(davor.steuer, danach.steuer)];
  if (!traegtKost1(entgelt)) return undefined;
  const gebucht = await gebuchteAusbuchungen(q, sql`invoice_id in ${gruppe}`);
  const eigene = folgeKost1(entgelt, kost1Anteile(gebucht), anteile, { steuerGewichte: steuer, gebucht });
  return ganzerRest ? new Map([...eigene, ...kost1WieRest(anteile, (await offenJeKost1(q, gruppe)).rest, entgelt)]) : eigene;
}

/** Die Rechnung des Belegs samt denen, die sie ersetzt; ohne Korrektur undefined, dann bucht jede Folgebuchung wie bisher */
async function korrigierteRechnungen(q: Db | Tx, invoiceId: string): Promise<string[] | undefined> {
  const [beleg] = await q.select({ correctsId: schema.invoices.correctsId }).from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
  if (beleg?.correctsId) return korrigierteRechnungen(q, beleg.correctsId);
  const rechnungen = await invoicePaymentGroup(invoiceId, q);
  return (await korrekturenVon(rechnungen, q)).length > 0 ? rechnungen : undefined;
}

/** Ob der Beleg eine Korrektur ist oder eine storniert: Nur sie hängen Umsätze auf eine andere KOST1 um (kost1DesBelegs) */
export const vonKorrektur = (beleg: Belegart, belege: readonly Belegart[]) =>
  beleg.kind === "korrektur" || belege.some((b) => b.id === beleg.correctsId && b.kind === "korrektur");
type Belegart = Pick<typeof schema.invoices.$inferSelect, "id" | "kind" | "correctsId">;

/** Wie vonKorrektur für einen Beleg, dessen Kette nicht geladen ist */
async function istVonKorrektur(q: Db | Tx, id: string): Promise<boolean> {
  const rows = await q.execute(sql`
    select 1 from invoices i left join invoices c on c.id = i.corrects_id where i.id = ${id} and 'korrektur' in (i.kind, c.kind)`);
  return [...rows].length > 0;
}

/**
 * Wie die Buchung des Belegs die Steuer je KOST1 trägt, wenn er eine Korrektur ist oder eine storniert (invoicePosting): Das Storno
 * gleicht aus, was die Korrektur gebucht hat, auch wenn eine ältere Version die Steuer anders geteilt hat. Hat die
 * Korrektur nicht selbst gebucht, etwa beim Bilanzplan, passt die Summe nicht, und es teilt wie jede Rechnung.
 */
export async function steuerDerKorrektur(
  q: Db | Tx,
  beleg: Pick<Belegart, "kind">,
  corrects: Belegart | undefined,
  taxes: InvoiceTotals["taxes"],
): Promise<SteuerDerKorrektur | undefined> {
  if (beleg.kind === "korrektur") return "jeErloes";
  if (corrects?.kind !== "korrektur") return undefined;
  const steuer = kost1Negiert(await gebuchteBelegsteuer(q, corrects.id))!;
  const summe = (rate: BasisPoints) => (steuer.get(rate) ?? []).reduce((n, { tax }) => n + tax, 0);
  return taxes.every(({ rate, tax }) => summe(rate) === tax) ? steuer : undefined;
}

/**
 * Die Rechnungen samt ihren Korrekturen und Stornos je KOST1 (`belege`) und was davon weder ausgebucht noch als bezahlt gemeldet
 * ist (`rest`, Ist)
 */
async function offenJeKost1(q: Db | Tx, rechnungen: readonly string[]): Promise<{ rest: Kost1JeSatz; belege: Kost1JeSatz[] }> {
  const ketten = await Promise.all(rechnungen.map((id) => family(id, q)));
  const alle = [...new Map(ketten.flat().map((beleg) => [beleg.id, beleg])).values()];
  const ids = alle.map(({ id }) => id);
  const totals = await invoiceTotalsById(ids, q);
  const belege = await Promise.all(
    alle.map(async (beleg) => kost1DesBelegs(totals.get(beleg.id)!.taxes, await buchungsErloese(q, beleg.id), vonKorrektur(beleg, alle))),
  );
  const erledigt = [await gebuchteAusbuchungen(q, sql`invoice_id in ${ids}`), await gebuchteZahlungen(q, ids), await gebuchteUmbuchungen(q, ids)];
  return { rest: kost1Summe(...belege, ...erledigt.map((stand) => kost1Negiert(stand)!)), belege };
}

/**
 * Die Erlöse je Satz und KOST1 aus den Positionen, wie die Buchung der Rechnung sie trägt: für die Zeit, bevor sie im
 * Journal steht (beim Festschreiben bucht die Anzahlungs-Umbuchung vor der Rechnung). Ohne KOST1 an den Positionen undefined.
 */
export function erloeseJeKost1(
  positionen: readonly InvoiceRevenuePosition[] | undefined,
  taxes: InvoiceTotals["taxes"],
  waehrung?: Erloeswaehrung,
): Map<BasisPoints, Kost1Betrag[]> | undefined {
  if (!positionen?.some(({ kost1 }) => kost1)) return undefined;
  return new Map(
    [...invoiceRevenueShares(positionen, taxes, waehrung)].map(([rate, teile]) => [rate, teile.map((t) => ({ kost1: t.kost1 ?? null, betrag: t.betrag }))]),
  );
}
