import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  DEFAULT_DESIGN,
  eingebautesLayout,
  LETTERHEAD_FONTS,
  type LayoutDocumentType,
  layoutLogo,
  layoutOptionen,
  layoutVorgaben,
  type LayoutVorgaben,
  type LetterheadFont,
  type LetterheadDesign,
  type LetterheadDesignInput,
  type LogoPosition,
  type LogoSize,
} from "@haben/core";
import { fontFamilyOf, fontGroups, fontOfItem, isLetterheadFontChoice } from "../lib/letterhead-font.ts";
import { useAction } from "../lib/use-action.ts";
import { useLoadedState } from "../lib/use-loaded-state.ts";
import { useMarkenprofil } from "./markenprofil-kontext.ts";
import { saveLetterheadDesign } from "../server/functions/logo.ts";
import { AccentField } from "./AccentField.tsx";
import { Select } from "./Select.tsx";
import { Field } from "./Field.tsx";
import { layoutHint, LayoutHintText, layoutHintId, type LayoutHints } from "./LayoutHint.tsx";
import { LogoUpload } from "./LogoUpload.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Segmented } from "./Segmented.tsx";
import { LayoutOptionFields } from "./LayoutOptionFields.tsx";
import { FieldGroup } from "./FieldGroup.tsx";
import { RandFelder, useRaenderPruefung } from "./RandFelder.tsx";

/** Ungespeicherte Änderungen an der Gestaltung: Die Vorschau zeigt sie sofort, gespeichert wird erst auf Zuruf */
export function useDesignDraft(initial: LetterheadDesign = DEFAULT_DESIGN) {
  const [saved, setSaved] = useLoadedState(initial);
  const [changes, setChanges] = useState<LetterheadDesignInput>({});
  const [preview, setPreview] = useState<LetterheadDesignInput | null>(null);
  const design = { ...saved, ...changes };
  return {
    design,
    changes,
    /** Was das Blatt zeigt: die Änderungen und darüber die Probe; gespeichert werden nur die Änderungen */
    sheetInput: preview ? { ...changes, ...preview } : changes,
    preview,
    setPreview,
    dirty: (Object.keys(changes) as (keyof LetterheadDesignInput)[]).some((key) => changes[key] !== saved[key]),
    set: (input: LetterheadDesignInput) => setChanges((current) => ({ ...current, ...input })),
    discard: () => {
      setChanges({});
      setPreview(null);
    },
    /** Nach dem Speichern: Der Editor lädt nicht neu, damit getippte Eingaben im Formular bleiben. Was sich seit dem Klick geändert hat, bleibt ungespeichert stehen */
    commit: (sent: LetterheadDesignInput) => {
      setSaved((current) => ({ ...current, ...sent }));
      setChanges(
        (current) =>
          Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== sent[key as keyof LetterheadDesignInput])) as LetterheadDesignInput,
      );
    },
  };
}

export type DesignDraft = ReturnType<typeof useDesignDraft>;

/**
 * Revision des Blatts: das Logo und die Gestaltung samt Probe. Nach dem Speichern sind die Änderungen leer wie vor der
 * ersten, das Blatt muss trotzdem neu gesetzt werden und darf kein gemerktes von vorher zeigen. Wird die geprobte Schrift
 * gewählt, bleibt der Stand derselbe, und das Blatt der Probe gilt weiter
 */
export const sheetRevision = (logo: string | null, draft: DesignDraft): string => JSON.stringify([logo, { ...draft.design, ...draft.preview }]);

/** Über dem Blatt, solange es eine Schrift nur zur Probe zeigt: Das Feld nennt weiter die gewählte, am Handy ist es verdeckt */
export function FontPreviewNote({ draft }: { draft: DesignDraft }) {
  const font = draft.preview?.font;
  if (!font || font === draft.design.font) return null;
  return (
    <p className="sheet-preview-note" role="status">
      Probe: {font === "layout" ? "Schrift des Layouts" : LETTERHEAD_FONTS[font].name}. Klick oder Enter übernimmt, Esc nimmt zurück.
    </p>
  );
}

const LOGO_SIZE_OPTIONS: { value: LogoSize; label: string; name: string }[] = [
  { value: "s", label: "S", name: "Klein" },
  { value: "m", label: "M", name: "Mittel" },
  { value: "l", label: "L", name: "Groß" },
];

const LOGO_POSITION_OPTIONS: { value: LogoPosition; label: string; name: string }[] = [
  { value: "links", label: "Links", name: "Links" },
  { value: "mitte", label: "Mitte", name: "Mitte" },
  { value: "rechts", label: "Rechts", name: "Rechts" },
];

const SWITCHES = [
  { key: "foldMarks", label: "Falz- und Lochmarken" },
  { key: "giroCode", label: "GiroCode" },
  { key: "paymentLink", label: "Zahlungslink" },
  { key: "customerNumber", label: "Kundennummer" },
  { key: "itemNumber", label: "Artikelnummer", positions: true },
  { key: "vatColumn", label: "Spalte USt je Position", positions: true },
] as const;

