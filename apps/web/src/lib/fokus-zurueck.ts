/**
 * Fokus zurück auf den Auslöser eines Dialogs, der ohne `close()` aus dem Dokument verschwindet; der Browser täte es nur
 * danach. Sperrt die Aktion den Auslöser, solange sie läuft, bekommt er ihn erst, wenn er frei ist: Einen gesperrten Knopf
 * kann niemand fokussieren.
 */
export function fokusZurueck(ausloeser: HTMLElement, optionen?: FocusOptions) {
  if (!ausloeser.matches(":disabled")) {
    ausloeser.focus(optionen);
    return;
  }
  const beobachter = new MutationObserver(() => {
    if (ausloeser.matches(":disabled")) return;
    beobachter.disconnect();
    // Hat die Seite den Fokus inzwischen selbst gesetzt, etwa nach einem Seitenwechsel, bleibt er dort
    if (document.activeElement === document.body) ausloeser.focus(optionen);
  });
  // Ein Feld, aus dem Enter den Dialog geöffnet hat, sperrt sein Fieldset; am Feld selbst ändert sich dabei nichts
  const fieldset = ausloeser.closest("fieldset[disabled]");
  for (const element of fieldset ? [ausloeser, fieldset] : [ausloeser]) beobachter.observe(element, { attributes: true, attributeFilter: ["disabled"] });
}
