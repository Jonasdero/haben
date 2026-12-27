/** Wie oft die echte Vorschau neu gesetzt wird: mindestens 0,5 s Pause, bei langsamen Rechnern das Doppelte der letzten Renderzeit */
export const RENDER_MIN_DELAY_MS = 500;
/** Länger als das rendert nur noch auf Knopfdruck, sonst käme das Tippen nicht hinterher */
export const RENDER_MANUAL_ABOVE_MS = 2000;

export const renderDelay = (lastMs: number): number => Math.max(RENDER_MIN_DELAY_MS, lastMs * 2);

export const rendersOnDemand = (lastMs: number): boolean => lastMs > RENDER_MANUAL_ABOVE_MS;

/**
 * Nach einem Lauf: Passt das Blatt zum Formular, ist es fertig. Ist das Formular zu einem Stand zurückgekehrt, dessen
 * Blatt schon gemerkt ist und darum schon zu sehen ist (eine Probe ist zu Ende), wird der Lauf verworfen. Sonst bleibt
 * bei langsamen Läufen der Knopf, bei schnellen wird gleich neu gesetzt; die Entprellung der Eingabe hatte noch mit der
 * alten Renderzeit gerechnet. Während einer Probe setzt die Vorschau immer neu: Der Knopf schlösse die Liste.
 */
export function afterRender(
  renderedKey: string,
  currentKey: string,
  ms: number,
  currentRemembered = false,
  previewing = false,
): "fertig" | "discard" | "knopf" | "neu" {
  if (renderedKey === currentKey) return "fertig";
  if (currentRemembered) return "discard";
  return rendersOnDemand(ms) && !previewing ? "knopf" : "neu";
}

/**
 * Was ein neuer Stand des Formulars auslöst: ein gemerktes Blatt sofort, auf einem langsamen Rechner beim Tippen den
 * Knopf „Aktualisieren“, sonst (und während einer Probe immer) ein neues Blatt nach der Entprellung
 */
export function nextStep({ remembered, lastMs, previewing }: { remembered: boolean; lastMs: number; previewing: boolean }): "remembered" | "button" | "render" {
  if (remembered) return "remembered";
  return rendersOnDemand(lastMs) && !previewing ? "button" : "render";
}

/**
 * Gesetzte Blätter je Stand des Formulars, höchstens so viele, die zuletzt gesetzten zuletzt; gibt die verdrängten zurück.
 * 16 Plätze: mehr als die Liste „Schrift“ Einträge hat, so verdrängt keine Reihe von Proben das Blatt der gewählten
 */
export function rememberSheet<T>(remembered: Map<string, T>, key: string, sheet: T, limit = 16): T[] {
  const evicted: T[] = [];
  const previous = remembered.get(key);
  if (previous !== undefined && previous !== sheet) evicted.push(previous);
  remembered.delete(key);
  remembered.set(key, sheet);
  for (const [oldKey, oldSheet] of remembered) {
    if (remembered.size <= limit) break;
    remembered.delete(oldKey);
    evicted.push(oldSheet);
  }
  return evicted;
}

const PREVIEW_FAILED = "Die Vorschau ließ sich nicht erzeugen.";
/** Texte, mit denen fetch einen Netzfehler meldet: Chromium, Firefox, Safari */
const NETWORK_ERROR = /^(Failed to fetch|NetworkError when attempting to fetch resource\.|Load failed)$/;
/**
 * Fehlerseite des Reverse Proxys, solange Haben neu startet: TanStack Start wirft den Text einer Antwort ohne eigenes
 * Format (serverFnFetcher), also das HTML von nginx, „Invariant failed“ beim leeren 502 von Caddy oder den Text von
 * Traefik: den Statustext, ohne gesunden Container (Provider Docker, Kubernetes) das 404 von Go, mit allowEmptyServices
 * „no available server“, beide mit Zeilenumbruch. Meldungen von Haben sind nie HTML.
 */
const PROXY_PAGE = /^\s*<|^Invariant failed|^(Bad Gateway|Service Unavailable|Gateway Timeout|404 page not found|no available server)\s*$/;

/** Ob statt Haben das Netz oder der Proxy davor geantwortet hat; der Text davon ist keine Meldung für Benutzer */
export const nichtErreichbar = (error: Error): boolean => (error instanceof TypeError && NETWORK_ERROR.test(error.message)) || PROXY_PAGE.test(error.message);

/**
 * Meldung, wenn das Blatt nicht gesetzt werden kann (#1147): immer zuerst der eigene Satz, damit sie sich von einer
 * Meldung zum Speichern unterscheidet. Eine Meldung des Servers (Fachfehler oder „Interner Fehler“) steht dahinter,
 * statt eines Netzfehlers des Browsers oder einer Fehlerseite des Proxys ein deutscher Satz.
 */
export function previewFailure(error: unknown): string {
  if (!(error instanceof Error) || !error.message) return PREVIEW_FAILED;
  if (nichtErreichbar(error)) return `${PREVIEW_FAILED} Haben ist gerade nicht erreichbar.`;
  // renderPreview beginnt seine Meldung schon mit dem Satz
  return error.message.startsWith(PREVIEW_FAILED) ? error.message : `${PREVIEW_FAILED} ${error.message}`;
}

/** Ob der Fehler eines Laufs zu sehen sein soll: nur für den jüngsten Lauf, und nur wenn er dem jetzigen Stand galt */
export const errorApplies = (requested: string, currentKey: string, latestRun: boolean): boolean => latestRun && requested === currentKey;
