import { effectiveAmount, effectiveContactName, effectiveTaxes, legacyTakeoverCutoff, TakeoverError } from "../auswertungen/index.ts";
import {
  addDays,
  type ExpenseCategory,
  kleinunternehmerAm,
  kleinunternehmerBeimBezug,
  openingDocumentPosting,
  openingInvoicePosting,
  type TakeoverCutoff,
  type TaxTreatment,
} from "@haben/core";
import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { loadSevdeskAccountCategories, sevdeskExpenseCategory, sevdeskPositionAccountsOf } from "./sevdesk-kategorie.ts";
import { openBooks, post, stapelOpeningCovering } from "../buchhaltung/index.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { createTakenOverInvoice, invoicePostingMode, rebuildInvoiceLines } from "../rechnungen/index.ts";
import { loadFile } from "../../storage.ts";
import { betriebeDerPositionen, schreibePositionenAusBeleg, wirksameVorsteuer, type Belegposition } from "../belege/index.ts";
import { kleinunternehmerStand } from "../stammdaten/index.ts";
import { importedTaxTreatment } from "./legacy-import-tax.ts";
import { referencedInvoice } from "./legacy-gutschrift-bezug.ts";
import { belegterLeistungszeitraum } from "./legacy-leistung.ts";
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

function addressDiffers(original: string, existing: string): boolean {
  const links = original.trim();
  const rechts = existing.trim();
  return links !== "" && rechts !== "" && links !== rechts;
}

// PostgreSQL entfernt mit btrim ohne Zeichenliste nur das einfache Leerzeichen. Hier gilt dieselbe Menge wie in String.trim().
const nameWhitespace = " \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

/** Kontakt des Belegs mit den Käuferangaben für die festgeschriebene Rechnung. */
async function contactFor(tx: Tx, voucher: LegacyVoucher) {
  const { contacts } = schema;
  const [linked] = voucher.contactId ? await tx.select().from(contacts).where(eq(contacts.id, voucher.contactId)) : [];
  if (linked) return { contact: linked, name: linked.name };

  const raw = voucher.raw as { address?: { name?: string; street?: string; zip?: string; city?: string; countryCode?: string } };
  const name = raw.address?.name || voucher.contactName;
  const address = {
    name: name || "Unbekannt",
    strasse: raw.address?.street ?? "",
    plz: raw.address?.zip ?? "",
    ort: raw.address?.city ?? "",
    land: raw.address?.countryCode ?? "DE",
  };
  const searchName = name.trim();
  const matches = searchName
    ? await tx
        .select()
        .from(contacts)
        .where(and(isNull(contacts.archivedAt), sql`lower(btrim(${contacts.name}, ${nameWhitespace})) = lower(${searchName})`))
        .limit(2)
    : [];
  // Unter mehreren Namenstreffern entscheidet die Anschrift nicht (#3068).
  const [match] = matches.length === 1 ? matches : [];
  if (!match || addressDiffers(address.plz, match.plz) || addressDiffers(address.ort.toLowerCase(), match.ort.toLowerCase())) {
    const [created] = await tx.insert(contacts).values(address).returning();
    return { contact: created!, name: created!.name };
  }

  const [customer] = match.isCustomer ? [match] : await tx.update(contacts).set({ isCustomer: true }).where(eq(contacts.id, match.id)).returning();
  // Für die Rechnung gelten dieselben Käuferangaben wie bei einem aus dem Original neu angelegten Kontakt.
  return {
    contact: {
      ...customer!,
      ...address,
      adresszusatz: "",
      email: "",
      kommunikation: [],
      ustId: "",
      leitwegId: "",
      kundennummer: null,
      unsereLieferantennummer: "",
    },
    name: match.name,
  };
}

/** Nummer einer Rechnung ohne Nummer im Original, aus der Kennung im Quellprogramm */
function fallbackNumber(voucher: LegacyVoucher): string {
  if (voucher.source === "sevdesk") return `SD-${voucher.lexofficeId.split("/").pop()}`;
  if (voucher.source === "fastbill") return `FB-${voucher.lexofficeId.split("/").pop()}`;
  return `LX-${voucher.lexofficeId.slice(0, 8)}`;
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
    const { contact, name } = await contactFor(tx, voucher);
    const dueDate = voucher.dueDate ?? (gutschrift ? voucher.date : addDays(voucher.date, 14));
    const bezug = gutschrift ? await referencedInvoice(tx, voucher) : null;
    const term = Math.max(0, Math.min(365, Math.round((Date.parse(dueDate) - Date.parse(voucher.date)) / 86_400_000)));
    const number = voucher.number || fallbackNumber(voucher);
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
        description: `Offene ${art} ${voucher.number} aus ${sourceLabel(voucher.source)} · ${name}`,
        sourceType: "invoice",
        sourceId: id,
        lines: openingInvoicePosting(totals, company.kontenrahmen, versteuerung),
      });
    return { kind: "invoice" as const, id };
  });
}

