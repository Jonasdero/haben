import { paidTaxShares, type Cents, type InvoiceTotals } from "@haben/core";
import { sql, type SQL } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { mixNachKorrekturen } from "../rechnungen/index.ts";

/*
 * Worüber sich Skonto und Forderungsausfall nach Korrekturen verteilen: die Entgelte, die nach ihnen übrig sind, ob sie offen
 * (#3906), verrechnet (#3862) oder erstattet sind (#4136). Die Korrektur mindert das Entgelt (§ 17 Abs. 1 Satz 1 UStG), auch
 * soweit es zurückgezahlt ist (UStAE 17.1 Abs. 2 Satz 3). Buchung (ausbuchung-anteile.ts) und Abgleich im Journal rechnen hier
 * gleich.
 */

/** Festgeschriebene Korrektur einer Rechnung und was von ihr erledigt ist, mit dem Vorzeichen der Korrektur (negativ) */
export interface StandDerKorrektur {
  id: string;
  rechnung: string;
  offen: Cents;
  verrechnet: Cents;
  /** Über Bank oder Kasse, samt der Kursdifferenz: Sie schließt eine Erstattung ab und ändert das Entgelt nicht */
  erstattet: Cents;
  /** Selbst ausgebucht, etwa weil der Kunde auf die Gutschrift verzichtet: So weit mindert sie das Entgelt nicht mehr */
  ausgebucht: Cents;
}

/**
 * Korrekturen je Zeile von `anker` mit ihrem Stand zu dessen Zeitpunkt; `anker` wählt einen Schlüssel, die Rechnung und den
 * Zeitpunkt. Rechnungen ohne Korrektur fehlen in der Map.
 */
export async function korrekturStaende(anker: SQL, q: Db | Tx): Promise<Map<string, StandDerKorrektur[]>> {
  const rows = await q.execute<Record<"schluessel" | keyof StandDerKorrektur, string>>(sql`
    select a.schluessel, k.id, a.rechnung, k.gross - e.verrechnet - e.erstattet - e.ausgebucht as offen, e.verrechnet, e.erstattet, e.ausgebucht
    from (${anker}) a(schluessel, rechnung, zeitpunkt)
    join invoices k on k.corrects_id = a.rechnung and k.kind = 'korrektur' and k.status = 'final' and k.locked_at < a.zeitpunkt
    cross join lateral (
      select coalesce(sum(x.amount) filter (where x.art = 'verrechnet'), 0) as verrechnet,
        coalesce(sum(x.amount) filter (where x.art = 'erstattet'), 0) as erstattet,
        coalesce(sum(x.amount) filter (where x.art = 'ausgebucht'), 0) as ausgebucht
      from (
        select 'erstattet' as art, amount, created_at from allocations where invoice_id = k.id
        union all select 'erstattet', amount, created_at from cash_entries where invoice_id = k.id
        union all select case when kind = 'kursdifferenz' then 'erstattet' else 'ausgebucht' end, amount, created_at from write_offs where invoice_id = k.id
        union all select 'verrechnet', amount, created_at from invoice_settlements where invoice_id = k.id
      ) x where x.created_at < a.zeitpunkt
    ) e
    order by k.issue_date, k.id`);
  const result = new Map<string, StandDerKorrektur[]>();
  for (const { schluessel, id, rechnung, offen, verrechnet, erstattet, ausgebucht } of rows) {
    const stand = { id, rechnung, offen: Number(offen), verrechnet: Number(verrechnet), erstattet: Number(erstattet), ausgebucht: Number(ausgebucht) };
    result.set(schluessel, [...(result.get(schluessel) ?? []), stand]);
  }
  return result;
}

/**
 * `mix` ohne die `betraege`, je Satz. Als Ergänzung gerechnet, nicht für sich gerundet, damit die Teile je Satz genau `mix`
 * ergeben; sonst minderte die Ausbuchung einen Satz um einen Cent zu viel (#2136). Jeder Betrag geht einzeln ab, wie er auch
 * einzeln gerundet gebucht ist.
 */
