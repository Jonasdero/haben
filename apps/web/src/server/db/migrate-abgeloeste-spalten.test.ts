import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { problems } from "../modules/auswertungen/test-anhaengbar.ts";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { migrieren, migrationsDb } from "./test-migrationen.ts";

/*
 * Update einer Datenbank mit Altbestand auf die Sperre der abgelösten Spalten: Belege aus der Zeit vor den Positionen (#1975)
 * tragen Kategorie und Privatanteil noch selbst. Sie bleiben, wie sie sind, samt Siegel und Hash-Kette, und offene lassen sich
 * weiter bearbeiten und festschreiben.
 */
describe.skipIf(!testDatabaseUrl)("Migration: Sperre abgelöster Spalten mit Altbestand (Postgres)", () => {
  let sql: postgres.Sql;
  let locked: string;
  let open: string;
  let before: Awaited<ReturnType<typeof snapshot>>;

  const snapshot = async () => ({
    documents: await sql`select * from documents order by id`,
    splits: await sql`select * from document_splits order by id`,
    seals: await sql`select * from seals order by id`,
    chain: await sql`select seq, row_hash from audit_log order by seq`,
  });

  const document = async (filename: string, category: string | null) => {
    const [row] = await sql<{ id: string }[]>`insert into documents (filename, mime_type, size, sha256, category, private_share, net, tax, gross)
      values (${filename}, 'application/pdf', 1, ${filename}, ${category}, 25, 10000, 1900, 11900) returning id`;
    await sql`insert into document_amounts (document_id, tax_rate, net, tax) values (${row!.id}, 1900, 10000, 1900)`;
    return row!.id;
  };

  beforeAll(async () => {
    await (await setupTestDb()).end();
    sql = await migrationsDb();
    await migrieren(sql, "0640_abgeloeste_spalten");
    // Festgeschrieben ohne Positionen, und offen mit Aufteilung und Prozentsatz daneben: beides lässt 0352 stehen
    locked = await document("gebucht.pdf", "telefon");
    await sql`update documents set status = 'gebucht', locked_at = now() where id = ${locked}`;
    open = await document("offen.pdf", null);
    await sql`insert into document_splits (document_id, position, category, tax_rate, net, tax)
      values (${open}, 1, 'internet', 1900, 6000, 1140), (${open}, 2, 'telefon', 1900, 4000, 760)`;
    before = await snapshot();
    expect(before.seals).toHaveLength(1);
    expect(await problems(sql)).toEqual([]);
    await migrieren(sql);
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("lässt Belege, Positionen, Siegel und Kette unverändert, die Prüfung findet nichts", async () => {
    const after = await snapshot();
    expect(after.documents).toMatchObject(before.documents);
    expect(after.splits).toMatchObject(before.splits);
    expect(after.seals).toEqual(before.seals);
    expect(after.chain.slice(0, before.chain.length)).toEqual(before.chain);
    expect(await problems(sql)).toEqual([]);
  });

  it("ein offener Altbeleg lässt sich ändern und festschreiben, sein Privatanteil nur leeren", async () => {
    await expect(sql`update documents set private_share = 30 where id = ${open}`).rejects.toThrow("documents.private_share ist abgelöst");
    await sql`update documents set note = 'geprüft' where id = ${open}`;
    await sql`update documents set status = 'gebucht', locked_at = now() where id = ${open}`;
    expect(await sql`select private_share, note from documents where id = ${open}`).toEqual([{ private_share: 25, note: "geprüft" }]);
    expect(await sql`select 1 from seals where table_name = 'documents' and row_id = ${open}`).toHaveLength(1);
    expect(await problems(sql)).toEqual([]);
  });
});
