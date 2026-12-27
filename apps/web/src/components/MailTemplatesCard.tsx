import {
  MAIL_DEFAULT_CHOICE_NAME,
  MAIL_LANGUAGES,
  MAIL_TEMPLATE_KINDS,
  MAX_NAMED_MAIL_TEMPLATES,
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
import { hatVorlagen } from "../lib/marken-versand.ts";
import { useAction } from "../lib/use-action.ts";
import { useJeMarke } from "../lib/use-je-marke.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { saveMailTemplatesFn, type getMailSettings } from "../server/functions/mail.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Optionsfelder } from "./Optionsfelder.tsx";
import { DefaultFields, NamedFields } from "./MailTemplateFields.tsx";
import { type MarkenprofilOption, MarkenprofilWahl } from "./MarkenprofilWahl.tsx";
import { Select } from "./Select.tsx";
import { AddButton } from "./AddButton.tsx";

type Data = Awaited<ReturnType<typeof getMailSettings>>;
type Markenprofil = MarkenprofilOption & { mailTemplates: MailTemplates };

/** Wert der Vorgabe in der Auswahl „Vorlage“; die benannten haben ihre Kennung */
const STANDARD = "standard";

const SPRACHEN = (Object.keys(MAIL_LANGUAGES) as MailLanguage[]).map((l) => ({ value: l, label: MAIL_LANGUAGES[l] }));

/** Belegarten mit Vorlagen in dieser Sprache */
const artenFuer = (language: MailLanguage) =>
  (Object.keys(MAIL_TEMPLATE_KINDS) as MailTemplateKind[]).filter((k) => (MAIL_TEMPLATE_KINDS[k].languages as readonly MailLanguage[]).includes(language));

/** Erster freier Vorschlag „Vorlage 1“, „Vorlage 2“ … für Art und Sprache */
function freeName(named: readonly MailNamedTemplate[], draft: Omit<MailNamedTemplate, "name">): string {
  for (let n = 1; ; n++) {
    const name = `Vorlage ${n}`;
    if (!namedMailTemplateProblem({ ...draft, name }, named)) return name;
  }
}

/**
 * Vorlagen für Rechnungen, Angebote und Mahnungen in eigener Karte (#2501): je Art und Sprache die Vorgabe und weitere
 * Vorlagen mit eigenem Namen, etwa je Leistung mit eigenen Hinweisen. Beim Versand wählt man unter ihnen. Ein Markenprofil
 * (#245) kann eigene Vorgaben haben. Speichert für sich, ohne den Zugang.
 */
export function MailTemplatesCard({ data, markenprofile }: { data: Data; markenprofile: Markenprofil[] }) {
  const s = data.settings;
  return (
    <section className="card" aria-labelledby="mail-templates-heading">
      <h2 id="mail-templates-heading">E-Mail-Vorlagen</h2>
      {s ? (
        <TemplatesForm stored={s} markenprofile={markenprofile} />
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Richte zuerst den E-Mail-Versand ein; dann lassen sich hier Betreff und Text der E-Mails zu Rechnungen, Angeboten und Mahnungen festlegen.
        </p>
      )}
    </section>
  );
}

/** Was gerade offen ist: Sprache, Belegart und Vorlage; `nurVorgabe` lässt die benannten weg */
function useVorlagenAuswahl(named: readonly MailNamedTemplate[], nurVorgabe: boolean) {
  const [language, setLanguage] = useState<MailLanguage>("de");
  const [kind, setKind] = useState<MailTemplateKind>("rechnung");
  /** gewählte Vorlage: null die Vorgabe, sonst die Kennung einer benannten */
  const [selected, setSelected] = useState<string | null>(null);
  const kinds = artenFuer(language);
  const current = kinds.includes(kind) ? kind : "rechnung";
  const ownNamed = named.filter((t) => t.kind === current && t.language === language).sort((a, b) => a.name.localeCompare(b.name, "de"));
  const active = nurVorgabe ? null : (ownNamed.find((t) => t.id === selected) ?? null);
  const oeffnen = (l: MailLanguage, k: MailTemplateKind, id: string | null = null) => {
    setLanguage(l);
    setKind(k);
    setSelected(id);
  };
  return { language, kinds, current, ownNamed, active, oeffnen };
}

