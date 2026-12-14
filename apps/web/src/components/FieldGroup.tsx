import { type CSSProperties, type ReactNode, useId, useRef } from "react";
import { fieldNotes, labelClassName, labelName, useConstraintError } from "./Field.tsx";

/**
 * Mehrere Eingaben unter einem Namen, etwa Optionsfelder, die Monats-Kästchen einer Jahrespauschale oder `Segmented`:
 * `<fieldset className="field">` mit dem Namen als `<legend>`, darunter Fehler und Hinweis wie in `Field`. Jede Eingabe
 * in children trägt ihren eigenen Namen (`label.checkbox`, `aria-label`); ein `<label htmlFor>` hinge am ersten Kästchen.
 *
 * `aria-describedby` und `aria-invalid` sitzen am `fieldset`, nicht an den Eingaben. Ohne `error` zeigt die Gruppe, was
 * eine Regel an einer Eingabe darin meldet, etwa `required` an einem Optionsfeld (`useConstraintError`). Die übrigen
 * Eigenschaften wie in `Field`; `id` ersetzt die erzeugte, wo eine Eingabe darin auf den Fehler (`<id>-error`) zeigt.
 */
export function FieldGroup({
  label,
  hint,
  error,
  describedBy,
  announceError = false,
  hideLabel = false,
  className,
  style,
  id: idProp,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  describedBy?: string | undefined;
  announceError?: boolean;
  hideLabel?: boolean;
  className?: string;
  style?: CSSProperties;
  id?: string;
  children: ReactNode;
}) {
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const group = useRef<HTMLFieldSetElement>(null);
  const constraintError = useConstraintError(group, labelName);
  const notes = fieldNotes(id, { hint, error: error ?? constraintError ?? undefined, describedBy, announceError });
  return (
    <fieldset
      ref={group}
      className={className ? `field ${className}` : "field"}
      style={style}
      aria-describedby={notes.describedBy}
      aria-invalid={notes.invalid}
    >
      <legend id={`${id}-label`} className={labelClassName(hideLabel)}>
        {label}
      </legend>
      {children}
      {notes.elements}
    </fieldset>
  );
}
