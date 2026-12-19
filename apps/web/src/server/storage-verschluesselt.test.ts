import { createHash, randomBytes } from "node:crypto";
import { readdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workerDocumentsDir } from "./test-db.ts";

/*
 * Belegdateien verschlüsselt im Dateisystem (#3434): Mit STORAGE_ENCRYPTION_KEY liegt keine Datei im Klartext unter
 * DOCUMENTS_DIR, und kein Dateiname ist der SHA-256 ihres Inhalts. Ohne den Schlüssel bleibt alles wie bisher.
 */

const SCHLUESSEL = randomBytes(32).toString("base64");
const ALT = new Date(Date.now() - 25 * 60 * 60 * 1000);

async function alleDateien(dir: string): Promise<string[]> {
  const eintraege = await readdir(dir, { recursive: true, withFileTypes: true });
  return eintraege.filter((eintrag) => eintrag.isFile()).map((eintrag) => join(eintrag.parentPath, eintrag.name));
}

async function alle<T>(eintraege: AsyncIterable<T>): Promise<T[]> {
  const liste: T[] = [];
  for await (const eintrag of eintraege) liste.push(eintrag);
  return liste;
}

describe("Belegdateien mit STORAGE_ENCRYPTION_KEY", () => {
  let dir: string;
  beforeEach(() => {
    vi.resetModules();
    dir = workerDocumentsDir();
    vi.stubEnv("DATABASE_URL", "postgres://test@localhost/test");
    vi.stubEnv("BETTER_AUTH_URL", "https://haben.example.de");
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
    vi.stubEnv("HABEN_ENCRYPTION_KEY", Buffer.alloc(32).toString("base64"));
    vi.stubEnv("DOCUMENTS_DIR", dir);
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", SCHLUESSEL);
  });
  afterEach(() => vi.unstubAllEnvs());
  const storage = () => import("./storage.ts");

  it("legt keine Datei im Klartext und keine unter ihrem SHA-256 ab und liest sie unverändert", async () => {
    const { loadFile, storeFile } = await storage();
    const inhalt = Buffer.from("Rechnung 2026-001 an Erika Mustermann über 119,00 €");
    const sha256 = await storeFile(inhalt);
    expect(sha256).toBe(createHash("sha256").update(inhalt).digest("hex"));

    const dateien = await alleDateien(dir);
    expect(dateien).toHaveLength(1);
    expect(dateien[0]).not.toContain(sha256);
    expect((await readFile(dateien[0]!)).includes(inhalt)).toBe(false);
    expect(await loadFile(sha256)).toEqual(inhalt);
  });

  it("legt die Dateien unter enc/ und der Kennung des Schlüssels ab", async () => {
    const { storeFile } = await storage();
    await storeFile(Buffer.from("Beleg"));
    const [datei] = await alleDateien(dir);
    expect(datei!.slice(dir.length)).toMatch(/^\/enc\/[0-9a-f]{8}\/[0-9a-f]{2}\/[0-9a-f]{64}$/);
  });

  it("findet mit einem anderen Schlüssel nichts und meldet die Datei als beschädigt", async () => {
    const sha256 = await (await storage()).storeFile(Buffer.from("Beleg"));
    vi.resetModules();
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
    await expect((await storage()).loadFile(sha256)).rejects.toThrow(`Belegdatei ${sha256} ist beschädigt`);
  });

  it("nennt eine verwaiste verschlüsselte Datei, eine benutzte nicht", async () => {
    const { orphanFiles, storeFile } = await storage();
    const frei = await storeFile(Buffer.from("frei"));
    const belegt = await storeFile(Buffer.from("belegt"));
    for (const datei of await alleDateien(dir)) await utimes(datei, ALT, ALT);

    const verwaist = await alle(orphanFiles(new Set([belegt]), new Date()));
    expect(verwaist).toHaveLength(1);
    expect(verwaist[0]).toMatchObject({ art: "verschluesselt", groesse: expect.any(Number) });
    expect(verwaist[0]!.art === "verschluesselt" && verwaist[0]!.name).not.toContain(frei);
  });

  it("entfernt eine verwaiste verschlüsselte Datei unter der Sperre nur, wenn sie seit dem Auflisten gleich blieb", async () => {
    const { orphanFiles, removeOrphan, storeFile } = await storage();
    await storeFile(Buffer.from("frei"));
    const [datei] = await alleDateien(dir);
    await utimes(datei!, ALT, ALT);
    const [eintrag] = await alle(orphanFiles(new Set(), new Date()));

    await utimes(datei!, new Date(), new Date()); // inzwischen neu geschrieben
    expect(await removeOrphan(eintrag!)).toBe(false);
    expect(await alleDateien(dir)).toHaveLength(1);

    await utimes(datei!, ALT, ALT);
    expect(await removeOrphan(eintrag!)).toBe(true);
    expect(await alleDateien(dir)).toHaveLength(0);
  });

  it("nennt den SHA-256 einer verschlüsselten Datei für die Sperre, einer beschädigten keinen", async () => {
    const { entryHash, orphanFiles, storeFile } = await storage();
    const sha256 = await storeFile(Buffer.from("frei"));
    const [datei] = await alleDateien(dir);
    await utimes(datei!, ALT, ALT);
    const [eintrag] = await alle(orphanFiles(new Set(), new Date()));
    expect(await entryHash(eintrag!)).toBe(sha256);

    await writeFile(datei!, "verändert");
    await utimes(datei!, ALT, ALT);
    expect(await entryHash(eintrag!)).toBeUndefined();
  });
});

