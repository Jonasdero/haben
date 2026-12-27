interface PlanPostenKnopfProps {
  name: string;
  text: string;
  busy: boolean;
  onClick: (knopf: HTMLElement) => void;
}

/**
 * „Übernehmen“ und „Nicht einplanen“ (#1611): Die Zeile verschwindet, die nächste rückt unter den Zeiger, und ihr Knopf bekommt den
 * Fokus. Der zweite Klick eines Doppelklicks und eine gehaltene Eingabetaste träfen deshalb den nächsten Posten.
 */
export function PlanPostenKnopf({ name, text, busy, onClick }: PlanPostenKnopfProps) {
  return (
    <button
      type="button"
      className="btn btn-sm"
      disabled={busy}
      aria-label={name}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.repeat) e.preventDefault();
      }}
      onClick={(e) => {
        if (e.detail < 2) onClick(e.currentTarget);
      }}
    >
      {text}
    </button>
  );
}
