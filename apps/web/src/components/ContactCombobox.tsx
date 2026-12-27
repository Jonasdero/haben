import type { VatTerritory } from "@haben/core";
import { type ReactNode, useMemo, useState } from "react";
import { matchRanges } from "../lib/combobox.ts";
import { CONTACT_CHUNK, contactList } from "../lib/contact-picker.ts";
import { Combobox } from "./Combobox.tsx";
import type { SavedContact } from "./ContactForm.tsx";
import type { FieldControlProps } from "./Field.tsx";
import { EditContactDialog } from "./EditContactDialog.tsx";
import { FieldIcon } from "./FieldEnd.tsx";
import type { OptionAction } from "./OptionList.tsx";
import { useVertrieb } from "../lib/use-rolle.tsx";

export interface ContactChoice {
  id: string;
  name: string;
  ort: string;
  /** Kundennummer, bei Lieferanten die Lieferantennummer */
  nummer: string | null;
  isCustomer: boolean;
  isSupplier: boolean;
  ustId: string;
  language?: "de" | "en" | undefined;
  /** Land samt Sondergebiet, nur in Formularen, die nach Privatkunden im EU-Ausland fragen (#3656) */
  land?: string | undefined;
  plz?: string | undefined;
  vatTerritory?: VatTerritory | null | undefined;
  /** Zuletzt in der Rolle verwendet (ISO-Zeitpunkt), für „Zuletzt verwendet“; null = nie */
  lastUsed: string | null;
}

/** Ein gerade im Dialog angelegter Kontakt als Eintrag der Auswahl; er steht erst nach dem Neuladen in der Liste, dann ganz oben unter „Zuletzt verwendet“ */
export const savedAsChoice = (saved: SavedContact): ContactChoice => ({
  id: saved.id,
  name: saved.name,
  ort: saved.ort ?? "",
  nummer: null,
  ustId: saved.ustId ?? "",
  language: saved.language,
  land: saved.land,
  plz: saved.plz,
  vatTerritory: saved.vatTerritory,
  isCustomer: saved.isCustomer ?? true,
  isSupplier: saved.isSupplier ?? false,
  lastUsed: new Date().toISOString(),
});

export type ContactRole = "kunde" | "lieferant";

/**
 * Einen im Dialog „Kontakt bearbeiten“ gespeicherten Kontakt in eine Liste übernehmen, die ein Formular selbst hält (die
 * Fremdrechnung lädt ihre Kunden einmal); die übrigen Einträge bleiben dieselben Objekte. Die Nummer ist die der Rolle.
 */
export function replaceContactChoice(list: readonly ContactChoice[], saved: SavedContact, rolle: ContactRole): ContactChoice[] {
  return list.map((c) =>
    c.id === saved.id
      ? {
          ...c,
          name: saved.name,
          ort: saved.ort ?? "",
          ustId: saved.ustId ?? "",
          language: saved.language ?? c.language,
          land: saved.land,
          plz: saved.plz,
          vatTerritory: saved.vatTerritory,
          nummer: (rolle === "kunde" ? saved.kundennummer : saved.lieferantennummer) || null,
          isCustomer: saved.isCustomer ?? c.isCustomer,
          isSupplier: saved.isSupplier ?? c.isSupplier,
        }
      : c,
  );
}

/** Was sich je Rolle unterscheidet: Platzhalter, Beschriftung der Aktion zum Anlegen und der Satz ohne Treffer */
const ROLE_TEXT: Record<ContactRole, { placeholder: string; createNamed: (name: string) => string; createEmpty: string; noHits: string }> = {
  kunde: {
    placeholder: "Name, Kundennummer oder Ort",
    createNamed: (name) => `„${name}“ als neuen Kunden anlegen`,
    createEmpty: "Neuen Kunden anlegen",
    noHits: "Kein Kunde passt.",
  },
  lieferant: {
    placeholder: "Name, Lieferantennummer, Ort oder USt-IdNr.",
    createNamed: (name) => `„${name}“ als neuen Lieferanten anlegen`,
    createEmpty: "Neuen Lieferanten anlegen",
    noHits: "Kein Lieferant passt.",
  },
};

