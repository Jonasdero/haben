import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useLabelClick } from "../lib/use-label-click.ts";
import { selectKey, type TypeaheadBuffer, jumpStart, jumpTarget, isTyping, continueTyping, type Row } from "../lib/option-list.ts";
import { FieldEnd, fieldEndStyle } from "./FieldEnd.tsx";
import {
  allItems,
  type OptionItem,
  type OptionGroup,
  type OptionRenderState,
  OptionList,
  pointerMoved,
  optionId,
  useOptionList,
  actionsId,
  type OptionAction,
  rowsWithActions,
  scrollRowIntoList,
} from "./OptionList.tsx";
import { OptionSheet, useSheet } from "./OptionSheet.tsx";

export interface SelectOption {
  value: string;
  label: string;
  /** Was das geschlossene Feld zeigt, wenn der Eintrag gewählt ist; ohne es der Name */
  closedLabel?: string;
  /** Ein Satz unter der Bezeichnung */
  description?: ReactNode;
  /** Gesperrt mit Grund; der Eintrag bleibt ausgegraut sichtbar */
  disabledReason?: ReactNode;
}

export interface SelectGroup {
  title: string;
  options: SelectOption[];
}

/**
 * Auswahl aus einer festen Liste statt `<select>`: ein Knopf, der die Liste aufklappt, nach dem WAI-ARIA-Muster
 * „Select-Only Combobox“ (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/). Ohne Tippfeld;
 * Buchstaben springen zum passenden Eintrag. Kann, was `<select>` nicht kann: Gruppen mit Überschrift, ein Satz je
 * Eintrag, gesperrte Einträge mit Grund, eine eigene Darstellung je Eintrag und eine Fußzeile mit Aktionen.
 *
 * Steht in `Field` wie `<select>` und nimmt `{...control}` an; die Liste heißt dann wie der Feldname mit „Einträge“
 * dahinter (`Field` gibt dem `<label>` die id `<id>-label`), damit die Suche nach dem Feldnamen auch bei offener Liste
 * nur den Knopf findet. Ohne `Field` nennt `label` den Namen des Knopfs. `onPreview` bekommt den Eintrag unter Pfeiltasten
 * oder Maus und null, wenn wieder `value` gilt (gewählt, Esc, Liste zu).
 *
 * Am Handy (`useSheet`) öffnet die Liste als Blatt von unten (`OptionSheet`); darin hat die Liste selbst den Fokus und
 * dieselben Tasten, beim Schließen kehrt er zum Knopf zurück. `keepOpen` gilt dort nicht: Das Blatt deckt die Probe zu,
 * offen zeigte es nach der Wahl nur den wandernden Haken; ein Tipp wählt und schließt wie in jeder Auswahl.
 */
export interface SelectProps {
  id?: string;
  /** Name des Feldes, unter dem ein Fehler vom Server es findet (Editor: `fokussiere`); der Knopf schickt nichts ab */
  name?: string;
  /** Zugänglicher Name, wenn kein `<label>` aus `Field` zum Knopf gehört */
  label?: string;
  value: string | null;
  onChange: (value: string) => void;
  options?: SelectOption[];
  /** Statt `options`: Einträge unter Überschriften */
  groups?: SelectGroup[];
  renderLabel?: (item: OptionItem, state: OptionRenderState) => ReactNode | undefined;
  /** Aktionen in der Fußzeile, nach den Einträgen per Pfeiltaste erreichbar; Enter, Leertaste oder Klick lösen sie aus, Tab und Alt+Pfeil hoch nie */
  actions?: OptionAction[];
  keepOpen?: boolean;
  onPreview?: (value: string | null) => void;
  /** Steht im Knopf, solange nichts gewählt ist */
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | undefined;
  className?: string;
  /** Symbolknöpfe im Feld vor dem Pfeil (`FieldIcon`) */
  icons?: ReactNode[];
}

