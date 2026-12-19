import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { speicherSchluessel } from "../../apps/web/src/server/storage-verschluesselung.ts";

/*
 * Einspielen mit verschlüsselten Belegdateien (#3452): Liegen die Belege im Stand verschlüsselt, aber keine unter dem
 * eingetragenen STORAGE_ENCRYPTION_KEY, startet Haben danach nicht (belegspeicher-start.ts). einspielen bricht deshalb
 * vorher ab, ohne etwas zu ändern. Liegt mindestens eine Datei unter dem eingetragenen Schlüssel oder liegen sie
 * unverschlüsselt, stellt haben dateien-umstellen den Rest nach dem Einspielen um.
 *
 * Die Prüfung läuft vor allem anderen; besteht sie, endet der Lauf hier am fehlenden /belege.
 */

const arbeit = mkdtempSync(join(tmpdir(), "haben-einspielen-"));
afterAll(() => rmSync(arbeit, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

const EINSPIELEN = join(import.meta.dirname, "einspielen");
const X = randomBytes(32).toString("base64");
const Y = randomBytes(32).toString("base64");
const id = (schluessel: string) => speicherSchluessel(schluessel)!.id;

/** Ein Stand mit Dump und je einem Beleg unter jedem Schlüssel (`undefined`: unverschlüsselt), abgelegt von Haben */
async function stand(...schluessel: (string | undefined)[]): Promise<{ stand: string; wurzel: string }> {
  const wurzel = mkdtempSync(join(arbeit, "snapshot-"));
  const s = join(wurzel, "stand");
  mkdirSync(s);
  writeFileSync(join(s, "haben.sql.gz"), "");
  for (const [i, wert] of schluessel.entries()) {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "postgres://test@localhost/test");
    vi.stubEnv("BETTER_AUTH_URL", "https://haben.example.de");
    vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
    vi.stubEnv("HABEN_ENCRYPTION_KEY", Buffer.alloc(32).toString("base64"));
    vi.stubEnv("DOCUMENTS_DIR", join(wurzel, "belege"));
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", wert);
    const { storeFile } = await import("../../apps/web/src/server/storage.ts");
    await storeFile(Buffer.from(`%PDF-1.7 Beleg ${i}`));
  }
  return { stand: s, wurzel };
}

function einspielen(s: { stand: string; wurzel: string }, schluessel?: string) {
  const { STORAGE_ENCRYPTION_KEY: _a, STORAGE_ENCRYPTION_KEY_FILE: _b, ...rest } = process.env;
  const umgebung = { ...rest, PGDATABASE: "haben", ...(schluessel === undefined ? {} : { STORAGE_ENCRYPTION_KEY: schluessel }) };
  return spawnSync("bash", [EINSPIELEN, s.stand, s.wurzel], { encoding: "utf8", timeout: 30_000, env: umgebung });
}

const NICHT_SCHREIBBAR = "/belege ist nicht schreibbar";

// Gibt es /belege auf diesem Rechner, ginge der Lauf dort weiter; dann nicht hier testen
describe.skipIf(existsSync("/belege"))("einspielen mit verschlüsselten Belegdateien", () => {
  it("bricht ab, wenn keine Belegdatei des Stands unter dem eingetragenen Schlüssel liegt, und nennt beide", async () => {
    const lauf = einspielen(await stand(X), Y);
    expect(lauf.status).toBe(1);
    expect(lauf.stderr).toContain(`unter dem Schlüssel ${id(X)}, eingetragen ist ${id(Y)}`);
    expect(lauf.stderr).toContain("nichts geändert");
    expect(lauf.stderr).not.toContain(NICHT_SCHREIBBAR);
  });

  it("bricht ab, wenn die Belege verschlüsselt liegen und kein Schlüssel eingetragen ist", async () => {
    const lauf = einspielen(await stand(X));
    expect(lauf.status).toBe(1);
    expect(lauf.stderr).toContain(`unter dem Schlüssel ${id(X)}, STORAGE_ENCRYPTION_KEY ist aber nicht gesetzt`);
    expect(lauf.stderr).not.toContain(NICHT_SCHREIBBAR);
  });

  it.each([
    ["mit demselben Schlüssel", [X], X],
    ["unverschlüsselt, mit Schlüssel (danach umstellen)", [undefined], X],
    ["unverschlüsselt, ohne Schlüssel", [undefined], undefined],
    ["mitten aus einem Schlüsselwechsel, mit einem der beiden", [X, Y], Y],
  ] satisfies [string, (string | undefined)[], string | undefined][])("geht weiter: %s", async (_, imStand, eingetragen) => {
    const lauf = einspielen(await stand(...imStand), eingetragen);
    expect(lauf.stderr).toContain(NICHT_SCHREIBBAR);
  });

  it("geht weiter nach dem Entschlüsseln: leere Ordner des früheren Schlüssels neben unverschlüsselten Dateien, ohne Schlüssel", async () => {
    // haben dateien-umstellen entfernt die alten Fassungen einzeln (dateiEntfernen), die Ordner enc/<Kennung>/<ab> bleiben
    const s = await stand(X, undefined);
    const enc = join(s.wurzel, "belege", "enc");
    for (const eintrag of readdirSync(enc, { recursive: true, withFileTypes: true })) {
      if (eintrag.isFile()) rmSync(join(eintrag.parentPath, eintrag.name));
    }
    expect(readdirSync(join(enc, id(X))).length).toBeGreaterThan(0);
    // Die App startet mit diesem Bestand ohne Schlüssel (belegspeicher-start.ts)
    vi.resetModules();
    vi.stubEnv("STORAGE_ENCRYPTION_KEY", undefined);
    const { storageContents } = await import("../../apps/web/src/server/storage.ts");
    const { belegspeicherPruefen } = await import("../../apps/web/src/server/modules/betrieb/belegspeicher-start.ts");
    expect(belegspeicherPruefen(await storageContents(), undefined)).toBeNull();

    const lauf = einspielen(s);
    expect(lauf.stderr).toContain(NICHT_SCHREIBBAR);
  });

  it("lehnt einen ungültigen Schlüssel ab, bevor es etwas ändert", async () => {
    const lauf = einspielen(await stand(X), "zu-kurz");
    expect(lauf.status).toBe(1);
    expect(lauf.stderr).toContain("STORAGE_ENCRYPTION_KEY muss 32 Byte (base64) sein.");
  });
});
