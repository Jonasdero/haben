import { invoiceTemplateKind, joinEmails, MAX_EMAIL_RECIPIENTS, splitEmails, legalInfo, type DunningLevel, type MailTemplateKind } from "@haben/core";
import { invoiceFilename, legalLines, texts, type Language } from "@haben/dokumente";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import type { Company } from "../stammdaten/index.ts";
import { db, schema } from "../../db/index.ts";
import { MAX_INVOICE_ATTACHMENTS } from "./attachment-limit.ts";
import { dunningFilename } from "./dunning.ts";
import { attachmentsForMail, listDraftAttachments, listInvoiceAttachments } from "./attachments.ts";
import { listQuoteAttachments, quoteAttachmentsForMail } from "./quote-attachments.ts";
import { withCurrentBuyer } from "./invoice-document.ts";
import { copyAddress, MailError, mitSignatur, send, signaturText } from "../mail/index.ts";
import { fillTemplate } from "./beleg-platzhalter.ts";
import { type BelegVersand, belegVersand, mailChoices, markenAbsender } from "./mail-vorlagen.ts";
import { documentGross, dunningValues, invoiceValues, quoteValues } from "./mail-werte.ts";
import { quoteReminderProblemOf } from "./quote-reminder.ts";
import { replacedByNumber } from "./quote-revision.ts";
import { quoteFilename } from "./quotes.ts";
import { ansprechpartnerEmailOf, empfaengerMitQuelle } from "./mail-empfaenger.ts";
import { generatedPdf, generatedPdfAttachment } from "../../erzeugtes-pdf.ts";
import { assertNotHeld } from "./dunning-hold.ts";
import { today as serverToday } from "../../today.ts";

/**
 * Rechnungen, Angebote und Mahnungen per E-Mail: Empfänger aus der Rechnung bzw. dem Kontakt, Betreff und Text aus
 * der Vorlage der Art in der Sprache des Belegs oder einer benannten zur Wahl (mailTemplateChoices in @haben/core), PDF und bei XRechnung das XML im
 * Anhang, darunter die Signatur (#4021). Absender, Vorlagen und Signatur kommen zuerst aus dem Markenprofil des Belegs (#245,
 * belegVersand). Jeder Versand steht im Mail-Protokoll.
 */

// Dieselbe Ersetzung wie in Einleitung und Hinweis der Belege (#1334)
export { fillTemplate };

/**
 * E-Mails mit Rechnung, Angebot oder Mahnung sind Geschäftsbriefe (§ 35a Abs. 1 GmbHG). Bei GmbH und UG hängt Haben
 * die Pflichtangaben beim Senden unter die Signatur, damit sie beim Bearbeiten des Textes nicht verloren gehen; leer beim
 * Einzelunternehmen.
 */
function pflichtangaben(company: Company, language: Language = "de"): string {
  const lines = legalLines(legalInfo(company), texts(language));
  return lines.length > 0 ? [company.name, ...lines].join("\n") : "";
}

/** Fürs Formular: was Haben unter den Text setzt, und woraus es besteht */
function signaturVorschau({ signatur, company }: BelegVersand, language?: Language) {
  const pflicht = pflichtangaben(company, language);
  return {
    signature: signaturText(signatur, pflicht),
    signaturTeile: { eigene: signatur.text !== "", logo: signatur.logo !== null, pflichtangaben: pflicht !== "" },
  };
}

const recipientsSchema = z
  .string()
  .trim()
  .min(1, "Empfänger fehlt")
  .max(1000)
  .refine(
    (value) => {
      const list = splitEmails(value);
      return list.length > 0 && list.length <= MAX_EMAIL_RECIPIENTS && list.every((v) => z.email().safeParse(v).success);
    },
    { message: "Bis zu fünf gültige E-Mail-Adressen, durch Komma getrennt" },
  )
  .transform((value) => joinEmails(splitEmails(value)));

export const outgoingMailSchema = z.object({
  to: recipientsSchema,
  // Zeilenumbrüche haben im Betreff nichts zu suchen (Header-Injection), auch nicht aus Vorlagen
  subject: z
    .string()
    .trim()
    .min(1, "Betreff fehlt")
    .max(300)
    .transform((value) => value.replace(/\s*[\r\n]+\s*/g, " ")),
  body: z.string().trim().min(1, "Text fehlt").max(10_000),
  copyToMe: z.boolean().default(false),
  /** Kopie an den Ansprechpartner am Beleg (#912); nur Rechnung und Mahnung */
  ansprechpartnerCopy: z.boolean().default(false),
});

