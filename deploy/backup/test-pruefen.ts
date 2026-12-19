import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { testDatabaseUrl } from "../../apps/web/src/server/test-db.ts";

/*
 * Test-Restore (pruefen) gegen die Testdatenbank, ohne restic: ein Stand mit Dump wie ihn das Backup-Image bereitstellt,
 * die Belege des Snapshots in einem Ordner, aus dem ein Ersatz für backup-datei liest.
 */

const SCRIPT = fileURLToPath(new URL("./pruefen", import.meta.url));
const ENDE_DES_DUMPS = "\n--\n-- PostgreSQL database dump complete\n--\n";

export type Stand = {
  /** Ordner mit haben.sql.gz, wie ihn pruefen als Argument bekommt */
  stand: string;
  /** Wurzel des Snapshots; die Belege liegen darunter in belege/ */
  snapshot: string;
  /** Ersatz für das Programm backup-datei des Backup-Images */
  bin: string;
};

/** Ein neuer Stand in einem eigenen Ordner unter `arbeit`, noch ohne Dump (dumpAblegen) */
export function neuerStand(arbeit: string): Stand {
  const wurzel = mkdtempSync(join(arbeit, "stand-"));
  const stand = join(wurzel, "stand");
  const snapshot = join(wurzel, "snapshot");
  const bin = join(wurzel, "bin");
  for (const ordner of [stand, join(snapshot, "belege"), bin]) mkdirSync(ordner, { recursive: true });
  // backup-datei liest im Backup-Image eine Datei aus dem Snapshot; hier aus dem Ordner. Fehlt sie, scheitert cat wie restic
  writeFileSync(join(bin, "backup-datei"), `#!/bin/sh\nexec cat "${snapshot}$1"\n`);
  chmodSync(join(bin, "backup-datei"), 0o755);
  return { stand, snapshot, bin };
}

/** `sql` als vollständigen Dump des Stands ablegen */
export function dumpAblegen(s: Stand, sql: string) {
  writeFileSync(join(s.stand, "haben.sql.gz"), gzipSync(`${sql}${ENDE_DES_DUMPS}`));
}

/** pruefen auf dem Stand, mit der Testdatenbank als laufender Datenbank und `env` zusätzlich (undefined entfernt) */
export function pruefen(s: Stand, env: Record<string, string | undefined> = {}): SpawnSyncReturns<string> {
  const url = new URL(testDatabaseUrl!);
  const umgebung: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${s.bin}:${process.env.PATH}`,
    BACKUP_SNAPSHOT: "a1b2c3d4",
    RESTORE_CHECK_FILES: "20",
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1),
    STORAGE_ENCRYPTION_KEY: undefined,
    STORAGE_ENCRYPTION_KEY_FILE: undefined,
    ...env,
  };
  for (const [name, wert] of Object.entries(umgebung)) if (wert === undefined) delete umgebung[name];
  return spawnSync(SCRIPT, [s.stand], { encoding: "utf8", env: umgebung });
}

/** Die Zusammenfassung: letzte Zeile auf stdout */
export const zusammenfassung = (lauf: SpawnSyncReturns<string>) => lauf.stdout.trim().split("\n").at(-1);
