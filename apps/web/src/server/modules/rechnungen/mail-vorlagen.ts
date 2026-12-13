import { mailTemplateChoices, type MailLanguage, type MailTemplateKind } from "@haben/core";
import type { loadMailSettings } from "../mail/index.ts";
import { fillTemplate } from "./beleg-platzhalter.ts";

/**
 * Vorlagen für das Versandformular von Rechnung, Mahnung und Angebot (invoice-mail.ts): die Vorgabe und die benannten
 * Vorlagen (#2501) mit eingesetzten Platzhaltern; die erste ist der Vorschlag im Formular.
 */
export function mailChoices(
  settings: Awaited<ReturnType<typeof loadMailSettings>>,
  kind: MailTemplateKind,
  language: MailLanguage,
  documentValues: Record<string, string>,
  senderName: string,
) {
  // Ohne Profilnamen liefert SSO die E-Mail-Adresse (oidc.ts). Sie gehört nicht in die Grußformel.
  const absender = senderName.includes("@") ? "" : senderName.trim().replace(/\s+/g, " ");
  const values = { ...documentValues, absender };
  return mailTemplateChoices(settings?.templates, settings?.namedTemplates, kind, language).map((c) => ({
    id: c.id,
    name: c.name,
    subject: fillTemplate(c.subject, values),
    body: fillTemplate(c.body, values),
  }));
}