export type OutgoingMail = z.input<typeof outgoingMailSchema>;

/** Bei Rechnung (#272) und Angebot (#415) zusätzlich: welche Anhänge am Beleg mitgehen */
export const invoiceMailSchema = outgoingMailSchema.extend({
  attachmentIds: z.array(z.uuid()).max(MAX_INVOICE_ATTACHMENTS).default([]),
});

export type InvoiceMail = z.input<typeof invoiceMailSchema>;

function blindCopy({ copyToMe }: { copyToMe: boolean }, settings: Parameters<typeof copyAddress>[0]) {
  const bcc = copyToMe ? copyAddress(settings) : "";
  return bcc ? { bcc } : {};
}

/** Zusätzliche Anhänge zur Auswahl im Formular */
const choosable = (list: { id: string; filename: string; size: number }[]) => list.map(({ id, filename, size }) => ({ id, filename, size }));

async function loadInvoice(id: string) {
  const [invoice] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, id));
  if (!invoice) throw new MailError("Rechnung nicht gefunden.");
  if (invoice.status !== "final" || !invoice.number) throw new MailError("Nur festgeschriebene Rechnungen lassen sich versenden.");
  return { ...invoice, number: invoice.number };
}

/** PDF und bei XRechnung das XML; nur für festgeschriebene Rechnungen (loadInvoice), die eine Nummer haben */
async function invoiceAttachments(invoice: typeof schema.invoices.$inferSelect & { number: string }) {
  const attachments: { filename: string; content: Buffer | string; contentType: string }[] = [];
  const pdf = await generatedPdf(invoice.pdf, invoice.pdfSha256);
  if (pdf) attachments.push({ filename: invoiceFilename(invoice, "pdf"), content: pdf, contentType: "application/pdf" });
  // ZUGFeRD trägt das XML im PDF; XRechnung braucht es als eigene Datei
  if (invoice.xml && invoice.format !== "zugferd") {
    attachments.push({ filename: invoiceFilename(invoice, "xml"), content: invoice.xml, contentType: "application/xml" });
  }
  return attachments;
}

/** Vorschlag für das Formular: Empfänger, Betreff und Text aus der Vorlage */
export async function invoiceMailDraft(invoiceId: string, senderName = "") {
  const invoice = await loadInvoice(invoiceId);
  const versand = await belegVersand(invoice);
  const { settings } = versand;
  const values = invoiceValues(invoice, await documentGross(invoice), versand.company.zahlungslink);
  const templates = mailChoices(versand, invoiceTemplateKind(invoice), invoice.language, values, senderName);
  const empfaenger = await empfaengerMitQuelle(invoice);
  return {
    to: empfaenger.to,
    empfaengerQuelle: empfaenger.quelle,
    subject: templates[0]!.subject,
    body: templates[0]!.body,
    templates,
    ansprechpartnerEmail: ansprechpartnerEmailOf(invoice.buyer),
    ...signaturVorschau(versand, invoice.language),
    attachments: (await invoiceAttachments(invoice)).map((a) => a.filename),
    /** Zusätzliche Anhänge an der Rechnung zur Auswahl */
    extraAttachments: choosable(await listInvoiceAttachments(invoiceId)),
    absender: markenAbsender(versand),
    configured: Boolean(settings),
    copyPossible: copyAddress(settings) !== "",
  };
}

/** Versand mit PDF (und bei XRechnung XML) und den ausgewählten Zusatzanhängen; das Protokoll nennt alle Dateinamen */
export async function sendInvoiceMail(actor: string, invoiceId: string, input: InvoiceMail) {
  const mail = invoiceMailSchema.parse(input);
  const invoice = await loadInvoice(invoiceId);
  const { settings, company, marke, signatur } = await belegVersand(invoice);
  if (!settings) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).");
  const extra = await attachmentsForMail(invoiceId, mail.attachmentIds);
  return send(actor, {
    kind: "rechnung",
    to: mail.to,
    ...(mail.ansprechpartnerCopy && ansprechpartnerEmailOf(invoice.buyer) ? { cc: ansprechpartnerEmailOf(invoice.buyer) } : {}),
    ...blindCopy(mail, settings),
    ...(marke ? { absender: marke } : {}),
    subject: mail.subject,
    ...mitSignatur(mail.body, signatur, pflichtangaben(company, invoice.language)),
    attachments: [...(await invoiceAttachments(invoice)), ...extra],
    invoiceId,
  });
}

