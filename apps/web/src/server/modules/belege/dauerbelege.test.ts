import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vorlagenBetraege } from "../../../lib/dauerbeleg.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Dauerbelege (Roadmap Platz 8): Büromiete mit Mietvertrag als Beleg, 1.000 € netto zuzüglich 19 % (der Vermieter hat
 * nach § 9 UStG zur Umsatzsteuer optiert, der Vertrag weist sie aus), monatlich zum Monatsletzten. Der Lauf legt Belege
 * „Zu prüfen“ an, gebucht wird erst auf Klick; je Vorlage und Monat höchstens einer.
 */

const KONTEN = {
  SKR03: { aufwand: "4900", vorsteuer: "1576", verbindlichkeiten: "1600", bank: "1200" },
  SKR04: { aufwand: "6300", vorsteuer: "1406", verbindlichkeiten: "3300", bank: "1800" },
} as const;

const vertrag = (text = "Mietvertrag Büro Hafenstraße") => ({ bytes: new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`), filename: "mietvertrag.pdf" });

function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  return new TextEncoder().encode(`${header + columns + rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n")}\n`);
}

describe.skipIf(!testDatabaseUrl)("Dauerbelege (Postgres)", () => {
  let dauer: typeof import("./dauerbelege.ts");
  let lauf: typeof import("./dauerbelege-lauf.ts");
  let documents: typeof import("./documents.ts");
  let bank: typeof import("../bank/index.ts");
  let vat: typeof import("../umsatzsteuer/vat-figures.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    dauer = await import("./dauerbelege.ts");
    lauf = await import("./dauerbelege-lauf.ts");
    documents = await import("./documents.ts");
    bank = await import("../bank/index.ts");
    vat = await import("../umsatzsteuer/vat-figures.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist", kleinunternehmer = false) {
    await leeren(sql)`truncate document_cancellations, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, recurring_documents, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen}, ${kleinunternehmer})`;
  }

  const miete = (overrides: Partial<import("./dauerbelege.ts").DauerbelegInput> = {}) => ({
    name: "Büromiete Hafenstraße",
    supplierName: "Hafen Immobilien GmbH",
    supplierUstId: "DE 811 907 980",
    reference: "MV-2026-17",
    category: "sonstiges" as const,
    payment: "bank" as const,
    amounts: [{ taxRate: 1900 as const, net: 100_000, tax: 19_000 }],
    taxShown: true,
    note: "",
    recurrence: "P1M" as const,
    nextDate: "2026-08-31",
    endDate: null,
    dueDays: 3,
    ...overrides,
  });

  const belege = (vorlageId: string) =>
    sql`select id, document_date::text, due_date::text, recurring_period::text, status, gross, sha256, invoice_number, supplier_ust_id
      from documents where recurring_document_id = ${vorlageId} order by recurring_period`;

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    for (const versteuerung of ["ist", "soll"] as const) {
      const k = KONTEN[kontenrahmen];
      it(`${kontenrahmen}, ${versteuerung}: legt verpasste Termine „Zu prüfen“ an, im Bankabgleich gebucht und zugeordnet`, async () => {
        await reset(kontenrahmen, versteuerung);
        const vorlage = await dauer.createDauerbeleg(actor, miete(), vertrag());
        expect(await lauf.runDueDauerbelege("2026-11-05")).toEqual({ created: 3, errors: [] });

        const rows = await belege(vorlage.id);
        // Monatsletzter: 31.08., 30.09., 31.10.; fällig drei Tage später
        expect(rows.map((r) => [r.document_date, r.due_date, r.recurring_period, r.status, r.gross])).toEqual([
          ["2026-08-31", "2026-09-03", "2026-08-01", "neu", 119_000],
          ["2026-09-30", "2026-10-03", "2026-09-01", "neu", 119_000],
          ["2026-10-31", "2026-11-03", "2026-10-01", "neu", 119_000],
        ]);
        // Der Vertrag ist die Datei jedes Belegs; Vertragsnummer als Rechnungsnummer
        expect(new Set(rows.map((r) => r.sha256))).toEqual(new Set([vorlage.sha256]));
        expect(rows[0]!.invoice_number).toBe("MV-2026-17");
        expect(rows[0]!.supplier_ust_id).toBe("DE811907980");
        const [stand] = await sql`select next_date::text, status from recurring_documents where id = ${vorlage.id}`;
        expect({ ...stand }).toEqual({ next_date: "2026-11-30", status: "aktiv" });

        // Nichts gebucht: keine Vorsteuer, kein offener Posten
        expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(0);
        expect((await bank.openItems()).filter((i) => i.type === "document")).toEqual([]);

        // Abbuchung der Septembermiete: Haben schlägt die ungebuchten Belege vor, ein Klick bucht und ordnet zu
        await bank.importStatement(
          actor,
          {
            bytes: dkbCsv([
              [
                "01.10.26",
                "01.10.26",
                "Gebucht",
                "Testfirma",
                "Hafen Immobilien GmbH",
                "Miete MV-2026-17",
                "Ausgang",
                "DE02100100100006820101",
                "-1.190,00",
                "",
                "",
                "",
              ],
            ]),
            filename: "konto.csv",
          },
          null,
        );
        const [transaction] = await sql`select id from bank_transactions`;
        const detail = (await bank.transactionDetail(transaction!.id as string))!;
        expect(detail.dauerbelege.map((s) => s.item.id).sort()).toEqual(rows.map((r) => r.id).sort());
        // Ohne § 13b oder Erwerb lässt sich jeder im Abgleich buchen (#1595)
        expect(detail.dauerbelege.map((s) => s.selfAssessed)).toEqual([false, false, false]);
        const september = rows[1]!.id as string;
        await lauf.bookAndAllocateDauerbeleg(actor, { documentId: september, transactionId: transaction!.id as string });

        const lines = await sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
          where e.source_type = 'document' and e.source_id = ${september} order by l.account`;
        expect(lines.map((l) => ({ ...l }))).toEqual(
          [
            { account: k.aufwand, debit: 100_000, credit: 0 },
            { account: k.vorsteuer, debit: 19_000, credit: 0 },
            { account: k.verbindlichkeiten, debit: 0, credit: 119_000 },
          ].sort((a, b) => a.account.localeCompare(b.account)),
        );
        // Vorsteuer im Monat des Belegdatums, bei Ist und Soll
        expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(19_000);
        const allocations = await sql`select document_id, amount from allocations`;
        expect(allocations.map((a) => ({ ...a }))).toEqual([{ document_id: september, amount: -119_000 }]);
        expect((await bank.transactionDetail(transaction!.id as string))!.dauerbelege).toEqual([]);

        // Gebucht ist gesperrt wie jeder Beleg
        await expect(sql`update documents set recurring_period = '2026-12-01' where id = ${september}`).rejects.toThrow();
      });
    }
  }

  it.each([
    ["SKR03", "ist", "4210", "1576", "1600"],
    ["SKR04", "soll", "6310", "1406", "3300"],
  ] as const)("%s, %s: Kategorie „Miete für Geschäftsräume“ bucht auf das Mietkonto (#312)", async (kontenrahmen, versteuerung, aufwand, vorsteuer, verb) => {
    await reset(kontenrahmen, versteuerung);
    const vorlage = await dauer.createDauerbeleg(actor, miete({ category: "miete", nextDate: "2026-10-31" }), vertrag());
    expect(vorlage.category).toBe("miete");
    await lauf.runDueDauerbelege("2026-11-05");
    const [beleg] = await belege(vorlage.id);
    await documents.bookDocument(actor, beleg!.id as string);
    const lines = await sql`select l.account, l.debit, l.credit from journal_lines l order by l.debit desc, l.account`;
    expect(lines.map((l) => ({ ...l }))).toEqual([
      { account: aufwand, debit: 100_000, credit: 0 },
      { account: vorsteuer, debit: 19_000, credit: 0 },
      { account: verb, debit: 0, credit: 119_000 },
    ]);
    expect((await vat.computeVatFigures({ year: 2026, month: 10 })).kz66).toBe(19_000);
  });

  it.each([
    ["SKR03", "ist", "ausgangsfrachten", "4730", "1576", "1600"],
    ["SKR04", "soll", "verpackung", "6710", "1406", "3300"],
  ] as const)(
    "%s, %s: Dauerbeleg mit der Kategorie „%s“ bucht auf deren Konto (#2918)",
    async (kontenrahmen, versteuerung, category, aufwand, vorsteuer, verb) => {
      await reset(kontenrahmen, versteuerung);
      const vorlage = await dauer.createDauerbeleg(
        actor,
        miete({ name: "Versandpauschale", supplierName: "Paketdienst Nord GmbH", reference: "PN-4711", category, nextDate: "2026-10-31" }),
        vertrag(),
      );
      expect(vorlage.category).toBe(category);
      await lauf.runDueDauerbelege("2026-11-05");
      const [beleg] = await belege(vorlage.id);
      await documents.bookDocument(actor, beleg!.id as string);
      const lines = await sql`select l.account, l.debit, l.credit from journal_lines l order by l.debit desc, l.account`;
      expect(lines.map((l) => ({ ...l }))).toEqual([
        { account: aufwand, debit: 100_000, credit: 0 },
        { account: vorsteuer, debit: 19_000, credit: 0 },
        { account: verb, debit: 0, credit: 119_000 },
      ]);
      expect((await vat.computeVatFigures({ year: 2026, month: 10 })).kz66).toBe(19_000);
    },
  );

  it("Kleinunternehmer: Steuer wird Teil des Aufwands, keine Vorsteuer", async () => {
    await reset("SKR03", "ist", true);
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-10-31" }), vertrag());
    await lauf.runDueDauerbelege("2026-11-05");
    const [beleg] = await belege(vorlage.id);
    await documents.bookDocument(actor, beleg!.id as string);
    const lines = await sql`select l.account, l.debit, l.credit from journal_lines l order by l.account`;
    expect(lines.map((l) => ({ ...l }))).toEqual([
      { account: "1600", debit: 0, credit: 119_000 },
      { account: "4900", debit: 119_000, credit: 0 },
    ]);
  });

  it("je Vorlage und Monat höchstens ein Beleg, auch bei gleichzeitigen Läufen und nach einem Neustart", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-01-31" }), vertrag());
    const results = await Promise.all([lauf.runDueDauerbelege("2026-11-05"), lauf.runDueDauerbelege("2026-11-05"), lauf.runDueDauerbelege("2026-11-05")]);
    expect(results.reduce((s, r) => s + r.created, 0)).toBe(10);
    expect(await belege(vorlage.id)).toHaveLength(10);
    // Wer den nächsten Termin zurücksetzt (anderer Tag im selben Monat), bekommt keinen zweiten Beleg für den Monat
    await dauer.updateDauerbeleg(actor, vorlage.id, miete({ nextDate: "2026-10-15" }), null);
    expect(await lauf.runDueDauerbelege("2026-11-05")).toEqual({ created: 0, errors: [] });
    expect(await belege(vorlage.id)).toHaveLength(10);
    const [stand] = await sql`select next_date::text from recurring_documents where id = ${vorlage.id}`;
    expect(stand!.next_date).toBe("2026-11-15");
  });

  it("Änderungen gelten nur für künftige Belege; ein neuer Vertrag nur für die künftigen", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-09-30" }), vertrag());
    await lauf.runDueDauerbelege("2026-10-05");
    const vorher = await belege(vorlage.id);
    await dauer.updateDauerbeleg(
      actor,
      vorlage.id,
      miete({ nextDate: "2026-10-31", amounts: [{ taxRate: 1900, net: 110_000, tax: 20_900 }] }),
      vertrag("Nachtrag Mieterhöhung"),
    );
    await lauf.runDueDauerbelege("2026-11-05");
    const nachher = await belege(vorlage.id);
    expect(nachher.map((r) => [r.document_date, r.gross])).toEqual([
      ["2026-09-30", 119_000],
      ["2026-10-31", 130_900],
    ]);
    expect(nachher[0]!.sha256).toBe(vorher[0]!.sha256);
    expect(nachher[1]!.sha256).not.toBe(vorher[0]!.sha256);
    const [amount] = await sql`select net, tax from document_amounts where document_id = ${nachher[0]!.id}`;
    expect({ ...amount }).toEqual({ net: 100_000, tax: 19_000 });
  });

  it("Pausieren, Fortsetzen ohne die Termine der Pause, Beenden; Ende per Datum", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-06-01" }), vertrag());
    await lauf.runDueDauerbelege("2026-06-02");
    await dauer.setDauerbelegStatus(actor, vorlage.id, "pausieren", "2026-06-10");
    expect(await lauf.runDueDauerbelege("2026-09-15")).toEqual({ created: 0, errors: [] });
    const fortgesetzt = await dauer.setDauerbelegStatus(actor, vorlage.id, "fortsetzen", "2026-09-15");
    expect(fortgesetzt.nextDate).toBe("2026-10-01");
    await lauf.runDueDauerbelege("2026-10-01");
    expect((await belege(vorlage.id)).map((r) => r.document_date)).toEqual(["2026-06-01", "2026-10-01"]);
    await expect(dauer.setDauerbelegStatus(actor, vorlage.id, "fortsetzen", "2026-10-02")).rejects.toThrow("läuft schon");

    await dauer.setDauerbelegStatus(actor, vorlage.id, "beenden", "2026-10-02");
    expect(await lauf.runDueDauerbelege("2026-12-15")).toEqual({ created: 0, errors: [] });
    await expect(dauer.updateDauerbeleg(actor, vorlage.id, miete(), null)).rejects.toThrow("beendet");

    // Mit Enddatum: der letzte Termin am Ende, danach beendet
    const befristet = await dauer.createDauerbeleg(actor, miete({ name: "Leasing", nextDate: "2026-09-15", endDate: "2026-10-15" }), vertrag("Leasing"));
    await lauf.runDueDauerbelege("2026-12-01");
    expect((await belege(befristet.id)).map((r) => r.document_date)).toEqual(["2026-09-15", "2026-10-15"]);
    const [stand] = await sql`select status from recurring_documents where id = ${befristet.id}`;
    expect(stand!.status).toBe("beendet");
  });

  it("Vorsteuer nur mit Dokument mit Steuerausweis, sonst 0 %", async () => {
    await reset();
    await expect(dauer.createDauerbeleg(actor, miete({ taxShown: false }), vertrag())).rejects.toThrow(/gesondert ausweist/);
    const versicherung = await dauer.createDauerbeleg(
      actor,
      miete({ name: "Betriebshaftpflicht", category: "versicherung", taxShown: false, recurrence: "P1Y", amounts: [{ taxRate: 0, net: 45_000, tax: 0 }] }),
      vertrag("Police"),
    );
    await lauf.runDueDauerbelege("2026-09-01");
    const [beleg] = await belege(versicherung.id);
    expect(beleg!.gross).toBe(45_000);
    const [{ note }] = (await sql`select note from documents where id = ${beleg!.id}`) as unknown as [{ note: string }];
    expect(note).toMatch(/keine Umsatzsteuer aus/);
  });

  it.each([
    ["SKR03", "ist", "4964", "1576", "1600"],
    ["SKR04", "soll", "6837", "1406", "3300"],
  ] as const)(
    "%s, %s: Kleinbetragsrechnung, Endbetrag 11,90 € mit 19 % → 10,00 € + 1,90 € Vorsteuer (§ 33, § 35 Abs. 1 UStDV, #1101)",
    async (kontenrahmen, versteuerung, aufwand, vorsteuer, verb) => {
      await reset(kontenrahmen, versteuerung);
      const abo = { name: "Cloud-Abo", category: "software" as const, taxShown: false, kleinbetrag: true, nextDate: "2026-10-15" };
      const vorlage = await dauer.createDauerbeleg(actor, miete({ ...abo, amounts: [{ taxRate: 1900, net: 1_000, tax: 190 }] }), vertrag("Abo"));
      await lauf.runDueDauerbelege("2026-10-20");
      const [beleg] = await belege(vorlage.id);
      expect(beleg!.gross).toBe(1_190);
      const [{ note }] = (await sql`select note from documents where id = ${beleg!.id}`) as unknown as [{ note: string }];
      expect(note).toMatch(/Kleinbetragsrechnung \(§ 33 UStDV\).*§ 35 Abs\. 1 UStDV/);
      await documents.bookDocument(actor, beleg!.id as string);
      const lines = await sql`select l.account, l.debit, l.credit from journal_lines l order by l.debit desc, l.account`;
      expect(lines.map((l) => ({ ...l }))).toEqual([
        { account: aufwand, debit: 1_000, credit: 0 },
        { account: vorsteuer, debit: 190, credit: 0 },
        { account: verb, debit: 0, credit: 1_190 },
      ]);
      expect((await vat.computeVatFigures({ year: 2026, month: 10 })).kz66).toBe(190);

      // Über 250 € brutto je Termin keine Kleinbetragsrechnung; Netto und Steuer müssen die Aufteilung sein
      await expect(dauer.createDauerbeleg(actor, miete({ ...abo, amounts: [{ taxRate: 1900, net: 21_009, tax: 3_992 }] }), vertrag("Groß"))).rejects.toThrow(
        /§ 33 UStDV/,
      );
      await expect(dauer.createDauerbeleg(actor, miete({ ...abo, amounts: [{ taxRate: 1900, net: 1_100, tax: 90 }] }), vertrag("Krumm"))).rejects.toThrow(
        /§ 35 Abs\. 1 UStDV/,
      );
      // Steuerausweis und Kleinbetragsrechnung zugleich lehnt auch die Datenbank ab
      await expect(sql`update recurring_documents set tax_shown = true where id = ${vorlage.id}`).rejects.toThrow(/recurring_documents_kleinbetrag/);
    },
  );

  it("ohne Dokument kein Dauerbeleg; nur leere Vorlagen lassen sich löschen, der Vertrag bleibt für die Belege", async () => {
    await reset();
    await expect(dauer.createDauerbeleg(actor, miete(), { bytes: new Uint8Array(), filename: "leer.pdf" })).rejects.toThrow("leer");
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-10-31" }), vertrag());
    // Derselbe Vertrag lässt sich trotzdem als gewöhnlicher Beleg hochladen
    expect((await documents.uploadDocument(actor, vertrag())).duplicate).toBe(false);
    await lauf.runDueDauerbelege("2026-11-05");
    await expect(dauer.deleteDauerbeleg(actor, vorlage.id)).rejects.toThrow("Beende ihn");

    // Einen ungebuchten Beleg löschen: der Monat wird nicht neu angelegt, die Datei bleibt für die Vorlage
    const [beleg] = await belege(vorlage.id);
    await documents.deleteDocument(actor, beleg!.id as string);
    await lauf.runDueDauerbelege("2026-11-05");
    expect(await belege(vorlage.id)).toHaveLength(0);
    const { loadFile } = await import("../../storage.ts");
    expect((await loadFile(vorlage.sha256!)).byteLength).toBeGreaterThan(0);

    const leer = await dauer.createDauerbeleg(actor, miete({ name: "Abo", nextDate: "2027-01-01" }), vertrag("Abo"));
    await dauer.deleteDauerbeleg(actor, leer.id);
    expect(await sql`select id from recurring_documents where id = ${leer.id}`).toHaveLength(0);
  });

  it("Monatsende bleibt Monatsende, auch wenn die Vorlage im Februar geändert wird", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2027-01-31" }), vertrag());
    await lauf.runDueDauerbelege("2027-02-01");
    const [stand] = await sql`select next_date::text from recurring_documents where id = ${vorlage.id}`;
    expect(stand!.next_date).toBe("2027-02-28");
    // Nur der Betrag ändert sich; das Formular schickt den nächsten Termin unverändert mit
    await dauer.updateDauerbeleg(actor, vorlage.id, miete({ nextDate: "2027-02-28", amounts: [{ taxRate: 1900, net: 110_000, tax: 20_900 }] }), null);
    await lauf.runDueDauerbelege("2027-04-01");
    expect((await belege(vorlage.id)).map((r) => r.document_date)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
  });

  it("Buchen und zuordnen: scheitert die Zuordnung, bleibt der Beleg ungebucht", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-10-31" }), vertrag());
    await lauf.runDueDauerbelege("2026-11-05");
    // Abbuchung über einen anderen Betrag (etwa nur die Nebenkosten); der Vorschlag war veraltet
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([
          ["03.11.26", "03.11.26", "Gebucht", "Testfirma", "Hafen Immobilien GmbH", "Nebenkosten", "Ausgang", "DE02100100100006820101", "-300,00", "", "", ""],
        ]),
        filename: "konto.csv",
      },
      null,
    );
    const [transaction] = await sql`select id from bank_transactions`;
    const [beleg] = await belege(vorlage.id);
    await expect(lauf.bookAndAllocateDauerbeleg(actor, { documentId: beleg!.id as string, transactionId: transaction!.id as string })).rejects.toThrow();
    const [nachher] = await sql`select status from documents where id = ${beleg!.id}`;
    expect(nachher!.status).toBe("neu");
    expect(await sql`select id from journal_entries`).toHaveLength(0);
  });

  it("Buchen und Zuordnen ohne Kurs lehnt mit Kursgrund ab und rollt zurück", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-10-31" }), vertrag());
    await lauf.runDueDauerbelege("2026-11-05");
    const [beleg] = await belege(vorlage.id);
    const id = beleg!.id as string;
    await documents.updateDocument(actor, id, {
      supplierName: "Hafen Immobilien GmbH",
      supplierUstId: "",
      invoiceNumber: "MV-1",
      documentDate: "2026-10-31",
      dueDate: null,
      category: "sonstiges",
      payment: "bank",
      note: "",
      reverseCharge: null,
      currency: "USD",
      exchangeRate: null,
      amounts: [{ taxRate: 1900, net: 0, tax: 0, originalNet: 100_000, originalTax: 19_000 }],
    });
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([
          ["03.11.26", "03.11.26", "Gebucht", "Testfirma", "Hafen Immobilien GmbH", "Miete", "Ausgang", "DE02100100100006820101", "-952,00", "", "", ""],
        ]),
        filename: "konto.csv",
      },
      null,
    );
    const [transaction] = await sql`select id from bank_transactions`;
    await expect(lauf.bookAndAllocateDauerbeleg(actor, { documentId: id, transactionId: transaction!.id as string })).rejects.toThrow(
      /Umrechnungskurs des Monats fehlt/,
    );
    expect((await sql`select status from documents where id = ${id}`)[0]!.status).toBe("neu");
    expect(await sql`select id from journal_entries`).toHaveLength(0);
    expect(await sql`select id from allocations`).toHaveLength(0);
  });

  /*
   * #1595: Wer den Beleg eines Dauerbelegs auf eine selbst geschuldete Steuer umstellt, bucht ihn auf der Belegseite;
   * nur dort fragt die Rückfrage „Beleg buchen?“ bei § 13b EU und Erwerb die USt-IdNr. beim BZSt ab (#1568). Der Abgleich
   * schlägt ihn weiter vor, aber nur zum Prüfen.
   */
  it.each(["eu", "drittland", "ig_erwerb"] as const)(
    "Buchen und zuordnen: mit selbst geschuldeter Steuer (%s) nur über die Belegseite",
    async (reverseCharge) => {
      await reset();
      const vorlage = await dauer.createDauerbeleg(actor, miete({ nextDate: "2026-10-31" }), vertrag());
      await lauf.runDueDauerbelege("2026-11-05");
      const [beleg] = await belege(vorlage.id);
      const id = beleg!.id as string;
      // Auf der Belegseite umgestellt und gespeichert; gezahlt wird nur netto
      await documents.updateDocument(actor, id, {
        supplierName: "Hafen Immobilien GmbH",
        supplierUstId: "IE9777587C",
        invoiceNumber: "MV-2026-17",
        documentDate: "2026-10-31",
        dueDate: "2026-11-03",
        category: "sonstiges",
        payment: "bank",
        note: "",
        reverseCharge,
        currency: "EUR",
        exchangeRate: null,
        amounts: [{ taxRate: 1900, net: 100_000, tax: 19_000 }],
      });
      await bank.importStatement(
        actor,
        {
          bytes: dkbCsv([
            [
              "03.11.26",
              "03.11.26",
              "Gebucht",
              "Testfirma",
              "Hafen Immobilien GmbH",
              "Miete MV-2026-17",
              "Ausgang",
              "DE02100100100006820101",
              "-1.000,00",
              "",
              "",
              "",
            ],
          ]),
          filename: "konto.csv",
        },
        null,
      );
      const [transaction] = await sql`select id from bank_transactions`;
      const detail = (await bank.transactionDetail(transaction!.id as string))!;
      expect(detail.dauerbelege.map((s) => [s.item.id, s.selfAssessed])).toEqual([[id, true]]);

      await expect(lauf.bookAndAllocateDauerbeleg(actor, { documentId: id, transactionId: transaction!.id as string })).rejects.toThrow(
        "Belege mit § 13b oder innergemeinschaftlichem Erwerb buchst du auf der Belegseite.",
      );
      const [nachher] = await sql`select status from documents where id = ${id}`;
      expect(nachher!.status).toBe("neu");
      expect(await sql`select id from journal_entries`).toHaveLength(0);
      expect(await sql`select id from allocations`).toHaveLength(0);
    },
  );

  it("Dauerbeleg mit zwei Positionen: jeder Lauf legt Belege mit denselben zwei Positionen an (#1975)", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(
      actor,
      miete({
        category: "telefon",
        amounts: [
          { taxRate: 1900, net: 4_000, tax: 760, category: "internet", description: "Internet" },
          { taxRate: 1900, net: 1_000, tax: 190, category: "telefon", description: "Telefon" },
        ],
      }),
      vertrag(),
    );
    expect(await lauf.runDueDauerbelege("2026-10-05")).toEqual({ created: 2, errors: [] });
    const belege = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage.id} order by recurring_period`;
    expect(belege).toHaveLength(2);
    for (const beleg of belege) {
      const positionen = await sql`select position, category, description, tax_rate, net, tax
        from document_splits where document_id = ${beleg.id} order by position`;
      expect(positionen).toEqual([
        { position: 1, category: "internet", description: "Internet", tax_rate: 1900, net: 4_000, tax: 760 },
        { position: 2, category: "telefon", description: "Telefon", tax_rate: 1900, net: 1_000, tax: 190 },
      ]);
      // `document_amounts` bleibt die Summe je Satz
      expect(await sql`select tax_rate, net, tax from document_amounts where document_id = ${beleg.id}`).toEqual([{ tax_rate: 1900, net: 5_000, tax: 950 }]);
      // Zwei Positionen auf zwei Konten: der Beleg lässt sich buchen
      await documents.bookDocument(actor, beleg.id);
      expect((await sql`select status from documents where id = ${beleg.id}`)[0]!.status).toBe("gebucht");
    }
  });

  it("Platzhalter in Vertragsnummer, Beschreibung und Notiz: jeder Beleg mit dem Zeitraum seines Termins, die Vorlage behält sie (#2855)", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(
      actor,
      miete({
        reference: "VS-4711 {quartal}/{jahr}",
        recurrence: "P3M",
        nextDate: "2026-09-10",
        note: "Abschlag für {zeitraum}",
        amounts: [{ taxRate: 1900, net: 30_000, tax: 5_700, description: "Wartung {quartal} {jahr} ({monat})" }],
      }),
      vertrag(),
    );
    expect(await lauf.runDueDauerbelege("2026-12-15")).toEqual({ created: 2, errors: [] });
    const erzeugt = await sql<{ invoice_number: string; description: string; note: string }[]>`select d.invoice_number, s.description, d.note
      from documents d join document_splits s on s.document_id = d.id where d.recurring_document_id = ${vorlage.id} order by d.recurring_period`;
    expect(erzeugt.map(({ invoice_number, description }) => ({ invoice_number, description }))).toEqual([
      { invoice_number: "VS-4711 Q3/2026", description: "Wartung Q3 2026 (September)" },
      { invoice_number: "VS-4711 Q4/2026", description: "Wartung Q4 2026 (Dezember)" },
    ]);
    expect(erzeugt.map((b) => b.note.split("\n").at(-1))).toEqual(["Abschlag für September 2026", "Abschlag für Dezember 2026"]);
    const [gespeichert] = await sql`select reference, note, amounts from recurring_documents where id = ${vorlage.id}`;
    expect(gespeichert!.reference).toBe("VS-4711 {quartal}/{jahr}");
    expect(gespeichert!.note).toBe("Abschlag für {zeitraum}");
    expect(gespeichert!.amounts[0].description).toBe("Wartung {quartal} {jahr} ({monat})");
  });

  it("Dauerbeleg mit Entnahmezeile: die Entnahme ist eine Position, kein Prozentwert am Beleg (#1975)", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(
      actor,
      miete({
        category: "telefon",
        amounts: [
          { taxRate: 1900, net: 3_000, tax: 570, category: "telefon", description: "Telefon betrieblich" },
          { taxRate: 1900, net: 1_000, tax: 190, category: "privatentnahme", description: "25 % privat" },
        ],
      }),
      vertrag(),
    );
    expect(await lauf.runDueDauerbelege("2026-09-05")).toEqual({ created: 1, errors: [] });
    const [beleg] = await sql<{ id: string; private_share: number; gross: number }[]>`select id, private_share, gross
      from documents where recurring_document_id = ${vorlage.id}`;
    expect(beleg).toMatchObject({ private_share: 0, gross: 4_760 });
    expect(await sql`select category, net, tax from document_splits where document_id = ${beleg!.id} order by position`).toEqual([
      { category: "telefon", net: 3_000, tax: 570 },
      { category: "privatentnahme", net: 1_000, tax: 190 },
    ]);
    // Gebucht steht die Entnahme brutto auf dem Privatentnahmen-Konto (SKR03 1800), der betriebliche Teil auf dem Aufwandskonto
    await documents.bookDocument(actor, beleg!.id);
    expect((await sql`select status from documents where id = ${beleg!.id}`)[0]!.status).toBe("gebucht");
    expect(await sql`select count(*)::int as zeilen, coalesce(sum(debit), 0)::int as soll from journal_lines where account = '1800'`).toEqual([
      { zeilen: 1, soll: 1_190 },
    ]);
    // Abziehbar ist nur die Vorsteuer der betrieblichen Position: 570 aus der Telefonzeile, nicht die 190 der Entnahme
    expect(await sql`select account, debit from journal_lines where account = '1576'`).toEqual([{ account: "1576", debit: 570 }]);
  });

  it("Entnahmezeile mit Verweis: jede Zeile bekommt einen Schlüssel, der Beleg die Ausgangsposition als parent_id (#1975)", async () => {
    await reset();
    const telefon = "6f1d2c3b-0a4e-4b5c-8d7e-9f0a1b2c3d4e";
    const amounts = [
      { taxRate: 1900 as const, net: 1_000, tax: 190, category: "privatentnahme" as const, description: "25 % privat", parentKey: telefon },
      { taxRate: 1900 as const, net: 3_000, tax: 570, category: "telefon" as const, description: "Telefon", key: telefon },
    ];
    const vorlage = await dauer.createDauerbeleg(actor, miete({ category: "telefon", amounts }), vertrag());
    const [entnahme, betrieb] = (await dauer.getDauerbeleg(vorlage.id))!.vorlage.amounts;
    expect(betrieb!.key).toBe(telefon);
    expect(entnahme!.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(entnahme!.parentKey).toBe(telefon);

    expect(await lauf.runDueDauerbelege("2026-09-05")).toEqual({ created: 1, errors: [] });
    const [beleg] = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage.id}`;
    const positionen = await sql`select id, parent_id, category from document_splits where document_id = ${beleg!.id} order by position`;
    expect(positionen.map((p) => [p.category, p.parent_id])).toEqual([
      ["privatentnahme", positionen[1]!.id],
      ["telefon", null],
    ]);

    // Ein Verweis auf eine Zeile mit anderem Satz wird abgewiesen, wie am Beleg
    await expect(
      dauer.updateDauerbeleg(actor, vorlage.id, miete({ category: "telefon", amounts: [amounts[1]!, { ...amounts[0]!, taxRate: 700, tax: 70 }] }), null),
    ).rejects.toThrow("Ein Privatanteil hat den Steuersatz seiner Position");
  });

  it("Kategorie der Vorlage geändert: die Positionen ziehen mit und buchen auf das neue Konto (#1975)", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(
      actor,
      miete({
        category: "telefon",
        amounts: [
          { taxRate: 1900, net: 3_000, tax: 570, category: "telefon", description: "Telefon betrieblich" },
          { taxRate: 1900, net: 1_000, tax: 190, category: "privatentnahme", description: "25 % privat" },
        ],
      }),
      vertrag(),
    );
    // So lädt die Seite die Vorlage, und so schickt das Formular sie mit gewechselter Kategorie zurück
    const geladen = (await dauer.getDauerbeleg(vorlage.id))!.vorlage;
    const zeilen = geladen.amounts.map((a) => ({ ...a, taxRate: a.taxRate as 1900 | 700 | 0 }));
    const amounts = vorlagenBetraege(zeilen, zeilen, { gewaehlt: "internet", geladen: geladen.category });
    expect(amounts.map((a) => a.category)).toEqual(["internet", "privatentnahme"]);
    await dauer.updateDauerbeleg(actor, vorlage.id, miete({ category: "internet", amounts }), null);
    expect((await dauer.getDauerbeleg(vorlage.id))!.vorlage.amounts.map((a) => a.category)).toEqual(["internet", "privatentnahme"]);

    expect(await lauf.runDueDauerbelege("2026-09-05")).toEqual({ created: 1, errors: [] });
    const [beleg] = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage.id} order by recurring_period`;
    await documents.bookDocument(actor, beleg!.id);
    // Gebucht wird auf das Konto der neuen Kategorie (SKR03 4925 Internet), nicht mehr auf Telefon (4920)
    expect(await sql`select account, debit from journal_lines where account in ('4920', '4925')`).toEqual([{ account: "4925", debit: 3_000 }]);
  });

  describe.each([
    ["SKR03", "ist"],
    ["SKR03", "soll"],
    ["SKR04", "ist"],
    ["SKR04", "soll"],
  ] as const)("Buchung der Positionen (#1975, %s, %s)", (kontenrahmen, versteuerung) => {
    it("eine Vorlage mit Entnahmezeile bucht die betrieblichen Beträge und den Privatanteil auf die zugehörigen Konten", async () => {
      await reset(kontenrahmen, versteuerung);
      const neu = await dauer.createDauerbeleg(
        actor,
        miete({
          category: "telefon",
          amounts: [
            { taxRate: 1900, net: 3_000, tax: 570, category: "telefon", description: "Telefon" },
            { taxRate: 1900, net: 1_000, tax: 190, category: "privatentnahme", description: "25 % privat" },
          ],
        }),
        vertrag(),
      );
      expect(await lauf.runDueDauerbelege("2026-09-05")).toEqual({ created: 1, errors: [] });
      const salden = async (vorlage: string) => {
        const [beleg] = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage}`;
        await documents.bookDocument(actor, beleg!.id);
        return sql`select l.account, sum(l.debit - l.credit)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
          where e.source_id = ${beleg!.id} group by l.account order by l.account`;
      };
      const gebucht = await salden(neu.id);

      // Gegenrechnung: 5,70 € Vorsteuer, 30,00 € Aufwand Telefon, 11,90 € Entnahme brutto
      const konten =
        kontenrahmen === "SKR03" ? { vorsteuer: "1576", telefon: "4920", entnahme: "1800" } : { vorsteuer: "1406", telefon: "6805", entnahme: "2100" };
      expect(gebucht.filter((z) => Object.values(konten).includes(z.account as string))).toEqual(
        [
          { account: konten.vorsteuer, saldo: 570 },
          { account: konten.telefon, saldo: 3_000 },
          { account: konten.entnahme, saldo: 1_190 },
        ].sort((a, b) => a.account.localeCompare(b.account)),
      );
    });
  });

  it.each([
    ["miete", "4210"],
    ["arbeitszimmer", "4288"],
  ] as const)("Fläche bei %s: Vorlage laden und Beleg mit Entnahme buchen", async (category, aufwandskonto) => {
    await reset();
    // Miete 1.190,00 € brutto zu 19 %, 14,77 von 80,42 qm betrieblich: 18,37 % betrieblich, 81,63 % privat
    const schluessel = "11111111-1111-4111-8111-111111111111";
    const flaeche = { kind: "area" as const, business: 14_770, total: 80_420 };
    const vorlage = await dauer.createDauerbeleg(
      actor,
      miete({
        category,
        amounts: [
          { taxRate: 1900, net: 18_370, tax: 3_490, category, description: "Miete betrieblich", key: schluessel },
          { taxRate: 1900, net: 81_630, tax: 15_510, category: "privatentnahme", parentKey: schluessel, allocation: flaeche },
        ],
      }),
      vertrag(),
    );
    const geladen = (await dauer.getDauerbeleg(vorlage.id))!.vorlage;
    expect(geladen.amounts).toMatchObject([{ category }, { category: "privatentnahme", allocation: flaeche }]);
    expect(await lauf.runDueDauerbelege("2026-08-31")).toEqual({ created: 1, errors: [] });
    const [beleg] = await sql<{ id: string; gross: number }[]>`select id, gross from documents where recurring_document_id = ${vorlage.id}`;
    expect(beleg!.gross).toBe(119_000);
    const positionen = await sql<{ id: string; position: number; category: string; net: number; tax: number; parent_id: string | null; allocation: unknown }[]>`
      select id, position, category, net, tax, parent_id, allocation from document_splits where document_id = ${beleg!.id} order by position`;
    expect(positionen).toEqual([
      { id: expect.any(String), position: 1, category, net: 18_370, tax: 3_490, parent_id: null, allocation: null },
      { id: expect.any(String), position: 2, category: "privatentnahme", net: 81_630, tax: 15_510, parent_id: positionen[0]!.id, allocation: flaeche },
    ]);
    // Gebucht steht die Entnahme brutto auf 1800, die Vorsteuer bleibt die der betrieblichen Zeile
    await documents.bookDocument(actor, beleg!.id);
    expect(await sql`select debit from journal_lines where account = ${aufwandskonto}`).toEqual([{ debit: 18_370 }]);
    expect(await sql`select account, debit from journal_lines where account = '1800'`).toEqual([{ account: "1800", debit: 97_140 }]);
    expect(await sql`select account, debit from journal_lines where account = '1576'`).toEqual([{ account: "1576", debit: 3_490 }]);
  });

  it("Fläche geändert: nur die danach erzeugten Belege tragen die neue, die alten bleiben (#2812)", async () => {
    await reset();
    const schluessel = "11111111-1111-4111-8111-111111111111";
    const alte = { kind: "area" as const, business: 14_770, total: 80_420 };
    const vorlage = await dauer.createDauerbeleg(
      actor,
      miete({
        category: "miete",
        amounts: [
          { taxRate: 1900, net: 18_370, tax: 3_490, category: "miete", description: "Miete betrieblich", key: schluessel },
          { taxRate: 1900, net: 81_630, tax: 15_510, category: "privatentnahme", parentKey: schluessel, allocation: alte },
        ],
      }),
      vertrag(),
    );
    expect(await lauf.runDueDauerbelege("2026-08-31")).toEqual({ created: 1, errors: [] });
    // Neue Fläche: 40 von 80 qm betrieblich, also 50 % privat; die Vorlage trägt danach andere Beträge
    const neue = { kind: "area" as const, business: 40_000, total: 80_000 };
    await dauer.updateDauerbeleg(
      actor,
      vorlage.id,
      miete({
        category: "miete",
        nextDate: "2026-09-30",
        amounts: [
          { taxRate: 1900, net: 50_000, tax: 9_500, category: "miete", description: "Miete betrieblich", key: schluessel },
          { taxRate: 1900, net: 50_000, tax: 9_500, category: "privatentnahme", parentKey: schluessel, allocation: neue },
        ],
      }),
      null,
    );
    expect(await lauf.runDueDauerbelege("2026-09-30")).toEqual({ created: 1, errors: [] });
    const belege = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage.id} order by recurring_period`;
    expect(belege).toHaveLength(2);
    expect(await sql`select net, tax, allocation from document_splits where document_id = ${belege[0]!.id} order by position`).toEqual([
      { net: 18_370, tax: 3_490, allocation: null },
      { net: 81_630, tax: 15_510, allocation: alte },
    ]);
    expect(await sql`select net, tax, allocation from document_splits where document_id = ${belege[1]!.id} order by position`).toEqual([
      { net: 50_000, tax: 9_500, allocation: null },
      { net: 50_000, tax: 9_500, allocation: neue },
    ]);
  });

  it("ohne Fläche bleibt der Beleg wie heute; eine Position ohne eigene Kategorie erbt die der Vorlage (#2812, #2816)", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete({ category: "miete" }), vertrag());
    expect(await lauf.runDueDauerbelege("2026-08-31")).toEqual({ created: 1, errors: [] });
    const [beleg] = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage.id}`;
    expect(await sql`select category, allocation, parent_id from document_splits where document_id = ${beleg!.id}`).toEqual([
      { category: "miete", allocation: null, parent_id: null },
    ]);
  });

  // Beide Kontenrahmen und beide Saldenrichtungen (docs/mitwirken.md, „Tests für das, was sich ändert“): Die Kategorie
  // entscheidet das Konto, also muss der Fall in jeder der vier Angaben einmal vorkommen
  describe.each([
    ["SKR03", "ist"],
    ["SKR03", "soll"],
    ["SKR04", "ist"],
    ["SKR04", "soll"],
  ] as const)("Zwei Positionen in zwei Kategorien, beide zu 19 % (#2816, %s, %s)", (kontenrahmen, versteuerung) => {
    it("buchen auf zwei Konten, je mit eigenem Satz; die Summe stimmt", async () => {
      await reset(kontenrahmen, versteuerung);
      const vorlage = await dauer.createDauerbeleg(
        actor,
        miete({
          category: "sonstiges",
          amounts: [
            { taxRate: 1900, net: 3_000, tax: 570, category: "telefon", description: "Telefon" },
            { taxRate: 1900, net: 1_000, tax: 190, category: "internet", description: "Internet" },
          ],
        }),
        vertrag(),
      );
      expect(await lauf.runDueDauerbelege("2026-08-31")).toEqual({ created: 1, errors: [] });
      const [beleg] = await sql<{ id: string; net: number; tax: number; gross: number }[]>`
        select id, net, tax, gross from documents where recurring_document_id = ${vorlage.id}`;
      expect(beleg).toMatchObject({ net: 4_000, tax: 760, gross: 4_760 });
      expect(await sql`select category, tax_rate, net, tax from document_splits where document_id = ${beleg!.id} order by position`).toEqual([
        { category: "telefon", tax_rate: 1900, net: 3_000, tax: 570 },
        { category: "internet", tax_rate: 1900, net: 1_000, tax: 190 },
      ]);
      // Die Kategorie entscheidet das Konto, nicht die Zahl: Vorsteuer je Zeile wie eingegeben (570 + 190)
      await documents.bookDocument(actor, beleg!.id);
      const konten =
        kontenrahmen === "SKR03" ? { vorsteuer: "1576", telefon: "4920", internet: "4925" } : { vorsteuer: "1406", telefon: "6805", internet: "6810" };
      const zeilen = await sql<{ account: string; debit: number; credit: number }[]>`select account, debit, credit from journal_lines`;
      expect(zeilen.filter((z) => Object.values(konten).includes(z.account)).sort((a, b) => a.account.localeCompare(b.account))).toEqual(
        [
          { account: konten.vorsteuer, debit: 760, credit: 0 },
          { account: konten.telefon, debit: 3_000, credit: 0 },
          { account: konten.internet, debit: 1_000, credit: 0 },
        ].sort((a, b) => a.account.localeCompare(b.account)),
      );
    });
  });

  it("jede Änderung an der Vorlage steht im Audit-Log", async () => {
    await reset();
    const vorlage = await dauer.createDauerbeleg(actor, miete(), vertrag());
    await dauer.setDauerbelegStatus(actor, vorlage.id, "pausieren", "2026-09-01");
    const log = await sql`select action, actor from audit_log where table_name = 'recurring_documents' and row_id = ${vorlage.id} order by id`;
    expect(log.map((l) => [l.action, l.actor])).toEqual([
      ["INSERT", actor],
      ["UPDATE", actor],
    ]);
  });
});
