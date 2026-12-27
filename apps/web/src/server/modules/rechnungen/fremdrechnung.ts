import { addDays, belegartWorte, type EuConsumerDetails, leistungsdatum, SELF_BILLED_INVOICE, TAX_TREATMENT_KEYS, type TaxTreatment } from "@haben/core";
import { readEInvoice } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Tx } from "../../db/index.ts";
import { loadCompany, type Company } from "../stammdaten/index.ts";
import { isUniqueViolation } from "../../errors.ts";
import { openBooks } from "../buchhaltung/index.ts";
import { InvoiceError } from "./invoice-error.ts";
import { behandlungNachAngaben, proposedTreatment } from "./fremdrechnung-steuerkategorie.ts";
import { pruefeUmsatzgrenze, type UmsatzStand } from "./umsatzgrenze.ts";
import { passtZumKaeufer } from "./passt-zum-kaeufer.ts";
import { assertForeignNumberingCurrent, raiseCounterForForeignNumber } from "./fremdnummer-kreis.ts";
import { bookTakenOverInvoice, postForeignInvoice, createTakenOverInvoice, type TakenOverInvoice } from "./rechnung-uebernehmen.ts";
import { mitKostenstellen, zugeordnetePositionen } from "./fremdrechnung-kostenstellen.ts";
import { outgoingTaxDetailsSchema } from "./tax-details.ts";
import { fremdNummerSchema, looksLikePdf, type NachDemBuchen } from "./fremdsystem.ts";
import { assertAdoptable } from "./fremdrechnung-pruefung.ts";
import { minderungVorschlag, type MinderungVorschlag } from "./fremdminderung-vorschlag.ts";
import type { StartInHaben } from "./fremdkorrektur-vor-start.ts";
import { isCancellation } from "./fremdstorno-pruefung.ts";
import { foreignInvoiceAngabenSchema, mitAngaben, type FremderKunde } from "./fremdrechnung-angaben.ts";
import { fremdReferenzFelder, KEINE_REFERENZEN, referenzenDerDatei, type FremdReferenzen } from "./fremdrechnung-referenzen.ts";
import { groupByRate, RATES, rebuild } from "./fremdrechnung-steuer.ts";
import { xmlMismatch } from "./fremdrechnung-xml.ts";

/*
 * Ausgangsrechnung aus einem Fremdsystem übernehmen (#660): Die Rechnung ist dort geschrieben und verschickt worden und
 * behält Nummer, Datum und PDF. In Haben wird sie wie eine festgeschriebene eigene Rechnung gebucht, auch bei Vorauszahlung
 * vor der Leistung. Bankabgleich, Mahnung und Storno laufen wie bei eigenen Rechnungen. Das Original bleibt erhalten.
 * Anders als die Übernahme beim Umzug (archiv/legacy-open.ts) gibt es keinen Stichtag und keine Eröffnungsbuchung.
 *
 * Bei Vorauszahlung entsteht die Steuer auch bei Soll mit Ablauf des Voranmeldungszeitraums der Vereinnahmung
 * (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 und b UStG). Bis zur Leistung bleibt der Nettobetrag in der Bilanz eine erhaltene
 * Anzahlung (§ 252 Abs. 1 Nr. 4 und 5, § 266 Abs. 3 C.3 HGB).
 * Pflichtangaben und Steuerbefreiung nach § 14 Abs. 4 UStG,
 * Aufbewahrung der Rechnung in der Form, in der sie ausgestellt wurde, nach § 14b UStG und § 147 AO (GoBD Rn. 130 ff.).
 * Steuerkategorien der E-Rechnung: EN 16931, Codeliste UNCL 5305 (S, Z, E, AE, K, G, O), Befreiungsgrund BT-120.
 * https://www.gesetze-im-internet.de/ustg_1980/__13.html, https://www.gesetze-im-internet.de/ustg_1980/__14b.html
 */

