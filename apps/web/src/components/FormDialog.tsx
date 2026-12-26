import { type FocusEvent, useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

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

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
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
      onFocus={fokusSichtbarHalten}
      // React reicht das Absenden über das Portal an ein Formular weiter, in dem der Dialog im Baum steht (etwa der Stift der
      // Kontaktauswahl im Beleg oder in der Fremdrechnung); dieses schickte sonst mit ab
      onSubmit={(event) => event.stopPropagation()}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}

/**
 * Hält das Element mit Fokus über der stehenden Knopfzeile (WCAG 2.4.11). Der Browser scrollt beim Fokus nur, wenn das
 * Element ganz außer Sicht liegt; halb hinter der Knopfzeile bliebe es verdeckt, scroll-padding greift dann nicht.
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
