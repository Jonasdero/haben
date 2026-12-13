import { advanceUsesPayments, isKapitalgesellschaft, meldetagIgLieferung, STEUERFREI_NACH_LEISTUNG, type Versteuerung } from "@haben/core";
import { and, eq, isNotNull } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { versteuerungForYear } from "../stammdaten/index.ts";

type Invoice = typeof schema.invoices.$inferSelect;
type TaxMetadata = Pick<
  Invoice,
  | "id"
  | "issueDate"
  | "correctsId"
  | "replacesInvoiceId"
  | "advanceAccounting"
  | "advanceType"
  | "variant"
  | "kind"
  | "status"
  | "serviceFrom"
  | "serviceTo"
  | "serviceDate"
  | "taxTreatment"
  | "number"
  | "exemptRule"
>;
type Reference = Pick<TaxMetadata, "issueDate" | "correctsId"> & Partial<TaxMetadata>;

/**
 * Leistungstag einer Rechnung, wie ihn die Voranmeldung für Umsätze nach Leistung nimmt (Kz 43 und 48, #1268, #1312):
 * beim Festschreiben eingefroren (#694), ohne ihn (vor Version 0.9) wie bei Soll das Rechnungsdatum (docs/umsatzsteuer.md,
 * Leistungstag bei Soll-Versteuerung). Storno und Korrektur: ihr Datum.
 */
export const leistungstag = (r: Pick<Invoice, "issueDate"> & Partial<Pick<Invoice, "kind" | "serviceDate">>) =>
  r.kind === "rechnung" ? (r.serviceDate ?? r.issueDate) : r.issueDate;

/**
 * Kennzeichen beim Festschreiben (#1312, Trigger invoices_exempt_rule): Rechnungen über § 4 und Ausfuhr (STEUERFREI_NACH_LEISTUNG) zählen in Kz 48
 * bzw. 43 auch bei Ist im Zeitraum der Leistung, Anzahlungen darauf nicht. Aus Lexoffice übernommene meldet die
 * Voranmeldung nicht. Ohne Kennzeichen (vorher festgeschrieben) zählt die Kette weiter wie Kz 81.
 */
export const exemptRule = (r: Pick<Invoice, "kind" | "taxTreatment"> & Partial<Pick<Invoice, "lexofficeVoucherId">>) =>
  r.kind === "rechnung" && STEUERFREI_NACH_LEISTUNG.includes(r.taxTreatment) && !r.lexofficeVoucherId ? ("leistung" as const) : null;

/** Beim Festschreiben gelten Leistungsdatum und Folgemonatsfrist auch für übernommene Fremdrechnungen. */
export function igDeliveryReportDate(
  r: Pick<Invoice, "kind" | "taxTreatment" | "issueDate"> & Partial<Pick<Invoice, "serviceDate" | "advanceType">>,
  corrects?: Pick<Invoice, "issueDate" | "igDeliveryReportDate">,
) {
  if (r.taxTreatment !== "ig_lieferung" || r.advanceType === "anzahlung") return null;
  if (r.kind === "rechnung") return meldetagIgLieferung(r.issueDate, r.serviceDate ?? r.issueDate);
  return corrects ? igMinderungVorLieferung(corrects, r.issueDate) : null;
}

/** Vor Ausführung mindert die Änderung erst die noch zu meldende Lieferung (§ 18b Satz 2 UStG). */
export function igMinderungVorLieferung(invoice: Pick<Invoice, "issueDate" | "igDeliveryReportDate">, datum: string) {
  const meldetag = invoice.igDeliveryReportDate;
  return meldetag && meldetag > invoice.issueDate && meldetag > datum ? meldetag : null;
}

/** Nur Schlussrechnungen mit neuen Abschlägen: Bestandsbelege behalten ihren bisherigen Zeitpunkt. */
async function hasNewAdvance(id: string, q: Db | Tx): Promise<boolean> {
  const [advance] = await q
    .select({ id: schema.invoices.id })
    .from(schema.invoiceLines)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.invoiceLines.deductionOf))
    .where(and(eq(schema.invoiceLines.invoiceId, id), isNotNull(schema.invoices.advanceType)))
    .limit(1);
  return Boolean(advance);
}