const inRole = (c: ContactChoice, rolle: ContactRole) => (rolle === "kunde" ? c.isCustomer : c.isSupplier);

const contactText = (c: ContactChoice) => `${c.name}${c.ort ? ` · ${c.ort}` : ""}`;

/** Der Name mit den Stellen, die zur Suche passen, als <mark> */
function highlight(name: string, searchText: string): ReactNode {
  const ranges = matchRanges(name, searchText);
  if (ranges.length === 0) return name;
  const parts: ReactNode[] = [];
  let from = 0;
  for (const [start, end] of ranges) {
    parts.push(name.slice(from, start), <mark key={start}>{name.slice(start, end)}</mark>);
    from = end;
  }
  parts.push(name.slice(from));
  return parts;
}

/** Die Aktion in der Fußzeile der Liste, die den Kontakt neu anlegt */
function createAction(rolle: ContactRole, typed: string, run: () => void): OptionAction {
  const text = ROLE_TEXT[rolle];
  return { key: "create", icon: "plus", label: typed ? text.createNamed(typed) : text.createEmpty, run };
}

/**
 * Kontakt suchen und wählen: der Kunde im Rechnungs- und Angebotsentwurf, der Lieferant am Beleg und im Dauerbeleg,
 * suchbar nach Name, Nummer und Ort. Zur Auswahl stehen die Kontakte der Rolle (Kunde oder Lieferant); ein
 * schon gewählter Kontakt bleibt sichtbar. Wer die Eingabe stehen lässt, ohne zu wählen, behält den bisherigen
 * Kontakt; ein geleertes Feld nimmt ihn weg (onChoose mit leerer id).
 *
 * Das leere Feld zeigt „Zuletzt verwendet“ und darunter alle Kontakte der Rolle von A bis Z, nach einer Suche alle Treffer
 * mit dem Gesuchten im Namen hervorgehoben (`contactList`); die Liste zeichnet stückweise. Neu anlegen steht als Aktion
 * in der Fußzeile, ohne onCreate fehlt sie. Mit gewähltem Kontakt steht im Feld ein Stift, der ihn im Dialog bearbeitet;
 * `icons` kommen davor.
 */
