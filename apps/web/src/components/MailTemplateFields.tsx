import {
  MAIL_DEFAULT_CHOICE_NAME,
  MAIL_PLACEHOLDERS,
  MAIL_TEMPLATE_KINDS,
  mailTemplateFallback,
  mailTemplateKey,
  type MailLanguage,
  type MailNamedTemplate,
  type MailTemplateKind,
  type MailTemplates,
} from "@haben/core";
import { placeholderGroups } from "../lib/placeholders.ts";
import { Field } from "./Field.tsx";
import { asCombobox, PlaceholderField } from "./PlaceholderField.tsx";

// Betreff und Text einer Vorlage in der Karte „E-Mail-Vorlagen“ (MailTemplatesCard.tsx)

/** Platzhalter in Betreff und Text je Gruppe der Art; ohne Werte, denn die Vorlage gilt für jeden Versand */
const PLACEHOLDERS = {
  rechnung: placeholderGroups(MAIL_PLACEHOLDERS.rechnung),
  angebot: placeholderGroups(MAIL_PLACEHOLDERS.angebot),
  nachfassen: placeholderGroups(MAIL_PLACEHOLDERS.nachfassen),
  mahnung: placeholderGroups(MAIL_PLACEHOLDERS.mahnung),
};
const placeholdersFor = (kind: MailTemplateKind) => PLACEHOLDERS[MAIL_TEMPLATE_KINDS[kind].group];

/**
 * Die Vorgabe der Art: leer heißt, die allgemeine Vorlage bzw. der Standardtext gilt. Mit `firma` sind es die Vorlagen eines
 * Markenprofils (#245), dann gilt danach die Vorlage für alle Marken.
 */
export function DefaultFields({
  templates,
  firma,
  kind,
  language,
  onChange,
}: {
  templates: MailTemplates;
  firma?: MailTemplates;
  kind: MailTemplateKind;
  language: MailLanguage;
  onChange: (templates: MailTemplates) => void;
}) {
  const key = mailTemplateKey(kind, language);
  const value = templates[key] ?? { subject: "", body: "" };
  const set = (field: "subject" | "body", text: string) => onChange({ ...templates, [key]: { ...value, [field]: text } });
  const fallback = (field: "subject" | "body") =>
    firma ? mailTemplateFallback(firma, kind, language, field, templates) : mailTemplateFallback(templates, kind, language, field);
  const hint = (field: "subject" | "body") => {
    const source = fallback(field).source;
    if (source === "standard") return "Leer: Standardtext";
    const woher = !firma ? "" : source.marke ? " dieses Profils" : " für alle Marken";
    return `Leer: Vorlage ${MAIL_TEMPLATE_KINDS[source.kind].label.replace(" (allgemein)", "")}${woher}`;
  };
  return (
    <>
      <PlaceholderField label="Betreff" hint={hint("subject")} placeholders={placeholdersFor(kind)} value={value.subject}>
        {(control) => (
          <input {...asCombobox(control)} value={value.subject} onChange={(e) => set("subject", e.target.value)} placeholder={fallback("subject").text} />
        )}
      </PlaceholderField>
      <PlaceholderField label="Text" hint={hint("body")} placeholders={placeholdersFor(kind)} value={value.body}>
        {(control) => <textarea {...control} value={value.body} onChange={(e) => set("body", e.target.value)} rows={6} placeholder={fallback("body").text} />}
      </PlaceholderField>
    </>
  );
}

/** Eine benannte Vorlage: leerer Betreff oder Text nimmt den der Vorgabe */
export function NamedFields({
  template,
  standard,
  onChange,
  error,
  nameInput,
}: {
  template: MailNamedTemplate;
  standard: { subject: string; body: string };
  onChange: (patch: Partial<MailNamedTemplate>) => void;
  error: string | undefined;
  nameInput: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <>
      <Field label="Name" hint="Erscheint beim Versand in der Auswahl, etwa „Wartung“ oder „Webdesign“" error={error}>
        {(control) => <input {...control} ref={nameInput} value={template.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={60} />}
      </Field>
      <PlaceholderField
        label="Betreff"
        hint={`Leer: Betreff der Vorlage „${MAIL_DEFAULT_CHOICE_NAME}“`}
        placeholders={placeholdersFor(template.kind)}
        value={template.subject}
      >
        {(control) => (
          <input {...asCombobox(control)} value={template.subject} onChange={(e) => onChange({ subject: e.target.value })} placeholder={standard.subject} />
        )}
      </PlaceholderField>
      <PlaceholderField
        label="Text"
        hint={`Leer: Text der Vorlage „${MAIL_DEFAULT_CHOICE_NAME}“`}
        placeholders={placeholdersFor(template.kind)}
        value={template.body}
      >
        {(control) => <textarea {...control} value={template.body} onChange={(e) => onChange({ body: e.target.value })} rows={6} placeholder={standard.body} />}
      </PlaceholderField>
    </>
  );
}
