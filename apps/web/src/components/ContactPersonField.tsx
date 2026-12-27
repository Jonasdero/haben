import { useState } from "react";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";

/** Ansprechpartner eines Kunden zur Auswahl im Entwurf (#424) und in der Vorlage einer wiederkehrenden Rechnung (#3465) */
export interface ContactPersonOption {
  id: string;
  contactId: string;
  name: string;
  /** Persönliche Anrede für {anrede} in den Texten des Belegs (#3129); leer = „Guten Tag“ */
  anrede: string;
  /** Standard für neue Belege (#3880) */
  isDefault: boolean;
  deactivated: boolean;
}

/**
 * Auswahl des Ansprechpartners im Entwurf von Rechnung und Angebot (#424) und in der Vorlage einer wiederkehrenden Rechnung
 * (#3465); steht nur da, wenn der Kunde Personen hat.
 * Eine beim Öffnen gewählte, inzwischen deaktivierte Person bleibt in der Liste, neu wählbar sind nur aktive.
 */
export function ContactPersonField({
  persons,
  contactId,
  value,
  disabled,
  deactivatedHint,
  onChange,
}: {
  /** Personen aller Kunden */
  persons: ContactPersonOption[];
  contactId: string;
  value: string;
  disabled: boolean;
  /** Ersetzt den Hinweis, solange die gewählte Person deaktiviert ist */
  deactivatedHint?: string;
  onChange: (id: string) => void;
}) {
  // Auch abgewählt: Sonst verschwände das Feld unter dem Fokus, wenn der Kunde keine aktive Person hat
  const [atOpening] = useState(value);
  const choices = persons.filter((p) => p.contactId === contactId && (!p.deactivated || p.id === value || p.id === atOpening));
  if (choices.length === 0) return null;
  const deactivated = choices.some((p) => p.deactivated && p.id === value);
  return (
    <Field
      label="Ansprechpartner"
      hint={
        (deactivated && deactivatedHint) ||
        "Steht im PDF unter dem Firmennamen, samt Abteilung, und in der E-Rechnung als Ansprechpartner des Käufers. Die Personen pflegst du am Kontakt."
      }
      style={{ gridColumn: "1 / -1" }}
    >
      {(control) => (
        <Select
          {...control}
          name="contactPersonId"
          value={value}
          options={[
            { value: "", label: "Keiner" },
            ...choices.map((p) => ({
              value: p.id,
              label: p.name,
              ...(p.deactivated ? { description: "deaktiviert", closedLabel: `${p.name} (deaktiviert)` } : {}),
            })),
          ]}
          disabled={disabled}
          onChange={onChange}
        />
      )}
    </Field>
  );
}