/**
 * Notiz am übernommenen Beleg. Annahme wie im Abgleich mit dem Altprogramm (legacyVatByMonth): Es meldet die Vorsteuer und
 * ihre Minderung durch eine Gutschrift mit dem Belegdatum, auch wenn sie nach § 17 Abs. 1 Satz 8 UStG bei schon Bezahltem erst
 * mit der Rückzahlung fällig wäre. Ohne „erstattet bereits Bezahltes“ verschiebt die Erstattung in Haben deshalb nichts. Ohne
 * Vorsteuerabzug gibt es keine angemeldete Vorsteuer, auf die die Notiz verweisen könnte (`vorsteuerMeldung`).
 */
function documentNote(voucher: LegacyVoucher, meldung: VorsteuerMeldung): string {
  const herkunft = sourceLabel(voucher.source);
  const gutschrift = voucher.gross < 0;
  const uebernommen = gutschrift ? `Gutschrift aus ${herkunft} übernommen` : `Aus ${herkunft} übernommen`;
  const steuer = gutschrift ? "die Minderung der Vorsteuer" : "die Vorsteuer";
  if (meldung === "angemeldet") return `${uebernommen}; ${steuer} ist dort schon angemeldet.`;
  if (meldung === "keine") return `${uebernommen}.`;
  if (meldung === "berichtigen") {
    return `${uebernommen}; ${steuer} ist dort angemeldet (Regelbesteuerung am Belegdatum), am Tag der Leistung warst du aber Kleinunternehmer: nimm sie mit einer berichtigten Voranmeldung zurück.`;
  }
  // Abziehbar, sobald Leistung und Rechnung vorliegen (Abschn. 15.2 Abs. 2 Satz 6 UStAE). Die Minderung gehört in den Zeitraum der
  // Gutschrift (§ 17 Abs. 1 Satz 7 UStG), aber nicht vor den Abzug, den sie mindert: Bei einer Leistung nach der Gutschrift, also
  // nach dem Wechsel zur Regelbesteuerung, gab es im Zeitraum der Gutschrift noch keine Vorsteuer (§ 17 Abs. 1 Satz 2 UStG).
  // „Zeit“ statt „Monat“: Wer vierteljährlich anmeldet, trägt für das Quartal nach (Abschn. 15.3 Abs. 1 Satz 2 UStAE).
  const nachtragen = gutschrift
    ? "trage sie für die Zeit der Gutschrift nach, bei einer Leistung danach für die Zeit der Leistung"
    : "trage sie für die Zeit nach, in der du Leistung und Rechnung beide hattest, bei Zahlung nach dem Wechsel, aber vor der Leistung, für die Zeit der Zahlung";
  return `${uebernommen}; ${steuer} ist dort nicht angemeldet (Kleinunternehmer am Belegdatum), ${nachtragen}.`;
}

type VorsteuerMeldung = "angemeldet" | "nachtragen" | "berichtigen" | "keine";

type Vorsteuer = ReturnType<typeof wirksameVorsteuer<{ taxRate: number; tax: number }, Belegposition>>;

/** Ein abziehbarer Satz mit ausgewiesener Steuer; bei 0 % gibt es nichts nachzutragen oder zu berichtigen */
const ausgewiesen = (vorsteuer: Vorsteuer) => vorsteuer.wirksameBetraege.some((a) => a.vorsteuerAnteil !== 0 && a.tax !== 0);

