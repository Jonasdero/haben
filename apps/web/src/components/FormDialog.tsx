import { type FocusEvent, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { fokusZurueck } from "../lib/fokus-zurueck.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";

type FormDialogProps = {
  title: string;
  onClose: () => void;
  /** Escape schließt nicht, solange das Formular speichert: Sonst sähe niemand einen Fehler, und „Abbrechen“ ist auch gesperrt */
  gesperrt?: boolean;
  children: ReactNode;
};

/**
 * Formular in einem modalen <dialog>, ohne das Formular zu verlassen, in dem die Eingabe gebraucht wird. Er hält den
 * Fokus und schließt mit Escape; er hängt am body, weil sein Formular sonst in einem anderen Formular stünde. Geschlossen
 * steht er gar nicht im Dokument, damit sein Name kein Feld der Seite überdeckt.
 */
export function FormDialog({ open, ...props }: FormDialogProps & { open: boolean }) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(<OpenFormDialog {...props} />, document.body);
}

function OpenFormDialog({ title, onClose, gesperrt = false, children }: FormDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // Eigene ID je Dialog: Öffnet ein Dialog einen zweiten (Nachricht aus „Alle Nachrichten“), nennt sonst der Name des
  // ersten auch den zweiten
  const titleId = useId();
  const knopfzeileMessen = useKnopfzeilenHoehe(ref);
  const ausloeser = useRef<Element | null>(null);
  // Scheitert das Speichern, bleibt der Dialog offen, und der Fokus kommt auf den eben noch gesperrten Knopf zurück
  useFokusNachSperre(gesperrt);

  useEffect(() => {
    // „Abbrechen“ und das Absenden nehmen den Dialog aus dem Dokument, ohne close(). Hat die Seite den Fokus mit dem
    // Schließen selbst gesetzt, bleibt er dort
    return () => {
      const ziel = ausloeser.current;
      if (ziel instanceof HTMLElement && document.activeElement === document.body) fokusZurueck(ziel, { preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    ausloeser.current = document.activeElement;
    dialog.showModal();
    // Scrollt das Formular, macht Chrome es selbst fokussierbar, und showModal() fokussiert dann das Formular statt des
    // ersten Felds; dann bekommt das erste Feld den Fokus, wie bei einem Dialog, der nicht scrollt
    if (document.activeElement === dialog.querySelector(":scope > form")) {
      dialog.querySelector<HTMLElement>(':scope > form :is(input:not([type="hidden"]), select, textarea):not(:disabled)')?.focus();
    }
  }, []);

  return (
    <dialog
      ref={ref}
      className="form-dialog"
      aria-labelledby={titleId}
      closedby={gesperrt ? "none" : undefined}
      // Für Browser ohne `closedby`; allein genügt es nicht, Chrome schließt beim zweiten Escape trotzdem
      onCancel={(event) => {
        if (gesperrt && event.target === event.currentTarget) event.preventDefault();
      }}
      // React reicht `close` über das Portal an einen Dialog weiter, in dem dieser im Baum steht (Nachricht aus „Alle n
      // Nachrichten“); nur das eigene Schließen zählt, sonst ginge der äußere mit zu
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onFocus={(event) => {
        knopfzeileMessen();
        fokusSichtbarHalten(event);
      }}
      // React reicht das Absenden über das Portal an ein Formular weiter, in dem der Dialog im Baum steht (etwa der Stift der
      // Kontaktauswahl im Beleg oder in der Fremdrechnung); dieses schickte sonst mit ab
      onSubmit={(event) => event.stopPropagation()}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}

const KNOPFZEILE = ":scope > form > .actions:last-child";

/**
 * Höhe der stehenden Knopfzeile als `--dialog-footer-hoehe` am Dialog: So weit über ihr hält der Browser ein Feld beim
 * Tippen. Am Handy kann sie umbrechen, beim Drehen auch ohne neuen Fokus (#4123). Die Rückgabe sucht die Knopfzeile neu,
 * denn manches Formular zeigt sie erst später.
 */
function useKnopfzeilenHoehe(ref: RefObject<HTMLDialogElement | null>): () => void {
  const beobachter = useRef<ResizeObserver | null>(null);
  const beobachtet = useRef<Element | null>(null);
  useEffect(
    () => () => {
      beobachter.current?.disconnect();
      beobachtet.current = null;
    },
    [],
  );
  return () => {
    const dialog = ref.current;
    const knopfzeile = dialog?.querySelector(KNOPFZEILE);
    if (!dialog || !knopfzeile || knopfzeile === beobachtet.current || typeof ResizeObserver === "undefined") return;
    beobachter.current?.disconnect();
    beobachtet.current = knopfzeile;
    beobachter.current = new ResizeObserver(() => {
      // Eine ausgetauschte Zeile meldet zum Schluss 0
      if (knopfzeile.isConnected) dialog.style.setProperty("--dialog-footer-hoehe", `${knopfzeile.getBoundingClientRect().height}px`);
    });
    beobachter.current.observe(knopfzeile);
  };
}

/**
 * Hält das Element mit Fokus über der stehenden Knopfzeile (WCAG 2.4.11). Der Browser scrollt beim Fokus nur, wenn das
 * Element ganz außer Sicht liegt; halb hinter der Knopfzeile bliebe es verdeckt, scroll-padding greift dann nicht. Beim
 * Tippen greift es, dafür misst `useKnopfzeilenHoehe`.
 */
function fokusSichtbarHalten(event: FocusEvent<HTMLDialogElement>) {
  const form = event.currentTarget.querySelector<HTMLElement>(":scope > form");
  const knopfzeile = form?.querySelector(":scope > .actions:last-child");
  const ziel = event.target;
  // Das Formular selbst bekommt den Fokus, wenn es scrollt (Chrome macht Scrollbereiche fokussierbar, showModal() nimmt
  // dann es statt des ersten Felds); dann nichts verschieben, sonst rutscht das erste Feld aus dem Bild
  if (!form || !knopfzeile || !(ziel instanceof Element) || ziel === form || !form.contains(ziel) || knopfzeile.contains(ziel)) return;
  // Der FilePicker versteckt sein <input type="file">; zu sehen ist der Knopf daneben
  const sichtbar = (ziel.closest(".file-picker") ?? ziel).getBoundingClientRect();
  const unten = knopfzeile.getBoundingClientRect().top - 16;
  const oben = form.getBoundingClientRect().top + 16;
  if (sichtbar.bottom > unten) form.scrollTop += sichtbar.bottom - unten;
  else if (sichtbar.top < oben) form.scrollTop -= oben - sichtbar.top;
}
