import { unknownPlaceholders } from "@haben/core";
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { insertPlaceholder, type PlaceholderEdit, type PlaceholderGroup, placeholderKeys, unknownPlaceholderHint } from "../lib/placeholders.ts";
import { type FieldControlProps, Field } from "./Field.tsx";
import { PlaceholderMenu } from "./PlaceholderMenu.tsx";
import { PlaceholderSuggestions, suggestionCount, useBraceSuggestions } from "./PlaceholderSuggestions.tsx";

/** Was das Feld bekommt: Name, Hinweis und Fehler wie bei `Field`, dazu die Liste nach „{“ (Combobox mit Liste) */
export interface PlaceholderControlProps extends FieldControlProps {
  "aria-autocomplete": "list";
  "aria-controls": string | undefined;
  "aria-activedescendant": string | undefined;
}

type TextField = HTMLTextAreaElement | HTMLInputElement;

/**
 * Für ein einzeiliges Feld: Mit der Liste nach „{“ ist es eine Combobox, die meldet, ob die Liste offen ist. Ein
 * mehrzeiliges Feld bleibt Textfeld (die Rolle „combobox“ gibt es nur für einzeilige Eingaben).
 */
export function asCombobox(control: PlaceholderControlProps) {
  return { ...control, role: "combobox", "aria-expanded": control["aria-controls"] !== undefined } as const;
}

/**
 * Text an der Stelle einsetzen wie getippt: execCommand hält Strg+Z und löst das Eingabeereignis aus, auf das React und
 * unkontrollierte Formulare hören. Danach steht die Schreibmarke hinter dem Eingefügten. Passt der Text nicht mehr unter
 * `maxLength`, bleibt das Feld unverändert (false): Der Browser schnitte den Platzhalter sonst ab, etwa auf ein „{“.
 */
