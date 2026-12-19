import { readFileSync } from "node:fs";

/**
 * Geheime Werte, die statt als Variable auch als Datei kommen dürfen: `<NAME>_FILE` nennt den Pfad, etwa ein Docker- oder
 * Kubernetes-Secret unter /run/secrets. So steht der Wert weder in `.env` noch in `docker inspect`.
 *
 * Bewusst nicht dabei:
 * - `MIGRATION_DATABASE_URL`: Im App-Container bliebe eine Datei für den Server lesbar und höbe die Trennung der
 *   Datenbankrollen auf. Als Datei liest sie nur migrate.ts (`MIGRATIONS_DATEI_VARIABLEN`), im eigenen Dienst mit
 *   `haben-entrypoint migrate`; in der App lehnt `deploy/entrypoint.sh` `MIGRATION_DATABASE_URL_FILE` ab.
 * - `ENABLE_BANKING_KEY`: `ENABLE_BANKING_KEY_FILE` gab es schon vorher, mit eigener Regel (bank-sync.ts).
 */
export const SECRET_DATEI_VARIABLEN = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "HABEN_ENCRYPTION_KEY",
  "STORAGE_ENCRYPTION_KEY",
  "HABEN_SETUP_CODE",
  "HABEN_METRICS_TOKEN",
  "OIDC_CLIENT_SECRET",
  "ANTHROPIC_API_KEY",
  "EXTRACTION_API_KEY",
  "EBAY_DELETION_TOKEN",
] as const;

/** Für migrate.ts: nur die beiden Datenbankverbindungen, die der Migrationsschritt braucht */
export const MIGRATIONS_DATEI_VARIABLEN = ["DATABASE_URL", "MIGRATION_DATABASE_URL"] as const;
/** Inhalt ohne Zeilenumbruch am Ende; ein Fehler nennt Variable, Pfad und Fehlercode, nie den Inhalt */
function dateiLesen(name: string, pfad: string, lesen: (pfad: string) => string): string {
  try {
    return lesen(pfad).replace(/\r?\n$/, "");
  } catch (fehler) {
    const code = (fehler as NodeJS.ErrnoException).code;
    throw new Error(`${name}_FILE: ${pfad} lässt sich nicht lesen${code ? ` (${code})` : ""}.`);
  }
}

/**
 * Liest für jede Variable aus `namen` mit gesetztem `<NAME>_FILE` die Datei in `<NAME>`. Ein Zeilenumbruch am Ende fällt
 * weg (`echo … > datei`). Fehler nennen Variable und Pfad, nie den Inhalt. Steht in `<NAME>` schon ein anderer Wert,
 * bricht der Start ab, statt still einen zu bevorzugen; leer gilt wie in `env()` als nicht gesetzt.
 *
 * Mehrfach aufrufbar: Nitro-Plugins und SSR-Bundle bringen je eine eigene Kopie von env.ts mit, und ein zweiter Aufruf
 * findet den Wert aus der Datei schon in `<NAME>`.
 */
export function secretsAusDateien({
  namen = SECRET_DATEI_VARIABLEN,
  umgebung = process.env,
  lesen = (pfad) => readFileSync(pfad, "utf8"),
}: {
  namen?: readonly string[];
  umgebung?: NodeJS.ProcessEnv;
  lesen?: (pfad: string) => string;
} = {}) {
  for (const name of namen) {
    const pfad = umgebung[`${name}_FILE`];
    if (!pfad) continue;
    const wert = dateiLesen(name, pfad, lesen);
    if (!wert) throw new Error(`${name}_FILE: ${pfad} ist leer.`);
    if (umgebung[name] && umgebung[name] !== wert) throw new Error(`${name} und ${name}_FILE sind beide gesetzt; nur eines davon angeben.`);
    umgebung[name] = wert;
  }
}
