import {
  advanceBalanceDifference,
  advanceReportingPosting,
  advanceUsesPayments,
  advanceVatDifference,
  type AdvanceVatChange,
  invoicePaymentPosting,
  nichtFaelligOhneKost1,
  type BasisPoints,
  type Kost1Betrag,
  type TaxShare,
  totalsFromTaxes,
} from "@haben/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { today } from "../../today.ts";
import { datevKostenstellenProblem, datumGesperrt, openBooks, post, type Posting } from "../buchhaltung/index.ts";
import { abgrenzungenEinzeln } from "./abgrenzung-ruecknahme.ts";
import { gebuchteAbgrenzung, gebuchteSteueranteile, hatVerrechnung, UMBUCHUNGSTEXTE, verrechnungstage } from "./advance-vat-gebucht.ts";
import { loadAdvanceVatPlan, ausAltenBuechern, refundOnly, type ManagedAdvancePlan } from "./advance-vat-plan.ts";
import { InvoiceError } from "./invoice-error.ts";
import { type Ausfall, rechnungKost1Gewichte } from "./rechnung-kost1.ts";
import { mitNeuerKorrektur, umbuchungKost1 } from "./umbuchung-kost1.ts";
import { invoiceTaxReader, zeilenZurRechnung } from "./invoice-tax.ts";

type Invoice = typeof schema.invoices.$inferSelect;

/** Betroffene Anzahlung oder die in einer Schlussrechnung abgezogenen neuen Anzahlungen. */
async function affectedAdvances(tx: Tx, invoiceId: string) {
  const [invoice] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId));
  return invoice ? betroffeneAnzahlungen(tx, invoice) : [];
}

/** Wie affectedAdvances, auch für einen Beleg, den es noch nicht gibt (Buchungsvorschau, #3743) */
export async function betroffeneAnzahlungen(tx: Tx, invoice: Invoice) {
  const invoiceId = invoice.id;
  const original = await invoiceTaxReader(tx).original(invoice);
  // KU hat keine Anzahlungs-USt, benötigt bei GmbH/UG aber denselben Bilanzierungsanschluss.
  if (
    original.id &&
    (original.advanceType === "anzahlung" || (original.variant === null && (original.advanceAccounting === "deferred" || original.status === "draft")))
  )
    return [{ id: original.id }];
  const referenced = await tx
    .selectDistinct({ invoice: schema.invoices })
    .from(schema.invoiceLines)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.invoiceLines.deductionOf))
    .where(and(eq(schema.invoiceLines.invoiceId, invoiceId), eq(schema.invoices.advanceType, "anzahlung")));
  // Normale Buchungen, aber Storno oder Korrektur mit Rückgewährregel: Zahlung, Rückzahlung und Festschreiben der
  // Korrektur ändern, wie viel Steuer bis zur Rückzahlung gehalten wird (advance-vat-plan.ts, „refund“). Abgezogene
  // Anzahlungen einer Schlussrechnung bleiben daneben betroffen.
  const refund =
    original.id &&
    original.status === "final" &&
    !ausAltenBuechern(original as Invoice) &&
    refundOnly(original as Invoice) &&
    (invoice.kind !== "rechnung" || (await flaggedChain(tx, original.id)))
      ? [{ id: original.id }]
      : [];
  return [...referenced.map(({ invoice }) => invoice), ...refund];
}

async function flaggedChain(tx: Tx, originalId: string): Promise<boolean> {
  const rows = await tx.execute(sql`with recursive chain as (
    select id, reduction_rule from invoices where (corrects_id = ${originalId} or (variant is null and replaces_invoice_id = ${originalId})) and status = 'final'
    union select i.id, i.reduction_rule from invoices i join chain c on i.corrects_id = c.id or (i.variant is null and i.replaces_invoice_id = c.id)
      where i.status = 'final'
  ) select 1 from chain where reduction_rule is not null limit 1`);
  return [...rows].length > 0;
}

/** Eine Anzahlung kommt auch dann vor der Schlussrechnung, wenn diese die kleinere ID hat (wie bei lockInvoice). */
async function lockInvoiceRows(tx: Tx, ids: string[]) {
  if (!ids.length) return;
  const i = schema.invoices;
  await tx
    .select({ id: i.id })
    .from(i)
    .where(inArray(i.id, ids))
    .orderBy(sql`case when ${i.advanceType} = 'anzahlung' then 0 else 1 end`, asc(i.id))
    .for("update");
}

