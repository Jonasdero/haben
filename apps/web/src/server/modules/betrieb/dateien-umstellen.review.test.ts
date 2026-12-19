import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dateispeicher } from "@speicherstadt/gobd-kern/dateispeicher";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { belegVerschluesselung, speicherSchluessel } from "../../storage-verschluesselung.ts";
import { setupTestDb, testDatabaseUrl, workerDocumentsDir } from "../../test-db.ts";
import { belegspeicherPruefen } from "./belegspeicher-start.ts";

/*
 * TDD-Review zu #3448 (Gegenprobe): haben dateien-umstellen entfernt die alte Fassung, sobald die Datei im Ziel liegt.
 * Wäre die Quelle das Ziel selbst, läge die Datei dort schon, und der Lauf löschte sie. quellen() schließt das mit zwei
 * Bedingungen aus (`alt.id !== zielId`, `zielId !== undefined`); dateien-umstellen.test.ts prüft keine davon.
 */

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const ERSTER = randomBytes(32).toString("base64");

type Umgebung = { STORAGE_ENCRYPTION_KEY?: string; STORAGE_ENCRYPTION_KEY_OLD?: string };

function haben(umgebung: Umgebung) {
  const { STORAGE_ENCRYPTION_KEY: _a, STORAGE_ENCRYPTION_KEY_OLD: _b, ...rest } = process.env;
  return spawnSync(process.execPath, [CLI, "dateien-umstellen"], { encoding: "utf8", timeout: 30_000, env: { ...rest, ...umgebung } });
}

function speicher(schluessel?: string) {
  const key = schluessel === undefined ? undefined : speicherSchluessel(schluessel);
  return dateispeicher({ verzeichnis: () => process.env.DOCUMENTS_DIR!, verschluesselung: key && belegVerschluesselung(key) });
}

const BELEGE = [Buffer.from("Rechnung 1"), Buffer.from("Rechnung 2")];

describe.skipIf(!testDatabaseUrl)("haben dateien-umstellen nimmt das Ziel nie als Quelle (Postgres)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
  }, 30_000);
  beforeEach(() => {
    workerDocumentsDir();
  });
  afterAll(async () => {
    await sql?.end();
  });

  it("lässt die Dateien liegen, wenn STORAGE_ENCRYPTION_KEY_OLD derselbe Schlüssel ist wie STORAGE_ENCRYPTION_KEY", async () => {
    const hashes = await Promise.all(BELEGE.map((bytes) => speicher(ERSTER).speichern(bytes)));

    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER, STORAGE_ENCRYPTION_KEY_OLD: ERSTER });
    expect(lauf.status, lauf.stderr).toBe(0);
    for (const [i, sha256] of hashes.entries()) expect(await speicher(ERSTER).laden(sha256)).toEqual(BELEGE[i]);
  });

  it("macht beim Entschlüsseln nach einem Abbruch weiter, ohne die schon entschlüsselten Dateien zu löschen", async () => {
    // Abgebrochen: Der erste Beleg ist schon entschlüsselt (alte Fassung entfernt), der zweite liegt noch verschlüsselt
    const schon = await speicher().speichern(BELEGE[0]!);
    const offen = await speicher(ERSTER).speichern(BELEGE[1]!);

    const lauf = haben({ STORAGE_ENCRYPTION_KEY_OLD: ERSTER });
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(await speicher().laden(schon)).toEqual(BELEGE[0]);
    expect(await speicher().laden(offen)).toEqual(BELEGE[1]);
    expect(await speicher().inhalt()).toEqual({ unverschluesselt: true, verschluesselt: [] });
  });
});

/*
 * TDD-Review zu #3448 (Gegenprobe): Ein Rest, den ein abgebrochenes Speichern hinterlassen hat, zählt beim Start mit
 * (`inhalt()`, „Reste zählen mit“). Bleibt er im alten Schema liegen, startet Haben nach dem Umstellen nicht. umziehen()
 * entfernt ihn; dateien-umstellen.test.ts legt keinen Rest an.
 */
describe.skipIf(!testDatabaseUrl)("haben dateien-umstellen und Reste im alten Schema (Postgres)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
  }, 30_000);
  beforeEach(() => {
    workerDocumentsDir();
  });
  afterAll(async () => {
    await sql?.end();
  });

  it("entfernt einen unverschlüsselten Rest beim Verschlüsseln, danach passt der Bestand zum Schlüssel", async () => {
    const sha256 = await speicher().speichern(BELEGE[0]!);
    // Rest eines abgebrochenen Speicherns: <hash>.<12 hex>.tmp im Ordner des Hashes
    const rest = "cd".repeat(32);
    await mkdir(join(process.env.DOCUMENTS_DIR!, "cd"), { recursive: true });
    await writeFile(join(process.env.DOCUMENTS_DIR!, "cd", `${rest}.0123456789ab.tmp`), "halb");

    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(await speicher(ERSTER).laden(sha256)).toEqual(BELEGE[0]);
    const id = speicherSchluessel(ERSTER)!.id;
    expect(await speicher(ERSTER).inhalt()).toEqual({ unverschluesselt: false, verschluesselt: [id] });
    expect(belegspeicherPruefen(await speicher(ERSTER).inhalt(), id)).toBeNull();
  });
});