/** Nur Steuer- und Verfahrensfelder cachen; PDF/XML gehören nicht zu den Auswertungsreferenzen. */
function invoiceMetadataReader(q: Db | Tx) {
  const snapshots = new Map<string, Promise<TaxMetadata | undefined>>();
  function snapshotById(id: string): Promise<TaxMetadata | undefined> {
    let found = snapshots.get(id);
    if (!found) {
      found = q
        .select({
          id: schema.invoices.id,
          issueDate: schema.invoices.issueDate,
          correctsId: schema.invoices.correctsId,
          replacesInvoiceId: schema.invoices.replacesInvoiceId,
          advanceAccounting: schema.invoices.advanceAccounting,
          advanceType: schema.invoices.advanceType,
          variant: schema.invoices.variant,
          kind: schema.invoices.kind,
          status: schema.invoices.status,
          serviceFrom: schema.invoices.serviceFrom,
          serviceTo: schema.invoices.serviceTo,
          serviceDate: schema.invoices.serviceDate,
          taxTreatment: schema.invoices.taxTreatment,
          number: schema.invoices.number,
          exemptRule: schema.invoices.exemptRule,
        })
        .from(schema.invoices)
        .where(eq(schema.invoices.id, id))
        .then(([row]) => row);
      snapshots.set(id, found);
    }
    return found;
  }
  async function snapshot(invoice: Reference): Promise<Reference> {
    if (!invoice.id) return invoice;
    const stored = await snapshotById(invoice.id);
    if (!stored) return invoice;
    // Journal-/Zahlungsabfragen liefern nur Teilfelder. Lokale Festschreibungswerte gehen vor dem noch offenen Entwurf.
    const supplied = Object.fromEntries(Object.entries(invoice).filter(([, value]) => value !== undefined));
    return { ...stored, ...supplied };
  }
  return { snapshotById, snapshot };
}

/**
 * Ein Leser je Auswertung/Schreibschritt, nie global: Korrekturkette, Leistungsdatum und Jahresverfahren nur einmal laden.
 * § 17 UStG: Korrekturen folgen der ursprünglichen Leistung, auch nach Versteuerungswechsel und Rechnungsaustausch.
 * § 13 UStG/UStAE 13.6: Bei ausdrücklich erbrachten Leistungen bestimmt das Leistungsjahr das Verfahren.
 */
