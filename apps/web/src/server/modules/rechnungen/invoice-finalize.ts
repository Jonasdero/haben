import { formatRateMonth, outgoingTaxIssues, rateMonth, TAX_TREATMENTS, type InvoiceTotals } from "@haben/core";
import { land } from "../../../lib/land.ts";
import { validateForFormat, type Buyer } from "@haben/dokumente";
import { and, asc, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { FestschreibBestaetigung } from "../../../lib/festschreib-bestaetigung.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { melden } from "../webhooks/index.ts";
import { today } from "../../today.ts";
import { openBooks } from "../buchhaltung/index.ts";
import { type Company, type Contact, loadCompany, loadUnitCodes, sellerIssues } from "../stammdaten/index.ts";
import { advanceCurrencyIssue } from "./advance-currency.ts";
import { deductedRefs, deductionExcess, deductionIds, storedDeductionProblems } from "./advance-deductions.ts";
import { advanceProcedure } from "./advance-procedure.ts";
import { withAdvanceVatChange } from "./advance-vat.ts";
import { originalProblem, reductionProblem } from "./correction-checks.ts";
import { pruefeEuSchwelle } from "./eu-schwelle.ts";
import { pruefeNullsatz } from "./nullsatz.ts";
import { applyRateToDraft, serviceDate } from "./draft-rate.ts";
import { belegKaeufer } from "./beleg-kaeufer.ts";
import { buyerIssues, documentFor, draftSeller, invoiceTitle } from "./invoice-document.ts";
import { lockDraft } from "./invoice-drafts.ts";
import { correctionRecalculation, storeCorrectionRecalculation } from "./korrektur-neuberechnung.ts";
import { deliveryNoteProblems, lockForNotes } from "./delivery-note-check.ts";
import { withDeliveryNoteText } from "./delivery-note-text.ts";
import { InvoiceError } from "./invoice-error.ts";
import { assertDraftVersion } from "./draft-version.ts";
import { kleinunternehmerAmLeistungstag } from "./kleinunternehmer-leistung.ts";
import { loadReplacement, normalReplacementId, replacementPerformanceDate, replacementProblem } from "./invoice-replacement.ts";
import { kostenstellenFuerBuchung } from "./rechnungs-kostenstellen.ts";
import { sphaerenIssues } from "./rechnung-sphaeren.ts";
import { pflichtfeldIssues } from "./pflichtfeld-pruefung.ts";
import { erloeseJeKost1 } from "./rechnung-kost1.ts";
import { postInvoice } from "./invoice-replacement-posting.ts";
import { igAdvanceOnDelivery, igDeliveryReportDate, invoiceVatDate } from "./invoice-tax.ts";
import { documentReference, procedureColumns } from "./invoice-finalize-columns.ts";
import { invoiceDocumentTotals, invoiceTotalsById } from "./invoice-taxes.ts";
import { getInvoice, type Invoice, type InvoiceLine } from "./invoices.ts";
import { directDebitFor, directDebitIssues } from "./lastschrift.ts";
import { serviceEntryCustomerIssues } from "./leistungen-kunde.ts";
import { attachTimesheet, timesheetIssues } from "./stundennachweis.ts";
import { renderFinal } from "./invoice-finalize-render.ts";
import { assertNumberingCurrent, circleContact, circleFor, customerNumberConflict, documentNumber, peekNumber, takeInvoiceNumber } from "./number-counter.ts";
import { assertQuotesLocked, lockQuotes, otherBillingPathIssues, quotesTouching, syncQuoteBilling } from "./quote-billing.ts";
import { pruefeUmsatzgrenze, type UmsatzStand } from "./umsatzgrenze.ts";
import { versteuerungIssues } from "./versteuerung-pruefung.ts";
import { belegSaetze } from "./beleg-markenprofil.ts";
import { rechnungMitPlatzhaltern, textMitVorlage } from "./beleg-platzhalter.ts";
import { storeGeneratedPdf } from "../../erzeugtes-pdf.ts";
import { quoteIssues } from "./invoice-quote-issues.ts";

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Prüft, ob ein Entwurf festgeschrieben werden kann; leere Liste = bereit. */
export async function finalizeIssues(id: string, q: Db | Tx = db): Promise<string[]> {
  const data = await getInvoice(id, q);
  if (!data) return ["Rechnung nicht gefunden"];
  const { invoice, lines, contact } = data;
  const company = await loadCompany(q);
  const requiresIban = invoice.kind === "rechnung" && invoice.paymentMethod !== "bereits_bezahlt" && !invoice.factoring;
  const issues = sellerIssues(company, requiresIban).map((issue) => `Firmendaten: ${issue}`);
  // Storno und Korrektur übernehmen die Behandlung des Originals, auch nach einem Wechsel der Einstellung (Abschn. 19.7
  // Abs. 3 und 8 UStAE); eine Rechnung richtet sich nach dem Stand im Jahr der Leistung (#2014, #2938), ein Ersatz ohne
  // eigenen Leistungszeitraum nach dem des Originals
  if (invoice.kind === "rechnung") {
    const leistungstag = replacementPerformanceDate(invoice, await loadReplacement(invoice, q));
    const amLeistungstag = await kleinunternehmerAmLeistungstag(company, invoice.taxTreatment, leistungstag, q);
    issues.push(...outgoingTaxIssues(invoice.taxTreatment, invoice.taxDetails, company.kleinunternehmer, land.inland, amLeistungstag));
    issues.push(...(await pflichtfeldIssues(q, lines, invoice.groupedNumbering)));
  }
  issues.push(...(await versteuerungIssues(company, invoice.issueDate, q)));
  issues.push(...buyerIssues(company.invoiceNumberFormat, contact, data.corrects, company.invoiceCounterPerCustomer));
  // § 13b Abs. 4 Satz 2 UStG: Bei Anzahlungen auf eine Bauleistung entsteht die Steuer des Kunden mit der Zahlung, Kz 60
  // folgt ihr. Das bildet Haben noch nicht ab (#1934).
  if (invoice.taxTreatment === "bauleistung_13b" && invoice.variant !== null) {
    issues.push(
      "Abschlags- und Schlussrechnungen mit Bauleistung im Inland (§ 13b UStG) unterstützt Haben noch nicht; stell eine Rechnung über die erbrachte Leistung",
    );
  }
  if (invoice.advanceType === "teilleistung") {
    if (!invoice.serviceFrom) issues.push("Leistungsdatum der erbrachten Teilleistung fehlt");
    if ((invoice.serviceTo ?? invoice.serviceFrom ?? "") > invoice.issueDate) issues.push("Die Teilleistung ist am Rechnungsdatum noch nicht erbracht");
  }
  if (invoice.variant === "schluss" && (await invoiceVatDate(invoice, q)) > invoice.issueDate) {
    issues.push("Die Schlussleistung ist am Rechnungsdatum noch nicht erbracht");
  }
  issues.push(...(lines.length === 0 ? ["Keine Positionen"] : await sphaerenIssues(q, company, invoice, lines)));
  if (invoice.correctsId) {
    const [original] = await q.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.correctsId));
    const problem = original
      ? ((await originalProblem(original, q, invoice)) ?? (await reductionProblem(invoice, original, q)))
      : "Die korrigierte Rechnung fehlt";
    if (problem) issues.push(problem);
  }
  const replacement = await loadReplacement(invoice, q);
  if (normalReplacementId(invoice)) {
    const problem = await replacementProblem(invoice, replacement, q);
    if (problem) issues.push(problem);
  }
  if (invoice.variant === "schluss") {
    if (deductionIds(lines).length === 0) issues.push("Keine Abschlagsrechnung abgezogen");
    issues.push(...(await storedDeductionProblems(invoice, lines, q)));
    const excess = deductionExcess(invoice);
    if (excess) issues.push(excess);
  } else if (invoice.kind === "rechnung" && invoice.gross <= 0) issues.push("Gesamtbetrag muss positiv sein");
  if (invoice.kind === "korrektur" && invoice.gross >= 0) issues.push("Eine Rechnungskorrektur muss den Betrag mindern");
  if (invoice.quoteId) issues.push(...(await quoteIssues(invoice, invoice.quoteId, lines, q)));
  issues.push(...(await otherBillingPathIssues(invoice, q)), ...(await deliveryNoteProblems(q, invoice, lines)));
  if (invoice.currency !== "EUR") issues.push(...currencyIssues(invoice, lines, company));
  issues.push(...(await directDebitIssues(invoice, company, q)), ...(await serviceEntryCustomerIssues(q, id, invoice.contactId)));
  issues.push(...(await timesheetIssues(q, id, lines)));
  if (contact && issues.length === 0) {
    const preview = rechnungMitPlatzhaltern(
      documentFor(
        invoice,
        await withDeliveryNoteText(q, lines, invoice.language),
        await invoiceDocumentTotals(id, q),
        (await invoiceTotalsById([id], q)).get(id)!,
        await draftSeller(q, company, invoice),
        await belegKaeufer(q, company, { original: data.corrects, contact, contactPersonId: invoice.contactPersonId }),
        "VORSCHAU",
        documentReference(data.corrects ?? replacement),
        await deductedRefs(lines, q),
        await directDebitFor(invoice, company, q),
        await loadUnitCodes(q),
      ),
      await belegSaetze(q, company, invoice),
    );
    issues.push(...validateForFormat(preview));
  }
  return issues;
}