/** Vor dem ersten Audit-Schreibzugriff die betroffenen Originale für Anzahlung und Rückgewähr sperren. */
async function lockAdvanceVat(tx: Tx, invoiceId: string) {
  const originals = await affectedAdvances(tx, invoiceId);
  await lockInvoiceRows(
    tx,
    originals.map((original) => original.id),
  );
}

/**
 * Wie lockInvoice für mehrere Ziele. Alle Originale gemeinsam sperren (PostgreSQL 19, § 13.3.4 Deadlocks).
 * Ob eine Korrektur die Rückgewährregel auslöst, darf die Reihenfolge nicht ändern. Sie kann während des Wartens
 * hinzukommen oder noch aus der Zeit vor dem Kennzeichen stammen.
 */
export async function lockInvoices(tx: Tx, ids: string[]) {
  if (!ids.length) return;
  const i = schema.invoices;
  const rows = await tx.select({ id: i.id, correctsId: i.correctsId }).from(i).where(inArray(i.id, ids));
  const originals = new Set(rows.map((row) => row.correctsId ?? row.id));
  const corrections = rows.filter((row) => row.correctsId).map((row) => row.id);
  for (const id of [...originals, ...corrections]) {
    for (const original of await affectedAdvances(tx, id)) originals.add(original.id);
  }
  await lockInvoiceRows(tx, [...originals]);
  await lockInvoiceRows(tx, corrections);
}

/** Ein gemeinsamer Rechnungslader hält Anzahlungsoriginale vor allen weiteren Schreibzugriffen gesperrt. */
export async function lockInvoice(tx: Tx, id: string) {
  await lockAdvanceVat(tx, id);
  const [invoice] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, id)).for("update");
  return invoice;
}

type Stand = Pick<ManagedAdvancePlan, "postingChanges" | "balanceChanges">;

const unterschied = (davor: Stand, danach: Stand) => ({
  steuer: advanceVatDifference(davor.postingChanges, danach.postingChanges),
  bilanz: advanceBalanceDifference(davor.balanceChanges, danach.balanceChanges),
});

type Unterschied = ReturnType<typeof unterschied>;

const tageVon = ({ steuer, bilanz }: Unterschied) => [...new Set([...steuer, ...bilanz].map(({ date }) => date))].sort();

/**
 * Ob die Abweichung `journal` gegen `plan` nur aus Nachbuchungen stammt: Sie hebt sich auf, und im offenen Jahr steht entweder
 * nichts, der Ausgleich des gesperrten oder eine Buchung am Tag einer Verrechnung, an dem der Plan nichts kennt. Ein Altfehler
 * und seine Aufhebung im offenen Jahr liegen dagegen nicht am Tag einer Verrechnung. Am Leistungstag kann trotz Verrechnung ein
 * Altfehler stehen: Nach voller Vorkasse ändert der Plan dort nichts mehr.
 */
export async function istNachgebucht(
  q: Db | Tx,
  books: Parameters<typeof datumGesperrt>[1],
  original: ManagedAdvancePlan["original"],
  journal: Stand,
  plan: Stand,
): Promise<boolean> {
  const { steuer, bilanz } = unterschied(journal, plan);
  const hebtSichAuf = (tage: readonly string[]) => {
    const zusammen = <T extends { date: string }>(changes: T[]) => changes.filter(({ date }) => tage.includes(date)).map((change) => ({ ...change, date: "" }));
    return advanceVatDifference([], zusammen(steuer)).length === 0 && advanceBalanceDifference([], zusammen(bilanz)).length === 0;
  };
  const tage = tageVon({ steuer, bilanz });
  if (!hebtSichAuf(tage)) return false;
  const offen: string[] = [];
  for (const tag of tage) if (!(await datumGesperrt(q, books, tag))) offen.push(tag);
  const geplant = new Set([...plan.postingChanges, ...plan.balanceChanges].map(({ date }) => date));
  const verrechnet = await verrechnungstage(original, q);
  return !offen.length || !hebtSichAuf(offen) || offen.some((tag) => verrechnet.has(tag) && tag !== original.serviceDate && !geplant.has(tag));
}

