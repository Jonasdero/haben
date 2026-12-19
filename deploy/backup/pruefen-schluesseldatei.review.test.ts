import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { secretsAusDateien } from "../../apps/web/src/server/secret-dateien.ts";
import { speicherSchluessel } from "../../apps/web/src/server/storage-verschluesselung.ts";
import { testDatabaseUrl } from "../../apps/web/src/server/test-db.ts";
import { dumpAblegen, neuerStand, pruefen, type Stand, zusammenfassung } from "./test-pruefen.ts";

/*
 * TDD-Review zu #3448, Runde 2: b83d39654 lässt den Test-Restore den Schlüssel lesen wie die App (base64url, ohne „=“).
 * Aus STORAGE_ENCRYPTION_KEY_FILE nimmt die App den Inhalt ohne den Zeilenumbruch am Ende, auch „\r\n“
 * (secret-dateien.ts, dateiLesen); belegschluessel liest die Datei mit $(cat …), das nur „\n“ abschneidet.
 */

const arbeit = mkdtempSync(join(tmpdir(), "haben-pruefen-datei-review-"));
afterAll(() => rmSync(arbeit, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

const SCHLUESSEL = randomBytes(32).toString("base64");
const BELEGE = [Buffer.from("%PDF-1.7 Rechnung 1"), Buffer.from("%PDF-1.7 Quittung 2")];

/** Wie in pruefen-verschluesselt.test.ts: Belege mit Haben verschlüsselt unter belege/ des Snapshots, dazu der Dump */
async function standMitBelegen(schluessel: string): Promise<Stand> {
  const s = neuerStand(arbeit);
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgres://test@localhost/test");
  vi.stubEnv("BETTER_AUTH_URL", "https://haben.example.de");
  vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
  vi.stubEnv("HABEN_ENCRYPTION_KEY", Buffer.alloc(32).toString("base64"));
  vi.stubEnv("DOCUMENTS_DIR", join(s.snapshot, "belege"));
  vi.stubEnv("STORAGE_ENCRYPTION_KEY", schluessel);
  const { storeFile } = await import("../../apps/web/src/server/storage.ts");
  const hashes: string[] = [];
  for (const beleg of BELEGE) hashes.push(await storeFile(beleg));
  dumpAblegen(
    s,
    `CREATE TABLE documents (id integer PRIMARY KEY, sha256 text);
${hashes.map((hash, i) => `INSERT INTO documents VALUES (${i + 1}, '${hash}');`).join("\n")}`,
  );
  return s;
}

describe.skipIf(!testDatabaseUrl)("Test-Restore mit dem Schlüssel als Datei mit Windows-Zeilenende (Postgres)", () => {
  it("prüft die Stichprobe mit einer Schlüsseldatei, die die App annimmt", async () => {
    const s = await standMitBelegen(SCHLUESSEL);
    const datei = join(s.stand, "..", "schluessel");
    writeFileSync(datei, `${SCHLUESSEL}\r\n`);

    // Die App liest dieselbe Datei als gültigen Schlüssel, und zwar als SCHLUESSEL
    const umgebung: NodeJS.ProcessEnv = { STORAGE_ENCRYPTION_KEY_FILE: datei };
    secretsAusDateien({ namen: ["STORAGE_ENCRYPTION_KEY"], umgebung });
    expect(speicherSchluessel(umgebung.STORAGE_ENCRYPTION_KEY!)?.id).toBe(speicherSchluessel(SCHLUESSEL)!.id);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY_FILE: datei });
    expect(lauf.stderr).toBe("");
    expect(lauf.status).toBe(0);
    expect(zusammenfassung(lauf)).toBe("1 Tabellen, 2 Dateien");
  });
});
