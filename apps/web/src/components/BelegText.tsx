import type { PlaceholderGroup } from "../lib/placeholders.ts";
import { AddButton } from "./AddButton.tsx";
import { TextBlockField, type TextBlockOption } from "./TextBlockField.tsx";

/**
 * Kopftext über den Positionen oder Fußtext unter den Summen (DESIGN.md, Beleg-Editoren). Ohne Text ein leiser Knopf, bis er
 * gebraucht wird; was einen Wert hat oder einmal geöffnet wurde, bleibt als Feld stehen. Für Rechnung, Angebot,
 * Auftragsbestätigung und Serie gleich.
 */
export function BelegText(props: {
  art: "kopf" | "fuss";
  offen: boolean;
  onOeffnen: () => void;
  value: string;
  onChange: (value: string) => void;
  blocks: TextBlockOption[];
  contactId: string | null;
  /** Hinweis am Feld, etwa welche Platzhalter gelten */
  hint?: string;
  /** Platzhalter für den Knopf am Feldnamen und die Liste nach „{“ */
  placeholders?: readonly PlaceholderGroup[];
  /** Namen, die die Ersetzung kennt; fehlt es, gelten die angebotenen, und das Feld meldet jeden anderen als unbekannt */
  known?: readonly string[];
}) {
  const { art, offen, onOeffnen, value, onChange, blocks, contactId, hint, placeholders, known } = props;
  const name = art === "kopf" ? "Kopftext" : "Fußtext";
  if (!offen) {
    return (
      <AddButton flush onClick={onOeffnen}>
        {`${name} hinzufügen`}
      </AddButton>
    );
  }
  return (
    <TextBlockField
      label={art === "kopf" ? "Kopftext über den Positionen" : "Fußtext unter den Summen"}
      kind={art}
      hint={hint}
      value={value}
      onChange={onChange}
      blocks={blocks}
      contactId={contactId}
      placeholders={placeholders}
      known={known}
    />
  );
}

/** Am Feld selbst, damit Screenreader ihn mit Kopf- und Fußtext vorlesen; welche es gibt, nennt der Knopf am Feldnamen */
export const PLATZHALTER_HINWEIS = "Platzhalter wie {nummer} oder {betrag} setzt Haben in der Vorschau und beim Festschreiben ein.";
