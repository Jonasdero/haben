import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../test-db.ts";

// Der Test führt den Handler von getOverview aus und ersetzt die HTTP-Laufzeit.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      validator: () => ({ handler: (handler: unknown) => handler }),
      handler: (handler: unknown) => handler,
    }),
  }),
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));

/*
 * Die Übersicht zählt die offenen Belege selbst über getOverview (#3401): der Wert muss zur Zählung über
 * countDocuments({ status: "neu" }) und zur Zahl „offen“ der Liste unter „Zu prüfen“ passen. Die Fixturen tragen
 * auch die beiden Vorlagegrundlagen mit Status „neu“ (abgelegt und in Vorlage übernommen, #3298): zählen sie mit,
 * wird der Test rot. Mit einem leeren Filter (countDocuments({})) wären auch gebuchte und wartende Belege dabei.
 */
describe.skipIf(!testDatabaseUrl)("Übersicht: offene Belege (#3401, Postgres)", () => {
  let sql: postgres.Sql;
  let uebersicht: typeof import("./vat.ts");
  let belege: typeof import("../modules/belege/index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate document_cancellations, document_splits, document_amounts, documents, recurring_documents, company cascade`;
    await sql`insert into documents (sha256, filename, mime_type, size, status, supplier_name, invoice_number, document_date, gross, uploaded_at)
      values ('offen-1', 'offen-1.pdf', 'application/pdf', 1000, 'neu', 'Lieferant Eins', 'RE-1', date '2026-01-01', 1000, timestamptz '2026-11-01 12:00'),
        ('offen-2', 'offen-2.pdf', 'application/pdf', 1000, 'neu', 'Lieferant Zwei', 'RE-2', date '2026-01-02', 2000, timestamptz '2026-11-01 12:01'),
        ('gebucht', 'gebucht.pdf', 'application/pdf', 1000, 'gebucht', 'Lieferant Drei', 'RE-3', date '2026-01-03', 3000, timestamptz '2026-11-01 12:02'),
        ('wartend', 'wartend.pdf', 'application/pdf', 1000, 'wartend', 'Lieferant Vier', 'RE-4', date '2026-01-04', 4000, timestamptz '2026-11-01 12:03')`;
    // Vorlagegrundlagen mit Status „neu“: abgelegt und in Vorlage übernommen (#3298)
    const hinweis = { rechnungsnummer: "", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: false, keinBeleg: true };
    await sql`insert into documents (sha256, filename, mime_type, size, status, supplier_name, invoice_number, document_date, gross, uploaded_at, abgelegt_am, abgelegt_grund)
      values ('abgelegt', 'abgelegt.pdf', 'application/pdf', 1000, 'neu', 'Lieferant Fünf', 'RE-5', date '2026-01-05', 5000, timestamptz '2026-11-01 12:04', now(), 'kein_buchungsbeleg')`;
    await sql`insert into recurring_documents (name, supplier_name, amounts, recurrence, anchor_day, start_date, next_date, sha256, filename, mime_type, size)
      values ('Vertrag', 'Lieferant Sechs', '[]'::jsonb, 'P1M', 1, date '2026-01-01', date '2026-02-01', 'vorlage-sha', 'vertrag.pdf', 'application/pdf', 1000)`;
    await sql`insert into documents (sha256, filename, mime_type, size, status, supplier_name, invoice_number, document_date, gross, uploaded_at, extracted_by, extraction_status, extraction)
      values ('vorlage-sha', 'vertrag.pdf', 'application/pdf', 1000, 'neu', 'Lieferant Sechs', 'RE-6', date '2026-01-06', 6000, timestamptz '2026-11-01 12:05', 'ki', 'fertig', ${JSON.stringify(hinweis)}::jsonb)`;
    uebersicht = await import("./vat.ts");
    belege = await import("../modules/belege/index.ts");
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("zählt für die Übersicht dieselben offenen Belege wie countDocuments und die Liste unter „Zu prüfen“", async () => {
    const overview = await uebersicht.getOverview();
    const gezählt = await belege.countDocuments({ status: "neu" });
    const { anzahl } = await belege.belegliste({ status: "pruefen" }, "SKR03");
    expect(overview.belegeOffen).toBe(2);
    expect(overview.belegeOffen).toBe(gezählt);
    expect(overview.belegeOffen).toBe(anzahl.offen);
  });
});

describe.skipIf(!testDatabaseUrl)("Beginn der Fristen in Übersicht und Voranmeldung (#3662, Postgres)", () => {
  let sql: postgres.Sql;
  let vat: typeof import("./vat.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate journal_lines, journal_entries, vat_returns, company cascade`;
    await sql`insert into company (id, name, erste_voranmeldung) values (1, 'Testfirma', '2025-11')`;
    await sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2025-01-15', 'Übernommen', 'import', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '1400', 100, 0), (${e!.id}, '8400', 0, 100)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
    vat = await import("./vat.ts");
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("beide zählen ab der ersten Voranmeldung aus Haben, nicht ab der ersten Buchung", async () => {
    expect((await vat.getOverview()).voranmeldungenAb).toBe("2025-11");
    const pflichtig = async (month: number) => (await vat.getVatPeriod({ data: { year: 2025, month } })).pflichtig;
    expect([await pflichtig(10), await pflichtig(11)]).toEqual([false, true]);
  });

  it("die Übersicht rechnet frühere Zeiträume ohne Voranmeldung nur mit einem Steuerkonto (#1629)", async () => {
    await leeren(sql)`truncate bank_accounts cascade`;
    expect((await vat.getOverview()).vatFruehere).toEqual([]);
    await sql`insert into bank_accounts (name, iban, purpose) values ('Steuern', 'DE12500105170648489890', 'steuer')`;
    expect((await vat.getOverview()).vatFruehere[0]).toEqual({ year: 2025, month: 11, faellig: "2025-12-10", berechnet: 0, gezahlt: 0 });
  });
});

describe.skipIf(!testDatabaseUrl)("Link der Übersicht zu den Privatkunden im EU-Ausland (#3656, Postgres)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate journal_lines, journal_entries, vat_returns, vat_frequencies, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("führt ohne Voranmeldung in den laufenden Monat, nicht in den letzten Zeitraum davor", async () => {
    const { currentMonth } = await import("@haben/core");
    const heute = currentMonth();
    await sql`insert into vat_frequencies (year, from_month, frequency) values (${heute.year - 1}, 1, 'vierteljaehrlich'), (${heute.year}, 1, 'keine')`;
    const { laufenderZeitraum, euSchwelle } = await (await import("./vat.ts")).getOverview();
    expect(laufenderZeitraum).toEqual(heute);
    expect(euSchwelle?.stand.jahr).toBe(heute.year);
  });
});

describe.skipIf(!testDatabaseUrl)("Vorschlag für den Voranmeldungszeitraum auf der Seite der Voranmeldung (#3892, Postgres)", () => {
  let sql: postgres.Sql;
  let vat: typeof import("./vat.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate journal_lines, journal_entries, vat_returns, vat_frequencies, company cascade`;
    await sql`insert into company (id, name, founded_on, kontenrahmen) values (1, 'Testfirma', '2019-04-01', 'SKR03')`;
    await sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2026-07-10', 'Erlös', 'manuell', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit, tax_code) values (${e!.id}, '1200', 2380000, 0, null),
        (${e!.id}, '8400', 0, 2000000, 'USt19'), (${e!.id}, '1776', 0, 380000, 'USt19')`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
    vat = await import("./vat.ts");
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("folgt dem Gründungsdatum der Firmendaten, nicht der ersten Buchung", async () => {
    const { frequency } = await vat.getVatPeriod({ data: { year: 2027, month: 1 } });
    expect(frequency).toMatchObject({ previousYearTax: 380_000, taetigkeitAb: 2019, suggestion: { frequency: "vierteljaehrlich" } });
  });
});