/** Nur positive Beträge: Eine erhaltene Gutschrift trägt ihren Betrag positiv, negativ wäre ein Storno */
const cents = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Belegart: Gutschrift ist die vom Kunden ausgestellte Ausgangsrechnung (#2584), gebucht wird sie wie eine Rechnung */
export const FOREIGN_ARTS = ["rechnung", "gutschrift"] as const;
export type ForeignArt = (typeof FOREIGN_ARTS)[number];

export const foreignInvoiceSchema = z.object({
  /** Nummer aus dem Fremdsystem; sie bleibt unverändert */
  number: fremdNummerSchema,
  issueDate: z.iso.date(),
  /** Fälligkeit; eine Gutschrift nennt oft keine („Der Betrag wird überwiesen“), dann gilt der Tag der Gutschrift */
  dueDate: z.iso.date().optional(),
  art: z.enum(FOREIGN_ARTS).default("rechnung"),
  serviceFrom: z.iso.date().nullable().default(null),
  serviceTo: z.iso.date().nullable().default(null),
  contactId: z.uuid(),
  taxTreatment: z.enum(TAX_TREATMENT_KEYS).default("regulaer"),
  /** Befreiungsvorschrift wie auf der Rechnung, z. B. „Steuerfrei nach § 4 Nr. 14 UStG“; bei steuerfreien Umsätzen Pflicht */
  exemptionReason: z.string().trim().max(500).default(""),
  /** Tatsächlicher Leistungsort wie im Rechnungseditor (#1392); null = ungeklärt, nie aus der Kundenanschrift abgeleitet */
  taxDetails: outgoingTaxDetailsSchema,
  /** Netto und Steuer je Steuersatz (Basispunkte), wie auf der Rechnung ausgewiesen */
  taxes: z
    .array(z.strictObject({ rate: z.number().int().min(0).max(10_000), net: cents, tax: cents }))
    .min(1)
    .max(20),
  /** Bestellnummer, Auftragsnummer und Verwendungszweck für den Bankabgleich (#2554) */
  ...fremdReferenzFelder,
  /** Kostenstellen der ganzen Rechnung, auch bei mehreren Steuersätzen (#3806) */
  kost1Id: z.uuid().nullable().default(null),
  kost2Id: z.uuid().nullable().default(null),
  /** Bestätigung der Umsatzgrenze wie beim Festschreiben: gilt nur für die Werte, die Haben zuvor gemeldet hat */
  bestaetigt: z.strictObject({ umsatz: cents, rechnung: cents, grenze: cents, vorjahresumsatz: cents.optional() }).optional(),
});

export type ForeignInvoiceInput = z.input<typeof foreignInvoiceSchema>;

export type AdoptInput = z.output<typeof foreignInvoiceSchema>;

/** Die Angaben geprüft, so weit es ohne Datenbank geht, mit Fälligkeit, Summen und Positionen */
export function rechnungsAngaben(raw: ForeignInvoiceInput, pdf: Uint8Array) {
  const input = foreignInvoiceSchema.parse(raw);
  const worte = belegartWorte(input.art);
  if (!looksLikePdf(pdf)) throw new InvoiceError("Das Original muss ein PDF sein.");
  // Eine Gutschrift nennt oft keine Fälligkeit („Der Betrag wird überwiesen“); sie ist mit ihrem Datum fällig, die Zahlung
  // findet der Bankabgleich über Betrag, Kunde und Verwendungszweck
  const dueDate = input.dueDate ?? (input.art === "gutschrift" ? input.issueDate : null);
  if (!dueDate) throw new InvoiceError("Das Fälligkeitsdatum fehlt.");
  if (dueDate < input.issueDate) throw new InvoiceError(`Das Fälligkeitsdatum liegt vor dem ${worte.datum}.`);
  if (Date.parse(dueDate) - Date.parse(input.issueDate) > 365 * 86_400_000) throw new InvoiceError("Das Zahlungsziel darf höchstens 365 Tage betragen.");
  if (input.taxes.some((t) => !RATES.has(t.rate))) throw new InvoiceError("Haben kennt für Rechnungen nur die Steuersätze 0 %, 7 % und 19 %.");
  if (input.serviceFrom && input.serviceTo && input.serviceFrom > input.serviceTo) throw new InvoiceError("Der Leistungszeitraum endet vor seinem Beginn.");
  if (new Set(input.taxes.map((t) => t.rate)).size !== input.taxes.length)
    throw new InvoiceError("Jeder Steuersatz darf nur einmal vorkommen; Zeilen mit demselben Satz bitte zusammenrechnen.");
  const rebuilt = rebuild(input.taxes, input.number, input.art);
  // Wie beim Festschreiben: eine Rechnung über 0 € gibt es nicht (und die Buchung wäre leer)
  if (rebuilt.totals.gross <= 0) throw new InvoiceError("Der Gesamtbetrag muss größer als 0 sein.");
  return { input, documentType: input.art === "gutschrift" ? input.art : null, dueDate, pdf, ...rebuilt };
}

/**
 * Prüft in der Datenbank und stellt den Beleg zusammen, ohne zu schreiben: fürs Übernehmen und für die Buchungsvorschau
 * (#3743, ohne `sperren`). `umsatzgrenze` ist die Rückfrage zur Kleinunternehmergrenze; die Vorschau zeigt sie als Hinweis.
 */
export async function bereiteRechnungVor(
  tx: Tx,
  { input, documentType, dueDate, pdf, priceMode, totals, lines }: ReturnType<typeof rechnungsAngaben>,
  { xml, umsatzgrenze, sperren }: { xml: string | null; umsatzgrenze: (company: Company) => Promise<void>; sperren: boolean },
) {
  const company = await openBooks(tx);
  const [contact] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, input.contactId));
  if (!contact) throw new InvoiceError("Der Kunde fehlt.", { felder: ["contactId"] });
  await assertAdoptable(tx, company, contact, input, totals);
  await umsatzgrenze(company);
  const positionen = await zugeordnetePositionen(tx, lines, input, sperren);
  const beleg: TakenOverInvoice = {
    company,
    contact,
    documentType,
    number: input.number,
    issueDate: input.issueDate,
    dueDate,
    paymentTermDays: Math.round((Date.parse(dueDate) - Date.parse(input.issueDate)) / 86_400_000),
    serviceFrom: input.serviceFrom,
    serviceTo: input.serviceTo,
    serviceDate: leistungsdatum({ belegdatum: input.issueDate, leistungVon: input.serviceFrom, leistungBis: input.serviceTo }),
    taxTreatment: input.taxTreatment,
    exemptionReason: input.exemptionReason,
    taxDetails: input.taxDetails,
    note:
      input.art === "gutschrift"
        ? "Gutschrift des Kunden, aus dem Fremdsystem übernommen; das PDF ist das Original."
        : "Aus dem Fremdsystem übernommen; das PDF ist das Original.",
    priceMode,
    totals,
    lines: positionen,
    pdf,
    xml,
    origin: { externalSource: schema.FREMDSYSTEM, externalId: input.number },
    referenzen: {
      buyerOrderReference: input.buyerOrderReference,
      sellerOrderReference: input.sellerOrderReference,
      paymentReference: input.paymentReference,
    },
  };
  const description = `${belegartWorte(input.art).wort} ${input.number} aus dem Fremdsystem · ${contact.name}`;
  return { beleg, description };
}

