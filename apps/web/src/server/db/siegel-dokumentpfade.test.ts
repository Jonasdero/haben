import type postgres from "postgres";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { bestandJeArt, type Kontenrahmen } from "./test-siegel-bestand.ts";

// Gegenproben aus dem Review von #3096 zum nächsten Formatwechsel: Schlüssel einer neuen Kindtabelle, fehlende Dokumentfunktion

describe.skipIf(!testDatabaseUrl).each<Kontenrahmen>(["SKR03", "SKR04"])("Siegel, Dokumentpfade, %s (Postgres)", (kontenrahmen) => {
  let sql: postgres.Sql;
  let ids: Record<string, string>;

  beforeEach(async () => {
    sql = await setupTestDb();
    ids = await bestandJeArt(sql, kontenrahmen);
  }, 60_000);

  afterEach(async () => {
    await sql?.end();
  });

  async function kindformat(tx: postgres.TransactionSql, tabelle: string) {
    await tx`select haben_migration_begin()`;
    await tx`create table pauschalen_notizen (id uuid primary key default gen_random_uuid(), pauschale_id uuid not null references pauschalen (id), text text not null)`;
    const spec = { tabelle: "pauschalen", teile: [{ tabelle, fk: "pauschale_id", reihenfolge: ["id"] }] };
    const [neu] = await tx<{ q: string }[]>`select haben_seal_builder_sql('haben_doc_pauschalen_2', ${JSON.stringify(spec)}::jsonb) as q`;
    await tx.unsafe(neu!.q);
    await tx`select haben_seal_format('pauschalen', 'haben_doc_pauschalen_2')`;
  }

  it.each(["pauschalen_notizen", "public.pauschalen_notizen"])("meldet den Nachtrag zu einem alten Siegel bei Tabelle %s", async (tabelle) => {
    await sql.begin(async (tx) => {
      await kindformat(tx, tabelle);
      await tx`select haben_migration_check()`;
      await tx`insert into pauschalen_notizen (pauschale_id, text) values (${ids.pauschalen!}, 'Nachtrag')`;
      const [row] = await tx`select haben_doc_pauschalen_2(${ids.pauschalen!}) as doc`;
      // Der Teil steht unter dem Namen der Tabelle ohne Schema, wie in new_fields
      expect(row!.doc.pauschalen_notizen).toHaveLength(1);
      expect(await tx`select zeile, befund from haben_integrity_problems() where tabelle='pauschalen'`).toEqual([
        { zeile: ids.pauschalen, befund: "Zeile in pauschalen_notizen eingefügt, die das Siegel nicht abdeckt" },
      ]);
    });
  });

  it("meldet eine fehlende Funktion für Format 2 bei einem Siegel des älteren Formats", async () => {
    await sql.begin(async (tx) => {
      await kindformat(tx, "pauschalen_notizen");
      await tx`select haben_migration_check()`;
      await tx`drop function haben_doc_pauschalen_2(uuid)`;
      expect(await tx`select befund from haben_integrity_problems() where tabelle='pauschalen'`).toEqual([
        { befund: "Dokumentfunktion haben_doc_pauschalen_2 fehlt" },
      ]);
    });
  });

  it("lehnt ein Format ab, dessen Dokument eine neue Kindtabelle unter einem anderen Schlüssel führt", async () => {
    const fehler = await sql
      .begin(async (tx) => {
        await tx`create table pauschalen_notizen (id uuid primary key default gen_random_uuid(), pauschale_id uuid not null references pauschalen (id), text text not null)`;
        const spec = { tabelle: "pauschalen", teile: [{ tabelle: "pauschalen_notizen", fk: "pauschale_id", reihenfolge: ["id"] }] };
        const [neu] = await tx<{ q: string }[]>`select haben_seal_builder_sql('haben_doc_pauschalen_2', ${JSON.stringify(spec)}::jsonb) as q`;
        await tx.unsafe(neu!.q.replace("'pauschalen_notizen', (SELECT", "'notizen', (SELECT"));
        await tx`select haben_seal_format('pauschalen', 'haben_doc_pauschalen_2')`;
      })
      .then(
        () => "",
        (e: Error) => e.message,
      );
    expect(fehler).toMatch(/führt pauschalen_notizen nicht unter seinem Namen/);
  });
});
