/*
 * Vorlagen für E-Mails zu Rechnungen, Angeboten und Mahnungen: Betreff und Text je Art und Sprache, mit Platzhaltern
 * wie {nummer} oder {betrag}. Eine leere Vorlage fällt zurück auf die allgemeine ihrer Gruppe in derselben Sprache
 * (etwa Abschlagsrechnung → Rechnung) und danach auf den eingebauten Standardtext. Betreff und Text fallen einzeln
 * zurück, eine Vorlage nur mit eigenem Betreff behält also den Standardtext. Vorlagen eines Markenprofils (#245) gehen
 * denen der Firma vor.
 */

import { z } from "zod";
import { BELEG_PLATZHALTER } from "./beleg-platzhalter.ts";
import { type Belegart, belegartWorte } from "./belegart.ts";
import type { PlaceholderCatalog } from "./placeholders.ts";

export type MailLanguage = "de" | "en";

export const MAIL_LANGUAGES: Record<MailLanguage, string> = { de: "Deutsch", en: "Englisch" };

/** Arten mit eigener Vorlage. general: die allgemeine Vorlage, auf die die Art zurückfällt */
export const MAIL_TEMPLATE_KINDS = {
  rechnung: { label: "Rechnung (allgemein)", group: "rechnung", general: null, languages: ["de", "en"] },
  abschlag: { label: "Abschlagsrechnung", group: "rechnung", general: "rechnung", languages: ["de", "en"] },
  schluss: { label: "Schlussrechnung", group: "rechnung", general: "rechnung", languages: ["de", "en"] },
  storno: { label: "Stornorechnung", group: "rechnung", general: "rechnung", languages: ["de", "en"] },
  korrektur: { label: "Rechnungskorrektur", group: "rechnung", general: "rechnung", languages: ["de", "en"] },
  angebot: { label: "Angebot", group: "angebot", general: null, languages: ["de", "en"] },
  // Eigene Gruppe (#4052): Text und benannte Vorlagen zum Angebot passen nicht zum Nachfassen
  nachfassen: { label: "Angebot nachfassen", group: "nachfassen", general: null, languages: ["de", "en"] },
  // Mahnungen gibt es nur auf Deutsch (das PDF der Mahnung ist deutsch)
  mahnung: { label: "Mahnung (allgemein)", group: "mahnung", general: null, languages: ["de"] },
  "mahnung-1": { label: "Zahlungserinnerung", group: "mahnung", general: "mahnung", languages: ["de"] },
  "mahnung-2": { label: "1. Mahnung", group: "mahnung", general: "mahnung", languages: ["de"] },
  "mahnung-3": { label: "Letzte Mahnung", group: "mahnung", general: "mahnung", languages: ["de"] },
} as const satisfies Record<
  string,
  { label: string; group: "rechnung" | "angebot" | "nachfassen" | "mahnung"; general: string | null; languages: readonly MailLanguage[] }
>;

export type MailTemplateKind = keyof typeof MAIL_TEMPLATE_KINDS;
type MailTemplateGroup = (typeof MAIL_TEMPLATE_KINDS)[MailTemplateKind]["group"];

/**
 * Platzhalter in Betreff und Text je Gruppe, wie der Versand sie füllt (invoiceValues, quoteValues und dunningValues in
 * apps/web, rechnungen/invoice-mail.ts); deren Rückgabetyp nimmt die Namen von hier, so bleiben beide gleich. Ein Angebot
 * kennt kein {art}.
 */
const BELEG = "Beleg";
const PARTEIEN = "Kunde und Firma";
const MARKE = { label: "Marke", group: PARTEIEN, description: "aus dem Markenprofil des Belegs, ohne Marke dein Firmenname" } as const;
const ABSENDER = { label: "Name der versendenden Person", group: PARTEIEN, description: "leer bei automatischem Versand" } as const;
const RECHNUNG_MAIL_PLACEHOLDERS = {
  art: { label: "Art des Belegs", group: BELEG, description: "Rechnung, Abschlagsrechnung, Stornorechnung …" },
  nummer: { label: "Nummer", group: BELEG },
  datum: { label: "Rechnungsdatum", group: BELEG },
  betrag: { label: "Gesamtbetrag", group: BELEG },
  faellig: { label: "Fälligkeit", group: BELEG },
  zahlbar: {
    label: "Zahlungsfrist samt Skonto",
    group: BELEG,
    description: "nur bei Überweisung und einem Betrag, bei Lastschrift und „Bereits bezahlt“ leer",
  },
  zahlungslink: {
    label: "Zahlungslink",
    group: BELEG,
    description: "aus den Firmendaten mit Betrag, leer ohne Link, bei Lastschrift, „Bereits bezahlt“ und Abtretung",
  },
  kunde: BELEG_PLATZHALTER.kunde,
  kundennummer: BELEG_PLATZHALTER.kundennummer,
  ansprechpartner: BELEG_PLATZHALTER.ansprechpartner,
  firma: { label: "Dein Firmenname", group: PARTEIEN },
  marke: MARKE,
  absender: ABSENDER,
} as const satisfies PlaceholderCatalog;

