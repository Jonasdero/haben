import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { abzugDatenExportieren, abzugDatenImportieren } from "../../e2e/abzug.ts";
import { setupTestDb, testDatabaseUrl } from "./test-db.ts";

describe.skipIf(!testDatabaseUrl)("E2E-Abzug JSON-Export/-Import (Postgres)", () => {
  it("überträgt Tabellen samt bytea-Spalten, Audit-Log-Hashes und Sequenzen verlustfrei in eine frische Datenbank", async () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-abzug-test-"));
    const dumpDatei = join(dir, "daten.json");
    try {
      const quelle = await setupTestDb();
      let erwartetAudit: unknown;
      try {
        await quelle`insert into company (id, name, kontenrahmen) values (1, 'Abzug-GmbH', 'SKR04')`;
        await quelle`insert into contacts (id, name, strasse, plz, ort, land) values ('00000000-0000-4000-8000-000000000001', 'Kunde', 'Str 1', '10115', 'Berlin', 'DE')`;
        await quelle`select nextval('public.documents_extraction_queue_seq')`;
        await quelle`select nextval('public.documents_extraction_queue_seq')`;
        // seal_contents.sha256 ist eine erzeugte Spalte (0479): Das Einspielen darf sie nicht mit einfügen
        await quelle`insert into seal_contents (content) values (${Buffer.from([1, 2, 3])})`;
        erwartetAudit = await quelle`select id, table_name, encode(prev_hash, 'hex') as prev, encode(row_hash, 'hex') as hash from audit_log order by id`;
      } finally {
        await quelle.end();
      }

      await abzugDatenExportieren(testDatabaseUrl!, dumpDatei);

      // Frische, leere Datenbank (wie ein zweiter CI-Runner nach db:migrate)
      const ziel = await setupTestDb();
      try {
        expect(await ziel`select name from company`).toEqual([]);
        await abzugDatenImportieren(testDatabaseUrl!, dumpDatei);

        expect(await ziel`select name, kontenrahmen from company`).toEqual([{ name: "Abzug-GmbH", kontenrahmen: "SKR04" }]);
        expect(await ziel`select name from contacts`).toEqual([{ name: "Kunde" }]);
        expect(await ziel`select contact_id from contact_versions`).toHaveLength(1);
        expect(await ziel`select sha256, content from seal_contents`).toEqual([
          { sha256: "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81", content: Buffer.from([1, 2, 3]) },
        ]);
        const danachAudit = await ziel`select id, table_name, encode(prev_hash, 'hex') as prev, encode(row_hash, 'hex') as hash from audit_log order by id`;
        expect(danachAudit).toEqual(erwartetAudit);
        const [seq] = await ziel<{ v: string }[]>`select nextval('public.documents_extraction_queue_seq')::text as v`;
        expect(seq!.v).toBe("3");
      } finally {
        await ziel.end();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
