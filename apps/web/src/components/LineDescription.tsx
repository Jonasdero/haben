import { LINE_DETAIL_MAX } from "@haben/core";
import { FormattedTextarea } from "./FormattedTextarea.tsx";
import { Icon } from "./Icon.tsx";

// Beschreibung einer Position in Rechnung, Angebot und Vorlage einer wiederkehrenden Rechnung (#358, #2642): leer steht
// sie hinter „Beschreibung ergänzen“, mit Inhalt oder nach dem Klick als Feld

/** Mehrzeilige Beschreibung unter der Bezeichnung; `fokus` nur nach „Beschreibung ergänzen“, das Feld erscheint dann erst */
export function LineDescription({ nummer, value, fokus, onChange }: { nummer: string; value: string; fokus: boolean; onChange: (value: string) => void }) {
  return (
    <FormattedTextarea
      className="line-detail"
      rows={value ? Math.min(6, value.split("\n").length) : 1}
      placeholder={`Beschreibung zu Position ${nummer}`}
      aria-label={`Beschreibung zu Position ${nummer} (optional)`}
      value={value}
      maxLength={LINE_DETAIL_MAX}
      autoFocus={fokus}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Knopf statt eines dauerhaft leeren Felds */
export function AddDescription({ nummer, onClick }: { nummer: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-ghost btn-sm" aria-label={`Beschreibung ergänzen zu Position ${nummer}`} onClick={onClick}>
      <Icon name="plus" size={16} /> Beschreibung ergänzen
    </button>
  );
}