export function Select(props: SelectProps) {
  const { id, label, disabled = false, required = false, className, icons = [], actions = [] } = props;
  const select = useSelect(props);
  const { optionList, listId, sheet } = select;
  const list = optionList.open && (
    <OptionList
      id={listId}
      label={`${select.fieldName} Einträge`.trim()}
      groups={select.listGroups}
      active={optionList.active}
      onSelect={(row) => optionList.step({ type: "select", row })}
      onHover={(row) => optionList.step({ type: "move", row })}
      renderLabel={props.renderLabel}
      checkmark
      keyboard={select.keyboard}
      empty={<p className="combobox-note">Keine Einträge</p>}
      actions={actions}
      control={sheet ? { ref: select.listRef, onKeyDown: select.onKeyDown } : undefined}
      onOutOfView={() => optionList.step({ type: "cancel" })}
    />
  );
  return (
    <div ref={select.wrapper} className={className ? `select ${className}` : "select"} style={fieldEndStyle(icons)} onMouseMove={select.onMouseMove}>
      <button
        ref={select.button}
        type="button"
        id={id}
        name={props.name}
        role="combobox"
        aria-label={label}
        // Am Handy öffnet ein Blatt (Dialog), darin hat die Liste den Fokus
        aria-haspopup={sheet ? "dialog" : "listbox"}
        aria-expanded={optionList.open}
        aria-controls={ariaControls(optionList.open, sheet ? [select.sheetId] : [select.items.length > 0 && listId, actions.length > 0 && actionsId(listId)])}
        aria-activedescendant={!sheet && optionList.open && optionList.active >= 0 ? optionId(listId, optionList.active) : undefined}
        aria-describedby={props["aria-describedby"]}
        aria-invalid={props["aria-invalid"]}
        aria-required={required || undefined}
        disabled={disabled}
        className="select-button"
        onKeyDown={select.onKeyDown}
        // Die Leertaste wählt schon beim Drücken; löste ein Browser beim Loslassen noch einen Klick aus, ginge die Liste
        // gleich wieder auf oder zu
        onKeyUp={(event) => {
          if (event.key === " ") event.preventDefault();
        }}
        onClick={select.onClick}
        onBlur={select.onBlur}
      >
        <span className={select.display ? "select-value" : "select-value select-placeholder"}>{select.display || (props.placeholder ?? "Bitte wählen")}</span>
      </button>
      <FieldEnd icons={icons} />
      <SelectSheet
        on={sheet}
        id={select.sheetId}
        title={select.fieldName}
        list={select.listRef}
        button={select.button}
        onClose={() => optionList.step({ type: "cancel" })}
      >
        {list}
      </SelectSheet>
    </div>
  );
}

/** Zustand, Effekte und Handler der Auswahl; `Select` zeichnet nur noch */
function useSelect({ id, label, value, onChange, options, groups, actions = [], keepOpen = false, onPreview }: SelectProps) {
  const listId = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const { sheet, sheetId, button, listRef } = useSelectSheet();
  const fromLabelClick = useLabelClick(id);

  const listGroups = toGroups(groups ?? [{ title: "", options: options ?? [] }], value);
  const items = allItems(listGroups);
  const rows = rowsWithActions(items, actions);
  const selected = items.findIndex((item) => item.selected);
  // Wie bei <select> meldet nur ein anderer Wert eine Änderung; denselben noch einmal zu wählen, schließt nur
  const optionList = useOptionList({
    rows,
    selected,
    keepOpen: keepOpen && !sheet,
    onSelect: (key) => key !== value && onChange(key),
    onPreview,
    onAction: (key) => actions.find((action) => action.key === key)?.run(),
  });

  useActiveVisible(optionList, listId, sheet);

  // Das Blatt steht im DOM in der Hülle; einen Tipp daneben fängt es selbst
  useClickOutside(wrapper, optionList.open, () => optionList.step({ type: "cancel" }));

  const { keyboard, setKeyboard, onKeys, fromPointer } = useKeyboardMode(useSelectKeys(optionList, rows, selected));

  return {
    listId,
    wrapper,
    sheet,
    sheetId,
    button,
    listRef,
    keyboard,
    listGroups,
    items,
    optionList,
    display: items[selected]?.closedLabel ?? items[selected]?.label ?? value,
    fieldName: useFieldName(id, label, optionList.open),
    onMouseMove: fromPointer,
    onKeyDown: onKeys,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (fromLabelClick.current) {
        fromLabelClick.current = false;
        event.currentTarget.focus();
        return;
      }
      // Safari fokussiert Knöpfe beim Klick nicht; ohne Fokus erreichten Tasten und Blur die offene Liste nicht
      event.currentTarget.focus();
      setKeyboard(false);
      optionList.step(optionList.open ? { type: "cancel" } : { type: "open", row: Math.max(selected, 0) });
    },
    onBlur: (event: FocusEvent<HTMLButtonElement>) => {
      // In die Fußzeile und ins Blatt darf der Fokus wandern, ohne dass die Liste schließt
      if (sheet || wrapper.current?.contains(event.relatedTarget as Node | null)) return;
      if (optionList.open) optionList.step({ type: "cancel" });
    },
  };
}

/**
 * Der aktive Eintrag rollt in die offene Liste, wenn Tasten oder Öffnen ihn wechseln, und wenn die Liste zwischen Popover
 * und Blatt wechselt: Sie hängt dann neu und stünde oben, Enter nähme einen Eintrag, den niemand sieht
 */
function useActiveVisible(optionList: { open: boolean; active: number }, listId: string, sheet: boolean) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: sheet löst das Rollen neu aus, die Liste hängt nach dem Wechsel neu
  useEffect(() => {
    if (optionList.open && optionList.active >= 0) scrollRowIntoList(optionId(listId, optionList.active));
  }, [optionList.open, optionList.active, listId, sheet]);
}