const ANGEBOT_MAIL_PLACEHOLDERS = {
  nummer: { label: "Nummer", group: BELEG },
  datum: { label: "Angebotsdatum", group: BELEG },
  gueltig: { label: "Gültig bis", group: BELEG },
  betrag: { label: "Gesamtbetrag", group: BELEG },
  kunde: BELEG_PLATZHALTER.kunde,
  kundennummer: BELEG_PLATZHALTER.kundennummer,
  ansprechpartner: BELEG_PLATZHALTER.ansprechpartner,
  firma: { label: "Dein Firmenname", group: PARTEIEN },
  marke: MARKE,
  absender: ABSENDER,
} as const satisfies PlaceholderCatalog;

export const MAIL_PLACEHOLDERS = {
  rechnung: RECHNUNG_MAIL_PLACEHOLDERS,
  angebot: ANGEBOT_MAIL_PLACEHOLDERS,
  nachfassen: ANGEBOT_MAIL_PLACEHOLDERS,
  mahnung: {
    ...RECHNUNG_MAIL_PLACEHOLDERS,
    betrag: { label: "Offener Gesamtbetrag", group: BELEG },
    zahlungslink: { label: "Zahlungslink", group: BELEG, description: "aus den Firmendaten mit dem offenen Gesamtbetrag, leer ohne Link" },
    stufe: { label: "Mahnstufe", group: "Mahnung", description: "Zahlungserinnerung, 1. Mahnung oder Letzte Mahnung" },
    frist: { label: "Neue Zahlungsfrist", group: "Mahnung" },
  },
} as const satisfies Record<MailTemplateGroup, PlaceholderCatalog>;

export interface MailTemplate {
  subject: string;
  body: string;
}

/** Gespeicherte Vorlagen, Schlüssel „Art:Sprache“, z. B. „abschlag:en“ */
export type MailTemplates = Record<string, MailTemplate>;

export const mailTemplateKey = (kind: MailTemplateKind, language: MailLanguage) => `${kind}:${language}`;

/** Alle zulässigen Schlüssel, für die Prüfung beim Speichern */
export const MAIL_TEMPLATE_KEYS: string[] = Object.entries(MAIL_TEMPLATE_KINDS).flatMap(([kind, k]) =>
  k.languages.map((language) => mailTemplateKey(kind as MailTemplateKind, language)),
);

/** Vorlagen beim Speichern, der Firma und je Markenprofil (#245); leere fallen weg, dann gilt die nächste (resolveMailTemplate) */
export const mailTemplateMapSchema = z
  .record(
    z.string().refine((key) => MAIL_TEMPLATE_KEYS.includes(key), "Unbekannte Vorlage"),
    z.object({ subject: z.string().trim().max(300).default(""), body: z.string().trim().max(5000).default("") }),
  )
  .transform((templates): MailTemplates => Object.fromEntries(Object.entries(templates).filter(([, t]) => t.subject || t.body)));

/** Standardtext der Mahnung; zu einer erhaltenen Gutschrift nennt er diese (#3744) */
const mahnungVorlage = (art: Belegart): MailTemplate => ({
  subject: `{stufe} zur ${belegartWorte(art).wort} {nummer}`,
  body: `Guten Tag,

anbei erhalten Sie unsere {stufe} zur ${belegartWorte(art).wort} {nummer} vom {datum}. Bitte überweisen Sie den offenen Betrag von {betrag} bis zum {frist}.

Sollten Sie inzwischen bezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.

Mit freundlichen Grüßen
{firma}`,
});

