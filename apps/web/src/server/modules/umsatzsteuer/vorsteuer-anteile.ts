import {
  ACCOUNTS,
  abziehbareSteuer,
  ausfuehrungstag13b,
  belegPrivat,
  betrieblichNetto,
  betrieblichSteuer,
  gespeicherterAnteil,
  keinGemischterAbzug,
  isTableRate,
  leistungNichtAusgefuehrt,
  leistungsdatum,
  paidTaxShares,
  type InvoiceTotals,
  type TaxShare,
  type Prozent,
} from "@haben/core";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { abzugZeilen } from "./abzug-zeilen.ts";
import { entnahmeZeilen } from "./entnahme-zeilen.ts";
import { jahrDesTages } from "../stammdaten/index.ts";

/*
 * Wie viel Vorsteuer eines Belegs gerade abziehbar wird, wenn er seine Steuer auf dem Zwischenkonto (SKR03 1548, SKR04
 * 1434) geparkt hat: die Gutschrift, die bereits Bezahltes erstattet (#786), und die Rechnung, deren Leistung beim Buchen
 * noch nicht ausgeführt ist (#693). Der Anteil ist anteilig je Steuersatz und wird fortgeschrieben wie bei den Rechnungen
 * (settlementTaxShares): Ziel kumuliert minus dem, was die bisherigen Ausgleiche samt Freigaben schon umgebucht haben. So
 * ergeben alle zusammen genau die Vorsteuer des Belegs.
 *
 * Ob der Beleg überhaupt etwas auf dem Zwischenkonto hat, sagt das Journal und nicht die Angabe am Beleg: Der Nachweis
 * ist die Buchung selbst, damit Altbestand, Kleinunternehmer und 0 % unberührt bleiben und ein nachträglich gesetztes
 * Leistungsdatum nicht rückwirkend umbucht.
 *
 * Hier steht nur die Rechnung; gebucht wird an zwei Stellen: den Ausgleich (modules/bank/vorsteuer-ausgleich.ts) und die
 * Freigaben zum Leistungs- und zum Rechnungsdatum (modules/umsatzsteuer/vorsteuer-freigabe.ts). Das Modul umsatzsteuer
 * liegt unter bank, deshalb liegt die gemeinsame Rechnung hier und nicht dort.
 */

/** Beträge des Belegs je Steuersatz, wie sie auf der Rechnung stehen (nicht nachgerechnet) */
export async function belegTotals(tx: Tx, doc: { id: string; net: number; tax: number; gross: number }): Promise<InvoiceTotals> {
  const rows = await tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, doc.id));
  const taxes = rows.map((r) => ({ rate: r.taxRate, base: r.net, tax: r.tax, vorsteuerAnteil: r.vorsteuerAnteil })).sort((a, b) => b.rate - a.rate);
  return { net: doc.net, tax: doc.tax, gross: doc.gross, taxes };
}

/**
 * Steuersatz zum Steuerschlüssel der Vorsteuer: 19 %, 7 % und der eigene Satz des Belegs (#696), für den VStAndere
 * steht; je Beleg gibt es höchstens einen (customRateProblem)
 */
export function satzZumSchluessel(code: string | null, customRate: number | null = null): number | null {
  if (code === "VSt19") return 1900;
  if (code === "VSt7") return 700;
  if (code === "VSt16") return 1600;
  if (code === "VSt5") return 500;
  if (code === "VStAndere") return customRate;
  return null;
}

/** Der eigene Satz des Belegs (#696), null ohne */
export async function customRateOf(tx: Tx, documentId: string): Promise<number | null> {
  const rows = await tx.select({ rate: schema.documentAmounts.taxRate }).from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, documentId));
  // Ein Satz ohne Zeile in der Steuersatztabelle; nur er trägt VStAndere
  return rows.map((r) => r.rate).find((rate) => !isTableRate(rate)) ?? null;
}

/**
 * Beide Konten dieses Zwischenkontos: SKR03 1548 und SKR04 1434. Nach einem Wechsel des Kontenrahmens zum Jahreswechsel
 * steht die Buchung des Belegs noch im alten Rahmen; gesucht wird deshalb in beiden, gebucht wird im eingestellten.
 */
export const ZWISCHENKONTEN: readonly string[] = [ACCOUNTS.SKR03.vorsteuerNochNichtAbziehbar, ACCOUNTS.SKR04.vorsteuerNochNichtAbziehbar];

