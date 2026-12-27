import {
  advanceUsesPayments,
  gewinnermittlungAmTag,
  isEinzelunternehmen,
  kalenderjahr,
  meldetagIgLieferung,
  nullsatzOhneKennzahl,
  STEUERFREI_NACH_LEISTUNG,
  type Rechtsform,
  type TaxCode,
  type Versteuerung,
} from "@haben/core";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { inBloecken } from "../../db/in-bloecken.ts";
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
  | "externalSource"
>;
type Reference = Pick<TaxMetadata, "issueDate" | "correctsId"> & Partial<TaxMetadata>;

/**
 * Leistungstag einer Rechnung, wie ihn die Voranmeldung für Umsätze nach Leistung nimmt (Kz 43 und 48, #1268, #1312):
 * beim Festschreiben eingefroren (#694), ohne ihn (vor Version 0.9) wie bei Soll das Rechnungsdatum (docs/umsatzsteuer.md,
 * Leistungstag bei Soll-Versteuerung). Storno und Korrektur: ihr Datum, auch ohne Original in Haben.
 */
export const leistungstag = (r: Pick<Invoice, "issueDate"> & Partial<Pick<Invoice, "kind" | "serviceDate">>) =>
  r.kind === "rechnung" ? (r.serviceDate ?? r.issueDate) : r.issueDate;

/**
 * Tag der Leistung, um die es in einer Kette geht, für die Frage nach § 19 (#2014): der Leistungstag ihres Anfangs. Eine
 * Korrektur ohne Original in Haben (Korrektur zu einer Rechnung vor dem Start, #2911) trägt den Leistungstag ihrer Rechnung
 * aus den alten Büchern; sie zählt trotzdem im Zeitraum ihres Datums (leistungstag).
 */
export const leistungstagDerKette = (anfang: Pick<Invoice, "issueDate"> & Partial<Pick<Invoice, "kind" | "serviceDate" | "correctsId">>) =>
  anfang.kind !== "rechnung" && anfang.correctsId === null ? (anfang.serviceDate ?? anfang.issueDate) : leistungstag(anfang);

/**
 * Storno oder Korrektur aus dem Fremdsystem zu einer Rechnung vor dem Start in Haben (#2911): Haben bucht sie nur, wenn die
 * Rechnung im alten Programm bezahlt ist. Die Minderung entsteht deshalb erst mit der Rückzahlung, bei Soll wie bei Ist
 * (UStAE 17.1 Abs. 2 Satz 3): Bis dahin steht die Steuer auf „nicht fällig“, die Rückzahlung meldet sie mit ihrer
 * Bemessungsgrundlage (istZahlungsanteil in @haben/core).
 */
export const korrekturVorStart = (r: Partial<Pick<Invoice, "kind" | "correctsId" | "externalSource">>) =>
  r.kind === "korrektur" && r.correctsId === null && r.externalSource != null;

/**
 * Kennzeichen beim Festschreiben (#1312, Trigger invoices_exempt_rule): Rechnungen über § 4 und Ausfuhr (STEUERFREI_NACH_LEISTUNG) zählen in Kz 48
 * bzw. 43 auch bei Ist im Zeitraum der Leistung, Anzahlungen darauf nicht. Aus Lexoffice übernommene meldet die
 * Voranmeldung nicht. Ohne Kennzeichen (vorher festgeschrieben) zählt die Kette weiter wie Kz 81.
 */
export const exemptRule = (r: Pick<Invoice, "kind" | "taxTreatment"> & Partial<Pick<Invoice, "lexofficeVoucherId">>) =>
  r.kind === "rechnung" && STEUERFREI_NACH_LEISTUNG.includes(r.taxTreatment) && !r.lexofficeVoucherId ? ("leistung" as const) : null;

