import { legacyTakeoverCutoff, TakeoverError } from "../auswertungen/index.ts";
import { addDays, openingDocumentPosting, openingInvoicePosting, saetzeOhneVorsteuerabzug, type TakeoverCutoff, type TaxTreatment } from "@haben/core";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { loadSevdeskAccountCategories, sevdeskExpenseCategory, sevdeskPositionAccountsOf } from "./sevdesk-kategorie.ts";
import { openBooks, post, stapelOpeningCovering } from "../buchhaltung/index.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { createTakenOverInvoice, invoicePostingMode, rebuildInvoiceLines } from "../rechnungen/index.ts";
import { loadFile } from "../../storage.ts";
import { schreibePositionenAusBeleg } from "../belege/index.ts";
import { importedTaxTreatment } from "./legacy-import-tax.ts";
import { effectiveAmount, effectiveContactName, effectiveTaxes } from "../auswertungen/index.ts";
import { referencedInvoice } from "./legacy-gutschrift-bezug.ts";
import { sourceLabel } from "./legacy-open-gruende.ts";
import { categoryFor } from "./legacy-kategorie.ts";
import type { OpenLegacyItem } from "./legacy-open.ts";

/*
 * Übernahme eines offenen Postens aus der Liste (legacy-open.ts): Rechnung mit Original-PDF bzw. gebuchter Beleg, gegen den
 * Saldenvortrag am ersten Tag in Haben.
 */

type LegacyVoucher = typeof schema.lexofficeVouchers.$inferSelect;

export async function takeOver(actor: string, item: OpenLegacyItem, cutoff: TakeoverCutoff): Promise<{ kind: "invoice" | "document"; id: string }> {
  const [voucher] = await db
    .select({
      ...getTableColumns(schema.lexofficeVouchers),
      contactName: effectiveContactName("lexoffice_vouchers"),
      taxes: effectiveTaxes("lexoffice_vouchers"),
      // Gutschriften im Gutschriftverfahren (Honorar, Provision) gespeichert negativ, übernommen als Ausgabe (sevdesk-richtung.ts)
      net: effectiveAmount("lexoffice_vouchers", "net"),
      tax: effectiveAmount("lexoffice_vouchers", "tax"),
      gross: effectiveAmount("lexoffice_vouchers", "gross"),
    })
    .from(schema.lexofficeVouchers)
    .where(eq(schema.lexofficeVouchers.id, item.id));
  const files = await db.select().from(schema.lexofficeVoucherFiles).where(eq(schema.lexofficeVoucherFiles.voucherId, item.id));
  return item.direction === "einnahme" ? takeOverInvoice(actor, voucher!, files, cutoff) : takeOverDocument(actor, voucher!, files, cutoff);
}

/**
 * Sperrt wie die Eröffnung (stapelOpeningCovering) und liefert die Eröffnung aus dem Stapel, die den Posten enthält.
 * Hat inzwischen jemand eine Eröffnung gebucht, die den Stichtag verschiebt, bricht die Übernahme ab, statt an einem
 * anderen Tag zu buchen als angezeigt.
 */
async function lockedCovering(tx: Tx, voucher: LegacyVoucher, cutoff: TakeoverCutoff) {
  if (voucher.source === "import") {
    const [origin] = await tx
      .select({ source: schema.externalImports.source })
      .from(schema.externalImports)
      .where(eq(schema.externalImports.voucherId, voucher.id));
    if (!origin) throw new TakeoverError("Herkunftsnachweis des Betreiberimports fehlt.");
    // Derselbe Quell-Lock wie der Paketimport: keine parallele Eröffnung neben einem nachgereichten Journal.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`external-import:${origin.source}`}, 0))`);
    const [journal] = await tx
      .select({ id: schema.externalImports.id })
      .from(schema.externalImports)
      .where(and(eq(schema.externalImports.source, origin.source), eq(schema.externalImports.kind, "journal")))
      .limit(1);
    if (journal) throw new TakeoverError("Quelljournal bereits übernommen: Vor einer weiteren Eröffnungsbuchung abgleichen.");
    if (!voucher.dueDate) throw new TakeoverError("Fälligkeit fehlt im Original; vor der nativen Übernahme klären.");
  }
  const covering = await stapelOpeningCovering(tx, voucher.date);
  const current = await legacyTakeoverCutoff(cutoff.fixed ? null : cutoff.date, tx);
  if (current.date !== cutoff.date) throw new TakeoverError("Der Stichtag hat sich inzwischen geändert. Bitte die Seite neu laden.");
  return covering;
}

