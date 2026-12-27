import { kalenderjahrZeitraum, kalenderjahr } from "@haben/core";

/** Vorgabe für „Umsätze abrufen ab“ beim Verbinden einer Bank: der Jahresbeginn */
export function defaultFetchFrom(today: string): string {
  // Kalenderjahr: Abruf der Bank ab Jahresbeginn, technische Vorgabe
  return kalenderjahrZeitraum(kalenderjahr(today)).von;
}

/** Konto einer Verbindung, soweit es „Umsätze abrufen ab“ bestimmt; ohneAbruf: ausgeschlossen oder stillgelegt */
interface StoredAccount {
  syncedTo: string | null;
  fetchFrom?: string;
  fetchFromDerived?: true;
  ohneAbruf?: boolean;
}

/**
 * Der Tag, mit dem „Zugang ändern“ das Formular öffnet (#4211): der Konten, die Haben noch nicht abgerufen hat, denn nur
 * dort wirkt ein anderer, sonst der übrigen. Bei verschiedenen der früheste; ein Konto ohne gewählten Tag zählt als Vorgabe,
 * eines, das nur an seine Datei oder seinen früheren Abruf anschließt, gar nicht.
 */
export function storedFetchFrom(accounts: readonly StoredAccount[], today: string): string {
  const active = accounts.filter((a) => !a.ohneAbruf && !a.fetchFromDerived);
  const neverSynced = active.filter((a) => !a.syncedTo);
  const days = (neverSynced.length > 0 ? neverSynced : active).map((a) => a.fetchFrom);
  if (!days.every((day) => day !== undefined)) return defaultFetchFrom(today);
  return days.sort()[0] ?? defaultFetchFrom(today);
}

/**
 * Der Tag, den das Formular beim Verbinden mitschickt. Die Vorgabe geht nicht mit: Ohne gewählten Tag schließt der
 * erste Abruf nahtlos an Umsätze aus einer Datei an, auch wenn die im Vorjahr enden; mit dem Jahresbeginn fehlten
 * die Wochen dazwischen still. Nur ein selbst geänderter Tag (Umzug unter dem Jahr) gilt.
 */
export function fetchFromForConnect(value: string, today: string): string | null {
  return !value || value === defaultFetchFrom(today) ? null : value;
}

/** Was FinTS zum Tag mitschickt; stored: der vorbelegte bei „Zugang ändern“, sonst null. Ein geleertes Feld ändert ihn nicht. */
export function fetchFromFields(value: string, stored: string | null, today: string) {
  const day = value || stored || "";
  return { fetchFrom: fetchFromForConnect(day, today), fetchFromUnchanged: stored === null ? undefined : day === stored };
}
