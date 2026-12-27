import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";

/*
 * Privatanteil in Prozent an einer Abrechnung über einen Zeitraum, vom Auslesen bis zum Buchen (#3005): Die Rundungscents
 * verteilen sich auf die Kostenpositionen, der Satz bleibt trotzdem einer. Jede Position trägt schon nach der Auslesung die
 * Steuer ihres eigenen Netto, und eine Entnahme aus einer Auslesung bis v0.19.1 mit der Steuer der Differenz bucht nicht
 * weiter zu wenig. Alle Beträge sind erfunden.
 */

vi.mock("./extraction.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("./extraction.ts")>();
  return { ...original, extractionAvailable: vi.fn(() => true), extractDocument: vi.fn() };
});

type Antwort = import("./extraction-schema.ts").Extraction;

describe.skipIf(!testDatabaseUrl)("Abrechnung mit Privatanteil in Prozent: auslesen, speichern, buchen (Postgres, #3005)", () => {
  let documents: typeof import("./index.ts");
  let extraction: typeof import("./extraction.ts");
  let schema: typeof import("./extraction-schema.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let seq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./index.ts");
    extraction = await import("./extraction.ts");
    schema = await import("./extraction-schema.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist", telefonPrivat = 20) {
    await leeren(sql)`truncate document_cancellations, vat_returns, write_offs, allocations, cash_entries, asset_depreciations, assets,
      journal_lines, journal_entries, document_splits, document_amounts, documents, exchange_rates, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer, private_shares)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen}, false,
        ${JSON.stringify({ telefon: telefonPrivat })}::text::jsonb)`;
  }

  /** Antwort des Modells für zwei Posten Telefon zu 19 %: Kosten 1.361,11 €, Zahlungen 1.242,11 €, Nachzahlung 119,00 € */
  const zweiPosten: Antwort = {
    lieferant: "Beispiel Telefon",
    lieferantUstId: null,
    empfaenger: null,
    empfaengerUstId: null,
    rechnungsnummer: "TE-2026-0815",
    belegdatum: "2026-09-30",
    faelligAm: null,
    waehrung: "EUR",
    istGutschrift: false,
    betraege: [{ steuersatz: "19", netto: "1143.79", steuer: "217.32" }],
    brutto: "119.00",
    positionen: [
      { beschreibung: "Anschluss", steuersatz: "19", netto: "428.81" },
      { beschreibung: "Verbindungen", steuersatz: "19", netto: "714.98" },
    ],
    abrechnung: { aufwand: "1361.11", zahlungen: ["1242.11"], saldo: "119.00" },
    kategorie: "telefon",
    hinweis: null,
  };
  /** Dasselbe mit einem Posten über 1.000,00 € netto: Kosten 1.190,00 €, Zahlungen 1.071,00 €, Nachzahlung 119,00 € */
  const einPosten: Antwort = {
    ...zweiPosten,
    betraege: [{ steuersatz: "19", netto: "1000.00", steuer: "190.00" }],
    positionen: [{ beschreibung: "Anschluss", steuersatz: "19", netto: "1000.00" }],
    abrechnung: { aufwand: "1190.00", zahlungen: ["1071.00"], saldo: "119.00" },
  };

  async function hochladen(antwort: Antwort) {
    seq++;
    const fields = { ...schema.toFields(antwort), invoiceNumber: `R-${seq}` };
    vi.mocked(extraction.extractDocument).mockResolvedValueOnce({ extraction: antwort, fields } as Awaited<ReturnType<typeof extraction.extractDocument>>);
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 98, seq % 256, Math.floor(seq / 256)]);
    return (await documents.uploadDocument(actor, { bytes, filename: `abrechnung-${seq}.jpg` })).id;
  }

  const laden = async (id: string) => (await documents.getDocument(id))!;
  const zeilen = async (id: string) => (await laden(id)).positionen.map((p) => [p.category, p.net, p.tax]);
  const hinweise = async (id: string) => {
    const { document, amounts, positionen } = await laden(id);
    return documents.bookingIssues(document, amounts, today(), positionen);
  };

  /** Speichert den Beleg wie das Formular: Positionen mit Netto, die Entnahme dazu mit ihrer gespeicherten Steuer */
  async function speichern(id: string) {
    const { document: d, positionen } = await laden(id);
    await documents.updateDocument(actor, id, {
      supplierName: d.supplierName,
      supplierUstId: d.supplierUstId,
      invoiceNumber: d.invoiceNumber,
      documentDate: d.documentDate,
      dueDate: d.dueDate,
      payment: d.payment,
      note: d.note,
      reverseCharge: d.reverseCharge,
      currency: "EUR",
      exchangeRate: null,
      statedGross: null,
      abrechnung: d.abrechnung,
      amounts: [],
      positions: positionen.map((p) => ({
        category: p.category,
        ownAccountId: p.ownAccountId,
        taxRate: p.taxRate,
        net: p.net,
        tax: p.category === "privatentnahme" ? p.tax : null,
        description: p.description ?? "",
        parentId: p.parentId ?? null,
      })),
    } as Parameters<typeof documents.updateDocument>[2]);
  }

  async function buchen(id: string) {
    expect(await hinweise(id)).toEqual([]);
    await documents.bookDocument(actor, id);
    const rows = await sql<{ account: string; saldo: number }[]>`select l.account, sum(l.debit - l.credit)::int as saldo
      from journal_lines l join journal_entries e on e.id = l.entry_id where e.source_id = ${id}
      group by l.account order by l.account`;
    return rows.map((r) => [r.account, r.saldo]);
  }

  /** Der Stand einer Auslesung bis v0.19.1, je Position mit der Steuer der Differenz statt der eigenen */
  async function steuerSetzen(id: string, steuern: number[]) {
    for (const [i, tax] of steuern.entries()) await sql`update document_splits set tax = ${tax} where document_id = ${id} and position = ${i + 1}`;
  }

  // 20 % der Nachzahlung von 119,00 €: 20,00 € und 3,80 € Entnahme, der Rest ist Telefon mit Vorsteuer
  for (const [kontenrahmen, versteuerung, erwartet] of [
    ["SKR03", "ist", { "1576": 1_520, "1600": -11_900, "1800": 2_380, "4920": 8_000 }],
    ["SKR04", "soll", { "1406": 1_520, "2100": 2_380, "3300": -11_900, "6805": 8_000 }],
  ] as const) {
    it(`${kontenrahmen}, ${versteuerung}: bucht zwei Positionen zu 20 % gleich nach der Auslesung und nach dem Speichern`, async () => {
      await firma(kontenrahmen, versteuerung);
      const ausgelesen = await hochladen(zweiPosten);
      expect(Object.fromEntries(await buchen(ausgelesen))).toEqual(erwartet);
      const gespeichert = await hochladen(zweiPosten);
      await speichern(gespeichert);
      expect(Object.fromEntries(await buchen(gespeichert))).toEqual(erwartet);
    }, 30_000);
  }

  it("bucht ein Guthaben mit zwei Positionen zu 18,75 %: die Entnahme wird negativ", async () => {
    await firma("SKR03", "ist", 18.75);
    const id = await hochladen({ ...zweiPosten, brutto: "119.00", abrechnung: { aufwand: "1361.11", zahlungen: ["1480.11"], saldo: "119.00" } });
    expect((await laden(id)).document.gross).toBe(-11_900);
    // 18,75 % von 119,00 € sind 22,31 €, davon 3,56 € Steuer
    expect(Object.fromEntries(await buchen(id))).toEqual({ "1576": -1_544, "1600": 11_900, "1800": -2_231, "4920": -8_125 });
  }, 30_000);

  it("gibt jeder Kostenposition schon bei der Auslesung die Steuer ihres eigenen Netto, nicht die der Differenz", async () => {
    await firma();
    const id = await hochladen(einPosten);
    const erwartet = [
      ["telefon", 80_000, 15_200],
      ["privatentnahme", 20_000, 3_800],
    ];
    expect(await zeilen(id)).toEqual(erwartet);
    await speichern(id);
    expect(await zeilen(id)).toEqual(erwartet);
  }, 30_000);

  it("Speichern gibt der Entnahme einer älteren Auslesung die Steuer ihres Netto, sonst buchte sie zu wenig", async () => {
    await firma();
    const id = await hochladen(einPosten);
    await steuerSetzen(id, [1_520, 380]);
    await speichern(id);
    expect(await zeilen(id)).toEqual([
      ["telefon", 80_000, 15_200],
      ["privatentnahme", 20_000, 3_800],
    ]);
    expect(Object.fromEntries(await buchen(id))).toEqual({ "1576": 1_520, "1600": -11_900, "1800": 2_380, "4920": 8_000 });
  }, 30_000);

  it("Speichern teilt auch das Netto der Entnahmen einer älteren Auslesung neu, sonst blieben die Anteile verschieden", async () => {
    await firma();
    // 161,42 € und 562,63 € netto, Kosten 861,62 €, Zahlungen 742,62 €. Mit der Steuer der Differenz (19,00 €) geteilt
    // sind die Entnahmen 32,29 € und 112,52 € netto, mit ihrer eigenen Steuer 32,28 € und 112,53 €
    const id = await hochladen({
      ...zweiPosten,
      betraege: [{ steuersatz: "19", netto: "724.05", steuer: "137.57" }],
      positionen: [
        { beschreibung: "Anschluss", steuersatz: "19", netto: "161.42" },
        { beschreibung: "Verbindungen", steuersatz: "19", netto: "562.63" },
      ],
      abrechnung: { aufwand: "861.62", zahlungen: ["742.62"], saldo: "119.00" },
    });
    await speichern(id);
    const neu = await zeilen(id);
    await sql`update document_splits set net = v.net, tax = v.tax from (values (1, 12913, 339), (2, 45011, 1181), (3, 3229, 85), (4, 11252, 295))
      as v(position, net, tax) where document_id = ${id} and document_splits.position = v.position`;
    await speichern(id);
    expect(await zeilen(id)).toEqual(neu);
    expect(Object.fromEntries(await buchen(id))).toEqual({ "1576": 1_520, "1600": -11_900, "1800": 2_380, "4920": 8_000 });
  }, 30_000);

  it("eine ältere Auslesung, die niemand gespeichert hat, bucht weiter den richtigen Anteil", async () => {
    await firma();
    const id = await hochladen(einPosten);
    await steuerSetzen(id, [1_520, 380]);
    expect(Object.fromEntries(await buchen(id))).toEqual({ "1576": 1_520, "1600": -11_900, "1800": 2_380, "4920": 8_000 });
  }, 30_000);

  it.each([
    ["eine Position", einPosten, [15_200, 380]],
    ["zwei Positionen", zweiPosten, [6_518, 10_868, 285, 475]],
  ])(
    "hält einen bis v0.19.1 gespeicherten Entwurf mit %s an, bis er neu gespeichert ist",
    async (_name, antwort, steuern) => {
      await firma();
      const id = await hochladen(antwort);
      await steuerSetzen(id, steuern);
      // Am Feld `amounts` erkennt das Formular den Beleg als geändert, sonst speicherte „Buchen“ ihn nicht
      const { document, amounts, positionen } = await laden(id);
      expect(documents.bookingIssueList(document, amounts, today(), positionen)).toEqual([
        { text: "Die Steuer der Privatentnahme passt nicht zu ihrem Netto; speichere den Beleg neu", feld: "amounts" },
      ]);
      await expect(documents.bookDocument(actor, id)).rejects.toThrow(/speichere den Beleg neu/);
      await speichern(id);
      expect(Object.fromEntries(await buchen(id))).toEqual({ "1576": 1_520, "1600": -11_900, "1800": 2_380, "4920": 8_000 });
    },
    30_000,
  );
});
