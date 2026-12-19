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
  type Kost1JeSatz,
  type TaxShare,
} from "@haben/core";
import { sql } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { invoicePaymentGroup } from "./advance-payment-group.ts";
import { invoiceTotalsById } from "./invoice-taxes.ts";
import { verrechnetJeGegenrechnung, verrechnungsZeilen } from "./verrechnung-steuermix.ts";

/** Satz zum Steuerschlüssel einer Erlöszeile; was keinen Satz hat, zählt als 0 % */
const satzZumErloesSchluessel = (taxCode: string): BasisPoints => (taxCode === "USt19" ? 1900 : taxCode === "USt7" ? 700 : 0);

/**
 * Die Erlöse der Rechnung je Satz und KOST1, wie ihre eigene Buchung sie trägt: Zeilen auf Erlös- und Anlagenabgangskonten
 * mit Steuerschlüssel, mit dem Vorzeichen von Haben minus Soll. Eine Ersatzrechnung bucht nur die Gegenbuchung des
 * Papierstornos (restorePaperCancellation); deren Zeilen sind ihre Erlöse und zählen mit. Die Abgrenzung bei Bilanz und die
 * Zeilen der Anzahlung fallen weg: Sie tragen keinen Steuerschlüssel an den Erlösen.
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
  return gewichte;
}

/**
 * Die Gewichte der Folgebuchungen auf die Rechnung: ihre Erlöse je Satz und KOST1 (buchungsErloese), nach Verrechnungen
 * wie der Steuermix (mixeNachVerrechnungen, #877). Eine Verrechnung nimmt das Entgelt der Gegenrechnung weg: Deren Erlöse
 * je Satz und KOST1 gehen anteilig zum verrechneten Betrag ab (Betrag durch Brutto der Gegenrechnung), eine Aufhebung gibt
 * es zurück. Ohne diesen Schritt teilte die Zahlung den Rest einer Rechnung nach Erlösen, die die Korrektur schon
 * zurückgenommen hat. Trägt keine Zeile eine KOST1, ist das Ergebnis leer, und alle Folgebuchungen buchen wie bisher (D8).
 * Mit `ohneVerrechnung` sind es die Erlöse der Rechnung selbst: für ihren Umsatz im Monat der Leistung, den eine spätere
 * Verrechnung nicht ändert. Mit `auchOhneKost1` bleiben auch Erlöse ganz ohne KOST1 als Gewicht bei `null`, statt eine leere Map
 * zu ergeben: für Belege, die neben anderen mit KOST1 gewogen werden.
 */
export async function rechnungKost1Gewichte(
  q: Db | Tx,
  invoiceId: string,
  { ohneVerrechnung = false, auchOhneKost1 = false }: { ohneVerrechnung?: boolean; auchOhneKost1?: boolean } = {},
): Promise<Map<BasisPoints, Kost1Betrag[]>> {
  const gewichte = await buchungsErloese(q, invoiceId);
  const verrechnet = ohneVerrechnung
    ? new Map<string, number>()
    : verrechnetJeGegenrechnung(await verrechnungsZeilen(await invoicePaymentGroup(invoiceId, q), q));
  const gegen = await invoiceTotalsById([...verrechnet.keys()], q);
  for (const [id, betrag] of verrechnet) {
    const brutto = gegen.get(id)?.gross;
    if (!brutto) continue;
    for (const [rate, teile] of await buchungsErloese(q, id)) {
      if (gewichte.has(rate)) gewichte.get(rate)!.push(...teile.map((t) => ({ kost1: t.kost1, betrag: -Math.round((t.betrag * betrag) / brutto) })));
    }
  }
  return auchOhneKost1 || [...gewichte.values()].some((g) => g.some(({ kost1 }) => kost1)) ? gewichte : new Map();
}

/**
 * Die KOST1-Teile einer Zahlung oder Ausbuchung auf die Rechnung: `anteile` sind ihre Anteile je Satz, `vorher` die bis
 * dahin erfassten (invoiceTaxSharesWithRecorded). Ohne KOST1 an den Erlösen `undefined`, die Buchung bleibt dann wie bisher.
 */
export async function rechnungKost1(
  q: Db | Tx,
  invoiceId: string,
  vorher: readonly TaxShare[],
  anteile: readonly TaxShare[],
): Promise<Kost1JeSatz | undefined> {
  const gewichte = await rechnungKost1Gewichte(q, invoiceId);
  return gewichte.size === 0 ? undefined : folgeKost1(gewichte, vorher, anteile);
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
