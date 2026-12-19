import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { belegVerschluesselung, speicherSchluessel } from "../../apps/web/src/server/storage-verschluesselung.ts";
import { testDatabaseUrl } from "../../apps/web/src/server/test-db.ts";
import { dumpAblegen, neuerStand, pruefen, type Stand, zusammenfassung } from "./test-pruefen.ts";

/*
 * Test-Restore mit verschlüsselten Belegdateien (#3434): Mit STORAGE_ENCRYPTION_KEY liegt eine Datei im Snapshot unter
 * belege/enc/<Kennung>/<ab>/<HMAC>. Der Backup-Dienst bekommt denselben Schlüssel, bildet daraus den Namen, entschlüsselt
 * und vergleicht die Prüfsumme. Die Dateien legt hier Haben selbst ab (server/storage.ts), im Format von
 * @speicherstadt/secrets; ändert sich das Format, fällt es hier auf.
 */

const arbeit = mkdtempSync(join(tmpdir(), "haben-pruefen-enc-"));
afterAll(() => rmSync(arbeit, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

const SCHLUESSEL = randomBytes(32).toString("base64");
const BELEGE = [Buffer.from("%PDF-1.7 Rechnung 1"), Buffer.from("%PDF-1.7 Quittung 2")];

/** Legt die Belege mit Haben unter belege/ des Snapshots ab, mit oder ohne Schlüssel, und gibt den Stand mit Dump zurück */
async function standMitBelegen(schluessel: string | undefined, belege: Buffer[] = BELEGE): Promise<Stand> {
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
  for (const beleg of belege) hashes.push(await storeFile(beleg));
  dumpAblegen(
    s,
    `CREATE TABLE documents (id integer PRIMARY KEY, sha256 text);
${hashes.map((hash, i) => `INSERT INTO documents VALUES (${i + 1}, '${hash}');`).join("\n")}`,
  );
  return s;
}

/** Pfade aller Dateien im Snapshot, relativ zu belege/ */
const dateien = (s: Stand) =>
  readdirSync(join(s.snapshot, "belege"), { recursive: true, withFileTypes: true })
    .filter((eintrag) => eintrag.isFile())
    .map((eintrag) => join(eintrag.parentPath, eintrag.name).slice(join(s.snapshot, "belege").length + 1));

// Jeder Test startet das Prüfskript, das eine Wegwerf-Datenbank anlegt und den Dump einspielt: 2 bis 4 s, unter Last in der CI über 5 s.
describe.skipIf(!testDatabaseUrl)("Test-Restore mit verschlüsselten Belegdateien (Postgres)", { timeout: 30_000 }, () => {
  it("entschlüsselt die Stichprobe mit STORAGE_ENCRYPTION_KEY und prüft ihre Prüfsumme", async () => {
    const s = await standMitBelegen(SCHLUESSEL);
    expect(dateien(s).every((pfad) => pfad.startsWith("enc/"))).toBe(true);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: SCHLUESSEL });
    expect(lauf.stderr).toBe("");
    expect(lauf.status).toBe(0);
    expect(zusammenfassung(lauf)).toBe("1 Tabellen, 2 Dateien");
  });

  it("liest den Schlüssel auch aus STORAGE_ENCRYPTION_KEY_FILE", async () => {
    const s = await standMitBelegen(SCHLUESSEL);
    const datei = join(s.stand, "..", "schluessel");
    writeFileSync(datei, `${SCHLUESSEL}\n`);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY_FILE: datei });
    expect(lauf.status).toBe(0);
    expect(zusammenfassung(lauf)).toBe("1 Tabellen, 2 Dateien");
  });

  it("nennt STORAGE_ENCRYPTION_KEY, wenn der Backup-Dienst den Schlüssel nicht hat", async () => {
    const s = await standMitBelegen(SCHLUESSEL);

    const lauf = pruefen(s);
    expect(lauf.status).not.toBe(0);
    expect(lauf.stderr).toContain("fehlt im Snapshot a1b2c3d4");
    expect(lauf.stderr).toContain("braucht der Backup-Dienst STORAGE_ENCRYPTION_KEY");
  });

  it.each([
    ["base64url", (bytes: Buffer) => bytes.toString("base64url")],
    ["ohne „=“ am Ende", (bytes: Buffer) => bytes.toString("base64").replace("=", "")],
  ])("nimmt den Schlüssel wie die App auch als %s", async (_form, schreiben) => {
    const bytes = randomBytes(32);
    // Beginnt base64url mit „-_“, im Standardalphabet mit „+/“
    bytes.set([0xfb, 0xff, 0xbf]);
    const schluessel = schreiben(bytes);
    const s = await standMitBelegen(schluessel);
    expect(dateien(s).every((pfad) => pfad.startsWith("enc/"))).toBe(true);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: schluessel });
    expect(lauf.stderr).toBe("");
    expect(lauf.status).toBe(0);
    expect(zusammenfassung(lauf)).toBe("1 Tabellen, 2 Dateien");
  });

  it("meldet Dateien unter einem anderen Schlüssel als nicht lesbar", async () => {
    const s = await standMitBelegen(SCHLUESSEL);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
    expect(lauf.status).not.toBe(0);
    expect(lauf.stderr).toContain("lässt sich mit STORAGE_ENCRYPTION_KEY nicht entschlüsseln");
  });

  it("prüft mit Schlüssel auch einen Snapshot von vor dem Umstellen, dessen Dateien unverschlüsselt liegen", async () => {
    const s = await standMitBelegen(undefined);
    expect(dateien(s).some((pfad) => pfad.startsWith("enc/"))).toBe(false);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: SCHLUESSEL });
    expect(lauf.status).toBe(0);
    expect(zusammenfassung(lauf)).toBe("1 Tabellen, 2 Dateien");
  });

  it("Angriff: eine im Snapshot veränderte verschlüsselte Datei meldet der Test-Restore als beschädigt", async () => {
    const s = await standMitBelegen(SCHLUESSEL);
    for (const pfad of dateien(s)) {
      const datei = join(s.snapshot, "belege", pfad);
      const inhalt = readFileSync(datei);
      inhalt[inhalt.length - 1] ^= 0x01;
      writeFileSync(datei, inhalt);
    }

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: SCHLUESSEL });
    expect(lauf.status).not.toBe(0);
    expect(lauf.stderr).toContain("ist beschädigt");
  });

  it("Angriff: ein anderer Klartext mit gültigem Tag unter dem Namen einer Datei fällt mit seiner Prüfsumme auf", async () => {
    const s = await standMitBelegen(SCHLUESSEL);
    const verschluesselung = belegVerschluesselung(speicherSchluessel(SCHLUESSEL)!);
    for (const pfad of dateien(s)) {
      writeFileSync(join(s.snapshot, "belege", pfad), verschluesselung.verschluesseln(Buffer.from("%PDF-1.7 untergeschoben"), pfad));
    }

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: SCHLUESSEL });
    expect(lauf.status).not.toBe(0);
    expect(lauf.stderr).toContain("hat eine andere Prüfsumme");
  });

  it("Angriff: eine Datei, deren GCM-Tag allein verändert ist, meldet der Test-Restore als beschädigt", async () => {
    // Der Klartext kommt dann unverändert zurück, die Prüfsumme passt; die App öffnet die Datei aber nicht
    const s = await standMitBelegen(SCHLUESSEL);
    const [pfad] = dateien(s);
    const datei = join(s.snapshot, "belege", pfad!);
    const inhalt = readFileSync(datei);
    // Kopf: SPSC, Version, Kennung, Salz (41 Byte), Nonce (12), dann der Tag (16)
    inhalt[41 + 12] ^= 0x01;
    writeFileSync(datei, inhalt);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: SCHLUESSEL });
    expect(lauf.status).not.toBe(0);
    expect(lauf.stderr).toContain("ist beschädigt");
  });

  it("prüft den Tag auch über viele Blöcke und eine Länge, die kein Vielfaches von 16 ist", async () => {
    const s = await standMitBelegen(SCHLUESSEL, [randomBytes(100_003), Buffer.from("x")]);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: SCHLUESSEL });
    expect(lauf.stderr).toBe("");
    expect(lauf.status).toBe(0);
    expect(zusammenfassung(lauf)).toBe("1 Tabellen, 2 Dateien");
  });

  it("Angriff: der Schlüssel steht nie in den Argumenten eines Programms und in keiner Ausgabe", async () => {
    const s = await standMitBelegen(SCHLUESSEL);
    // openssl über einen Ersatz, der seine Argumente mitschreibt und dann das echte Programm startet
    const echt = spawnSync("sh", ["-c", "command -v openssl"], { encoding: "utf8" }).stdout.trim();
    const log = join(s.bin, "argumente");
    writeFileSync(join(s.bin, "openssl"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexec "${echt}" "$@"\n`);
    chmodSync(join(s.bin, "openssl"), 0o755);

    const lauf = pruefen(s, { STORAGE_ENCRYPTION_KEY: SCHLUESSEL });
    expect(lauf.status).toBe(0);
    const argumente = readFileSync(log, "utf8");
    const hex = Buffer.from(SCHLUESSEL, "base64").toString("hex");
    expect(argumente).not.toBe("");
    for (const form of [SCHLUESSEL, hex, hex.toUpperCase()]) {
      expect(argumente).not.toContain(form);
      expect(lauf.stdout + lauf.stderr).not.toContain(form);
    }
  });

  it.each([
    ["kein base64 mit 32 Byte", { STORAGE_ENCRYPTION_KEY: "zu-kurz" }, "STORAGE_ENCRYPTION_KEY muss 32 Byte (base64) sein"],
    [
      "Wert und Datei zugleich",
      { STORAGE_ENCRYPTION_KEY: SCHLUESSEL, STORAGE_ENCRYPTION_KEY_FILE: "/dev/null" },
      "STORAGE_ENCRYPTION_KEY und STORAGE_ENCRYPTION_KEY_FILE sind beide gesetzt",
    ],
    ["Datei fehlt", { STORAGE_ENCRYPTION_KEY_FILE: "/gibt/es/nicht" }, "STORAGE_ENCRYPTION_KEY_FILE lässt sich nicht lesen"],
  ])("bricht vor dem Einspielen ab: %s", async (_fall, env, meldung) => {
    const s = await standMitBelegen(SCHLUESSEL);

    const lauf = pruefen(s, env);
    expect(lauf.status).not.toBe(0);
    expect(lauf.stderr).toContain(meldung);
    expect(lauf.stdout).not.toContain("Spiele Snapshot");
  });
});
