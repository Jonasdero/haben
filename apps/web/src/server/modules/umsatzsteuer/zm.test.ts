import type { ElsterClient } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { beimSendenBeendet } from "../elster/test-abbruch.ts";
import { klaeren } from "../finanzamt/test-klaeren.ts";
import { EricGeprueftClient } from "../../test-eric.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/** Zusammenfassende Meldung (§ 18a UStG): Zeilen aus den Rechnungen, Vorprüfung, Übermittlung, Berichtigung, Sperre, Fristen */
describe.skipIf(!testDatabaseUrl)("Zusammenfassende Meldung (Postgres)", () => {
  let zm: typeof import("./zm.ts");
  let figures: typeof import("./vat-figures.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let bank: typeof import("../bank/index.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let crypto: typeof import("../../crypto.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const q3 = { year: 2026, month: 43 };
  const q4 = { year: 2026, month: 44 };

  let abgleich: typeof import("../auswertungen/abgleich.ts");

  beforeAll(async () => {
    // Abgeschaltet ist die Vorprüfung wie vor der Bestätigung beim BZSt (#1385); die prüft zm-bestaetigung.test.ts
    process.env.HABEN_EVATR = "off";
    sql = await setupTestDb();
    zm = await import("./zm.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    figures = await import("./vat-figures.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    bank = await import("../bank/index.ts");
    fristen = await import("../finanzamt/fristen.ts");
    crypto = await import("../../crypto.ts");
  }, 30_000);

  afterAll(async () => {
    delete process.env.HABEN_EVATR;
    await sql?.end();
  });

  async function setCompany(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", ustId = "DE136695976") {
    await leeren(sql)`truncate seals, audit_log, zm_submissions, vat_return_submissions, vat_returns, elster_certificates,
      write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts,
      company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              ${ustId}, 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen})`;
    await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${crypto.encrypt(Buffer.from("pfx"))})`;
  }

  const kunden = new Map<string, string>();
  async function kunde(name: string, land: string, ustId: string) {
    const known = kunden.get(`${name}-${ustId}`);
    if (known) return known;
    const contact = await contacts.createContact(actor, {
      kundennummer: "",
      name,
      strasse: "Ring 1",
      // Eine deutsche PLZ hat fünf Ziffern (#914)
      plz: land === "DE" ? "10115" : "1010",
      ort: "Wien",
      land,
      email: "a@b.example",
      ustId,
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    kunden.set(`${name}-${ustId}`, contact.id);
    return contact.id;
  }

  async function rechnung(
    issueDate: string,
    net: number,
    options: {
      name?: string;
      land?: string;
      ustId?: string;
      serviceFrom?: string;
      serviceTo?: string;
      treatment?: "reverse_charge" | "regulaer" | "ig_lieferung" | "drittland";
    } = {},
  ) {
    const { name = "Alpenblick GmbH", land = "AT", ustId = "ATU12345678", treatment = "reverse_charge" } = options;
    const draft = await invoices.createDraft(actor, {
      contactId: await kunde(name, land, ustId),
      issueDate,
      serviceFrom: options.serviceFrom ?? null,
      serviceTo: options.serviceTo ?? null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      taxTreatment: treatment,
      exemptionReason: "",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Psch." as const, unitPrice: net, taxRate: treatment === "regulaer" ? 1900 : 0 }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  /**
   * Vor #1433 ließ sich eine Rechnung mit Reverse Charge mit jeder USt-IdNr. festschreiben. So eine nachstellen: mit gültiger
   * Nummer festschreiben, dann die alte am festgeschriebenen Kunden setzen (am Festschreibe-Trigger vorbei)
   */
  async function festgeschriebenVor1433(invoiceId: string, ustId: string) {
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update invoices set buyer = jsonb_set(buyer, '{ustId}', to_jsonb(${ustId}::text)) where id = ${invoiceId}`;
    });
  }

  /** Wie ERiC: kein simulierter Client, damit die Echtübermittlung durchgeht; jedes XML geht durch das echte Plugin, wenn da */
  let lastXml = "";
  const liveClient = (): ElsterClient => {
    const fake = new EricGeprueftClient();
    return {
      validate: (xml) => {
        lastXml = xml;
        return fake.validate(xml);
      },
      send: (xml, ...rest) => {
        lastXml = xml;
        return fake.send(xml, ...rest);
      },
      fetchPostfach: (...args) => fake.fetchPostfach(...args),
    };
  };
  const senden = (period = q3) => zm.submitZm(actor, liveClient(), { kind: "send", period, pin: "1234", herstellerId: "12345" });

  it.each([
    ["SKR03", "soll"],
    ["SKR03", "ist"],
    ["SKR04", "soll"],
    ["SKR04", "ist"],
  ] as const)(
    "%s, %s: summiert EU-Dienstleistungen je USt-IdNr. wie Kz 21",
    async (kontenrahmen, versteuerung) => {
      await setCompany(kontenrahmen, versteuerung);
      kunden.clear();
      await rechnung("2026-07-10", 100_050);
      await rechnung("2026-09-30", 200_000);
      await rechnung("2026-08-01", 70_000, { name: "Lumière SARL", land: "FR", ustId: "fr 12 345678901" });
      await rechnung("2026-08-15", 50_000, { name: "Inlandskunde GmbH", land: "DE", ustId: "", treatment: "regulaer" });
      await rechnung("2026-10-01", 999_900);

      const overview = await zm.zmOverview(q3);
      expect(overview.zeilen).toEqual([
        { ustId: "ATU12345678", art: "S", betrag: 300_050 },
        { ustId: "FR12345678901", art: "S", betrag: 70_000 },
      ]);
      expect(overview.naechste).toEqual({ berichtigt: false, zeilen: overview.zeilen });
      expect(overview.frist).toBe("2026-10-26");
      expect((await figures.computeVatFigures(q3)).kz21).toBe(370_050);
      expect(overview.issues).toEqual([expect.objectContaining({ tone: "info", text: expect.stringContaining("Kz 21") })]);

      const result = await zm.submitZm(actor, liveClient(), { kind: "validate", herstellerId: "12345", period: q3 });
      expect(result.ok, result.message).toBe(true);
      expect(lastXml).toContain(`<zeile umsatzart="S"><knre>ATU12345678</knre><betrag>3000</betrag></zeile>`);
      expect(lastXml).toContain(`<zeile umsatzart="S"><knre>FR12345678901</knre><betrag>700</betrag></zeile>`);
      expect(lastXml).toContain("<mzr><quart>3</quart><jahr>2026</jahr></mzr>");
    },
    60_000,
  );

  it.each(["soll", "ist"] as const)(
    "%s: Leistungsmonat, Lieferfrist und Rechnungsmonat in Voranmeldung und ZM",
    async (modus) => {
      await setCompany(modus === "soll" ? "SKR03" : "SKR04", modus);
      kunden.clear();
      // Lieferung im März, Rechnung erst im Oktober. Für April und Q2 gibt es keinen anderen Beleg.
      const lieferung = await rechnung("2026-10-12", 40_000, { treatment: "ig_lieferung", serviceFrom: "2026-02-25", serviceTo: "2026-03-03" });
      await rechnung("2026-10-13", 21_000, { serviceFrom: "2026-03-20" });
      await rechnung("2026-10-14", 45_000, { treatment: "drittland", land: "CH", ustId: "", serviceFrom: "2026-03-20" });

      expect(await figures.computeVatFigures({ year: 2026, month: 3 })).toMatchObject({ kz21: 21_000, kz41: 0, kz45: 0 });
      expect(await figures.computeVatFigures({ year: 2026, month: 4 })).toMatchObject({ kz21: 0, kz41: 40_000, kz45: 0 });
      expect(await figures.computeVatFigures({ year: 2026, month: 10 })).toMatchObject({ kz21: 0, kz41: 0, kz45: 45_000 });
      expect(await sql`select date::text from journal_entries where source_id = ${lieferung.id}`).toEqual([{ date: "2026-04-30" }]);
      expect((await zm.zmOverview({ year: 2026, month: 41 })).zeilen).toEqual([{ ustId: "ATU12345678", art: "S", betrag: 21_000 }]);
      expect((await zm.zmOverview({ year: 2026, month: 42 })).zeilen).toEqual([{ ustId: "ATU12345678", art: "L", betrag: 40_000 }]);
      expect((await zm.zmZeitraeume()).map((q) => q.month)).toEqual([41, 42]);
    },
    60_000,
  );

  it("eine geklärte Übermittlung meldet die gesendeten Zeilen; was danach dazukam, geht als Berichtigung (#2941)", async () => {
    await setCompany("SKR03", "soll");
    kunden.clear();
    await rechnung("2026-07-10", 100_000);
    const options = { kind: "send" as const, period: q3, pin: "1", herstellerId: "12345" };
    const { id } = await beimSendenBeendet(sql, (client) => zm.submitZm(actor, client, options));
    await rechnung("2026-08-10", 50_000);
    await expect(senden()).rejects.toThrow(/\(Zusammenfassende Meldung 3\. Quartal 2026\) angekommen ist, ist unklar/);
    await klaeren(id, "angekommen");
    expect(await zm.zmOverview(q3)).toMatchObject({
      sent: true,
      naechste: { berichtigt: true, zeilen: [{ ustId: "ATU12345678", art: "S", betrag: 150_000 }] },
    });
    const [gemeldet] = await zm.zmSubmissions(q3);
    expect(gemeldet).toMatchObject({ berichtigt: false, zeilen: [{ ustId: "ATU12345678", art: "S", betrag: 100_000 }] });
  }, 60_000);

  it("Storno vor der vereinbarten Lieferung meldet in keinem Quartal eine Lieferung", async () => {
    await setCompany("SKR03", "soll");
    kunden.clear();
    const beleg = await rechnung("2026-02-13", 40_000, { treatment: "ig_lieferung", serviceFrom: "2026-04-20" });
    await invoices.cancelInvoice(actor, beleg.id, "2026-03-05");
    expect((await figures.computeVatFigures({ year: 2026, month: 41 })).kz41).toBe(0);
    expect((await zm.zmOverview({ year: 2026, month: 41 })).zeilen).toEqual([]);
    expect((await figures.computeVatFigures({ year: 2026, month: 42 })).kz41).toBe(0);
    expect((await zm.zmOverview({ year: 2026, month: 42 })).zeilen).toEqual([]);
  });

  it.each([
    ["2026-03-05", "SKR03", "soll", 40_000, 0],
    ["2026-07-05", "SKR04", "ist", 39_200, 800],
  ] as const)("Skonto auf eine Vorausrechnung und seine Aufhebung am %s (%s/%s)", async (aufhebung, rahmen, modus, q2, q3) => {
    await setCompany(rahmen, modus);
    kunden.clear();
    const beleg = await rechnung("2026-02-13", 40_000, { treatment: "ig_lieferung", serviceFrom: "2026-04-20" });
    await bank.createCashInvoiceEntry(actor, { invoiceId: beleg.id, date: "2026-02-20", amount: 39_200, skonto: true, restBetrag: 800 }, "2026-02-20");
    expect((await figures.computeVatFigures({ year: 2026, month: 41 })).kz41).toBe(0);
    expect((await zm.zmOverview({ year: 2026, month: 41 })).zeilen).toEqual([]);
    expect((await figures.computeVatFigures({ year: 2026, month: 42 })).kz41).toBe(39_200);
    expect((await zm.zmOverview({ year: 2026, month: 42 })).zeilen).toEqual([{ ustId: "ATU12345678", art: "L", betrag: 39_200 }]);
    const [bar] = await sql`select id from cash_entries where invoice_id = ${beleg.id}`;
    await bank.reverseCashEntry(actor, bar!.id, aufhebung);
    expect((await figures.computeVatFigures({ year: 2026, month: 41 })).kz41).toBe(0);
    expect((await figures.computeVatFigures({ year: 2026, month: 42 })).kz41).toBe(q2);
    expect((await zm.zmOverview({ year: 2026, month: 42 })).zeilen).toEqual([{ ustId: "ATU12345678", art: "L", betrag: q2 }]);
    expect((await figures.computeVatFigures({ year: 2026, month: 43 })).kz41).toBe(q3);
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
  });

  it("vor dem Update festgeschriebene Lieferung mit Leistungsdatum behält ihr Rechnungsquartal", async () => {
    await setCompany("SKR03", "soll");
    kunden.clear();
    const alt = await rechnung("2026-10-12", 40_000, { treatment: "ig_lieferung" });
    // Altstand nach #694: Leistungstag gespeichert, Journalbuchung im Oktober, kein eingefrorener Meldetag.
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update invoices set service_from = '2026-03-03', service_date = '2026-03-03', ig_delivery_report_date = null where id = ${alt.id}`;
    });
    expect((await figures.computeVatFigures({ year: 2026, month: 4 })).kz41).toBe(0);
    expect((await figures.computeVatFigures({ year: 2026, month: 10 })).kz41).toBe(40_000);
    expect((await zm.zmOverview(q4)).zeilen).toEqual([{ ustId: "ATU12345678", art: "L", betrag: 40_000 }]);
    expect(await zm.zmZeitraeume()).toEqual([{ ...q4, sent: false }]);
  });

  it.each([
    ["SKR03", "soll"],
    ["SKR04", "ist"],
  ] as const)("Prüfung %s/%s: Lieferung im November, Rechnung im Februar zählt zum Dezember; Storno danach im eigenen Monat", async (rahmen, modus) => {
    await setCompany(rahmen, modus);
    kunden.clear();
    // § 18b Satz 2 UStG: Lieferung 20.11.2026, Frist endet 31.12.2026; Rechnung erst am 10.02.2027
    const beleg = await rechnung("2027-02-10", 50_000, { treatment: "ig_lieferung", serviceFrom: "2026-11-20" });
    expect((await figures.computeVatFigures({ year: 2026, month: 12 })).kz41).toBe(50_000);
    expect((await figures.computeVatFigures({ year: 2027, month: 2 })).kz41).toBe(0);
    expect((await zm.zmOverview(q4)).zeilen).toEqual([{ ustId: "ATU12345678", art: "L", betrag: 50_000 }]);
    // § 18b Satz 4 mit § 17 UStG: das Storno nach der Lieferung mindert im Monat seiner Ausstellung
    await invoices.cancelInvoice(actor, beleg.id, "2027-03-02");
    expect((await figures.computeVatFigures({ year: 2026, month: 12 })).kz41).toBe(50_000);
    expect((await figures.computeVatFigures({ year: 2027, month: 3 })).kz41).toBe(-50_000);
    expect((await zm.zmOverview({ year: 2027, month: 41 })).zeilen).toEqual([{ ustId: "ATU12345678", art: "L", betrag: -50_000 }]);
    // Vorausrechnung über den Jahreswechsel: Rechnung 15.12.2026, Lieferung 20.01.2027
    await rechnung("2026-12-15", 30_000, { treatment: "ig_lieferung", serviceFrom: "2027-01-20" });
    expect((await figures.computeVatFigures({ year: 2026, month: 12 })).kz41).toBe(50_000);
    expect((await figures.computeVatFigures({ year: 2027, month: 1 })).kz41).toBe(30_000);
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
  });

  it("Storno und Gutschrift mindern im Quartal, in dem sie ausgestellt sind; Skonto im Quartal der Ausbuchung", async () => {
    await setCompany("SKR03", "soll");
    kunden.clear();
    const a = await rechnung("2026-09-10", 400_000);
    const b = await rechnung("2026-09-11", 100_000, { name: "Lumière SARL", land: "FR", ustId: "FR12345678901" });
    await invoices.cancelInvoice(actor, a.id, "2026-10-05");
    // 1,00 EUR vorab: seit #2037 ist eine Korrektur über den vollen, unbezahlten Betrag ein Storno. Die Gutschrift muss
    // hier voll sein, sonst mindert sie die ZM-Zeile nicht auf null.
    await bank.createCashInvoiceEntry(actor, { invoiceId: b.id, date: "2026-09-20", amount: 100 }, "2026-09-20");
    const korrektur = await invoices.createCorrection(actor, b.id, "2026-10-06");
    await invoices.finalizeInvoice(actor, korrektur.id, kleinunternehmerStand);
    await rechnung("2026-11-02", 500_000, { name: "Nordlicht AB", land: "SE", ustId: "SE123456789001" });
    const c = await rechnung("2026-10-20", 100_000, { name: "Nordlicht AB", land: "SE", ustId: "SE123456789001" });
    await bank.writeOff(actor, { kind: "skonto", invoiceId: c.id, date: "2026-11-03", amount: 2_000 });

    expect((await zm.zmOverview(q3)).zeilen).toEqual([
      { ustId: "ATU12345678", art: "S", betrag: 400_000 },
      { ustId: "FR12345678901", art: "S", betrag: 100_000 },
    ]);
    expect((await zm.zmOverview(q4)).zeilen).toEqual([
      { ustId: "ATU12345678", art: "S", betrag: -400_000 },
      { ustId: "FR12345678901", art: "S", betrag: -100_000 },
      { ustId: "SE123456789001", art: "S", betrag: 598_000 },
    ]);
    // Wie Kz 21 der Voranmeldung
    expect((await figures.computeVatFigures(q4)).kz21).toBe(-400_000 - 100_000 + 598_000);
    const check = await zm.submitZm(actor, liveClient(), { kind: "validate", herstellerId: "12345", period: q4 });
    expect(check.ok, check.message).toBe(true);
    expect(lastXml).toContain("<betrag>-4000</betrag>");
  }, 60_000);

  it("Echtübermittlung sperrt die Meldung; Änderungen gehen als Berichtigung mit den geänderten Zeilen", async () => {
    await setCompany("SKR04", "ist");
    kunden.clear();
    await rechnung("2026-07-10", 100_000);
    await rechnung("2026-08-10", 50_000, { name: "Lumière SARL", land: "FR", ustId: "FR12345678901" });
    expect((await fristen.listFristen("2026-10-01")).find((f) => f.id === "zm-2026-Q3")).toMatchObject({
      art: "zm",
      datum: "2026-10-26",
      status: "offen",
      link: "/umsatzsteuer/zm/2026-Q3",
    });

    const [vorher] = await sql`select count(*)::int as n from audit_log where table_name = 'zm_submissions'`;
    const sent = await senden();
    expect(sent.ok, sent.message).toBe(true);
    expect(lastXml).toContain(`meldeart="10"`);
    expect(lastXml).not.toContain("<Testmerker>");
    expect((await fristen.listFristen("2026-10-01")).find((f) => f.id === "zm-2026-Q3")?.status).toBe("erledigt");
    const overview = await zm.zmOverview(q3);
    expect(overview).toMatchObject({ sent: true, naechste: { berichtigt: true, zeilen: [] } });
    expect(overview.gemeldet).toEqual(overview.zeilen);
    await expect(senden()).rejects.toThrow("nichts zu berichtigen");

    // Gesendete Meldungen bleiben unverändert (nur anhängen)
    await expect(sql`update zm_submissions set zeilen = '[]'`).rejects.toThrow();
    await expect(sql`delete from zm_submissions`).rejects.toThrow();

    // Eine später ausgestellte Rechnung mit Datum im Quartal: Berichtigung nur mit der geänderten Zeile
    await rechnung("2026-09-20", 25_000, { name: "Lumière SARL", land: "FR", ustId: "FR12345678901" });
    expect((await zm.zmOverview(q3)).naechste).toEqual({ berichtigt: true, zeilen: [{ ustId: "FR12345678901", art: "S", betrag: 75_000 }] });
    const berichtigt = await senden();
    expect(berichtigt.ok, berichtigt.message).toBe(true);
    expect(lastXml).toContain(`meldeart="11"`);
    expect(lastXml).not.toContain("ATU12345678");
    const nachher = await zm.zmOverview(q3);
    expect(nachher.gemeldet).toEqual(nachher.zeilen);
    expect(nachher.naechste.zeilen).toEqual([]);

    const history = await zm.zmSubmissions(q3);
    expect(history.map((h) => [h.kind, h.berichtigt, h.ok, h.zeilen.length])).toEqual([
      ["send", true, true, 1],
      ["send", false, true, 2],
    ]);
    const audit = await sql`select count(*)::int as n from audit_log where table_name = 'zm_submissions'`;
    expect(audit[0]!.n - vorher!.n).toBe(2);
  }, 60_000);

  it("Vorprüfung: eigene USt-IdNr., USt-IdNr. der Kunden und Abgleich mit Kz 21", async () => {
    await setCompany("SKR03", "soll", "DE123456789");
    kunden.clear();
    await festgeschriebenVor1433((await rechnung("2026-07-10", 100_000, { name: "Bergwerk AG", land: "CH" })).id, "CH123456789");
    const issues = (await zm.zmOverview(q3)).issues;
    expect(issues.filter((i) => i.tone === "error").map((i) => i.text)).toEqual([
      expect.stringContaining("DE123456789 ist ungültig"),
      expect.stringContaining("CH123456789: kein Länderkennzeichen"),
    ]);
    await expect(zm.submitZm(actor, liveClient(), { kind: "validate", herstellerId: "12345", period: q3 })).rejects.toThrow("ungültig");
    expect(await zm.zmSubmissions(q3)).toEqual([]);

    await setCompany("SKR03", "soll");
    kunden.clear();
    await rechnung("2026-07-10", 100_000);
    await rechnung("2026-08-10", 50_050);
    // Monatliche Voranmeldungen: Juli und August gesendet, September fehlt noch
    const sentReturn = (month: number, kz21: number) =>
      sql`insert into vat_returns (year, month, kz21, kz83, status, source, sent_at, locked_at) values (2026, ${month}, ${kz21}, 0, 'sent', 'manuell', now(), now())`;
    await sentReturn(7, 100_000);
    await sentReturn(8, 50_000);
    expect((await zm.zmOverview(q3)).kz21).toBeNull();
    await sentReturn(9, 0);
    const passend = await zm.zmOverview(q3);
    expect(passend.kz21).toBe(150_000);
    expect(passend.issues).toEqual([]);
    // Eine Voranmeldung ohne die Leistung: Abweichung
    await sql`insert into vat_returns (year, month, kz21, kz83, status, source, sent_at, locked_at) values (2026, 8, 0, 0, 'sent', 'manuell', now() + interval '1 minute', now())`;
    expect((await zm.zmOverview(q3)).issues).toEqual([expect.objectContaining({ tone: "warn", text: expect.stringContaining("weicht von Kz 21") })]);
  }, 60_000);

  it("eine im selben Quartal stornierte Rechnung ohne gültige USt-IdNr. sperrt die Meldung nicht", async () => {
    await setCompany("SKR03", "soll");
    kunden.clear();
    // Vor #1433 versehentlich mit britischer USt-IdNr. festgeschrieben, im selben Quartal storniert: nichts davon ist zu melden,
    // und die festgeschriebene Rechnung lässt sich nicht mehr ändern
    const falsch = await rechnung("2026-07-10", 100_000, { name: "London Ltd", land: "GB" });
    await festgeschriebenVor1433(falsch.id, "GB123456789");
    await invoices.cancelInvoice(actor, falsch.id, "2026-07-11");
    await rechnung("2026-07-12", 100_000);
    const overview = await zm.zmOverview(q3);
    expect(overview.zeilen).toEqual([{ ustId: "ATU12345678", art: "S", betrag: 100_000 }]);
    expect(overview.issues.filter((i) => i.tone === "error")).toEqual([]);
    const result = await zm.submitZm(actor, liveClient(), { kind: "validate", herstellerId: "12345", period: q3 });
    expect(result.ok, result.message).toBe(true);
  }, 60_000);

  // #1433: Was die Meldung sperren würde oder dem Aufbau des Landes widerspricht, fällt schon beim Festschreiben auf, solange
  // sich die Nummer noch berichtigen lässt (§ 14a Abs. 1 Satz 3 UStG, Art S in der ZM)
  it("Reverse Charge: das Festschreiben sperrt eine USt-IdNr. im falschen Aufbau, ohne EU-Kennzeichen oder aus Nordirland", async () => {
    await setCompany("SKR04", "ist");
    kunden.clear();
    const gesperrt = [
      { land: "AT", ustId: "ATU1234", text: "ATU1234: eine USt-IdNr. aus Österreich hat nach AT ein U und acht Ziffern" },
      { land: "CH", ustId: "CHE-123.456.789 MWST", text: "CHE123456789MWST: kein Länderkennzeichen eines anderen EU-Mitgliedstaats" },
      { land: "GB", ustId: "XI123456789", text: "XI123456789: nordirische USt-IdNr. nur bei Lieferungen, nicht bei sonstigen Leistungen" },
    ];
    for (const { land, ustId, text } of gesperrt) {
      // Stand von vor der Prüfung: eine alte Nummer im falschen Aufbau bleibt gespeichert (#914)
      const name = `Kunde ${land}`;
      const contactId = await kunde(name, land, "");
      await sql`update contacts set ust_id = ${ustId} where id = ${contactId}`;
      kunden.set(`${name}-${ustId}`, contactId);
      await expect(rechnung("2026-07-10", 100_000, { name, land, ustId })).rejects.toThrow(`Noch nicht bereit: ${text}.`);
    }
    expect(await sql`select 1 from invoices where status <> 'draft'`).toHaveLength(0);
    await rechnung("2026-07-10", 100_000, { ustId: "ATU12345678" });
    expect((await zm.zmOverview(q3)).zeilen).toEqual([{ ustId: "ATU12345678", art: "S", betrag: 100_000 }]);
  }, 60_000);

  // Storno und Korrektur übernehmen den Kunden der Rechnung (finalizeDraft: corrects.buyer) und lassen sich an der Nummer nicht
  // berichtigen; sonst bliebe eine vor #1433 festgeschriebene Leistung in Kz 21 und in der ZM stehen
  it.each(["Storno", "Korrektur"] as const)(
    "Reverse Charge: %s einer vor #1433 mit CHE… festgeschriebenen Rechnung geht",
    async (weg) => {
      await setCompany("SKR03", "soll");
      kunden.clear();
      const alt = await rechnung("2026-07-10", 100_000, { name: "Bergwerk AG", land: "CH" });
      await festgeschriebenVor1433(alt.id, "CHE123456789MWST");
      // 1,00 EUR vorab, nur im Korrektur-Zweig: seit #2037 ist eine Korrektur über den vollen, unbezahlten Betrag ein
      // Storno. Die Gutschrift muss hier voll sein, damit die Zeile aus Kz 21 und der ZM verschwindet.
      if (weg === "Korrektur") await bank.createCashInvoiceEntry(actor, { invoiceId: alt.id, date: "2026-07-15", amount: 100 }, "2026-07-15");
      const gutschrift =
        weg === "Storno"
          ? await invoices.cancelInvoice(actor, alt.id, "2026-07-20")
          : await invoices.finalizeInvoice(actor, (await invoices.createCorrection(actor, alt.id, "2026-07-20")).id, kleinunternehmerStand);
      expect(gutschrift.buyer?.ustId).toBe("CHE123456789MWST");
      expect((await zm.zmOverview(q3)).zeilen).toEqual([]);
    },
    60_000,
  );

  it("ein Quartal, dessen Umsätze sich im Quartal aufheben, hat keine offene Frist", async () => {
    await setCompany("SKR03", "soll");
    kunden.clear();
    const a = await rechnung("2026-07-10", 100_000);
    await invoices.cancelInvoice(actor, a.id, "2026-07-11");
    expect((await zm.zmOverview(q3)).zeilen).toEqual([]);
    expect((await fristen.listFristen("2026-12-01")).filter((f) => f.art === "zm" && f.status === "offen")).toEqual([]);
  }, 60_000);

  it("nur Quartale mit Leistungen ins EU-Ausland stehen im Fristenkalender", async () => {
    await setCompany("SKR03", "soll");
    kunden.clear();
    await rechnung("2026-04-10", 50_000, { name: "Inlandskunde GmbH", land: "DE", ustId: "", treatment: "regulaer" });
    await rechnung("2026-08-10", 50_000);
    expect(await zm.zmZeitraeume()).toEqual([{ year: 2026, month: 43, sent: false }]);
    const ids = (await fristen.listFristen("2026-07-01")).filter((f) => f.art === "zm").map((f) => f.id);
    expect(ids).toEqual(["zm-2026-Q3"]);
  }, 60_000);

  // Die ZM rechnet aus den Rechnungen, Kz 21 und 41 aus dem Journal. Ohne Gegenprobe aus den Nebenbüchern prüft der Abgleich
  // die gesendete ZM gegen Kz 21 bzw. 41 des Quartals (Vorschlag von Dudeplayz in #1144): Eine falsche ZM macht eine
  // innergemeinschaftliche Lieferung steuerpflichtig (§ 18a, § 18b UStG; Anleitung zur Voranmeldung 2026, Zeile 19). Kz 41
  // und 21 melden auch bei Ist nach Rechnung (§ 18b Satz 1 und 2 UStG), die Rechnungen bleiben hier unbezahlt.
  for (const kontenrahmen of ["SKR03", "SKR04"] as const)
    for (const versteuerung of ["ist", "soll"] as const)
      it(`gesendete ZM gegen Kz 21 und 41 aus dem Journal (${kontenrahmen}, ${versteuerung})`, async () => {
        await setCompany(kontenrahmen, versteuerung);
        kunden.clear();
        await rechnung("2026-07-10", 300_000);
        await rechnung("2026-08-12", 500_000, { name: "Lumière SARL", land: "FR", ustId: "FR12345678901", treatment: "ig_lieferung" });
        const zeilen = (await zm.zmOverview(q3)).zeilen;
        const melden = async (berichtigt: boolean, z: unknown) =>
          sql`insert into zm_submissions (year, month, berichtigt, zeilen, kind, ok, code, message, request_xml, response_xml, server_response_xml)
            values (2026, 43, ${berichtigt}, ${JSON.stringify(z)}::jsonb, 'send', true, 0, 'ok', '', '', '')`;
        await melden(false, zeilen);
        const zmZeilen = async () => (await abgleich.abgleichJahr(2026, "2026-12-31")).zeilen.filter((z) => z.posten.startsWith("Gesendete ZM"));
        expect(await zmZeilen()).toEqual([]);
        // Berichtigung, die eine Lieferung mit 200 € weniger meldet
        await melden(true, [{ ustId: "FR12345678901", art: "L", betrag: 300_000 }]);
        expect(await zmZeilen()).toEqual([
          {
            bereich: "ustva",
            zeitraum: "2026-Q3",
            posten: "Gesendete ZM, innergemeinschaftliche Lieferungen gegen Kz 41",
            journal: 500_000,
            quelle: 300_000,
            gegen: "laut ZM",
            // Stabiler Schlüssel des Postens (#1229): Quartal und Art
            schluessel: "zm:2026-Q3:L",
          },
        ]);
        // Vor dem Senden der Voranmeldung für September (das Quartal ist dann vollständig) warnt die Vorprüfung
        const issues = abgleich.abgleichIssues(await abgleich.vatAbgleich({ year: 2026, month: 9 }));
        expect(issues).toContainEqual(
          expect.objectContaining({ tone: "warn", text: expect.stringContaining("Gesendete ZM, innergemeinschaftliche Lieferungen gegen Kz 41") }),
        );
      }, 60_000);
});
