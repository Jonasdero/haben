import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Einstellungssperren und Vorlagegrundlagen (#3298): Abgelegte Belege und solche in Vorlage bleiben `neu`, sind aber nie
 * zu buchen und sperren den Wechsel von Kontenrahmen, Versteuerung und Kleinunternehmer nicht. Ein offener Beleg zählt
 * weiter. Alle Daten sind erfunden.
 */

describe.skipIf(!testDatabaseUrl)("Einstellungssperren mit Vorlagegrundlagen (Postgres, #3298)", () => {
  let sql: postgres.Sql;
  let guard: typeof import("./settings-guard.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    guard = await import("./settings-guard.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate psp_connections, allocations, bank_transactions, bank_imports, bank_accounts, document_amounts, documents, recurring_documents,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
  });

  const hinweis = { rechnungsnummer: "", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: false, keinBeleg: true };

  async function vorlagegrundlagenImVorjahr() {
    await sql`insert into recurring_documents (name, supplier_name, amounts, recurrence, anchor_day, start_date, next_date, sha256, filename, mime_type, size)
      values ('Wasser', 'Nordlicht', '[]'::jsonb, 'P1M', 1, date '2025-01-01', date '2025-02-01', 'vorlage-sha', 'vertrag.pdf', 'application/pdf', 100)`;
    await sql`insert into documents (sha256, filename, mime_type, size, document_date, abgelegt_am, abgelegt_grund) values
      ('abgelegt', 'a.pdf', 'application/pdf', 1, '2025-12-28', now(), 'kein_buchungsbeleg')`;
    await sql`insert into documents (sha256, filename, mime_type, size, document_date, extracted_by, extraction_status, extraction) values
      ('vorlage-sha', 'b.pdf', 'application/pdf', 1, '2025-12-28', 'ki', 'fertig', ${JSON.stringify(hinweis)}::jsonb)`;
  }

  it("Abgelegt und In Vorlage übernommen sperren den Wechsel nicht; ein offener Beleg zählt", async () => {
    await vorlagegrundlagenImVorjahr();
    expect(await guard.settingsLocks("2026-01-05")).toEqual({
      kontenrahmen: null,
      versteuerung: null,
      kleinunternehmer: null,
      rechtsform: null,
      wirtschaftsjahr: null,
    });

    await sql`insert into documents (sha256, filename, mime_type, size, document_date) values ('offen', 'c.pdf', 'application/pdf', 1, '2025-12-28')`;
    const locks = await guard.settingsLocks("2026-01-05");
    expect(locks.kontenrahmen).toBe("Im Jahr 2025 ist noch nicht alles gebucht (ein Beleg). Erst das alte Jahr abschließen, dann umstellen.");
    expect(locks.versteuerung).toBe(locks.kontenrahmen);
    expect(locks.kleinunternehmer).toBe(locks.kontenrahmen);

    await sql`insert into documents (sha256, filename, mime_type, size, document_date) values ('offen-2', 'd.pdf', 'application/pdf', 1, '2025-12-29')`;
    expect((await guard.settingsLocks("2026-01-05")).kontenrahmen).toContain("(2 Belege)");
  }, 60_000);
});