/**
 * Was zum Plan `after` noch zu buchen ist, und der Stand davor. Bei einer Rechnung mit Verrechnung ist das der gebuchte Stand
 * (Begründung an withAdvanceVatChange); was ihn vom Plan davor unterscheidet, ist ein Altfehler. Ist er schon nachgebucht,
 * gilt wieder der Plan davor, damit die Nachbuchung in ihrem Monat bleibt.
 * Unterschiede in einem gesperrten Jahr bucht Haben im offenen, am ersten Tag mit einem Altfehler, sonst am Tag der Änderung,
 * und je Ursprungstag für sich, damit sich keine Rundungen summieren. Gesperrt bleibt ein Tag, den die Änderung selbst
 * betrifft; eine Verrechnung betrifft keinen, sie verteilt nur frühere Zahlungen neu.
 */
async function nochZuBuchen(
  tx: Tx,
  before: Stand,
  after: ManagedAdvancePlan,
  verrechnetAm: string | undefined,
): Promise<Unterschied & { stand: AdvanceVatChange[] }> {
  const geplant = unterschied(before, after);
  if (!(await hatVerrechnung(after.original, tx))) return { ...geplant, stand: before.postingChanges };
  const books = await openBooks(tx);
  const journal: Stand = {
    postingChanges: await gebuchteSteueranteile(after.original, tx),
    balanceChanges: (await gebuchteAbgrenzung(after.original, books.kontenrahmen, tx)) ?? before.balanceChanges,
  };
  const davor = (await istNachgebucht(tx, books, after.original, journal, before)) ? before : journal;
  const altfehler = tageVon(unterschied(davor, before));
  const offen = unterschied(davor, after);
  const eigene = new Set(verrechnetAm ? [] : tageVon(geplant));
  const gesperrt = new Set<string>();
  for (const tag of new Set([...altfehler, ...tageVon(offen)])) if (!eigene.has(tag) && (await datumGesperrt(tx, books, tag))) gesperrt.add(tag);
  const frei = (tag: string) => !gesperrt.has(tag);
  const ziel = altfehler.find(frei) ?? verrechnetAm ?? tageVon(geplant).find(frei) ?? today();
  const buchbar = <T extends { date: string }>(changes: T[]) =>
    changes.map((change) => (frei(change.date) ? change : { ...change, date: ziel })).sort((a, b) => a.date.localeCompare(b.date));
  return { steuer: buchbar(offen.steuer), bilanz: buchbar(offen.bilanz), stand: davor.postingChanges };
}

/**
 * Die Umbuchungen zwischen zwei Ständen des Plans, ohne zu buchen; null, wenn sich nichts ändert. Das Festschreiben bucht
 * sie, die Buchungsvorschau zeigt sie (#3743).
 */
export async function steuerUmbuchungen(
  tx: Tx,
  originalId: string,
  before: Stand & Pick<ManagedAdvancePlan, "kette" | "mitLeistung">,
  after: ManagedAdvancePlan,
  gewichte: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>,
  { verrechnetAm, ausfall }: { verrechnetAm?: string | undefined; ausfall?: Ausfall | undefined } = {},
): Promise<{ books: Awaited<ReturnType<typeof openBooks>>; postings: Posting[] } | null> {
  const { steuer, bilanz, stand: davor } = await nochZuBuchen(tx, before, after, verrechnetAm);
  const changes = mitNeuerKorrektur(steuer, before.kette, after.kette);
  const balanceChanges = bilanz.filter((change) => !after.transitionStart || change.date >= after.transitionStart);
  if (!changes.length && !balanceChanges.length) return null;
  const books = await openBooks(tx);
  const postings: Posting[] = [];
  const stand: TaxShare[] = davor.flatMap((change) => change.shares);
  const teilung = await umbuchungKost1(tx, after, gewichte, changes, ausfall);
  for (const { date, shares: aenderung } of changes) {
    const { shares, kost1 } = teilung(stand, aenderung);
    stand.push(...shares);
    const zeilen = advanceUsesPayments(after.original.taxTreatment)
      ? await zeilenZurRechnung(
          tx,
          after.original,
          invoicePaymentPosting(totalsFromTaxes(shares), 0, books.kontenrahmen, "ist", shares, after.original.taxTreatment, kost1),
        )
      : advanceReportingPosting(shares, books.kontenrahmen, after.original.taxTreatment, kost1);
    const lines = after.abgegrenzt ? nichtFaelligOhneKost1(zeilen, books.kontenrahmen) : zeilen;
    if (!lines.length) continue;
    postings.push({
      date,
      description: `${UMBUCHUNGSTEXTE.steuer[after.kind]} ${after.original.number}`,
      sourceType: "invoice",
      sourceId: originalId,
      // Nur Steuerumbuchung, Bank/Kasse und Forderung bleiben in der normalen Zahlungsbuchung.
      lines,
    });
  }
  const { kind, variant, advanceType, number } = after.original;
  const balanceDescription = `${UMBUCHUNGSTEXTE.bilanz[kind === "rechnung" && variant === null && advanceType === null ? "rechnung" : "anzahlung"]} ${number}`;
  // Nur das Storno vor der Leistung nimmt mehrere Belege auf einmal zurück; sonst ist jede Änderung ein Beleg
  const leistungEntfaellt = before.mitLeistung && !after.mitLeistung;
  for (const change of balanceChanges) {
    for (const buchung of leistungEntfaellt ? await abgrenzungenEinzeln(tx, originalId, change, balanceDescription) : [change]) {
      const problem = datevKostenstellenProblem(books, { ...buchung, description: balanceDescription });
      if (problem) throw new InvoiceError(problem);
      postings.push({ ...buchung, description: balanceDescription, sourceType: "invoice", sourceId: originalId });
    }
  }
  return { books, postings };
}

