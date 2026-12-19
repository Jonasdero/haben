import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Zeiteinträge abrechnen (#1933) mit der Umsatzsteuer-Vorgabe des Kunden (#2512): Der Entwurf beginnt wie im Rechnungseditor mit
 * der Behandlung des Kunden, bei § 13b mit 0 % je Position. Ohne Vorgabe bleibt es bei den Einstellungen. Alle Daten sind erfunden.
 */

describe.skipIf(!testDatabaseUrl)("Leistungen abrechnen mit Umsatzsteuer des Kunden (Postgres, #2512)", () => {
  let sql: postgres.Sql;
  let entries: typeof import("./service-entries.ts");
  let abrechnen: typeof import("./abrechnen.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    entries = await import("./service-entries.ts");
    abrechnen = await import("./abrechnen.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate service_entries, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
  });

  async function abrechnenFuer(vorgabe: Record<string, unknown>) {
    const { id } = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Bauträger Beispiel GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "buchhaltung@example.com",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
      ...vorgabe,
    });
    await sql`update contacts set hourly_rate_cents = 9500 where id = ${id}`;
    const eintrag = await entries.createServiceEntry(actor, { contactId: id, workedOn: "2026-03-02", minutes: 60, description: "Montage" });
    const { invoiceId } = await abrechnen.billServiceEntries(actor, { contactId: id, entryIds: [eintrag] }, "2026-04-01");
    const [invoice] = await sql`select tax_treatment, tax_details, exemption_reason, tax from invoices where id = ${invoiceId}`;
    const rates = (await sql`select tax_rate from invoice_lines where invoice_id = ${invoiceId}`).map((l) => l.tax_rate);
    return { invoice, rates };
  }

  it("übernimmt § 13b vom Kunden, die Positionen stehen auf 0 %", async () => {
    const { invoice, rates } = await abrechnenFuer({ taxTreatment: "bauleistung_13b" });
    expect(invoice).toMatchObject({ tax_treatment: "bauleistung_13b", tax: 0 });
    expect(rates).toEqual([0]);
  });

  it("übernimmt steuerfrei mit Vorschrift und Hinweis", async () => {
    const { invoice, rates } = await abrechnenFuer({ taxTreatment: "steuerfrei", taxExemption: { number: "21" } });
    expect(invoice!.tax_treatment).toBe("steuerfrei");
    expect(invoice!.tax_details).toMatchObject({ exemption: { number: "21" } });
    expect(invoice!.exemption_reason).toMatch(/§ 4 Nr\. 21/);
    expect(rates).toEqual([0]);
  });

  it("mit Kleinunternehmerregelung gilt eine unpassende Vorgabe nicht: § 13b wird „Kleinunternehmer“", async () => {
    await sql`update company set kleinunternehmer = true where id = 1`;
    const { invoice, rates } = await abrechnenFuer({ taxTreatment: "bauleistung_13b" });
    expect(invoice!.tax_treatment).toBe("kleinunternehmer");
    expect(rates).toEqual([0]);
  });

  it("ohne Vorgabe wie in den Einstellungen", async () => {
    const { invoice, rates } = await abrechnenFuer({});
    expect(invoice!.tax_treatment).toBe("regulaer");
    expect(rates).toEqual([1900]);
  });
});