/** Für wiederkehrende Rechnungen: mit der Vorlage an die Adresse des Kunden, ohne Formular; auch für `senden` der REST-API. `anhaenge`: mit denen aus dem Entwurf (#2165), nie mit nachgereichten */
export async function sendInvoiceMailWithTemplate(actor: string, invoiceId: string, anhaenge = false) {
  const { configured, to, subject, body } = await invoiceMailDraft(invoiceId);
  if (!configured) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet.");
  if (!to) throw new MailError("Der Kunde hat keine E-Mail-Adresse.");
  return sendInvoiceMail(actor, invoiceId, { to, subject, body, attachmentIds: anhaenge ? (await listDraftAttachments(invoiceId)).map((a) => a.id) : [] });
}

async function loadDunning(id: string) {
  const [dunning] = await db.select().from(schema.dunnings).where(eq(schema.dunnings.id, id));
  if (!dunning) throw new MailError("Mahnung nicht gefunden.");
  const invoice = await loadInvoice(dunning.invoiceId);
  // Die Mahnung ist ein neuer Brief: `{kunde}` nennt denselben Namen wie ihr PDF
  return { dunning, invoice: invoice.buyer ? { ...invoice, buyer: await withCurrentBuyer(db, invoice.buyer, invoice.contactId) } : invoice };
}

export async function dunningMailDraft(dunningId: string, senderName = "") {
  const { dunning, invoice } = await loadDunning(dunningId);
  const versand = await belegVersand(invoice);
  const { company, settings } = versand;
  const values = dunningValues(dunning, invoice, versand.company.zahlungslink);
  const kind: MailTemplateKind = `mahnung-${dunning.level as DunningLevel}`;
  const templates = mailChoices(versand, kind, "de", values, senderName, invoice.documentType);
  const empfaenger = await empfaengerMitQuelle(invoice, "mahnung");
  return {
    to: empfaenger.to,
    empfaengerQuelle: empfaenger.quelle,
    subject: templates[0]!.subject,
    body: templates[0]!.body,
    templates,
    ansprechpartnerEmail: ansprechpartnerEmailOf(invoice.buyer),
    ...signaturVorschau(versand),
    attachments: [dunningFilename(dunning.level as DunningLevel, invoice.number!, company.name)],
    absender: markenAbsender(versand),
    configured: Boolean(settings),
    copyPossible: copyAddress(settings) !== "",
  };
}

export async function sendDunningMail(actor: string, dunningId: string, input: OutgoingMail, today = serverToday()) {
  const mail = outgoingMailSchema.parse(input);
  const { dunning, invoice } = await loadDunning(dunningId);
  // Eine frühere Mahnung erneut zu senden, mahnt auch
  await assertNotHeld(invoice, today);
  const { settings, company, marke, signatur } = await belegVersand(invoice);
  if (!settings) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).");
  return send(actor, {
    kind: "mahnung",
    to: mail.to,
    ...(mail.ansprechpartnerCopy && ansprechpartnerEmailOf(invoice.buyer) ? { cc: ansprechpartnerEmailOf(invoice.buyer) } : {}),
    ...blindCopy(mail, settings),
    ...(marke ? { absender: marke } : {}),
    subject: mail.subject,
    ...mitSignatur(mail.body, signatur, pflichtangaben(company)),
    attachments: [await generatedPdfAttachment(dunningFilename(dunning.level as DunningLevel, invoice.number!, company.name), dunning)],
    invoiceId: invoice.id,
    dunningId,
  });
}

/** Versand zu einer Rechnung samt ihrer Mahnungen, neueste zuerst */
export async function mailsForInvoice(invoiceId: string) {
  return db
    .select({
      id: schema.mailLog.id,
      kind: schema.mailLog.kind,
      recipient: schema.mailLog.recipient,
      subject: schema.mailLog.subject,
      ok: schema.mailLog.ok,
      error: schema.mailLog.error,
      sentFolder: schema.mailLog.sentFolder,
      sentFolderError: schema.mailLog.sentFolderError,
      attachments: schema.mailLog.attachments,
      dunningId: schema.mailLog.dunningId,
      createdAt: schema.mailLog.createdAt,
    })
    .from(schema.mailLog)
    .where(and(eq(schema.mailLog.invoiceId, invoiceId), or(eq(schema.mailLog.kind, "rechnung"), eq(schema.mailLog.kind, "mahnung"))))
    .orderBy(desc(schema.mailLog.createdAt));
}

