/* Fehlerklasse und Fehlertexte des sevDesk-Clients (client.ts, anfragen.ts) */

/** Fehler beim Zugriff auf die sevDesk-API (HTTP-Fehler, Netzwerk, unerwartete Antwort). */
export class SevdeskApiError extends Error {
  /** HTTP-Status; 0 bei Netzwerkfehlern. Bei Schemafehlern der (erfolgreiche) Status der Antwort. */
  readonly status: number;
  /** Angefragter Pfad relativ zur Basis-URL, z. B. "/Invoice/…" */
  readonly path: string;
  constructor(message: string, status: number, path: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SevdeskApiError";
    this.status = status;
    this.path = path;
  }
}

export function isStatus(e: unknown, ...statuses: number[]): boolean {
  return e instanceof SevdeskApiError && statuses.includes(e.status);
}

/** `request` ist Methode und Pfad, etwa „GET /Invoice“ */
export function errorMessage(status: number, request: string, body: string): string {
  if (status === 401) return "API-Token ungültig oder abgelaufen";
  if (status === 403) return "Kein Zugriff – der API-Token hat keine Berechtigung";
  if (status === 429) return `Rate-Limit der sevDesk-API überschritten (${request}), auch nach mehreren Versuchen`;
  const detail = apiErrorDetail(body);
  const prefix = status === 404 ? `Nicht gefunden: ${request}` : `sevDesk-API-Fehler ${status} bei ${request}`;
  return detail ? `${prefix} – ${detail}` : prefix;
}

/** Fehlertext aus { error: { message } } bzw. { message } ziehen. */
function apiErrorDetail(body: string): string {
  if (!body) return "";
  let text = body;
  try {
    const j = JSON.parse(body) as { message?: unknown; error?: { message?: unknown } };
    if (typeof j.error?.message === "string") text = j.error.message;
    else if (typeof j.message === "string") text = j.message;
  } catch {
    // kein JSON – Rohtext verwenden
  }
  text = text.replace(/\s+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}