export function invoiceTaxReader(q: Db | Tx = db) {
  const { snapshotById, snapshot } = invoiceMetadataReader(q);
  const originals = new Map<string, Promise<Reference>>();
  const performances = new Map<string, Promise<string | null>>();
  const modes = new Map<number, Promise<Versteuerung>>();
  async function original(invoice: Reference): Promise<Reference> {
    const current = await snapshot(invoice);
    const parentId = current.correctsId ?? (current.variant === null || current.advanceAccounting === "deferred" ? current.replacesInvoiceId : null);
    if (!parentId) return current;
    let found = originals.get(parentId);
    if (!found) {
      found = snapshotById(parentId).then((parent) => (parent ? original(parent) : current));
      originals.set(parentId, found);
    }
    return found;
  }
  async function performanceDate(invoice: Reference): Promise<string | null> {
    const load = async () =>
      invoice.advanceType === "teilleistung" || (invoice.variant === "schluss" && invoice.id && (await hasNewAdvance(invoice.id, q)))
        ? (invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate)
        : null;
    // Eingefrorener Tag aus dem Festschreiben (#694): gilt auch für die gewöhnliche Soll-Rechnung. Nicht für die
    // Anzahlung vor Leistung: Deren Steuer entsteht mit der Vereinnahmung (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG).
    if (invoice.serviceDate && invoice.advanceType !== "anzahlung") return invoice.serviceDate;
    if (!invoice.id) return load();
    let date = performances.get(invoice.id);
    if (!date) {
      date = load();
      performances.set(invoice.id, date);
    }
    return date;
  }
  async function taxYear(invoice: Reference): Promise<number> {
    const first = await original(invoice);
    return Number(((await performanceDate(first)) ?? first.issueDate).slice(0, 4));
  }
  function modeForYear(year: number): Promise<Versteuerung> {
    let mode = modes.get(year);
    if (!mode) {
      mode = versteuerungForYear(year, q);
      modes.set(year, mode);
    }
    return mode;
  }
  async function companyMode(invoice: Reference) {
    return modeForYear(await taxYear(invoice));
  }
  async function managedAdvance(invoice: Reference): Promise<Reference | null> {
    const first = await original(invoice);
    return (first.advanceType === "anzahlung" || (first.variant === null && first.advanceAccounting === "deferred")) &&
      advanceUsesPayments(first.taxTreatment ?? "regulaer")
      ? first
      : null;
  }
  // "ist" bedeutet hier Steuer zunächst nicht fällig buchen, nicht die Firmen-Versteuerung wechseln.
  async function postingMode(invoice: Reference): Promise<Versteuerung> {
    return (await managedAdvance(invoice)) ? "ist" : companyMode(invoice);
  }
  // Die Pflicht-Steuerumbuchung macht der Persistenzschreiber; die Zahlung bucht bei neuen Anzahlungen nur Bank/Kasse an Forderung.
  async function paymentPostingMode(invoice: Reference): Promise<Versteuerung> {
    return (await managedAdvance(invoice)) ? "soll" : companyMode(invoice);
  }
  /**
   * Derselbe Belegumfang wie im neuen Journalweg: Anforderungen, Papierstornos und Ersatz realisieren nicht erneut.
   * Echte Korrekturen der Schlussleistung bleiben eigene Entgeltänderungen; Altbelege behalten ihr Verfahren.
   * Entscheidung: https://github.com/Speicherstadt/haben/issues/750#issuecomment-6837873675
   */
  async function invoicePostingAllowed(invoice: Reference): Promise<boolean> {
    const current = await snapshot(invoice);
    if (current.variant === null && current.replacesInvoiceId) return false;
    const first = await original(current);
    if (current.kind === "storno" && current.correctsId && first.variant === null && first.advanceAccounting !== "deferred") {
      const [replacement] = await q
        .select({ id: schema.invoices.id })
        .from(schema.invoices)
        .where(and(eq(schema.invoices.replacesInvoiceId, current.correctsId), eq(schema.invoices.status, "final")))
        .limit(1);
      if (replacement) return false;
    }
    if (first.advanceAccounting !== "deferred") return true;
    if (first.variant === null) return false;
    return first.advanceType !== "anzahlung" && !current.replacesInvoiceId && !(current.kind === "storno" && first.variant === "schluss");
  }
  async function date(invoice: Invoice): Promise<string> {
    if (invoice.taxTreatment === "ig_lieferung") return invoice.igDeliveryReportDate ?? invoice.issueDate;
    if (invoice.kind !== "rechnung") return invoice.issueDate;
    const performed = await performanceDate(invoice);
    // § 18b Satz 3 UStG: ausgeführte EU-Dienstleistung auch bei Ist im Leistungsmonat melden.
    if (performed && invoice.taxTreatment === "reverse_charge") return performed;
    // § 13b Abs. 2 UStG: Beim Kunden entsteht die Steuer mit der Rechnung, spätestens mit Ablauf des Monats nach der
    // Leistung; Kz 60 folgt dem auch bei Ist (#1934)
    if (performed && invoice.taxTreatment === "bauleistung_13b") {
      const latest = lastDayOfNextMonth(performed);
      if (latest < invoice.issueDate) return latest;
      return invoice.issueDate;
    }
    return performed && advanceUsesPayments(invoice.taxTreatment) && (await companyMode(invoice)) === "soll" ? performed : invoice.issueDate;
  }
  return { original, taxYear, modeForYear, companyMode, postingMode, paymentPostingMode, managedAdvance, invoicePostingAllowed, date };
}

/** Letzter Tag des Monats nach dem Datum (JJJJ-MM-TT) */
function lastDayOfNextMonth(date: string): string {
  const [year, month] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

export const invoiceTaxYear = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).taxYear(invoice);
export const invoicePostingMode = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).postingMode(invoice);
export const invoicePaymentPostingMode = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).paymentPostingMode(invoice);
export const invoiceVatDate = (invoice: Invoice, q: Db | Tx = db) => invoiceTaxReader(q).date(invoice);
export const managedAdvance = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).managedAdvance(invoice);

/** Verfahren einer Rechnung für advancePaymentDateProblem: Versteuerung ihres Steuerjahres und Rechtsform der Firma. */
export async function paymentProcedure(invoice: Reference, q: Db | Tx = db): Promise<{ versteuerung: Versteuerung; kapitalgesellschaft: boolean }> {
  const [company] = await q.select({ rechtsform: schema.company.rechtsform }).from(schema.company).where(eq(schema.company.id, 1));
  return { versteuerung: await invoiceTaxReader(q).companyMode(invoice), kapitalgesellschaft: isKapitalgesellschaft(company!.rechtsform) };
}
