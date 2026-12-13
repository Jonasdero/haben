import type { ExpenseCategory } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Eigener Steuersatz am Eingangsbeleg (#696): der Durchschnittssatz eines Land- oder Forstwirts nach § 24 UStG
 * (https://www.gesetze-im-internet.de/ustg_1980/__24.html), seit 2025 7,8 %. Der Lieferant schuldet die Steuer und weist
 * sie aus, sie ist abziehbare Vorsteuer (§ 15 Abs. 1 Nr. 1 UStG) in Kz 66, gebucht auf „Abziehbare Vorsteuer“ (DATEV SKR03
 * 1570, SKR04 1400). Erst mit der Bestätigung am Beleg, damit ausländische Umsatzsteuer nicht als Vorsteuer durchrutscht.
 * Je Kontenrahmen und Versteuerung; Kz 66 aus dem Journal und aus den Nebenbüchern gleich. Erfundene Beträge.
 */

const ACCOUNTS_OF = {
  SKR03: { goods: "3200", inputTax19: "1576", inputTax16: "1575", inputTax5: "1568", custom: "1570", interim: "1548", payables: "1600" },
  SKR04: { goods: "5200", inputTax19: "1406", inputTax16: "1405", inputTax5: "1403", custom: "1400", interim: "1434", payables: "3300" },
} as const;

describe.skipIf(!testDatabaseUrl)("Durchschnittssatz § 24 UStG am Eingangsbeleg (Postgres, #696)", () => {
  let documents: typeof import("./documents.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let bank: typeof import("../bank/index.ts");
  let sql: postgres.Sql;
  const actor = "durchschnittssatz";
  let run = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    bank = await import("../bank/index.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  /** Firma; `journalAb` 2026: Kz 66 aus dem Journal, sonst aus den Nebenbüchern (Belege je Satz) */
  async function company(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", options: { kleinunternehmer?: boolean; journalFrom?: number } = {}) {
    await leeren(sql)`truncate document_cancellations, document_settlements, vat_returns, vat_return_submissions, year_closings,
      write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      document_amounts, document_splits, documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban,
        versteuerung, kontenrahmen, rechtsform, kleinunternehmer, payment_term_days, journal_ab)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen}, 'einzelunternehmen',
              ${options.kleinunternehmer ?? false}, 14, ${options.journalFrom ?? 2030})`;
  }

  type Amount = { taxRate: number; net: number; tax: number };

  /** Entwurf eines Eingangsbelegs vom Hofladen; gebucht wird im Test */
  async function draft(input: {
    amounts: Amount[];
    averageTaxRateApplies?: boolean;
    date?: string;
    from?: string | null;
    to?: string | null;
    reverseCharge?: "eu" | null;
    currency?: string;
    category?: ExpenseCategory;
  }) {
    run++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 96, run % 251, Math.floor(run / 251)]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `hofladen-${run}.jpg` });
    await documents.updateDocument(actor, id, {
      supplierName: "Hofladen Kramer",
      supplierUstId: "",
      invoiceNumber: `2026/${run}`,
      documentDate: input.date ?? "2026-09-15",
      dueDate: null,
      serviceFrom: input.from ?? null,
      serviceTo: input.to ?? null,
      category: input.category ?? "wareneinkauf",
      payment: "bank",
      note: "",
      reverseCharge: input.reverseCharge ?? null,
      currency: input.currency ?? "EUR",
      averageTaxRateApplies: input.averageTaxRateApplies ?? false,
      amounts: input.amounts,
    });
    return id;
  }

  async function lines(documentId: string, source = "document") {
    return sql`select l.account, l.debit, l.credit, l.tax_code from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_type = ${source} and e.source_id = ${documentId} and e.reverses_id is null order by l.account, l.debit, l.credit`;
  }

  /** Kz 66 eines Monats aus dem Journal oder den Nebenbüchern, je nach journal_ab */
  const kz66 = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz66;

  async function pay(documentId: string, amount: number, date: string) {
    const euro = (Math.abs(amount) / 100).toFixed(2).replace(".", ",");
    const [year, monthText, day] = date.split("-");
    const csv =
      `"Girokonto";"DE89 3704 0044 0532 0130 00"\n\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `"${day}.${monthText}.${year!.slice(2)}";"${day}.${monthText}.${year!.slice(2)}";"Gebucht";"Testfirma";"Hofladen Kramer";"Rechnung";"Ausgang";"DE02100100100006820101";"-${euro}";"";"";""\n`;
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: `zahlung-${++run}.csv` }, null);
    const [transaction] = await sql`select id from bank_transactions order by created_at desc limit 1`;
    await bank.allocate(actor, { kind: "document", transactionId: transaction!.id as string, documentId, amount: -amount });
  }

  const FIREWOOD = { taxRate: 780, net: 25_000, tax: 1_950 };
  const GOODS = { taxRate: 1900, net: 10_000, tax: 1_900 };

  for (const [kontenrahmen, versteuerung] of [
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const) {
    const k = ACCOUNTS_OF[kontenrahmen];
    const n = `${kontenrahmen}/${versteuerung}`;

    for (const journalFrom of [2026, 2030]) {
      it(`${n}, Kz 66 aus ${journalFrom === 2026 ? "dem Journal" : "den Nebenbüchern"}: 19 % und 7,8 % mit Bestätigung, je Satz das eigene Konto`, async () => {
        await company(kontenrahmen, versteuerung, { journalFrom });
        const id = await draft({ amounts: [GOODS, FIREWOOD], averageTaxRateApplies: true });
        await documents.bookDocument(actor, id);

        expect(await lines(id)).toEqual(
          [
            { account: k.goods, debit: 10_000, credit: 0, tax_code: "VSt19" },
            { account: k.goods, debit: 25_000, credit: 0, tax_code: "VStAndere" },
            { account: k.custom, debit: 1_950, credit: 0, tax_code: "VStAndere" },
            { account: k.inputTax19, debit: 1_900, credit: 0, tax_code: "VSt19" },
            { account: k.payables, debit: 0, credit: 38_850, tax_code: null },
          ].sort((a, b) => a.account.localeCompare(b.account) || a.debit - b.debit),
        );
        expect(await kz66(9)).toBe(3_850);
        expect((await documents.getDocument(id))!.document.averageTaxRateApplies).toBe(true);

        // Anlage EÜR: Vorsteuer, bei der EÜR mit der Zahlung (Zufluss-/Abflussprinzip)
        await pay(id, 38_850, "2026-09-25");
        const euer = await reports.euerForYear(2026);
        expect(euer.ausgaben.find((l) => l.key === "vorsteuer")?.amount).toBe(3_850);
      }, 60_000);
    }

    it(`${n}: Gutschrift zu 7,8 % mindert Kz 66`, async () => {
      await company(kontenrahmen, versteuerung, { journalFrom: 2026 });
      const invoice = await draft({ amounts: [FIREWOOD], averageTaxRateApplies: true });
      await documents.bookDocument(actor, invoice);
      const creditNote = await draft({ amounts: [{ taxRate: 780, net: -5_000, tax: -390 }], averageTaxRateApplies: true, date: "2026-09-20" });
      await documents.bookDocument(actor, creditNote);
      expect(await lines(creditNote)).toContainEqual({ account: k.custom, debit: 0, credit: 390, tax_code: "VStAndere" });
      expect(await kz66(9)).toBe(1_560);
    }, 60_000);

    it(`${n}: Leistung im Folgemonat — Vorsteuer wartet auf dem Zwischenkonto und geht mit der Ausführung auf „Abziehbare Vorsteuer“`, async () => {
      await company(kontenrahmen, versteuerung, { journalFrom: 2026 });
      const id = await draft({ amounts: [FIREWOOD], averageTaxRateApplies: true, from: "2026-10-01", to: "2026-10-31" });
      await documents.bookDocument(actor, id);
      expect(await lines(id)).toContainEqual({ account: k.interim, debit: 1_950, credit: 0, tax_code: "VStAndere" });
      expect(await lines(id, "freigabe")).toEqual(
        [
          { account: k.custom, debit: 1_950, credit: 0, tax_code: "VStAndere" },
          { account: k.interim, debit: 0, credit: 1_950, tax_code: "VStAndere" },
        ].sort((a, b) => a.account.localeCompare(b.account)),
      );
      expect([await kz66(9), await kz66(10)]).toEqual([0, 1_950]);
      // Eine Teilzahlung vor der Ausführung macht ihren Anteil sofort abziehbar (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG):
      // 100,00 von 269,50 € → 7,24 € im September, der Rest mit der Ausführung; das Zwischenkonto endet bei null
      await pay(id, 10_000, "2026-09-28");
      const [balance] = await sql`select coalesce(sum(debit - credit), 0)::int as balance from journal_lines where account = ${k.interim}`;
      expect(balance!.balance).toBe(0);
      expect([await kz66(9), await kz66(10)]).toEqual([724, 1_226]);
    }, 60_000);
  }

  for (const [kontenrahmen, versteuerung] of [
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const) {
    const k = ACCOUNTS_OF[kontenrahmen];
    it(`${kontenrahmen}/${versteuerung}: 16 % und 5 % im 2. Halbjahr 2020 sind Vorgaben (§ 28 UStG), ohne Bestätigung, Vorsteuer auf eigenen Konten`, async () => {
      await company(kontenrahmen, versteuerung, { journalFrom: 2020 });
      const id = await draft({
        amounts: [
          { taxRate: 1600, net: 10_000, tax: 1_600 },
          { taxRate: 500, net: 20_000, tax: 1_000 },
        ],
        date: "2020-11-10",
      });
      await documents.bookDocument(actor, id);
      // DATEV-Serviceinformation Dok.-Nr. 1018040: Schlüssel 9 und 8 zeitabhängig; Konten nach den Änderungslisten 2020
      expect(await lines(id)).toEqual(
        [
          { account: k.goods, debit: 10_000, credit: 0, tax_code: "VSt16" },
          { account: k.inputTax16, debit: 1_600, credit: 0, tax_code: "VSt16" },
          { account: k.goods, debit: 20_000, credit: 0, tax_code: "VSt5" },
          { account: k.inputTax5, debit: 1_000, credit: 0, tax_code: "VSt5" },
          { account: k.payables, debit: 0, credit: 32_600, tax_code: null },
        ].sort((a, b) => a.account.localeCompare(b.account) || a.debit - b.debit),
      );
      expect((await figures.computeVatFigures({ year: 2020, month: 11 })).kz66).toBe(2_600);
    }, 60_000);
  }

  // DATEV Dok.-Nr. 1029365, Kap. 4.1: 1575/1568 bzw. 1405/1403 gibt es ab 2024 nicht mehr. Eine Rechnung von 2024 für eine
  // Leistung im November 2020 bucht 16 % mit VSt16 auf „Abziehbare Vorsteuer“, Kz 66
  for (const [kontenrahmen, versteuerung] of [
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const) {
    it(`${kontenrahmen}/${versteuerung}: 16 % für eine Leistung von 2020, gebucht 2024, auf „Abziehbare Vorsteuer“`, async () => {
      const k = ACCOUNTS_OF[kontenrahmen];
      await company(kontenrahmen, versteuerung, { journalFrom: 2024 });
      const id = await draft({ amounts: [{ taxRate: 1600, net: 10_000, tax: 1_600 }], date: "2024-03-01", from: "2020-11-01", to: "2020-11-30" });
      await documents.bookDocument(actor, id);
      expect(await lines(id)).toContainEqual({ account: k.custom, debit: 1_600, credit: 0, tax_code: "VSt16" });
      expect((await lines(id)).some((line) => line.account === k.inputTax16)).toBe(false);
      expect((await figures.computeVatFigures({ year: 2024, month: 3 })).kz66).toBe(1_600);
    }, 60_000);
  }

  it("16 % nach 2020 ist ein eigener Satz: ohne Bestätigung bucht Haben nicht", async () => {
    await company("SKR03", "soll");
    const id = await draft({ amounts: [{ taxRate: 1600, net: 10_000, tax: 1_600 }], date: "2026-09-15" });
    await expect(documents.bookDocument(actor, id)).rejects.toThrow(/16\u00a0%: Bestätige den Durchschnittssatz nach § 24 UStG/);
  }, 60_000);

  it("ohne Bestätigung § 24 bucht Haben den eigenen Satz nicht und nennt den Grund am Beleg", async () => {
    await company("SKR03", "ist");
    const id = await draft({ amounts: [FIREWOOD] });
    await expect(documents.bookDocument(actor, id)).rejects.toThrow(/7,8 %: Bestätige den Durchschnittssatz nach § 24 UStG/);
    const { document, amounts, positionen } = (await documents.getDocument(id))!;
    expect(documents.bookingIssueList(document, amounts, "2026-09-20", positionen)).toContainEqual({
      text: "7,8 %: Bestätige den Durchschnittssatz nach § 24 UStG. Ausländische Umsatzsteuer ist keine Vorsteuer. Wähle dort 0 % und lass die Steuer im Aufwand",
      feld: "averageTaxRateApplies",
    });
    expect(await sql`select count(*)::int as n from journal_entries`).toEqual([{ n: 0 }]);
  }, 60_000);

  it("lehnt ab: § 13b, Fremdwährung, zwei eigene Sätze; der Server prüft wie das Formular", async () => {
    await company("SKR04", "soll");
    const rc = await draft({ amounts: [{ taxRate: 780, net: 10_000, tax: 780 }], averageTaxRateApplies: true, reverseCharge: "eu" });
    await expect(documents.bookDocument(actor, rc)).rejects.toThrow(
      /Bei § 13b und innergemeinschaftlichem Erwerb gelten nur der Regelsatz und der ermäßigte Satz/,
    );
    const two = await draft({ amounts: [FIREWOOD, { taxRate: 550, net: 10_000, tax: 550 }], averageTaxRateApplies: true });
    await expect(documents.bookDocument(actor, two)).rejects.toThrow(/Höchstens ein eigener Satz je Beleg/);
    const usd = await draft({ amounts: [{ taxRate: 780, net: 10_000, tax: 780 }], averageTaxRateApplies: true, currency: "USD" });
    await expect(documents.bookDocument(actor, usd)).rejects.toThrow(/Einen eigenen Satz gibt es nur bei Belegen in Euro/);
    expect(await sql`select count(*)::int as n from journal_entries`).toEqual([{ n: 0 }]);
  }, 60_000);

  // § 13b bucht nur 19 % und 7 % (document-posting.ts); im 2. Halbjahr 2020 bleibt es dabei wie vor #696, 16 % meldet die
  // Buchungsreife statt die Buchung abzubrechen
  it("§ 13b im November 2020: 19 % bucht wie bisher, 16 % lehnt die Buchungsreife mit Meldung ab", async () => {
    await company("SKR03", "ist", { journalFrom: 2020 });
    const nineteen = await draft({ amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }], date: "2020-11-10", reverseCharge: "eu", category: "beratung" });
    await documents.bookDocument(actor, nineteen);
    expect((await lines(nineteen)).some((z) => z.tax_code === "VSt13b")).toBe(true);
    const sixteen = await draft({ amounts: [{ taxRate: 1600, net: 10_000, tax: 1_600 }], date: "2020-11-10", reverseCharge: "eu", category: "beratung" });
    await expect(documents.bookDocument(actor, sixteen)).rejects.toThrow(
      /Bei § 13b und innergemeinschaftlichem Erwerb gelten nur der Regelsatz und der ermäßigte Satz/,
    );
  }, 60_000);

  // Der Haken § 24 ist eine Spalte ohne Satz: Ändert sich der eigene Satz und kommt der Haken nur mit, nimmt der Server ihn
  // weg; nennt die Eingabe den bestätigten Satz (das Formular), gilt er nur für ihn
  it("ein anderer eigener Satz nimmt den gespeicherten Haken, außer die Eingabe bestätigt den neuen", async () => {
    await company("SKR03", "ist");
    const id = await draft({ amounts: [{ taxRate: 780, net: 10_000, tax: 780 }], averageTaxRateApplies: true });
    const confirmed = async () => (await sql`select average_tax_rate_applies as h from documents where id = ${id}`)[0]!.h;
    expect(await confirmed()).toBe(true);
    const input = (await documents.getDocument(id))!.document;
    const base = {
      supplierName: input.supplierName,
      supplierUstId: "",
      invoiceNumber: input.invoiceNumber,
      documentDate: "2026-09-15",
      dueDate: null,
      serviceFrom: null,
      serviceTo: null,
      category: "wareneinkauf" as const,
      payment: "bank" as const,
      note: "",
      reverseCharge: null,
      currency: "EUR",
    };
    await documents.updateDocument(actor, id, { ...base, averageTaxRateApplies: true, amounts: [{ taxRate: 2000, net: 10_000, tax: 2_000 }] });
    expect(await confirmed()).toBe(false);
    await expect(documents.bookDocument(actor, id)).rejects.toThrow(/Bestätige den Durchschnittssatz/);
    await documents.updateDocument(actor, id, {
      ...base,
      averageTaxRateApplies: true,
      averageTaxRate: 2000,
      amounts: [{ taxRate: 2000, net: 10_000, tax: 2_000 }],
    });
    expect(await confirmed()).toBe(true);
  }, 60_000);

  // Am Haken § 24 steht nur die Bitte um Bestätigung; andere Gründe gegen den eigenen Satz verschwinden nicht mit dem Haken
  it("Einfuhrumsatzsteuer mit 7,8 %: der Grund hängt nicht am Haken § 24", async () => {
    await company("SKR03", "ist");
    const id = await draft({ amounts: [FIREWOOD], averageTaxRateApplies: true, category: "einfuhrumsatzsteuer" });
    const { document, amounts, positionen } = (await documents.getDocument(id))!;
    const issue = documents.bookingIssueList(document, amounts, "2026-09-20", positionen).find((i) => i.text.includes("Einfuhrumsatzsteuer steht"));
    expect(issue).toBeDefined();
    expect(issue!.feld).toBeUndefined();
  }, 60_000);

  it("über 25 % nimmt schon das Speichern nicht an", async () => {
    await company("SKR03", "ist");
    await expect(draft({ amounts: [{ taxRate: 2600, net: 10_000, tax: 2_600 }] })).rejects.toThrow();
  }, 60_000);

  it("Kleinunternehmer: brutto als Aufwand ohne Vorsteuer, auch ohne Bestätigung", async () => {
    await company("SKR04", "ist", { kleinunternehmer: true, journalFrom: 2026 });
    const id = await draft({ amounts: [FIREWOOD] });
    // Die Belegseite verlangt keine Bestätigung, die das Buchen nicht braucht (wie bookDocument nach der Firma)
    const { document, amounts, positionen } = (await documents.getDocument(id))!;
    const issues = documents.pageBookingIssues(document, amounts, "2026-09-20", positionen, {
      rechtsform: "einzelunternehmen",
      kleinunternehmer: true,
      ohneVorsteuerabzug: false,
    });
    expect(issues.filter((issue) => issue.feld === "averageTaxRateApplies")).toEqual([]);
    await documents.bookDocument(actor, id);
    expect(await lines(id)).toEqual([
      { account: "3300", debit: 0, credit: 26_950, tax_code: null },
      { account: "5200", debit: 26_950, credit: 0, tax_code: "keineVSt" },
    ]);
  }, 60_000);
});