function TemplatesForm({ stored, markenprofile }: { stored: NonNullable<Data["settings"]>; markenprofile: Markenprofil[] }) {
  const router = useRouter();
  const save = useServerFn(saveMailTemplatesFn);
  const [templates, setTemplates] = useState<MailTemplates>(stored.templates ?? {});
  const [named, setNamed] = useState<MailNamedTemplate[]>(stored.namedTemplates ?? []);
  const marke = useJeMarke(markenprofile, (p) => p.mailTemplates, hatVorlagen);
  // Benannte Vorlagen gelten für alle Marken; beim Markenprofil gibt es nur die Vorgabe
  const { language, kinds, current, ownNamed, active, oeffnen } = useVorlagenAuswahl(named, marke.wert !== null);
  const choice = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const action = useAction();

  // Die erste Vorlage mit falschem Namen; beim Speichern schaltet die Karte zu ihr um, damit der Fehler am Feld steht
  const invalid = named.find((t) => namedMailTemplateProblem(t, named));
  const { form, error, check } = useSubmitCheck({ name: invalid ? namedMailTemplateProblem(invalid, named) : null });

  const show = (t: MailNamedTemplate) => {
    marke.setProfil(null);
    oeffnen(t.language, t.kind, t.id);
  };

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (invalid && invalid.id !== active?.id) flushSync(() => show(invalid));
    if (!check()) return;
    void action.run(async () => {
      await save({ data: { templates, namedTemplates: named, marken: marke.geaendert.map(({ id, wert }) => ({ id, templates: wert })) } });
      action.setNotice({ tone: "ok", text: "Vorlagen gespeichert." });
      await router.invalidate();
    });
  }

  function addNamed() {
    const draft = { id: crypto.randomUUID(), kind: current, language, subject: "", body: "" };
    flushSync(() => {
      setNamed((list) => [...list, { ...draft, name: freeName(list, draft) }]);
      oeffnen(language, current, draft.id);
    });
    nameInput.current?.select();
  }

  function removeActive() {
    flushSync(() => {
      setNamed((list) => list.filter((t) => t.id !== active?.id));
      oeffnen(language, current);
    });
    choice.current?.querySelectorAll<HTMLElement>("[role=combobox]")[1]?.focus();
  }

  const setActive = (patch: Partial<MailNamedTemplate>) => setNamed((list) => list.map((t) => (t.id === active?.id ? { ...t, ...patch } : t)));

  return (
    <form ref={form} className="stack" style={{ gap: 12 }} onSubmit={onSubmit} noValidate aria-label="E-Mail-Vorlagen">
      <TemplatesIntro marke={marke.wert !== null} />
      {marke.waehlbar && <VorlagenMarke profile={markenprofile} profil={marke.profil} onChange={marke.setProfil} />}
      <Optionsfelder label="Sprache der Vorlage" options={SPRACHEN} value={language} onChange={(l) => oeffnen(l, current)} />
      <TemplateSelectors
        choice={choice}
        kinds={kinds}
        current={current}
        language={language}
        templates={marke.wert ?? templates}
        named={marke.wert ? null : named}
        ownNamed={ownNamed}
        activeId={active?.id ?? null}
        onKind={(k) => oeffnen(language, k)}
        onSelect={(id) => oeffnen(language, current, id)}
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
        <DefaultFields
          key={marke.profil}
          templates={marke.wert ?? templates}
          firma={marke.wert ? templates : undefined}
          kind={current}
          language={language}
          onChange={marke.wert ? marke.setWert : setTemplates}
        />
      )}
      <TemplateActions
        nurVorgabe={marke.wert !== null}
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

/** Für welches Markenprofil (#245) die Vorlagen darunter gelten */
function VorlagenMarke({ profile, profil, onChange }: { profile: Markenprofil[]; profil: string | null; onChange: (profil: string | null) => void }) {
  return (
    <MarkenprofilWahl
      profile={profile}
      value={profil}
      onChange={onChange}
      hint={
        profil
          ? "Gilt nur für dieses Profil. Was leer bleibt, kommt aus den Vorlagen für alle Marken; dort legst du auch weitere Vorlagen mit eigenem Namen an."
          : "Gilt für jedes Profil ohne eigene Vorlage"
      }
      eigenes={(id) => (profile.some((p) => p.id === id && hatVorlagen(p)) ? "eigene Vorlagen" : undefined)}
    />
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
  /** null: Vorlagen eines Markenprofils, dort gibt es keine benannten */
  named: readonly MailNamedTemplate[] | null;
  ownNamed: readonly MailNamedTemplate[];
  activeId: string | null;
  onKind: (kind: MailTemplateKind) => void;
  onSelect: (id: string | null) => void;
}) {
  return (
    <div className={named ? "form-row cols-2" : undefined} ref={choice}>
      <Field label="Vorlage für">
        {(control) => (
          <Select
            {...control}
            value={current}
            options={kinds.map((k) => {
              const count = named?.filter((t) => t.kind === k && t.language === language).length;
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
      {named && (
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
      )}
    </div>
  );
}

/** Knopfzeile; „Vorlage entfernen“ fragt vorher, denn mit dem Speichern ist die Vorlage weg (DESIGN.md, Reihenfolge der Knöpfe) */
function TemplateActions({
  nurVorgabe,
  activeName,
  count,
  busy,
  onAdd,
  onRemove,
}: {
  /** Vorlagen eines Markenprofils: keine weiteren mit eigenem Namen */
  nurVorgabe: boolean;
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
      {!nurVorgabe && count >= MAX_NAMED_MAIL_TEMPLATES && (
        <p className="small muted" style={{ margin: 0 }}>
          Höchstens {MAX_NAMED_MAIL_TEMPLATES} weitere Vorlagen.
        </p>
      )}
      {!nurVorgabe && count < MAX_NAMED_MAIL_TEMPLATES && (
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

/** Zweck und Rückfall; die Platzhalter stehen am Feld. Beim Markenprofil nennt der Hinweis an der Auswahl den Rückfall */
function TemplatesIntro({ marke }: { marke: boolean }) {
  if (marke) {
    return (
      <p className="small muted" style={{ margin: 0 }}>
        Betreff und Text der E-Mails je Art und Sprache des Belegs. Mahnungen gibt es nur auf Deutsch.
      </p>
    );
  }
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Betreff und Text der E-Mails je Art und Sprache des Belegs. „{MAIL_DEFAULT_CHOICE_NAME}“ ist der Vorschlag beim Versand; weitere Vorlagen, etwa je
      Leistung, wählst du beim Versand aus. Leer gilt die allgemeine Vorlage (etwa Rechnung für eine Abschlagsrechnung), sonst der Standardtext. Mahnungen gibt
      es nur auf Deutsch.
    </p>
  );
}