export function replaceInField(field: TextField, edit: PlaceholderEdit): boolean {
  if (field.maxLength >= 0 && field.value.length - (edit.to - edit.from) + edit.insert.length > field.maxLength) return false;
  field.focus();
  field.setSelectionRange(edit.from, edit.to);
  if (!document.execCommand("insertText", false, edit.insert)) {
    field.setRangeText(edit.insert, edit.from, edit.to, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  field.setSelectionRange(edit.caret, edit.caret);
  return true;
}

/**
 * Ein Feld, das Platzhalter wie {nummer} kennt (DESIGN.md, Platzhalter am Feld): Feldname mit dem Knopf „{ } Platzhalter“,
 * das Feld selbst und darunter ein Hinweis, wenn im Text ein Platzhalter steht, den `placeholders` nicht kennt. Getipptes
 * „{“ öffnet die Liste an der Schreibmarke. Die Menge gibt das Feld vor; der Baustein kennt selbst keine Platzhalter.
 *
 * `children` bekommt die Eigenschaften fürs Eingabefeld wie bei `Field`, dazu `aria-autocomplete`, `aria-controls` und
 * `aria-activedescendant` der Liste. Es geht mit `textarea`, `input` und `FormattedTextarea`, kontrolliert oder nicht:
 * Ohne `value` liest der Baustein den Text beim Tippen aus dem Feld.
 */
export function PlaceholderField({
  label,
  placeholders,
  value,
  hint,
  describedBy,
  error,
  className,
  style,
  warnUnknown = true,
  known,
  compact,
  children,
}: {
  /** Feldname; der Knopf heißt danach „Platzhalter für …“ */
  label: string;
  placeholders: readonly PlaceholderGroup[];
  value?: string;
  hint?: ReactNode;
  /** Hinweise außerhalb des Felds wie bei `Field` */
  describedBy?: string | undefined;
  error?: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Aus, wo das Feld unbekannte Platzhalter schon als Fehler meldet (eigene Fußzeile) */
  warnUnknown?: boolean;
  /**
   * Namen, die die Ersetzung hier kennt, auch wenn das Menü sie nicht anbietet: In der Rechnung setzt sie {gueltig} leer
   * ein, statt es stehen zu lassen. Ohne Angabe die aus `placeholders`.
   */
  known?: readonly string[];
  /** Knopf nur als „{ }“ mit Tooltip, für schmale Spalten wie die der eigenen Fußzeile */
  compact?: boolean;
  children: (control: PlaceholderControlProps) => ReactNode;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  // Der Hinweis gilt dem Text, bei dem der Platzhalter nicht mehr passte; ändert er sich, auch von außen, ist er fort
  const [refused, setRefused] = useState<{ message: string; text: string } | null>(null);
  const touched = useRef(false);
  const field = () => document.getElementById(id) as TextField | null;
  const suggest = useBraceSuggestions({ placeholders, field, apply: (edit) => applyEdit(edit) });
  // Unkontrolliert steht der Text nur im Feld; er zählt für den Hinweis auf unbekannte Platzhalter schon vor dem Tippen
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur einmal nach dem Einhängen, danach meldet onInput
  useEffect(() => {
    if (value === undefined) setTyped(field()?.value ?? null);
  }, []);
  const text = value ?? typed ?? "";
  const tooLong = refused?.text === text ? refused.message : null;
  // Ohne eigene Menge kennt das Feld noch keine Platzhalter; dann warnt es auch vor keinem
  const unknown = warnUnknown && placeholders.length > 0 ? unknownPlaceholderHint(unknownPlaceholders(text, known ?? placeholderKeys(placeholders))) : null;

  function applyEdit(edit: PlaceholderEdit) {
    const element = field();
    if (!element) return;
    const fits = replaceInField(element, edit);
    setRefused(
      fits ? null : { message: `{${edit.insert.slice(1, -1)}} passt nicht mehr, das Feld hat höchstens ${element.maxLength} Zeichen.`, text: element.value },
    );
    if (!fits) element.focus();
    touched.current = true;
  }

  function pick(key: string) {
    const element = field();
    if (!element) return;
    // Noch nie im Feld gewesen: Die Schreibmarke stünde auf 0, der Platzhalter gehört aber hinter den vorhandenen Text
    const end = element.value.length;
    const [from, to] = touched.current ? [element.selectionStart ?? end, element.selectionEnd ?? end] : [end, end];
    applyEdit(insertPlaceholder(element.value, from, to, key));
  }

  const fromField = (event: { target: EventTarget }) => (event.target as Element).id === id;

  return (
    // Nur zum Hören auf die Ereignisse des Felds; `display: contents` lässt das Raster der Eltern unberührt
    <div
      className="placeholder-events"
      onKeyDownCapture={(event) => fromField(event) && suggest.onKeyDown(event)}
      onInput={(event: FormEvent<HTMLDivElement>) => {
        if (!fromField(event)) return;
        setTyped((event.target as TextField).value);
        suggest.onInput(event.nativeEvent as InputEvent);
      }}
      onFocus={(event) => {
        if (fromField(event)) touched.current = true;
      }}
      onKeyUp={(event) => fromField(event) && suggest.onCaret()}
      onMouseUp={(event) => fromField(event) && suggest.onCaret()}
      onBlur={(event) => fromField(event) && suggest.close()}
    >
      <Field
        id={id}
        label={label}
        labelEnd={placeholders.length > 0 && <PlaceholderMenu name={label} groups={placeholders} onPick={pick} compact={compact} />}
        hint={
          hint || unknown || tooLong ? (
            <>
              {hint}
              {unknown && <span className="placeholder-unknown">{unknown}</span>}
              {tooLong && <span className="placeholder-unknown">{tooLong}</span>}
            </>
          ) : undefined
        }
        describedBy={describedBy}
        error={error}
        className={className ? `placeholder-field ${className}` : "placeholder-field"}
        style={style}
      >
        {(control) => (
          <>
            {children({ ...control, "aria-autocomplete": "list", "aria-controls": suggest.controls, "aria-activedescendant": suggest.activeId })}
            {suggest.open && <PlaceholderSuggestions state={suggest} />}
            {/* Die Region steht von Anfang an, damit Screenreader die Trefferzahl ansagen, sobald sie sich ändert. Ohne die
                Rolle „status“: Die Meldung „gespeichert“ des Formulars bleibt dessen einziger Status */}
            <span aria-live="polite" className="visually-hidden">
              {suggestionCount(suggest)}
            </span>
          </>
        )}
      </Field>
    </div>
  );
}