/** Eingebaute Standardtexte je Gruppe und Sprache; {art} nennt die genaue Art („Abschlagsrechnung“, „Corrective invoice“) */
export const DEFAULT_MAIL_TEMPLATES: Record<MailTemplateGroup, Partial<Record<MailLanguage, MailTemplate>>> = {
  rechnung: {
    de: {
      subject: "{art} {nummer} von {firma}",
      body: `Guten Tag,

anbei erhalten Sie unsere {art} {nummer} vom {datum} über {betrag}{zahlbar}.

Mit freundlichen Grüßen
{firma}`,
    },
    en: {
      subject: "{art} {nummer} from {firma}",
      body: `Dear Sir or Madam,

please find attached {art} {nummer} dated {datum} for {betrag}{zahlbar}.

Kind regards
{firma}`,
    },
  },
  angebot: {
    de: {
      subject: "Angebot {nummer} von {firma}",
      body: `Guten Tag,

anbei erhalten Sie unser Angebot {nummer} vom {datum} über {betrag}. Es gilt bis zum {gueltig}.

Für Rückfragen sind wir gern für Sie da.

Mit freundlichen Grüßen
{firma}`,
    },
    en: {
      subject: "Quote {nummer} from {firma}",
      body: `Dear Sir or Madam,

please find attached our quote {nummer} dated {datum} for {betrag}. It is valid until {gueltig}.

Please do not hesitate to contact us if you have any questions.

Kind regards
{firma}`,
    },
  },
  nachfassen: {
    de: {
      subject: "Angebot {nummer}: gültig bis {gueltig}",
      body: `Guten Tag,

unser Angebot {nummer} vom {datum} über {betrag} gilt noch bis zum {gueltig}. Im Anhang finden Sie es noch einmal.

Passt es so für Sie, oder sollen wir etwas ändern? Eine kurze Antwort genügt.

Mit freundlichen Grüßen
{firma}`,
    },
    en: {
      subject: "Quote {nummer}: valid until {gueltig}",
      body: `Dear Sir or Madam,

our quote {nummer} dated {datum} for {betrag} is valid until {gueltig}. Please find it attached again.

Does it suit you, or would you like us to change anything? A short reply is enough.

Kind regards
{firma}`,
    },
  },
  mahnung: { de: mahnungVorlage("rechnung") },
};

/**
 * Weitere Vorlage mit eigenem Namen (#2501), etwa je Leistung mit eigenen Hinweisen. Sie gilt für ihre Art und, wenn sie
 * zur allgemeinen Vorlage gehört, auch für deren Arten (eine Vorlage zu „Rechnung“ auch für Abschlagsrechnungen). Leerer
 * Betreff oder Text: der der Vorgabe (resolveMailTemplate).
 */
export interface MailNamedTemplate {
  id: string;
  name: string;
  kind: MailTemplateKind;
  language: MailLanguage;
  subject: string;
  body: string;
}

/** Vorlage zur Wahl im Versandformular; id null ist die Vorgabe */
export interface MailTemplateChoice extends MailTemplate {
  id: string | null;
  name: string;
}

export const MAIL_DEFAULT_CHOICE_NAME = "Standard";

/** Höchstzahl benannter Vorlagen; eine Liste für die Auswahl, kein Textarchiv */
export const MAX_NAMED_MAIL_TEMPLATES = 50;

/** Zeichen der Signatur unter Mails an Kunden (#4021), allgemein und je Markenprofil */
export const MAX_MAIL_SIGNATURE = 2000;

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("de") === b.trim().toLocaleLowerCase("de");

/**
 * Fehler am Namen einer benannten Vorlage, null wenn er passt. Je Gruppe (Rechnungen, Angebote, Nachfassen, Mahnungen) und
 * Sprache gibt es jeden Namen einmal, denn beim Versand einer Abschlagsrechnung stehen auch die Vorlagen zu „Rechnung“ zur Wahl; und
 * keine heißt wie die Vorgabe.
 */
export function namedMailTemplateProblem(template: MailNamedTemplate, all: readonly MailNamedTemplate[]): string | null {
  const name = template.name.trim();
  if (!name) return "Gib der Vorlage einen Namen.";
  if (name.length > 60) return "Name der Vorlage: höchstens 60 Zeichen.";
  if (sameName(name, MAIL_DEFAULT_CHOICE_NAME)) return `„${MAIL_DEFAULT_CHOICE_NAME}“ heißt schon die Vorgabe; wähle einen anderen Namen.`;
  const group = MAIL_TEMPLATE_KINDS[template.kind].group;
  const taken = all.some(
    (other) =>
      other.id !== template.id && other.language === template.language && MAIL_TEMPLATE_KINDS[other.kind].group === group && sameName(other.name, name),
  );
  return taken ? `Eine Vorlage „${name}“ gibt es für diese Belege schon.` : null;
}