/** Ziffern und Eurozeichen, wie sie auf dem Beleg stehen; nur zum Ansehen, kein Teil des Namens */
const FONT_SAMPLE = "Rechnung 1.234,56 €";

/** Eintrag der Liste „Schrift“: Name und Probezeile in der Schrift; die Probezeile gehört nicht zum Namen */
function FontItem({ label, font }: { label: string; font: LetterheadFont }) {
  return (
    <span className="letterhead-font" style={{ fontFamily: fontFamilyOf(font) }}>
      <span className="letterhead-font-name">{label}</span>
      <span className="letterhead-font-sample" aria-hidden="true">
        {FONT_SAMPLE}
      </span>
    </span>
  );
}

/** Logo und Schalter; gleich im Panel der Vorschau und in den Einstellungen */
export function DesignOptionFields({
  design,
  onChange,
  vatRates = 0,
  positions = true,
  logoUpload,
  hints,
  vorgaben,
  logoStellen,
  onPreview,
}: {
  design: LetterheadDesign;
  onChange: (input: LetterheadDesignInput) => void;
  /** Probe aus der Liste „Schrift“ (Maus oder Pfeiltasten), null = wieder das Gewählte; nur wo ein Blatt daneben steht */
  onPreview?: ((input: LetterheadDesignInput | null) => void) | undefined;
  /** Steuersätze des geöffneten Belegs; in den Einstellungen gibt es keinen */
  vatRates?: number;
  /** Ohne Positionen (Mahnung) fehlen die Schalter, die nur auf Positionen wirken */
  positions?: boolean;
  /** Das Hochladen; deaktiviert es selbst, wenn layoutHint(hints, "logo") aus ist, der Hinweis steht hier */
  logoUpload: ReactNode;
  /** Nur in den Einstellungen: Einstellungen, die ein zugeordnetes eigenes Layout nicht verwendet */
  hints?: LayoutHints | undefined;
  /** Vorgaben des eingebauten Layouts, wo eines feststeht (Vorschau); nennt die Schrift bei „Wie im Layout“ */
  vorgaben?: LayoutVorgaben | undefined;
  /** Stellen, die das eingebaute Layout erlaubt; die anderen sind aus */
  logoStellen?: readonly LogoPosition[] | undefined;
}) {
  const hint = (option: string) => layoutHint(hints, option);
  // Hängt die Liste mit einer Probe aus, ohne zuzuklappen (Layout gewechselt, Spalte geschlossen), gilt wieder das Gewählte
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  useEffect(() => () => onPreviewRef.current?.(null), []);
  const stellenAus = LOGO_POSITION_OPTIONS.map((option) => option.value).filter(
    (stelle) => (stelle === "mitte" && hint("logoMitte")?.aus) || (logoStellen && !logoStellen.includes(stelle)),
  );
  return (
    <>
      <section>
        <h3>Schrift</h3>
        <Field label="Schrift" hideLabel hint={hint("font")?.text}>
          {(control) => (
            <Select
              {...control}
              value={design.font}
              disabled={hint("font")?.aus}
              groups={fontGroups(vorgaben?.font)}
              renderLabel={(item) => {
                // „Wie im Layout“ und das geschlossene Feld bleiben in der Schrift der Oberfläche
                const font = fontOfItem(item.key);
                return font ? FontItem({ label: item.label, font }) : undefined;
              }}
              // Offen zum Vergleichen nur neben dem Blatt; in den Einstellungen steht keine Vorschau daneben
              keepOpen={onPreview !== undefined}
              onPreview={onPreview && ((value) => onPreview(value !== null && isLetterheadFontChoice(value) ? { font: value } : null))}
              onChange={(value) => isLetterheadFontChoice(value) && onChange({ font: value })}
            />
          )}
        </Field>
      </section>
      <section>
        <h3>Logo</h3>
        {logoUpload}
        <LayoutHintText option="logo" hint={hint("logo")} />
        <div className="design-logo-row">
          <FieldGroup label="Größe">
            <Segmented
              label="Größe des Logos"
              options={LOGO_SIZE_OPTIONS}
              value={design.logoSize}
              onChange={(logoSize) => onChange({ logoSize })}
              disabled={hint("logoSize")?.aus}
              describedBy={layoutHintId("logoSize", hint("logoSize"))}
            />
          </FieldGroup>
          <FieldGroup label="Stelle">
            <Segmented
              label="Stelle des Logos"
              options={LOGO_POSITION_OPTIONS}
              value={design.logoPosition}
              onChange={(logoPosition) => onChange({ logoPosition })}
              disabled={hint("logoPosition")?.aus}
              disabledValues={stellenAus}
              describedBy={
                [layoutHintId("logoPosition", hint("logoPosition")), layoutHintId("logoMitte", hint("logoMitte"))].filter(Boolean).join(" ") || undefined
              }
            />
          </FieldGroup>
        </div>
        <LayoutHintText option="logoSize" hint={hint("logoSize")} />
        <LayoutHintText option="logoPosition" hint={hint("logoPosition")} />
        <LayoutHintText option="logoMitte" hint={hint("logoMitte")} />
      </section>
      <section>
        <h3>Auf dem Blatt</h3>
        <div>
          {SWITCHES.filter((entry) => positions || !("positions" in entry)).map(({ key, label }) => {
            const entry = hint(key);
            const box = (
              <label key={key} className="checkbox">
                <input
                  type="checkbox"
                  checked={design[key]}
                  disabled={entry?.aus}
                  aria-describedby={layoutHintId(key, entry)}
                  onChange={(event) => onChange({ [key]: event.target.checked })}
                />
                {label}
              </label>
            );
            // Hinweis außerhalb des Labels, sonst zählte er zum Namen (DESIGN.md)
            return entry ? (
              <div key={key} className="checkbox-hinted">
                {box}
                <LayoutHintText option={key} hint={entry} />
              </div>
            ) : (
              box
            );
          })}
        </div>
        {!design.vatColumn && vatRates > 1 && (
          <div className="banner banner-info" role="status">
            Dieser Beleg hat mehrere Steuersätze, deshalb bleibt die Spalte USt stehen.
          </div>
        )}
        <p className="small muted">
          {positions && "Bei mehreren Steuersätzen bleibt die Spalte USt stehen. "}Pflichtangaben und Summen lassen sich hier nicht ausblenden.
        </p>
      </section>
    </>
  );
}

