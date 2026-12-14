import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test-db.ts";
import { bestandJeArt } from "./test-siegel-bestand.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../drizzle", import.meta.url));

type Befund = { art: string; tabelle: string; zeile: string | null; seq: string | null; befund: string };

/*
 * Migration 0480 (#2780): Der Bestand wird Format 0. Je Art ist vor dem Update ein Datensatz über die Trigger versiegelt,
 * mit PDF bei Rechnung, Angebot und Lohnabrechnung. Zwei Siegel sind schon vorher gebrochen: am Beleg eine versiegelte
 * Spalte, an der Buchung die Spaltenliste des Siegels und eine Spalte, die es danach nicht mehr abdeckt (#1574). Nach dem
 * Update meldet die Prüfung genau dieselben Befunde, kein Siegel ist neu ausgestellt, und die Umstellung steht in der Kette.
 */
describe.skipIf(!testDatabaseUrl)("Migration 0480: Siegel über Dokumente, Bestand als Format 0 (Postgres)", () => {
  let sql: postgres.Sql;
  let ids: Record<string, string>;
  let vorher: { befunde: Befund[]; siegel: { id: string; table_name: string; row_id: string; digest: string }[] };

  beforeAll(async () => {
    const name = decodeURIComponent(new URL(testDatabaseUrl!).pathname.slice(1));
    const admin = postgres(process.env.TEST_DATABASE_URL!, { max: 1, onnotice: () => {} });
    await admin`drop database if exists ${admin(name)} with (force)`;
    await admin`create database ${admin(name)}`;
    await admin.end();
    const vorherFolder = mkdtempSync(join(tmpdir(), "haben-migrationen-"));
    cpSync(MIGRATIONS, vorherFolder, { recursive: true });
    const full = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8"));
    const idx = full.entries.findIndex((e: { tag: string }) => e.tag === "0479_siegel_dokumente_tabellen");
    writeFileSync(join(vorherFolder, "meta", "_journal.json"), JSON.stringify({ ...full, entries: full.entries.slice(0, idx) }));
    sql = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(drizzle(sql), { migrationsFolder: vorherFolder });
    ids = await bestandJeArt(sql, "SKR03");
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update documents set supplier_name = 'Geändert' where id = ${ids.documents!}`;
      await tx`update seals set columns = jsonb_set(columns, '{journal_lines}', (columns -> 'journal_lines') - 'basis')
                where row_id = ${ids.journal_entries!}`;
      await tx`update journal_lines set basis = 99999 where entry_id = ${ids.journal_entries!} and basis is null`;
    });
    vorher = {
      befunde: [...(await sql<Befund[]>`select * from haben_integrity_problems()`)],
      siegel: [
        ...(await sql<{ id: string; table_name: string; row_id: string; digest: string }[]>`select id, table_name, row_id, digest from seals order by id`),
      ],
    };
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS });
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("meldet danach dieselben Befunde, auch an den schon gebrochenen Siegeln", async () => {
    expect(vorher.befunde.map(({ seq: _, ...b }) => b)).toEqual(
      expect.arrayContaining([
        { art: "siegel", tabelle: "documents", zeile: ids.documents, befund: "Inhalt passt nicht zum Siegel" },
        { art: "siegel", tabelle: "journal_entries", zeile: ids.journal_entries, befund: "Spalte journal_lines.basis geändert, die das Siegel nicht abdeckt" },
      ]),
    );
    // Die geänderte Spaltenliste geht in den Hash ein und steht anders im Audit-Log
    expect(vorher.befunde.map(({ seq: _, ...b }) => b)).toEqual(
      expect.arrayContaining([
        { art: "siegel", tabelle: "journal_entries", zeile: ids.journal_entries, befund: "Inhalt passt nicht zum Siegel" },
        { art: "siegel", tabelle: "journal_entries", zeile: ids.journal_entries, befund: "Siegel weicht vom Eintrag im Audit-Log ab" },
      ]),
    );
    expect(vorher.befunde).toHaveLength(4);
    const nachher = await sql<Befund[]>`select * from haben_integrity_problems()`;
    const ordnen = (befunde: Befund[]) => [...befunde].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(ordnen([...nachher])).toEqual(ordnen(vorher.befunde));
  });

  it("stellt kein Siegel neu aus und legt zu jedem den Text ab, über den sein Hash ging", async () => {
    const siegel = await sql<{ id: string; table_name: string; row_id: string; digest: string; format: number; nachgerechnet: string }[]>`
      select s.id, s.table_name, s.row_id, s.digest, s.format, encode(sha256(convert_to(haben_seal_hashed(d.body, f.content_paths), 'UTF8')), 'hex') as nachgerechnet
        from seals s join seal_documents d on d.seal_id = s.id join seal_formats f on f.table_name = s.table_name and f.format = s.format
       order by s.id`;
    expect(siegel.map(({ id, table_name, row_id, digest }) => ({ id, table_name, row_id, digest }))).toEqual(vorher.siegel);
    expect(new Set(siegel.map((s) => s.format))).toEqual(new Set([0]));
    // Außer an den beiden gebrochenen Siegeln passt jeder Text zu seinem Hash
    expect(siegel.filter((s) => s.nachgerechnet !== s.digest).map((s) => s.table_name)).toEqual(["journal_entries", "documents"]);
  });

  it("legt jedes versiegelte PDF einmal in seal_contents ab und nennt im Text nur seinen Hash", async () => {
    for (const art of ["invoices", "quotes", "payslips"]) {
      const [row] = await sql<{ verweis: string; gleich: boolean }[]>`
        select d.body::jsonb -> ${art} ->> 'pdf' as verweis, c.content = t.pdf as gleich
          from seals s join seal_documents d on d.seal_id = s.id
          join ${sql(art)} t on t.id = s.row_id
          left join seal_contents c on c.sha256 = d.body::jsonb -> ${art} ->> 'pdf'
         where s.table_name = ${art}`;
      expect({ art, verweis: row!.verweis.length, gleich: row!.gleich }).toEqual({ art, verweis: 64, gleich: true });
    }
  });

  it("steht mit einem Hinweis in der Kette und versiegelt Neues mit Format 1", async () => {
    const [hinweis] = await sql<{ actor: string; anzahl: number }[]>`
      select actor, (new_value ->> 'anzahl')::int as anzahl from audit_log where table_name = 'seal_documents' and new_value ? 'hinweis'`;
    expect(hinweis).toEqual({ actor: "system:migration", anzahl: vorher.siegel.length });
    const [e] = await sql.begin(async (tx) => {
      const [neu] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2026-05-10', 'Neu', 'manuell', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${neu!.id}, '1200', 100, 0), (${neu!.id}, '8400', 0, 100)`;
      await tx`update journal_entries set locked_at = now() where id = ${neu!.id}`;
      return [neu!];
    });
    expect(await sql`select format, columns from seals where row_id = ${e!.id}`).toEqual([{ format: 1, columns: null }]);
  });

  it("meldet am alten Siegel eine Änderung an den Tabellen als Abgleich", async () => {
    let found: Befund[] = [];
    const rollback = new Error("rollback");
    await sql
      .begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update invoices set gross = 1 where id = ${ids.invoices!}`;
        await tx`set local session_replication_role = origin`;
        found = [...(await tx<Befund[]>`select * from haben_integrity_problems() where tabelle = 'invoices'`)];
        throw rollback;
      })
      .catch((error) => {
        if (error !== rollback) throw error;
      });
    expect(found).toEqual([{ art: "abgleich", tabelle: "invoices", zeile: ids.invoices, seq: null, befund: "Tabellen weichen vom Dokument ab" }]);
  });
});