/** Neue EU-Anforderungen eines Einzelunternehmens melden erst die Lieferung. Korrekturen folgen dem Original. */
export function igAdvanceOnDelivery(
  invoice: Pick<Invoice, "taxTreatment" | "advanceType">,
  rechtsform: Rechtsform,
  corrects?: Pick<Invoice, "igAdvanceOnDelivery">,
) {
  if (corrects) return corrects.igAdvanceOnDelivery;
  return (isEinzelunternehmen(rechtsform) && invoice.taxTreatment === "ig_lieferung" && invoice.advanceType === "anzahlung") || null;
}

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
const TAX_METADATA = {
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
  externalSource: schema.invoices.externalSource,
};

function invoiceMetadataReader(q: Db | Tx) {
  const snapshots = new Map<string, Promise<TaxMetadata | undefined>>();
  function snapshotById(id: string): Promise<TaxMetadata | undefined> {
    const found =
      snapshots.get(id) ??
      q
        .select(TAX_METADATA)
        .from(schema.invoices)
        .where(eq(schema.invoices.id, id))
        .then(([row]) => row);
    snapshots.set(id, found);
    return found;
  }
  async function preload(ids: Iterable<string | null | undefined>): Promise<void> {
    const missing = [...new Set(ids)].filter((id): id is string => !!id && !snapshots.has(id));
    const rows = await inBloecken(missing, (block) => q.select(TAX_METADATA).from(schema.invoices).where(inArray(schema.invoices.id, block)));
    for (const row of rows) snapshots.set(row.id, Promise.resolve(row));
  }
  async function snapshot(invoice: Reference): Promise<Reference> {
    if (!invoice.id) return invoice;
    const stored = await snapshotById(invoice.id);
    if (!stored) return invoice;
    // Journal-/Zahlungsabfragen liefern nur Teilfelder. Lokale Festschreibungswerte gehen vor dem noch offenen Entwurf.
    const supplied = Object.fromEntries(Object.entries(invoice).filter(([, value]) => value !== undefined));
    return { ...stored, ...supplied };
  }
  return { snapshotById, snapshot, preload };
}

/** Leistungstag, nach dem die Steuer entsteht; null, wenn das Rechnungsdatum gilt */
function performanceReader(q: Db | Tx) {
  const performances = new Map<string, Promise<string | null>>();
  return async function performanceDate(invoice: Reference): Promise<string | null> {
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
  };
}

/**
 * Ein Leser je Auswertung/Schreibschritt, nie global: Korrekturkette, Leistungsdatum und Jahresverfahren nur einmal laden.
 * § 17 UStG: Korrekturen folgen der ursprünglichen Leistung, auch nach Versteuerungswechsel und Rechnungsaustausch.
 * § 13 UStG/UStAE 13.6: Bei ausdrücklich erbrachten Leistungen bestimmt das Leistungsjahr das Verfahren.
 */
export function invoiceTaxReader(q: Db | Tx = db) {
  const { snapshotById, snapshot, preload } = invoiceMetadataReader(q);
  const originals = new Map<string, Promise<Reference>>();
  const performanceDate = performanceReader(q);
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
  /** Anfang der Kette einer Rechnung, von der nur die Kennung da ist, etwa an einer Zahlung */
  async function originalById(id: string): Promise<Reference> {
    return original((await snapshotById(id))!);
  }
  async function taxYear(invoice: Reference): Promise<number> {
    const first = await original(invoice);
    return kalenderjahr((await performanceDate(first)) ?? first.issueDate);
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
    if (korrekturVorStart(await original(invoice))) return "ist";
    return (await managedAdvance(invoice)) ? "ist" : companyMode(invoice);
  }
  // Die Pflicht-Steuerumbuchung macht der Persistenzschreiber; die Zahlung bucht bei neuen Anzahlungen nur Bank/Kasse an Forderung.
  async function paymentPostingMode(invoice: Reference): Promise<Versteuerung> {
    if (korrekturVorStart(await original(invoice))) return "ist";
    return (await managedAdvance(invoice)) ? "soll" : companyMode(invoice);
  }
  /**
   * Melden die Zahlungen die Umsatzsteuer (Ist, Anzahlung vor Leistung) oder die Rechnung und ihre Ausbuchungen (Soll)?
   * postingMode sagt das nicht: Mit Anzahlungsplan nennt es auch bei Soll „ist“, obwohl die Ausbuchung dort Umsatzsteuer mindert.
   */
  async function paymentsReportVat(invoice: Reference): Promise<boolean> {
    const first = await original(invoice);
    return korrekturVorStart(first) || first.advanceType === "anzahlung" || (await companyMode(invoice)) === "ist";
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
  return {
    /** Lädt viele Rechnungen mit einer Abfrage; vor einer Schleife, die sonst je Rechnung eine stellt */
    preload,
    snapshotById,
    original,
    originalById,
    taxYear,
    modeForYear,
    companyMode,
    postingMode,
    paymentPostingMode,
    paymentsReportVat,
    managedAdvance,
    invoicePostingAllowed,
    date,
  };
}

/** Letzter Tag des Monats nach dem Datum (JJJJ-MM-TT) */
function lastDayOfNextMonth(date: string): string {
  const [year, month] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

export const invoiceTaxYear = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).taxYear(invoice);
export const invoicePostingMode = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).postingMode(invoice);
export const invoicePaymentPostingMode = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).paymentPostingMode(invoice);
export const paymentsReportVat = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).paymentsReportVat(invoice);
export const invoiceVatDate = (invoice: Invoice, q: Db | Tx = db) => invoiceTaxReader(q).date(invoice);
export const managedAdvance = (invoice: Reference, q: Db | Tx = db) => invoiceTaxReader(q).managedAdvance(invoice);

