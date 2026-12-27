import { useEffect, useRef } from "react";
import { gesperrtVonAktion } from "./fokus-woanders.ts";
import { zuletztFokussiert } from "./zuletzt-fokussiert.ts";

/**
 * Ein Feld, das während einer Aktion gesperrt wird (`fieldset disabled`), verliert den Fokus. Bleibt das Formular danach
 * stehen, weil die Aktion fehlschlug, kommt der Fokus wieder dorthin, wo er beim Sperren war (#1148). Baut die Seite das
 * Formular nach Erfolg neu auf, ist das alte Feld weg, und nichts passiert; ebenso, wenn inzwischen etwas anderes den
 * Fokus hat, etwa ein Feld mit Fehler, oder dort schon die nächste Aktion läuft und ihn selbst zurückgibt (#4246).
 * Die Seite rollt dabei nicht, sonst wäre die Meldung zur Aktion gleich wieder aus dem Bild.
 */
export function useFokusNachSperre(gesperrt: boolean) {
  const vorher = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (gesperrt) {
      // Nicht `activeElement`: Beim Sperren hat der Browser dem Feld den Fokus schon genommen
      vorher.current = zuletztFokussiert();
      return;
    }
    const feld = vorher.current;
    vorher.current = null;
    const frei = (document.activeElement === null || document.activeElement === document.body) && !gesperrtVonAktion();
    if (feld?.isConnected && frei) feld.focus({ preventScroll: true });
  }, [gesperrt]);
}
