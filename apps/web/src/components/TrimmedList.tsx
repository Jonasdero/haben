import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Notice } from "../lib/use-action.ts";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

/** Bis zu so vielen Einträgen steht die Liste ganz da */
export const ALL_UP_TO = 6;
/** Bis zu so vielen Einträgen klappt der Rest in der Liste auf, darüber öffnet er einen Dialog */
export const INLINE_UP_TO = 20;
/** So viele Einträge stehen vorn, wenn die Liste gekürzt ist */
export const LEADING = 5;

export type TrimMode = "all" | "inline" | "dialog";

/**
 * Wie eine Liste nach ihrer Länge steht (DESIGN.md, Aufklappen, #355): bis 6 ganz, sonst die ersten 5; bis 20 klappt der
 * Rest unter „n weitere“ in der Liste auf, ab 21 stehen alle in einem Dialog, damit die Seite nicht um 16 Zeilen und mehr
 * wächst. Bei 6 lohnt das Kürzen nicht: Die Zeile „1 weitere“ wäre so hoch wie der Eintrag selbst.
 */
export function trimMode(count: number): TrimMode {
  if (count <= ALL_UP_TO) return "all";
  return count <= INLINE_UP_TO ? "inline" : "dialog";
}

/** Wie viele Einträge ohne Klick zu sehen sind */
export const shownAtFirst = (count: number) => (trimMode(count) === "all" ? count : LEADING);

/**
 * Liste, die sich nach ihrer Länge kürzt (`trimMode`). Die Einträge stehen ohne eigenen Rahmen nebeneinander im Elternteil,
 * wie die Zeilen von „Zu erledigen“; für Tabellen ist sie nicht gedacht. `noun` ist die Mehrzahl für „Alle 24 Aufgaben“,
 * `title` die Überschrift des Dialogs. `notice` ist die Meldung der Seite: Kommt sie bei offenem Dialog dazu, steht sie auch
 * darin, denn auf der Seite liegt sie dahinter.
 */
export function TrimmedList<T>({
  items,
  renderItem,
  noun,
  title,
  notice = null,
}: {
  items: readonly T[];
  renderItem: (item: T) => ReactNode;
  noun: string;
  title: string;
  notice?: Notice;
}) {
  const [restOpen, setRestOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  // Eine Meldung von vor dem Öffnen gehört zu keiner Aktion im Dialog
  const [earlierNotice, setEarlierNotice] = useState<Notice>(null);
  const mode = trimMode(items.length);
  const anchor = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  // Verschwindet im Dialog die Zeile mit dem Fokus (Aufgabe erledigt), bleibt der Fokus im Dialog, auf „Schließen“
  // biome-ignore lint/correctness/useExhaustiveDependencies: läuft bewusst, wenn sich die Zahl der Einträge ändert
  useEffect(() => {
    const close = closeRef.current;
    if (dialogOpen && close && !close.closest("dialog")?.contains(document.activeElement)) close.focus();
  }, [dialogOpen, items.length]);
  function openDialog() {
    setEarlierNotice(notice);
    setDialogOpen(true);
  }
  function closeDialog() {
    setDialogOpen(false);
    // Gibt es den Auslöser nicht mehr (unter 21 gefallen), fiele der Fokus auf den Seitenanfang: dann auf „n weitere“
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-trimmed="${anchor}"]`)?.focus();
    });
  }
  const restId = useId();
  return (
    <>
      {mode === "all" ? items.map(renderItem) : items.slice(0, LEADING).map(renderItem)}
      {/* Ein Knopf für „n weitere“ und „Alle n …“ an derselben Stelle: Wächst die Liste über 20 (ein Abruf läuft), bleibt
          es dasselbe Element, und der Fokus darauf geht nicht verloren */}
      {mode !== "all" && (
        <button
          type="button"
          className={mode === "inline" ? "trimmed-more" : "link-button trimmed-all"}
          data-trimmed={anchor}
          aria-expanded={mode === "inline" ? restOpen : undefined}
          aria-controls={mode === "inline" ? restId : undefined}
          aria-haspopup={mode === "dialog" ? "dialog" : undefined}
          onClick={() => (mode === "inline" ? setRestOpen(!restOpen) : openDialog())}
        >
          {mode === "inline" ? `${items.length - LEADING} weitere` : `Alle ${items.length} ${noun}`}
        </button>
      )}
      {mode === "inline" && <InlineRest id={restId} rest={items.slice(LEADING)} renderItem={renderItem} open={restOpen} onOpen={setRestOpen} />}
      {/* Immer an derselben Stelle: Fällt die Liste bei offenem Dialog unter 21 (Aufgabe darin erledigt), bleibt er offen, bis
          ihn jemand schließt, statt samt Fokus aus dem Dokument zu fallen */}
      <FormDialog open={dialogOpen} title={title} onClose={closeDialog}>
        <form method="dialog" noValidate className="trimmed-dialog">
          {notice && notice !== earlierNotice && (
            <div className="trimmed-dialog-notice">
              <NoticeBanner notice={notice} />
            </div>
          )}
          <div className="trimmed-dialog-items">{items.map(renderItem)}</div>
          <div className="actions">
            <button ref={closeRef} type="submit" className="btn">
              Schließen
            </button>
          </div>
        </form>
      </FormDialog>
    </>
  );
}

/**
 * Der Rest unter „n weitere“ (der Knopf steht in `TrimmedList`). Zugeklappt steht er als `hidden="until-found"` im Dokument: Die Suche der Seite findet ihn
 * und klappt ihn auf (`beforematch`), wie einen Abschnitt zum Aufklappen. Der Server liefert ein schlichtes `hidden`,
 * React kennt den Wert `until-found` noch nicht; nach dem Laden setzt ihn der Effekt.
 */
function InlineRest<T>({
  id,
  rest,
  renderItem,
  open,
  onOpen,
}: {
  id: string;
  rest: readonly T[];
  renderItem: (item: T) => ReactNode;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || open) return;
    element.setAttribute("hidden", "until-found");
    const found = () => onOpen(true);
    element.addEventListener("beforematch", found);
    return () => element.removeEventListener("beforematch", found);
  }, [open, onOpen]);
  return (
    <div ref={ref} id={id} className="trimmed-rest" hidden={!open}>
      {rest.map(renderItem)}
    </div>
  );
}
