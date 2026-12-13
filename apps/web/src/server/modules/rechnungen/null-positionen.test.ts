import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { pdfText } from "./test-pdf-text.ts";

// Positionen zu 0,00 € (#2430): festschreiben in Rechnung und Angebot; eine Rechnung nur aus solchen Positionen bleibt gesperrt
describe.skipIf(!testDatabaseUrl)("Positionen zu 0,00 € (Postgres, #2430)", () => {
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "10001",
      name: "Hausverwaltung Beispiel GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "kunde@example.com",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    contactId = contact.id;
  });

  // Wartung zu 50,00 € (19 %), dazu eine kostenlose Lieferung zu einem anderen Satz (7 %): Ihre Aufschlüsselung hat 0,00 €
  const wartung = { description: "Wartung Feuerlöscher", quantity: 1000, unit: "Stk." as const, unitPrice: 5000, taxRate: 1900 as const };
  const lieferung = { description: "Lieferung frei Haus", quantity: 2000, unit: "Stk." as const, unitPrice: 0, taxRate: 700 as const };
  const kopf = { issueDate: "2026-11-02", serviceFrom: null, serviceTo: null, note: "" };
  const rechnung = (lines: object[]) => invoices.createDraft(actor, { ...kopf, contactId, paymentTermDays: 14, format: "zugferd", lines: lines as never });
  const angebot = (lines: object[]) => invoices.createQuoteDraft(actor, { ...kopf, contactId, validUntil: "2026-11-30", intro: "", lines: lines as never });
  /** Betrag und Währung trennt ein geschütztes Leerzeichen (formatEuro) */
  const ohneNbsp = (text: string | null | undefined) => (text ?? "").replace(/[  ]/g, " ");

  it("Rechnung: ohne Befund festgeschrieben, die Position steht mit Menge in PDF und XML, die Buchung hat keine Nullzeile", async () => {
    const entwurf = await rechnung([wartung, lieferung]);
    expect(await invoices.finalizeIssues(entwurf.id)).toEqual([]);
    const final = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    expect(final).toMatchObject({ status: "final", net: 5000, gross: 5950 });

    const xml = final.xml ?? "";
    // Die Position mit Menge und Betrag 0, dazu die Aufschlüsselung zu 7 % mit 0,00 € (BR-S-08)
    expect(xml).toMatch(/<ram:Name>Lieferung frei Haus<\/ram:Name>/);
    expect(xml).toMatch(/<ram:BilledQuantity unitCode="H87">2(\.0+)?<\/ram:BilledQuantity>/);
    expect(xml).toMatch(/<ram:LineTotalAmount>0\.00<\/ram:LineTotalAmount>/);
    expect(xml).toMatch(/<ram:BasisAmount>0\.00<\/ram:BasisAmount>\s*<ram:CategoryCode>S<\/ram:CategoryCode>\s*<ram:RateApplicablePercent>7(\.0+)?</);

    const text = pdfText(final.pdf!);
    // Nummer, Beschreibung, Menge, Einzelpreis und Satz; den Betrag liest pdftotext je nach Spalte erst danach
    if (text !== null) expect(ohneNbsp(text)).toMatch(/2 Lieferung frei Haus 2 Stk\. 0,00 € 7 ?%/);

    await buchungOhneNullzeile(entwurf.id);
  }, 60_000);

  /** Buchung des Belegs: ausgeglichen über 59,50 €, keine Zeile ohne Betrag */
  async function buchungOhneNullzeile(sourceId: string) {
    const zeilen = await sql<{ debit: number; credit: number }[]>`
      select l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id where e.source_id = ${sourceId}`;
    expect(zeilen.length).toBeGreaterThan(0);
    expect(zeilen.every((z) => z.debit !== 0 || z.credit !== 0)).toBe(true);
    expect(zeilen.reduce((s, z) => s + z.debit - z.credit, 0)).toBe(0);
    expect(zeilen.reduce((s, z) => s + z.debit, 0)).toBe(5950);
  }

  it.each([
    { kontenrahmen: "SKR03", versteuerung: "ist" },
    { kontenrahmen: "SKR03", versteuerung: "soll" },
    { kontenrahmen: "SKR04", versteuerung: "ist" },
    { kontenrahmen: "SKR04", versteuerung: "soll" },
  ])(
    "Buchung mit $kontenrahmen und $versteuerung, auch des Stornos: ausgeglichen, ohne Nullzeile",
    async ({ kontenrahmen, versteuerung }) => {
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
      const final = await invoices.finalizeInvoice(actor, (await rechnung([wartung, lieferung])).id, kleinunternehmerStand);
      await buchungOhneNullzeile(final.id);
      const storno = await invoices.cancelInvoice(actor, final.id, "2026-11-03");
      expect(storno.xml).not.toMatch(/-0\.00/);
      await buchungOhneNullzeile(storno.id);
    },
    60_000,
  );

  it("Rechnung nur aus Positionen zu 0,00 €: gesperrt, weil der Gesamtbetrag nicht positiv ist", async () => {
    const entwurf = await rechnung([{ ...lieferung, taxRate: 1900 }]);
    expect(await invoices.finalizeIssues(entwurf.id)).toEqual(["Gesamtbetrag muss positiv sein"]);
  });

  it("Angebot: ohne Befund festgeschrieben, die Position steht im PDF; nur aus Nullpositionen gesperrt", async () => {
    const entwurf = await angebot([wartung, lieferung]);
    expect(await quotes.quoteIssues(entwurf.id)).toEqual([]);
    const final = await quotes.finalizeQuote(actor, entwurf.id);
    expect(final).toMatchObject({ status: "final", net: 5000 });
    const pdf = await quotes.loadQuotePdf(final.id);
    const text = pdfText(pdf!.pdf);
    // Nummer, Beschreibung, Menge, Einzelpreis und Satz; den Betrag liest pdftotext je nach Spalte erst danach
    if (text !== null) expect(ohneNbsp(text)).toMatch(/2 Lieferung frei Haus 2 Stk\. 0,00 € 7 ?%/);

    const nurNull = await angebot([lieferung]);
    expect(await quotes.quoteIssues(nurNull.id)).toEqual(["Angebotssumme muss positiv sein"]);
  }, 60_000);
});
