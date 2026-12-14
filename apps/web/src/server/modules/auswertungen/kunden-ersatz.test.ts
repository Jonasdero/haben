import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

describe.skipIf(!testDatabaseUrl)("Auswertungen › Kunden: ersetzte Schlussrechnung (Postgres)", () => {
  let sql: postgres.Sql;
  let invoices: typeof import("../rechnungen/index.ts");
  let bank: typeof import("../bank/index.ts");
  let contacts: typeof import("../stammdaten/index.ts");
  let kunden: typeof import("./kunden.ts");
  let contactId: string;
  const actor = "kunden-ersatz-test";

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("../rechnungen/index.ts");
    bank = await import("../bank/index.ts");
    contacts = await import("../stammdaten/index.ts");
    kunden = await import("./kunden.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate seals, audit_log, company, invoices, invoice_number_counters, contacts, journal_entries, bank_accounts, cash_entries cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '0941 1', '198/113/10010',
      'BY', 'DE89370400440532013000', 'SKR03', 'soll', 'gmbh')`;
    contactId = (
      await contacts.createContact(actor, {
        kundennummer: "",
        name: "Nordwerk Software GmbH",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "rechnung@nordwerk.example",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  });

  const rechnung = async (variant: "abschlag" | "schluss", issueDate: string, deducts?: string) => {
    const draft = await invoices.createDraft(actor, {
      contactId,
      issueDate,
      serviceFrom: variant === "schluss" ? "2027-01-20" : null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      variant,
      ...(variant === "abschlag" ? { advanceType: "anzahlung" as const } : { deducts: [deducts!] }),
      lines: [{ description: "Leistung", quantity: 1000, unit: "Psch.", unitPrice: variant === "abschlag" ? 30_000 : 100_000, taxRate: 1900 }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  };

  it("Dauer einer Ersatzrechnung zählt ab der Rechnung, die bezahlt wurde (5 Tage), nicht ab dem späteren Ersatzdatum", async () => {
    const anzahlung = await rechnung("abschlag", "2026-12-01");
    await bank.createCashInvoiceEntry(actor, { invoiceId: anzahlung.id, date: "2026-12-12", amount: 35_700 }, "2026-12-12");
    const original = await rechnung("schluss", "2027-01-20", anzahlung.id); // fällig 03.02.
    await bank.createCashInvoiceEntry(actor, { invoiceId: original.id, date: "2027-01-25", amount: 83_300 }, "2027-01-25");
    await invoices.cancelInvoice(actor, original.id, "2027-02-12");
    const ersatz = await rechnung("schluss", "2027-03-12", anzahlung.id);
    expect(ersatz.replacesInvoiceId).toBe(original.id);

    const bericht = await kunden.kundenBericht({ von: "2027-01-01", bis: "2027-12-31" }, "2027-04-20");
    expect(bericht.zeilen[0]!.dauer).toMatchObject({ anzahl: 1, durchschnittBisZahlung: 5, puenktlichBp: 10_000 });
  }, 60_000);
});