/** Was gegen eine Rechnung in Fremdwährung spricht */
function currencyIssues(invoice: Invoice, lines: InvoiceLine[], company: Company): string[] {
  const issues: string[] = [];
  const advanceIssue = advanceCurrencyIssue(invoice, lines);
  if (advanceIssue) issues.push(advanceIssue);
  // Bei Ist-Versteuerung ist das Entgelt mit dem Kurs des Monats umzurechnen, in dem es vereinnahmt wird (Abschn. 16.4
  // UStAE); Haben rechnet mit dem Kurs der Rechnung. Ohne deutsche Umsatzsteuer (Leistung an ein Unternehmen im Ausland,
  // § 13b, steuerfrei) spielt das keine Rolle, mit deutscher Steuer wäre die Voranmeldung um die Kursänderung falsch.
  // Das gilt auch als Kleinunternehmer für eine Leistung aus der Zeit davor (#2938).
  if (
    invoice.kind === "rechnung" &&
    company.versteuerung === "ist" &&
    TAX_TREATMENTS[invoice.taxTreatment].vatPayable &&
    lines.some((line) => line.taxRate > 0)
  ) {
    issues.push("Rechnungen in Fremdwährung mit deutscher Umsatzsteuer gehen nur bei Soll-Versteuerung; bei Ist-Versteuerung in Euro abrechnen");
  }
  if (!invoice.exchangeRate) {
    const month = rateMonth(serviceDate(invoice));
    issues.push(
      month >= rateMonth(today())
        ? `Umrechnungskurs für ${formatRateMonth(month)} noch nicht veröffentlicht; trag einen Kurs von Hand ein oder warte bis nach Monatsende`
        : `Umrechnungskurs für ${invoice.currency} ${formatRateMonth(month)} fehlt`,
    );
  }
  return issues;
}