/** Die Rückfrage zur Kleinunternehmergrenze für die Angaben einer Rechnung */
export const rechnungsUmsatzgrenze =
  (tx: Tx, { input, documentType, totals }: ReturnType<typeof rechnungsAngaben>, umsatzStand: UmsatzStand) =>
  (company: Company) =>
    pruefeUmsatzgrenze(
      tx,
      {
        kind: "rechnung",
        documentType,
        issueDate: input.issueDate,
        taxTreatment: input.taxTreatment,
        taxDetails: input.taxDetails,
      },
      totals.net,
      company,
      umsatzStand,
      input.bestaetigt,
    );

/**
 * Legt die Rechnung festgeschrieben an und bucht sie wie beim Festschreiben einer eigenen Rechnung.
 * Mit `xml` (eingebettetes ZUGFeRD oder XRechnung des Originals) bleibt auch die maschinenlesbare Fassung erhalten.
 * `umsatzStand` braucht die Rückfrage zur Kleinunternehmergrenze (`kleinunternehmerStand`).
 */
export async function adoptForeignInvoice(
  actor: string,
  raw: ForeignInvoiceInput,
  pdf: Uint8Array,
  umsatzStand: UmsatzStand,
  xml: string | null = null,
  danach?: NachDemBuchen,
): Promise<{ id: string }> {
  const angaben = rechnungsAngaben(raw, pdf);
  const { input, totals } = angaben;
  try {
    return await postForeignInvoice(actor, pdf, async (tx) => {
      const umsatzgrenze = rechnungsUmsatzgrenze(tx, angaben, umsatzStand);
      const { beleg, description } = await bereiteRechnungVor(tx, angaben, { xml, umsatzgrenze, sperren: true });
      // Vor dem ersten Schreiben: erst der Nummernkreis, dann die Hash-Kette (#2569)
      const numbering = await raiseCounterForForeignNumber(tx, input.number, input.issueDate);
      const invoice = await createTakenOverInvoice(tx, beleg);
      await assertForeignNumberingCurrent(tx, numbering);
      await bookTakenOverInvoice(tx, invoice, totals, beleg.company, undefined, description);
      await danach?.(tx, invoice.id);
      return { id: invoice.id };
    });
  } catch (error) {
    if (isUniqueViolation(error, "invoices_external_ref") || isUniqueViolation(error, "invoices_number_unique"))
      throw new InvoiceError(`Die ${belegartWorte(input.art).wort} ${input.number} gibt es in Haben schon.`);
    throw error;
  }
}

