/*
 * Platzhalter wie {nummer} in Texten, die Haben erst beim Erzeugen füllt. Jede Stelle, die Platzhalter ersetzt, nennt ihre
 * Menge mit `PlaceholderSpec` neben der Ersetzung; die Oberfläche zeigt sie am Feld (PlaceholderField in apps/web).
 */

/** Ein Platzhalter für die Oberfläche: kurzer Name, Gruppe im Menü und, wo nötig, ein Zusatz, der in Klammern dahinter steht */
export interface PlaceholderSpec {
  label: string;
  /** Gruppe im Menü am Feld, etwa „Beleg“ oder „Bankverbindung“; bei wenigen Platzhaltern genügt eine */
  group: string;
  description?: string;
}

/** Platzhalter mit ihrem Namen ohne Klammern als Schlüssel, in der Reihenfolge der Anzeige */
export type PlaceholderCatalog<K extends string = string> = Readonly<Record<K, PlaceholderSpec>>;

const NAME = /\{(\w+)\}/g;

/** Namen der Platzhalter im Text, wie die Ersetzung sie sucht (`fillTemplate`): `{name}` aus Buchstaben, Ziffern und Unterstrich */
export function placeholderNames(text: string): string[] {
  return [...text.matchAll(NAME)].map((match) => match[1]!);
}

/** Platzhalter im Text, die der Katalog nicht kennt, jeder einmal, in der Reihenfolge des Texts */
export function unknownPlaceholders(text: string, known: Iterable<string>): string[] {
  const set = new Set(known);
  return [...new Set(placeholderNames(text).filter((name) => !set.has(name)))];
}

/** Nur die genannten Platzhalter eines Katalogs, in dessen Reihenfolge */
export function pickPlaceholders<K extends string>(catalog: PlaceholderCatalog<K>, keys: readonly K[]): PlaceholderCatalog<K> {
  return Object.fromEntries(Object.entries<PlaceholderSpec>(catalog).filter(([key]) => keys.includes(key as K))) as PlaceholderCatalog<K>;
}
