/** Höchstens so viele Einträge je Aufruf, wie die Server-Funktionen von „Alle eindeutigen übernehmen“ annehmen (`EINDEUTIGE` in server/functions/inbox.ts) */
export const JE_AUFRUF = 200;

/** Teilt viele Einträge auf Aufrufe zu höchstens `groesse` auf, nacheinander, und hängt die Ergebnisse in der Reihenfolge aneinander */
export async function inPaketen<T>(ids: readonly string[], aufruf: (ids: string[]) => Promise<T[]>, groesse = JE_AUFRUF): Promise<T[]> {
  const pakete = Array.from({ length: Math.ceil(ids.length / groesse) }, (_, n) => ids.slice(n * groesse, (n + 1) * groesse));
  const ergebnis: T[] = [];
  for (const paket of pakete) ergebnis.push(...(await aufruf(paket)));
  return ergebnis;
}
