import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";
import { useClickOutside } from "./Select.tsx";

/**
 * Fragezeichen neben einer Überschrift, das einen erklärenden Satz auf Abruf zeigt (DESIGN.md › Erklärung auf Abruf).
 * Er erscheint beim Überfahren und mit Tastaturfokus und bleibt, solange der Zeiger auf Knopf oder Text steht; ein Klick
 * oder Tipp heftet ihn an, damit er auch am Handy zu lesen ist. Esc und ein Klick daneben schließen ihn (WCAG 1.4.13).
 * Kein `title`: Der ließe sich nicht gestalten und erreichte die Tastatur nicht. Der Text hängt per `aria-describedby`
 * am Knopf, ein Screenreader liest ihn also auch, wenn er nicht zu sehen ist. Der Text steht unter der Zeile des
 * nächsten positionierten Vorfahren (`.titel-mit-erklaerung`), damit er am Handy nicht über den Rand ragt.
 */
export function Erklaerung({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  const wrapper = useRef<HTMLSpanElement>(null);
  const [offen, setOffen] = useState(false);
  const [angeheftet, setAngeheftet] = useState(false);
  const schliessen = () => {
    setOffen(false);
    setAngeheftet(false);
  };
  useClickOutside(wrapper, angeheftet, schliessen);
  useEffect(() => {
    const element = wrapper.current;
    // Der gemeinsame Escape-Handler der App schließt Hinweise auch bei Fokus außerhalb.
    const abbrechen = () => {
      setOffen(false);
      setAngeheftet(false);
    };
    element?.addEventListener("cancel", abbrechen);
    return () => element?.removeEventListener("cancel", abbrechen);
  }, []);

  return (
    <span
      ref={wrapper}
      className="erklaerung"
      onMouseEnter={() => setOffen(true)}
      onMouseLeave={(event) => angeheftet || event.currentTarget.contains(document.activeElement) || setOffen(false)}
    >
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        aria-label={name}
        aria-describedby={id}
        onFocus={() => setOffen(true)}
        onBlur={() => angeheftet || wrapper.current?.matches(":hover") || setOffen(false)}
        onClick={() => {
          setAngeheftet(!angeheftet);
          setOffen(!angeheftet);
        }}
      >
        <Icon name="help" size={16} />
      </button>
      <span id={id} role="tooltip" className="erklaerung-text" hidden={!offen}>
        {children}
      </span>
    </span>
  );
}