type Herkunft = Pick<Invoice, "lexofficeVoucherId" | "correctsId">;

/**
 * Stammt die Rechnung, über Korrekturen und Stornos hinweg, aus der Vorgänger-Buchhaltung (Lexoffice, sevDesk, Datenimport)?
 * Dann stehen ihre Erlöse in den alten Büchern. Die Tiefe begrenzt die Suche auch bei einer fehlerhaften Kette.
 */
export async function ausDerVorgaengerBuchhaltung(q: Db | Tx, invoice: Herkunft | undefined, tiefe = 0): Promise<boolean> {
  if (!invoice || tiefe >= 20) return false;
  if (invoice.lexofficeVoucherId) return true;
  if (!invoice.correctsId) return false;
  const i = schema.invoices;
  const [korrigiert] = await q.select({ lexofficeVoucherId: i.lexofficeVoucherId, correctsId: i.correctsId }).from(i).where(eq(i.id, invoice.correctsId));
  return ausDerVorgaengerBuchhaltung(q, korrigiert, tiefe + 1);
}

/**
 * Zeilen einer Zahlung, Ausbuchung oder Kursdifferenz zu einer Rechnung: Stammt sie aus der Vorgänger-Buchhaltung, auch als
 * Storno oder Korrektur in Haben, bleibt 0 % ohne Kennzahl statt Kz 87 (nullsatzOhneKennzahl, #3407).
 */
export async function zeilenZurRechnung<L extends { taxCode: TaxCode | null }>(q: Db | Tx, invoice: Herkunft, lines: L[]): Promise<L[]> {
  return (await ausDerVorgaengerBuchhaltung(q, invoice)) ? nullsatzOhneKennzahl(lines) : lines;
}

/** Verfahren einer Rechnung für advancePaymentDateProblem: Versteuerung ihres Steuerjahres und Rechtsform der Firma. */
export async function paymentProcedure(invoice: Reference, q: Db | Tx = db): Promise<{ versteuerung: Versteuerung; kapitalgesellschaft: boolean }> {
  const [company] = await q
    .select({
      rechtsform: schema.company.rechtsform,
      bilanzAbJahr: schema.company.bilanzAbJahr,
      bilanzEinstieg: schema.company.bilanzEinstieg,
      wirtschaftsjahrBeginn: schema.company.wirtschaftsjahrBeginn,
    })
    .from(schema.company)
    .where(eq(schema.company.id, 1));
  const reader = invoiceTaxReader(q);
  const original = await reader.original(invoice);
  return {
    versteuerung: await reader.companyMode(invoice),
    kapitalgesellschaft: gewinnermittlungAmTag(company!, original.issueDate) === "bilanz",
  };
}