function ohneAnteile(mix: InvoiceTotals, betraege: readonly Cents[]): InvoiceTotals {
  const weg = betraege.filter((betrag) => betrag !== 0).flatMap((betrag) => paidTaxShares(mix, betrag));
  const taxes = mix.taxes.map((t) => {
    const eigene = weg.filter((s) => s.rate === t.rate);
    return { rate: t.rate, base: t.base - eigene.reduce((sum, s) => sum + s.base, 0), tax: t.tax - eigene.reduce((sum, s) => sum + s.tax, 0) };
  });
  const net = taxes.reduce((sum, t) => sum + t.base, 0);
  const tax = taxes.reduce((sum, t) => sum + t.tax, 0);
  return { net, tax, gross: net + tax, taxes };
}

/** Ob die Korrektur nur Sätze hat, die auch die Rechnung hat: Nur dann lässt sich der Rest je Satz bestimmen (mixNachKorrekturen) */
export const nurSaetzeDerRechnung = (rechnung: InvoiceTotals, korrektur: InvoiceTotals): boolean =>
  korrektur.taxes.every((t) => rechnung.taxes.some((r) => r.rate === t.rate));

/** Entgelte je Satz einer Rechnung nach ihren Korrekturen, für Skonto und Forderungsausfall */
export interface RestNachKorrekturen {
  /**
   * Verteilt wie nach allen Korrekturen: darüber geht, was eine Ausbuchung selbst mindert. Die erstatteten Beträge stehen im selben
   * Verhältnis wieder darin, damit auch hier Zahlungen und Ausbuchungen zusammen aufgehen.
   */
  entgelt: InvoiceTotals;
  /**
   * Nur nach den offenen und verrechneten: was die Zahlungen und Ausbuchungen der Rechnung zusammen tragen. Eine Erstattung bucht
   * die Steuer der Korrektur selbst zurück. Ohne erstattete Korrektur dasselbe Objekt wie `entgelt`.
   */
  zuErledigen: InvoiceTotals;
}

/**
 * Rest einer Rechnung, von der mit der neuen Ausbuchung zusammen `ausgebucht` ausgefallen ist. Den verrechneten Teil der
 * Korrekturen zieht `nachVerrechnungen` ab (mixeNachVerrechnungen), den offenen und erstatteten diese Funktion. Null, wenn eine
 * offene Korrektur einen Satz hat, den die Rechnung nicht hat.
 *
 * Erstattete Korrekturen zählen in zwei Fällen nicht: mit einem neuen Satz, und wenn mehr ausfällt, als nach ihnen übrig ist. Der
 * Kunde hat dann mehr zurückbekommen als bezahlt, und der Überschuss ist eine Erstattung zum Satz der Korrektur, kein Ausfall zu
 * den übrigen Sätzen.
 */
export function restNachKorrekturen(
  rechnung: InvoiceTotals,
  korrekturen: readonly StandDerKorrektur[],
  totals: ReadonlyMap<string, InvoiceTotals>,
  { ausgebucht, nachVerrechnungen }: { ausgebucht: Cents; nachVerrechnungen: (mix: InvoiceTotals) => InvoiceTotals },
): RestNachKorrekturen | null {
  // Ohne Auswahl die Rechnung selbst: mixNachKorrekturen ließe eine Steuerzeile über 0,00 € weg, und der Mix gälte als geändert
  const ohne = (auswahl: readonly StandDerKorrektur[], erledigt: (k: StandDerKorrektur) => Cents[]) =>
    auswahl.length === 0
      ? rechnung
      : mixNachKorrekturen(
          rechnung,
          auswahl.map((k) => ohneAnteile(totals.get(k.id)!, erledigt(k))),
        );
  const nachOffenen = ohne(
    korrekturen.filter((k) => k.offen < 0),
    (k) => [k.verrechnet, k.erstattet, k.ausgebucht],
  );
  if (!nachOffenen) return null;
  const zuErledigen = nachVerrechnungen(nachOffenen);
  const bekannte = korrekturen.filter((k) => nurSaetzeDerRechnung(rechnung, totals.get(k.id)!));
  const erstattet = bekannte.map((k) => k.erstattet).filter((betrag) => betrag !== 0);
  const nachAllen = nachVerrechnungen(ohne(bekannte, (k) => [k.verrechnet, k.ausgebucht])!);
  if (erstattet.length === 0 || ausgebucht > nachAllen.gross) return { entgelt: zuErledigen, zuErledigen };
  return { entgelt: ohneAnteile(nachAllen, erstattet), zuErledigen };
}
