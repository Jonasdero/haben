import type { KostenstellenDatum } from "@haben/core";
import { eq, sql, type SQL } from "drizzle-orm";
import { schema } from "../../db/index.ts";
import { UMBUCHUNGSTEXTE } from "../rechnungen/index.ts";

/*
 * Datumsbezug der Kostenstellenauswertung (#3669): das Datum, mit dem eine Buchung bei „Belegdatum“ und „Leistungsdatum“ zählt.
 * Festgelegt in https://github.com/Speicherstadt/haben/issues/3669:
 *
 * 1. Folgebuchungen (Zahlung, Skonto, Kursdifferenz, Ausbuchung, Verrechnung) zählen mit ihrer Rechnung bzw. ihrem Beleg.
 * 2. Storno und Korrektur zählen beim Leistungsdatum wie die ursprüngliche Rechnung, beim Belegdatum mit ihrem eigenen.
 * 3. Ein Leistungszeitraum steht ganz an seinem letzten Tag, wie leistungsdatum() in @haben/core.
 * 4. Ohne Rechnung oder Beleg gilt das Buchungsdatum.
 *
 * Je Buchung entsteht genau eine Zeile: Ohne Zeitraumgrenze sind die Summen deshalb dieselben wie nach Buchungsdatum.
 */

const e = schema.journalEntries;

/**
 * Bei Bilanzierung bucht Haben den Erlös erst mit der Leistung, auch den von Stornos, Korrekturen und Ersatzrechnungen, und zwar
 * alles an der ursprünglichen Rechnung bzw. Anzahlung (steuerUmbuchungen in rechnungen/advance-vat.ts).
 */
const BILANZBUCHUNG = sql`(${e.sourceType} = 'invoice' and (${sql.join(
  Object.values(UMBUCHUNGSTEXTE.bilanz).map((text) => sql`starts_with(${e.description}, ${`${text} `})`),
  sql` or `,
)}))`;

/** Rechnung bzw. Beleg jeder Buchung; leer ohne beide. Die Quelle einer Verrechnung ist ihre Zeile, also genau eine Seite. */
export const ZIELE = sql`
  select ${e.id} as entry_id, ${e.date} as gebucht, ${e.sourceType} as quelle, u.date as urspruenglich, ${BILANZBUCHUNG} as bilanz,
    coalesce(case when ${e.sourceType} = 'invoice' then ${e.sourceId} end, a.invoice_id, w.invoice_id, c.invoice_id, rv.invoice_id, geteilt.invoice_id) as invoice_id,
    coalesce(case when ${e.sourceType} in ('document', 'freigabe', 'belegzahlung') then ${e.sourceId} end,
      a.document_id, w.document_id, c.document_id, bv.document_id, geteilt.document_id) as document_id
  from ${e}
  left join journal_entries u on u.id = ${e.reversesId}
  left join allocations a on ${e.sourceType} = 'allocation' and a.id = ${e.sourceId}
  left join write_offs w on ${e.sourceType} = 'ausbuchung' and w.id = ${e.sourceId}
  left join cash_entries c on ${e.sourceType} = 'kasse' and c.id = ${e.sourceId}
  left join invoice_settlements rv on ${e.sourceType} = 'verrechnung' and rv.id = ${e.sourceId}
  left join document_settlements bv on ${e.sourceType} = 'verrechnung' and bv.id = ${e.sourceId}
  -- Kursgewinn einer Zahlung: ein eigener Teil der Aufteilung ohne Rechnung. Er gehört zu ihr, wenn die Aufteilung nur eine nennt
  left join lateral (
    select (array_agg(t.invoice_id))[1] as invoice_id, (array_agg(t.document_id))[1] as document_id
    from allocations t
    where a.kind::text = 'kursdifferenz' and t.split_id = a.split_id and coalesce(t.invoice_id, t.document_id) is not null
    having count(distinct coalesce(t.invoice_id, t.document_id)) = 1
  ) geteilt on true`;

/** Jede Rechnung mit dem Anfang ihrer Korrekturkette */
const KETTE = sql`kette(id, anfang) as (
  select id, id from invoices where corrects_id is null
  union all
  select k.id, v.anfang from invoices k join kette v on k.corrects_id = v.id)`;

const leistungstag = (r: SQL) => sql`coalesce(${r}.service_date, ${r}.service_to, ${r}.service_from, ${r}.issue_date)`;

