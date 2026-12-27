import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { altbestandSchreiben, setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { RETIRED_COLUMNS } from "./retired-columns.ts";

type RetiredColumn = (typeof RETIRED_COLUMNS)[number];

/** Je Tabelle eine Zeile ohne abgelöste Werte und eine andere Spalte zum Ändern */
const ROWS: Record<RetiredColumn["table"], { row: () => Record<string, unknown>; other: string }> = {
  documents: { row: () => ({ filename: "beleg.pdf", mime_type: "application/pdf", size: 1, sha256: crypto.randomUUID() }), other: "note" },
};

const ACCOUNTS = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"] as const;

/** Je Spalte zwei verschiedene Inhalte; ein neuer Eintrag im Register braucht hier seinen */
const VALUES: { [C in RetiredColumn as `${C["table"]}.${C["column"]}`]: readonly [string | number, string | number] } = {
  "documents.category": ["telefon", "internet"],
  "documents.own_account_id": ACCOUNTS,
  "documents.private_share": [25, 30],
};

describe.skipIf(!testDatabaseUrl)("Abgelöste Spalten nehmen keine neuen Werte an (Postgres)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into own_accounts (id, account, name, parent_category, kontenrahmen, created_by)
      values (${ACCOUNTS[0]}, '4921', 'Telefon Büro', 'telefon', 'SKR03', 'test'), (${ACCOUNTS[1]}, '4922', 'Telefon Werkstatt', 'telefon', 'SKR03', 'test')`;
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("Register und Trigger der Datenbank stimmen in beide Richtungen überein", async () => {
    const triggers = await sql<{ name: string; table: string; column: string; replacement: string; issue: string; type: number; enabled: string }[]>`
      select t.tgname as name, c.relname as "table", args[1] as "column", args[2] as replacement, args[3] as issue, t.tgtype::int as type, t.tgenabled as enabled
        from pg_trigger t join pg_class c on c.oid = t.tgrelid,
             lateral (select string_to_array(encode(t.tgargs, 'escape'), '\\000') as args) a
       where t.tgfoid = 'public.haben_reject_retired_column'::regproc order by t.tgname`;
    // tgtype: 1 je Zeile, 2 BEFORE, 4 INSERT, 16 UPDATE (pg_trigger.h)
    const expected = RETIRED_COLUMNS.flatMap(({ table, column, replacement, issue }) =>
      (
        [
          ["insert", 7],
          ["update", 19],
        ] as const
      ).map(([event, type]) => ({ name: `${table}_retired_${column}_${event}`, table, column, replacement, issue, type, enabled: "O" })),
    );
    expect(triggers.map((t) => ({ ...t }))).toEqual(expected.sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  describe.each(RETIRED_COLUMNS)("$table $column", ({ table, column, empty, replacement, issue }) => {
    const [content, otherContent] = VALUES[`${table}.${column}`];
    const { row, other } = ROWS[table];
    const rejected = `${table}.${column} ist abgelöst und nimmt keine neuen Werte an, sie gehören in ${replacement} (${issue})`;
    let id: string;

    const insert = async (values: Record<string, unknown>) => {
      const [created] = await sql<{ id: string }[]>`insert into ${sql(table)} ${sql({ ...row(), ...values })} returning id`;
      return created!.id;
    };
    const update = (values: Record<string, unknown>) => sql`update ${sql(table)} set ${sql(values)} where id = ${id}`;
    const read = async () => (await sql`select ${sql(column)} as value, ${sql(other)} as other from ${sql(table)} where id = ${id}`)[0];
    const legacy = () => altbestandSchreiben(sql, (tx) => tx`update ${tx(table)} set ${tx({ [column]: content })} where id = ${id}`);

    beforeEach(async () => {
      id = await insert({});
    });

    it("INSERT und UPDATE mit Inhalt scheitern und nennen den Ersatz", async () => {
      await expect(insert({ [column]: content })).rejects.toThrow(rejected);
      await expect(update({ [column]: content })).rejects.toThrow(rejected);
      expect((await read())!.value).toBe(empty);
    });

    it("INSERT und UPDATE mit dem Leerwert gehen", async () => {
      id = await insert({ [column]: empty });
      await update({ [column]: empty });
      expect((await read())!.value).toBe(empty);
    });

    it("eine Altzeile lässt sich ändern und leeren, aber nicht auf anderen Inhalt setzen", async () => {
      await legacy();
      await update({ [other]: "geprüft", [column]: content });
      expect(await read()).toEqual({ value: content, other: "geprüft" });
      await expect(update({ [column]: otherContent })).rejects.toThrow(rejected);
      await update({ [column]: empty });
      expect((await read())!.value).toBe(empty);
      await expect(update({ [column]: content })).rejects.toThrow(rejected);
    });

    it("altbestandSchreiben lässt nur diese Sperren ruhen: Das Audit-Log zeichnet auf, danach gilt die Sperre wieder", async () => {
      await legacy();
      const [entry] = await sql`select action, new_value -> ${column}::text as value from audit_log where row_id = ${id} order by seq desc limit 1`;
      expect(entry).toEqual({ action: "UPDATE", value: content });
      await expect(insert({ [column]: content })).rejects.toThrow(rejected);
    });
  });

  it.each(RETIRED_COLUMNS.filter((c) => c.table === "documents"))(
    "festgeschriebener Beleg: Bei $column meldet Haben weiter die Festschreibung, auch über altbestandSchreiben",
    async ({ column }) => {
      const [doc] = await sql<{ id: string }[]>`insert into documents ${sql({ ...ROWS.documents.row(), locked_at: "2026-12-01T12:00:00Z" })} returning id`;
      const values = { [column]: VALUES[`documents.${column}`][0] };
      const locked = `documents ${doc!.id} ist festgeschrieben und kann nicht geändert werden`;
      await expect(sql`update documents set ${sql(values)} where id = ${doc!.id}`).rejects.toThrow(locked);
      await expect(altbestandSchreiben(sql, (tx) => tx`update documents set ${tx(values)} where id = ${doc!.id}`)).rejects.toThrow(locked);
    },
  );

  it.each(RETIRED_COLUMNS.filter((c) => c.table === "documents"))(
    "Festschreiben: Ein neuer Wert in $column scheitert auch im selben UPDATE und gelangt nicht unter das Siegel",
    async ({ column, empty }) => {
      const [doc] = await sql<{ id: string }[]>`insert into documents ${sql(ROWS.documents.row())} returning id`;
      const values = { [column]: VALUES[`documents.${column}`][0], locked_at: "2026-12-01T12:00:00Z" };
      await expect(sql`update documents set ${sql(values)} where id = ${doc!.id}`).rejects.toThrow(`documents.${column} ist abgelöst`);
      const [after] = await sql`select ${sql(column)} as value, locked_at from documents where id = ${doc!.id}`;
      expect(after).toEqual({ value: empty, locked_at: null });
    },
  );
});
