import { useLayoutEffect, useState } from "react";

/**
 * Breitenstufe eines Elements nach seiner Inhaltsbreite, gemessen mit ResizeObserver statt CSS `container-type`: Chromium 159
 * ließ Elemente in einem Size-Container im Editor vereinzelt weg, sie standen im DOM, waren aber nicht zu sehen (#2611, #2991).
 * `toStep` muss stabil bleiben (Funktion auf Modulebene oder `useCallback`), sonst misst jeder Render neu. Bis zur ersten
 * Messung, also auf dem Server und bis zur Hydrierung, gilt `initial`; ohne `initial` ist die Stufe so lange `undefined`, und
 * das CSS kann das Element nach dem Fenster ausrichten. `ref` ist ein Callback-Ref: So wird auch ein Element gemessen, das
 * erst später erscheint (angeheftete Spalte) oder ausgetauscht wird (Seitenansicht nach „Erneut versuchen“, #3008).
 */
export function useWidthStep<T extends string>(toStep: (px: number) => T, initial?: T) {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [step, setStep] = useState<T | undefined>(initial);
  // Im Layout-Effekt: Beim Einhängen im Client gilt die erste Messung schon beim ersten Zeichnen
  useLayoutEffect(() => {
    if (!element) return;
    const measure = (px: number) => {
      if (px > 0) setStep(toStep(px));
    };
    measure(contentWidth(element));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) measure(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, toStep]);
  return { ref, step };
}

/** Breite ohne Rahmen und Innenabstand, wie `contentRect` des ResizeObserver und `@container` sie messen */
function contentWidth(el: HTMLElement): number {
  const style = getComputedStyle(el);
  const edges = [style.borderLeftWidth, style.borderRightWidth, style.paddingLeft, style.paddingRight].map((px) => Number.parseFloat(px) || 0);
  return el.getBoundingClientRect().width - edges.reduce((sum, px) => sum + px, 0);
}
