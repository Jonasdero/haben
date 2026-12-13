import { type CSSProperties, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { type Eingabe, eingabeFehler, FELD_GUELTIG, fehlerNachEreignis } from "../lib/felder-pruefen.ts";

/** Gehört aufs Eingabefeld, damit Feldname, Hinweis und Fehler mit ihm verbunden sind */
export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
}

/**
 * Feldname, Eingabefeld und Hinweis in der Form, die alle Formulare teilen.
 *
 * Bewusst kein umschließendes `<label>`: Dessen Fläche reicht über die ganze Zeile, ein Klick neben den Feldnamen träfe
 * das Feld, und ein Hinweis darin würde zum zugänglichen Namen des Felds. Hier ist das `<label>` nur so breit wie der
 * Feldname (`.field-label`).
 *
 * children bekommt die Eigenschaften und gibt sie ans Feld weiter, so geht es für `input`, `select` und eigene Komponenten
 * gleich; das `<label>` hat die id `<id>-label`, damit eine aufgeklappte Liste (`Select`) denselben Namen trägt. describedBy nennt Hinweise, die außerhalb stehen, etwa einen gemeinsamen für zwei Felder. announceError liest
 * einen Fehler sofort vor, wenn er erst nach einer Aktion erscheint und der Fokus bleibt, etwa eine Antwort des Servers;
 * beim Tippen wäre das zu viel. Fehler aus useSubmitCheck brauchen es nicht: Der Fokus geht ins Feld und liest sie mit. className und style
 * gehören an die Hülle, etwa für `gridColumn`. hideLabel nimmt den Feldnamen aus dem Bild, er bleibt für Screenreader und
 * Sprachsteuerung (Suchfelder ohne sichtbare Beschriftung). `id` ersetzt die erzeugte, wo andere Teile das Feld über
 * sie finden, etwa eine Position des Belegs über `position-betrag-<key>`, oder `PlaceholderField`, dessen Menü und Liste
 * nach „{“ in das Feld schreiben. Ohne `error` zeigt das Feld selbst, was eine Regel am Eingabefeld meldet (`required`,
 * `pattern`, `min` …), sobald `felderPruefen` sie beim Absenden prüft (`useConstraintError`).
 */
export function Field({
  label,
  labelEnd,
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
  /** Steht rechts in der Zeile des Feldnamens, etwa der Knopf „Platzhalter“ (PlaceholderField) */
  labelEnd?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  describedBy?: string | undefined;
  announceError?: boolean;
  hideLabel?: boolean;
  className?: string;
  style?: CSSProperties;
  id?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const wrapper = useRef<HTMLDivElement>(null);
  const constraintError = useConstraintError(wrapper, labelName);
  const shownError = error ?? constraintError ?? undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = shownError ? `${id}-error` : undefined;
  const description = [describedBy, hintId, errorId].filter(Boolean).join(" ");
  const labelEl = (
    <label id={`${id}-label`} className={hideLabel ? "field-label visually-hidden" : "field-label"} htmlFor={id}>
      {label}
    </label>
  );
  return (
    <div ref={wrapper} className={className ? `field ${className}` : "field"} style={style}>
      {labelEnd ? (
        <div className="field-label-row">
          {labelEl}
          {labelEnd}
        </div>
      ) : (
        labelEl
      )}
      {children({ id, "aria-describedby": description || undefined, "aria-invalid": shownError ? true : undefined })}
      {errorId && (
        <span id={errorId} className="field-error" role={announceError ? "alert" : undefined}>
          {shownError}
        </span>
      )}
      {hintId && (
        <span id={hintId} className="field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}

/**
 * Die Meldung einer Regel am Feld (`eingabeFehler`), sobald `ungueltigeFelder` es beim Absenden prüft: `invalid` setzt sie,
 * `FELD_GUELTIG` (auch dort ausgelöst) nimmt sie wieder weg, falls der Wert ohne Eingabe kam (Kalender von `DatumFeld`).
 * Nach dem ersten Fehler folgt sie der Eingabe und dem Verlassen des Felds, vorher meldet Tippen nichts. `fieldName` liefert
 * den Namen für die Meldung, im Bereich `wrapper`.
 */
export function useConstraintError(wrapper: RefObject<HTMLElement | null>, fieldName: (element: HTMLElement) => string): string | null {
  const [error, setError] = useState<string | null>(null);
  const name = useRef(fieldName);
  name.current = fieldName;
  useEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    // Das Eingabefeld, dessen Regel zuletzt gemeldet hat: nur seine Ereignisse ändern die Meldung
    const gemeldet: { feld: Eingabe | null } = { feld: null };
    const onInvalid = (event: Event) => {
      const control = event.target;
      if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) {
        gemeldet.feld = control;
        setError(eingabeFehler(control, name.current(element)));
      }
    };
    const onValid = () => setError(null);
    const onInput = () => setError((previous) => fehlerNachEreignis(previous, gemeldet.feld, name.current(element)));
    const events = ["input", "change", "focusout"] as const;
    element.addEventListener("invalid", onInvalid, true);
    element.addEventListener(FELD_GUELTIG, onValid, true);
    for (const type of events) element.addEventListener(type, onInput);
    return () => {
      element.removeEventListener("invalid", onInvalid, true);
      element.removeEventListener(FELD_GUELTIG, onValid, true);
      for (const type of events) element.removeEventListener(type, onInput);
    };
  }, [wrapper]);
  return error;
}

/** Der Name über dem Feld ohne Zusatz in Klammern: „Betrag“ statt „Betrag (€)“, „Text“ statt „Text (optional)“ */
const labelName = (element: HTMLElement) =>
  (element.querySelector(":scope > .field-label, :scope > .field-label-row > .field-label")?.textContent ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim() ||
  "Feld";
