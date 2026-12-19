import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl, workerDocumentsDir } from "../../test-db.ts";

// Verwaiste Dateien aufräumen, wenn die Belegdateien verschlüsselt liegen (#3434): Der Name verrät den Hash nicht

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const ALT = new Date(Date.now() - 25 * 60 * 60 * 1000);

function haben(...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 20_000 });
}

async function alleDateien(dir: string): Promise<string[]> {
  const eintraege = await readdir(dir, { recursive: true, withFileTypes: true });
  return eintraege.filter((eintrag) => eintrag.isFile()).map((eintrag) => join(eintrag.parentPath, eintrag.name));
}

describe.skipIf(!testDatabaseUrl)("Verwaiste verschlüsselte Dateien aufräumen (Postgres)", () => {
  let sql: postgres.Sql;
  let storage: typeof import("../../storage.ts");

  beforeAll(async () => {
    process.env.STORAGE_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    sql = await setupTestDb();
    storage = await import("../../storage.ts");
  }, 30_000);

  beforeEach(async () => {
    workerDocumentsDir();
    await leeren(sql)`truncate documents, file_checks cascade`;
  });

  afterAll(async () => {
    delete process.env.STORAGE_ENCRYPTION_KEY;
    await sql?.end();
  });

  /** Legt die Datei ab und macht sie älter als die Schonfrist; gibt Hash und Pfad zurück */
  async function alt(bytes: Uint8Array) {
    const vorher = new Set(await alleDateien(process.env.DOCUMENTS_DIR!));
    const sha256 = await storage.storeFile(bytes);
    const pfad = (await alleDateien(process.env.DOCUMENTS_DIR!)).find((datei) => !vorher.has(datei))!;
    await utimes(pfad, ALT, ALT);
    return { sha256, pfad, name: pfad.slice(process.env.DOCUMENTS_DIR!.length + 1) };
  }

  it("zeigt eine verwaiste Datei unter ihrem Namen, löscht sie auf Befehl und lässt eine benutzte liegen", async () => {
    const frei = await alt(Buffer.from("alt"));
    const belegt = await alt(Buffer.from("belegt"));
    await sql`insert into documents (sha256, filename, mime_type, size) values (${belegt.sha256}, 'test.pdf', 'application/pdf', 6)`;

    const vorschau = haben("dateien-aufraeumen");
    expect(vorschau.status, vorschau.stderr).toBe(0);
    expect(vorschau.stdout).toContain(`Verwaist: ${frei.name}`);
    expect(vorschau.stdout).not.toContain(belegt.name);
    expect(vorschau.stdout).not.toContain(frei.sha256);
    expect(vorschau.stdout).toContain("1 Datei,");

    const lauf = haben("dateien-aufraeumen", "--loeschen");
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(lauf.stdout).toContain(`Gelöscht: ${frei.name}`);
    expect(await alleDateien(process.env.DOCUMENTS_DIR!)).toEqual([belegt.pfad]);
    expect(await storage.loadFile(belegt.sha256)).toEqual(Buffer.from("belegt"));
  });

  it("lässt eine verwaiste Datei liegen, die sich nicht öffnen lässt, und nennt sie", async () => {
    const frei = await alt(Buffer.from("alt"));
    await writeFile(frei.pfad, "verändert");
    await utimes(frei.pfad, ALT, ALT);

    const lauf = haben("dateien-aufraeumen", "--loeschen");
    expect(lauf.status, lauf.stderr).toBe(0);
    expect(lauf.stdout).toContain(`Beschädigt, nicht gelöscht: ${frei.name}`);
    expect(await alleDateien(process.env.DOCUMENTS_DIR!)).toEqual([frei.pfad]);
  });

  it("lässt eine Datei liegen, die nach dem Auflisten wieder verknüpft wurde", async () => {
    const frei = await alt(Buffer.from("wieder da"));
    const verwaist = [];
    for await (const eintrag of storage.orphanFiles(new Set(), new Date())) verwaist.push(eintrag);
    await sql`insert into documents (sha256, filename, mime_type, size) values (${frei.sha256}, 'test.pdf', 'application/pdf', 9)`;

    const { loescheVerwaiste } = await import("./dateien-aufraeumen.ts");
    expect(await loescheVerwaiste(verwaist[0]!)).toBe("behalten");
    expect(await alleDateien(process.env.DOCUMENTS_DIR!)).toEqual([frei.pfad]);
  });
});
