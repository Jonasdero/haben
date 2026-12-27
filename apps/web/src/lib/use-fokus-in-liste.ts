import { useEffect, useRef } from "react";

interface Stelle {
  knopf: HTMLElement;
  karte: HTMLElement | null;
  /** Die Knöpfe der Karte, der nächste zuerst, dann die davor */
  weitere: HTMLElement[];
}

/**
 * Planung (#1611): Nimmt eine Aktion ihre eigene Zeile aus der Liste, geht der Fokus auf den nächsten Knopf derselben Karte, ohne weitere auf ihre
 * Überschrift, ohne Karte auf die der Tabelle (docs/barrierefreiheit.md). Der zurückgegebene Aufruf merkt sich den Knopf vor
 * der Aktion; scheitert sie, bleibt er stehen, und nichts passiert. Hat inzwischen etwas anderes den Fokus, bleibt er dort.
 */
export function useFokusInListe(gesperrt: boolean): (knopf: HTMLElement) => void {
  const stelle = useRef<Stelle | null>(null);
  // Nach jedem Rendern: Die Zeile geht erst mit den neuen Daten, und die übrigen Knöpfe sind bis zum Ende der Aktion gesperrt
  useEffect(() => {
    const { current } = stelle;
    if (!current || gesperrt || current.knopf.isConnected) return;
    stelle.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const { karte, weitere } = current;
    const ziel = weitere.find((k) => k.isConnected) ?? (karte?.isConnected ? karte.querySelector<HTMLElement>("h2") : document.getElementById("plan-titel"));
    ziel?.focus();
  });
  return (knopf) => {
    const karte = knopf.closest<HTMLElement>(".card");
    const alle = [...(karte?.querySelectorAll<HTMLElement>("button") ?? [])];
    const hier = alle.indexOf(knopf);
    stelle.current = { knopf, karte, weitere: [...alle.slice(hier + 1), ...alle.slice(0, hier).reverse()] };
  };
}