/** Konten der geparkten Umsatzsteuer nach § 13b (#2181), in beiden Kontenrahmen wie ZWISCHENKONTEN */
const UST_13B_PARK: readonly string[] = [ACCOUNTS.SKR03.ustRcNochNichtEntstanden, ACCOUNTS.SKR04.ustRcNochNichtEntstanden];

/** Alle Parkkonten eines Belegs: das Zwischenkonto der Vorsteuer und die geparkte Umsatzsteuer nach § 13b */
export const PARKKONTEN: readonly string[] = [...ZWISCHENKONTEN, ...UST_13B_PARK];

/**
 * Bedingung an eine Zeile der Belegbuchung (`zeile` ist der Alias von journal_lines in der Abfrage): Sie parkt die Steuer
 * nach § 13b, steht also auf der geparkten Umsatzsteuer (SKR03 1725, SKR04 3865) oder als Vorsteuer § 13b (VSt13b) auf dem
 * Zwischenkonto (#2181). Nur mit festen Aliasen aus dem Code aufrufen, nie mit Eingaben.
 */
export function parktSteuer13b(zeile: "l" | "bl"): SQL {
  const l = sql.raw(zeile);
  return sql`(${l}.account in (${UST_13B_PARK[0]!}, ${UST_13B_PARK[1]!}) or (${l}.account in (${ZWISCHENKONTEN[0]!}, ${ZWISCHENKONTEN[1]!}) and ${l}.tax_code = 'VSt13b'))`;
}

/**
 * Was die Belegbuchung geparkt hat: „13b“, wenn sie eine Zeile auf der geparkten Umsatzsteuer nach § 13b (SKR03 1725, SKR04
 * 3865) oder die Vorsteuer § 13b (VSt13b) auf dem Zwischenkonto hat (#2181), „vorsteuer“ bei sonst einer Zeile auf dem
 * Zwischenkonto (#693, #786), sonst null. Die Buchung selbst ist der Beleg dafür, nicht die Angaben am Beleg.
 */
export async function parkart(tx: Tx, documentId: string): Promise<"vorsteuer" | "13b" | null> {
  const [row] = await tx.execute<{ steuer13b: number; zwischenkonto: number }>(sql`
    select count(*) filter (where ${parktSteuer13b("l")})::int as steuer13b,
           count(*) filter (where l.account in (${ZWISCHENKONTEN[0]!}, ${ZWISCHENKONTEN[1]!}))::int as zwischenkonto
      from journal_lines l
      join journal_entries e on e.id = l.entry_id
     where e.source_type = 'document' and e.source_id = ${documentId} and e.reverses_id is null`);
  if (Number(row?.steuer13b ?? 0) > 0) return "13b";
  return Number(row?.zwischenkonto ?? 0) > 0 ? "vorsteuer" : null;
}

/**
 * Erledigter Betrag, der die Vorsteuer berichtigt: Zuordnungen, Verrechnungen und Kursdifferenzen, ohne ausgebuchtes
 * Skonto und ohne Kursdifferenzen vor `ausfuehrung` (sie ziehen nichts: Sie sind keine Zahlung, § 16 Abs. 6 UStG).
 * Mit `vor` nur Ausgleiche vor diesem Tag, an ihrem Wirktag (#2181, #2202: Was erst nach der Ausführung gezahlt ist, ist
 * keine Vorauszahlung, auch wenn es zuerst zugeordnet wurde). Vorzeichen wie in `settledOn` (Gutschrift positiv).
 */
export async function steuerlichAusgeglichen(tx: Tx, documentId: string, ausfuehrung: string | null, vor: string | null = null): Promise<number> {
  const [row] = await tx.execute<{ summe: number }>(sql`
    select coalesce(sum(amount), 0)::bigint as summe from (
      select a.amount, coalesce(a.date, t.booking_date) as date
        from allocations a join bank_transactions t on t.id = a.transaction_id where a.document_id = ${documentId}
      union all select amount, date from document_settlements where document_id = ${documentId}
      union all select amount, date from write_offs where document_id = ${documentId} and kind <> 'skontoErhalten'
        and not (kind = 'kursdifferenz' and ${ausfuehrung}::date is not null and date < ${ausfuehrung}::date)
    ) ausgeglichen
    where ${vor}::date is null or date < ${vor}::date`);
  return Number(row?.summe ?? 0);
}

