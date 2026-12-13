import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/*
 * Steuerfreie Umsätze mit Vorsteuerabzug nach § 4 Nr. 2 bis 7 UStG (#2883) auf der Ausgangsrechnung, etwa Bordmagazine
 * für eine Fluggesellschaft (§ 8 Abs. 2 UStG): Erlöskonto 8150 bzw. 4150, Kz 43 im Monat der Leistung bei Ist und Soll
 * (Anleitung zur UStVA 2026, Kz 43; #1312), Abgleich Journal gegen Quelle.
 */

const KONTO = { SKR03: "8150", SKR04: "4150" } as const;
const HINWEIS = "Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.";

describe.skipIf(!testDatabaseUrl)("Steuerfrei mit Vorsteuerabzug (Postgres)", () => {
  let figures: typeof import("./vat-figures.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let ustErklaerung: typeof import("../jahreserklaerung/ust-erklaerung.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    figures = await import("./vat-figures.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    ustErklaerung = await import("../jahreserklaerung/ust-erklaerung.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    await leeren(sql)`truncate allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines,
      invoices, invoice_number_counters, contact_versions, contacts, vat_returns, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010', 'DE136695976', 'BY',
              'DE89370400440532013000', ${versteuerung}, ${kontenrahmen})`;
  }

  async function rechnung(exemptionReason: string) {
    const contact = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Beispiel Airlines AG",
      strasse: "Flughafenstraße 1",
      plz: "60549",
      ort: "Frankfurt am Main",
      land: "DE",
      email: "einkauf@airline.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    return invoices.createDraft(actor, {
      contactId: contact.id,
      issueDate: "2026-09-25",
      serviceFrom: "2026-09-25",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      taxTreatment: "steuerfrei_vorsteuer",
      exemptionReason,
      lines: [{ description: "Bordmagazin, Druck", quantity: 1000, unit: "Stk." as const, unitPrice: 1_200_000, taxRate: 0 }],
    });
  }

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    for (const versteuerung of ["ist", "soll"] as const) {
      it(`${kontenrahmen}, ${versteuerung}: Erlös auf ${KONTO[kontenrahmen]}, Kz 43 im Monat der Leistung`, async () => {
        await reset(kontenrahmen, versteuerung);
        const draft = await rechnung(HINWEIS);
        const final = await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);

        const [row] = await sql`select exempt_rule, exemption_reason from invoices where id = ${final.id}`;
        expect(row).toMatchObject({ exempt_rule: "leistung", exemption_reason: HINWEIS });
        const lines = await sql`select l.account, l.credit, l.tax_code from journal_lines l join journal_entries e on e.id = l.entry_id
          where e.source_id = ${final.id} and l.credit > 0`;
        expect(lines).toEqual([{ account: KONTO[kontenrahmen], credit: 1_200_000, tax_code: "SteuerfreiVSt" }]);

        // Unbezahlt: bei Ist wie bei Soll im Monat der Leistung, nicht der Zahlung (Anleitung zur UStVA 2026, Kz 43)
        const sep = await figures.computeVatFigures({ year: 2026, month: 9 });
        expect(sep).toMatchObject({ kz43: 1_200_000, kz48: 0, kz81: 0 });
        expect((await figures.computeVatFigures({ year: 2026, month: 10 })).kz43).toBe(0);

        const abgleichSep = await abgleich.vatAbgleich({ year: 2026, month: 9 });
        for (const zeile of abgleichSep.zeilen) expect(Math.abs(zeile.journal - zeile.quelle), zeile.posten).toBe(0);

        // Jahreserklärung: eigene Zeile „Umsätze nach § 4 Nr. 2 UStG“, nicht bei den Ausfuhrlieferungen
        const jahr = await ustErklaerung.ustYear(2026);
        expect(jahr.figures).toMatchObject({ kz43: 1_200_000, kz43Nr2bis7: 1_200_000, kz43Nr2bis7Vorschrift: "4 Nr. 2" });
      }, 60_000);
    }
  }

  it("ohne Hinweis zur Vorschrift lässt sich die Rechnung nicht festschreiben", async () => {
    await reset("SKR03", "soll");
    const draft = await rechnung("");
    await expect(invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand)).rejects.toThrow(/Vorschrift angeben/);
  }, 60_000);
});
