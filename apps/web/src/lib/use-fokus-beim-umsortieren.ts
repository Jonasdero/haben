import { useLayoutEffect, useRef } from "react";

/**
 * Ändert sich die Reihenfolge einer Liste, hängt React Zeilen im DOM um, und das Element mit dem Fokus verliert ihn dabei.
 * In der Komponente mit der Liste aufgerufen, gibt der Hook ihn zurück, auch mitten im Tippen in einem Feld der Liste, und
 * holt das Element wieder ins Bild, wenn seine Zeile weit gewandert ist. Das Ergebnis ist der `ref` der Liste.
 */
export function useFokusBeimUmsortieren<T extends HTMLElement>(reihenfolge: string) {
  const liste = useRef<T>(null);
  const zuletzt = useRef(reihenfolge);
  // Beim Rendern gelesen: Im Effekt sind die Zeilen schon umgehängt
  const vorher = typeof document === "undefined" ? null : document.activeElement;
  useLayoutEffect(() => {
    if (vorher instanceof HTMLElement && vorher.isConnected && document.activeElement === document.body) vorher.focus({ preventScroll: true });
    if (zuletzt.current === reihenfolge) return;
    zuletzt.current = reihenfolge;
    const aktiv = document.activeElement;
    if (aktiv && liste.current?.contains(aktiv)) aktiv.scrollIntoView({ block: "nearest" });
  });
  return liste;
}
