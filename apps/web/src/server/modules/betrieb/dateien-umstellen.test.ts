import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dateispeicher } from "@speicherstadt/gobd-kern/dateispeicher";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { APP_RUNNING_LOCK } from "../../db/app-lock.ts";
import { belegVerschluesselung, speicherSchluessel } from "../../storage-verschluesselung.ts";
import { setupTestDb, testDatabaseUrl, workerDocumentsDir } from "../../test-db.ts";

/*
 * haben dateien-umstellen (#3434): bringt den Bestand bei angehaltener App in das Schema, das STORAGE_ENCRYPTION_KEY
 * vorgibt. Den bisherigen Schlüssel liest es aus STORAGE_ENCRYPTION_KEY_OLD. Jede Datei liegt erst geprüft im neuen
 * Schema, bevor die alte Fassung geht; abgebrochen und neu gestartet macht der Lauf weiter.
 */

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const ERSTER = randomBytes(32).toString("base64");
const ZWEITER = randomBytes(32).toString("base64");

type Umgebung = { STORAGE_ENCRYPTION_KEY?: string; STORAGE_ENCRYPTION_KEY_OLD?: string };

function haben(umgebung: Umgebung) {
  const { STORAGE_ENCRYPTION_KEY: _a, STORAGE_ENCRYPTION_KEY_OLD: _b, ...rest } = process.env;
  return spawnSync(process.execPath, [CLI, "dateien-umstellen"], { encoding: "utf8", timeout: 30_000, env: { ...rest, ...umgebung } });
}

/** Ein Speicher wie der der App, mit dem Schlüssel oder ohne */
function speicher(schluessel?: string) {
  const key = schluessel === undefined ? undefined : speicherSchluessel(schluessel);
  return dateispeicher({ verzeichnis: () => process.env.DOCUMENTS_DIR!, verschluesselung: key && belegVerschluesselung(key) });
}

/** Alle Dateien unter DOCUMENTS_DIR, sortiert: readdir mit recursive hat keine feste Reihenfolge */
async function alleDateien(): Promise<string[]> {
  const eintraege = await readdir(process.env.DOCUMENTS_DIR!, { recursive: true, withFileTypes: true });
  return eintraege
    .filter((eintrag) => eintrag.isFile())
    .map((eintrag) => join(eintrag.parentPath, eintrag.name).slice(process.env.DOCUMENTS_DIR!.length + 1))
    .sort();
}

const BELEGE = [Buffer.from("Rechnung 1"), Buffer.from("Rechnung 2"), randomBytes(5000)];

/** Ein unfertiger Upload im Klartext, wie ihn die App ohne Schlüssel unter teil-uploads ablegt */
async function abgebrochenerUpload() {
  await mkdir(join(process.env.DOCUMENTS_DIR!, "teil-uploads", "abgebrochen"), { recursive: true });
  await writeFile(join(process.env.DOCUMENTS_DIR!, "teil-uploads", "abgebrochen", "daten"), "halb");
}

describe("haben dateien-umstellen in der Hilfe", () => {
  it("nennt den Befehl", () => {
    const r = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8", timeout: 20_000 });
    expect(r.stdout).toContain("haben dateien-umstellen");
  });
});

