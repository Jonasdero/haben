import { useEffect, useRef } from "react";

/**
 * Ref für ein Formular, das ein Knopf öffnet, der dabei verschwindet: Beim Erscheinen geht der Fokus ins erste Feld statt an
 * den Anfang der Seite (docs/barrierefreiheit.md).
 */
export function useErstesFeld<T extends HTMLElement>() {
  const bereich = useRef<T>(null);
  useEffect(() => {
    bereich.current?.querySelector<HTMLElement>("select, input")?.focus();
  }, []);
  return bereich;
}
