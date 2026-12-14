import { ACCOUNTS } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/**
 * Abschlags- und Schlussrechnungen in Fremdwährung (#516): ohne deutsche Umsatzsteuer und als Teilleistung bei
 * Soll-Versteuerung. Eine Anzahlung vor Leistung mit deutscher Umsatzsteuer bleibt gesperrt, weil ihre Steuer erst mit
 * der Zahlung entsteht und mit dem Kurs des Zahlungsmonats umzurechnen ist (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4,
 * § 16 Abs. 6 Satz 1 UStG).
 */
describe.skipIf(!testDatabaseUrl)("Abschlagsrechnungen in Fremdwährung (Postgres)", () => {
  let invoices: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let vat: typeof import("../umsatzsteuer/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let chId: string;

  const line = (unitPrice: number, taxRate: 1900 | 700 | 0 = 1900, quantity = 1000) => ({
    description: "Website für die Filiale Zürich",
    quantity,
    unit: "Std." as string,
    unitPrice,
    taxRate,
  });

  const draft = (overrides = {}) => ({
    contactId: chId,
    issueDate: "2026-10-02",
    serviceFrom: "2026-09-01",
    serviceTo: "2026-09-30",
    paymentTermDays: 14,
    format: "zugferd" as const,
    note: "",
    currency: "CHF",
    exchangeRate: "0,94",
    lines: [line(95_000)],
    ...overrides,
  });

  /** Nicht im Inland steuerbare Leistung an den Schweizer Kunden: keine deutsche Umsatzsteuer */
  const drittland = (overrides = {}) =>
    draft({ taxTreatment: "drittland" as const, exemptionReason: "Nicht im Inland steuerbare Leistung", lines: [line(95_000, 0)], ...overrides });

  async function bankEingang(date: string, amount: number, hash: string): Promise<string> {
    const [existing] = await sql<{ id: string }[]>`select id from bank_accounts where iban = 'DE89370400440532013000'`;
    const accountId =
      existing?.id ??
      (
        await sql<
          { id: string }[]
        >`insert into bank_accounts (name, iban, purpose) values ('Geschäftskonto', 'DE89370400440532013000', 'geschaeft') returning id`
      )[0]!.id;
    const [imp] = await sql<{ id: string }[]>`
      insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${accountId}, ${`${hash}.csv`}, ${hash.padEnd(64, "0")}, 'swan', 1, 0) returning id`;
    const [tx] = await sql<{ id: string }[]>`
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, dedup_hash)
      values (${accountId}, ${imp!.id}, ${date}, ${amount}, 'Zürich Digital AG', ${hash}) returning id`;
    return tx!.id;
  }

  async function saldo(account: string, am?: string): Promise<number> {
    const [row] = await sql<{ amount: number }[]>`
      select coalesce(sum(l.debit - l.credit), 0)::bigint as amount
      from journal_lines l join journal_entries e on e.id = l.entry_id
      where l.account = ${account} ${am ? sql`and e.date = ${am}` : sql``}`;
    return row!.amount;
  }

  async function pruefeAbgleich(...zeitraeume: { year: number; month: number }[]) {
    const { abweichungen, vatAbgleich } = await import("../auswertungen/index.ts");
    for (const zeitraum of zeitraeume) expect(abweichungen((await vatAbgleich(zeitraum)).zeilen)).toEqual([]);
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
  }

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    bank = await import("../bank/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    vat = await import("../umsatzsteuer/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate seals, audit_log, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, exchange_rates, units, company cascade`;
    // Soll-Versteuerung: Nur dort entsteht die Steuer einer Teilleistung mit der Leistung statt mit der Zahlung
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank, versteuerung)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 'soll')`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "10001",
      name: "Zürich Digital AG",
      strasse: "Bahnhofstrasse 1",
      plz: "8001",
      ort: "Zürich",
      land: "CH",
      email: "einkauf@zuerich-digital.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: "zugferd",
    });
    chId = contact.id;
  });

  it("sperrt eine Anzahlung vor Leistung mit deutscher Umsatzsteuer", async () => {
    const abschlag = await invoices.createDraft(actor, draft({ variant: "abschlag" }));
    expect(await invoices.finalizeIssues(abschlag.id)).toContain(
      "Abschlagsrechnungen in Fremdwährung mit deutscher Umsatzsteuer gehen nur als Teilleistung; eine Anzahlung vor Leistung entsteht erst mit der Zahlung, und ihr Kurs steht beim Ausstellen noch nicht fest. Rechne in Euro ab oder teile die Leistung ab",
    );
    await expect(invoices.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand)).rejects.toThrow(/nur als Teilleistung/);
  });

  it("schreibt eine Teilleistung mit deutscher Umsatzsteuer fest", async () => {
    const teilleistung = await invoices.createDraft(actor, draft({ variant: "abschlag", advanceType: "teilleistung" }));
    expect(await invoices.finalizeIssues(teilleistung.id)).toEqual([]);
    const final = await invoices.finalizeInvoice(actor, teilleistung.id, kleinunternehmerStand);
    expect(final).toMatchObject({ variant: "abschlag", advanceType: "teilleistung", currency: "CHF", status: "final" });
    // Steuer in Euro mit dem Kurs des Leistungsmonats, wie bei jeder Rechnung in Fremdwährung
    expect(final.exchangeRate).toBe("0.940000");
    expect(final.tax).toBeGreaterThan(0);
  });

  it("schreibt einen Abschlag ohne deutsche Umsatzsteuer fest und zieht ihn in der Schlussrechnung ab", async () => {
    const abschlag = await invoices.createDraft(actor, drittland({ variant: "abschlag", lines: [line(30_000, 0)] }));
    expect(await invoices.finalizeIssues(abschlag.id)).toEqual([]);
    const finalAbschlag = await invoices.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand);
    expect(finalAbschlag).toMatchObject({ variant: "abschlag", currency: "CHF", tax: 0 });

    const schluss = await invoices.createDraft(actor, drittland({ variant: "schluss", deducts: [finalAbschlag.id] }));
    expect(await invoices.finalizeIssues(schluss.id)).toEqual([]);
    const final = await invoices.finalizeInvoice(actor, schluss.id, kleinunternehmerStand);
    // Die Leistung über 950,00 CHF netto minus 300,00 CHF Abschlag, in der Währung der Rechnung
    expect(final).toMatchObject({ variant: "schluss", currency: "CHF", tax: 0 });
    expect(await invoices.invoiceDocumentTotals(final.id)).toMatchObject({ net: 65_000, tax: 0 });
  });

  it("zieht keine Abschlagsrechnung einer anderen Währung ab", async () => {
    const eur = await invoices.createDraft(actor, drittland({ variant: "abschlag", currency: "EUR", exchangeRate: null, lines: [line(30_000, 0)] }));
    await invoices.finalizeInvoice(actor, eur.id, kleinunternehmerStand);
    await expect(invoices.createDraft(actor, drittland({ variant: "schluss", deducts: [eur.id] }))).rejects.toThrow(/anderen Währung/);
  });

  it("bleibt bei Ist-Versteuerung gesperrt, auch als Teilleistung", async () => {
    await sql`update company set versteuerung = 'ist'`;
    const teilleistung = await invoices.createDraft(actor, draft({ variant: "abschlag", advanceType: "teilleistung" }));
    expect(await invoices.finalizeIssues(teilleistung.id)).toContain(
      "Rechnungen in Fremdwährung mit deutscher Umsatzsteuer gehen nur bei Soll-Versteuerung; bei Ist-Versteuerung in Euro abrechnen",
    );
  });

  it("lässt als Kleinunternehmer den Abschlag in Fremdwährung zu", async () => {
    await sql`update company set kleinunternehmer = true`;
    const abschlag = await invoices.createDraft(actor, draft({ variant: "abschlag", taxTreatment: "kleinunternehmer", lines: [line(95_000, 0)] }));
    expect(await invoices.finalizeIssues(abschlag.id)).toEqual([]);
    expect(await invoices.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand)).toMatchObject({ currency: "CHF", tax: 0 });
  });

  it.each(["SKR03", "SKR04"] as const)(
    "%s: GmbH (deferred) bilanziert bezahlte Fremdwährungs-Anzahlung, löst sie bei der Schlussrechnung mit anderem Kurs auf und bucht Kursdifferenz",
    async (frame) => {
      await sql`update company set rechtsform = 'gmbh', kontenrahmen = ${frame}, versteuerung = 'soll'`;
      const accounts = ACCOUNTS[frame];

      // 1. Anzahlung vor Leistung: 300,00 CHF @ 0,94 = 319,15 € (31.915 Cent), ohne deutsche USt (Drittland)
      const abschlagDraft = await invoices.createDraft(
        actor,
        drittland({
          variant: "abschlag",
          advanceType: "anzahlung",
          issueDate: "2026-10-02",
          serviceFrom: null,
          serviceTo: null,
          exchangeRate: "0,94",
          lines: [line(30_000, 0)],
        }),
      );
      const abschlag = await invoices.finalizeInvoice(actor, abschlagDraft.id, kleinunternehmerStand);
      expect(abschlag).toMatchObject({ advanceAccounting: "deferred", currency: "CHF", gross: 31_915, tax: 0 });
      // Unbezahlte Anforderung bei GmbH erzeugt noch keine Journalbuchung
      expect(await sql`select id from journal_entries`).toEqual([]);

      // 2. Zahlung der Anzahlung am 10.10.2026: 319,15 € über Bank -> Erhaltene Anzahlungen, noch kein Erlös
      const anzahlungTx = await bankEingang("2026-10-10", 31_915, `anzahlung-${frame}`);
      await bank.allocate(actor, { kind: "invoice", transactionId: anzahlungTx, invoiceId: abschlag.id, amount: 31_915 });
      expect(await saldo(accounts.bank)).toBe(31_915);
      expect(await saldo(accounts.forderungen)).toBe(0);
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(-31_915);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(0);

      // 3. Schlussrechnung nach Leistung: 950,00 CHF @ 0,90 abzgl. 300,00 CHF = 650,00 CHF Rest -> 722,22 € (72.222 Cent)
      const schlussDraft = await invoices.createDraft(
        actor,
        drittland({
          variant: "schluss",
          issueDate: "2026-11-15",
          serviceFrom: "2026-11-01",
          serviceTo: "2026-11-15",
          exchangeRate: "0,90",
          deducts: [abschlag.id],
          lines: [line(95_000, 0)],
        }),
      );
      const schluss = await invoices.finalizeInvoice(actor, schlussDraft.id, kleinunternehmerStand);
      expect(schluss).toMatchObject({ advanceAccounting: "deferred", currency: "CHF", net: 72_222, tax: 0, gross: 72_222 });
      expect(await invoices.invoiceDocumentTotals(schluss.id)).toMatchObject({ net: 65_000, tax: 0, gross: 65_000 });

      // Auflösung der erhaltenen Anzahlungen + Schlussrest: Gesamterlös 319,15 € + 722,22 € = 1.041,37 € (104.137 Cent)
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(0);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(-104_137);
      expect(await saldo(accounts.forderungen)).toBe(72_222);

      // UStVA Kz 45: im Anzahlungsmonat Oktober 0, im Leistungsmonat November voller Euro-Erlös (104.137 Cent)
      expect((await vat.computeVatFigures({ year: 2026, month: 10 })).kz45).toBe(0);
      expect((await vat.computeVatFigures({ year: 2026, month: 11 })).kz45).toBe(104_137);

      // 4. Zahlung des Schlussrests mit Bank-Kursdifferenz: 720,00 € Eingang statt 722,22 € -> 2,22 € Kursaufwand
      const schlussTx = await bankEingang("2026-11-20", 72_000, `schluss-${frame}`);
      await bank.allocateWithRest(actor, { transactionId: schlussTx, target: { kind: "invoice", invoiceId: schluss.id }, rest: "kursdifferenz" });
      expect(await saldo(accounts.bank)).toBe(103_915);
      expect(await saldo(accounts.forderungen)).toBe(0);
      expect(await saldo(accounts.kursAufwand)).toBe(222);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(-104_137);
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(0);
      expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
    },
  );

  // Entscheidung in #3064: Die Anzahlung bleibt bei 300 CHF / 0,94 = 319,15 € aus dem November.
  // Die Kursdifferenz entsteht am Zahltag im Dezember, der Erlös erst mit der Leistung im Folgejahr.
  it.each([
    { rechtsform: "gmbh", frame: "SKR03", versteuerung: "soll", eingang: 31_500, kurs: "kursAufwand", differenz: 415 },
    { rechtsform: "gmbh", frame: "SKR04", versteuerung: "ist", eingang: 31_500, kurs: "kursAufwand", differenz: 415 },
    { rechtsform: "gmbh", frame: "SKR04", versteuerung: "soll", eingang: 32_000, kurs: "kursErtrag", differenz: -85 },
    { rechtsform: "ug", frame: "SKR04", versteuerung: "soll", eingang: 31_500, kurs: "kursAufwand", differenz: 415 },
    { rechtsform: "ug", frame: "SKR03", versteuerung: "ist", eingang: 32_000, kurs: "kursErtrag", differenz: -85 },
  ] as const)(
    "$rechtsform, $frame, $versteuerung: $kurs am Zahltag der Anzahlung, Kz 45 erst im Folgejahr",
    async ({ rechtsform, frame, versteuerung, eingang, kurs, differenz }) => {
      await sql`update company set rechtsform = ${rechtsform}, kontenrahmen = ${frame}, versteuerung = ${versteuerung}`;
      const accounts = ACCOUNTS[frame];
      const entwurf = await invoices.createDraft(
        actor,
        drittland({ variant: "abschlag", advanceType: "anzahlung", issueDate: "2025-11-25", serviceFrom: null, serviceTo: null, lines: [line(30_000, 0)] }),
      );
      const anzahlung = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
      expect(anzahlung).toMatchObject({ advanceAccounting: "deferred", gross: 31_915 });
      const umsatz = await bankEingang("2025-12-16", eingang, `anzahlung-kurs-${frame}-${versteuerung}`);
      await bank.allocateWithRest(actor, { transactionId: umsatz, target: { kind: "invoice", invoiceId: anzahlung.id }, rest: "kursdifferenz" });
      expect(await saldo(accounts.bank)).toBe(eingang);
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(-31_915);
      expect(await saldo(accounts[kurs], "2025-12-16")).toBe(differenz);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(0);
      expect(await saldo(accounts.forderungen)).toBe(0);

      const schluss = await invoices.createDraft(
        actor,
        drittland({ variant: "schluss", issueDate: "2026-01-20", serviceFrom: "2026-01-20", serviceTo: null, exchangeRate: "0,90", deducts: [anzahlung.id] }),
      );
      expect(await invoices.finalizeInvoice(actor, schluss.id, kleinunternehmerStand)).toMatchObject({ advanceAccounting: "deferred", gross: 72_222 });
      expect(await saldo(accounts.erhalteneAnzahlungen)).toBe(0);
      expect(await saldo(accounts.erloeseSonder.drittland)).toBe(-104_137);
      expect(await saldo(accounts[kurs])).toBe(differenz);
      expect((await vat.computeVatFigures({ year: 2025, month: 11 })).kz45).toBe(0);
      expect((await vat.computeVatFigures({ year: 2025, month: 12 })).kz45).toBe(0);
      expect((await vat.computeVatFigures({ year: 2026, month: 1 })).kz45).toBe(104_137);
      await pruefeAbgleich({ year: 2025, month: 11 }, { year: 2025, month: 12 }, { year: 2026, month: 1 });
      // Auch nach der Schlussrechnung muss der Stichtagsabgleich die im Dezember bilanzierte Anzahlung ausweisen.
      const { abgleichJahr, abweichungen } = await import("../auswertungen/index.ts");
      expect(abweichungen((await abgleichJahr(2025, "2026-01-31")).zeilen)).toEqual([]);
      expect(await invoices.advanceReceivablesAt("2025-12-31")).toMatchObject({ requests: 0, netAdvances: 31_915 });
      expect(await invoices.advanceReceivablesAt("2026-01-31")).toMatchObject({ receivables: 72_222, netAdvances: 0 });
    },
  );

  /** Ohne deutsche Umsatzsteuer, ohne Vorsteuerabzug (Kz 48): Heilbehandlung nach § 4 Nr. 14 Buchst. a UStG */
  const befreiung = {
    ausfuhr: { taxTreatment: "ausfuhr" as const, exemptionReason: "Ausfuhrlieferung nach § 4 Nr. 1 Buchst. a UStG" },
    steuerfrei: {
      taxTreatment: "steuerfrei" as const,
      exemptionReason: "Steuerfreie Heilbehandlung nach § 4 Nr. 14 Buchst. a UStG.",
      taxDetails: { exemption: { number: "14", letter: "a" }, ancillary: null, foreignPlace: null, assetDisposal: false },
    },
  };

  /**
   * Anzahlung 300 CHF zu 0,94 = 319,15 €, im Oktober bezahlt (weicht der Eingang ab, mit Kursdifferenz), dann
   * Schlussrechnung 950 CHF zu 0,90 mit Rest 722,22 € im November
   */
  async function steuerfreieKette(frame: "SKR03" | "SKR04", versteuerung: "soll" | "ist", art: keyof typeof befreiung, eingang: number) {
    await sql`update company set kontenrahmen = ${frame}, versteuerung = ${versteuerung}`;
    const beleg = (overrides = {}) => draft({ ...befreiung[art], lines: [line(95_000, 0)], ...overrides });
    const entwurf = await invoices.createDraft(
      actor,
      beleg({ variant: "abschlag", advanceType: "anzahlung", issueDate: "2026-09-25", serviceFrom: null, serviceTo: null, lines: [line(30_000, 0)] }),
    );
    const anzahlung = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    const umsatz = await bankEingang("2026-10-16", eingang, `${art}-${frame}-${versteuerung}-${eingang}`);
    if (eingang === anzahlung.gross) await bank.allocate(actor, { kind: "invoice", transactionId: umsatz, invoiceId: anzahlung.id, amount: eingang });
    else await bank.allocateWithRest(actor, { transactionId: umsatz, target: { kind: "invoice", invoiceId: anzahlung.id }, rest: "kursdifferenz" });
    const schluss = await invoices.createDraft(
      actor,
      beleg({ variant: "schluss", issueDate: "2026-11-20", serviceFrom: "2026-11-20", serviceTo: null, exchangeRate: "0,90", deducts: [anzahlung.id] }),
    );
    return invoices.finalizeInvoice(actor, schluss.id, kleinunternehmerStand);
  }

  // Anzahlung und Rest stehen im Monat der Leistung mit ihrem Euro-Betrag in Kz 43 bzw. 48: 319,15 € + 722,22 € =
  // 1.041,37 €, wie die Erlöse im Journal, nicht 300,00 € für die Anzahlung in Belegwährung.
  it.each([
    ["SKR03", "soll", "ausfuhr", "kz43", 31_915, "einzelunternehmen"],
    ["SKR04", "ist", "ausfuhr", "kz43", 31_915, "einzelunternehmen"],
    ["SKR03", "ist", "steuerfrei", "kz48", 31_915, "einzelunternehmen"],
    ["SKR04", "soll", "steuerfrei", "kz48", 31_500, "einzelunternehmen"],
    ["SKR03", "soll", "ausfuhr", "kz43", 31_500, "ug"],
    ["SKR04", "ist", "steuerfrei", "kz48", 31_500, "gmbh"],
  ] as const)("%s, %s, %s: %s entspricht den Euro-Erlösen im Journal (%i Cent, %s)", async (frame, versteuerung, art, kz, eingang, rechtsform) => {
    await sql`update company set rechtsform = ${rechtsform}`;
    expect(await steuerfreieKette(frame, versteuerung, art, eingang)).toMatchObject({ gross: 72_222 });
    expect(await saldo(ACCOUNTS[frame].erloeseSonder[art])).toBe(-104_137);
    expect((await vat.computeVatFigures({ year: 2026, month: 9 }))[kz]).toBe(0);
    expect((await vat.computeVatFigures({ year: 2026, month: 10 }))[kz]).toBe(0);
    expect((await vat.computeVatFigures({ year: 2026, month: 11 }))[kz]).toBe(104_137);
    await pruefeAbgleich({ year: 2026, month: 9 }, { year: 2026, month: 10 }, { year: 2026, month: 11 });
  });

  // Storno der Schlussrechnung im Dezember: Die bezahlte Anzahlung bleibt bis zur Rückzahlung gemeldet
  // (UStAE 17.1 Abs. 2 Satz 3), es mindert nur der unbezahlte Rest von 722,22 €, wie bei denselben Beträgen in Euro.
  // Eine Kursdifferenz auf die Anzahlung (Eingang 315,00 € statt 319,15 €) mindert das Entgelt nicht (§ 16 Abs. 6 UStG).
  it.each([
    ["SKR03", "soll", 31_915],
    ["SKR04", "ist", 31_915],
    ["SKR03", "soll", 31_500],
    ["SKR04", "ist", 31_500],
    ["SKR04", "soll", 32_000],
  ] as const)(
    "%s, %s, Eingang %i: Storno einer Ausfuhr-Schlussrechnung in Fremdwährung mindert Kz 43 nur um den Rest",
    async (frame, versteuerung, eingang) => {
      const schluss = await steuerfreieKette(frame, versteuerung, "ausfuhr", eingang);
      expect((await vat.computeVatFigures({ year: 2026, month: 11 })).kz43).toBe(104_137);
      await invoices.cancelInvoice(actor, schluss.id, "2026-12-03");
      expect((await vat.computeVatFigures({ year: 2026, month: 12 })).kz43).toBe(-72_222);
      await pruefeAbgleich({ year: 2026, month: 10 }, { year: 2026, month: 11 }, { year: 2026, month: 12 });
    },
  );

  // Auch das bis zur Rückzahlung gehaltene Entgelt ist in Euro begrenzt. Von 1.041,37 € sind mit der
  // Anzahlung (319,15 €) und der Teilzahlung (720,00 €) noch 2,22 € offen (UStAE 17.1 Abs. 2 Satz 3).
  it.each([
    ["SKR03", "soll"],
    ["SKR04", "ist"],
  ] as const)("%s, %s: Storno nach Teilzahlung auf den Schlussrest mindert Kz 43 nur um 2,22 €", async (frame, versteuerung) => {
    const schluss = await steuerfreieKette(frame, versteuerung, "ausfuhr", 31_500);
    const umsatz = await bankEingang("2026-11-25", 72_000, "teilzahlung-schluss");
    await bank.allocate(actor, { kind: "invoice", transactionId: umsatz, invoiceId: schluss.id, amount: 72_000 });
    await invoices.cancelInvoice(actor, schluss.id, "2026-12-03");
    expect((await vat.computeVatFigures({ year: 2026, month: 12 })).kz43).toBe(-222);
    await pruefeAbgleich({ year: 2026, month: 11 }, { year: 2026, month: 12 });
  });
});