/** Trägt der Beleg eine Freigabe zum Leistungs- oder Rechnungsdatum (auch eine aufgehobene)? */
async function hatFreigabe(tx: Tx, documentId: string): Promise<boolean> {
  const [freigabe] = await tx
    .select({ id: schema.journalEntries.id })
    .from(schema.journalEntries)
    .where(and(eq(schema.journalEntries.sourceType, "freigabe"), eq(schema.journalEntries.sourceId, documentId)))
    .limit(1);
  return freigabe !== undefined;
}

/**
 * Führt der Beleg seine geparkte Steuer über Freigaben zur Ausführung? Ja, wenn er eine trägt oder trug, und ebenso, wenn
 * sie noch auf ihren Tag in einem späteren Jahr wartet (#2201, freigabe-faellig.ts): Dann zählt er für Zahlungen und
 * Aufhebungen wie einer mit gebuchter Freigabe. Nein bei der Gutschrift „erstattet bereits Bezahltes“ (#786, sie parkt
 * ohne Freigabe) und wenn das Jahr der Ausführung abgeschlossen ist (dort bucht Haben keine Freigabe, die Steuer bleibt bis
 * zur Zahlung geparkt). Die Belegbuchung selbst sagt, ob geparkt ist (parkart), nicht die Angaben am Beleg.
 */
export async function fuehrtFreigabe(tx: Tx, documentId: string): Promise<boolean> {
  if (await hatFreigabe(tx, documentId)) return true;
  const [doc] = await tx
    .select({
      documentDate: schema.documents.documentDate,
      serviceFrom: schema.documents.serviceFrom,
      serviceTo: schema.documents.serviceTo,
      gross: schema.documents.gross,
      erstattetBezahltes: schema.documents.erstattetBezahltes,
    })
    .from(schema.documents)
    .where(eq(schema.documents.id, documentId));
  if (!doc?.documentDate || doc.gross < 0 || doc.erstattetBezahltes) return false;
  const art = await parkart(tx, documentId);
  const angabe = { belegdatum: doc.documentDate, leistungVon: doc.serviceFrom, leistungBis: doc.serviceTo };
  if (art === null || (art === "vorsteuer" && !leistungNichtAusgefuehrt(angabe))) return false;
  const tag = art === "13b" ? ausfuehrungstag13b(angabe) : leistungsdatum(angabe);
  const [geschlossen] = await tx
    .select({ year: schema.yearClosings.year })
    .from(schema.yearClosings)
    .where(eq(schema.yearClosings.year, await jahrDesTages(tag, tx)));
  return geschlossen === undefined;
}

/**
 * Tag der Ausführung, wenn der Beleg seine Steuer über eine Freigabe zum Leistungs- oder Rechnungsdatum führt (#693,
 * fuehrtFreigabe, auch wenn sie noch wartet); sonst null, etwa bei der Gutschrift „erstattet bereits Bezahltes“ (#786),
 * deren Kursdifferenz weiter ausgleicht. Bei der geparkten Steuer nach § 13b der Ablauf des Monats der Leistung (#2181):
 * Erst dann entsteht sie ohne Zahlung.
 */
export async function ausfuehrungMitFreigabe(tx: Tx, documentId: string): Promise<string | null> {
  const [doc] = await tx
    .select({ documentDate: schema.documents.documentDate, serviceFrom: schema.documents.serviceFrom, serviceTo: schema.documents.serviceTo })
    .from(schema.documents)
    .where(eq(schema.documents.id, documentId));
  if (!doc?.documentDate) return null;
  if (!(await fuehrtFreigabe(tx, documentId))) return null;
  const angabe = { belegdatum: doc.documentDate, leistungVon: doc.serviceFrom, leistungBis: doc.serviceTo };
  return (await parkart(tx, documentId)) === "13b" ? ausfuehrungstag13b(angabe) : leistungsdatum(angabe);
}

