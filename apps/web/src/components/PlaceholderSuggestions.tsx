import { type KeyboardEvent, useId, useState } from "react";
import { braceQuery, completePlaceholder, filterPlaceholders, type PlaceholderEdit, type PlaceholderGroup, type PlaceholderHit } from "../lib/placeholders.ts";
import { caretPosition } from "../lib/textarea-caret.ts";
import { OptionList, optionId } from "./OptionList.tsx";
import { PlaceholderLine } from "./PlaceholderMenu.tsx";

type TextField = HTMLTextAreaElement | HTMLInputElement;

/** Stelle der Liste im Feld: unter der Klammer, im Rahmen des Felds gemessen (`.placeholder-field`) */
interface Anchor {
  left: number;
  top: number;
  height: number;
}

interface Session {
  /** Stelle der getippten „{“ */
  start: number;
  query: string;
  active: number;
  anchor: Anchor;
}

/**
 * Unter der Klammer: in einer textarea an der Schreibmarke (gemessen wie die Leiste der Auszeichnungen), in einem
 * einzeiligen `input` unter dem Feld wie die Liste einer Combobox.
 */
function anchorAt(field: TextField, start: number): Anchor {
  const frame = field.closest(".placeholder-field")?.getBoundingClientRect();
  const box = field.getBoundingClientRect();
  const dx = box.left - (frame?.left ?? box.left);
  const dy = box.top - (frame?.top ?? box.top);
  if (!(field instanceof HTMLTextAreaElement)) return { left: dx, top: dy, height: box.height };
  const caret = caretPosition(field, start);
  const line = Number.parseFloat(getComputedStyle(field).lineHeight) || 20;
  // Innerhalb des Felds bleiben, auch wenn die Klammer aus dem gerollten Bereich gerutscht ist
  const top = Math.min(Math.max(caret.top, 0), field.clientHeight - line);
  return { left: dx + Math.min(caret.left, field.clientWidth), top: dy + top, height: line };
}

/**
 * Die Liste nach „{“: Nur eine getippte Klammer öffnet sie, nicht eine, an die die Schreibmarke später rückt. Weitertippen
 * filtert, ein Zeichen, das in keinem Namen steht (Leerzeichen, „}“), oder eine Schreibmarke außerhalb schließt sie.
 * Pfeile wählen, Enter und Tab setzen den Platzhalter samt schließender Klammer ein, Esc schließt und lässt den Text.
 */
export function useBraceSuggestions({
  placeholders,
  field,
  apply,
}: {
  placeholders: readonly PlaceholderGroup[];
  field: () => TextField | null;
  apply: (edit: PlaceholderEdit) => void;
}) {
  const listId = useId();
  const [session, setSession] = useState<Session | null>(null);
  const hits = session ? filterPlaceholders(placeholders, session.query) : [];
  const open = session !== null && hits.length > 0;

  function follow(start: number) {
    const element = field();
    const caret = element?.selectionStart;
    if (!element || caret == null || element.selectionEnd !== caret) return setSession(null);
    const query = braceQuery(element.value, caret);
    if (!query || query.start !== start) return setSession(null);
    setSession((was) => ({ start, query: query.query, active: was?.query === query.query ? was.active : 0, anchor: anchorAt(element, start) }));
  }

  function onInput(event: InputEvent) {
    const element = field();
    if (!element) return;
    const caret = element.selectionStart ?? 0;
    // Die Klammer muss im eben Getippten stehen; manche Tastaturen und Hilfen setzen mehrere Zeichen auf einmal ein
    const typed = event.inputType === "insertText" ? (event.data ?? "") : "";
    const query = typed.includes("{") ? braceQuery(element.value, caret) : null;
    if (query && query.start >= caret - typed.length) follow(query.start);
    else if (session) follow(session.start);
  }

  function commit(hit: PlaceholderHit | undefined) {
    const element = field();
    if (!session || !hit || !element) return;
    setSession(null);
    apply(completePlaceholder(element.value, session.start, element.selectionStart ?? session.start + 1 + session.query.length, hit.key));
  }

  function onKeyDown(event: KeyboardEvent) {
    // Während einer Eingabe mit IME gehören Enter und Pfeile der Komposition
    if (!open || !session || event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    // Umschalt+Tab geht wie sonst zurück, meist zum Knopf „Platzhalter“; die Liste schließt dabei ohne Einfügen
    if (event.key === "Tab" && event.shiftKey) return setSession(null);
    if (step) setSession({ ...session, active: (session.active + step + hits.length) % hits.length });
    else if (event.key === "Enter" || event.key === "Tab") commit(hits[session.active]);
    else if (event.key === "Escape") setSession(null);
    else return;
    // Die Liste verbraucht die Taste: kein Zeilenumbruch, kein Sprung zum nächsten Feld, kein Schließen eines Dialogs
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    open,
    hits,
    listId,
    session,
    controls: open ? listId : undefined,
    activeId: open && session ? optionId(listId, session.active) : undefined,
    onInput,
    onKeyDown,
    onCaret: () => session && follow(session.start),
    close: () => setSession(null),
    commit,
    hover: (row: number) => session && setSession({ ...session, active: row }),
  };
}

export type BraceSuggestions = ReturnType<typeof useBraceSuggestions>;

/** Ansage der Treffer für die Live-Region am Feld; leer, solange die Liste zu ist */
export const suggestionCount = (state: BraceSuggestions) => (!state.open ? "" : state.hits.length === 1 ? "1 Platzhalter" : `${state.hits.length} Platzhalter`);

/** Die Treffer an der Klammer, als Popover in der obersten Ebene wie die Liste der Combobox (OptionList) */
export function PlaceholderSuggestions({ state }: { state: BraceSuggestions }) {
  const { session, hits, listId } = state;
  if (!session) return null;
  const byKey = new Map(hits.map((hit) => [hit.key, hit]));
  return (
    <span className="placeholder-anchor" style={{ left: session.anchor.left, top: session.anchor.top, height: session.anchor.height }}>
      <OptionList
        id={listId}
        label="Platzhalter"
        className="placeholder-suggestions"
        groups={[{ key: "treffer", items: hits.map((hit) => ({ key: hit.key, label: `{${hit.key}}` })) }]}
        active={session.active}
        keyboard
        onSelect={(row) => state.commit(hits[row])}
        onHover={state.hover}
        renderLabel={(item) => {
          const hit = byKey.get(item.key);
          return hit && <PlaceholderLine item={hit} group={hit.group} />;
        }}
        onOutOfView={state.close}
      />
    </span>
  );
}
