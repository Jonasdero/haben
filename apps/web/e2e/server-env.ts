import { fileURLToPath } from "node:url";

/** Einstieg des Prozesses, der PDFs für die Belegvorschau liest (#2155), aus den Quellen */
const PDF_WORKER = fileURLToPath(new URL("../src/server/modules/belege/pdf-worker.ts", import.meta.url));

/**
 * Umgebung des gestarteten App-Prozesses. Betreiberzugänge gehören nur zum Reset und zur Migration, nicht hinein. Der
 * gebaute Server (CI) findet den Prozess der Belegvorschau nicht von selbst: In seinem Bundle liegt keine worker.ts des
 * Bausteins. Im Image nennt ihn das Containerfile in PDF_WORKER_PATH, hier steht der Einstieg aus den Quellen.
 */
export function serverEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // Entfernte Schlüssel lädt Bun aus .env erneut; leere Werte behalten Vorrang vor der Datei.
  // https://bun.com/docs/runtime/environment-variables
  return { ...environment, MIGRATION_DATABASE_URL: "", E2E_DATABASE_URL: "", E2E_APP_DATABASE_URL: "", PDF_WORKER_PATH: PDF_WORKER };
}
