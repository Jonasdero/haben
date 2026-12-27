import { type InvoiceDocumentType, mailTemplateChoices, type MailLanguage, type MailTemplateKind } from "@haben/core";
import { db } from "../../db/index.ts";
import { ladeSignatur, loadMailSettings, mitAbsender, senderName } from "../mail/index.ts";
import { loadCompany, markenversandFuerBeleg } from "../stammdaten/index.ts";
import { profilDesBelegs } from "./beleg-markenprofil.ts";
import { fillTemplate } from "./beleg-platzhalter.ts";

/**
 * Was der Versand von Rechnung, Mahnung und Angebot braucht (invoice-mail.ts): Firmendaten, Zugang und Markenprofil des
 * Belegs (#245). `settings` nennt schon den Absender der Marke, `signatur` (#4021) ihre Signatur; ohne eigene Angabe bleibt die aus
 * den Einstellungen.
 */
export async function belegVersand(beleg: Parameters<typeof profilDesBelegs>[0]) {
  const [settings, company, marke] = await Promise.all([loadMailSettings(), loadCompany(), markenversandFuerBeleg(db, profilDesBelegs(beleg))]);
  return { settings: settings && mitAbsender(settings, marke), company, marke, signatur: await ladeSignatur(settings, marke, company.name) };
}

export type BelegVersand = Awaited<ReturnType<typeof belegVersand>>;

/**
 * „Name <Adresse>“ für das Formular, wenn die Marke einen eigenen Absender hat; sonst null wie ohne Markenprofile. Beim
 * Zugang der Instanz (#2758) nur der Name, denn die Adresse des Betreibers bleibt auf dem Server.
 */
export function markenAbsender({ settings, company, marke }: BelegVersand): string | null {
  if (!settings || !marke) return null;
  if (settings.managed) return marke.mailFromName || null;
  if (!marke.mailFromAddress && !marke.mailFromName) return null;
  return `${senderName(settings.fromName, company.name)} <${settings.fromAddress}>`;
}

/**
 * Vorlagen für das Versandformular: die Vorgabe, zuerst die des Markenprofils, und die benannten Vorlagen (#2501) mit
 * eingesetzten Platzhaltern; die erste ist der Vorschlag im Formular.
 */
export function mailChoices(
  { settings, company, marke }: BelegVersand,
  kind: MailTemplateKind,
  language: MailLanguage,
  documentValues: Record<string, string>,
  absenderName: string,
  /** Belegart der gemahnten Rechnung: Der Standardtext der Mahnung nennt eine erhaltene Gutschrift so (#3744) */
  documentType?: InvoiceDocumentType | null,
) {
  // Ohne Profilnamen liefert SSO die E-Mail-Adresse (oidc.ts). Sie gehört nicht in die Grußformel.
  const absender = absenderName.includes("@") ? "" : absenderName.trim().replace(/\s+/g, " ");
  const values = { ...documentValues, firma: company.name, marke: marke?.brand || company.name, absender };
  return mailTemplateChoices(settings?.templates, settings?.namedTemplates, kind, language, marke?.mailTemplates, documentType).map((c) => ({
    id: c.id,
    name: c.name,
    subject: fillTemplate(c.subject, values),
    body: fillTemplate(c.body, values),
  }));
}