/**
 * Kz 45 und Kz 60 meldet Haben auch bei Ist mit der Rechnung (AUCH_BEI_IST_NACH_RECHNUNG). Ob das Quellprogramm bei Ist ebenso oder
 * mit der Zahlung gemeldet hat, ist nicht belegt (#1402, #1934); im zweiten Fall stünde ein am Stichtag offener Posten in
 * keiner Voranmeldung.
 */
function assertIstMeldung(taxTreatment: TaxTreatment, versteuerung: string): void {
  if (versteuerung !== "ist") return;
  if (taxTreatment === "drittland")
    throw new TakeoverError(
      "Leistung ins Drittland bei Ist-Versteuerung: Haben meldet Kz 45 mit der Rechnung, das Quellprogramm womöglich erst mit der Zahlung. Den Posten von Hand erfassen.",
    );
  if (taxTreatment === "bauleistung_13b")
    throw new TakeoverError(
      "Bauleistung nach § 13b bei Ist-Versteuerung: Haben meldet Kz 60 mit der Rechnung, das Quellprogramm womöglich erst mit der Zahlung. Den Posten von Hand erfassen.",
    );
}

/** Kontakt des Belegs; ohne verknüpften Kontakt einer aus der Anschrift im Original */
async function contactFor(tx: Tx, voucher: LegacyVoucher) {
  const [linked] = voucher.contactId ? await tx.select().from(schema.contacts).where(eq(schema.contacts.id, voucher.contactId)) : [];
  if (linked) return linked;
  const raw = voucher.raw as { address?: { name?: string; street?: string; zip?: string; city?: string; countryCode?: string } };
  const [created] = await tx
    .insert(schema.contacts)
    .values({
      name: raw.address?.name || voucher.contactName || "Unbekannt",
      strasse: raw.address?.street ?? "",
      plz: raw.address?.zip ?? "",
      ort: raw.address?.city ?? "",
      land: raw.address?.countryCode ?? "DE",
    })
    .returning();
  return created!;
}

