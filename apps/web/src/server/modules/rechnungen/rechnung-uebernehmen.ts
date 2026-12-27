import { belegartWorte, type InvoiceDocumentType, type InvoiceTotals, type OutgoingTaxDetails, type TaxTreatment } from "@haben/core";
import { randomUUID } from "node:crypto";
import { eq, getTableColumns, SQL, type Table } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { lockOpenDocumentsOfFile } from "../../db/document-file-lock.ts";
import { schema, type Tx } from "../../db/index.ts";
import type { Company, Contact } from "../stammdaten/index.ts";
import { textebeneNachUpload } from "../textebene/index.ts";
import type { openBooks } from "../buchhaltung/index.ts";
import { InvoiceError } from "./invoice-error.ts";
import { postInvoice } from "./invoice-replacement-posting.ts";
import { erloeseJeKost1 } from "./rechnung-kost1.ts";
import { kostenstellenErloesPositionen } from "./erloes-positionen.ts";
import { rechnungskostenstellenAusBestand } from "./rechnungs-kostenstellen.ts";
import { advanceProcedure } from "./advance-procedure.ts";
import { procedureColumns } from "./invoice-finalize-columns.ts";
import { igDeliveryReportDate } from "./invoice-tax.ts";
import { storeInvoiceTaxes } from "./invoice-taxes.ts";
import { buyerFrom, sellerFrom } from "./invoice-document.ts";
import { withAdvanceVatChange } from "./advance-vat.ts";
import { sha256 } from "./invoice-finalize.ts";
import type { Invoice, InvoiceLine } from "./invoices.ts";
import type { RebuiltInvoice } from "./positionen-nachbilden.ts";
import { storeGeneratedPdf } from "../../erzeugtes-pdf.ts";

/** Eine Rechnung, die woanders geschrieben wurde und in Haben festgeschrieben vorliegen soll (Fremdsystem, Umzug) */
export interface TakenOverInvoice extends RebuiltInvoice {
  company: Company;
  contact: Contact;
  /** Gutschrift des Kunden im Gutschriftverfahren: bestimmt nur, wie der Beleg heißt (#3744); ohne Angabe eine Rechnung */
  documentType?: InvoiceDocumentType | null;
  /** Nummer des Quellsystems; sie bleibt unverändert und darf in Haben noch nicht vergeben sein */
  number: string;
  issueDate: string;
  dueDate: string;
  paymentTermDays: number;
  serviceFrom: string | null;
  serviceTo: string | null;
  /** Leistungsdatum, wenn es sich vom Rechnungsdatum unterscheidet; sonst leer */
  serviceDate?: string | null;
  taxTreatment: TaxTreatment;
  exemptionReason?: string;
  /** Befreiungsvorschrift und tatsächlicher Leistungsort; ohne Angabe ungeklärt */
  taxDetails?: OutgoingTaxDetails | null;
  note: string;
  /** Das Original: wird nicht neu erzeugt */
  pdf: Uint8Array;
  /** Eingebettete oder mitgelieferte E-Rechnung des Originals */
  xml: string | null;
  /** Wo die Rechnung herkommt: ein Fremdsystem (externe Referenz) oder der Beleg des Quellprogramms beim Umzug */
  origin: { externalSource: string; externalId: string } | { lexofficeVoucherId: string };
  /** Bestellnummer, Auftragsnummer und Verwendungszweck (BT-13, BT-14, BT-83) aus dem Fremdsystem (#2554); ohne Angabe leer */
  referenzen?: { buyerOrderReference: string; sellerOrderReference: string; paymentReference: string };
  /**
   * Storno aus dem Fremdsystem (#1900): hebt die Rechnung `correctsId` auf und trägt deren Käufer, wie ein Storno in Haben
   * (buyerForFinalization); sonst eine Rechnung mit dem Käufer von heute
   */
  storno?: Pick<Invoice, "id" | "buyer" | "issueDate" | "igDeliveryReportDate">;
  /**
   * Korrektur mit negativen Summen: Gutschrift an einen Kunden aus dem Altprogramm (#472) oder Storno bzw. Korrektur aus dem
   * Fremdsystem zu einer Rechnung vor dem Start in Haben (#2911). `correctsId` ist die in Haben übernommene Rechnung, auf die
   * sie sich bezieht; null, wenn diese in den alten Büchern liegt. Mit `original` (Korrektur aus dem Fremdsystem zu einer
   * übernommenen Rechnung, #3108) trägt sie deren Käufer wie das Storno
   */
  korrektur?: { correctsId: string | null; original?: Pick<Invoice, "buyer" | "issueDate" | "igDeliveryReportDate"> };
}