describe.skipIf(!testDatabaseUrl)("haben dateien-umstellen (Postgres)", () => {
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

  it.each([
    ["verschlüsselt einen unverschlüsselten Bestand", undefined, { STORAGE_ENCRYPTION_KEY: ERSTER }],
    ["entschlüsselt mit dem bisherigen Schlüssel aus STORAGE_ENCRYPTION_KEY_OLD", ERSTER, { STORAGE_ENCRYPTION_KEY_OLD: ERSTER }],
    ["wechselt den Schlüssel", ERSTER, { STORAGE_ENCRYPTION_KEY: ZWEITER, STORAGE_ENCRYPTION_KEY_OLD: ERSTER }],
  ] satisfies [string, string | undefined, Umgebung][])("%s, jede Datei danach unverändert lesbar", async (_, vorher, umgebung: Umgebung) => {
    const hashes = await Promise.all(BELEGE.map((bytes) => speicher(vorher).speichern(bytes)));
    await abgebrochenerUpload();

    const lauf = haben(umgebung);
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(lauf.stdout).toContain("Umgestellt: 3 Dateien");

    const nachher = speicher(umgebung.STORAGE_ENCRYPTION_KEY);
    // Danach liegt alles im Schema des Ziels: entschlüsselt unverschlüsselt, sonst nur unter dem neuen Schlüssel
    const ziel = umgebung.STORAGE_ENCRYPTION_KEY;
    expect(await nachher.inhalt()).toEqual({ unverschluesselt: ziel === undefined, verschluesselt: ziel ? [speicherSchluessel(ziel)!.id] : [] });
    for (const [i, sha256] of hashes.entries()) expect(await nachher.laden(sha256)).toEqual(BELEGE[i]);
    expect(await alleDateien()).toHaveLength(3);
    // Unfertige Uploads im alten Schema verwirft der Lauf
    expect(await readdir(join(process.env.DOCUMENTS_DIR!, "teil-uploads"))).toEqual([]);
  });

  it("macht nach einem Abbruch weiter: Eine Datei liegt schon in beiden Schemata", async () => {
    const [erster, zweiter] = await Promise.all(BELEGE.slice(0, 2).map((bytes) => speicher().speichern(bytes)));
    await speicher(ERSTER).speichern(BELEGE[0]!);

    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(await speicher(ERSTER).laden(erster!)).toEqual(BELEGE[0]);
    expect(await speicher(ERSTER).laden(zweiter!)).toEqual(BELEGE[1]);
    expect(await alleDateien()).toHaveLength(2);
  });

  it("lässt eine beschädigte Datei liegen, nennt sie und endet mit 1; die übrigen stellt es um", async () => {
    const [heil, kaputt] = await Promise.all(BELEGE.slice(0, 2).map((bytes) => speicher().speichern(bytes)));
    await writeFile(join(process.env.DOCUMENTS_DIR!, kaputt!.slice(0, 2), kaputt!), "verändert");

    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
    expect(lauf.status).toBe(1);
    expect(lauf.stdout).toContain(`Beschädigt, nicht umgestellt: ${kaputt}`);
    expect(await speicher(ERSTER).laden(heil!)).toEqual(BELEGE[0]);
    expect(await readFile(join(process.env.DOCUMENTS_DIR!, kaputt!.slice(0, 2), kaputt!), "utf8")).toBe("verändert");
  });

  it("stellt nichts um, wenn Dateien unter einem Schlüssel liegen, den der Lauf nicht hat", async () => {
    await speicher(ERSTER).speichern(BELEGE[0]!);
    await speicher().speichern(BELEGE[1]!);
    const vorher = await alleDateien();

    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ZWEITER });
    expect(lauf.status).toBe(1);
    expect(lauf.stderr).toContain(speicherSchluessel(ERSTER)!.id);
    expect(lauf.stderr).toContain("STORAGE_ENCRYPTION_KEY_OLD");
    expect(await alleDateien()).toEqual(vorher);
  });

  it("lehnt einen ungültigen bisherigen Schlüssel ab", async () => {
    await speicher(ERSTER).speichern(BELEGE[0]!);
    const lauf = haben({ STORAGE_ENCRYPTION_KEY_OLD: "kein Schlüssel" });
    expect(lauf.status).toBe(1);
    expect(lauf.stderr).toContain("STORAGE_ENCRYPTION_KEY_OLD");
  });

  it("Angriff: stellt nichts um, solange Haben läuft", async () => {
    await speicher().speichern(BELEGE[0]!);
    const vorher = await alleDateien();
    const verbindung = await sql.reserve();
    try {
      await verbindung`select pg_advisory_lock_shared(${APP_RUNNING_LOCK})`;
      const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
      expect(lauf.status).toBe(1);
      expect(lauf.stderr).toContain("Haben läuft noch");
      expect(await alleDateien()).toEqual(vorher);
    } finally {
      await verbindung`select pg_advisory_unlock_shared(${APP_RUNNING_LOCK})`;
      verbindung.release();
    }
  });

  it.each([
    ["nach einem Abbruch hinter der letzten Belegdatei", 1],
    ["beim Einschalten ohne Belegdateien", 0],
  ])("verwirft unfertige Uploads auch, wenn nichts umzustellen ist: %s", async (_, belege) => {
    for (const bytes of BELEGE.slice(0, belege)) await speicher(ERSTER).speichern(bytes);
    await abgebrochenerUpload();

    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(lauf.stdout).toContain("Nichts umzustellen");
    expect(lauf.stdout).toContain("Unfertige Uploads verworfen: 1");
    expect(await readdir(join(process.env.DOCUMENTS_DIR!, "teil-uploads"))).toEqual([]);
  });

  it("bricht ab, statt null verworfene Uploads zu melden, wenn sich der Ordner der Uploads nicht lesen lässt", async () => {
    // Eine Datei statt des Ordners: readdir scheitert mit ENOTDIR, auch als root (chmod hielte root nicht auf)
    await mkdir(process.env.DOCUMENTS_DIR!, { recursive: true });
    await writeFile(join(process.env.DOCUMENTS_DIR!, "teil-uploads"), "");

    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
    expect(lauf.status).toBe(1);
    expect(lauf.stderr).toContain("Umstellen abgebrochen");
    expect(lauf.stdout).not.toContain("Unfertige Uploads verworfen");
  });

  it("Angriff: lässt unfertige Uploads liegen, solange Haben läuft, auch wenn nichts umzustellen ist", async () => {
    await abgebrochenerUpload();
    const verbindung = await sql.reserve();
    try {
      await verbindung`select pg_advisory_lock_shared(${APP_RUNNING_LOCK})`;
      const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
      expect(lauf.status).toBe(1);
      expect(lauf.stderr).toContain("Haben läuft noch");
      expect(await readdir(join(process.env.DOCUMENTS_DIR!, "teil-uploads"))).toEqual(["abgebrochen"]);
    } finally {
      await verbindung`select pg_advisory_unlock_shared(${APP_RUNNING_LOCK})`;
      verbindung.release();
    }
  });

  it("meldet nichts umzustellen, wenn der Bestand schon passt", async () => {
    await speicher(ERSTER).speichern(BELEGE[0]!);
    const lauf = haben({ STORAGE_ENCRYPTION_KEY: ERSTER });
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(lauf.stdout).toContain("Nichts umzustellen");
  });
});
