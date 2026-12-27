import { BELEG_PLATZHALTER, DUNNING_LEVELS } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { SERIE_ZEITRAUM } from "../../../components/beleg-platzhalter-werte.ts";
import { ContactCombobox, type ContactChoice } from "../../../components/ContactCombobox.tsx";
import { Field } from "../../../components/Field.tsx";
import { FormattedTextarea } from "../../../components/FormattedTextarea.tsx";
import { type MarkenprofilOption, MarkenprofilWahl } from "../../../components/MarkenprofilWahl.tsx";
import { PlaceholderField } from "../../../components/PlaceholderField.tsx";
import { nachPruefung } from "../../../lib/felder-pruefen.ts";
import { errorMessage } from "../../../lib/format.ts";
import { placeholderGroups } from "../../../lib/placeholders.ts";
import type { Notice } from "../../../lib/use-action.ts";
import { type getTextBlocks, saveTextBlock } from "../../../server/functions/text-blocks.ts";

export type Block = Awaited<ReturnType<typeof getTextBlocks>>["blocks"][number];

/** Ein Baustein kann in jeden Beleg: alle Platzhalter von Rechnung und Angebot, dazu die wiederkehrender Rechnungen */
const PLACEHOLDERS = [...placeholderGroups(BELEG_PLATZHALTER), SERIE_ZEITRAUM];
/** Belegarten für „Standard für“ (#1494), die Mahnung je Stufe (#1678), wie text_blocks.standard_fuer */
export const STANDARD_LABEL = {
  rechnung: "Rechnungen",
  angebot: "Angebote",
  auftragsbestaetigung: "Auftragsbestätigungen",
  lieferschein: "Lieferscheine",
  mahnstufe_1: `Mahnungen: ${DUNNING_LEVELS[1].label}`,
  mahnstufe_2: `Mahnungen: ${DUNNING_LEVELS[2].label}`,
  mahnstufe_3: `Mahnungen: ${DUNNING_LEVELS[3].label}`,
} as const;
const STANDARD_WERTE = Object.keys(STANDARD_LABEL) as (keyof typeof STANDARD_LABEL)[];

/** Baustein anlegen oder bearbeiten */
export function TextBlockForm({
  block,
  contacts,
  markenprofile,
  onDone,
}: {
  block: Block | null;
  contacts: ContactChoice[];
  markenprofile: MarkenprofilOption[];
  onDone: (notice: Notice) => void;
}) {
  const router = useRouter();
  const save = useServerFn(saveTextBlock);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Kunde, für den der Baustein gilt; leer = für alle Kunden */
  const [contactId, setContactId] = useState(block?.contactId ?? "");
  const [standardFuer, setStandardFuer] = useState(block?.standardFuer ?? null);
  /** Markenprofil (#245), für dessen Belege der Standard gilt; null = für alle Marken */
  const [profil, setProfil] = useState(block?.letterheadProfileId ?? null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await save({
        data: {
          id: block?.id ?? null,
          block: {
            name: value("name"),
            kind: value("kind") === "fuss" ? "fuss" : "kopf",
            text: value("text"),
            contactId: contactId || null,
            standardFuer,
            letterheadProfileId: standardFuer && profil,
          },
        },
      });
      await router.invalidate();
      onDone({ tone: "ok", text: block ? "Textbaustein gespeichert." : "Textbaustein angelegt." });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const title = block ? "Textbaustein bearbeiten" : "Neuer Textbaustein";
  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-label={title}>
      <h2 style={{ margin: 0, fontSize: 16 }}>{title}</h2>
      <div className="form-grid">
        <Field label="Bezeichnung" hint="Nur für die Auswahl, erscheint nicht auf dem Beleg.">
          {(control) => (
            <input
              {...control}
              name="name"
              defaultValue={block?.name ?? ""}
              maxLength={200}
              required
              autoFocus
              placeholder="z. B. Rahmenvertrag Projekt Phoenix"
            />
          )}
        </Field>
        <Field label="Art">
          {(control) => (
            <select {...control} name="kind" defaultValue={block?.kind ?? "kopf"}>
              <option value="kopf">Kopftext (Einleitung über den Positionen)</option>
              <option value="fuss">Fußtext (Hinweis unter den Summen)</option>
            </select>
          )}
        </Field>
        <PlaceholderField
          label="Text"
          placeholders={PLACEHOLDERS}
          hint="In Rechnung und Angebot siehst du die Werte in der Vorschau. In Mahnungen gelten {ansprechpartner} und {kundennummer}, in wiederkehrenden Rechnungen gibt es zusätzliche Platzhalter."
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => <FormattedTextarea {...control} name="text" rows={5} defaultValue={block?.text ?? ""} maxLength={2000} required />}
        </PlaceholderField>
        <Field label="Kunde (optional)" hint="Bei Belegen an diesen Kunden steht der Baustein in der Auswahl oben." style={{ gridColumn: "1 / -1" }}>
          {(control) => (
            <ContactCombobox {...control} rolle="kunde" contacts={contacts} contactId={contactId} placeholder="Für alle Kunden" onChoose={setContactId} />
          )}
        </Field>
        <Field
          label="Standard für"
          hint="Füllt neue Belege dieser Art vor: ein Kopftext die Einleitung, ein Fußtext den Hinweis (bei der Mahnung den Schlusstext, je Stufe eigens; beim Lieferschein nur ein Fußtext). Ein neuer Standard löst den bisherigen derselben Art ab; ein Standard gilt für alle Kunden."
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <select {...control} value={standardFuer ?? ""} onChange={(e) => setStandardFuer(STANDARD_WERTE.find((w) => w === e.target.value) ?? null)}>
              <option value="">Kein Standard</option>
              {STANDARD_WERTE.map((w) => (
                <option key={w} value={w}>
                  {STANDARD_LABEL[w]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {standardFuer && (markenprofile.length > 1 || profil) && (
          <MarkenprofilWahl
            profile={markenprofile}
            value={profil}
            onChange={setProfil}
            hint="Ein Standard für ein Markenprofil geht dem für alle Marken vor. Abgelöst wird nur der bisherige derselben Marke."
            style={{ gridColumn: "1 / -1" }}
          />
        )}
      </div>
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={() => onDone(null)}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {block ? "Speichern" : "Anlegen"}
        </button>
      </div>
    </form>
  );
}