/**
 * Was das Altprogramm von der Vorsteuer gemeldet hat, verglichen mit dem, was Haben abzieht: Das Altprogramm nahm den
 * Kleinunternehmer-Stand am Belegdatum, Haben den am Tag der Leistung (#3124). Liegt dazwischen der Wechsel zur
 * Regelbesteuerung, fehlt die Vorsteuer dort; abziehbar ist sie, sobald Leistung und Rechnung vorliegen, bei Zahlung nach dem
 * Wechsel, aber vor der Leistung, im Monat der Zahlung (Abschn. 15.1 Abs. 5 Satz 1 Nr. 1, 15.2 Abs. 2 Satz 6, 15.3 Abs. 1 Satz 2
 * UStAE); für eine Zahlung vor dem Wechsel gilt nur § 15a UStG (Abschn. 15.3 Abs. 2 UStAE). Ebenso beim Wechsel zum
 * Kleinunternehmer mit der Leistung davor und der Rechnung danach. War die Firma am Belegdatum regelbesteuert und am Tag der
 * Leistung Kleinunternehmer, in welcher Richtung auch immer, ist sie dort angemeldet, aber nicht abziehbar (`vorsteuerDerUebernahme`).
 */
function vorsteuerMeldung(amBelegdatum: Vorsteuer, amLeistungstag: Vorsteuer): VorsteuerMeldung {
  if (amLeistungstag.vorsteuerAbzug) {
    if (amBelegdatum.vorsteuerAbzug) return "angemeldet";
    return ausgewiesen(amLeistungstag) ? "nachtragen" : "keine";
  }
  return ausgewiesen(amBelegdatum) ? "berichtigen" : "keine";
}

/**
 * Abziehbarer Anteil wie beim Buchen (wirksameVorsteuer): Kleinunternehmer (§ 19 Abs. 1 Satz 1 mit § 15 Abs. 2 Satz 1 Nr. 1
 * UStG) und „ohne Vorsteuerabzug“ ziehen nichts ab (#3113), nicht abziehbare Geschenke nie (§ 15 Abs. 1a UStG, #2474). Sonst
 * zählte die Zahlung die Steuer als gezahlte Vorsteuer statt brutto in der Kategorie bzw. in der Spalte „nicht abziehbar“.
 * Kleinunternehmer nach dem Stand am Tag der Leistung, nicht beim Übernehmen (kleinunternehmerBeimBezug, #3124); „ohne
 * Vorsteuerabzug“ hat keinen Verlauf und gilt wie heute.
 */
async function vorsteuerDerUebernahme(
  tx: Tx,
  company: Awaited<ReturnType<typeof openBooks>>,
  voucher: LegacyVoucher,
  amounts: { taxRate: number; net: number; tax: number }[],
  category: ExpenseCategory,
) {
  const { serviceFrom, serviceTo } = belegterLeistungszeitraum(voucher);
  const stand = await kleinunternehmerStand(tx);
  const positionen: Belegposition[] = amounts.map((a, i) => ({
    position: i + 1,
    category,
    ownAccountId: null,
    taxRate: a.taxRate,
    net: a.net,
    tax: a.tax,
    description: "",
    originalNet: null,
  }));
  // Übernommene Belege haben keine KOST1: Bei eingeschalteten Betrieben gehören sie zum Rückfall-Betrieb wie jede Zeile ohne KOST1
  const betriebe = await betriebeDerPositionen(tx, positionen, company);
  const vorsteuerBei = (kleinunternehmer: boolean) =>
    wirksameVorsteuer({ ...company, kleinunternehmer }, { vorsteuerAnteil: null }, amounts, positionen, betriebe);
  const vorsteuer = vorsteuerBei(kleinunternehmerBeimBezug(stand, { belegdatum: voucher.date, leistungVon: serviceFrom, leistungBis: serviceTo }));
  return { ...vorsteuer, meldung: vorsteuerMeldung(vorsteuerBei(kleinunternehmerAm(stand, voucher.date)), vorsteuer) };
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
    const amounts = voucher.taxes.map((t) => ({ taxRate: t.rate, net: t.net, tax: t.tax }));
    const { vorsteuerAbzug, vorsteuerAnteil, wirksameBetraege, meldung } = await vorsteuerDerUebernahme(tx, company, voucher, amounts, category);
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
        note: documentNote(voucher, meldung),
        net: voucher.net,
        tax: voucher.tax,
        gross: voucher.gross,
        vorsteuerAbzug,
        vorsteuerAnteil,
        lexofficeVoucherId: voucher.id,
      })
      .returning({ id: schema.documents.id });
    const id = doc!.id;
    await tx.insert(schema.documentAmounts).values(wirksameBetraege.map((a) => ({ documentId: id, ...a })));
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