/**
 * Anzahlungsrechnung (UNTDID 1001 Code 386): Bei Soll entsteht die Steuer mit der Vereinnahmung (§ 13 Abs. 1 Nr. 1 Buchst. a
 * Satz 4 UStG), nicht mit der Leistung; als Rechnung gebucht stünde sie zu früh in der Voranmeldung.
 */
const PREPAYMENT = "386";
const PREPAYMENT_TEXT = "Eine Anzahlungsrechnung kannst du hier nicht übernehmen.";

export interface ForeignInvoiceProposal extends FremdReferenzen {
  /** Woher die Werte stammen: eingebettetes ZUGFeRD, XRechnung oder gar nicht (dann tippt der Nutzer sie ein) */
  from: "zugferd" | "xrechnung" | null;
  number: string;
  issueDate: string;
  dueDate: string;
  /** Gutschrift im Gutschriftverfahren (Typ 389): Der Kunde hat sie ausgestellt, für uns ist sie die Ausgangsrechnung */
  art: ForeignArt;
  serviceFrom: string | null;
  serviceTo: string | null;
  taxTreatment: TaxTreatment;
  taxes: { rate: number; net: number; tax: number }[];
  /** Verkauf aus dem Anlagevermögen (#2873); eine E-Rechnung kennt das Kennzeichen nicht, nur die Angaben der REST-API */
  assetDisposal: boolean;
  /** Privatkunde im EU-Ausland (#3656), ebenso nur aus den Angaben; fehlt es, fragt das Formular */
  euConsumer?: EuConsumerDetails | undefined;
  /** Kostenstellen der ganzen Rechnung (#3806); eine E-Rechnung kennt sie nicht, nur die Angaben der REST-API */
  kost1Id: string | null;
  kost2Id: string | null;
  /** Kunde in Haben, wenn USt-IdNr. oder Name der Rechnung zu genau einem Kontakt passen */
  contactId: string | null;
  buyerName: string | null;
  /** Anschrift des Kunden aus der Datei oder den Angaben, für den Dialog „Neuen Kunden anlegen“; null ohne Angabe */
  buyerContact: FremderKunde | null;
  /** Hinweise zum Prüfen, etwa dass der Verkäufer nicht die eigene Firma ist */
  warnings: string[];
  /**
   * Storno einer übernommenen Rechnung (#1900): die Rechnung, auf die sich die Gutschrift mit BT-25 bezieht, und was schon
   * beim Einlesen gegen die Übernahme spricht (`problem`)
   */
  cancels: MinderungVorschlag["cancels"];
  /** Korrektur einer übernommenen Rechnung (#3108): die Rechnung, die die Datei teilweise mindert, ihr Stand vorher und danach */
  korrigiert: MinderungVorschlag["korrigiert"];
  /** Storno oder Korrektur zu einer Rechnung vor dem Start in Haben (#2911), wenn es kein übernommenes Original gibt */
  vorStart: MinderungVorschlag["vorStart"];
}