/**
 * Was die bisherigen Ausgleiche dieses Belegs schon vom Zwischenkonto auf die Vorsteuer umgebucht haben, je Steuersatz,
 * mit Gegenbuchungen (Aufhebung) netto. Gelesen wird das Journal, nicht aus den Beträgen gerechnet: So stimmt der
 * fortgeschriebene Anteil auch dann, wenn ein Ausgleich vor dieser Umbuchung lag — der Saldo des Kontos ist die Wahrheit
 * über das, was noch offen ist.
 *
 * Buchungen ab dem Ausführungsdatum (`ausfuehrung`) zählen nicht mit, wie im Ziel (steuerlichAusgeglichen mit `vor`): die
 * Freigabe zum Ausführungsdatum, die schon ab dem Buchen im Journal steht (#693) — eine Zahlung vor der Ausführung zöge
 * ihren Anteil sonst ein zweites Mal —, und die Gegenbuchung einer Aufhebung nach der Ausführung, deren Zuordnung das Ziel
 * weiter als gezahlt zählt (#2202). Alle Buchungen davor zählen unabhängig von ihrer Reihenfolge, auch die Freigabe zum
 * Rechnungsdatum vor einem Skonto zur Vorkasse und die Gegenbuchung einer Aufhebung nach dem Tag des Ausgleichs: Ein
 * nachgereichter, älterer Auszug soll den Anteil nicht neu verteilen.
 *
 * Anders als zwischenkontoSaldo (vorsteuer-freigabe.ts) ohne die Buchung des Belegs und ohne Skonto, mit der Grundlage
 * so, wie sie gebucht ist, und mit Sätzen ohne Steuer: Es geht um das schon Umgebuchte, nicht um den Rest.
 */
async function bisherUmgebucht(tx: Tx, documentId: string, ausfuehrung: string | null): Promise<TaxShare[]> {
  const rows = await tx.execute<{ tax_code: string | null; bewegt: number; basis: number }>(sql`
    select l.tax_code, sum(l.debit - l.credit)::bigint as bewegt, sum(coalesce(l.basis, 0))::bigint as basis
      from journal_lines l
      join journal_entries e on e.id = l.entry_id
     where (l.account = ${ZWISCHENKONTEN[0]!} or l.account = ${ZWISCHENKONTEN[1]!})
       and ((e.source_type = 'allocation' and e.source_id in (select id from allocations where document_id = ${documentId}))
         or (e.source_type = 'verrechnung' and e.source_id in (select id from document_settlements where document_id = ${documentId}))
         or (e.source_type = 'ausbuchung' and e.source_id in
               (select id from write_offs where document_id = ${documentId} and kind <> 'skontoErhalten'))
         -- Beim Buchen schon freigegeben (#693): Der Ausgleich darf dieselbe Steuer nicht ein zweites Mal ziehen
         or (e.source_type = 'freigabe' and e.source_id = ${documentId}))
       -- Nur die Freigabe zum Ausführungsdatum trägt ein Datum, das noch kommen kann; alles andere zählt, auch nachgereicht
       and (${ausfuehrung}::date is null or e.date < ${ausfuehrung}::date)
     group by l.tax_code`);
  const customRate = await customRateOf(tx, documentId);
  return [...rows].flatMap((r) => {
    const rate = satzZumSchluessel(r.tax_code, customRate);
    return rate === null ? [] : [{ rate, base: Number(r.basis), tax: Number(r.bewegt) }];
  });
}

/**
 * Anteil eines Ausgleichs auf diesen Beleg, je Steuersatz, mit dem Vorzeichen des Ausgleichs (negativ heißt: Steuer wird
 * frei); null, wenn seine Buchung nichts auf das Zwischenkonto gelegt hat (Altbestand, Kleinunternehmer, 0 %, kein
 * Leistungsdatum nach dem Belegdatum). `amount` trägt das Vorzeichen des Ausgleichs (Zuordnung, Kursdifferenz,
 * Verrechnung), wie in `settledOn`, `datum` ist der Tag seiner Buchung; erst nach dem Sperren von Beleg und Umsatz
 * aufrufen.
 *
 * Ab der Ausführung ist die ganze Vorsteuer abziehbar (§ 15 Abs. 1 Satz 1 Nr. 1 UStG, Leistung und Rechnung liegen vor):
 * Ein Ausgleich an oder nach ihrem Tag bucht nichts mehr um, auch eine Teilzahlung nicht, und ein Skonto mindert die
 * Vorsteuer wie bei jedem Beleg (§ 17 Abs. 1 Satz 2 UStG). Maßgeblich ist die Ausführung selbst, nicht der Tag der
 * Freigabe: Eine Zahlung vor dem Rechnungsdatum wird schon zum Rechnungsdatum freigegeben, abziehbar wird die
 * ganze Steuer aber erst mit der Leistung. Eine Kursdifferenz vor der Ausführung zieht nichts.
 */
/** Erledigter Betrag (Zahlung auf einen Beleg negativ, wie in `settledOn`), dem Betrag nach höchstens der Bruttobetrag */
const bisZumBrutto = (gross: number, erledigt: number) => Math.sign(erledigt) * Math.min(Math.abs(gross), Math.abs(erledigt));