describe("Belegdateien ohne STORAGE_ENCRYPTION_KEY", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "postgres://test@localhost/test");
    vi.stubEnv("BETTER_AUTH_URL", "https://haben.example.de");
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
    vi.stubEnv("HABEN_ENCRYPTION_KEY", Buffer.alloc(32).toString("base64"));
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("legt die Dateien wie bisher unter ihrem SHA-256 ab", async () => {
    const dir = workerDocumentsDir();
    vi.stubEnv("DOCUMENTS_DIR", dir);
    const { storeFile } = await import("./storage.ts");
    const sha256 = await storeFile(Buffer.from("Beleg"));
    expect(await readFile(join(dir, sha256.slice(0, 2), sha256), "utf8")).toBe("Beleg");
  });

  it("nennt den SHA-256 einer Datei und eines Rests für die Sperre", async () => {
    const { entryHash } = await import("./storage.ts");
    const sha256 = "a".repeat(64);
    expect(await entryHash({ art: "datei", sha256, groesse: 1, geaendert: ALT })).toBe(sha256);
    expect(await entryHash({ art: "rest", name: `${sha256}.0123456789ab.tmp`, groesse: 1, geaendert: ALT })).toBe(sha256);
  });
});

describe("STORAGE_ENCRYPTION_KEY in der Konfiguration", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "postgres://test@localhost/test");
    vi.stubEnv("BETTER_AUTH_URL", "https://haben.example.de");
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
    vi.stubEnv("HABEN_ENCRYPTION_KEY", Buffer.alloc(32).toString("base64"));
  });
  afterEach(() => vi.unstubAllEnvs());
  const load = async () => (await import("./env.ts")).env();

  it("ist ab Werk nicht gesetzt", async () => {
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", "");
    expect((await load()).STORAGE_ENCRYPTION_KEY).toBeUndefined();
  });

  it("nimmt 32 Byte als base64", async () => {
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", SCHLUESSEL);
    expect((await load()).STORAGE_ENCRYPTION_KEY).toBe(SCHLUESSEL);
  });

  it.each([
    ["zu kurz", randomBytes(16).toString("base64")],
    ["mit Leerzeichen", ` ${SCHLUESSEL}`],
    ["kein base64", "kein Schlüssel"],
  ])("lehnt einen Schlüssel ab: %s", async (_, wert) => {
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", wert);
    await expect(load()).rejects.toThrow(/STORAGE_ENCRYPTION_KEY/);
  });
});
