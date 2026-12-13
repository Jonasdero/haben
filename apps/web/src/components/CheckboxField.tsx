import { type InputHTMLAttributes, type ReactNode, useId, useRef } from "react";
import { useConstraintError } from "./Field.tsx";

/**
 * Kontrollkästchen mit Pflicht (`required`), das seine Meldung selbst darunter zeigt, wie `Field` für die übrigen Felder:
 * Beim Absenden ohne Haken steht „<errorName> fehlt.“ am Kästchen, mit `aria-invalid` und `aria-describedby`, und der Fokus
 * geht hierher (`nachPruefung`). `errorName` ist kurz, weil der Text am Kästchen oft ein ganzer Satz ist („Bestätigung“).
 */
export function CheckboxField({ label, errorName, ...input }: { label: ReactNode; errorName: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const wrapper = useRef<HTMLDivElement>(null);
  const error = useConstraintError(wrapper, () => errorName);
  const errorId = useId();
  return (
    <div ref={wrapper} className="checkbox-hinted">
      <label className="checkbox">
        <input {...input} type="checkbox" aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} />
        {label}
      </label>
      {error && (
        <span id={errorId} className="field-error">
          {error}
        </span>
      )}
    </div>
  );
}
