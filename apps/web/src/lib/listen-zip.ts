/*
 * Gefilterte Liste als ZIP (#4059): was Seite und Server gemeinsam brauchen. Die Adresse trägt den Filter der Liste,
 * der Server wendet ihn mit denselben Funktionen noch einmal an.
 */

/** Höchstens so viele Einträge packt eine ZIP; mehr sind ein Fall für das Jahresarchiv oder einen kleineren Zeitraum */
export const LISTEN_ZIP_GRENZE = 500;

/** `/api/rechnungen-zip?suche=…&von=…`, ohne leere Angaben */
export function listenZipAdresse(pfad: string, filter: Record<string, string | undefined>): string {
  const params = new URLSearchParams(Object.entries(filter).filter((angabe): angabe is [string, string] => Boolean(angabe[1])));
  return params.size > 0 ? `${pfad}?${params}` : pfad;
}