/** Spalte neben dem Blatt: Gestaltung ändern und im Blatt sehen, ohne das Formular zu verlassen */
export function DesignPanel({
  draft,
  vatRates,
  positions = true,
  logo,
  background,
  onLogoChanged,
  layoutType,
}: {
  draft: DesignDraft;
  vatRates: number;
  /** Belegart der Vorschau; ihr Layout bestimmt Optionen, Vorgaben und erlaubte Stellen des Logos */
  layoutType: LayoutDocumentType;
  /** Ohne Positionen (Mahnung) fehlen Artikelnummer und Spalte USt */
  positions?: boolean;
  logo: string | null;
  /** SHA-256 des Briefpapiers; null = keins, dann fehlen seine Ränder */
  background: string | null;
  onLogoChanged: (sha256: string | null) => void;
}) {
  const save = useServerFn(saveLetterheadDesign);
  const profil = useMarkenprofil();
  const { busy, notice, setNotice, run } = useAction();
  const raender = useRaenderPruefung(draft.design, background);

  const onSave = () => {
    if (!raender.check()) return setNotice(null);
    void run(async () => {
      const sent = draft.changes;
      await save({ data: { ...sent, profil } });
      draft.commit(sent);
    }, "Gespeichert. Gilt für alles, was ab jetzt erzeugt wird.");
  };

  const ref = draft.design.layouts[layoutType];
  const layout = ref.kind === "eingebaut" ? eingebautesLayout(ref.id) : undefined;
  const optionen = layout ? layoutOptionen(layout, draft.design.layoutOptions[layout.id]) : {};
  const vorgaben = layout ? layoutVorgaben(layout, optionen) : undefined;

  return (
    <aside ref={raender.form} className="design-panel" aria-label="Gestaltung">
      <div className="design-panel-body">
        <section className="layout-options">
          <h3>Layout: {layout ? layout.name : "eigenes"}</h3>
          <p className="small muted">Ändern unter Einstellungen › Beleggestaltung</p>
          {layout && <LayoutOptionFields layoutId={layout.id} design={draft.design} onChange={(layoutOptions) => draft.set({ layoutOptions })} />}
        </section>
        <AccentField accent={draft.design.accent} fromLayout={draft.design.accentFromLayout} layoutAccent={vorgaben?.accent} onChange={draft.set} />
        <DesignOptionFields
          vorgaben={vorgaben}
          logoStellen={layout ? layoutLogo(layout, optionen) : undefined}
          design={draft.design}
          onChange={draft.set}
          onPreview={draft.setPreview}
          vatRates={vatRates}
          positions={positions}
          logoUpload={<LogoUpload sha256={logo} onChanged={onLogoChanged} />}
        />
        {background && (
          <section>
            <h3>Briefpapier</h3>
            <RandFelder design={draft.design} onChange={draft.set} error={raender.error} disabled={busy} art={layoutType} />
          </section>
        )}
      </div>
      <div className="design-panel-foot">
        <p className="small muted">
          Gilt für alles, was ab jetzt erzeugt wird, auch für offene Entwürfe; ohne Speichern ist es nur eine Vorschau. Festgeschriebene PDFs bleiben
          unverändert.
          {draft.dirty && " Beim Schließen der Vorschau gehen ungespeicherte Änderungen verloren."}
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy || !draft.dirty} onClick={draft.discard}>
            Verwerfen
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !draft.dirty} onClick={onSave}>
            Gestaltung speichern
          </button>
        </div>
      </div>
    </aside>
  );
}
