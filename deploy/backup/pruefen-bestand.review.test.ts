import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../apps/web/src/server/test-db.ts";

const SCRIPT = fileURLToPath(new URL("./pruefen", import.meta.url));
const arbeit = mkdtempSync(join(tmpdir(), "haben-pruefen-"));
afterAll(() => rmSync(arbeit, { recursive: true, force: true }));

const sha256 = (inhalt: Buffer) => createHash("sha256").update(inhalt).digest("hex");

/*
 * TDD-Review zu #2897 (Gegenprobe): Der Test-Restore zieht seine Stichprobe nur aus Zeilen, deren PDF im Dokumentenspeicher
 * liegt (dritter Teil der refs, `AND pdf IS NULL`). Eine Rechnung von vor #2835 trägt den SHA-256, ihr PDF steht aber in der
 * Spalte und nie als Datei im Belegverzeichnis. pruefen.test.ts vergleicht nur die Liste mit FILE_REFERENCES.
 */
describe.skipIf(!testDatabaseUrl)("Test-Restore mit Rechnungen aus der Zeit vor der Ablage im Speicher (Postgres)", () => {
  it("prüft nur die Datei der neuen Rechnung und nicht den SHA-256 einer Rechnung mit PDF in der Spalte", () => {
    const bestand = Buffer.from("%PDF-1.7 Bestand in der Spalte");
    const neu = Buffer.from("%PDF-1.7 neu im Dokumentenspeicher");
    // Ein Snapshot wie ihn das Backup-Image bereitstellt: Dump unter haben.sql.gz, Dateien unter /belege/<ab>/<SHA-256>
    const stand = join(arbeit, "stand");
    mkdirSync(stand);
    writeFileSync(
      join(stand, "haben.sql.gz"),
      gzipSync(`CREATE TABLE invoices (id integer PRIMARY KEY, pdf bytea, pdf_sha256 text);
INSERT INTO invoices VALUES (1, '\\x${bestand.toString("hex")}', '${sha256(bestand)}');
INSERT INTO invoices VALUES (2, NULL, '${sha256(neu)}');
--
-- PostgreSQL database dump complete
--
`),
    );
    const belege = join(arbeit, "snapshot");
    mkdirSync(join(belege, "belege", sha256(neu).slice(0, 2)), { recursive: true });
    writeFileSync(join(belege, "belege", sha256(neu).slice(0, 2), sha256(neu)), neu);
    // backup-datei liest im Backup-Image eine Datei aus dem Snapshot; hier aus dem Ordner oben
    const bin = join(arbeit, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "backup-datei"), `#!/bin/sh\nexec cat "${belege}$1"\n`);
    chmodSync(join(bin, "backup-datei"), 0o755);

    const url = new URL(testDatabaseUrl!);
    const lauf = spawnSync(SCRIPT, [stand], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        BACKUP_SNAPSHOT: "a1b2c3d4",
        RESTORE_CHECK_FILES: "20",
        PGHOST: url.hostname,
        PGPORT: url.port || "5432",
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGDATABASE: url.pathname.slice(1),
      },
    });
    expect(lauf.stderr).not.toContain("fehlt im Snapshot");
    expect(lauf.status).toBe(0);
    expect(lauf.stdout.trim().split("\n").at(-1)).toBe("1 Tabellen, 1 Datei");
  });
});
