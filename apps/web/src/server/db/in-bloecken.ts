export const BLOCK = 5000;

/** Zeilen je Einfügen. Dort zählt jede Spalte als eigener Wert: 1.000 Zeilen passen mit bis zu 65 Spalten in eine Anweisung */
export const ZEILEN_JE_BLOCK = 1000;

/**
 * Arbeitet eine lange Liste in Blöcken ab, einen nach dem anderen, und sammelt, was `abfrage` liefert: Der Treiber nimmt je Anweisung
 * höchstens 65.534 Werte. Beim Suchen ist jede Kennung ein Wert, beim Einfügen gilt `ZEILEN_JE_BLOCK`.
 */
export async function inBloecken<E, T>(werte: readonly E[], abfrage: (block: E[]) => Promise<T[]>, groesse = BLOCK): Promise<T[]> {
  const result: T[] = [];
  // let: Cursor über die Blöcke
  for (let i = 0; i < werte.length; i += groesse) result.push(...(await abfrage(werte.slice(i, i + groesse))));
  return result;
}
