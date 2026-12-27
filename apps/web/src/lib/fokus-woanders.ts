import type { Notice } from "./use-action.ts";
import { zuletztFokussiert } from "./zuletzt-fokussiert.ts";

/** Was zuletzt den Fokus hatte und jetzt gesperrt ist: Dort läuft eine Aktion, die ihn danach selbst zurückgibt */
export function gesperrtVonAktion(): Element | null {
  const zuletzt = zuletztFokussiert();
  return zuletzt?.isConnected && zuletzt.matches(":disabled") ? zuletzt : null;
}

/**
 * Arbeitet man inzwischen außerhalb von `bereich`? Dann holt eine Aktion, die ihren Auslöser entfernt hat, den Fokus nicht
 * zurück. Auf body, <main> oder einem Dialog selbst ist er nur verloren, etwa in Safari nach einem Klick auf einen Knopf.
 */
export function fokusWoanders(bereich: Element | null): boolean {
  const aktiv = document.activeElement;
  const element = aktiv === null || aktiv.matches("body, main, dialog") ? gesperrtVonAktion() : aktiv;
  return element !== null && !bereich?.contains(element);
}

/**
 * Erfolg einer Aktion, nach der ihr Auslöser fehlt oder gesperrt bleibt: Der Fokus geht auf die Meldung, außer man arbeitet
 * inzwischen außerhalb von `weg`, dem, was mit der Aktion verschwindet. Dann rollt die Seite auch nicht zur Meldung: Das Feld,
 * in dem man gerade tippt, bliebe sonst nicht im Bild
 */
export function meldungMitFokus(text: string, weg: Element | null): NonNullable<Notice> {
  return { tone: "ok", text, ...(fokusWoanders(weg) ? { ruhig: true } : { fokus: true }) };
}