async function takeOverInvoice(
  actor: string,
  voucher: LegacyVoucher,
  files: (typeof schema.lexofficeVoucherFiles.$inferSelect)[],
  cutoff: TakeoverCutoff,
): Promise<{ kind: "invoice"; id: string }> {
  const pdfFile = files.find((f) => f.role === "pdf") ?? files.find((f) => f.mimeType === "application/pdf");
  if (!pdfFile) throw new TakeoverError("Zu dieser Rechnung fehlt das PDF.");
  const xmlFile = files.find((f) => f.role === "xml");
  const pdf = await loadFile(pdfFile.sha256);
  const xml = xmlFile ? (await loadFile(xmlFile.sha256)).toString("utf8") : null;
  const tax = importedTaxTreatment(voucher);
  if ("problem" in tax) throw new TakeoverError(tax.problem);
  const taxTreatment = tax.treatment;

  // Gutschrift an einen Kunden (#472): Korrektur mit negativen Summen, ohne Original, wenn die Rechnung in den alten Büchern liegt
  const gutschrift = voucher.gross < 0;
  const art = gutschrift ? "Gutschrift" : "Rechnung";
  // Eine Position je Steuersatz; die Summen müssen exakt zur Quelle passen, sonst stimmt die Steuer auch bei einem späteren Storno nicht
  const taxes = voucher.taxes.filter((t) => t.net !== 0);
  const rebuilt = rebuildInvoiceLines(
    taxes,
    (rate, mehrere) => `${art} ${voucher.number} aus ${sourceLabel(voucher.source)}${mehrere ? ` (${rate / 100} %)` : ""}`,
    (totals) => totals.gross === voucher.gross && totals.tax === voucher.tax,
  );
  if (!rebuilt.ok) {
    throw new TakeoverError(
      `Die Steuer lässt sich nicht centgenau nachbilden (${sourceLabel(voucher.source)} ${voucher.tax / 100} €, Haben ${rebuilt.netTax / 100} €).`,
    );
  }
  const { priceMode, totals, lines } = rebuilt;

  return withActor(actor, async (tx) => {
    const covering = await lockedCovering(tx, voucher, cutoff);
    const company = await openBooks(tx);
    const contact = await contactFor(tx, voucher);
    const dueDate = voucher.dueDate ?? (gutschrift ? voucher.date : addDays(voucher.date, 14));
    const bezug = gutschrift ? await referencedInvoice(tx, voucher) : null;
    const term = Math.max(0, Math.min(365, Math.round((Date.parse(dueDate) - Date.parse(voucher.date)) / 86_400_000)));
    const number =
      voucher.number ||
      (voucher.source === "sevdesk"
        ? `SD-${voucher.lexofficeId.split("/").pop()}`
        : voucher.source === "fastbill"
          ? `FB-${voucher.lexofficeId.split("/").pop()}`
          : `LX-${voucher.lexofficeId.slice(0, 8)}`);
    const invoice = await createTakenOverInvoice(
      tx,
      {
        company,
        contact,
        number,
        issueDate: voucher.date,
        dueDate,
        paymentTermDays: term,
        serviceFrom: voucher.serviceFrom,
        serviceTo: voucher.serviceTo,
        taxTreatment,
        note: gutschrift
          ? `Gutschrift aus ${sourceLabel(voucher.source)} übernommen; das PDF ist das Original.${bezug && !bezug.invoiceId ? ` Bezieht sich auf Rechnung ${bezug.number} in den alten Büchern.` : ""}`
          : `Aus ${sourceLabel(voucher.source)} übernommen; das PDF ist das Original.`,
        priceMode,
        totals,
        lines,
        pdf,
        xml,
        origin: { lexofficeVoucherId: voucher.id },
        ...(gutschrift ? { korrektur: { correctsId: bezug?.invoiceId ?? null } } : {}),
      },
      (taken) => new TakeoverError(`Die Rechnungsnummer ${taken} gibt es in Haben schon.`),
    );
    const id = invoice.id;
    // Verfahren des Steuerjahres der Rechnung, wie bei Zahlung und Ausbuchung (invoicePostingMode); nach einem Wechsel zwischen
    // Ist und Soll bliebe sonst „USt nicht fällig“ stehen, die die Zahlung nicht mehr auflöst
    const versteuerung = await invoicePostingMode(invoice, tx);
    assertIstMeldung(taxTreatment, versteuerung);
    if (!covering)
      await post(tx, company, {
        date: cutoff.bookingDate,
        description: `Offene ${art} ${voucher.number} aus ${sourceLabel(voucher.source)} · ${contact.name}`,
        sourceType: "invoice",
        sourceId: id,
        lines: openingInvoicePosting(totals, company.kontenrahmen, versteuerung),
      });
    return { kind: "invoice" as const, id };
  });
}