export function ContactCombobox({
  contacts,
  contactId,
  rolle,
  disabled = false,
  required = false,
  placeholder,
  onChoose,
  onCreate,
  freitext,
  icons = [],
  onContactSaved,
  storedName,
  ...control
}: FieldControlProps & {
  contacts: ContactChoice[];
  contactId: string;
  rolle: ContactRole;
  disabled?: boolean;
  required?: boolean;
  /** Statt des Platzhalters der Rolle, etwa „Für alle Kunden“ bei einer Auswahl, die leer bleiben darf */
  placeholder?: string;
  onChoose: (contactId: string) => void;
  /** Dialog für den neuen Kontakt, mit dem getippten Namen */
  onCreate?: (name: string) => void;
  freitext?: { value: string; onInput: (text: string) => void };
  /** Weitere Symbolknöpfe im Feld (`FieldIcon`), vor dem Stift */
  icons?: ReactNode[];
  /** Ein Kontakt wurde über den Stift geändert; für Formulare, die ihre Kontakte selbst halten (`replaceContactChoice`) */
  onContactSaved?: (saved: SavedContact) => void;
  /**
   * Name des gewählten Kontakts, wie ihn der Beleg gespeichert hat: steht im Feld, wenn der Kontakt nicht (mehr) in der
   * Auswahl ist, etwa archiviert; ohne Stift und ohne ihn erneut anzubieten
   */
  storedName?: string;
}) {
  const text = ROLE_TEXT[rolle];
  /** Was gerade getippt ist; null = es steht der gewählte Kontakt im Feld */
  const [query, setQuery] = useState<string | null>(null);
  /** Kontakt im Dialog „Kontakt bearbeiten“; null = zu */
  const [editing, setEditing] = useState<string | null>(null);
  // Kontakte legt „vertrieb“ weder an noch ändert es sie (#607)
  const vertrieb = useVertrieb();
  /** Der Kontakt für den Dialog lädt noch */
  const [loading, setLoading] = useState(false);
  const choosable = useMemo(() => contacts.filter((c) => inRole(c, rolle) || c.id === contactId), [contacts, rolle, contactId]);
  const chosen = contacts.find((c) => c.id === contactId);
  const typed = (freitext ? freitext.value : query)?.trim() ?? "";
  /** Bei Lieferanten hilft die USt-IdNr. bei der Wahl: Sie steht in der zweiten Zeile und ist durchsuchbar */
  const ustIdOf = (c: ContactChoice) => (rolle === "lieferant" ? c.ustId : "");

  function choose(next: string) {
    setQuery(null);
    // Ein noch ladender Dialog gehörte zum bisherigen Kontakt
    setEditing(null);
    // Derselbe Kontakt noch einmal: nichts ändern, sonst setzte das Format, Sprache und Skonto zurück
    if (next !== contactId) onChoose(next);
  }

  const searchText = freitext ? freitext.value : (query ?? "");
  // Einmal je Eingabe sortiert und gesucht, nicht bei jeder Pfeiltaste: Die Liste kann Tausende Kontakte haben
  const list = useMemo(
    () => contactList(choosable, searchText, (c) => [c.name, c.nummer, c.ort, rolle === "lieferant" ? c.ustId : ""], rolle),
    [choosable, searchText, rolle],
  );
  const create = (name: string) => {
    setQuery(null);
    onCreate?.(name);
  };
  const actions = onCreate && !vertrieb ? [createAction(rolle, typed, () => create(typed))] : [];
  // Der Stift braucht einen gewählten Kontakt; solange getippt wird, gilt der noch nicht (DESIGN.md, Symbole im Feld)
  const pencil = chosen && !disabled && !vertrieb && (freitext || query === null) && (
    <FieldIcon key="edit" label={`${chosen.name} bearbeiten`} icon="pencil" busy={loading} onClick={() => setEditing(chosen.id)} />
  );

  return (
    <>
      <Combobox
        {...control}
        commitOnTab
        freeText={Boolean(freitext)}
        value={freitext ? freitext.value : (query ?? (chosen ? contactText(chosen) : contactId ? (storedName ?? "") : ""))}
        onInput={(input) => {
          // Wer tippt, will den Kontakt nicht mehr bearbeiten: ein noch ladender Dialog öffnet nicht mehr
          setEditing(null);
          if (freitext) freitext.onInput(input);
          else setQuery(input);
        }}
        search={() => list}
        describe={(c) => ({
          key: c.id,
          label: c.name,
          meta: [c.nummer, c.ort, ustIdOf(c)].filter(Boolean).join(" · "),
          selected: c.id === contactId,
        })}
        renderLabel={(item) =>
          searchText.trim() === "" ? undefined : (
            <>
              <span>{highlight(item.label, searchText)}</span>
              {item.meta && <span className="combobox-meta">{item.meta}</span>}
            </>
          )
        }
        onPick={(c) => choose(c.id)}
        actions={actions}
        // Ohne Kontakte und ohne Suche passt „Kein Kunde passt.“ nicht; dann steht nur das Anlegen da
        noHits={searchText.trim() !== "" || actions.length === 0 ? text.noHits : null}
        chunk={CONTACT_CHUNK}
        placeholder={placeholder ?? text.placeholder}
        disabled={disabled}
        required={required}
        icons={pencil ? [...icons, pencil] : icons}
        onBlur={() => {
          if (freitext || query === null) return;
          if (typed === "") choose("");
          else setQuery(null);
        }}
      />
      <EditContactDialog contactId={editing} onLoading={setLoading} onSaved={onContactSaved} onClose={() => setEditing(null)} />
    </>
  );
}
