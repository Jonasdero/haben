import type { PlaceholderCatalog } from "@haben/core";

/*
 * Platzhalter am Feld (PlaceholderField, DESIGN.md „Platzhalter am Feld“): Gruppen, Suche nach „{“ und Einfügen an der
 * Schreibmarke. Ohne DOM, damit die Tests es ohne Browser prüfen.
 */

/** Ein Platzhalter, wie das Feld ihn anbietet; `value` ist sein Wert in genau diesem Beleg, `""` heißt noch leer */
export interface PlaceholderItem {
  key: string;
  label: string;
  value?: string | undefined;
  description?: string | undefined;
}

export interface PlaceholderGroup {
  label: string;
  items: PlaceholderItem[];
}

/** Ein Treffer der Suche nach „{“: der Platzhalter mit dem Namen seiner Gruppe, ohne ihn bei nur einer Gruppe im Feld */
export interface PlaceholderHit extends PlaceholderItem {
  group?: string | undefined;
}

/** Gruppen aus einem Katalog, in seiner Reihenfolge; `values` sind die Werte im Beleg, ohne sie zeigt das Feld nur Namen */
export function placeholderGroups(catalog: PlaceholderCatalog, values?: Readonly<Record<string, string | undefined>>): PlaceholderGroup[] {
  const groups = new Map<string, PlaceholderItem[]>();
  for (const [key, spec] of Object.entries(catalog)) {
    const item: PlaceholderItem = { key, label: spec.label, description: spec.description, value: values?.[key] };
    groups.set(spec.group, [...(groups.get(spec.group) ?? []), item]);
  }
  return [...groups].map(([label, items]) => ({ label, items }));
}

/**
 * Alle Platzhalter der Gruppen, für die flache Liste nach „{“. Die Gruppe steht nur dabei, wenn das Feld mehr als eine
 * hat; sonst stünde an jeder Zeile dasselbe Wort.
 */
export function allPlaceholders(groups: readonly PlaceholderGroup[]): PlaceholderHit[] {
  const withGroup = groups.filter((group) => group.items.length > 0).length > 1;
  return groups.flatMap((group) => group.items.map((item) => (withGroup ? { ...item, group: group.label } : { ...item })));
}

/** Namen aller Platzhalter der Gruppen, etwa für die Prüfung auf unbekannte */
export const placeholderKeys = (groups: readonly PlaceholderGroup[]): string[] => allPlaceholders(groups).map((item) => item.key);

const fold = (text: string) => text.toLocaleLowerCase("de");

/**
 * Treffer für das nach „{“ Getippte: erst Namen, die so anfangen, dann Namen, die es enthalten, dann Platzhalter, deren
 * Bezeichnung es enthält („{iban“ findet {iban}, „{kunde“ auch „Name des Kunden“). Ohne Text alle.
 */
export function filterPlaceholders(groups: readonly PlaceholderGroup[], query: string): PlaceholderHit[] {
  const all = allPlaceholders(groups);
  const q = fold(query);
  if (!q) return all;
  const starts = all.filter((item) => fold(item.key).startsWith(q));
  const inKey = all.filter((item) => !starts.includes(item) && fold(item.key).includes(q));
  const inLabel = all.filter((item) => !starts.includes(item) && !inKey.includes(item) && fold(item.label).includes(q));
  return [...starts, ...inKey, ...inLabel];
}

/** Länge des Namens vor bzw. hinter einer Stelle: Buchstaben, Ziffern und Unterstrich wie in `placeholderNames` */
const nameBefore = (text: string, at: number) => /\w*$/.exec(text.slice(0, at))![0].length;
const nameAfter = (text: string, at: number) => /^\w*/.exec(text.slice(at))![0].length;

/**
 * Die offene Klammer vor der Schreibmarke und das seitdem Getippte, solange es nur aus Buchstaben, Ziffern und Unterstrich
 * besteht, wie ein Platzhaltername. Sonst null: nach einem Leerzeichen, einer schließenden Klammer oder ohne „{“.
 */
export function braceQuery(text: string, caret: number): { start: number; query: string } | null {
  const at = caret - nameBefore(text, caret);
  if (text[at - 1] !== "{") return null;
  return { start: at - 1, query: text.slice(at, caret) };
}

/** Ergebnis einer Einfügung: neuer Text und die Schreibmarke dahinter */
export interface PlaceholderEdit {
  text: string;
  caret: number;
  /** Was eingefügt wurde und welcher Bereich dafür ersetzt wird; damit setzt das Feld die Änderung mit Rückgängig ein */
  from: number;
  to: number;
  insert: string;
}

/** `{key}` an die Stelle der Auswahl; eine Auswahl wird ersetzt */
export function insertPlaceholder(text: string, from: number, to: number, key: string): PlaceholderEdit {
  const insert = `{${key}}`;
  return { text: text.slice(0, from) + insert + text.slice(to), caret: from + insert.length, from, to, insert };
}

/**
 * Den angefangenen Platzhalter ab der Klammer bei `start` vervollständigen und schließen. Steht die Schreibmarke mitten in
 * einem Namen, etwa „{bet|rag}“, ersetzt der Platzhalter auch den Rest bis zur schließenden Klammer, statt „{betrag}rag}“.
 * Ohne schließende Klammer bleibt das Wort hinter der Schreibmarke stehen: In „{nu|weiter“ ist es Text, kein Name.
 */
export function completePlaceholder(text: string, start: number, caret: number, key: string): PlaceholderEdit {
  const end = caret + nameAfter(text, caret);
  return insertPlaceholder(text, start, text[end] === "}" ? end + 1 : caret, key);
}

/** Satz für Platzhalter im Text, die das Feld nicht kennt; null ohne solche */
export function unknownPlaceholderHint(unknown: readonly string[]): string | null {
  if (unknown.length === 0) return null;
  const names = unknown.map((name) => `{${name}}`);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} und ${names.at(-1)}`;
  return `${list} kennt Haben hier nicht und lässt ${names.length === 1 ? "ihn" : "sie"} als Text stehen.`;
}
