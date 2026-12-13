import { EricGeprueftClient } from "../../test-eric.ts";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { protokollEintragen } from "../../db/test-protokoll.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Kontostand vom 31.12.2025:";"10.000,00 €"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  const body = rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n");
  return new TextEncoder().encode(`﻿${header}${columns}${body}\n`);
}

const row = (date: string, party: string, purpose: string, amount: string) => [
  date,
  date,
  "Gebucht",
  party,
  party,
  purpose,
  amount.startsWith("-") ? "Ausgang" : "Eingang",
  "DE02100100100006820101",
  amount,
  "",
  "",
  "",
];

const TODAY = "2026-10-02";

describe.skipIf(!testDatabaseUrl)("Jahreserklärungen (Postgres)", () => {
  let annual: typeof import("./annual.ts");
  let ustErklaerung: typeof import("./ust-erklaerung.ts");
  let euerHinweise: typeof import("./euer-hinweise.ts");
  let erklaerungHinweise: typeof import("./erklaerung-hinweise.ts");
  let assets: typeof import("../buchhaltung/assets.ts");
  let bank: typeof import("../bank/index.ts");
  let cashInvoice: typeof import("../bank/cash-invoice.ts");
  let cashIncome: typeof import("../bank/cash-income.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let documents: typeof import("../belege/documents.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let elster: typeof import("@haben/elster");
  let crypto: typeof import("../../crypto.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    annual = await import("./annual.ts");
    ustErklaerung = await import("./ust-erklaerung.ts");
    euerHinweise = await import("./euer-hinweise.ts");
    erklaerungHinweise = await import("./erklaerung-hinweise.ts");
    assets = await import("../buchhaltung/assets.ts");
    bank = await import("../bank/index.ts");
    cashInvoice = await import("../bank/cash-invoice.ts");
    cashIncome = await import("../bank/cash-income.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    documents = await import("../belege/documents.ts");
    reports = await import("../auswertungen/reports.ts");
    elster = await import("@haben/elster");
    crypto = await import("../../crypto.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate asset_depreciations, assets, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      document_amounts, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, vat_return_submissions,
      vat_returns, vat_frequencies, annual_submissions, elster_certificates, pauschalen, company cascade`;
    // `company` bleibt im Truncate: Ein Upsert setzt nur die Spalten zurück, die er ausdrücklich nennt. rechtsform
    // (finanzamt/fristen.test.ts stellt auf 'gmbh'), journal_ab, taxpayer und finanzamt stünden sonst noch aus früheren
    // Dateien desselben Workers in der Zeile. Das Insert darunter bekommt trotzdem `on conflict … do update set`: Läuft
    // ein Test in den Timeout, arbeitet sein Code weiter und legt die Firma in genau dem Fenster zwischen Truncate und
    // Insert neu an – ohne den Zusatz wäre das ein company_pkey-Fehler. Genannt sind alle Spalten, die das Leeren
    // vorher zurückgesetzt hat, plus die, die einzelne Tests weiter unten ändern (kleinunternehmer, kontenrahmen,
    // versteuerung, einkunftsart).
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen,
              einkunftsart, taetigkeit, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03', 'selbstaendig', 'Softwareentwicklung', false)
      on conflict (id) do update set
        name = excluded.name, strasse = excluded.strasse, plz = excluded.plz, ort = excluded.ort, email = excluded.email,
        telefon = excluded.telefon, steuernummer = excluded.steuernummer, ust_id = excluded.ust_id, bundesland = excluded.bundesland,
        iban = excluded.iban, versteuerung = excluded.versteuerung, kontenrahmen = excluded.kontenrahmen,
        einkunftsart = excluded.einkunftsart, taetigkeit = excluded.taetigkeit, kleinunternehmer = excluded.kleinunternehmer`;
  });

  async function bookedDocument(
    marker: number,
    fields: {
      supplierName: string;
      documentDate: string;
      category: "telefon" | "buero" | "software" | "wareneinkauf" | "arbeitszimmer";
      payment: "bank" | "privat";
      net: number;
      tax: number;
    },
  ) {
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, marker]), filename: `beleg-${marker}.jpg` });
    await documents.updateDocument(actor, id, {
      supplierName: fields.supplierName,
      supplierUstId: "",
      invoiceNumber: `B-${marker}`,
      documentDate: fields.documentDate,
      dueDate: null,
      category: fields.category,
      payment: fields.payment,
      note: "",
      amounts: [{ taxRate: 1900, net: fields.net, tax: fields.tax }],
    });
    await documents.bookDocument(actor, id);
    return id;
  }

  /** §-13b-Beleg als Leistungsempfänger: Steuer und Vorsteuer rechnet der Server aus dem Netto */
  async function reverseCharge(marker: number, kind: "eu" | "drittland", documentDate: string, net: number) {
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, marker]), filename: `rc-${marker}.jpg` });
    await documents.updateDocument(actor, id, {
      supplierName: kind === "eu" ? "Google Cloud EMEA Ltd" : "Example Software Inc.",
      supplierUstId: kind === "eu" ? "IE6388047V" : "",
      invoiceNumber: `RC-${marker}`,
      documentDate,
      dueDate: null,
      category: "software",
      payment: "bank",
      note: "",
      reverseCharge: kind,
      amounts: [{ taxRate: 1900, net, tax: Math.round(net * 0.19) }],
    } as Parameters<typeof documents.updateDocument>[2]);
    await documents.bookDocument(actor, id);
    return id;
  }

  /** Ein Jahr 2025: Rechnung, Telefon über die Bank, Bürobedarf privat bezahlt, Umsatzsteuer, Gebühren, Privatentnahme, Elektroauto */
  async function year2025() {
    const contact = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "buchhaltung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const draft = await invoices.createDraft(actor, {
      contactId: contact.id,
      issueDate: "2025-09-05",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Leistungen August", quantity: 1000, unit: "Psch.", unitPrice: 400_000, taxRate: 1900 }],
    });
    const invoice = await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    const telekom = await bookedDocument(1, { supplierName: "Telekom", documentDate: "2025-09-27", category: "telefon", payment: "bank", net: 3857, tax: 733 });
    await bookedDocument(2, { supplierName: "Bürohaus", documentDate: "2025-08-15", category: "buero", payment: "privat", net: 1_000, tax: 190 });
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([
          row("01.10.25", "Nordwerk Software GmbH", `RE ${invoice.number}`, "4.760,00"),
          row("29.09.25", "Telekom", "MF B-1", "-45,90"),
          row("10.09.25", "Finanzamt Regensburg", "USt 08/2025", "-500,00"),
          row("30.09.25", "DKB", "Kontoführung", "-9,90"),
          row("24.09.25", "Eigene Überweisung", "Privat", "-3.000,00"),
        ]),
        filename: "a.csv",
      },
      null,
    );
    const txs = await sql`select id, amount from bank_transactions`;
    const tx = (amount: number) => txs.find((t) => t.amount === amount)!.id as string;
    await bank.allocate(actor, { kind: "invoice", transactionId: tx(476_000), invoiceId: invoice.id, amount: 476_000 });
    await bank.allocate(actor, { kind: "document", transactionId: tx(-4590), documentId: telekom, amount: -4590 });
    await bank.allocate(actor, { kind: "ustVorauszahlung", transactionId: tx(-50_000), amount: -50_000 });
    await bank.allocate(actor, { kind: "gebuehren", transactionId: tx(-990), amount: -990 });
    await bank.allocate(actor, { kind: "privat", transactionId: tx(-300_000), amount: -300_000 });
    const car = await assets.createAsset(actor, {
      name: "Tesla Model Y",
      kind: "kfz",
      method: "linear",
      acquisitionDate: "2024-01-10",
      cost: 3_600_000,
      usefulLifeMonths: 72,
      openingDate: "2025-01-01",
      openingBookValue: 3_000_000,
      disposalDate: null,
      note: "",
      privateUse: { listPrice: 5_890_000, drive: "elektro", rate: 25, vat: true },
    });
    return { invoice, car };
  }

  it("Umsatzsteuererklärung: Summe der Monate, Vorauszahlungen aus den gesendeten Voranmeldungen", async () => {
    await year2025();
    let ust = await ustErklaerung.ustYear(2025);
    // 4.000 € Rechnung (Ist: bezahlt im Oktober) und 12 × 471,20 € Privatnutzung, auf volle Euro
    expect(ust.figures.base19).toBe(400_000 + 565_400);
    expect(ust.figures.tax19).toBe(183_426);
    expect(ust.figures.vorsteuer).toBe(733 + 190);
    expect(ust.figures.vorauszahlungen).toBe(0);
    expect(ust.missingMonths).toHaveLength(12);
    expect(ust.steuer).toBe(183_426 - 923);

    // Je Monat zählt die zuletzt gesendete Anmeldung
    await sql`insert into vat_returns (year, month, kz81, kz66, kz83, status, sent_at)
      values (2025, 10, 400000, 0, 70000, 'sent', '2025-11-10'), (2025, 10, 400000, 0, 76000, 'sent', '2025-11-20'), (2025, 9, 0, 0, 1000, 'sent', '2025-10-10')`;
    ust = await ustErklaerung.ustYear(2025);
    expect(ust.figures.vorauszahlungen).toBe(77_000);
    expect(ust.missingMonths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 11, 12]);
    expect(ust.abschluss).toBe(183_426 - 923 - 77_000);

    const overview = await annual.annualOverview(2025, TODAY);
    expect(overview.ust.issues.map((i) => i.tone)).toEqual(["hinweis"]);
    expect((await annual.annualOverview(2026, TODAY)).ust.issues[0]!.text).toMatch(/nach Ablauf des Jahres/);

    // Heute auf Kleinunternehmer umgestellt: gilt für dieses Jahr, nicht rückwirkend für 2025 (vorjahr.test.ts)
    await sql`update company set kleinunternehmer = true`;
    const thisYear = Number(new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date()).slice(0, 4));
    expect((await annual.annualOverview(thisYear, `${thisYear + 1}-03-01`)).ust.issues.some((i) => i.tone === "fehler" && /ab 2024 keine/.test(i.text))).toBe(
      true,
    );
    expect((await annual.annualOverview(thisYear, `${thisYear + 1}-03-01`)).ust.geschuldet).toBe(false);
    expect((await annual.annualOverview(2025, TODAY)).ust.issues.some((i) => /Kleinunternehmer/.test(i.text))).toBe(false);
    expect((await annual.annualOverview(2025, TODAY)).ust.geschuldet).toBe(true);
    // Die Texte je nach Jahr: ab 2024 keine Erklärung, für 2023 noch eine (übers ELSTER-Portal)
    const issue = (ku: boolean, year: number) =>
      ustErklaerung
        .ustIssues(ku, ust, year)
        .map((i) => i.text)
        .join(" ");
    expect(issue(true, 2025)).toMatch(/ab 2024 keine Umsatzsteuererklärung/);
    expect(issue(true, 2023)).toMatch(/Für 2023 gibst du auch als Kleinunternehmer noch eine Umsatzsteuererklärung ab/);
    expect(issue(false, 2025)).not.toMatch(/Kleinunternehmer/);
    // Als Kleinunternehmer kein Hinweis auf fehlende Voranmeldungen
    expect(issue(true, 2025)).not.toMatch(/gesendete Voranmeldung/);
    // Eigener Rahmen nur für diesen Test: Er baut ein volles Geschäftsjahr auf (Rechnung, fünf Belege, Bankimport,
    // Anlagegut) und braucht im CI über die 5 s von Vitest (5240 ms im Lauf 43286362239, #784). Läuft er in den
    // Timeout, arbeitet sein Code weiter, und `loadCompany` legt die Firma in genau dem Fenster zwischen Truncate und
    // Insert des nächsten `beforeEach` an – daher kam der company_pkey-Fehler.
  }, 20_000);

  it("Kleinunternehmer schon 2023: für 2023 ist die Umsatzsteuererklärung noch geschuldet, erst ab 2024 nicht mehr (§ 18 Abs. 3 UStG)", async () => {
    // Stand am 31.12.2023 laut Protokoll, wie in den Fristen. Das Protokoll leert kein beforeEach; die späteren Tests
    // dieser Datei sähen sonst auch für ihre Jahre einen Kleinunternehmer, daher danach leeren
    await protokollEintragen(sql, [{ at: "2023-06-01T12:00:00Z", tableName: "company", rowId: "1", action: "UPDATE", newValue: { kleinunternehmer: true } }]);
    try {
      const ust2023 = (await annual.annualOverview(2023, TODAY)).ust;
      expect(ust2023.issues.some((i) => /Für 2023 gibst du auch als Kleinunternehmer/.test(i.text))).toBe(true);
      expect(ust2023.geschuldet).toBe(true);
      expect((await annual.annualOverview(2024, TODAY)).ust.geschuldet).toBe(false);
    } finally {
      await leeren(sql)`truncate audit_log`;
    }
  });

  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)(
    "%s, %s: § 13b, innergemeinschaftlicher Erwerb und Einfuhrumsatzsteuer summiert die Jahreserklärung; nur Kz 48 sperrt",
    async (kontenrahmen, versteuerung) => {
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
      await reverseCharge(11, "eu", "2025-03-10", 10_099);
      await reverseCharge(12, "drittland", "2025-04-10", 5_000);
      const { id: erwerbId } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 13]), filename: "erwerb-13.jpg" });
      await documents.updateDocument(actor, erwerbId, {
        supplierName: "Hollandse Hardware B.V.",
        supplierUstId: "NL123456789B01",
        invoiceNumber: "NL-13",
        documentDate: "2025-05-15",
        dueDate: null,
        category: "wareneinkauf",
        payment: "bank",
        note: "",
        reverseCharge: "ig_erwerb",
        // Belegsteuer 19,19 € zu 100,99 € netto: centgenau abweichend von der Steuer auf volle Euro
        amounts: [{ taxRate: 1900, net: 10_099, tax: 1_919 }],
      } as Parameters<typeof documents.updateDocument>[2]);
      await documents.bookDocument(actor, erwerbId);
      const { id: zollId } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 14]), filename: "zoll-14.jpg" });
      await documents.updateDocument(actor, zollId, {
        supplierName: "Hauptzollamt Regensburg",
        supplierUstId: "",
        invoiceNumber: "ATB-14",
        documentDate: "2025-06-20",
        dueDate: null,
        category: "einfuhrumsatzsteuer",
        payment: "bank",
        note: "",
        reverseCharge: null,
        amounts: [{ taxRate: 0, net: 3_800, tax: 0 }],
      } as Parameters<typeof documents.updateDocument>[2]);
      await documents.bookDocument(actor, zollId);

      const ust = await ustErklaerung.ustYear(2025);
      expect(ust.figures).toMatchObject({
        // Bemessungsgrundlage in vollen Euro (10.099 Cent → 100 €), die Steuer bleibt centgenau
        kz46: 10_000,
        kz47: 1_919,
        kz84: 5_000,
        kz85: 950,
        kz67: 2_869,
        kz89: 10_000,
        // Erwerbsteuer wie in der Voranmeldung aus der vollen Bemessungsgrundlage (taxOf 100 €),
        // nicht die Belegsumme 19,19 €; die Vorsteuer (Kz 61) bleibt die Belegsumme
        tax89: 1_900,
        kz61: 1_919,
        kz62: 3_800,
      });
      // Steuer 1.919 + 950 + 1.900, Vorsteuer 2.869 + 1.919 + 3.800
      expect(ust.steuer).toBe(1_919 + 950 + 1_900 - (2_869 + 1_919 + 3_800));
      // Keine Sperre mehr: Diese Kennzahlen gehen jetzt in die Erklärung
      expect(ustErklaerung.ustIssues(false, ust, 2025).every((i) => i.tone !== "fehler")).toBe(true);
      // Mein ELSTER bekommt dieselben Feldkennungen wie das E50-XML
      const mein = await import("./mein-elster.ts");
      const werte = await mein.meinElsterWerte("ust", 2025, TODAY);
      const felder = new Map(werte.felder.map((f) => [f.kennung, f.wert]));
      for (const [kennung, wert] of [
        ["E3102205", "100"],
        ["E3102206", "19,19"],
        ["E3102503", "50"],
        ["E3102504", "9,50"],
        ["E3102601", "28,69"],
        ["E3100902", "100"],
        ["E3100903", "19,00"],
        ["E3006301", "19,19"],
        ["E3006502", "28,69"],
        ["E3006401", "38,00"],
        ["E3006901", "85,88"],
        ["E3010201", "-38,19"],
      ] as const) {
        expect(felder.get(kennung), kennung).toBe(wert);
      }
    },
    30_000,
  );

  it("Steuerfreie Umsätze ohne zuordenbare Nummer (Kz 48) sperren die Übermittlung", async () => {
    const basis = {
      figures: { base19: 0, tax19: 0, base7: 0, tax7: 0, vorsteuer: 0, vorauszahlungen: 0 },
      steuer: 0,
      abschluss: 0,
      kz48Gesperrt: [] as { quelle: string; text: string; betrag: number; grund: "nummer" | "hilfsumsatz" }[],
      missingMonths: [] as number[],
      lastFilingPeriod: null,
    };
    expect(
      ustErklaerung
        .ustIssues(false, { ...basis, figures: { ...basis.figures, kz47: 1_900, kz67: 1_900 }, missingMonths: [1, 2] }, 2025)
        .every((i) => i.tone !== "fehler"),
    ).toBe(true);
    // Die Zeilen 46 und 47 gehen in die Erklärung, ohne gesperrte Anteile gibt es keine Sperre
    expect(
      ustErklaerung
        .ustIssues(false, { ...basis, figures: { ...basis.figures, kz48Zeile46: 50_000, kz48Zeile47: 30_000, kz48Zeile47Nummern: "21" } }, 2025)
        .every((i) => i.tone !== "fehler"),
    ).toBe(true);

    // Mit Vermerk liegt das Vorauszahlungssoll aus dem Protokoll vor; der Hinweis auf fehlende Voranmeldungen
    // würde dem erklärten Soll widersprechen (#1077)
    const hinweis = (vermerkt: boolean) =>
      ustErklaerung
        .ustIssues(false, { ...basis, missingMonths: [1, 2] }, 2025, { vermerkt })
        .map((i) => i.text)
        .join(" | ");
    expect(hinweis(false)).toContain("fehlt eine in Haben gesendete Voranmeldung");
    expect(hinweis(true)).not.toContain("fehlt eine in Haben gesendete Voranmeldung");
    const gesperrt = ustErklaerung.ustIssues(
      false,
      {
        ...basis,
        kz48Gesperrt: [
          { quelle: "2025-004", text: "Steuerfrei nach § 4 Nr. 8 bis 29 UStG", betrag: 12_345, grund: "nummer" },
          { quelle: "Kasse", text: "Basar", betrag: 8_000, grund: "nummer" },
          { quelle: "2025-009", text: "Steuerfrei nach § 4 Nr. 8 a UStG", betrag: 10_000, grund: "hilfsumsatz" },
        ],
      },
      2025,
    );
    expect(gesperrt.some((i) => i.tone === "fehler" && /Nr\. 21 UStG/.test(i.text) && /Kasse/.test(i.text))).toBe(true);
    expect(gesperrt.some((i) => i.tone === "fehler" && /Hilfsumsatz/.test(i.text))).toBe(true);
    // Ein Jahr nur mit ergänzenden Angaben gilt nicht als Nullerklärung
    expect(ustErklaerung.ustIssues(false, { ...basis, figures: { ...basis.figures, kz45: 5_000 } }, 2025).some((i) => /Nullerklärung/.test(i.text))).toBe(
      false,
    );
    expect(ustErklaerung.ustIssues(false, basis, 2025).some((i) => /Nullerklärung/.test(i.text))).toBe(true);
    // Der Vermerk „außerhalb abgegeben“ unterdrückt die Nullerklärungs-Meldung auch mit unserer Prüfung
    expect(ustErklaerung.ustIssues(false, basis, 2025, { vermerkt: true }).some((i) => /Nullerklärung/.test(i.text))).toBe(false);
  });

  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)(
    "%s, %s: steuerfreie Umsätze (Kz 48) verteilen sich auf die Zeilen 46 und 47, Unlesbares sperrt",
    async (kontenrahmen, versteuerung) => {
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
      const contact = await contacts.createContact(actor, {
        kundennummer: "",
        name: "Kulturverein Regensburg e.V.",
        strasse: "Vereinsweg 3",
        plz: "93049",
        ort: "Regensburg",
        land: "DE",
        email: "kasse@kulturverein.example",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      });
      const rechnung = async (grund: string, net: number, monat: number) => {
        const draft = await invoices.createDraft(actor, {
          contactId: contact.id,
          issueDate: `2025-${String(monat).padStart(2, "0")}-05`,
          serviceFrom: null,
          serviceTo: null,
          paymentTermDays: 14,
          format: "zugferd",
          note: "",
          taxTreatment: "steuerfrei",
          exemptionReason: grund,
          lines: [{ description: "Leistung", quantity: 1000, unit: "Stk.", unitPrice: net, taxRate: 0 }],
        });
        const inv = await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
        // Bei Ist-Versteuerung zählt der Umsatz erst mit der Zahlung
        if (versteuerung === "ist") {
          await cashInvoice.createCashInvoiceEntry(actor, { invoiceId: inv.id, date: `2025-${String(monat).padStart(2, "0")}-10`, amount: net }, "2025-12-31");
        }
        return inv;
      };
      await rechnung("Steuerfrei nach § 4 Nr. 12 UStG", 50_000, 3); // Vermietung -> Zeile 46
      await rechnung("Steuerfrei nach § 4 Nr. 21 UStG", 30_000, 4); // Nachhilfe -> Zeile 47
      await rechnung("§ 4 Nr. 14 UStG", 20_000, 5); // -> Zeile 47
      const standardtext = await rechnung("Steuerfrei nach § 4 Nr. 8 bis 29 UStG", 15_000, 6); // Bereich -> gesperrt
      const hilfsumsatz = await rechnung("Steuerfrei nach § 4 Nr. 8 a UStG", 10_000, 8); // Hilfsumsatz -> gesperrt
      // Bareinnahme ohne Rechnung: kein Befreiungstext, immer gesperrt
      await cashIncome.createCashIncome(
        actor,
        { date: "2025-07-05", amount: 8_000, text: "Basar", steuer: { behandlung: "steuerfrei", steuersatz: 0 } },
        "2025-12-31",
      );

      const ust = await ustErklaerung.ustYear(2025);
      expect(ust.figures.kz48Zeile46).toBe(50_000);
      expect(ust.figures.kz48Zeile47).toBe(50_000);
      expect(ust.figures.kz48Zeile47Nummern).toBe("14, 21");
      expect(ust.kz48Gesperrt).toEqual([
        { quelle: standardtext.number, text: "Steuerfrei nach § 4 Nr. 8 bis 29 UStG", betrag: 15_000, grund: "nummer" },
        { quelle: "Kasse", text: "Basar", betrag: 8_000, grund: "nummer" },
        { quelle: hilfsumsatz.number, text: "Steuerfrei nach § 4 Nr. 8 a UStG", betrag: 10_000, grund: "hilfsumsatz" },
      ]);
      const texte = ustErklaerung
        .ustIssues(false, ust, 2025)
        .map((i) => i.text)
        .join(" ");
      expect(texte).toMatch(/Nr\. 21 UStG/);
      expect(texte).toMatch(/Hilfsumsatz/);
      // Gesperrte Anteile: weder übermitteln noch die Werte für Mein ELSTER lesen
      const mein = await import("./mein-elster.ts");
      await expect(mein.meinElsterWerte("ust", 2025, TODAY)).rejects.toThrow();
    },
    30_000,
  );

  it("Link zu fehlenden Voranmeldungen nennt den letzten Zeitraum des betroffenen Jahres (#869)", async () => {
    const hinweis = (data: Awaited<ReturnType<typeof ustErklaerung.ustYear>>) =>
      ustErklaerung.ustIssues(false, data, 2025).find((i) => i.link === "/umsatzsteuer");

    // Vierteljährlich: das vierte Quartal des Jahres, nicht der laufende Zeitraum
    await sql`insert into vat_frequencies (year, from_month, frequency) values (2025, 1, 'vierteljaehrlich')`;
    const quartal = await ustErklaerung.ustYear(2025);
    expect(hinweis(quartal)).toMatchObject({ zeitraum: "2025-Q4" });

    // Monatlich: der Dezember
    await sql`update vat_frequencies set frequency = 'monatlich' where year = 2025`;
    expect(hinweis(await ustErklaerung.ustYear(2025))).toMatchObject({ zeitraum: "2025-12" });

    // Der letzte Zeitraum nach der Einstellung: ein Jahr ohne eigene Einstellung übernimmt die des Vorjahres, ein
    // Wechsel zum 1. Oktober macht den Dezember zum letzten Zeitraum
    expect(ustErklaerung.lastFilingPeriodKey([{ year: 2025, fromMonth: 1, frequency: "vierteljaehrlich" }], 2026)).toBe("2026-Q4");
    expect(
      ustErklaerung.lastFilingPeriodKey(
        [
          { year: 2025, fromMonth: 1, frequency: "vierteljaehrlich" },
          { year: 2025, fromMonth: 10, frequency: "monatlich" },
        ],
        2025,
      ),
    ).toBe("2025-12");
    // Ohne Voranmeldung gibt es keinen Zeitraum für den Link
    expect(ustErklaerung.lastFilingPeriodKey([{ year: 2025, fromMonth: 1, frequency: "keine" }], 2025)).toBeNull();
  });

  it("Firmendaten: ein Hinweis mit Link für alle leeren Felder statt einer Zeile je Feld", async () => {
    const { loadCompany } = await import("../stammdaten/index.ts");
    await sql`update company set name = '', strasse = '', plz = '', ort = '', bundesland = null, steuernummer = '', einkunftsart = null, taetigkeit = ''`;
    const overview = await annual.annualOverview(2025, TODAY);
    const firma = (issues: { bereich?: string; text: string }[]) => issues.filter((i) => i.bereich === "firma");
    expect(firma(overview.ust.issues)).toEqual([
      {
        tone: "fehler",
        text: "In den Firmendaten fehlen Firmenname, Anschrift, Bundesland und Steuernummer.",
        link: "/einstellungen",
        bereich: "firma",
        feld: "name",
      },
    ]);
    // Die Anlage EÜR nennt Einkunftsart und Art des Betriebs im selben Satz
    expect(firma(overview.euer.issues).map((i) => i.text)).toEqual([
      "In den Firmendaten fehlen Firmenname, Anschrift, Bundesland, Steuernummer, Einkunftsart und Art des Betriebs.",
    ]);
    // Eine Steuernummer, die nicht passt, ist kein leeres Feld: ein eigener Satz mit dem Grund
    const company = { ...(await loadCompany()), name: "Muster", strasse: "Weg 1", plz: "20095", ort: "Hamburg", bundesland: "HH" as const, steuernummer: "1" };
    // Der Link springt ins erste leere Feld, bei der Steuernummer, die nicht passt, in sie
    expect(erklaerungHinweise.companyDataIssues(company, ["einkunftsart"]).map(({ text, feld }) => ({ text, feld }))).toEqual([
      { text: "In den Firmendaten fehlt Einkunftsart.", feld: "einkunftsart" },
      { text: expect.stringMatching(/^Steuernummer in den Firmendaten: /), feld: "steuernummer" },
    ]);
  });

  it("Meldungen zu Habens leerem Jahr treten hinter dem Vermerk zurück (#869)", async () => {
    const ust = await ustErklaerung.ustYear(2025);
    const euer = await annual.euerYear(2025);
    const ohneVermerk = [...ustErklaerung.ustIssues(false, ust, 2025), ...euerHinweise.euerIssues(euer)].map((i) => i.text);
    expect(ohneVermerk).toContain("Keine Umsätze und keine Vorsteuer: eine Nullerklärung geht über das ELSTER-Portal.");
    expect(ohneVermerk).toContain("Keine Betriebseinnahmen und -ausgaben im Jahr.");

    // Der Vermerk „außerhalb von Haben abgegeben“ steht direkt darunter; die Seite darf ihm nicht widersprechen
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml, filed_on)
      values ('ust', 2025, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', '{}'::jsonb, '', '', '', '2026-09-29'),
             ('euer', 2025, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', '{}'::jsonb, '', '', '', '2026-09-29')`;
    const overview = await annual.annualOverview(2025, TODAY);
    expect(overview.ust.submitted).not.toBeNull();
    expect(overview.euer.submitted).not.toBeNull();
    const texte = [...overview.ust.issues, ...overview.euer.issues].map((i) => i.text).join(" ");
    expect(texte).not.toMatch(/Nullerklärung/);
    expect(texte).not.toMatch(/Keine Betriebseinnahmen/);
  });

  it("Anlage EÜR: Zeilen, Gewinn wie in den Auswertungen, Entnahmen, Einlagen und Anlagenverzeichnis", async () => {
    const { car } = await year2025();
    let euer = await annual.euerYear(2025);
    expect(euer.pendingAssets).toBe(1);
    expect((await annual.annualOverview(2025, TODAY)).euer.issues.some((i) => i.link === "/anlagen")).toBe(true);

    await assets.bookDepreciation(actor, 2025, TODAY);
    euer = await annual.euerYear(2025);
    expect(euer.pendingAssets).toBe(0);
    const report = await reports.euerForYear(2025);
    expect(euer.einnahmen).toBe(report.totalEinnahmen);
    expect(euer.ausgaben).toBe(report.totalAusgaben);
    expect(euer.gewinn).toBe(report.gewinn);
    expect(euer.figures).toMatchObject({
      steuerpflichtig: 400_000,
      vereinnahmteUst: 76_000 + 12 * 8_953,
      privateKfz: 12 * 14_725,
      telekommunikation: 3857,
      arbeitsmittel: 1000,
      uebrige: 990,
      afaBeweglich: 600_000,
      vorsteuer: 923,
      gezahlteUst: 50_000,
      // Privatüberweisung, Privatnutzung mit Umsatzsteuer; Einlage: privat bezahlter Beleg
      entnahmen: 300_000 + 12 * (14_725 + 8_953),
      einlagen: 1_190,
    });
    expect(euer.anlagen).toEqual([
      {
        gruppe: "kfz",
        bezeichnung: "Tesla Model Y",
        anschaffung: "2024-01-10",
        anschaffungskosten: 3_600_000,
        buchwertBeginn: 3_000_000,
        afa: 600_000,
        abgang: 0,
        buchwertEnde: 2_400_000,
        elektro: true,
      },
    ]);
    expect((await annual.annualOverview(2025, TODAY)).euer.issues).toEqual([]);
    expect(car.id).toBeTruthy();

    // Wechsel auf SKR04 zum neuen Jahr: Entnahmen und Einlagen des Vorjahres zählen in dessen Kontenrahmen weiter
    await sql`update company set kontenrahmen = 'SKR04'`;
    expect((await annual.euerYear(2025)).figures).toMatchObject({ entnahmen: 300_000 + 12 * (14_725 + 8_953), einlagen: 1_190 });
    await sql`update company set kontenrahmen = 'SKR03'`;

    await sql`update company set einkunftsart = null`;
    // Der Link öffnet den Bereich Firma; am Handy zeigte /einstellungen sonst nur die Liste der Bereiche
    expect((await annual.annualOverview(2025, TODAY)).euer.issues[0]).toMatchObject({ link: "/einstellungen", bereich: "firma" });
  });

  it("Anlage EÜR: negative Umsatzsteuer in Zeile 18 oder 58 wird vor dem Senden umgegliedert (#708, #933)", async () => {
    await year2025();
    const euer = await annual.euerYear(2025);
    const texte = (data: typeof euer) =>
      euerHinweise
        .euerIssues(data)
        .map((i) => i.text)
        .join(" ");
    // Der Grund muss tone fehler tragen: checkAnnual bricht nur darauf ab und würde sonst weiter senden.
    // euerIssues meldet auch anderes (Anlagen, Kontenrahmen), deshalb grenzt der Filter auf Zeile 18 und 58 ein.
    const fehler = (data: typeof euer) => euerHinweise.euerIssues(data).filter((i) => i.tone === "fehler" && /Zeile (58|18) \(Kz/.test(i.text));
    const hinweis = (data: typeof euer) => euerHinweise.euerIssues(data).filter((i) => i.tone === "hinweis" && /Zeile (58|18) \(Kz/.test(i.text));
    // Ein negativer Saldo wird umgegliedert statt mit Vorzeichen gesendet: Hinweis, kein Fehler (#933)
    const umgliederung = [
      "In Zeile 58 (Kz E6005101, „An das Finanzamt gezahlte und ggf. verrechnete Umsatzsteuer“) standen 190,00: im Jahr wurde mehr Umsatzsteuer erstattet als gezahlt. Der Gewinn bleibt gleich, gebuchte Daten ändern sich nicht.",
    ];
    expect(texte({ ...euer, ustUmgliederung: umgliederung })).toMatch(/Zeile 58 \(Kz E6005101.*190,00/);
    expect(texte({ ...euer, ustUmgliederung: umgliederung })).toMatch(/Der Gewinn bleibt gleich/);
    expect(hinweis({ ...euer, ustUmgliederung: umgliederung })).toHaveLength(1);
    // Ohne negativen Betrag bleibt die Vorprüfung still
    expect(texte(euer)).not.toMatch(/Zeile 58|Zeile 18 \(Kz/);
    expect(fehler({ ...euer, figures: { ...euer.figures, gezahlteUst: -19_000 } })).toHaveLength(1);
    expect(fehler({ ...euer, figures: { ...euer.figures, erstatteteUst: -19_000 } })).toHaveLength(1);
    expect(fehler({ ...euer, figures: { ...euer.figures, gezahlteUst: -19_000, erstatteteUst: -19_000 } })).toHaveLength(2);
    expect(fehler(euer)).toHaveLength(0);
  });

  // § 4 Abs. 5 Satz 1 Nr. 6c Satz 3 EStG: Beide Beträge dürfen gebucht sein, abgezogen wird nur einer. Ohne den
  // Satz wundert man sich über die Differenz zwischen gebuchter Tagespauschale und Summe (#2391).
  it("Anlage EÜR: Arbeitszimmer neben der Tagespauschale wird als Hinweis erklärt (#2391)", async () => {
    await year2025();
    const euer = await annual.euerYear(2025);
    const hinweise = (data: typeof euer) => euerHinweise.euerIssues(data).filter((i) => i.tone === "hinweis" && /Tagespauschale/.test(i.text));
    expect(hinweise(euer)).toHaveLength(0);
    // Der Betrag auf dem Arbeitszimmer kommt hier aus Belegen: keine Pauschale gebucht, also kein Monatsvergleich
    const [belege] = hinweise({ ...euer, figures: { ...euer.figures, arbeitszimmer: 60_000, tagespauschale: 126_000 } });
    expect(belege?.text).toContain("600,00");
    expect(belege?.text).toContain("1.260,00");
    expect(belege?.text).toContain("Nr. 6c Satz 3");
    expect(belege?.text).toContain("aus Belegen");
    expect(belege?.text).toContain("lässt sich aus ihnen nicht ablesen");
    expect(belege?.link).toBe("/pauschalen");
    // Mit gebuchter Jahrespauschale und ohne Überschneidung steht jede Pauschale für sich
    const [pauschale] = hinweise({
      ...euer,
      jahrespauschale: 126_000,
      tagespauschaleAusschluss: { betrag: 0, monate: [] },
      figures: { ...euer.figures, arbeitszimmer: 126_000, tagespauschale: 72_000 },
    });
    expect(pauschale?.text).toContain("in verschiedenen Monaten");
    expect(pauschale?.text).toContain("jede der beiden Pauschalen");
    // Mit Überschneidung nennt er die Monate und den Betrag
    const [treffer] = hinweise({
      ...euer,
      jahrespauschale: 126_000,
      tagespauschaleAusschluss: { betrag: 7_200, monate: [9] },
      figures: { ...euer.figures, arbeitszimmer: 126_000, tagespauschale: 72_000 },
    });
    expect(treffer?.text).toContain("Betroffen sind September");
    expect(treffer?.text).toContain("72,00");
    // Einzeln gebucht gibt es nichts zu erklären
    expect(hinweise({ ...euer, figures: { ...euer.figures, arbeitszimmer: 60_000 } })).toHaveLength(0);
    expect(hinweise({ ...euer, figures: { ...euer.figures, tagespauschale: 126_000 } })).toHaveLength(0);
  });

  // Nr. 6b Satz 3: Die Jahrespauschale tritt „anstelle der Aufwendungen“. Die Anleitung zur Anlage EÜR 2025, Zeile 65,
  // verlangt die tatsächlichen Aufwendungen dann als nicht abziehbar; Haben übermittelt sie als abziehbar und sperrt
  // deshalb, bis eine der beiden Buchungen aufgehoben ist (#2391).
  it("Anlage EÜR: Belege auf dem Arbeitszimmer neben der Jahrespauschale sperren die Übermittlung (#2391)", async () => {
    await year2025();
    const euer = await annual.euerYear(2025);
    const doppelt = (data: typeof euer) => euerHinweise.euerIssues(data).filter((i) => /anstelle der tatsächlichen Aufwendungen/.test(i.text));
    const [fehler] = doppelt({ ...euer, jahrespauschale: 126_000, figures: { ...euer.figures, arbeitszimmer: 186_000 } });
    expect(fehler?.tone).toBe("fehler");
    expect(fehler?.text).toContain("600,00");
    expect(fehler?.text).toContain("1.260,00");
    expect(fehler?.text).toContain("Anlage EÜR 2025 (Zeile 65)");
    // 2023 stand E6003101 in Zeile 63; Zeile 65 war dort der Leasing-Anteil. Die Meldung nennt deshalb das Jahr.
    const [alt] = doppelt({ ...euer, year: 2023, jahrespauschale: 126_000, figures: { ...euer.figures, arbeitszimmer: 186_000 } });
    expect(alt?.text).toContain("Anlage EÜR 2023 (Zeile 63)");
    expect(fehler?.text).toContain("Hebe eine der beiden Buchungen auf");
    // Nur die Pauschale oder nur Belege: nichts zu sperren
    expect(doppelt({ ...euer, jahrespauschale: 126_000, figures: { ...euer.figures, arbeitszimmer: 126_000 } })).toHaveLength(0);
    expect(doppelt({ ...euer, jahrespauschale: 0, figures: { ...euer.figures, arbeitszimmer: 60_000 } })).toHaveLength(0);
  });

  // Entscheidung des Maintainers zu #2391: Belege auf dem Arbeitszimmer und die Jahrespauschale im selben Jahr sperren die
  // Übermittlung. Auch eine Erstattung (Gutschrift über Nebenkosten) ist ein Beleg auf dem Arbeitszimmer: Neben der
  // Pauschale ist sie so wenig abziehbar wie eine Rechnung (Nr. 6b Satz 3 „anstelle der Aufwendungen“), sonst minderte sie
  // still die Pauschale in E6003101. Gerechnet: 1.260,00 € Pauschale − 150,00 € Erstattung = 1.110,00 € in E6003101.
  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)("%s, %s: eine Erstattung auf dem Arbeitszimmer neben der Jahrespauschale sperrt ebenso (#2391)", async (kontenrahmen, versteuerung) => {
    await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
    await year2025();
    const pauschalen = await import("../buchhaltung/pauschalen.ts");
    await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }, TODAY);
    await bookedDocument(41, {
      supplierName: "Stadtwerke",
      documentDate: "2025-06-10",
      category: "arbeitszimmer",
      payment: "privat",
      net: -12_605,
      tax: -2_395,
    });
    const euer = await annual.euerYear(2025);
    expect(euer.jahrespauschale).toBe(126_000);
    expect(euer.figures.arbeitszimmer).toBe(126_000 - 12_605);
    const fehler = euerHinweise.euerIssues(euer).filter((i) => i.tone === "fehler" && /Jahrespauschale/.test(i.text));
    expect(fehler).toHaveLength(1);
    // Die Meldung nennt die Erstattung als solche, nicht als negativen Betrag „aus Belegen“
    expect(fehler[0]?.text).toMatch(
      /^Auf dem Arbeitszimmer liegt eine Erstattung von 126,05\u00a0€ aus Belegen und zusätzlich die Jahrespauschale von 1.260,00\u00a0€\./,
    );
  });

  // Der Hinweis allein reicht nicht: Der Ausschluss muss auch in die Summe und in die Übermittlung gehen.
  // Ohne diesen Test bliebe `euerTotals(figures, ausschluss.betrag)` in annual.ts und der durchgereichte Betrag
  // in annualXml ungeprüft — man könnte beide streichen, ohne dass ein Test rot wird (#2391).
  it("rechnet den monatsgenauen Ausschluss in die Summe und in die Übermittlung (#2391)", async () => {
    await year2025();
    const pauschalen = await import("../buchhaltung/pauschalen.ts");
    const { loadCompany } = await import("../stammdaten/index.ts");
    // Arbeitszimmer Juli bis Dezember = 6 x 105 € = 630 €. Tagespauschale März (10 Tage = 60 €) und
    // September (12 Tage = 72 €). Zusammen fällt nur der September.
    await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: [7, 8, 9, 10, 11, 12] }, TODAY);
    await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2025-03", tage: 10 }, TODAY);
    await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2025-09", tage: 12 }, TODAY);

    const euer = await annual.euerYear(2025);
    expect(euer.tagespauschaleAusschluss).toMatchObject({ betrag: 7_200, monate: [9] });
    expect(euer.figures.tagespauschale).toBe(13_200);
    expect(euer.figures.arbeitszimmer).toBe(63_000);
    // jahrespauschaleBetrag() liest die gebuchten Zeilen und rechnet das Storno heraus. Ohne diesen Wert bliebe die
    // Sperre in euerIssues (data.jahrespauschale > 0 und ein Beleganteil > 0) ungetestet: Die Fälle dort setzen ihn
    // als Literal, und keine Zusicherung las bisher, was die Datenbank liefert.
    expect(euer.jahrespauschale).toBe(63_000);
    // Ein Jahr ohne gebuchte Jahrespauschale trägt 0, nicht den Betrag des Nachbarjahres
    expect((await annual.euerYear(2024)).jahrespauschale).toBe(0);
    // Die Summe der Jahresauswertung ist die Summe mit dem Ausschlussbetrag, nicht die mit dem ganzjährigen Abzug
    expect(euer.ausgaben).toBe(elster.euerTotals(euer.figures, 7_200).ausgaben);
    expect(euer.ausgaben).not.toBe(elster.euerTotals(euer.figures).ausgaben);

    // Und die Übermittlung trägt den verbliebenen März, nicht die gebuchten 132 € und nicht 0
    const { xml } = await annual.annualXml("euer", 2025, { company: await loadCompany(), data: euer }, true, "00000");
    expect(xml).toMatch(/<Tagespauschale_1>\s*<E6006405>60,00<\/E6006405>/);
    expect(xml).toMatch(/<Arbeitszimmer>\s*<Sum>\s*<E6003101>630,00<\/E6003101>/);
  });

  // Entscheidung des Maintainers zu #2391: Belege auf dem Arbeitszimmer und die Tagespauschale im selben Jahr sperren
  // nicht. Nr. 6c Satz 3 schließt die Tagespauschale nur aus, „soweit“ ein Abzug nach Nr. 6b vorgenommen wird; ein Beleg
  // trägt keinen Zeitraum, deshalb nennt Haben die Regel als Hinweis und übermittelt beide Beträge.
  // Von Hand: Beleg 300,00 € netto (Vorsteuer 57,00 €) nach E6003101, Tagespauschale März 10 × 6 € = 60,00 € nach E6006405.
  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)(
    "%s, %s: Belege auf dem Arbeitszimmer neben der Tagespauschale geben nur einen Hinweis und sperren nicht (#2391)",
    async (kontenrahmen, versteuerung) => {
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
      await year2025();
      const pauschalen = await import("../buchhaltung/pauschalen.ts");
      const { loadCompany } = await import("../stammdaten/index.ts");
      await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2025-03", tage: 10 }, TODAY);
      await bookedDocument(42, {
        supplierName: "Stadtwerke",
        documentDate: "2025-03-14",
        category: "arbeitszimmer",
        payment: "privat",
        net: 30_000,
        tax: 5_700,
      });

      const euer = await annual.euerYear(2025);
      expect(euer.figures.arbeitszimmer).toBe(30_000);
      expect(euer.figures.tagespauschale).toBe(6_000);
      expect(euer.jahrespauschale).toBe(0);
      expect(euer.tagespauschaleAusschluss).toEqual({ betrag: 0, monate: [] });
      const company = await loadCompany();
      const issues = euerHinweise.euerIssues(euer).filter((i) => /Arbeitszimmer|Tagespauschale/.test(i.text));
      expect(issues.map((i) => i.tone)).toEqual(["hinweis"]);
      expect(issues[0]?.text).toContain("Prüfe, ob sich die Zeiträume decken");

      const { xml } = await annual.annualXml("euer", 2025, { company, data: euer }, true, "00000");
      expect(xml).toMatch(/<Arbeitszimmer>\s*<Sum>\s*<E6003101>300,00<\/E6003101>/);
      expect(xml).toMatch(/<Tagespauschale_1>\s*<E6006405>60,00<\/E6006405>/);
    },
  );

  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)("Anlage EÜR: Wareneinkauf (Handelsware) in der Zeile Waren, Rohstoffe und Hilfsstoffe (%s, %s)", async (kontenrahmen, versteuerung) => {
    await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
    await bookedDocument(3, {
      supplierName: "Großhandel Süd",
      documentDate: "2025-05-12",
      category: "wareneinkauf",
      payment: "privat",
      net: 25_000,
      tax: 4_750,
    });
    const euer = await annual.euerYear(2025);
    expect(euer.figures).toMatchObject({ waren: 25_000, vorsteuer: 4_750 });
    expect(euer.figures.uebrige).toBeUndefined();
  });

  it.each([
    ["SKR03", "ist", "1840"],
    ["SKR04", "soll", "2250"],
  ] as const)(
    "Spende vom Geschäftskonto: Entnahme, keine Betriebsausgabe, Summe auf Zuwendungen, Spenden (%s, %s)",
    async (kontenrahmen, versteuerung, konto) => {
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
      await bank.importStatement(actor, { bytes: dkbCsv([row("15.12.25", "Ärzte ohne Grenzen e.V.", "Spende", "-150,00")]), filename: "s.csv" }, null);
      const [tx] = await sql`select id from bank_transactions`;
      await bank.allocate(actor, { kind: "spende", transactionId: tx!.id, amount: -15_000 });

      const lines = await sql`select account, debit, credit from journal_lines order by debit`;
      expect(lines.map((l) => [l.account, Number(l.debit), Number(l.credit)])).toEqual([
        [kontenrahmen === "SKR03" ? "1200" : "1800", 0, 15_000],
        [konto, 15_000, 0],
      ]);
      const euer = await annual.euerYear(2025);
      // Keine Ausgabe, keine andere Zeile: nur die Entnahme (Einlagen weist die Anlage stets aus)
      expect(euer.figures).toEqual({ entnahmen: 15_000, einlagen: 0 });
    },
  );

  it("prüft und übermittelt testweise, speichert Werte und XML, sperrt eine zweite Echtübermittlung", async () => {
    await year2025();
    await assets.bookDepreciation(actor, 2025, TODAY);
    const client = new EricGeprueftClient();

    const validated = await annual.submitAnnual(actor, "euer", 2025, client, { kind: "validate", today: TODAY });
    expect(validated.ok).toBe(true);
    await expect(annual.submitAnnual(actor, "euer", 2025, client, { kind: "test", today: TODAY })).rejects.toThrow(/PIN/);
    await expect(annual.submitAnnual(actor, "euer", 2025, client, { kind: "test", pin: "1234", today: TODAY })).rejects.toThrow(/Zertifikat/);
    await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${crypto.encrypt(new Uint8Array([1, 2, 3]))})`;
    const tested = await annual.submitAnnual(actor, "euer", 2025, client, { kind: "test", pin: "1234", today: TODAY });
    expect(tested.ok).toBe(true);
    expect(tested.transferTicket).toMatch(/^fake-/);
    await expect(annual.submitAnnual(actor, "euer", 2025, client, { kind: "send", pin: "1234", herstellerId: "12345", today: TODAY })).rejects.toThrow(
      /Ohne ERiC/,
    );
    await expect(annual.submitAnnual(actor, "euer", 2026, client, { kind: "validate", today: TODAY })).rejects.toThrow(/nach Ablauf/);

    const ust = await annual.submitAnnual(actor, "ust", 2025, client, { kind: "validate", today: TODAY });
    expect(ust.ok).toBe(true);

    const rows = await sql`select form, kind, ok, figures, request_xml from annual_submissions order by created_at`;
    expect(rows.map((r) => [r.form, r.kind, r.ok])).toEqual([
      ["euer", "validate", true],
      ["euer", "test", true],
      ["ust", "validate", true],
    ]);
    const euer = await annual.euerYear(2025);
    expect(rows[0]!.figures.gewinn).toBe(euer.gewinn);
    expect(rows[0]!.request_xml).toContain(`<E6007202>${elster.elsterDecimal(euer.gewinn)}</E6007202>`);
    expect(rows[0]!.request_xml).toContain("<E6007311>Tesla Model Y</E6007311>");
    expect(rows[1]!.request_xml).toContain("<Testmerker>700000004</Testmerker>");
    expect(rows[2]!.request_xml).toContain("<E3003303>9654</E3003303>");

    // Eine erfolgreiche Echtübermittlung (hier direkt eingetragen) sperrt weitere
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml)
      values ('ust', 2025, 'send', true, 0, 'ok', '{}', '', '', '')`;
    const realClient = {
      validate: client.validate.bind(client),
      send: client.send.bind(client),
      fetchPostfach: client.fetchPostfach.bind(client),
    };
    await expect(annual.submitAnnual(actor, "ust", 2025, realClient, { kind: "send", pin: "1234", herstellerId: "12345", today: TODAY })).rejects.toThrow(
      /schon übermittelt/,
    );
    expect((await annual.annualOverview(2025, TODAY)).ust.sent).not.toBeNull();

    // Ein Vermerk außerhalb von Haben sperrt die Echtübermittlung ebenso: beides zugleich wäre eine doppelte Abgabe
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml)
      values ('euer', 2025, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', '{}'::jsonb, '', '', '')`;
    await expect(annual.submitAnnual(actor, "euer", 2025, realClient, { kind: "send", pin: "1234", herstellerId: "12345", today: TODAY })).rejects.toThrow(
      /außerhalb von Haben/,
    );
    await expect(sql`update annual_submissions set ok = false`).rejects.toThrow();
  });

  it("prüft eine IAB-Berichtigung erst nach einer erfolgreichen EÜR-Abgabe", async () => {
    await year2025();
    await assets.bookDepreciation(actor, 2025, TODAY);
    const options = { kind: "validate" as const, today: TODAY, berichtigung: true };
    const client = new EricGeprueftClient();
    await expect(annual.submitAnnual(actor, "euer", 2025, client, options)).rejects.toThrow(/keine übermittelte/i);
    const vorlage = (await annual.euerYear(2025)).figures;
    const { iabErfassen, iabRestZuruecknehmen } = await import("../buchhaltung/iab.ts");
    const abzug = await iabErfassen(actor, { jahr: 2025, art: "neu", betrag: 150_000, kosten: 300_000, gewinn: 100_000, bestandVollstaendig: true });
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml, created_at)
      values ('euer', 2025, 'send', true, 0, 'ok', ${JSON.stringify({ ...vorlage, iabAbzug: abzug.betrag })}, '', '', '', '2099-01-01')`;
    await expect(annual.submitAnnual(actor, "euer", 2025, client, options)).rejects.toThrow(/keine IAB-Werte/i);
    await iabRestZuruecknehmen(actor, abzug.id);
    expect((await annual.submitAnnual(actor, "euer", 2025, client, options)).ok).toBe(true);
    const [berichtigung] = await sql`select figures, corrects_id from annual_submissions where kind = 'validate' order by created_at desc limit 1`;
    expect(berichtigung?.figures.iabAbzug ?? 0).toBe(0);
    expect(berichtigung?.corrects_id).toBeTruthy();
    expect((await annual.annualOverview(2025, TODAY)).euer.iabBerichtigung).toBe(true);
    await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${crypto.encrypt(new Uint8Array([1, 2, 3]))})`;
    const lokalerClient = {
      validate: client.validate.bind(client),
      send: client.send.bind(client),
      fetchPostfach: client.fetchPostfach.bind(client),
    };
    const senden = () =>
      annual.submitAnnual(actor, "euer", 2025, lokalerClient, {
        ...options,
        kind: "send",
        pin: "1234",
        herstellerId: "12345",
      });
    expect((await senden()).ok).toBe(true);
    await expect(senden()).rejects.toThrow(/keine IAB-Werte/i);
    expect((await annual.annualOverview(2025, TODAY)).euer.iabBerichtigung).toBe(false);
    const abgaben = await sql`select id, corrects_id from annual_submissions where kind = 'send' order by corrects_id nulls first`;
    expect(abgaben).toHaveLength(2);
    expect(abgaben[1]?.corrects_id).toBe(abgaben[0]?.id);
    const { erklaerteAbweichungen } = await import("./erklaert-pruefen.ts");
    expect((await erklaerteAbweichungen([2025])).filter((abweichung) => abweichung.form === "euer")).toEqual([]);
  }, 30_000);

  // Haben liefert für die Einkommensteuer nur den Gewinn für Anlage S bzw. G; die Erklärung geht in Mein ELSTER ab (#2739)
  it.each([
    ["SKR03", "ist", "selbstaendig", "S", "E0803202"],
    ["SKR04", "soll", "gewerbe", "G", "E0800302"],
  ] as const)(
    "Gewinn für die Einkommensteuer (%s, %s, %s): Anlage %s mit dem Gewinn der EÜR",
    async (kontenrahmen, versteuerung, einkunftsart, anlage, kennung) => {
      const taxpayer = await import("../stammdaten/taxpayer.ts");
      const mein = await import("./mein-elster.ts");
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}, einkunftsart = ${einkunftsart}`;
      await year2025();
      await assets.bookDepreciation(actor, 2025, TODAY);
      const euer = await annual.euerYear(2025);

      // Ohne Namen findet die Erweiterung die Anlage in Mein ELSTER nicht
      let overview = await annual.annualOverview(2025, TODAY);
      expect(overview.est).toMatchObject({ einkunftsart, taetigkeit: "Softwareentwicklung", gewinn: euer.gewinn });
      expect(overview.est!.issues).toEqual([expect.objectContaining({ tone: "fehler", link: "/einstellungen", bereich: "persoenlich" })]);
      await expect(mein.meinElsterWerte("est", 2025, TODAY)).rejects.toThrow(/Vor- und Nachname fehlen/);

      await taxpayer.saveTaxpayer(actor, { a: { idnr: "86095742719", anrede: "Herrn", vorname: "Max", name: "Muster", geburtsdatum: "1985-04-12" } });
      overview = await annual.annualOverview(2025, TODAY);
      expect(overview.est!.issues).toEqual([]);
      const werte = await mein.meinElsterWerte("est", 2025, TODAY, new Date("2026-10-02T08:00:00Z"));
      expect(werte).toMatchObject({ format: "haben-mein-elster", formular: "est", jahr: 2025, personen: { A: "Max Muster", B: null } });
      // Nur Anlage S bzw. G, in vollen Euro: kein Hauptvordruck, keine Anlage der anderen Einkunftsart
      expect(werte.felder.map((f) => f.kennung)).toEqual(anlage === "S" ? ["E0803101", "E0803202"] : ["E0800301", "E0800302"]);
      expect(werte.felder.find((f) => f.kennung === kennung)).toMatchObject({ wert: String(Math.round(euer.gewinn / 100)), person: "A" });
    },
    30_000,
  );

  it("Gewinn für die Einkommensteuer: ohne Einkunftsart kein Wert für Mein ELSTER", async () => {
    const mein = await import("./mein-elster.ts");
    await sql`update company set einkunftsart = null, taxpayer = ${JSON.stringify({ a: { idnr: "86095742719", anrede: "Herrn", vorname: "Max", name: "Muster", geburtsdatum: "1985-04-12" } })}::jsonb`;
    const overview = await annual.annualOverview(2025, TODAY);
    expect(overview.est!.issues.map(({ text, feld }) => ({ text, feld }))).toEqual([
      { text: "Einkunftsart fehlt; ohne sie weiß Haben nicht, ob der Gewinn in Anlage G oder S gehört.", feld: "einkunftsart" },
    ]);
    await expect(mein.meinElsterWerte("est", 2025, TODAY)).rejects.toThrow(/Einkunftsart fehlt/);
  });

  it("Gewinn für die Einkommensteuer: im laufenden Jahr noch kein Wert für Mein ELSTER", async () => {
    const mein = await import("./mein-elster.ts");
    await sql`update company set einkunftsart = 'selbstaendig', taxpayer = ${JSON.stringify({ a: { idnr: "86095742719", anrede: "Herrn", vorname: "Max", name: "Muster", geburtsdatum: "1985-04-12" } })}::jsonb`;
    const laufend = Number(TODAY.slice(0, 4));
    expect((await annual.annualOverview(laufend, TODAY)).est!.issues.map((i) => i.text)).toContain(
      "Die Erklärung lässt sich erst nach Ablauf des Jahres übermitteln.",
    );
    await expect(mein.meinElsterWerte("est", laufend, TODAY)).rejects.toThrow(/nach Ablauf des Jahres/);
  });

  it("Protokoll einer Übermittlung der Einkommensteuer aus einer früheren Version bleibt abrufbar", async () => {
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml, protocol_pdf)
      values ('est', 2024, 'test', true, 0, 'ok', '{}', '', '', '', ${new Uint8Array([0x25, 0x50, 0x44, 0x46])})`;
    const [row] = await sql`select id from annual_submissions where form = 'est'`;
    expect((await annual.loadAnnualProtocol(row!.id as string))?.filename).toBe("Einkommensteuererklaerung-2024-Protokoll.pdf");
    expect((await annual.annualOverview(2024, TODAY)).history.map((h) => h.form)).toEqual(["est"]);
  });

  it("Werte für Mein ELSTER: dieselben Felder wie im XML, das beim Prüfen über ERiC rausgeht", async () => {
    await year2025();
    await assets.bookDepreciation(actor, 2025, TODAY);
    const mein = await import("./mein-elster.ts");
    const werte = await mein.meinElsterWerte("euer", 2025, TODAY, new Date("2026-10-02T08:00:00Z"));
    await annual.submitAnnual(actor, "euer", 2025, new EricGeprueftClient(), { kind: "validate", today: TODAY });
    const [sent] = await sql`select request_xml from annual_submissions where form = 'euer' order by created_at desc limit 1`;
    expect(werte).toMatchObject({ format: "haben-mein-elster", version: 1, formular: "euer", jahr: 2025, erstellt: "2026-10-02T08:00:00.000Z" });
    expect(werte.felder).toEqual(elster.elsterFelder(sent!.request_xml as string));
    expect(werte.felder.find((f) => f.kennung === "E6000401")?.wert).toMatch(/^\d+,\d{2}$/);
    // Die Hersteller-ID steht nur im Transferkopf und landet nie in Mein ELSTER
    expect(werte.felder.some((f) => f.wert === elster.NUR_AUSLESEN)).toBe(false);
    await expect(mein.meinElsterWerte("euer", 2026, TODAY)).rejects.toThrow(/nach Ablauf/);
  });
});
