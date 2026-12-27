import { kost1Zuwachs, nachKost1, periodRange, type AdvanceVatChange, type Kost1Betrag, type TaxTreatment, type VatPeriod } from "@haben/core";
import { and, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import {
  advancePayments,
  anzahlungenImStorno,
  anzahlungsAbzuege,
  invoiceTaxReader,
  invoiceTotalsById,
  leistungstag,
  rechnungKost1Gewichte,
} from "../rechnungen/index.ts";
import type { RevenueSource } from "./vat-figures.ts";

/*
 * Belege, die die Voranmeldung im Zeitraum der Leistung meldet (Kz 43 und 48, umsaetze-nach-leistung.ts): Rechnungen,
 * Stornos und Korrekturen nach dem Leistungstag (leistungstag in rechnungen), die Schlussrechnung mit den abgezogenen
 * Anzahlungen, Skonto und Forderungsausfall im Monat der Ausbuchung, bis zur Rückzahlung gehaltene Minderungen. Welche
 * Belege zählen, entscheidet der Aufrufer.
 */

export type Rechnung = typeof schema.invoices.$inferSelect;
export type Taxes = ReturnType<typeof invoiceTaxReader>;
/** Ob ein Beleg der Behandlung im Zeitraum der Leistung zählt */
export type Zaehlt = (r: Rechnung, taxes: Taxes) => Promise<boolean>;

export const summe = (quellen: readonly RevenueSource[]) => quellen.reduce((s, r) => s + r.base, 0);

/**
 * Entgelt der Leistung je Beleg. Die Schlussrechnung und ihr Storno ziehen Abschläge als eigene Positionen ab; abgezogene
 * Anzahlungen gehören zum Entgelt der Leistung, abgezogene Teilleistungen nicht (sie zählen im Monat ihrer eigenen Leistung).
 */
async function entgeltJeBeleg(ids: string[], q: Db | Tx): Promise<Map<string, number>> {
  const totals = await invoiceTotalsById(ids, q);
  const abzuege = await anzahlungsAbzuege(ids, q);
  return new Map(ids.map((id) => [id, (totals.get(id)?.net ?? 0) - (abzuege.get(id) ?? 0)]));
}

/** Rechnungen, Stornos und Korrekturen der Behandlungen mit Leistung im Zeitraum, je Beleg mit dem Entgelt der Leistung */
export async function rechnungenNachLeistung(period: VatPeriod, behandlungen: readonly TaxTreatment[], zaehlt: Zaehlt, q: Db | Tx): Promise<RevenueSource[]> {
  const { start, end } = periodRange(period);
  const i = schema.invoices;
  const imZeitraum = (spalte: typeof i.issueDate | typeof i.serviceDate) => and(gte(spalte, start), lt(spalte, end));
  const kandidaten = await q
    .select()
    .from(i)
    .where(
      and(
        eq(i.status, "final"),
        inArray(i.taxTreatment, [...behandlungen]),
        // aus Lexoffice übernommen: dort schon gemeldet
        isNull(i.lexofficeVoucherId),
        or(imZeitraum(i.issueDate), imZeitraum(i.serviceDate)),
      ),
    );
  const rechnungen = kandidaten.filter((r) => leistungstag(r) >= start && leistungstag(r) < end);
  if (rechnungen.length === 0) return [];
  const taxes = invoiceTaxReader(q);
  const zaehlen: Rechnung[] = [];
  for (const r of rechnungen) if (await zaehlt(r, taxes)) zaehlen.push(r);
  const entgelte = await entgeltJeBeleg(
    zaehlen.map((r) => r.id),
    q,
  );
  return zaehlen.map((r) => ({
    type: "invoice",
    date: leistungstag(r),
    invoiceId: r.id,
    number: r.number ?? "",
    customer: r.buyer?.name ?? "",
    treatment: r.taxTreatment,
    exemptionReason: r.exemptionReason,
    rate: 0,
    base: entgelte.get(r.id)!,
    tax: 0,
  }));
}

/** Skonto und Forderungsausfall auf Rechnungen der Behandlungen im Zeitraum, samt Aufhebung (mit umgekehrtem Vorzeichen) */
export async function ausbuchungenNachLeistung(period: VatPeriod, behandlungen: readonly TaxTreatment[], zaehlt: Zaehlt, q: Db | Tx): Promise<RevenueSource[]> {
  const { start, end } = periodRange(period);
  const w = schema.writeOffs;
  const i = schema.invoices;
  const rows = await q
    .select({ date: w.date, amount: w.amount, rechnung: i })
    .from(w)
    .innerJoin(i, eq(i.id, w.invoiceId))
    .where(
      and(
        inArray(w.kind, ["skonto", "forderungsausfall"]),
        gte(w.date, start),
        lt(w.date, end),
        inArray(i.taxTreatment, [...behandlungen]),
        isNull(i.lexofficeVoucherId),
      ),
    );
  const taxes = invoiceTaxReader(q);
  const result: RevenueSource[] = [];
  for (const { date, amount, rechnung } of rows) {
    // Was nicht im Zeitraum der Leistung zählt (Anzahlung, Leistung vor 2025 als Kleinunternehmer), mindert die Ausbuchung auch nicht
    if (!(await zaehlt(rechnung, taxes))) continue;
    result.push({
      type: "ausbuchung",
      date,
      invoiceId: rechnung.id,
      number: rechnung.number ?? "",
      customer: rechnung.buyer?.name ?? "",
      treatment: rechnung.taxTreatment,
      exemptionReason: rechnung.exemptionReason,
      rate: 0,
      base: -amount,
      tax: 0,
    });
  }
  return result;
}

/**
 * Was den offenen Betrag eines mindernden Belegs ändert: Zahlung, Ausbuchung, Verrechnung und die abgezogene Anzahlung, die
 * erstattet ist oder in einer neuen Schlussrechnung zählt (anzahlungenImStorno); Bemessungsgrundlage, Rückzahlung negativ
 */
type Ausgleich = { date: string; base: number };

async function ausgleicheJeBeleg(ids: string[], q: Db | Tx): Promise<Map<string, Ausgleich[]>> {
  const result = new Map<string, Ausgleich[]>();
  const dazu = (id: string, ausgleich: Ausgleich) => result.set(id, [...(result.get(id) ?? []), ausgleich]);
  if (ids.length === 0) return result;
  for (const p of await advancePayments(ids, q, "plan")) dazu(p.invoiceId, { date: p.date, base: p.shares.reduce((s, x) => s + x.base, 0) });
  for (const { stornoId, date, base } of await anzahlungenImStorno(ids, q)) dazu(stornoId, { date, base });
  return result;
}

/**
 * Bis zur Rückzahlung gehaltene Minderungen schon bezahlter Rechnungen der Behandlungen (`verlauf`, etwa
 * nachLeistungBisZurRueckzahlung in rechnungen): im Monat von Storno oder Korrektur als Gegenbetrag, mit der Rückzahlung
 * als Minderung. Nur Ketten mit einem Storno oder einer Korrektur mit Kennzeichen der Rückgewähr (#1228) vor dem Ende des
 * Zeitraums, vorher hält nichts.
 *
 * Mit `jeKost1` (Bericht je Betrieb, #484) trägt jede Quelle ihren Betrag je KOST1 (`kost1Teile`): die Änderung des Bestands
 * je mindernden Beleg (bestandAm), je KOST1 nach den Erlösen des Belegs. Ein Tag, dessen Änderungen sich zusammen aufheben,
 * bekommt dafür eine Quelle über 0 (tageDerKette).
 */
export async function gehalteneMinderungen(
  period: VatPeriod,
  behandlungen: readonly TaxTreatment[],
  zaehlt: Zaehlt,
  verlauf: (anfang: Rechnung, taxes: Taxes) => Promise<AdvanceVatChange[]>,
  q: Db | Tx,
  jeKost1 = false,
): Promise<RevenueSource[]> {
  const { start, end } = periodRange(period);
  const anfaenge = await q.execute<{ id: string }>(sql`with recursive up(id, parent) as (
    select id, corrects_id from invoices
      where reduction_rule is not null and status = 'final' and tax_treatment in ${behandlungen} and issue_date < ${end}
    union select i.id, i.corrects_id from up join invoices i on i.id = up.parent
  ) select distinct id from up where parent is null`);
  if (anfaenge.length === 0) return [];
  const i = schema.invoices;
  const rechnungen = await q
    .select()
    .from(i)
    .where(
      and(
        inArray(
          i.id,
          [...anfaenge].map((r) => r.id),
        ),
        eq(i.status, "final"),
        inArray(i.taxTreatment, [...behandlungen]),
        isNull(i.lexofficeVoucherId),
      ),
    );
  const taxes = invoiceTaxReader(q);
  const gezaehlt: Rechnung[] = [];
  for (const r of rechnungen) if (await zaehlt(r, taxes)) gezaehlt.push(r);
  const mindernde = jeKost1 ? await minderndeBelege(gezaehlt, q) : new Map<string, MinderndeBelege>();
  const gewichte = new Map<string, Promise<Kost1Betrag[]>>();
  const erloese = (id: string) =>
    gewichte.get(id) ??
    gewichte
      .set(
        id,
        rechnungKost1Gewichte(q, id, { ohneVerrechnung: true, auchOhneKost1: true }).then((m) => [...m.values()].flat()),
      )
      .get(id)!;
  const ids = [...mindernde.values()].flat().map((b) => b.id);
  const ausgleiche = await ausgleicheJeBeleg(ids, q);
  const entgelte = await entgeltJeBeleg(ids, q);
  const result: RevenueSource[] = [];
  for (const r of gezaehlt) {
    const kette = { belege: mindernde.get(r.id) ?? [], ausgleiche, entgelte };
    const verlaufJeTag = await verlauf(r, taxes);
    const aenderungen = (jeKost1 ? tageDerKette(verlaufJeTag, kette) : verlaufJeTag).filter(({ date }) => date < end);
    if (!aenderungen.some(({ date }) => date >= start)) continue;
    // let: Bestand nach jeder Änderung
    let bestand: Bestand = new Map();
    for (const { date, shares } of aenderungen) {
      const base = shares.reduce((s, x) => s + x.base, 0);
      const vorher = bestand;
      if (jeKost1) bestand = bestandAm(date, zusammen(vorher.values()) + base, kette);
      const teile = jeKost1 ? await bestandsaenderung(vorher, bestand, erloese) : undefined;
      if (date >= start)
        result.push({
          ...(teile && { kost1Teile: teile }),
          type: "invoice",
          date,
          invoiceId: r.id,
          number: r.number ?? "",
          customer: r.buyer?.name ?? "",
          treatment: r.taxTreatment,
          exemptionReason: r.exemptionReason,
          rate: 0,
          base,
          tax: 0,
        });
    }
  }
  return result;
}

type MinderndeBelege = { id: string; issueDate: string; storno: boolean }[];
/** Gehaltener Betrag je mindernden Beleg; null, wenn die Kette keinen hat */
type Bestand = ReadonlyMap<string | null, number>;
/** Die mindernden Belege einer Kette in Datumsfolge, was sie ausgleicht, und ihr Entgelt (negativ, im Storno einer Korrektur positiv) */
type MinderndeKette = { belege: MinderndeBelege; ausgleiche: ReadonlyMap<string, readonly Ausgleich[]>; entgelte: ReadonlyMap<string, number> };

const zusammen = (betraege: Iterable<number>) => [...betraege].reduce((s, b) => s + b, 0);

/**
 * Der Verlauf und jeder weitere Tag, an dem ein mindernder Beleg entsteht oder ausgeglichen wird: Dort kann sich die Verteilung
 * ändern, obwohl die Summe gleich bleibt, etwa wenn eine Korrektur entsteht und eine gleich hohe erstattet wird.
 */
function tageDerKette(verlauf: AdvanceVatChange[], { belege, ausgleiche }: MinderndeKette): AdvanceVatChange[] {
  const tage = new Set(belege.flatMap((b) => [b.issueDate, ...(ausgleiche.get(b.id) ?? []).map((a) => a.date)]));
  const ohneAenderung = [...tage].filter((tag) => !verlauf.some(({ date }) => date === tag)).map((date) => ({ date, shares: [] }));
  return [...verlauf, ...ohneAenderung].toSorted((a, b) => a.date.localeCompare(b.date));
}

/**
 * Wie sich der gehaltene Betrag am Ende eines Tages auf die mindernden Belege verteilt: Jeder hält, was von ihm noch zu
 * erstatten ist. Das Storno einer Korrektur ist negativ, bis der Kunde es bezahlt (nachträgliche Erhöhung des Entgelts, UStAE 17.1
 * Abs. 2 Satz 4), und mindert so, was das Storno der Rechnung zu viel hält. Hält die Kette nach einem Storno nichts mehr, steht
 * jeder Beleg auf 0.
 *
 * Ist die Rechnung nicht voll bezahlt, hält die Kette weniger: Der offene Rest geht zuerst von den Korrekturen ab, von der
 * ältesten an, dann von den Stornos im Verhältnis ihres Entgelts abzüglich dessen, was darauf schon gezahlt ist.
 */
function bestandAm(date: string, gehalten: number, { belege, ausgleiche, entgelte }: MinderndeKette): Bestand {
  const bestand = new Map<string | null, number>();
  const bisHeute = (id: string) => (ausgleiche.get(id) ?? []).filter((a) => a.date <= date);
  // Eine Rückzahlung kann vor dem Datum ihrer Korrektur liegen: Bis dahin steht sie negativ gegen eine andere Korrektur, auch
  // wenn die Kette zusammen nichts hält
  const amTag = belege.filter((b) => b.issueDate <= date || bisHeute(b.id).length > 0);
  if (gehalten === 0 && amTag.some((b) => b.storno && b.issueDate <= date)) return bestand;
  for (const { id, issueDate } of amTag) bestand.set(id, zusammen(bisHeute(id).map((a) => a.base)) - (issueDate <= date ? entgelte.get(id)! : 0));
  // let: Was die Kette weniger hält, läuft über die Korrekturen
  let rest = zusammen(bestand.values()) - gehalten;
  for (const { id } of amTag.filter((b) => !b.storno)) {
    const ab = Math.max(0, Math.min(bestand.get(id)!, rest));
    bestand.set(id, bestand.get(id)! - ab);
    rest -= ab;
  }
  if (rest === 0) return bestand;
  const offen = [...bestand].map(([kost1, betrag]) => ({ kost1, betrag }));
  for (const { kost1: id, betrag } of nachKost1(-rest, offen)) bestand.set(id, (bestand.get(id) ?? 0) + betrag);
  return bestand;
}

/** Die Änderung zwischen zwei Beständen nach KOST1, je Beleg kumuliert gerundet: Raten lassen keinen Cent stehen */
async function bestandsaenderung(vorher: Bestand, nachher: Bestand, erloese: (id: string) => Promise<Kost1Betrag[]>): Promise<Kost1Betrag[]> {
  const teile: Kost1Betrag[] = [];
  for (const id of new Set([...vorher.keys(), ...nachher.keys()]))
    if (vorher.get(id) !== nachher.get(id)) teile.push(...kost1Zuwachs(id ? await erloese(id) : [], vorher.get(id) ?? 0, nachher.get(id) ?? 0));
  return teile;
}

/** Die Stornos und Korrekturen mit Kennzeichen je Kette der Rechnungen, die ältesten zuerst, in einer Abfrage für alle Ketten */
async function minderndeBelege(rechnungen: readonly Rechnung[], q: Db | Tx): Promise<Map<string, MinderndeBelege>> {
  const result = new Map<string, MinderndeBelege>();
  if (rechnungen.length === 0) return result;
  const rows = await q.execute<{ wurzel: string; id: string; issue_date: string; storno: boolean }>(sql`with recursive kette(wurzel, id) as (
    select id, id from invoices where id in ${rechnungen.map((r) => r.id)}
    union select k.wurzel, i.id from invoices i join kette k on i.corrects_id = k.id where i.status = 'final'
  ) select k.wurzel, i.id, i.issue_date::text as issue_date, i.kind = 'storno' as storno
    from invoices i join kette k on k.id = i.id where i.reduction_rule is not null order by i.issue_date, i.number_year, i.number_counter, i.number`);
  for (const { wurzel, id, issue_date, storno } of rows) result.set(wurzel, [...(result.get(wurzel) ?? []), { id, issueDate: issue_date, storno }]);
  return result;
}