/** Wer zuletzt bewegt hat: Die Tastatur zeigt am aktiven Eintrag den Fokusring, die Maus nur die Tönung */
function useKeyboardMode(onKeyDown: (event: KeyboardEvent<HTMLElement>) => void) {
  const [keyboard, setKeyboard] = useState(false);
  const onKeys = (event: KeyboardEvent<HTMLElement>) => {
    setKeyboard(true);
    onKeyDown(event);
  };
  // Safari meldet mousemove auch, wenn die Liste unter dem ruhenden Zeiger rollt (pointerMoved)
  const fromPointer = (event: MouseEvent) => pointerMoved(event) && setKeyboard(false);
  return { keyboard, setKeyboard, onKeys, fromPointer };
}

/** Was das Blatt am Handy braucht: ob es gilt, seine id, der Knopf für den Fokus danach und die Liste für den Fokus darin */
function useSelectSheet() {
  return { sheet: useSheet(), sheetId: useId(), button: useRef<HTMLButtonElement>(null), listRef: useRef<HTMLDivElement>(null) };
}

/** Die offene Liste, am Handy (`on`) im Blatt */
function SelectSheet({
  on,
  id,
  title,
  list,
  button,
  onClose,
  children,
}: {
  on: boolean;
  id: string;
  title: string;
  list: RefObject<HTMLDivElement | null>;
  button: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!on || !children) return children;
  return (
    <OptionSheet id={id} title={title} initialFocus={list} returnFocus={button} onClose={onClose}>
      {children}
    </OptionSheet>
  );
}

/**
 * Der Name der offenen Liste kommt aus dem Label von `Field` (`<id>-label`), gelesen nach dem Öffnen statt im Render. Ein
 * Verweis per aria-labelledby auf dasselbe Label fände getByLabel bei offener Liste zweimal
 */
function useFieldName(id: string | undefined, label: string | undefined, open: boolean): string {
  const [labelText, setLabelText] = useState("");
  useLayoutEffect(() => {
    if (open && !label && id) setLabelText(document.getElementById(`${id}-label`)?.textContent ?? "");
  }, [open, label, id]);
  return label ?? (open ? labelText : "");
}

/**
 * Ein Druck außerhalb schließt die offene Liste, auch ohne blur: iOS nimmt einem Knopf den Fokus nicht, wenn man auf etwas
 * tippt, das keinen Fokus nimmt (wie MonthPicker und MoreActionsMenu)
 */
export function useClickOutside(wrapper: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) closeRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [wrapper, open]);
}

/** `aria-controls` nur bei offener Liste, mit den ids, die es gibt */
const ariaControls = (open: boolean, ids: (string | false)[]) => (open ? ids.filter(Boolean).join(" ") || undefined : undefined);

/** Die Optionen als Gruppen der Optionsliste; der Schlüssel eines Eintrags ist sein Wert */
function toGroups(groups: SelectGroup[], value: string | null): OptionGroup[] {
  return groups.map((group, index) => ({
    key: `g${index}`,
    ...(group.title ? { title: group.title } : {}),
    items: group.options.map((option) => ({
      key: option.value,
      label: option.label,
      ...(option.closedLabel !== undefined ? { closedLabel: option.closedLabel } : {}),
      description: option.description,
      disabledReason: option.disabledReason,
      selected: option.value === value,
    })),
  }));
}

/** Tasten auf dem Knopf (`selectKey`) und der Sprung per Buchstabe zum passenden Eintrag */
function useSelectKeys(optionList: ReturnType<typeof useOptionList>, rows: Row[], selected: number) {
  const options = rows.filter((row) => !row.action).length;
  const buffer = useRef<TypeaheadBuffer>({ text: "", time: 0 });

  function jumpTo(char: string) {
    buffer.current = continueTyping(buffer.current, char, Date.now());
    const target = jumpTarget(
      rows.flatMap((row) => (row.action ? [] : [row.label])),
      jumpStart({ open: optionList.open, active: optionList.active, selected, count: options }),
      buffer.current.text,
    );
    if (target < 0) return;
    optionList.step(optionList.open ? { type: "move", row: target } : { type: "open", row: target });
  }

  return function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    const keyResult = selectKey(
      event.key,
      { alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey },
      {
        open: optionList.open,
        active: optionList.active,
        count: options,
        actions: rows.length - options,
        selected,
        typing: isTyping(buffer.current, Date.now()),
      },
    );
    if (!keyResult) return;
    if (keyResult.prevent) event.preventDefault();
    if (keyResult.stop) event.stopPropagation();
    // Eine andere Taste beendet die Eingabe; „/“ und danach Esc und „s“ suchen „s“, nicht „/s“
    if (keyResult.action !== "type") buffer.current = { text: "", time: 0 };
    switch (keyResult.action) {
      case "open":
      case "move":
        return optionList.step({ type: keyResult.action, row: keyResult.row });
      case "select":
        return optionList.step({ type: "select", row: optionList.active, close: keyResult.close });
      case "cancel":
        return optionList.step({ type: "cancel" });
      case "type":
        return jumpTo(keyResult.char);
    }
  };
}