/**
 * Leistungsdatum nach dem Anfang der Kette. Der Erlös einer Anzahlung entsteht bei Bilanzierung erst mit der Leistung der
 * Schlussrechnung, an der Quelle steht aber die Anzahlung: Es zählt der Leistungstag der Schlussrechnung.
 */
const LEISTUNG = sql`
  with recursive ${KETTE}
  select z.entry_id, coalesce(schluss.tag, ${leistungstag(sql`r`)}, d.service_to, d.service_from, d.document_date, z.gebucht) as datum
  from (${ZIELE}) z
  left join kette on kette.id = z.invoice_id
  left join invoices r on r.id = kette.anfang
  left join documents d on d.id = z.document_id
  left join lateral (
    select min(${leistungstag(sql`s`)}) as tag
    from invoice_lines p join invoices s on s.id = p.invoice_id
    where z.bilanz and r.advance_type = 'anzahlung' and p.deduction_of = r.id
      and s.kind = 'rechnung' and s.status = 'final' and s.replaces_invoice_id is null
  ) schluss on true`;

/**
 * Welcher Beleg eine Bilanzbuchung ausgelöst hat: der aus der Kette ihrer Quelle, der in derselben Transaktion festgeschrieben
 * wurde. Beide Zeitpunkte setzt now() der Datenbank, sie sind dann gleich; locked_at der Rechnung käme von der Uhr der App.
 */
const AUSLOESER = sql`bilanz as (
    select ${e.id}, ${e.sourceId}, ${e.createdAt} from ${e} where ${BILANZBUCHUNG}
  ), folge as (
    select id, coalesce(corrects_id, case when variant is null then replaces_invoice_id end) as vorgaenger from invoices where status = 'final'
  ), belege(anfang, id) as (
    select distinct source_id, source_id from bilanz
    union
    select b.anfang, f.id from folge f join belege b on f.vorgaenger = b.id
  ), ausloeser as (
    select b.id as entry_id, min(i.issue_date) as tag
    from bilanz b
    join belege on belege.anfang = b.source_id
    join invoices i on i.id = belege.id
    join audit_log a on a.table_name = 'invoices' and a.row_id = i.id::text and a.at = b.created_at
      and a.new_value ->> 'locked_at' is not null and a.old_value ->> 'locked_at' is null
    group by b.id
  )`;

/**
 * Belegdatum der Rechnung bzw. des Belegs, mit zwei Ausnahmen:
 *
 * - Das Storno eines Eingangsbelegs hat keinen eigenen Beleg. Es hebt ihn meist im selben Zeitraum auf (cancellationDate,
 *   gleiches Buchungsdatum) und zählt dann mit ihm; ist der Zeitraum gemeldet oder war es eine Barzahlung, am Tag des Stornos.
 * - Eine Bilanzbuchung zählt mit dem Beleg, der sie ausgelöst hat. Löst eine Schlussrechnung den Erlös der Anzahlung aus, zählt er
 *   mit der Anzahlung; stammt die noch aus der EÜR, steht ihr Erlös dort schon, und die Bilanzbuchung zählt am Buchungstag.
 */
const BELEG = sql`
  with recursive ${AUSLOESER}
  select z.entry_id, case
      when z.quelle = 'document' and z.gebucht <> z.urspruenglich then z.gebucht
      when z.bilanz and ausloeser.tag is not null then ausloeser.tag
      when z.bilanz and r.advance_accounting is null then z.gebucht
      else coalesce(r.issue_date, d.document_date, z.gebucht)
    end as datum
  from (${ZIELE}) z
  left join ausloeser on ausloeser.entry_id = z.entry_id
  left join invoices r on r.id = z.invoice_id
  left join documents d on d.id = z.document_id`;

/** Datum einer Buchung und, außer beim Buchungsdatum, die Unterabfrage, die es liefert (Spalten entry_id und datum) */
export interface Datumsbezug {
  datum: SQL;
  tabelle: SQL | null;
}

export function datumsbezug(modus: Exclude<KostenstellenDatum, "euer">): Datumsbezug {
  if (modus === "buchung") return { datum: sql`${e.date}`, tabelle: null };
  return { datum: sql`bezug.datum`, tabelle: sql`(${modus === "beleg" ? BELEG : LEISTUNG}) bezug` };
}

export const zurBuchung = eq(sql`bezug.entry_id`, e.id);
