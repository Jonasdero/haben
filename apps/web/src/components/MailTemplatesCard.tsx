import {
  MAIL_DEFAULT_CHOICE_NAME,
  MAIL_LANGUAGES,
  MAIL_PLACEHOLDERS,
  MAIL_TEMPLATE_KINDS,
  MAX_NAMED_MAIL_TEMPLATES,
  mailTemplateFallback,
  mailTemplateKey,
  namedMailTemplateProblem,
  resolveMailTemplate,
  type MailLanguage,
  type MailNamedTemplate,
  type MailTemplateKind,
  type MailTemplates,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { placeholderGroups } from "../lib/placeholders.ts";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { saveMailTemplatesFn, type getMailSettings } from "../server/functions/mail.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Optionsfelder } from "./Optionsfelder.tsx";
import { asCombobox, PlaceholderField } from "./PlaceholderField.tsx";
import { Select } from "./Select.tsx";
import { AddButton } from "./AddButton.tsx";

type Data = Awaited<ReturnType<typeof getMailSettings>>;

/** Platzhalter in Betreff und Text je Gruppe der Art; ohne Werte, denn die Vorlage gilt für jeden Versand */
const PLACEHOLDERS = {
  rechnung: placeholderGroups(MAIL_PLACEHOLDERS.rechnung),
  angebot: placeholderGroups(MAIL_PLACEHOLDERS.angebot),
  mahnung: placeholderGroups(MAIL_PLACEHOLDERS.mahnung),
};
const placeholdersFor = (kind: MailTemplateKind) => PLACEHOLDERS[MAIL_TEMPLATE_KINDS[kind].group];

/** Wert der Vorgabe in der Auswahl „Vorlage“; die benannten haben ihre Kennung */
const STANDARD = "standard";

/** Erster freier Vorschlag „Vorlage 1“, „Vorlage 2“ … für Art und Sprache */
function freeName(named: readonly MailNamedTemplate[], draft: Omit<MailNamedTemplate, "name">): string {
  for (let n = 1; ; n++) {
    const name = `Vorlage ${n}`;
    if (!namedMailTemplateProblem({ ...draft, name }, named)) return name;
  }
}

/**
 * Vorlagen für Rechnungen, Angebote und Mahnungen in eigener Karte (#2501): je Art und Sprache die Vorgabe und weitere
 * Vorlagen mit eigenem Namen, etwa je Leistung mit eigenen Hinweisen. Beim Versand wählt man unter ihnen. Speichert für
 * sich, ohne den Zugang.
 */
export function MailTemplatesCard({ data }: { data: Data }) {
  const s = data.settings;
  return (
    <section className="card" aria-labelledby="mail-templates-heading">
      <h2 id="mail-templates-heading">E-Mail-Vorlagen</h2>
      {s ? (
        <TemplatesForm stored={s} />
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Richte zuerst den E-Mail-Versand ein; dann lassen sich hier Betreff und Text der E-Mails zu Rechnungen, Angeboten und Mahnungen festlegen.
        </p>
      )}
    </section>
  );
}

function TemplatesForm({ stored }: { stored: NonNullable<Data["settings"]> }) {
  const router = useRouter();
  const save = useServerFn(saveMailTemplatesFn);
  const [templates, setTemplates] = useState<MailTemplates>(stored.templates ?? {});
  const [named, setNamed] = useState<MailNamedTemplate[]>(stored.namedTemplates ?? []);
  const [language, setLanguage] = useState<MailLanguage>("de");
  const [kind, setKind] = useState<MailTemplateKind>("rechnung");
  /** gewählte Vorlage: null die Vorgabe, sonst die Kennung einer benannten */
  const [selected, setSelected] = useState<string | null>(null);
  const choice = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const action = useAction();

  const kinds = (Object.keys(MAIL_TEMPLATE_KINDS) as MailTemplateKind[]).filter((k) =>
    (MAIL_TEMPLATE_KINDS[k].languages as readonly MailLanguage[]).includes(language),
  );
  const current = kinds.includes(kind) ? kind : "rechnung";
  const ownNamed = named.filter((t) => t.kind === current && t.language === language).sort((a, b) => a.name.localeCompare(b.name, "de"));
  const active = ownNamed.find((t) => t.id === selected) ?? null;
  // Die erste Vorlage mit falschem Namen; beim Speichern schaltet die Karte zu ihr um, damit der Fehler am Feld steht
  const invalid = named.find((t) => namedMailTemplateProblem(t, named));
  const { form, error, check } = useSubmitCheck({ name: invalid ? namedMailTemplateProblem(invalid, named) : null });

  const show = (t: { language: MailLanguage; kind: MailTemplateKind; id: string | null }) => {
    setLanguage(t.language);
    setKind(t.kind);
    setSelected(t.id);
  };

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (invalid && invalid.id !== active?.id) flushSync(() => show(invalid));
    if (!check()) return;
    void action.run(async () => {
      await save({ data: { templates, namedTemplates: named } });
      action.setNotice({ tone: "ok", text: "Vorlagen gespeichert." });
      await router.invalidate();
    });
  }

  function addNamed() {
    const draft = { id: crypto.randomUUID(), kind: current, language, subject: "", body: "" };
    flushSync(() => {
      setNamed((list) => [...list, { ...draft, name: freeName(list, draft) }]);
      setSelected(draft.id);
    });
    nameInput.current?.select();
  }

  function removeActive() {
    flushSync(() => {
      setNamed((list) => list.filter((t) => t.id !== active?.id));
      setSelected(null);
    });
    choice.current?.querySelectorAll<HTMLElement>("[role=combobox]")[1]?.focus();
  }

  const setActive = (patch: Partial<MailNamedTemplate>) => setNamed((list) => list.map((t) => (t.id === active?.id ? { ...t, ...patch } : t)));

  return (
    <form ref={form} className="stack" style={{ gap: 12 }} onSubmit={onSubmit} noValidate aria-label="E-Mail-Vorlagen">
      <TemplatesIntro />
      <Optionsfelder
        label="Sprache der Vorlage"
        options={(Object.keys(MAIL_LANGUAGES) as MailLanguage[]).map((l) => ({ value: l, label: MAIL_LANGUAGES[l] }))}
        value={language}
        onChange={(l) => show({ language: l, kind: current, id: null })}
      />
      <TemplateSelectors
        choice={choice}
        kinds={kinds}
        current={current}
        language={language}
        templates={templates}
        named={named}
        ownNamed={ownNamed}
        activeId={active?.id ?? null}
        onKind={(k) => show({ language, kind: k, id: null })}
        onSelect={setSelected}
      />
      {active ? (
        <NamedFields
          template={active}
          standard={resolveMailTemplate(templates, current, language)}
          onChange={setActive}
          error={active.id === invalid?.id ? error("name") : undefined}
          nameInput={nameInput}
        />
      ) : (
        <DefaultFields templates={templates} kind={current} language={language} onChange={setTemplates} />
      )}
      <TemplateActions
        activeName={active ? active.name.trim() || "Ohne Namen" : null}
        count={named.length}
        busy={action.busy}
        onAdd={addNamed}
        onRemove={removeActive}
      />
      <NoticeBanner notice={action.notice} />
    </form>
  );
}

