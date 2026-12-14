import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../test-db.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../drizzle", import.meta.url));

/*
 * Migration 0453 (#2587): Jede Cent-Spalte wird bigint. `ALTER COLUMN … TYPE bigint` schreibt die Tabelle neu; das Siegel
 * rechnet aber über `to_jsonb` der Zeile, und dort ist 11900 als integer und als bigint dieselbe JSON-Zahl. Der Bestand
 * hier ist deshalb vor der Migration versiegelt, mit Beträgen am oberen Ende von integer, und muss danach dieselben
 * Siegel, dieselbe Hash-Kette und denselben Sollbestand ergeben. Dazu nimmt die Spalte danach einen Betrag an, den
 * integer nicht fassen kann.
 *
 * Quelle: jsonb speichert Zahlen als `numeric`, unabhängig vom ganzzahligen SQL-Typ
 * (https://www.postgresql.org/docs/19/datatype-json.html).
 */
describe.skipIf(!testDatabaseUrl)("Migration 0453: Cent-Spalten als bigint (Postgres)", () => {
  let sql: postgres.Sql;
  /** Siegel und Kette, wie sie vor der Migration stehen */
  let vorher: { siegel: { row_id: string; digest: string }[]; kette: { seq: number; row_hash: string }[] };
  const ID = {
    kontakt: "00000000-0000-4000-8000-0000000000c1",
    buchung: "00000000-0000-4000-8000-0000000000e1",
    rechnung: "00000000-0000-4000-8000-0000000000a1",
    beleg: "00000000-0000-4000-8000-0000000000d1",
  };
  /** 21.474.836,47 €: der größte Betrag, den eine integer-Spalte in Cent fasst */
  const INT4_MAX = 2_147_483_647;

  beforeAll(async () => {
    const name = decodeURIComponent(new URL(testDatabaseUrl!).pathname.slice(1));
    const admin = postgres(process.env.TEST_DATABASE_URL!, { max: 1, onnotice: () => {} });
    await admin`drop database if exists ${admin(name)} with (force)`;
    await admin`create database ${admin(name)}`;
    await admin.end();
    const vorherFolder = mkdtempSync(join(tmpdir(), "haben-migrationen-"));
    cpSync(MIGRATIONS, vorherFolder, { recursive: true });
    const full = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8"));
    const idx = full.entries.findIndex((e: { tag: string }) => e.tag === "0453_cent_bigint");
    writeFileSync(join(vorherFolder, "meta", "_journal.json"), JSON.stringify({ ...full, entries: full.entries.slice(0, idx) }));
    sql = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(drizzle(sql), { migrationsFolder: vorherFolder });
    await bestand();
    vorher = {
      siegel: [...(await sql<{ row_id: string; digest: string }[]>`select row_id, digest from seals order by row_id`)],
      kette: [...(await sql<{ seq: number; row_hash: string }[]>`select seq, row_hash from audit_log order by seq`)],
    };
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS });
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  /** Je versiegelter Tabelle ein Datensatz, mit Beträgen, die integer gerade noch fasst */
  async function bestand() {
    await sql`insert into company (id, name, versteuerung) values (1, 'Testfirma', 'ist')`;
    await sql`insert into contacts (id, name) values (${ID.kontakt}, 'Kunde A')`;
    await sql.begin(async (tx) => {
      await tx`insert into journal_entries (id, date, description, source_type, source_id, kontenrahmen)
        values (${ID.buchung}, '2025-03-10', 'Zahlung RE-2025-0001', 'manuell', gen_random_uuid(), 'SKR03')`;
      await tx`insert into journal_lines (entry_id, account, debit, credit)
        values (${ID.buchung}, '1200', ${INT4_MAX}, 0), (${ID.buchung}, '8400', 0, ${INT4_MAX})`;
      await tx`update journal_entries set locked_at = now() where id = ${ID.buchung}`;
    });
    await sql`insert into invoices (id, contact_id, issue_date, due_date, net, tax, gross)
      values (${ID.rechnung}, ${ID.kontakt}, '2025-03-01', '2025-03-15', 1_800_000_000, 342_000_000, 2_142_000_000)`;
    await sql`insert into invoice_lines (invoice_id, position, description, quantity, unit, unit_price, tax_rate, net)
      values (${ID.rechnung}, 1, 'Beratung', 1000, 'C62', 1_800_000_000, 1900, 1_800_000_000)`;
    await sql`insert into invoice_taxes (invoice_id, rate, base, tax) values (${ID.rechnung}, 1900, 1_800_000_000, 342_000_000)`;
    await sql`update invoices set status = 'final', number = 'RE-2025-0001', number_year = 2025, number_counter = 1, locked_at = now()
      where id = ${ID.rechnung}`;
    await sql`insert into documents (id, sha256, filename, mime_type, size, supplier_name, document_date, net, tax, gross)
      values (${ID.beleg}, ${"c".repeat(64)}, 'beleg.pdf', 'application/pdf', 1234, 'Lieferant B', '2025-03-05',
              ${INT4_MAX}, 0, ${INT4_MAX})`;
    await sql`insert into document_amounts (document_id, tax_rate, net, tax) values (${ID.beleg}, 0, ${INT4_MAX}, 0)`;
    await sql`update documents set status = 'gebucht', locked_at = now() where id = ${ID.beleg}`;
  }

  it("lässt Siegel und Hash-Kette unverändert und meldet nichts", async () => {
    expect(await sql`select row_id, digest from seals order by row_id`).toEqual(vorher.siegel);
    const letzter = vorher.kette.at(-1)!.seq;
    expect(await sql`select seq, row_hash from audit_log where seq <= ${letzter} order by seq`).toEqual(vorher.kette);
    // Danach nur, was spätere Migrationen anhängen: Formate der Siegel und Hinweis auf ihre Umstellung (0480, #2780)
    expect(
      await sql`select table_name, actor from audit_log where seq > ${letzter}
        and not (table_name in ('seal_formats', 'seal_documents') and actor = 'system:migration')`,
    ).toEqual([]);
    expect(await sql`select art, tabelle, zeile, befund from haben_integrity_problems()`).toEqual([]);
    // #1580: Die Standardwerte der versiegelten Tabellen stehen im Sollbestand; die Umstellung ändert keinen
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { checkTriggerIntegrity } = await import("./trigger-inventory.ts");
    expect(await checkTriggerIntegrity(drizzle(sql))).toEqual({ problems: [], hints: [] });
  });

  it("behält die Beträge des Bestands", async () => {
    // Die rohe Verbindung liest bigint als Text; die App liest ihn über Drizzle als Zahl (mode: "number")
    expect(await sql`select debit::text as debit, credit::text as credit from journal_lines where entry_id = ${ID.buchung} order by debit desc`).toEqual([
      { debit: `${INT4_MAX}`, credit: "0" },
      { debit: "0", credit: `${INT4_MAX}` },
    ]);
    expect(await sql`select net::text as net, tax::text as tax, gross::text as gross from invoices where id = ${ID.rechnung}`).toEqual([
      { net: "1800000000", tax: "342000000", gross: "2142000000" },
    ]);
    expect(await sql`select gross::text as gross from documents where id = ${ID.beleg}`).toEqual([{ gross: `${INT4_MAX}` }]);
  });

  it("macht die Spalten zu bigint und nimmt danach einen größeren Betrag an", async () => {
    const typen = await sql<{ table_name: string; column_name: string; data_type: string }[]>`
      select table_name, column_name, data_type from information_schema.columns
       where table_schema = 'public' and table_name in ('journal_lines', 'invoices', 'documents')
         and column_name in ('debit', 'credit', 'net', 'tax', 'gross')
       order by table_name, column_name`;
    expect(typen).toEqual([
      { table_name: "documents", column_name: "gross", data_type: "bigint" },
      { table_name: "documents", column_name: "net", data_type: "bigint" },
      { table_name: "documents", column_name: "tax", data_type: "bigint" },
      { table_name: "invoices", column_name: "gross", data_type: "bigint" },
      { table_name: "invoices", column_name: "net", data_type: "bigint" },
      { table_name: "invoices", column_name: "tax", data_type: "bigint" },
      { table_name: "journal_lines", column_name: "credit", data_type: "bigint" },
      { table_name: "journal_lines", column_name: "debit", data_type: "bigint" },
    ]);
    const eintrag = await sql.begin(async (tx) => {
      const [e] = await tx<{ id: string }[]>`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2025-04-01', 'Darlehen', 'manuell', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit)
        values (${e!.id}, '1200', 2_500_000_000, 0), (${e!.id}, '1700', 0, 2_500_000_000)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
      return e!.id;
    });
    expect(await sql`select debit::text as debit from journal_lines where entry_id = ${eintrag} and debit > 0`).toEqual([{ debit: "2500000000" }]);
  });
});