/** Die Vorgabe und die benannten Vorlagen für Art und Sprache des Belegs, nach Name; `marke` wie bei resolveMailTemplate */
export function mailTemplateChoices(
  templates: MailTemplates | null | undefined,
  named: readonly MailNamedTemplate[] | null | undefined,
  kind: MailTemplateKind,
  language: MailLanguage,
  marke?: MailTemplates | null,
  art?: Belegart,
): MailTemplateChoice[] {
  const entry = MAIL_TEMPLATE_KINDS[kind];
  const lang: MailLanguage = (entry.languages as readonly MailLanguage[]).includes(language) ? language : "de";
  const standard = resolveMailTemplate(templates, kind, lang, marke, art);
  const kinds: MailTemplateKind[] = entry.general ? [kind, entry.general] : [kind];
  const own = (named ?? [])
    .filter((t) => t.language === lang && kinds.includes(t.kind))
    .sort((a, b) => a.name.localeCompare(b.name, "de"))
    .map((t) => ({ id: t.id, name: t.name, subject: t.subject.trim() || standard.subject, body: t.body.trim() || standard.body }));
  return [{ id: null, name: MAIL_DEFAULT_CHOICE_NAME, ...standard }, ...own];
}

/** Woher ein Feld kommt, für den Hinweis in den Einstellungen; `marke`: aus den Vorlagen des Markenprofils */
export type MailTemplateSource = { kind: MailTemplateKind; marke?: true } | "standard";

/**
 * Wirksame Vorlage für Art und Sprache: eigene Vorlage der Art, sonst die allgemeine der Gruppe in derselben Sprache,
 * sonst der Standardtext. Gibt es die Art in der Sprache nicht (Mahnung auf Englisch), gilt die deutsche. `marke`: Vorlagen
 * des Markenprofils (#245), erst deren Art, dann deren allgemeine, danach die der Firma. `art` ist die Belegart der gemahnten
 * Rechnung: Zu einer erhaltenen Gutschrift nennt der Standardtext diese (#3744); eigene Vorlagen bleiben.
 */
export function resolveMailTemplate(
  templates: MailTemplates | null | undefined,
  kind: MailTemplateKind,
  language: MailLanguage,
  marke?: MailTemplates | null,
  art?: Belegart,
): MailTemplate {
  const entry = MAIL_TEMPLATE_KINDS[kind];
  const lang: MailLanguage = (entry.languages as readonly MailLanguage[]).includes(language) ? language : "de";
  const chain: MailTemplateKind[] = entry.general ? [kind, entry.general] : [kind];
  const fallback = entry.group === "mahnung" ? mahnungVorlage(art) : (DEFAULT_MAIL_TEMPLATES[entry.group][lang] ?? DEFAULT_MAIL_TEMPLATES[entry.group].de!);
  const pick = (field: keyof MailTemplate) =>
    [marke, templates].flatMap((own) => chain.map((k) => own?.[mailTemplateKey(k, lang)]?.[field]?.trim())).find((value) => value) ?? fallback[field];
  return { subject: pick("subject"), body: pick("body") };
}

/**
 * Was gilt, wenn das Feld leer bleibt: die allgemeine Vorlage (falls gefüllt) oder der Standardtext. Mit `marke` (Vorlagen
 * des Markenprofils, auch leer) für ein Feld des Profils: dessen allgemeine, danach die der Firma.
 */
export function mailTemplateFallback(
  templates: MailTemplates | null | undefined,
  kind: MailTemplateKind,
  language: MailLanguage,
  field: keyof MailTemplate,
  marke?: MailTemplates | null,
): { text: string; source: MailTemplateSource } {
  const entry = MAIL_TEMPLATE_KINDS[kind];
  const text = (own: MailTemplates | null | undefined, k: MailTemplateKind) => own?.[mailTemplateKey(k, language)]?.[field]?.trim();
  const allgemein = entry.general && text(marke, entry.general);
  if (entry.general && allgemein) return { text: allgemein, source: { kind: entry.general, marke: true } };
  const firma: MailTemplateKind[] = [...(marke ? [kind] : []), ...(entry.general ? [entry.general] : [])];
  const source = firma.find((k) => text(templates, k));
  if (source) return { text: text(templates, source)!, source: { kind: source } };
  const fallback = DEFAULT_MAIL_TEMPLATES[entry.group][language] ?? DEFAULT_MAIL_TEMPLATES[entry.group].de!;
  return { text: fallback[field], source: "standard" };
}

/** Art der Vorlage für eine Rechnung */
export function invoiceTemplateKind(invoice: { kind: "rechnung" | "storno" | "korrektur"; variant?: "abschlag" | "schluss" | null }): MailTemplateKind {
  if (invoice.kind !== "rechnung") return invoice.kind;
  return invoice.variant ?? "rechnung";
}
