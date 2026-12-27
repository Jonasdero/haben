import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { rolledBack as rolledBackIn } from "./test-anhaengbar.ts";

/*
 * haben_befund_stand (#2267): Der Stand hinter einem Befund ändert sich mit allem, was die Prüfung bei ihm vergleicht oder
 * seinetwegen auslässt, aber nicht dadurch, dass ein Update dem Datensatz Spalten hinzufügt.
 */
describe.skipIf(!testDatabaseUrl)("Stand hinter einem Befund der Kettenprüfung (Postgres, #2267)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  const rolledBack = <T>(work: (tx: postgres.TransactionSql) => Promise<T>) => rolledBackIn(sql, work);

  /** An den Triggern vorbei, danach wieder mit ihnen */
  async function vorbei(tx: postgres.TransactionSql, work: () => Promise<unknown>) {
    await tx`set local session_replication_role = replica`;
    await work();
    await tx`set local session_replication_role = origin`;
  }

  async function stand(tx: postgres.TransactionSql, f: { art?: string; tabelle: string; zeile: string; seq?: number; befund?: string; bis?: number }) {
    const [row] = await tx`select haben_befund_stand(${f.art ?? "siegel"}, ${f.tabelle}, ${f.zeile}, ${f.seq ?? null}, ${f.befund ?? "Befund"},
      ${f.bis ?? null}) as s`;
    return row!.s as string | null;
  }

  async function kassenzeile(tx: postgres.TransactionSql) {
    const [row] = await tx`insert into cash_entries (number, date, amount, kind, text) values (1, '2026-03-01', 100, 'einlage', 'Eins') returning id`;
    return row!.id as string;
  }

  /** Neue Spalte, die erst ein neues Format des Kassenbuchs liest, wie in einem Update */
  async function neuesFormat(tx: postgres.TransactionSql, spalte: string) {
    const [bisher] = await tx`select max(format) as n from seal_formats where table_name = 'cash_entries'`;
    const name = `haben_doc_cash_entries_${bisher!.n + 1}`;
    await tx`select haben_migration_begin()`;
    await tx.unsafe(`alter table cash_entries add column ${spalte}`);
    const [neu] = await tx`select haben_seal_builder_sql(${name}, '{"tabelle": "cash_entries"}') as q`;
    await tx.unsafe(neu!.q);
    await tx`select haben_seal_format('cash_entries', ${name})`;
  }

  it("bleibt für einen Datensatz ohne Siegel nach einem Update mit neuem Format vergleichbar und erkennt Änderungen", async () => {
    await rolledBack(async (tx) => {
      const id = await kassenzeile(tx);
      const zeile = { tabelle: "cash_entries", zeile: id, befund: "Festgeschrieben, aber ohne Siegel" };
      const mitSiegel = await stand(tx, zeile);
      await vorbei(tx, () => tx`delete from seals where row_id = ${id}`);
      const vorher = await stand(tx, zeile);
      expect(vorher).toMatch(/^[0-9a-f]{64}$/);
      expect(vorher).not.toBe(mitSiegel);
      const [vermerk] = await tx`select max(seq) + 1 as seq from audit_log`;
      const bis = Number(vermerk!.seq);
      await neuesFormat(tx, "vermerk boolean not null default false");
      expect(await stand(tx, { ...zeile, bis })).toBe(vorher);
      expect(await stand(tx, zeile)).not.toBe(vorher);
      // Die neue Spalte gehört zu keinem Format von damals; ihr Standardwert ändert nichts, ein anderer schon
      await vorbei(tx, () => tx`update cash_entries set vermerk = true where id = ${id}`);
      expect(await stand(tx, { ...zeile, bis })).not.toBe(vorher);
      await vorbei(tx, () => tx`update cash_entries set vermerk = false where id = ${id}`);
      expect(await stand(tx, { ...zeile, bis })).toBe(vorher);
      await vorbei(tx, () => tx`update cash_entries set amount = 200 where id = ${id}`);
      expect(await stand(tx, { ...zeile, bis })).not.toBe(vorher);
    });
  });

  it("umfasst eine Spalte, die das Siegel nicht abdeckt, wenn der Befund von ihr handelt", async () => {
    await rolledBack(async (tx) => {
      const id = await kassenzeile(tx);
      await neuesFormat(tx, "vermerk text");
      const befund = "Spalte cash_entries.vermerk geändert, die das Siegel nicht abdeckt";
      const mit = async (vermerk: string) => {
        await vorbei(tx, () => tx`update cash_entries set vermerk = ${vermerk} where id = ${id}`);
        return stand(tx, { tabelle: "cash_entries", zeile: id, befund });
      };
      const eins = await mit("eins");
      expect(eins).not.toBeNull();
      expect(await mit("zwei")).not.toBe(eins);
      expect(await mit("eins")).toBe(eins);
    });
  });

  it("umfasst fehlende Inhalte, den Eintrag im Audit-Log und beim Audit-Log den Vorgänger", async () => {
    await rolledBack(async (tx) => {
      const [i] = await tx`insert into invoices (issue_date, due_date, net, tax, gross, pdf)
        values ('2026-01-10', '2026-01-24', 10000, 1900, 11900, ${Buffer.from("%PDF-1.7 Stand")}) returning id`;
      await tx`insert into invoice_lines (invoice_id, position, description, quantity, unit, unit_price, tax_rate, net)
        values (${i!.id}, 1, 'Beratung', 1000, 'h', 10000, 1900, 10000)`;
      await tx`insert into invoice_taxes (invoice_id, rate, base, tax) values (${i!.id}, 1900, 10000, 1900)`;
      await tx`update invoices set status = 'final', number = '2026-9001', locked_at = now() where id = ${i!.id}`;
      const [eintrag] = await tx`select seq from audit_log where table_name = 'seals' and new_value ->> 'row_id' = ${i!.id}`;
      const seq = Number(eintrag!.seq);
      const rechnung = { tabelle: "invoices", zeile: i!.id as string, seq };
      const kette = { art: "kette", tabelle: "audit_log", zeile: "x", seq };
      const [vorher, ketteVorher] = [await stand(tx, rechnung), await stand(tx, kette)];

      await vorbei(tx, () => tx`delete from seal_contents where content = ${Buffer.from("%PDF-1.7 Stand")}`);
      const ohneInhalt = await stand(tx, rechnung);
      expect(ohneInhalt).not.toBe(vorher);
      await vorbei(tx, () => tx`update audit_log set row_hash = sha256('x') where seq = ${seq - 1}`);
      expect(await stand(tx, kette)).not.toBe(ketteVorher);
      expect(await stand(tx, rechnung)).toBe(ohneInhalt);
      await vorbei(tx, () => tx`update audit_log set actor = 'jemand' where seq = ${seq}`);
      expect(await stand(tx, rechnung)).not.toBe(ohneInhalt);
    });
  });

  it("übersieht bei einer nur anhängbaren Zeile eine neue leere Spalte, aber kein NULL innerhalb von JSON", async () => {
    await rolledBack(async (tx) => {
      const [konto] = await tx`insert into bank_accounts (name, iban) values ('Giro', 'DE89370400440532013000') returning id`;
      const [abruf] = await tx`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped, csv_mapping)
        values (${konto!.id}, 'Auszug', ${"1".repeat(64)}, 'camt', 1, 0, '{"a": null}') returning id`;
      const zeile = { tabelle: "bank_imports", zeile: abruf!.id as string };
      const vorher = await stand(tx, zeile);
      await tx`alter table bank_imports add column spaeter text`;
      expect(await stand(tx, zeile)).toBe(vorher);
      await vorbei(tx, () => tx`update bank_imports set csv_mapping = '{}' where id = ${abruf!.id}`);
      expect(await stand(tx, zeile)).not.toBe(vorher);
    });
  });

  it("findet Zeilen mit zusammengesetztem Schlüssel und liefert nichts, wo sich nichts erklären lässt", async () => {
    await rolledBack(async (tx) => {
      const [t] = await tx<{ tabelle: string }[]>`select t as tabelle from unnest(haben_audited_append_only_tables()) t
        join pg_index i on i.indrelid = to_regclass(t) and i.indisprimary where i.indnatts > 1 limit 1`;
      expect(await stand(tx, { tabelle: t!.tabelle, zeile: "gibt:es:nicht" })).toMatch(/^[0-9a-f]{64}$/);
      expect(await stand(tx, { tabelle: "cash_entries", zeile: "keine-uuid" })).toBeNull();
      expect(await stand(tx, { tabelle: "contacts", zeile: "1" })).toBeNull();
      expect(await stand(tx, { tabelle: "integrity_explanations", zeile: "1" })).toBeNull();
      expect(await stand(tx, { art: "sperre", tabelle: "cash_entries", zeile: "1" })).toBeNull();
      expect(await stand(tx, { art: "kopf", tabelle: "audit_chain", zeile: "1", seq: 1 })).toBeNull();
    });
  });
});