/**
 * Liest, was die Datei selbst über die Rechnung sagt; ohne E-Rechnung bleibt der Vorschlag leer. `angaben` hat ein Fremdsystem
 * über die REST-API mitgeschickt (#297): Sie füllen ohne E-Rechnung den Vorschlag, mit E-Rechnung gilt die Datei.
 */
export async function foreignInvoiceProposal(
  file: { bytes: Uint8Array; filename: string; mimeType: string },
  angaben: Record<string, unknown> | null = null,
  startInHaben?: StartInHaben,
): Promise<ForeignInvoiceProposal> {
  return proposalOfRead(await readForeignFile(file), angaben, startInHaben);
}

/** Die E-Rechnung in der Datei: null ohne, „unlesbar“, wenn sie sich nicht lesen lässt */
export type ForeignRead = Awaited<ReturnType<typeof readEInvoice>> | "unlesbar";

export const readForeignFile = (file: { bytes: Uint8Array; filename: string; mimeType: string }): Promise<ForeignRead> =>
  readEInvoice(file).catch(() => "unlesbar" as const);

/** Wie foreignInvoiceProposal, mit der schon gelesenen E-Rechnung */
export async function proposalOfRead(read: ForeignRead, angaben: Record<string, unknown> | null, startInHaben?: StartInHaben): Promise<ForeignInvoiceProposal> {
  const geparst = angaben ? foreignInvoiceAngabenSchema.safeParse(angaben).data : undefined;
  const { kost1, kost2, ...rest } = geparst ?? {};
  const gueltig = geparst ? rest : null;
  const invoice = read && read !== "unlesbar" ? read.invoice : null;
  const datei = await proposalOfFile(read, startInHaben, gueltig?.art);
  const taxTreatment = invoice ? await behandlungNachAngaben(invoice, datei, gueltig) : datei.taxTreatment;
  const vorschlag = mitAngaben({ ...datei, taxTreatment }, gueltig, { ohneFaelligkeit: invoice !== null && !invoice.dueDate });
  return mitKostenstellen(vorschlag, { kost1, kost2 });
}