/**
 * Festschreiben: Nummer ziehen, PDF und XML erzeugen, sperren und buchen – alles in einer
 * Transaktion. Schlägt etwas fehl, bleibt der Entwurf ohne Nummer und es entsteht keine Lücke.
 * `umsatzStand` ist der vereinnahmte Umsatz für die Rückfrage zur Kleinunternehmergrenze (`kleinunternehmerStand`).
 * Mit `version` nur der Stand, den die Person gespeichert oder geladen hat (draft-version.ts).
 */
export async function finalizeInvoice(
  actor: string,
  id: string,
  umsatzStand: UmsatzStand,
  bestaetigt?: FestschreibBestaetigung,
  version?: string,
): Promise<Invoice> {
  return withActor(actor, (tx) => finalizeDraft(tx, id, umsatzStand, bestaetigt, version));
}

/** Lieferscheine der Positionen (#3546), dann Angebote: Die Prüfungen gegen andere Rechnungen laufen erst unter der Sperre */
async function lockNotesAndQuotes(tx: Tx, id: string) {
  const { invoices } = schema;
  const [peek] = await tx.select({ correctsId: invoices.correctsId, kind: invoices.kind }).from(invoices).where(eq(invoices.id, id));
  if (peek?.kind === "rechnung") await lockForNotes(tx, id, []);
  return lockQuotes(tx, await quotesTouching(tx, [id, peek?.correctsId]));
}

