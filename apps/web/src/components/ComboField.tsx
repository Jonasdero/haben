import type { ReactNode } from "react";

/**
 * Zwei Felder, die zusammen eine Angabe bilden, in einem Rahmen: etwa Menge und Einheit einer Position. Es bleiben zwei
 * Felder mit eigenem Namen (`aria-label`) und eigenem Platz in der Tab-Folge; `name` fasst sie für Screenreader zusammen. Eine
 * Gruppe statt `fieldset`, das eine sichtbare `legend` bräuchte: Den Namen zeigt der Spaltenkopf.
 */
export function ComboField({ name, children }: { name: string; children: ReactNode }) {
  return (
    <span className="combo-field" role="group" aria-label={name}>
      {children}
    </span>
  );
}
