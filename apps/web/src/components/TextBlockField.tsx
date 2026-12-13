import type { PlaceholderGroup } from "../lib/placeholders.ts";
import { FormattedTextarea } from "./FormattedTextarea.tsx";
import { Field } from "./Field.tsx";
import { PlaceholderField } from "./PlaceholderField.tsx";
import { Select } from "./Select.tsx";

/** Textbaustein zum Einfügen: Kopftext (Einleitung) oder Fußtext (Hinweis) */
export interface TextBlockOption {
  id: string;
  name: string;
  kind: "kopf" | "fuss";
  text: string;
  /** Kunde, zu dem der Baustein gehört; null = für alle */
  contactId: string | null;
}

/** Bausteine einer Art; die des gewählten Kunden zuerst, dann die allgemeinen, dann die anderer Kunden */
export function blocksFor(blocks: TextBlockOption[], kind: TextBlockOption["kind"], contactId: string | null) {
  const ofKind = blocks.filter((b) => b.kind === kind);
  return {
    customer: contactId ? ofKind.filter((b) => b.contactId === contactId) : [],
    general: ofKind.filter((b) => b.contactId === null),
    other: ofKind.filter((b) => b.contactId !== null && b.contactId !== contactId),
  };
}

/** Text eines Bausteins einfügen: in ein leeres Feld direkt, sonst als neuer Absatz dahinter */
export function insertBlock(current: string, text: string): string {
  return current.trim() === "" ? text : `${current.replace(/\s+$/, "")}\n\n${text}`;
}

/**
 * Textfeld mit Auswahl „Textbaustein einfügen“. Eingefügt wird eine Kopie des Textes; sie bleibt frei
 * änderbar, und spätere Änderungen am Baustein wirken nicht auf den Beleg.
 */
export function TextBlockField({
  label,
  kind,
  value,
  onChange,
  blocks,
  contactId,
  placeholder,
  hint,
  placeholders = [],
  known,
}: {
  label: string;
  kind: TextBlockOption["kind"];
  value: string;
  onChange: (value: string) => void;
  blocks: TextBlockOption[];
  contactId: string | null;
  placeholder?: string;
  /** Hinweis am Feld, mit dem Feld verknüpft (aria-describedby über Field) */
  hint?: string;
  /** Platzhalter wie {nummer}, die der Beleg ersetzt: Knopf am Feldnamen und Liste nach „{“ (PlaceholderField) */
  placeholders?: readonly PlaceholderGroup[];
  /** Was die Ersetzung darüber hinaus kennt (PlaceholderField) */
  known?: readonly string[];
}) {
  const { customer, general, other } = blocksFor(blocks, kind, contactId);
  const any = customer.length + general.length + other.length > 0;
  const gruppen = [
    { title: "Für diesen Kunden", options: customer },
    { title: "Für alle Kunden", options: general },
    { title: "Andere Kunden", options: other },
  ]
    .filter((gruppe) => gruppe.options.length > 0)
    .map((gruppe) => ({ ...gruppe, options: gruppe.options.map((b) => ({ value: b.id, label: b.name })) }));
  return (
    <div className="field-group">
      <PlaceholderField label={label} hint={hint} value={value} placeholders={placeholders} known={known}>
        {(control) => <FormattedTextarea {...control} value={value} onChange={(e) => onChange(e.target.value)} maxLength={2000} placeholder={placeholder} />}
      </PlaceholderField>
      {any && (
        <Field
          label={`${kind === "kopf" ? "Kopftext" : "Fußtext"} aus den Textbausteinen einfügen`}
          hideLabel
          style={{ alignSelf: "flex-start", maxWidth: "100%" }}
        >
          {(control) => (
            // Wählen fügt den Baustein ein; das Feld bleibt danach leer für den nächsten
            <Select
              {...control}
              value={null}
              placeholder="Textbaustein einfügen …"
              groups={gruppen}
              onChange={(id) => {
                const block = blocks.find((b) => b.id === id);
                if (block) onChange(insertBlock(value, block.text));
              }}
            />
          )}
        </Field>
      )}
    </div>
  );
}
