import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../apps/web/src/server/test-db.ts";
import { dumpAblegen, neuerStand, pruefen, zusammenfassung } from "./test-pruefen.ts";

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
    const s = neuerStand(arbeit);
    dumpAblegen(
      s,
      `CREATE TABLE invoices (id integer PRIMARY KEY, pdf bytea, pdf_sha256 text);
INSERT INTO invoices VALUES (1, '\\x${bestand.toString("hex")}', '${sha256(bestand)}');
INSERT INTO invoices VALUES (2, NULL, '${sha256(neu)}');`,
    );
    // Dateien im Snapshot unter /belege/<ab>/<SHA-256>
    mkdirSync(join(s.snapshot, "belege", sha256(neu).slice(0, 2)), { recursive: true });
    writeFileSync(join(s.snapshot, "belege", sha256(neu).slice(0, 2), sha256(neu)), neu);

    const lauf = pruefen(s);
    expect(lauf.stderr).not.toContain("fehlt im Snapshot");
    expect(lauf.status).toBe(0);
    expect(zusammenfassung(lauf)).toBe("1 Tabellen, 1 Datei");
  });
});
