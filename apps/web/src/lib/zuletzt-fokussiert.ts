const merker: { element: HTMLElement | null } = { element: null };

if (typeof document !== "undefined") {
  document.addEventListener("focusin", (event) => {
    if (event.target instanceof HTMLElement) merker.element = event.target;
  });
}

/** Das Element, das zuletzt den Fokus bekam: Sperrt eine Aktion es, nimmt der Browser ihm den Fokus und meldet nicht, wem */
export const zuletztFokussiert = (): HTMLElement | null => merker.element;