async function takeOverDocument(
  actor: string,
  voucher: LegacyVoucher,
  files: (typeof schema.lexofficeVoucherFiles.$inferSelect)[],
  cutoff: TakeoverCutoff,
): Promise<{ kind: "document"; id: string }> {
  const file = files.find((f) => f.mimeType === "application/pdf") ?? files[0];
  if (!file) throw new TakeoverError("Zu diesem Beleg fehlt die Datei.");
  // sevDesk: Kategorie aus dem Kontostamm des Buchungskontos (#472), sonst wie bisher aus dem Namen
  const fromAccount =
    voucher.source === "sevdesk"
      ? sevdeskExpenseCategory(voucher.categories, sevdeskPositionAccountsOf(voucher.raw), await loadSevdeskAccountCategories())
      : null;
  const category = fromAccount ?? categoryFor(voucher.categories);
  return withActor(actor, async (tx) => {
    const covering = await lockedCovering(tx, voucher, cutoff);
    const company = await openBooks(tx);
    const [existing] = await tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.sha256, file.sha256));
    if (existing) throw new TakeoverError("Die Datei liegt in Haben schon als Beleg; bitte dort bezahlen.");
    const now = new Date();
    const [doc] = await tx
      .insert(schema.documents)
      .values({
        sha256: file.sha256,
        filename: file.filename,
        mimeType: file.mimeType,
        size: file.size,
        extractedBy: "manuell",
        supplierName: voucher.contactName,
        invoiceNumber: voucher.number,
        documentDate: voucher.date,
        dueDate: voucher.dueDate,
        payment: "bank",
        // Annahme wie im Abgleich mit dem Altprogramm (legacyVatByMonth): Es meldet die Vorsteuer und ihre Minderung durch eine
        // Gutschrift mit dem Belegdatum, auch wenn sie nach § 17 Abs. 1 Satz 8 UStG bei schon Bezahltem erst mit der Rückzahlung
        // fällig wäre. Ohne „erstattet bereits Bezahltes“ verschiebt die Erstattung in Haben deshalb nichts
        note:
          voucher.gross < 0
            ? `Gutschrift aus ${sourceLabel(voucher.source)} übernommen; die Minderung der Vorsteuer ist dort schon angemeldet.`
            : `Aus ${sourceLabel(voucher.source)} übernommen; die Vorsteuer ist dort schon angemeldet.`,
        net: voucher.net,
        tax: voucher.tax,
        gross: voucher.gross,
        lexofficeVoucherId: voucher.id,
      })
      .returning({ id: schema.documents.id });
    const id = doc!.id;
    const amounts = voucher.taxes.map((t) => ({ taxRate: t.rate, net: t.net, tax: t.tax }));
    // Nicht abziehbare Geschenke ohne Vorsteuer (§ 15 Abs. 1a UStG, #2474), wie beim Buchen (wirksameVorsteuer): Sonst zählte
    // die Zahlung die Steuer als gezahlte Vorsteuer statt brutto in die Spalte „nicht abziehbar“
    const ohneAbzug = saetzeOhneVorsteuerabzug(amounts.map((a) => ({ category, taxRate: a.taxRate })));
    await tx.insert(schema.documentAmounts).values(amounts.map((a) => ({ documentId: id, ...a, ...(ohneAbzug.has(a.taxRate) ? { vorsteuerAnteil: 0 } : {}) })));
    // Die Kategorie als Position je Satz (#1975); gesperrt wird erst unten, mit der Buchung
    await schreibePositionenAusBeleg(tx, id, { category, ownAccountId: null, privateShare: 0, fremd: false }, amounts);
    if (!covering)
      await post(tx, company, {
        date: cutoff.bookingDate,
        description: `Offener Beleg ${voucher.number || file.filename} aus ${sourceLabel(voucher.source)} · ${voucher.contactName}`,
        sourceType: "document",
        sourceId: id,
        lines: openingDocumentPosting(voucher.gross, company.kontenrahmen),
      });
    await tx.update(schema.documents).set({ status: "gebucht", lockedAt: now, updatedAt: now }).where(eq(schema.documents.id, id));
    return { kind: "document" as const, id };
  });
}