/** Auswahl von Belegart und Vorlage (Vorgabe oder benannte Vorlage) */
function TemplateSelectors({
  choice,
  kinds,
  current,
  language,
  templates,
  named,
  ownNamed,
  activeId,
  onKind,
  onSelect,
}: {
  choice: React.RefObject<HTMLDivElement | null>;
  kinds: MailTemplateKind[];
  current: MailTemplateKind;
  language: MailLanguage;
  templates: MailTemplates;
  named: readonly MailNamedTemplate[];
  ownNamed: readonly MailNamedTemplate[];
  activeId: string | null;
  onKind: (kind: MailTemplateKind) => void;
  onSelect: (id: string | null) => void;
}) {
  return (
    <div className="form-row cols-2" ref={choice}>
      <Field label="Vorlage für">
        {(control) => (
          <Select
            {...control}
            value={current}
            options={kinds.map((k) => {
              const count = named.filter((t) => t.kind === k && t.language === language).length;
              const own = Boolean(templates[mailTemplateKey(k, language)]?.subject || templates[mailTemplateKey(k, language)]?.body);
              const description = [own ? "eigener Standard" : "", count ? `${count} weitere ${count === 1 ? "Vorlage" : "Vorlagen"}` : ""]
                .filter(Boolean)
                .join(" · ");
              return { value: k, label: MAIL_TEMPLATE_KINDS[k].label, ...(description ? { description } : {}) };
            })}
            onChange={(k) => onKind(k as MailTemplateKind)}
          />
        )}
      </Field>
      <Field label="Vorlage">
        {(control) => (
          <Select
            {...control}
            value={activeId ?? STANDARD}
            options={[{ value: STANDARD, label: MAIL_DEFAULT_CHOICE_NAME }, ...ownNamed.map((t) => ({ value: t.id, label: t.name.trim() || "Ohne Namen" }))]}
            onChange={(id) => onSelect(id === STANDARD ? null : id)}
          />
        )}
      </Field>
    </div>
  );
}