/** Festschreiben in einer laufenden Transaktion; prüft dort, was finalizeIssues meldet */
export async function finalizeDraft(tx: Tx, id: string, umsatzStand: UmsatzStand, bestaetigt?: FestschreibBestaetigung, version?: string): Promise<Invoice> {
  const quoteIds = await lockNotesAndQuotes(tx, id);
  let invoice = await lockDraft(tx, id);
  // Vor dem Kurs unten: Der schreibt selbst in den Entwurf
  await assertDraftVersion(tx, "rechnung", id, version, (message) => new InvoiceError(message));
  await assertQuotesLocked(tx, quoteIds, [id, invoice.correctsId]);
  // Inzwischen veröffentlichten Kurs übernehmen, bevor geprüft wird
  if (await applyRateToDraft(tx, invoice)) invoice = await lockDraft(tx, id);
  // Nur bereits festgeschriebene Altabschläge behalten ihr Verfahren; offene Altentwürfe erhalten die neue Vorgabe.
  // Erst mit der Festschreibung speichern, damit die Audit-Kette nicht vor der Nummernkreissperre gehalten wird.
  if (invoice.variant === "abschlag" && invoice.advanceType === null) invoice = { ...invoice, advanceType: "anzahlung" };
  const issues = await finalizeIssues(id, tx);
  if (issues.length > 0) throw new InvoiceError(`Noch nicht bereit: ${issues.join(", ")}.`);
  const company = await openBooks(tx);
  const lines = await tx.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, id)).orderBy(asc(schema.invoiceLines.position));
  const [contact] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, invoice.contactId!));

  const { corrects, replacement, prepared } = await prepareReferences(tx, invoice, lines, company);
  invoice = prepared;
  // Korrektur: Steuer aus dem Gesamtstand, wie er unter der Sperre der Rechnung jetzt ist (#2079)
  const recalculated = await correctionRecalculation(tx, invoice, lines);
  if (invoice.advanceAccounting === "deferred" && invoice.kind === "rechnung" && invoice.variant === "schluss") {
    const performed = invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate;
    if (performed > invoice.issueDate) throw new InvoiceError("Das Leistungsdatum der Schlussrechnung liegt nach dem Rechnungsdatum.");
  }

  // Nummer nur lesen (Sperre des Nummernkreises), PDF und XML erzeugen, erst dann schreiben: Bis zum ersten Schreiben
  // mit Audit-Eintrag ist die Hash-Kette frei, andere Schreibvorgänge warten nicht auf das Rendern (number-counter.ts).
  // Der Kreis ist der des Kunden, wenn der Zähler je Kunde kreist; Storno und Korrektur nummerieren wie eine neue
  // Rechnung im Kreis, den die Einstellung beim Festschreiben ergibt — nicht im Kreis des Originals (#1426).
  const circle = await circleFor(tx, "rechnung", invoice.issueDate);
  const numberContactId = circleContact(company.invoiceCounterPerCustomer, invoice.contactId!);
  const seller = await draftSeller(tx, company, invoice);
  const buyer = await buyerForFinalization(tx, company, invoice, corrects, contact!, numberContactId);
  const counter = await peekNumber(tx, "rechnung", circle, numberContactId);
  const number = await documentNumber(tx, "rechnung", company.invoiceNumberFormat, invoice.issueDate, counter, buyer.kundennummer);
  const totals = recalculated?.totals ?? (await invoiceTotalsById([id], tx)).get(id)!;
  const { positionen, waehrung } = await kostenstellenFuerBuchung(tx, invoice, lines, totals, replacement, corrects, recalculated);
  await pruefeRueckfragen(tx, { invoice, buyer, corrects, company, totals, umsatzStand }, bestaetigt);
  const { doc, rendered, nachweis } = await renderFinal(tx, invoice, lines, recalculated, totals, {
    seller,
    buyer,
    number,
    reference: documentReference(corrects ?? replacement),
    company,
  });
  // Das PDF liegt im Dokumentenspeicher, bevor etwas geschrieben wird; die Zeile trägt nur seinen SHA-256 (#2835)
  const pdfSha256 = await storeGeneratedPdf(tx, rendered.pdf);
  const now = new Date();

  if (recalculated) await storeCorrectionRecalculation(tx, invoice, corrects!, recalculated);
  await takeInvoiceNumber(tx, circle, counter, number, numberContactId);
  const used = { format: company.invoiceNumberFormat, date: invoice.issueDate, year: circle, contactId: numberContactId };
  await assertNumberingCurrent(tx, "rechnung", used, invoice.contactId!);
  // Noch einmal unter der Sperre der Hash-Kette: Zähler je Kunde und je Monat lassen zwei Rechnungen zugleich bis hierher (#3656)
  await pruefeEuSchwelle(tx, invoice, buyer, totals.net, company, bestaetigt?.euSchwelle);
  // Vor dem Statuswechsel: danach sperrt die Datenbank die Anhänge (invoice_attachments_locked)
  await attachTimesheet(tx, id, nachweis);
  const [finalized] = await withAdvanceVatChange(
    tx,
    id,
    () =>
      tx
        .update(schema.invoices)
        .set({
          status: "final",
          ...procedureColumns(invoice),
          number,
          numberYear: circle,
          numberCounter: counter,
          numberContactId,
          contactVersion: contact!.version,
          seller,
          // Ab hier gilt die Kopie des Zahlungskontos im Verkäufer; ohne Verweis lässt sich das Konto löschen (#1887)
          bankverbindungId: null,
          // Ebenso das Markenprofil (#245): Mahnung, Storno und Kopie finden es über seller.profil
          letterheadProfileId: null,
          buyer,
          net: totals.net,
          tax: totals.tax,
          gross: totals.gross,
          // Ab hier fest: der Tag, an dem die Leistung ausgeführt wurde (#694)
          serviceDate: invoice.serviceDate,
          igDeliveryReportDate: invoice.igDeliveryReportDate,
          igAdvanceOnDelivery: invoice.igAdvanceOnDelivery,
          ...textMitVorlage(invoice, doc),
          pdfSha256,
          xml: rendered.xml,
          xmlSha256: sha256(rendered.xml),
          lockedAt: now,
          updatedAt: now,
        })
        .where(eq(schema.invoices.id, id))
        .returning(),
    { erloese: erloeseJeKost1(positionen, totals.taxes, waehrung) },
  );

  await postInvoice(tx, invoice, totals, company, corrects, `${invoiceTitle(invoice)} ${number} · ${buyer.name}`, positionen, waehrung);
  // Festgeschrieben bzw. storniert: welche Rechnung das Angebot abrechnet, kann sich damit ändern
  await syncQuoteBilling(tx, quoteIds);
  await melden(tx, "rechnung.festgeschrieben", id);

  return finalized!;
}

