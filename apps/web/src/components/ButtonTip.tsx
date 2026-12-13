import type { ReactNode } from "react";

/**
 * Name eines Knopfs nur mit Symbol, beim Überfahren und mit Tastaturfokus sofort sichtbar (styles.css, .btn-tip), statt des
 * `title` des Browsers, das spät kommt und am Touch-Gerät fehlt. Steht im Knopf; den Namen für Hilfstechnik trägt dessen
 * `aria-label`. `Esc` blendet ihn aus wie `NavTip` und den Hinweis am Status.
 */
export function ButtonTip({ children }: { children: ReactNode }) {
  return (
    <span className="btn-tip" aria-hidden="true">
      {children}
    </span>
  );
}