/** Knopfzeile; „Vorlage entfernen“ fragt vorher, denn mit dem Speichern ist die Vorlage weg (DESIGN.md, Reihenfolge der Knöpfe) */
function TemplateActions({
  activeName,
  count,
  busy,
  onAdd,
  onRemove,
}: {
  activeName: string | null;
  count: number;
  busy: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const [removing, setRemoving] = useState(false);
  return (
    <>
      {/* Bei der Höchstzahl steht die Grenze an der Stelle des Knopfs (DESIGN.md, Gesperrte Knöpfe) */}
      {count >= MAX_NAMED_MAIL_TEMPLATES && (
        <p className="small muted" style={{ margin: 0 }}>
          Höchstens {MAX_NAMED_MAIL_TEMPLATES} weitere Vorlagen.
        </p>
      )}
      {count < MAX_NAMED_MAIL_TEMPLATES && (
        <AddButton flush disabled={busy} onClick={onAdd}>
          Vorlage hinzufügen
        </AddButton>
      )}
      <div className="actions" style={{ flexWrap: "wrap" }}>
        {activeName !== null && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setRemoving(true)}>
            Vorlage entfernen
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Vorlagen speichern
        </button>
      </div>
      <ConfirmDialog
        open={removing && activeName !== null}
        title={`Vorlage „${activeName}“ entfernen?`}
        confirmLabel="Entfernen"
        danger
        onConfirm={onRemove}
        onClose={() => setRemoving(false)}
      >
        <p>Mit „Vorlagen speichern“ ist sie weg und steht beim Versand nicht mehr zur Wahl.</p>
      </ConfirmDialog>
    </>
  );
}

/** Zweck und Rückfall; die Platzhalter stehen am Feld */
function TemplatesIntro() {
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Betreff und Text der E-Mails je Art und Sprache des Belegs. „{MAIL_DEFAULT_CHOICE_NAME}“ ist der Vorschlag beim Versand; weitere Vorlagen, etwa je
      Leistung, wählst du beim Versand aus. Leer gilt die allgemeine Vorlage (etwa Rechnung für eine Abschlagsrechnung), sonst der Standardtext. Mahnungen gibt
      es nur auf Deutsch.
    </p>
  );
}

/** Die Vorgabe der Art: leer heißt, die allgemeine Vorlage bzw. der Standardtext gilt */
function DefaultFields({
  templates,
  kind,
  language,
  onChange,
}: {
  templates: MailTemplates;
  kind: MailTemplateKind;
  language: MailLanguage;
  onChange: (templates: MailTemplates) => void;
}) {
  const key = mailTemplateKey(kind, language);
  const value = templates[key] ?? { subject: "", body: "" };
  const set = (field: "subject" | "body", text: string) => onChange({ ...templates, [key]: { ...value, [field]: text } });
  const fallback = (field: "subject" | "body") => mailTemplateFallback(templates, kind, language, field);
  const hint = (field: "subject" | "body") => {
    const source = fallback(field).source;
    return source === "standard" ? "Leer: Standardtext" : `Leer: Vorlage ${MAIL_TEMPLATE_KINDS[source.kind].label.replace(" (allgemein)", "")}`;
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
function NamedFields({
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