/** Rückfragen vor dem Festschreiben; bestätigt gilt jede nur für die Beträge, die die Person gesehen hat */
async function pruefeRueckfragen(
  tx: Tx,
  beleg: { invoice: Invoice; buyer: Buyer; corrects: Invoice | undefined; company: Company; totals: InvoiceTotals; umsatzStand: UmsatzStand },
  bestaetigt: FestschreibBestaetigung | undefined,
): Promise<void> {
  const { invoice, buyer, corrects, company, totals, umsatzStand } = beleg;
  await pruefeNullsatz(tx, invoice, totals.taxes, corrects, bestaetigt?.nullsatz);
  await pruefeUmsatzgrenze(tx, invoice, totals.net, company, umsatzStand, bestaetigt?.umsatzgrenze);
  await pruefeEuSchwelle(tx, invoice, buyer, totals.net, company, bestaetigt?.euSchwelle);
}

/** Käufer für Nummer und Beleg plus die Eindeutigkeit der Kundennummer für neue Belege im Kundenkreis (#1426) */
async function buyerForFinalization(
  tx: Tx,
  company: Company,
  invoice: Invoice,
  corrects: Invoice | undefined,
  contact: Contact,
  numberContactId: string | null,
): Promise<Buyer> {
  const buyer = await belegKaeufer(tx, company, { original: corrects, contact, contactPersonId: invoice.contactPersonId });
  // Storno und Korrektur bleiben immer möglich (GoBD), auch wenn die Kundennummer inzwischen zweimal vorkommt;
  // die Eindeutigkeit zählt nur für neue Belege im Kundenkreis
  if (!corrects && numberContactId !== null) {
    const conflict = await customerNumberConflict(tx, contact);
    if (conflict) throw new InvoiceError(`Die Kundennummer ${contact.kundennummer} hat auch „${conflict}“; mit Zähler je Kunde muss sie eindeutig sein.`);
  }
  return buyer;
}