const kindOf = (p: Pick<TakenOverInvoice, "storno" | "korrektur">) => (p.storno ? "storno" : p.korrektur ? "korrektur" : "rechnung");

/**
 * Klammer um jede Übernahme aus dem Fremdsystem: sperrt zuerst die offenen Belege derselben Datei, die am Ende abgelegt werden.
 * Ausgelesen wird erst nach erfolgreicher Buchung, damit der PDF-Leser keine Sperren auf Nummernkreis und Audit-Kette hält.
 */
export async function postForeignInvoice(actor: string, pdf: Uint8Array, post: (tx: Tx) => Promise<{ id: string }>) {
  const invoice = await withActor(actor, async (tx) => {
    await lockOpenDocumentsOfFile(tx, sha256(pdf));
    return post(tx);
  });
  await textebeneNachUpload({ quelle: "fremdrechnung", id: invoice.id, actor }, pdf);
  return invoice;
}

/** Die Spalten, mit denen die Übernahme den Beleg zuerst als Entwurf anlegt */
function entwurfsWerte(p: TakenOverInvoice) {
  return {
    kind: kindOf(p),
    documentType: p.documentType ?? null,
    correctsId: p.storno?.id ?? p.korrektur?.correctsId ?? null,
    // Eine Korrektur ohne Original braucht die Herkunft schon beim Anlegen (invoices_corrects_original)
    ...(p.korrektur ? p.origin : {}),
    contactId: p.contact.id,
    issueDate: p.issueDate,
    serviceFrom: p.serviceFrom,
    serviceTo: p.serviceTo,
    paymentTermDays: p.paymentTermDays,
    dueDate: p.dueDate,
    note: p.note,
    priceMode: p.priceMode,
    taxTreatment: p.taxTreatment,
    exemptionReason: p.exemptionReason ?? "",
    taxDetails: p.taxDetails ?? null,
    ...p.referenzen,
    net: p.totals.net,
    tax: p.totals.tax,
    gross: p.totals.gross,
  } satisfies typeof schema.invoices.$inferInsert;
}

/** Die Spalten, die das Festschreiben des Entwurfs `entwurf` setzt, samt Verfahren und Erlösen je Kostenstelle */
async function festschreibung(tx: Tx, p: TakenOverInvoice, entwurf: Invoice, pdfSha256: string) {
  const original = p.storno ?? p.korrektur?.original;
  const pending = { ...entwurf, ...p.origin };
  // Laufende Fremdrechnungen und ihre Minderungen folgen der eigenen Festschreibung (#3728).
  // Beim Umzug und bei einer Korrektur ohne Original liegt der Erlös in den alten Büchern.
  const procedure =
    "externalSource" in p.origin && (pending.kind === "rechnung" || pending.correctsId) ? await advanceProcedure(pending, [], p.company, tx) : {};
  const erloese = erloeseJeKost1(await kostenstellenErloesPositionen(tx, p.lines), p.totals.taxes);
  const now = new Date();
  const werte = {
    status: "final" as const,
    number: p.number,
    ...p.origin,
    contactVersion: p.contact.version,
    seller: sellerFrom(p.company),
    buyer: original?.buyer ?? buyerFrom(p.contact),
    ...(p.serviceDate ? { serviceDate: p.serviceDate } : {}),
    igDeliveryReportDate: "externalSource" in p.origin ? igDeliveryReportDate({ ...p, kind: pending.kind }, original) : null,
    pdfSha256,
    xml: p.xml,
    xmlSha256: p.xml ? sha256(p.xml) : null,
    ...procedureColumns({ ...pending, ...procedure }),
    lockedAt: now,
    updatedAt: now,
  };
  return { werte, erloese };
}

async function pruefeNummerFrei(tx: Tx, { number, documentType }: TakenOverInvoice, numberTaken: NummerVergeben) {
  const [clash] = await tx.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.number, number));
  if (clash) throw numberTaken(number, documentType);
}

