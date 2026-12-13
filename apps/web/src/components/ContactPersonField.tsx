import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";

/** Ansprechpartner eines Kunden zur Auswahl im Entwurf (#424) */
export interface ContactPersonOption {
  id: string;
  contactId: string;
  name: string;
  deactivated: boolean;
}

/**
 * Auswahl des Ansprechpartners im Entwurf von Rechnung und Angebot (#424); steht nur da, wenn der Kunde Personen hat.
 * Eine schon gewählte, inzwischen deaktivierte Person bleibt in der Liste, neu wählbar sind nur aktive.
 */
export function ContactPersonField({
  persons,
  contactId,
  value,
  disabled,
  onChange,
}: {
  /** Personen aller Kunden */
  persons: ContactPersonOption[];
  contactId: string;
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const choices = persons.filter((p) => p.contactId === contactId && (!p.deactivated || p.id === value));
  if (choices.length === 0) return null;
  return (
    <Field
      label="Ansprechpartner"
      hint="Steht im PDF als „z. Hd.“ unter dem Firmennamen und in der E-Rechnung als Ansprechpartner des Käufers. Die Personen pflegst du am Kontakt."
      style={{ gridColumn: "1 / -1" }}
    >
      {(control) => (
        <Select
          {...control}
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