/**
 * Nach dem Sperren Original, Ersatzbezug und Abschläge erneut prüfen. Eine andere Rechnung kann seit
 * finalizeIssues festgeschrieben worden sein. Der eingefrorene Leistungstag bestimmt beim Soll die Periode (#694).
 */
async function prepareReferences(tx: Tx, invoice: Invoice, lines: InvoiceLine[], company: Awaited<ReturnType<typeof openBooks>>) {
  const deducts = deductionIds(lines);
  const replacedId = normalReplacementId(invoice);
  const referenced = [...deducts, invoice.correctsId, replacedId].filter((id): id is string => Boolean(id));
  if (referenced.length > 0) {
    await tx
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(inArray(schema.invoices.id, referenced))
      .orderBy(asc(schema.invoices.id))
      .for("update");
  }
  let corrects: Invoice | undefined;
  if (invoice.correctsId) {
    [corrects] = await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.correctsId));
    const problem = corrects
      ? ((await originalProblem(corrects, tx, invoice)) ?? (await reductionProblem(invoice, corrects, tx)))
      : "Die korrigierte Rechnung fehlt";
    if (problem) throw new InvoiceError(`${problem}.`);
  }
  if (invoice.kind === "rechnung" && deducts.length > 0) {
    const problems = await storedDeductionProblems(invoice, lines, tx);
    if (problems.length > 0) throw new InvoiceError(`${problems.join(", ")}.`);
  }
  const replacement = await loadReplacement(invoice, tx);
  if (replacedId) {
    // Eine parallele Zuordnung einer Erstattung darf nach der Prüfung keinen weiteren Geldfluss an diesem Storno anlegen.
    await tx
      .select({ id: schema.invoices.id })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.correctsId, replacedId), eq(schema.invoices.kind, "storno"), eq(schema.invoices.status, "final")))
      .for("update");
    const problem = await replacementProblem(invoice, replacement, tx);
    if (problem) throw new InvoiceError(`${problem}.`);
  }
  const procedure = replacement
    ? { advanceAccounting: replacement.advanceAccounting, replacesInvoiceId: replacement.id }
    : await advanceProcedure(invoice, lines, company, tx);
  const prepared = { ...invoice, ...procedure, serviceDate: replacementPerformanceDate(invoice, replacement) };
  prepared.igAdvanceOnDelivery = igAdvanceOnDelivery(prepared, company.rechtsform, corrects);
  prepared.igDeliveryReportDate = replacement ? replacement.igDeliveryReportDate : igDeliveryReportDate(prepared, corrects);
  return { corrects, replacement, prepared };
}