type NummerVergeben = (number: string, documentType?: InvoiceDocumentType | null) => Error;

const nummerVergeben: NummerVergeben = (number, documentType) =>
  new InvoiceError(`Die ${belegartWorte(documentType).nummer} ${number} gibt es in Haben schon.`);

/** Die Vorgaben der Tabelle, wie die Datenbank sie beim Anlegen setzte; Spalten ohne Vorgabe leer */
const leereSpalten = <T extends Table>(table: T) =>
  Object.fromEntries(
    Object.entries(getTableColumns(table)).map(([name, column]) => [
      name,
      column.default === undefined || column.default instanceof SQL ? null : column.default,
    ]),
  );

/**
 * Derselbe Beleg, wie createTakenOverInvoice ihn festschriebe, ohne etwas zu schreiben (Buchungsvorschau, #3743).
 * `entwurf` steht für den Stand davor, `id` gibt es in der Datenbank nicht.
 */
export async function gedachterBeleg(tx: Tx, p: TakenOverInvoice) {
  await pruefeNummerFrei(tx, p, nummerVergeben);
  const id = randomUUID();
  const entwurf = { ...leereSpalten(schema.invoices), ...entwurfsWerte(p), id, status: "draft" } as Invoice;
  const { werte, erloese } = await festschreibung(tx, p, entwurf, sha256(p.pdf));
  const lines = p.lines.map((l) => ({ ...leereSpalten(schema.invoiceLines), ...l, id: randomUUID(), invoiceId: id }) as InvoiceLine);
  return { entwurf, invoice: { ...entwurf, ...werte } as Invoice, lines, erloese };
}

/**
 * Legt die Rechnung festgeschrieben an (Rechnung, Positionen, Steuerzeilen, Verkäufer und Käufer von heute, Original, `lockedAt`),
 * ohne den eigenen Nummernkreis zu berühren. Gebucht wird nicht: Das unterscheidet sich je Weg (laufende Rechnung wie beim
 * Festschreiben, Umzug mit Eröffnungsbuchung) und bleibt beim Aufrufer.
 * `numberTaken` liefert den Fehler, wenn die Nummer schon vergeben ist; ohne Angabe ein `InvoiceError`.
 */
export async function createTakenOverInvoice(tx: Tx, p: TakenOverInvoice, numberTaken: NummerVergeben = nummerVergeben): Promise<Invoice> {
  await pruefeNummerFrei(tx, p, numberTaken);
  // Das Original liegt im Dokumentenspeicher (beim Umzug schon als Archivdatei), bevor etwas geschrieben wird; die Zeile
  // trägt nur seinen SHA-256 (#2835)
  const pdfSha256 = await storeGeneratedPdf(tx, p.pdf);
  const [draft] = await tx.insert(schema.invoices).values(entwurfsWerte(p)).returning();
  const id = draft!.id;
  await tx.insert(schema.invoiceLines).values(p.lines.map((l) => ({ ...l, invoiceId: id })));
  await storeInvoiceTaxes(tx, id, p.totals.taxes);
  const { werte, erloese } = await festschreibung(tx, p, draft!, pdfSha256);
  // Wie beim eigenen Festschreiben (invoice-finalize.ts): Mindern Storno oder Korrektur eine schon bezahlte Rechnung, hält
  // die Umbuchung „Umsatzsteuer bis zur Rückzahlung“ die Minderung bei Soll bis zur Rückzahlung (#853)
  const [invoice] = await withAdvanceVatChange(tx, id, () => tx.update(schema.invoices).set(werte).where(eq(schema.invoices.id, id)).returning(), { erloese });
  return invoice!;
}

/** Bucht die übernommene Rechnung wie beim Festschreiben einer eigenen, mit den Kostenstellen ihrer Positionen (#3806) */
export async function bookTakenOverInvoice(
  tx: Tx,
  invoice: Invoice,
  totals: InvoiceTotals,
  company: Awaited<ReturnType<typeof openBooks>>,
  corrects: Invoice | undefined,
  description: string,
): Promise<void> {
  const zugeordnet = await rechnungskostenstellenAusBestand(tx, invoice, totals);
  await postInvoice(tx, invoice, totals, company, corrects, description, zugeordnet?.positionen);
}
