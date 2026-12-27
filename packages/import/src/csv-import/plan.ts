/**
 * Aus den gelesenen Zeilen den Plan des Imports: fehlerhafte Zeilen, Dubletten (gegen den Bestand und innerhalb der
 * Datei) und neue Datensätze. Übernommen werden nur die neuen; nichts wird doppelt angelegt oder überschrieben.
 */

/** Merkmal, an dem ein Datensatz wiedererkannt wird, etwa die Kundennummer */
export interface DuplicateKey {
  /** „Kundennummer“, „E-Mail“ … */
  label: string;
  /** Normalisiert verglichen (klein, ohne Leerraum am Rand) */
  value: string;
  /** Eindeutiger Vergleichswert bei zusammengesetzten Merkmalen, die Vorschau zeigt weiterhin value. */
  identity?: string;
}

export interface RowCandidate<T> {
  line: number;
  /** Was die Vorschau je Zeile zeigt, etwa der Name */
  title: string;
  value: T | null;
  errors: string[];
  /** Was die Vorschau an einer neuen Zeile nennt, die übernommen wird, etwa ein gekürzter Tag */
  hint?: string | null;
  keys: DuplicateKey[];
  /** Schlüssel, unter denen eine neue Zeile in derselben Datei wiedergefunden werden kann. Standard: keys. */
  rememberKeys?: DuplicateKey[];
}

export type PlannedRow<T> =
  | { line: number; title: string; status: "neu"; value: T; message: string | null }
  /** `createAnyway` steht nur da, wenn sich die Zeile trotzdem anlegen lässt */
  | { line: number; title: string; status: "dublette"; value: null; message: string; createAnyway?: T }
  | { line: number; title: string; status: "fehler"; value: null; message: string };

export function duplicateKey(label: string, value: string | null | undefined): DuplicateKey[] {
  const normalized = (value ?? "").trim().toLowerCase();
  return normalized ? [{ label, value: normalized }] : [];
}

const id = (key: DuplicateKey) => `${key.label}\u0000${key.identity ?? key.value}`;

/** Merkmale der Zeilen, die angelegt werden, mit der ersten Zeile, die sie trägt */
function linesByKey() {
  const lines = new Map<string, number>();
  return {
    remember: (keys: readonly DuplicateKey[], line: number) => {
      for (const key of keys) if (!lines.has(id(key))) lines.set(id(key), line);
    },
    has: (key: DuplicateKey) => lines.has(id(key)),
    message: (key: DuplicateKey) => `Wie Zeile ${lines.get(id(key))} (${key.label} ${key.value})`,
  };
}

/**
 * `sharedLabel` nennt ein Merkmal, das auch zwei verschiedene Datensätze tragen dürfen, etwa die E-Mail-Adresse zweier Firmen
 * derselben Person (#4167). Stimmt ein anderes mit überein, nennt die Meldung dieses.
 */
export function planRows<T>(candidates: readonly RowCandidate<T>[], existing: readonly DuplicateKey[], sharedLabel?: string): PlannedRow<T>[] {
  const known = new Set(existing.map(id));
  const inFile = linesByKey();
  const plan = candidates.map((row): PlannedRow<T> => {
    const base = { line: row.line, title: row.title };
    if (row.errors.length > 0 || row.value === null) return { ...base, status: "fehler", value: null, message: row.errors.join("; ") };
    const unique = row.keys.filter((k) => k.label !== sharedLabel);
    for (const keys of [unique, row.keys]) {
      const stored = keys.find((k) => known.has(id(k)));
      if (stored) return { ...base, status: "dublette", value: null, message: `Gibt es schon (${stored.label} ${stored.value})` };
      const twice = keys.find(inFile.has);
      if (twice) return { ...base, status: "dublette", value: null, message: inFile.message(twice) };
    }
    inFile.remember(row.rememberKeys ?? row.keys, row.line);
    return { ...base, status: "neu", value: row.value, message: row.hint ?? null };
  });
  return sharedLabel === undefined ? plan : offerShared(plan, candidates, known, sharedLabel);
}

/**
 * Dubletten, bei denen allein `sharedLabel` übereinstimmt, lassen sich trotzdem anlegen. Verglichen wird auch mit neuen Zeilen
 * weiter unten und mit früheren solchen Dubletten: So ändert eine Wahl an keiner anderen Zeile etwas, und die Vorschau stimmt
 * mit dem Import überein.
 */
function offerShared<T>(plan: readonly PlannedRow<T>[], candidates: readonly RowCandidate<T>[], known: ReadonlySet<string>, sharedLabel: string) {
  const unique = candidates.map((row) => row.keys.filter((k) => k.label !== sharedLabel));
  const taken = linesByKey();
  for (const [i, row] of plan.entries()) if (row.status === "neu") taken.remember(unique[i]!, row.line);
  return plan.map((row, i): PlannedRow<T> => {
    const { value, hint } = candidates[i]!;
    if (row.status !== "dublette" || value === null || unique[i]!.some((k) => known.has(id(k)))) return row;
    const twice = unique[i]!.find(taken.has);
    if (twice) return { ...row, message: taken.message(twice) };
    taken.remember(unique[i]!, row.line);
    return { ...row, message: [row.message, hint].filter(Boolean).join("; "), createAnyway: value };
  });
}

export function planCounts(rows: readonly PlannedRow<unknown>[]): { neu: number; dublette: number; fehler: number } {
  return {
    neu: rows.filter((r) => r.status === "neu").length,
    dublette: rows.filter((r) => r.status === "dublette").length,
    fehler: rows.filter((r) => r.status === "fehler").length,
  };
}
