import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dateispeicher } from "@speicherstadt/gobd-kern/dateispeicher";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { belegVerschluesselung, speicherSchluessel } from "../../storage-verschluesselung.ts";
import { setupTestDb, testDatabaseUrl, workerDocumentsDir } from "../../test-db.ts";

/*
 * TDD-Review zu #3448, Runde 2 (Gegenprobe): Den bisherigen Schlüssel nimmt haben dateien-umstellen auch als Datei,
 * STORAGE_ENCRYPTION_KEY_OLD_FILE (bisherigerSchluessel: secretsAusDateien mit ALT; Doku „Belegdateien verschlüsseln“,
 * Schritt 3: „auch als `_FILE`“). Seit der Umbenennung von _ALT in _OLD hängt der Name nur an der Konstante; kein Test
 * setzt die Datei.
 */

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const BISHERIGER = randomBytes(32).toString("base64");
const BELEGE = [Buffer.from("Rechnung 1"), Buffer.from("Rechnung 2")];

function speicher(schluessel?: string) {
  const key = schluessel === undefined ? undefined : speicherSchluessel(schluessel);
  return dateispeicher({ verzeichnis: () => process.env.DOCUMENTS_DIR!, verschluesselung: key && belegVerschluesselung(key) });
}

describe.skipIf(!testDatabaseUrl)("haben dateien-umstellen mit dem bisherigen Schlüssel als Datei (Postgres)", () => {
  let sql: postgres.Sql;
  let ordner = "";

  beforeAll(async () => {
    sql = await setupTestDb();
    ordner = await mkdtemp(join(tmpdir(), "schluessel-alt-review-"));
  }, 30_000);
  beforeEach(() => {
    workerDocumentsDir();
  });
  afterAll(async () => {
    await rm(ordner, { recursive: true, force: true });
    await sql?.end();
  });

  it("entschlüsselt mit dem bisherigen Schlüssel aus STORAGE_ENCRYPTION_KEY_OLD_FILE", async () => {
    const hashes = await Promise.all(BELEGE.map((bytes) => speicher(BISHERIGER).speichern(bytes)));
    // Wie ein Docker-Secret oder `echo … > datei`: mit Zeilenumbruch am Ende
    const datei = join(ordner, "storage-key-old");
    await writeFile(datei, `${BISHERIGER}\n`);

    const { STORAGE_ENCRYPTION_KEY: _a, STORAGE_ENCRYPTION_KEY_OLD: _b, ...rest } = process.env;
    const lauf = spawnSync(process.execPath, [CLI, "dateien-umstellen"], {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...rest, STORAGE_ENCRYPTION_KEY_OLD_FILE: datei },
    });

    expect(lauf.status, lauf.stderr).toBe(0);
    for (const [i, sha256] of hashes.entries()) expect(await speicher().laden(sha256)).toEqual(BELEGE[i]);
    expect(await speicher().inhalt()).toEqual({ unverschluesselt: true, verschluesselt: [] });
  });
});
