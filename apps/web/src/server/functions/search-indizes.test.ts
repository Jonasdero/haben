import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../test-db.ts";

/*
 * Pläne der Schnellsuche nach den Optimierungen aus #1051: Datum über den Index, Kontakte ohne ganze Tabelle, ein
 * häufiges Konto ohne alle seine Buchungen. Die Messung dazu steht in search-messung.test.ts.
 */

type Knoten = {
  "Node Type": string;
  "Relation Name"?: string;
  "Index Name"?: string;
  Filter?: string;
  "Total Cost": number;
  "Actual Rows"?: number;
  "Actual Loops"?: number;
  Plans?: Knoten[];
};
const knoten = (k: Knoten): Knoten[] => [k, ...(k.Plans ?? []).flatMap(knoten)];

describe.skipIf(!testDatabaseUrl)("Pläne der Schnellsuche (#1051, Postgres)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate document_splits, documents, invoice_lines, invoices, contact_persons, contacts, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  async function plan(query: { sql: string; params: unknown[] }, analyze = false): Promise<Knoten[]> {
    const [row] = await sql.unsafe(`explain (${analyze ? "analyze, " : ""}format json) ${query.sql}`, query.params as never[]);
    return knoten((row as unknown as { "QUERY PLAN": { Plan: Knoten }[] })["QUERY PLAN"][0]!.Plan);
  }
  /** Scans großer Tabellen, die jede Zeile mit einem Filter prüfen */
  const teureScans = (alle: Knoten[], tabellen: string[]) =>
    alle.filter((k) => k["Node Type"] === "Seq Scan" && tabellen.includes(k["Relation Name"] ?? "") && k.Filter).map((k) => k["Relation Name"]);

  it("sucht ein Datum in 10.000 Rechnungen und 20.000 Belegen über die Datumsindizes", async () => {
    await sql`insert into invoices (status, issue_date, buyer, seller, format, payment_term_days, due_date)
      select 'draft', date '2020-01-01' + (i % 2000), '{"name": "Kunde"}'::jsonb, '{}'::jsonb, 'zugferd', 14, date '2020-01-15' + (i % 2000)
      from generate_series(1, 10000) i`;
    await sql`insert into documents (supplier_name, filename, mime_type, size, sha256, document_date)
      select 'Lieferant ' || i, 'beleg-' || i || '.pdf', 'application/pdf', 1, md5(i::text), date '2020-01-01' + (i % 2000)
      from generate_series(1, 20000) i`;
    for (const tabelle of ["invoices", "documents"]) await sql.unsafe(`vacuum analyze ${tabelle}`);
    const { rechnungenSearchParts } = await import("../modules/rechnungen/search.ts");
    const { belegeSearchParts } = await import("../modules/belege/search.ts");
    const { searchPartsQuery } = await import("../db/search-parts.ts");
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const dialect = new PgDialect();
    const alle = [
      ...(await plan(dialect.sqlToQuery(searchPartsQuery(rechnungenSearchParts("14.11.2024", ["invoices"], { includeDrafts: true }))))),
      ...(await plan(dialect.sqlToQuery(searchPartsQuery(belegeSearchParts("14.11.2024", ["documents"]))))),
    ];
    expect(alle.map((k) => k["Index Name"])).toEqual(expect.arrayContaining(["invoices_issue_date_search_idx", "documents_document_date_search_idx"]));
    expect(teureScans(alle, ["invoices", "documents"])).toEqual([]);
  }, 60_000);

  it("sucht einen Betrag in 10.000 Rechnungen und 20.000 Belegen über die Betragsindizes (#2950)", async () => {
    await sql`insert into invoices (status, issue_date, buyer, seller, format, payment_term_days, due_date, gross)
      select 'draft', date '2020-01-01' + (i % 2000), '{"name": "Kunde"}'::jsonb, '{}'::jsonb, 'zugferd', 14, date '2020-01-15' + (i % 2000), i * 100
      from generate_series(1, 10000) i`;
    await sql`insert into documents (supplier_name, filename, mime_type, size, sha256, document_date, gross)
      select 'Lieferant ' || i, 'beleg-' || i || '.pdf', 'application/pdf', 1, md5(i::text), date '2020-01-01' + (i % 2000), i * 100
      from generate_series(1, 20000) i`;
    for (const tabelle of ["invoices", "documents"]) await sql.unsafe(`vacuum analyze ${tabelle}`);
    const { rechnungenSearchParts } = await import("../modules/rechnungen/search.ts");
    const { belegeSearchParts } = await import("../modules/belege/search.ts");
    const { searchPartsQuery } = await import("../db/search-parts.ts");
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const dialect = new PgDialect();
    const alle = [
      ...(await plan(dialect.sqlToQuery(searchPartsQuery(rechnungenSearchParts("1.234,00", ["invoices"], { includeDrafts: true }))))),
      ...(await plan(dialect.sqlToQuery(searchPartsQuery(belegeSearchParts("1.234,00", ["documents"]))))),
    ];
    expect(alle.map((k) => k["Index Name"])).toEqual(expect.arrayContaining(["invoices_gross_search_idx", "documents_gross_search_idx"]));
    expect(teureScans(alle, ["invoices", "documents"])).toEqual([]);
  }, 60_000);

  it("liest bei 5.000 Kontakten mit Ansprechpartnern und Notizen nicht jeden Kontakt", async () => {
    await sql`insert into contacts (id, name, kundennummer) select md5('k' || i)::uuid, 'Kunde ' || i, 'K-' || i from generate_series(1, 5000) i`;
    await sql`insert into contact_persons (contact_id, name, email, created_by) select md5('k' || i)::uuid, 'Person ' || i, 'p' || i || '@example.com', 'test' from generate_series(1, 5000) i`;
    await sql`insert into contact_notes (contact_id, text, created_by) select md5('k' || i)::uuid, 'Notiz ' || md5(i::text), 'test' from generate_series(1, 5000) i`;
    for (const tabelle of ["contacts", "contact_persons", "contact_notes"]) await sql.unsafe(`vacuum analyze ${tabelle}`);
    const { contactsPart } = await import("../modules/stammdaten/contact-search.ts");
    const { searchPartsQuery } = await import("../db/search-parts.ts");
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const alle = await plan(new PgDialect().sqlToQuery(searchPartsQuery({ contacts: contactsPart("Bergblick") })));
    expect(teureScans(alle, ["contacts", "contact_persons", "contact_notes"])).toEqual([]);
    expect(alle.map((k) => k["Index Name"])).toEqual(
      expect.arrayContaining(["contacts_name_suchform_trgm_idx", "contact_persons_name_suchform_trgm_idx", "contact_notes_text_trgm_idx"]),
    );
  }, 60_000);

  it("liest für ein Konto in jeder von 20.000 Buchungen nur die neuesten, nicht alle", async () => {
    await sql.begin(async (tx) => {
      await tx`insert into journal_entries (id, date, description, source_type, source_id, kontenrahmen)
        select md5('jk' || i)::uuid, date '2020-01-01' + (i % 2000), 'Buchung ' || md5(i::text), 'manuell', gen_random_uuid(), 'SKR03'
        from generate_series(1, 20000) i`;
      await tx`insert into journal_lines (entry_id, account, debit, credit)
        select md5('jk' || i)::uuid, a.account, a.debit, a.credit
        from generate_series(1, 20000) i, (values ('4930', 5000, 0), ('1200', 0, 5000)) a(account, debit, credit)`;
      // Sonst dauert das Festschreiben Minuten, wenn Autovacuum die Tabellen gerade noch leer sah (siehe search.test.ts)
      await tx`analyze journal_entries, journal_lines`;
      await tx`update journal_entries set locked_at = now() where locked_at is null`;
    });
    for (const tabelle of ["journal_entries", "journal_lines"]) await sql.unsafe(`vacuum analyze ${tabelle}`);
    const { bookingEntriesQuery } = await import("../modules/buchhaltung/search.ts");
    const { select } = await bookingEntriesQuery("1200", 5);
    const alle = await plan(select.toSQL(), true);
    // Ohne Grenze je Teil sammelte Postgres alle 20.000 Buchungen des Kontos und sortierte sie
    const gelesen = Math.max(...alle.map((k) => (k["Actual Rows"] ?? 0) * (k["Actual Loops"] ?? 1)));
    expect(gelesen).toBeLessThan(1000);
  }, 60_000);

  it("wertet den Kurzfilter bei Textsuche in 20.000 Belegen nur einmal aus (#3360)", async () => {
    await sql`insert into documents (supplier_name, filename, mime_type, size, sha256, document_date)
      select 'Lieferant ' || i, 'beleg-' || i || '.pdf', 'application/pdf', 1, md5(i::text), date '2020-01-01' + (i % 2000)
      from generate_series(1, 20000) i`;
    await sql.unsafe("vacuum analyze documents");
    const { belegeSearchParts } = await import("../modules/belege/search.ts");
    const { searchPartsQuery } = await import("../db/search-parts.ts");
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const alle = await plan(new PgDialect().sqlToQuery(searchPartsQuery(belegeSearchParts("Objekt Nord", ["documents"]))));
    expect(teureScans(alle, ["documents"])).toEqual([]);
    // Mit materialisierter CTE läuft der Suchform-Kurzfilter genau einmal statt viermal (je Text-Teilabfrage erneut)
    expect(alle.filter((k) => k["Index Name"] === "documents_supplier_name_suchform_trgm_idx")).toHaveLength(1);
  }, 60_000);

  it("bleibt bei einem Betrag, den 2.000 Zahlungen bei Ist tragen, unter der Grenze für JIT und liest keine ganze Tabelle", async () => {
    await sql.begin(async (t) => {
      await t`insert into journal_entries (id, date, description, source_type, source_id, kontenrahmen)
        select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, date '2024-01-01' + (i % 700), 'Zahlung ' || i, 'manuell', gen_random_uuid(), 'SKR03'
        from generate_series(1, 2000) i`;
      await t`insert into journal_lines (entry_id, account, debit, credit)
        select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, z.account, z.soll, z.haben
        from generate_series(1, 2000) i,
          (values ('1200', 119000, 0), ('1400', 0, 119000), ('1766', 19000, 0), ('1776', 0, 19000)) z(account, soll, haben)`;
      await t`update journal_entries set locked_at = now() where locked_at is null`;
    });
    for (const tabelle of ["journal_entries", "journal_lines"]) await sql.unsafe(`vacuum analyze ${tabelle}`);
    const { bookingEntriesQuery } = await import("../modules/buchhaltung/search.ts");
    const [grenze] = await sql`select current_setting('jit_above_cost')::float as wert`;
    for (const betrag of ["1190", "190"]) {
      const alle = await plan((await bookingEntriesQuery(betrag, 5)).select.toSQL());
      expect(alle[0]!["Total Cost"], betrag).toBeLessThan(grenze!.wert);
      expect(teureScans(alle, ["journal_entries", "journal_lines"]), betrag).toEqual([]);
    }
  }, 60_000);
});