/**
 * Persistenz von Zahlung, Ausbuchung und Festschreibung: dieselbe Nebenbuchrechnung vor und nach der Änderung.
 * Keine Rückrechnung aus Kontenrollen (Ausnahme: kettenErloese) und keine zweite Formel. Die Rechnungssperre hält beide Stände zusammen;
 * bei einem Fehler rollen Quelldatensatz, normale Buchung und Steuerumbuchung gemeinsam zurück.
 * Zweite Ausnahme: Bei Rechnungen mit Verrechnung kommt der Stand davor aus den gebuchten Umbuchungen (nochZuBuchen). Bis #3820
 * verteilte der Plan ihre Zahlungen auch auf Sätze, die eine Korrektur schon zurückgenommen hatte. Heute rechnet er den Stand
 * davor richtig, im Journal steht aber noch die falsche Umbuchung; der Unterschied zweier Pläne buchte falsch weiter. So
 * berichtigt die nächste Änderung an der Rechnung sie mit; bis dahin nennt sie der Abgleich, eine aus einem abgeschlossenen
 * Jahr auch danach (abgleich-steuerumbuchung.ts).
 * Fällig ist die Steuer nur auf das Entgelt, das nach der Korrektur bleibt (§ 17 Abs. 1 Satz 1 UStG), bei Ist mit der
 * Zahlung (§ 13 Abs. 1 Nr. 1 Buchst. b UStG).
 */
export async function withAdvanceVatChange<T>(
  tx: Tx,
  invoiceId: string | null,
  work: () => Promise<T>,
  {
    erloese,
    verrechnetAm,
    ausfall,
  }: {
    /** Beim Festschreiben: die Erlöse je Satz und KOST1, solange die Buchung der Rechnung noch nicht im Journal steht (#484) */
    erloese?: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>;
    /** Beim Verrechnen und Aufheben einer Verrechnung: deren Tag */
    verrechnetAm?: string;
    /** Bei einer Zahlung: der Rest, den derselbe Schritt danach ausbucht */
    ausfall?: Ausfall | undefined;
  } = {},
): Promise<T> {
  if (!invoiceId) return work();
  await lockAdvanceVat(tx, invoiceId);
  const originals = await affectedAdvances(tx, invoiceId);
  const before = await Promise.all(originals.map((original) => loadAdvanceVatPlan(original, tx)));
  const result = await work();
  for (const [i, original] of originals.entries()) {
    const after = await loadAdvanceVatPlan(original, tx);
    // KOST1 der Steuer und Meldebasis folgt den Erlösen der Rechnung (#484); bis dahin Gebuchtes ist der Stand davor
    const gewichte = erloese && erloese.size > 0 && original.id === invoiceId ? erloese : await rechnungKost1Gewichte(tx, original.id);
    const umbuchungen = await steuerUmbuchungen(tx, original.id, before[i]!, after, gewichte, { verrechnetAm, ausfall });
    if (!umbuchungen) continue;
    for (const posting of umbuchungen.postings) await post(tx, umbuchungen.books, posting);
  }
  return result;
}
