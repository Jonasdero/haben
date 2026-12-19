import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { workerDocumentsDir } from "../../test-db.ts";
import { belegspeicherPruefen } from "./belegspeicher-start.ts";

/*
 * Prüfung beim Start (#3434): Passt STORAGE_ENCRYPTION_KEY nicht zu dem, was im Speicher der Belegdateien liegt, startet
 * Haben nicht und nennt den Befehl zum Umstellen. Ein gemischter oder halb umgestellter Bestand fällt so auf, ebenso ein
 * falscher Schlüssel.
 */

const EIGENE = "1a2b3c4d";

describe("Belegspeicher passt zur Einstellung", () => {
  it.each([
    ["leer, ohne Schlüssel", { unverschluesselt: false, verschluesselt: [] }, undefined],
    ["unverschlüsselt, ohne Schlüssel", { unverschluesselt: true, verschluesselt: [] }, undefined],
    ["leer, mit Schlüssel", { unverschluesselt: false, verschluesselt: [] }, EIGENE],
    ["nur unter dem eigenen Schlüssel", { unverschluesselt: false, verschluesselt: [EIGENE] }, EIGENE],
  ])("%s: startet", (_, inhalt, id) => {
    expect(belegspeicherPruefen(inhalt, id)).toBeNull();
  });

  it.each([
    ["nur verschlüsselt", false],
    ["gemischt, auch unverschlüsselt", true],
  ])("%s, ohne Schlüssel: nennt die Kennung, den bisherigen Schlüssel als STORAGE_ENCRYPTION_KEY_OLD und den Befehl", (_, unverschluesselt) => {
    const meldung = belegspeicherPruefen({ unverschluesselt, verschluesselt: ["9f8e7d6c"] }, undefined);
    expect(meldung).toContain("9f8e7d6c");
    expect(meldung).toContain("STORAGE_ENCRYPTION_KEY_OLD");
    expect(meldung).toContain("haben dateien-umstellen");
  });

  it.each([
    ["nur unverschlüsselt", []],
    ["gemischt, auch unter dem eigenen Schlüssel", [EIGENE]],
  ])("%s, mit Schlüssel: nennt den Befehl, aber keinen bisherigen Schlüssel", (_, verschluesselt) => {
    const meldung = belegspeicherPruefen({ unverschluesselt: true, verschluesselt }, EIGENE);
    expect(meldung).toContain("haben dateien-umstellen");
    expect(meldung).not.toContain("STORAGE_ENCRYPTION_KEY_OLD");
  });

  it.each([
    ["nur unter einem anderen", [`9f8e7d6c`]],
    ["unter dem eigenen und einem anderen", [EIGENE, "9f8e7d6c"]],
  ])("Dateien %s Schlüssel: nennt beide Kennungen, den bisherigen als STORAGE_ENCRYPTION_KEY_OLD und den Befehl", (_, verschluesselt) => {
    const meldung = belegspeicherPruefen({ unverschluesselt: false, verschluesselt }, EIGENE);
    expect(meldung).toContain("9f8e7d6c");
    expect(meldung).toContain(EIGENE);
    expect(meldung).toContain("STORAGE_ENCRYPTION_KEY_OLD");
    expect(meldung).toContain("haben dateien-umstellen");
  });
});

describe("Prüfung beim Start als Schritt vor dem Server", () => {
  const SKRIPT = fileURLToPath(new URL("./belegspeicher-start-cli.ts", import.meta.url));
  const start = (env: Record<string, string>) =>
    spawnSync(process.execPath, [SKRIPT], {
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...process.env,
        DATABASE_URL: "postgres://test@localhost/test",
        BETTER_AUTH_URL: "https://haben.example.de",
        BETTER_AUTH_SECRET: "x".repeat(32),
        HABEN_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
        ...env,
      },
    });

  it("endet mit 1 und nennt den Befehl, wenn mit Schlüssel unverschlüsselte Dateien liegen", async () => {
    const dir = workerDocumentsDir();
    const hash = "ab".repeat(32);
    await mkdir(join(dir, "ab"));
    await writeFile(join(dir, "ab", hash), "Beleg");
    const r = start({ DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
    expect(r.status, r.stdout).toBe(1);
    expect(r.stderr).toContain("haben dateien-umstellen");
  });

  it("endet mit 0, wenn alles passt", () => {
    const r = start({ DOCUMENTS_DIR: workerDocumentsDir(), STORAGE_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
    expect(r.status, r.stderr).toBe(0);
  });
});
