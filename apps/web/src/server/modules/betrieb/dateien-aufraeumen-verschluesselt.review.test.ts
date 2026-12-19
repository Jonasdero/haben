import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { speicherSchluessel } from "../../storage-verschluesselung.ts";
import { leeren, setupTestDb, testDatabaseUrl, workerDocumentsDir } from "../../test-db.ts";

/*
 * TDD-Review zu #3448 (Gegenprobe): Ein verschlüsselter Rest (enc/<id>/ab/….<12 hex>.tmp) nennt keinen Hash. Das
 * Aufräumen löscht ihn trotzdem nach der Schonfrist (loescheVerwaiste: „beschädigt“ nur für art „verschluesselt“, Sperre
 * gegen jedes Ablegen). dateien-aufraeumen-verschluesselt.test.ts legt keinen Rest an.
 */

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const ALT = new Date(Date.now() - 25 * 60 * 60 * 1000);
const SCHLUESSEL = randomBytes(32).toString("base64");

function haben(...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 20_000 });
}

async function alleDateien(dir: string): Promise<string[]> {
  const eintraege = await readdir(dir, { recursive: true, withFileTypes: true });
  return eintraege.filter((eintrag) => eintrag.isFile()).map((eintrag) => join(eintrag.parentPath, eintrag.name));
}

describe.skipIf(!testDatabaseUrl)("Verschlüsselte Reste aufräumen (Postgres)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    process.env.STORAGE_ENCRYPTION_KEY = SCHLUESSEL;
    sql = await setupTestDb();
  }, 30_000);

  beforeEach(async () => {
    workerDocumentsDir();
    await leeren(sql)`truncate documents, file_checks cascade`;
  });

  afterAll(async () => {
    delete process.env.STORAGE_ENCRYPTION_KEY;
    await sql?.end();
  });

  it("löscht einen alten verschlüsselten Rest eines abgebrochenen Speicherns", async () => {
    const id = speicherSchluessel(SCHLUESSEL)!.id;
    const innen = "ef".repeat(32);
    const name = `enc/${id}/ef/${innen}.0123456789ab.tmp`;
    const pfad = join(process.env.DOCUMENTS_DIR!, ...name.split("/"));
    await mkdir(join(process.env.DOCUMENTS_DIR!, "enc", id, "ef"), { recursive: true });
    await writeFile(pfad, "halb geschrieben");
    await utimes(pfad, ALT, ALT);

    const lauf = haben("dateien-aufraeumen", "--loeschen");
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(lauf.stdout).toContain(`Gelöscht: ${name}`);
    expect(await alleDateien(process.env.DOCUMENTS_DIR!)).toEqual([]);
  });
});