export async function vorsteuerAnteile(
  tx: Tx,
  doc: { id: string; privateShare: Prozent },
  totals: InvoiceTotals,
  amount: number,
  datum: string,
  kursdifferenz = false,
): Promise<TaxShare[] | null> {
  // Der Saldo kann nach einem Wechsel des Kontenrahmens auf dem Konto des alten Rahmens stehen; die Umbuchung selbst
  // bucht dann im eingestellten Rahmen, mit dessen Vorsteuerkonto, damit Kz 66 sie sieht
  // Die geparkte Steuer nach § 13b rechnet steuer13b-anteil.ts (#2181); dort steht keine Vorsteuer zu 19 % oder 7 %
  if ((await parkart(tx, doc.id)) !== "vorsteuer") return null;
  keinGemischterAbzug((await abzugZeilen([doc.id], tx)).get(doc.id) ?? []);
  const ausfuehrung = await ausfuehrungMitFreigabe(tx, doc.id);
  if (ausfuehrung !== null && datum >= ausfuehrung) return null;
  if (kursdifferenz && ausfuehrung !== null && datum < ausfuehrung) return [];
  const bisher = await bisherUmgebucht(tx, doc.id, ausfuehrung);
  // Der Privatanteil und der nicht abziehbare Teil (§ 15 Abs. 4 UStG) stehen schon beim Buchen nicht auf dem
  // Zwischenkonto: Das Ziel wird deshalb vor dem Abzug der bisherigen Umbuchungen auf den geschäftlichen, abziehbaren
  // Teil gebracht, kumuliert gerundet. So endet das Konto bei null statt um diese Teile im Soll.
  // Trägt der Beleg Zeilen privatentnahme, steht deren Anteil schon beim Buchen nicht auf dem Zwischenkonto (#1975);
  // sonst gilt der Privatanteil in Prozent
  const privat = belegPrivat(doc.privateShare, (await entnahmeZeilen([doc.id], tx)).get(doc.id) ?? []);
  // Vor der Ausführung zählt nur, was vor ihr gezahlt ist, auch wenn eine spätere Zahlung zuerst zugeordnet wurde (#2202),
  // und höchstens der Bruttobetrag: Eine falsche Zuordnung, die erst nach der Ausführung aufgehoben wird, bleibt bis dahin
  // gezahlt (#782), die richtige kommt hinzu
  const gezahlt = bisZumBrutto(totals.gross, (await steuerlichAusgeglichen(tx, doc.id, ausfuehrung, ausfuehrung)) + amount);
  const ziel = paidTaxShares(totals, gezahlt).map((s) => {
    const gesamt = totals.taxes.find((t) => t.rate === s.rate);
    return {
      rate: s.rate,
      base: betrieblichNetto(privat, s.rate, s.base, gesamt?.base ?? s.base),
      tax: abziehbareSteuer(betrieblichSteuer(privat, s.rate, s.tax, gesamt?.tax ?? s.tax), gespeicherterAnteil({}, gesamt?.vorsteuerAnteil)),
    };
  });
  return ziel.map((t) => {
    const recorded = bisher.filter((r) => r.rate === t.rate);
    return {
      rate: t.rate,
      base: t.base - recorded.reduce((sum, r) => sum + r.base, 0),
      tax: t.tax - recorded.reduce((sum, r) => sum + r.tax, 0),
    };
  });
}

/**
 * Anteil der Zahlungen, die vor dem Rechnungsdatum liegen: Er ist mit der Rechnung abziehbar, nicht schon mit der
 * Zahlung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG, UStAE 15.3 Abs. 1 Satz 2), und deshalb bucht ihn
 * umsatzsteuer/vorsteuer-freigabe.ts als eigene Freigabe zum Rechnungsdatum. Zurück kommt, was die Ausgleiche und die
 * Freigaben bis `tag` (frühestens das Rechnungsdatum) noch nicht gezogen haben — also der noch offene Unterschied, nach
 * einer Aufhebung mit positivem Vorzeichen; leer, wenn es keinen gibt.
 */
export async function anteilZumRechnungsdatum(
  tx: Tx,
  doc: { id: string; privateShare: Prozent; documentDate: string | null },
  totals: InvoiceTotals,
  tag: string,
): Promise<TaxShare[]> {
  if (!doc.documentDate) return [];
  return (await vorsteuerAnteile(tx, doc, totals, 0, tag)) ?? [];
}