async function proposalOfFile(read: ForeignRead, startInHaben?: StartInHaben, angegeben?: ForeignArt): Promise<ForeignInvoiceProposal> {
  const empty: ForeignInvoiceProposal = {
    from: null,
    number: "",
    issueDate: "",
    dueDate: "",
    art: "rechnung",
    serviceFrom: null,
    serviceTo: null,
    taxTreatment: "regulaer",
    taxes: [],
    assetDisposal: false,
    kost1Id: null,
    kost2Id: null,
    contactId: null,
    buyerName: null,
    buyerContact: null,
    warnings: [],
    cancels: null,
    korrigiert: null,
    vorStart: null,
    ...KEINE_REFERENZEN,
  };
  if (read === "unlesbar") return { ...empty, warnings: ["Die E-Rechnung in der Datei lässt sich nicht lesen; die Angaben bitte von Hand eintragen."] };
  if (!read) return { ...empty, warnings: ["Die Datei enthält keine E-Rechnung; die Angaben bitte von Hand eintragen."] };
  const { invoice, source } = read;
  // Die Hinweise sprechen von der Datei: Den Haken „Gutschrift“ setzt der Nutzer auch erst im Formular darunter (#3744)
  const warnings: string[] = [];
  // Typcode 389: Der Kunde hat die Gutschrift ausgestellt (§ 14 Abs. 2 Satz 5 UStG); sie wird wie eine Rechnung gebucht.
  // Viele Programme schreiben sie als Typ 380, dann sagt es die Angabe (#3744); Storno und Korrektur meint sie nicht
  const ausgestellt = invoice.typeCode === SELF_BILLED_INVOICE || (angegeben === "gutschrift" && !isCancellation(invoice));
  const art: ForeignArt = ausgestellt ? "gutschrift" : "rechnung";
  const company = await loadCompany();
  const sellerUst = invoice.seller.vatId?.replace(/\s/g, "").toUpperCase();
  if (sellerUst && company.ustId && sellerUst !== company.ustId.replace(/\s/g, "").toUpperCase())
    warnings.push(`Die Datei nennt die USt-IdNr. ${sellerUst}, in den Firmendaten steht eine andere. Gehört sie wirklich zu deiner Firma?`);
  const minderung = await minderungVorschlag(invoice, company, startInHaben);
  if (minderung.warning) warnings.push(minderung.warning);
  if (invoice.currency !== "EUR") warnings.push(`Die Datei lautet auf ${invoice.currency}; Haben übernimmt hier nur Beträge in Euro.`);
  if (invoice.typeCode === PREPAYMENT) warnings.push(PREPAYMENT_TEXT);
  const taxes = groupByRate(invoice.taxes.map((t) => ({ rate: t.rate, net: t.base, tax: t.tax })));
  if (invoice.taxes.some((tax) => tax.category === "O") && invoice.taxes.some((tax) => tax.category !== "O")) {
    warnings.push(
      "Kategorie O darf nach EN 16931 nicht mit anderen Steuerkategorien kombiniert werden (BR-O-11 bis BR-O-14). Dafür ist ein eigener Beleg nötig.",
    );
  }
  const buyerName = invoice.buyer?.name?.trim() ?? null;
  const contacts = await db.select({ id: schema.contacts.id, name: schema.contacts.name, ustId: schema.contacts.ustId }).from(schema.contacts);
  const matches = contacts.filter((c) => passtZumKaeufer(invoice, c));
  return {
    from: source,
    number: invoice.number,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate ?? (art === "gutschrift" ? invoice.issueDate : addDays(invoice.issueDate, 14)),
    art,
    serviceFrom: invoice.serviceFrom ?? null,
    serviceTo: invoice.serviceTo ?? null,
    taxTreatment: await proposedTreatment(invoice, company.kleinunternehmer),
    taxes,
    assetDisposal: false,
    kost1Id: null,
    kost2Id: null,
    contactId: matches.length === 1 ? matches[0]!.id : null,
    buyerName,
    // Aus der E-Rechnung nur Name und USt-IdNr. des Käufers (BT-44, BT-48); die Anschrift nennt sie nicht
    buyerContact:
      buyerName || invoice.buyer?.vatId ? { ...(buyerName ? { name: buyerName } : {}), ...(invoice.buyer?.vatId ? { ustId: invoice.buyer.vatId } : {}) } : null,
    warnings,
    cancels: minderung.cancels,
    korrigiert: minderung.korrigiert,
    vorStart: minderung.vorStart,
    ...referenzenDerDatei(invoice),
  };
}

/** Die E-Rechnung in der Datei, falls sie eine enthält und lesbar ist; lehnt ab, was nicht zu den Angaben passt */
export async function eRechnungZurUebernahme(
  raw: ForeignInvoiceInput,
  file: { bytes: Uint8Array; filename: string; mimeType: string },
): Promise<string | null> {
  const read = await readEInvoice(file).catch(() => null);
  if (!read) return null;
  // Nur Rechnungen in Euro: Gutschrift und Fremdwährung warnt schon der Vorschlag, hier wird sie abgelehnt
  if (read.invoice.isCreditNote) throw new InvoiceError("Die E-Rechnung in der Datei ist eine Gutschrift; Haben übernimmt hier nur Rechnungen.");
  if (read.invoice.currency !== "EUR")
    throw new InvoiceError(`Die E-Rechnung in der Datei lautet auf ${read.invoice.currency}; Haben übernimmt hier nur Rechnungen in Euro.`);
  if (read.invoice.typeCode === PREPAYMENT) throw new InvoiceError(PREPAYMENT_TEXT);
  const problem = xmlMismatch(read.invoice, foreignInvoiceSchema.parse(raw));
  if (problem) throw new InvoiceError(`Die E-Rechnung in der Datei passt nicht zu den Angaben: ${problem}. Das Original wird so nicht übernommen.`);
  return read.xml;
}

/** Wie adoptForeignInvoice, mit der E-Rechnung aus der Datei */
export async function adoptForeignInvoiceFile(
  actor: string,
  raw: ForeignInvoiceInput,
  file: { bytes: Uint8Array; filename: string; mimeType: string },
  umsatzStand: UmsatzStand,
  danach?: NachDemBuchen,
) {
  const xml = await eRechnungZurUebernahme(raw, file);
  return adoptForeignInvoice(actor, raw, file.bytes, umsatzStand, xml, danach);
}