/** Erfolgreich per E-Mail versandte Rechnungen, für die Liste */
export async function invoicesSentByMail(): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ invoiceId: schema.mailLog.invoiceId })
    .from(schema.mailLog)
    .where(and(eq(schema.mailLog.kind, "rechnung"), eq(schema.mailLog.ok, true)));
  return new Set(rows.flatMap((r) => (r.invoiceId ? [r.invoiceId] : [])));
}

/** „nachfassen“ (#4052) ist dasselbe Angebot mit eigener Vorlage und eigenem Eintrag im Protokoll */
export type QuoteMailKind = "angebot" | "nachfassen";

async function loadQuote(id: string, kind: QuoteMailKind, today: string) {
  const [quote] = await db.select().from(schema.quotes).where(eq(schema.quotes.id, id));
  if (!quote) throw new MailError("Angebot nicht gefunden.");
  if (quote.status !== "final" || !quote.number || !(quote.pdf || quote.pdfSha256)) throw new MailError("Nur festgeschriebene Angebote lassen sich versenden.");
  // Nur die jüngste Fassung geht hinaus, sonst bekäme der Kunde einen veralteten Preis (#1570)
  const nachfolger = await replacedByNumber(id);
  if (nachfolger) throw new MailError(`Das Angebot ist ersetzt durch ${nachfolger}; sende die jüngste Revision.`);
  const problem = kind === "nachfassen" ? await quoteReminderProblemOf(id, today) : null;
  if (problem) throw new MailError(problem);
  return quote;
}

/** Vorschlag für das Formular beim Angebot */
export async function quoteMailDraft(quoteId: string, senderName = "", kind: QuoteMailKind = "angebot", today = serverToday()) {
  const quote = await loadQuote(quoteId, kind, today);
  const versand = await belegVersand(quote);
  const { settings } = versand;
  const values = quoteValues(quote);
  const templates = mailChoices(versand, kind, quote.language, values, senderName);
  const empfaenger = await empfaengerMitQuelle(quote, "angebot");
  return {
    to: empfaenger.to,
    empfaengerQuelle: empfaenger.quelle,
    subject: templates[0]!.subject,
    body: templates[0]!.body,
    templates,
    ...signaturVorschau(versand, quote.language),
    attachments: [quoteFilename(quote)],
    /** Zusätzliche Anhänge am Angebot zur Auswahl */
    extraAttachments: choosable(await listQuoteAttachments(quoteId)),
    absender: markenAbsender(versand),
    configured: Boolean(settings),
    copyPossible: copyAddress(settings) !== "",
  };
}

/** Versand mit dem PDF und den ausgewählten Zusatzanhängen; das Protokoll nennt alle Dateinamen */
export async function sendQuoteMail(actor: string, quoteId: string, input: InvoiceMail, kind: QuoteMailKind = "angebot", today = serverToday()) {
  const mail = invoiceMailSchema.parse(input);
  const quote = await loadQuote(quoteId, kind, today);
  const { settings, company, marke, signatur } = await belegVersand(quote);
  if (!settings) throw new MailError("Es ist kein E-Mail-Zugang eingerichtet (Einstellungen › E-Mail-Versand).");
  const extra = await quoteAttachmentsForMail(quoteId, mail.attachmentIds);
  return send(actor, {
    kind,
    to: mail.to,
    ...blindCopy(mail, settings),
    ...(marke ? { absender: marke } : {}),
    subject: mail.subject,
    ...mitSignatur(mail.body, signatur, pflichtangaben(company, quote.language)),
    attachments: [await generatedPdfAttachment(quoteFilename(quote), quote), ...extra],
    quoteId,
  });
}

/** Versand eines Angebots, neueste zuerst */
export async function mailsForQuote(quoteId: string) {
  return db
    .select({
      id: schema.mailLog.id,
      kind: schema.mailLog.kind,
      recipient: schema.mailLog.recipient,
      subject: schema.mailLog.subject,
      ok: schema.mailLog.ok,
      error: schema.mailLog.error,
      attachments: schema.mailLog.attachments,
      createdAt: schema.mailLog.createdAt,
    })
    .from(schema.mailLog)
    .where(eq(schema.mailLog.quoteId, quoteId))
    .orderBy(desc(schema.mailLog.createdAt));
}

/** Erfolgreich per E-Mail versandte Angebote, für die Liste; auch beim Nachfassen geht das PDF mit */
export async function quotesSentByMail(): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ quoteId: schema.mailLog.quoteId })
    .from(schema.mailLog)
    .where(and(inArray(schema.mailLog.kind, ["angebot", "nachfassen"]), eq(schema.mailLog.ok, true)));
  return new Set(rows.flatMap((r) => (r.quoteId ? [r.quoteId] : [])));
}
