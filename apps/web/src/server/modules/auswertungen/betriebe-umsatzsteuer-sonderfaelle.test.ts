import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { tamper } from "./test-anhaengbar.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

/*
 * Umsatzsteuer je Betrieb (#484), Sonderfälle: Kz 50, Kz 43 und 48 nach dem Leistungstag, Sondervorauszahlung. Erwartete Werte von Hand aus den Beträgen, nicht aus dem Bericht.
 */

describe.skipIf(!testDatabaseUrl)("Umsatzsteuer je Betrieb, Sonderfälle (Postgres, #484)", () => {
  let bericht: typeof import("./betriebe-umsatzsteuer.ts").betriebeUmsatzsteuer;
  let standardzeitraum: typeof import("./betriebe-umsatzsteuer.ts").betriebeUstStandardzeitraum;
  let figures: typeof import("../umsatzsteuer/index.ts");
  let bank: typeof import("../bank/index.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let sql: postgres.Sql;
  const actor = "betriebe-ust-sonder";
  let lauf = 0;
  let pv: string;
  let lehre: string;
  let kost: Record<"PV" | "LEHRE", string>;

  beforeAll(async () => {
    sql = await setupTestDb();
    bericht = (await import("./betriebe-umsatzsteuer.ts")).betriebeUmsatzsteuer;
    standardzeitraum = (await import("./betriebe-umsatzsteuer.ts")).betriebeUstStandardzeitraum;
    figures = await import("../umsatzsteuer/index.ts");
    bank = await import("../bank/index.ts");
    invoices = await import("../rechnungen/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kr: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    await leeren(sql)`truncate vat_extensions, vat_frequencies, vat_return_submissions, vat_returns, write_offs, allocations, cash_entries, bank_transactions,
      bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoice_taxes, invoices, invoice_number_counters, contact_versions,
      contacts, cost_centers, betriebe, company cascade`;
    await sql`insert into company (id, name, rechtsform, mehrere_betriebe, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, kontenrahmen, versteuerung)
      values (1, 'Testfirma', 'einzelunternehmen', true, 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '0941 1', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', ${kr}, ${versteuerung})`;
    const betrieb = async (name: string, einkunftsart: string, isFallback: boolean) =>
      (
        await sql<
          { id: string }[]
        >`insert into betriebe (name, einkunftsart, is_fallback, created_by) values (${name}, ${einkunftsart}, ${isFallback}, 'test') returning id`
      )[0]!.id;
    pv = await betrieb("Photovoltaik", "gewerbe", true);
    lehre = await betrieb("Lehrtätigkeit", "selbstaendig", false);
    const kostenstelle = async (code: string, betriebId: string) =>
      (
        await sql<
          { id: string }[]
        >`insert into cost_centers (dimension, code, name, betrieb_id, created_by) values ('kost1', ${code}, ${code}, ${betriebId}, 'test') returning id`
      )[0]!.id;
    kost = { PV: await kostenstelle("PV1", pv), LEHRE: await kostenstelle("LEHRE", lehre) };
  }

  async function rechnung(datum: string, lines: { preis: number; satz: number; kost: "PV" | "LEHRE" | null }[], extra: Record<string, unknown> = {}) {
    const kontakt = await stammdaten.createContact(actor, {
      kundennummer: "",
      name: `Kunde ${++lauf}`,
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "rechnung@kunde.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const draft = await invoices.createDraft(actor, {
      contactId: kontakt.id,
      issueDate: datum,
      serviceFrom: datum,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: lines.map((l) => ({
        description: `Leistung ${l.satz}`,
        quantity: 1000,
        unit: "Psch.",
        unitPrice: l.preis,
        taxRate: l.satz,
        kost1Id: l.kost ? kost[l.kost] : undefined,
      })),
      ...extra,
    } as never);
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  async function zahlung(datum: string, betrag: number, invoiceId: string) {
    const euro = (betrag / 100).toFixed(2).replace(".", ",");
    const [jahr, monat, tag] = datum.split("-");
    const zweck = `Zahlung ${++lauf}`;
    const csv =
      `"Girokonto";"DE89 3704 0044 0532 0130 00"\n\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `"${tag}.${monat}.${jahr!.slice(2)}";"${tag}.${monat}.${jahr!.slice(2)}";"Gebucht";"Kunde";"Testfirma";"${zweck}";"Eingang";"DE02100100100006820101";"${euro}";"";"";""\n`;
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: `sonder-${lauf}.csv` }, null);
    const id = (await sql`select id from bank_transactions where purpose = ${zweck}`)[0]!.id as string;
    await bank.allocate(actor, { kind: "invoice", transactionId: id, invoiceId, amount: betrag });
  }

  const gruppe = async (period: { year: number; month: number }, id: string) => {
    const daten = await bericht(period);
    if (!daten) throw new Error("Bericht fehlt");
    return daten.gruppen.find((g) => g.gruppe === id)!.kennzahlen;
  };

  // Gegenprobe zu vat-journal.ts:606: Die Korrektur von Kz 50 (Wiedereingang aus einem früheren Zeitraum) gehört in die
  // Gruppe der Gegenbuchung. Bisher prüft das kein Test je Gruppe.
  it("Soll: Aufhebung eines Forderungsausfalls aus dem Vormonat (Lehre) mindert Kz 50 eines neuen Ausfalls (Photovoltaik) nicht, je Betrieb", async () => {
    await firma("SKR03", "soll");
    // Ohne Leistungstag wie in forderungsausfall-kz50.test.ts (mit Leistungstag fehlt Kz 50 schon insgesamt, siehe Bericht)
    const alt = await rechnung("2026-09-02", [{ preis: 100_000, satz: 1900, kost: "LEHRE" }], { serviceFrom: null });
    const neu = await rechnung("2026-09-03", [{ preis: 50_000, satz: 1900, kost: "PV" }], { serviceFrom: null });
    await bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: alt.id, date: "2026-10-05" });
    await bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: neu.id, date: "2026-11-10" });
    const [w] = await bank.listWriteOffs({ invoiceId: alt.id });
    await bank.reverseWriteOff(actor, w!.id, "2026-11-12");
    const nov = { year: 2026, month: 11 };
    // Lehre: Wiedereingang 1.000 € erhöht Kz 81, Kz 50 bleibt leer; Photovoltaik: Ausfall 500 € mindert Kz 81, Kz 50 = 500 €
    expect(await gruppe(nov, lehre)).toMatchObject({ kz81: 100_000, tax81: 19_000, kz50: 0 });
    expect(await gruppe(nov, pv)).toMatchObject({ kz81: -50_000, tax81: -9_500, kz50: 50_000 });
    expect((await figures.computeVatFigures(nov)).kz50).toBe(50_000);
  }, 60_000);

  // Die Erlösschmälerung des Skonto trägt keine KOST1, nur seine Steuerzeilen: Die Bemessungsgrundlage folgt ihnen je Betrieb
  it("Soll: Skonto auf eine Rechnung mit Photovoltaik und Lehre mindert Kz 81 und Umsatzsteuer je Betrieb, nichts bei Ohne KOST1", async () => {
    await firma("SKR03", "soll");
    // Ohne Leistungstag wie beim Forderungsausfall unten
    const r = await rechnung(
      "2026-09-02",
      [
        { preis: 60_000, satz: 1900, kost: "PV" },
        { preis: 40_000, satz: 1900, kost: "LEHRE" },
      ],
      { serviceFrom: null },
    );
    await zahlung("2026-10-05", 107_100, r.id);
    await bank.writeOff(actor, { kind: "skonto", invoiceId: r.id, date: "2026-10-06" });
    const okt = { year: 2026, month: 10 };
    // 10 % Skonto: 100,00 € Bemessungsgrundlage und 19,00 € Steuer, im Verhältnis 60 : 40
    expect(await gruppe(okt, pv)).toMatchObject({ kz81: -6_000, tax81: -1_140 });
    expect(await gruppe(okt, lehre)).toMatchObject({ kz81: -4_000, tax81: -760 });
    const daten = (await bericht(okt))!;
    expect(daten.gruppen.find((g) => g.gruppe === "ohneKost1")?.kennzahlen.kz81 ?? 0).toBe(0);
    expect(daten.gesamt.kennzahlen).toMatchObject({ kz81: -10_000, tax81: -1_900 });
    expect((await figures.computeVatFigures(okt)).kz81).toBe(-10_000);
  }, 60_000);

  // Gegenläufige Positionen: Die Gutschriftposition der Lehre hat eine Steuer mit umgekehrtem Vorzeichen, ihre Bemessung folgt ihr.
  // Die Position ohne KOST1 braucht die Buchung, weil DATEV Forderung und Erlöse mit zwei KOST1 nicht in einen Satz teilen kann.
  it("Soll: Skonto auf eine Rechnung mit Position Photovoltaik, Gutschriftposition Lehre und einer ohne KOST1: Bemessung je Betrieb mit dem Vorzeichen ihrer Steuer", async () => {
    await firma("SKR03", "soll");
    const r = await rechnung(
      "2026-09-02",
      [
        { preis: 100_000, satz: 1900, kost: "PV" },
        { preis: -20_000, satz: 1900, kost: "LEHRE" },
        { preis: 40_000, satz: 1900, kost: null },
      ],
      { serviceFrom: null },
    );
    // Brutto 1.428,00 €; bezahlt 1.285,20 €, Skonto 142,80 €: 120,00 € Bemessungsgrundlage, 22,80 € Steuer, im Verhältnis 19,00 : −3,80 : 7,60
    await zahlung("2026-10-05", 128_520, r.id);
    await bank.writeOff(actor, { kind: "skonto", invoiceId: r.id, date: "2026-10-06" });
    const okt = { year: 2026, month: 10 };
    // Photovoltaik: 100,00 € und 19,00 € weniger; Lehre: 20,00 € und 3,80 € mehr (Bemessung mit dem Vorzeichen ihrer Steuer)
    expect(await gruppe(okt, pv)).toMatchObject({ kz81: -10_000, tax81: -1_900 });
    expect(await gruppe(okt, lehre)).toMatchObject({ kz81: 2_000, tax81: 380 });
    const daten = (await bericht(okt))!;
    expect(daten.gruppen.find((g) => g.gruppe === "ohneKost1")!.kennzahlen).toMatchObject({ kz81: -4_000, tax81: -760 });
    expect(daten.gesamt.kennzahlen).toMatchObject({ kz81: -12_000, tax81: -2_280 });
    expect((await figures.computeVatFigures(okt)).kz81).toBe(-12_000);
  }, 60_000);

  // Ohne Steuerzeile (steuerfrei, 0 %) bleibt dem Skonto nur die Erlösschmälerung ohne KOST1: Seine Bemessung teilt nach den
  // Erlösen der Rechnung je KOST1, wie die Steuerzeilen es bei steuerpflichtigen Umsätzen tun (invoiceWriteOffPosting).
  // Von Hand: 1.000 € zu 600 € Lehre und 400 € Photovoltaik, 900 € bezahlt, Skonto 100 €: Lehre −60 €, Photovoltaik −40 €.
  it.each([
    ["Soll", "SKR03", "steuerfrei", "kz48"],
    ["Soll", "SKR04", "steuerfrei", "kz48"],
    ["Ist", "SKR03", "steuerfrei", "kz48"],
    ["Soll", "SKR03", "regulaer", "kz87"],
    ["Soll", "SKR04", "regulaer", "kz87"],
    ["Ist", "SKR04", "regulaer", "kz87"],
  ] as const)(
    "%s (%s): Skonto auf eine Rechnung mit Lehre und Photovoltaik ohne Steuerzeile (%s): %s im Monat des Skonto je Betrieb, nichts bei Ohne KOST1",
    async (versteuerung, kr, behandlung, kz) => {
      await firma(kr, versteuerung === "Soll" ? "soll" : "ist");
      const r = await rechnung(
        "2026-09-02",
        [
          { preis: 60_000, satz: 0, kost: "LEHRE" },
          { preis: 40_000, satz: 0, kost: "PV" },
        ],
        behandlung === "steuerfrei" ? { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" } : {},
      );
      await zahlung("2026-10-05", 90_000, r.id);
      await bank.writeOff(actor, { kind: "skonto", invoiceId: r.id, date: "2026-10-06" });
      const okt = { year: 2026, month: 10 };
      const daten = (await bericht(okt))!;
      // Bei Ist zählt Kz 48 im Monat der Leistung, im Oktober nur der Skonto; Kz 87 zählt bei Ist mit der Zahlung (900 € abzüglich Skonto)
      const erwartet = kz === "kz48" ? [-4_000, -6_000, 0] : versteuerung === "Soll" ? [-4_000, -6_000, 0] : [36_000, 54_000, 0];
      expect(daten.gruppen.map((g) => g.kennzahlen[kz])).toEqual(erwartet);
      expect(daten.gesamt.kennzahlen[kz]).toBe((await figures.computeVatFigures(okt))[kz]);
      expect(daten.rest).toBeNull();
    },
    60_000,
  );

  // Eine Zahlung ohne KOST1 an ihren Zeilen (vor #484 gebucht): Im Monat der Zahlung trägt keine Gruppe Kz 48, im Monat der
  // Leistung steht sie je Betrieb nach den Erlösen der Rechnung
  it("Ist: steuerfreie Rechnung Lehre und Photovoltaik, Zahlung ohne KOST1 an den Journalzeilen: Kz 48 im Zahlungsmonat in keiner Gruppe, im Leistungsmonat je Betrieb", async () => {
    await firma("SKR03", "ist");
    const r = await rechnung(
      "2026-09-02",
      [
        { preis: 60_000, satz: 0, kost: "LEHRE" },
        { preis: 40_000, satz: 0, kost: "PV" },
      ],
      { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
    );
    await zahlung("2026-10-05", 100_000, r.id);
    await sql.begin((tx) =>
      tamper(tx, () => tx`update journal_lines set kost1 = null where entry_id in (select id from journal_entries where source_type = 'allocation')`),
    );
    const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => g.kennzahlen.kz48);
    expect(await kz48(9)).toEqual([40_000, 60_000, 0]);
    expect(await kz48(10)).toEqual([0, 0, 0]);
    expect((await bericht({ year: 2026, month: 10 }))!.rest).toBeNull();
  }, 60_000);

  // Die Regel gilt nur, wenn die Bemessungsseite ganz ohne KOST1 ist (Skonto, Ausfall); eine Position ohne KOST1 bleibt bei Ohne KOST1
  it("Soll: Rechnung mit einer Position ohne KOST1 trägt deren Bemessung und Steuer allein bei Ohne KOST1", async () => {
    await firma("SKR03", "soll");
    await rechnung(
      "2026-09-02",
      [
        { preis: 60_000, satz: 1900, kost: "PV" },
        { preis: 40_000, satz: 1900, kost: null },
      ],
      { serviceFrom: null },
    );
    const sep = { year: 2026, month: 9 };
    const daten = (await bericht(sep))!;
    expect(daten.gruppen.find((g) => g.gruppe === "ohneKost1")!.kennzahlen).toMatchObject({ kz81: 40_000, tax81: 7_600 });
    expect(await gruppe(sep, pv)).toMatchObject({ kz81: 60_000, tax81: 11_400 });
  }, 60_000);

  // Kz 48 nach dem Leistungstag (#1312): Bei Ist meldet die Voranmeldung den steuerfreien Umsatz im Monat der Leistung,
  // im Monat der Zahlung nicht. Eine Gruppe darf im Monat der Zahlung keine Kz 48 tragen, „Ohne KOST1“ keine negative.
  it("Ist: steuerfreier Umsatz (§ 4 Nr. 14) der Lehre, Leistung im September, bezahlt im Oktober: im Oktober in keiner Gruppe Kz 48", async () => {
    await firma("SKR04", "ist");
    const r = await rechnung("2026-09-10", [{ preis: 80_000, satz: 0, kost: "LEHRE" }], {
      taxTreatment: "steuerfrei",
      exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
    });
    await zahlung("2026-10-06", 80_000, r.id);
    const okt = { year: 2026, month: 10 };
    expect((await figures.computeVatFigures(okt)).kz48).toBe(0);
    const daten = (await bericht(okt))!;
    expect(daten.gruppen.map((g) => [g.name, g.kennzahlen.kz48])).toEqual([
      ["Photovoltaik", 0],
      ["Lehrtätigkeit", 0],
      ["Ohne KOST1", 0],
    ]);
    expect(daten.rest).toBeNull();
  }, 60_000);

  it("Ist: derselbe Umsatz steht im September (Monat der Leistung) bei der Lehre, nach den Erlösen ihrer KOST1, nicht im Rest", async () => {
    await firma("SKR04", "ist");
    const r = await rechnung("2026-09-10", [{ preis: 80_000, satz: 0, kost: "LEHRE" }], {
      taxTreatment: "steuerfrei",
      exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
    });
    await zahlung("2026-10-06", 80_000, r.id);
    const sep = (await bericht({ year: 2026, month: 9 }))!;
    expect((await figures.computeVatFigures({ year: 2026, month: 9 })).kz48).toBe(80_000);
    // Das Journal bucht bei Ist erst mit der Zahlung; die Rechnung nach dem Leistungstag kommt aus den Rechnungen, geteilt nach ihrer KOST1
    expect(sep.gruppen.map((g) => [g.name, g.kennzahlen.kz48])).toEqual([
      ["Photovoltaik", 0],
      ["Lehrtätigkeit", 80_000],
      ["Ohne KOST1", 0],
    ]);
    expect(sep.rest).toBeNull();
  }, 60_000);

  it("Ist: steuerfreie Rechnung mit Positionen auf zwei KOST1 und einer ohne: Kz 48 im Leistungsmonat geteilt nach den Erlösen, Summe wie die Voranmeldung", async () => {
    await firma("SKR04", "ist");
    const r = await rechnung(
      "2026-09-10",
      [
        { preis: 60_000, satz: 0, kost: "PV" },
        { preis: 30_000, satz: 0, kost: "LEHRE" },
        { preis: 10_000, satz: 0, kost: null },
      ],
      { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
    );
    await zahlung("2026-10-06", 100_000, r.id);
    const sep = (await bericht({ year: 2026, month: 9 }))!;
    expect(sep.gruppen.map((g) => [g.name, g.kennzahlen.kz48])).toEqual([
      ["Photovoltaik", 60_000],
      ["Lehrtätigkeit", 30_000],
      ["Ohne KOST1", 10_000],
    ]);
    expect(sep.gesamt.kennzahlen.kz48).toBe(100_000);
    const okt = (await bericht({ year: 2026, month: 10 }))!;
    expect(okt.gruppen.map((g) => g.kennzahlen.kz48)).toEqual([0, 0, 0]);
  }, 60_000);

  // Kz 48 im Monat der Leistung ist der ganze Umsatz der Rechnung je KOST1. Eine spätere Korrektur der PV-Position mit
  // Verrechnung (#877) mindert ihn im Monat der Korrektur bei der Photovoltaik; der September bleibt, wie er war.
  // Erwartet von Hand: September Photovoltaik 200 €, Lehre 800 €; Oktober Photovoltaik −200 €, Lehre 0 €.
  it.each(["SKR03", "SKR04"] as const)(
    "Ist (%s): steuerfreie Rechnung Lehre und Photovoltaik, Korrektur der PV-Position mit Verrechnung im Oktober: Kz 48 im September bleibt je Betrieb",
    async (kr) => {
      await firma(kr, "ist");
      const r = await rechnung(
        "2026-09-10",
        [
          { preis: 80_000, satz: 0, kost: "LEHRE" },
          { preis: 20_000, satz: 0, kost: "PV" },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
      );
      const zeilen = await sql<{ id: string; kost1_id: string | null }[]>`select id, kost1_id from invoice_lines where invoice_id = ${r.id}`;
      const korrektur = await invoices.createCorrection(actor, r.id, "2026-10-02", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.PV)!.id],
      });
      await invoices.finalizeInvoice(actor, korrektur.id, kleinunternehmerStand);
      const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
      const vorher = [
        ["Photovoltaik", 20_000],
        ["Lehrtätigkeit", 80_000],
        ["Ohne KOST1", 0],
      ];
      expect(await kz48(9)).toEqual(vorher);
      await invoices.settleInvoices(actor, { invoiceId: r.id, counterInvoiceId: korrektur.id, amount: 20_000, date: "2026-10-05", note: "Gutschrift" });
      await zahlung("2026-10-20", 80_000, r.id);
      expect((await figures.computeVatFigures({ year: 2026, month: 9 })).kz48).toBe(100_000);
      expect(await kz48(9)).toEqual(vorher);
      expect(await kz48(10)).toEqual([
        ["Photovoltaik", -20_000],
        ["Lehrtätigkeit", 0],
        ["Ohne KOST1", 0],
      ]);
    },
    60_000,
  );

  // Die Anzahlung trägt keine KOST1, die Schlussrechnung schon: Die Leistung steht im Monat der Leistung bei der Lehre, die Gruppen ergeben je Monat die Voranmeldung
  it.each(["ist", "soll"] as const)(
    "%s: Anzahlung ohne KOST1, Schlussrechnung der Lehre: Kz 48 im Leistungsmonat bei der Lehre, nie negativ bei Ohne KOST1",
    async (versteuerung) => {
      await firma("SKR04", versteuerung);
      const anzahlung = await rechnung("2026-09-05", [{ preis: 20_000, satz: 0, kost: null }], {
        taxTreatment: "steuerfrei",
        exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
        serviceFrom: null,
        variant: "abschlag",
        advanceType: "anzahlung",
      });
      await zahlung("2026-09-10", 20_000, anzahlung.id);
      const schluss = await rechnung("2026-11-02", [{ preis: 100_000, satz: 0, kost: "LEHRE" }], {
        taxTreatment: "steuerfrei",
        exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
        serviceFrom: "2026-10-01",
        serviceTo: "2026-10-31",
        variant: "schluss",
        deducts: [anzahlung.id],
        contactId: anzahlung.contactId,
      });
      await zahlung("2026-11-16", 80_000, schluss.id);
      let summeLehre = 0;
      for (const month of [9, 10, 11]) {
        const period = { year: 2026, month };
        const daten = (await bericht(period))!;
        const figuresKz48 = (await figures.computeVatFigures(period)).kz48;
        const kz48 = daten.gruppen.map((g) => g.kennzahlen.kz48);
        expect(
          kz48.reduce((a, b) => a + b, 0),
          `Monat ${month}`,
        ).toBe(figuresKz48);
        expect(Math.min(...kz48), `Monat ${month}`).toBeGreaterThanOrEqual(0);
        summeLehre += daten.gruppen.find((g) => g.gruppe === lehre)!.kennzahlen.kz48;
      }
      // Über die drei Monate steht die ganze Leistung bei der Lehre
      expect(summeLehre).toBe(100_000);
      expect((await gruppe({ year: 2026, month: 10 }, lehre)).kz48).toBe(100_000);
    },
    60_000,
  );

  it("Soll: steuerfreie Anzahlung (§ 4 Nr. 14) im September zählt in keiner Gruppe und nicht negativ im Rest", async () => {
    await firma("SKR03", "soll");
    // Eine Anzahlung trägt keine KOST1 (rechnungs-kostenstellen.ts), die der Schlussrechnung gilt für sie selbst
    await rechnung("2026-09-05", [{ preis: 80_000, satz: 0, kost: null }], {
      taxTreatment: "steuerfrei",
      exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
      serviceFrom: null,
      variant: "abschlag",
      advanceType: "anzahlung",
    });
    const sep = { year: 2026, month: 9 };
    expect((await figures.computeVatFigures(sep)).kz48).toBe(0);
    const daten = (await bericht(sep))!;
    expect(daten.gruppen.map((g) => [g.name, g.kennzahlen.kz48])).toEqual([
      ["Photovoltaik", 0],
      ["Lehrtätigkeit", 0],
      ["Ohne KOST1", 0],
    ]);
    expect(daten.rest).toBeNull();
  }, 60_000);

  // Gegenprobe zu vat-journal.ts (zahlungOhneAnzahlung): Die Zahlung einer steuerfreien Anzahlung trägt bei Soll eine
  // Bemessungsgrundlage im Steuerplan; sie fällt mit dem Anzahlungsanteil schon heraus und darf nicht zweimal abgezogen werden.
  it("Soll: bezahlte steuerfreie Anzahlung (§ 4 Nr. 14) im September: in keiner Gruppe Kz 48 und kein Rest", async () => {
    await firma("SKR03", "soll");
    const anzahlung = await rechnung("2026-09-05", [{ preis: 80_000, satz: 0, kost: null }], {
      taxTreatment: "steuerfrei",
      exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
      serviceFrom: null,
      variant: "abschlag",
      advanceType: "anzahlung",
    });
    await zahlung("2026-09-20", 80_000, anzahlung.id);
    const sep = { year: 2026, month: 9 };
    expect((await figures.computeVatFigures(sep)).kz48).toBe(0);
    const daten = (await bericht(sep))!;
    expect(daten.gruppen.map((g) => [g.name, g.kennzahlen.kz48])).toEqual([
      ["Photovoltaik", 0],
      ["Lehrtätigkeit", 0],
      ["Ohne KOST1", 0],
    ]);
    expect(daten.rest).toBeNull();
  }, 60_000);

  it("Standardzeitraum ohne Angabe: bei vierteljährlicher Abgabe das letzte Quartal, bei monatlicher der Vormonat", async () => {
    await firma("SKR03", "soll");
    const heute = { year: 2026, month: 11 };
    expect(await standardzeitraum(2026, heute)).toEqual({ year: 2026, month: 10 });
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'test', true)`;
      await tx`insert into vat_frequencies (year, from_month, frequency) values (2026, 1, 'vierteljaehrlich')`;
    });
    expect(await standardzeitraum(2026, heute)).toEqual({ year: 2026, month: 43 });
    expect(await standardzeitraum(2025, heute)).toEqual({ year: 2025, month: 12 });
  }, 60_000);

  // Kz 39 (§ 48 Abs. 4 UStDV): in der letzten Voranmeldung des Jahres; bisher ohne Test
  it("Dezember mit Sondervorauszahlung: Kz 39 als eigene Zeile, Kz 83 = Zahllast + Rundung − Sondervorauszahlung", async () => {
    await firma("SKR03", "soll");
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'test', true)`;
      await tx`insert into vat_frequencies (year, from_month, frequency) values (2026, 1, 'monatlich')`;
      await tx`insert into vat_extensions (year, active, sondervorauszahlung) values (2026, true, 123400)`;
    });
    // 1.000,50 € zu 19 %: Steuer 190,10 €; Kz 81 in vollen Euro 1.000 €, Steuer daraus 190,00 €
    await rechnung("2026-12-03", [{ preis: 100_050, satz: 1900, kost: "PV" }]);
    const daten = (await bericht({ year: 2026, month: 12 }))!;
    expect(daten.gesamt.zahllast).toBe(19_010);
    expect(daten.kz83).toMatchObject({ rundung: -10, sondervorauszahlung: -123_400, voranmeldung: 19_000 - 123_400 });
    // Im November keine Sondervorauszahlung
    expect((await bericht({ year: 2026, month: 11 }))!.kz83.sondervorauszahlung).toBe(0);
  }, 60_000);

  // Wechsel von Ist (2025) zu Soll (2026): Die Leistung des Ist-Jahres steht in Kz 48 im Dezember 2025; die Zahlung im
  // Soll-Jahr meldet sie nicht noch einmal (steuerfrei-ist.test.ts). Im Monat der Zahlung trägt keine Gruppe Kz 48.
  it("Wechsel Ist → Soll: Zahlung im Februar 2026 auf eine steuerfreie Leistung der Lehre vom Dezember 2025: im Februar in keiner Gruppe Kz 48", async () => {
    await firma("SKR04", "ist");
    const erste = await rechnung("2025-11-03", [{ preis: 10_000, satz: 0, kost: "PV" }], {
      taxTreatment: "steuerfrei",
      exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
    });
    await zahlung("2025-11-20", 10_000, erste.id);
    await sql`update company set versteuerung = 'soll'`;
    const r = await rechnung("2026-01-15", [{ preis: 50_000, satz: 0, kost: "LEHRE" }], {
      taxTreatment: "steuerfrei",
      exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
      serviceFrom: "2025-12-01",
      serviceTo: "2025-12-20",
    });
    await zahlung("2026-02-10", 50_000, r.id);
    const company = await import("../stammdaten/company.ts");
    expect([await company.versteuerungForYear(2025), await company.versteuerungForYear(2026)]).toEqual(["ist", "soll"]);
    const feb = { year: 2026, month: 2 };
    expect((await figures.computeVatFigures(feb)).kz48).toBe(0);
    const daten = (await bericht(feb))!;
    expect(daten.gruppen.map((g) => [g.name, g.kennzahlen.kz48])).toEqual([
      ["Photovoltaik", 0],
      ["Lehrtätigkeit", 0],
      ["Ohne KOST1", 0],
    ]);
  }, 60_000);

  // Review Runde 2, A (durch d31f8e285): Nach der Verrechnung der PV-Korrektur ist nur die Lehre bezahlt. Die
  // gehaltene Minderung der späteren Korrektur der Lehre teilt seit `ohneVerrechnung` nach den ungekürzten Erlösen 800 : 200.
  // Von Hand: November Korrektur −800 € und gehalten +800 €, beides Lehre: 0 je Gruppe; Dezember Rückzahlung: Lehre −800 €.
  it.each(["SKR03", "SKR04"] as const)(
    "Ist (%s): PV-Korrektur mit Verrechnung, Lehre bezahlt, dann Korrektur der Lehre und Rückzahlung: Kz 48 je Betrieb nur bei der Lehre",
    async (kr) => {
      await firma(kr, "ist");
      const r = await rechnung(
        "2026-09-10",
        [
          { preis: 80_000, satz: 0, kost: "LEHRE" },
          { preis: 20_000, satz: 0, kost: "PV" },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
      );
      const zeilen = await sql<{ id: string; kost1_id: string | null }[]>`select id, kost1_id from invoice_lines where invoice_id = ${r.id}`;
      const korrekturPv = await invoices.createCorrection(actor, r.id, "2026-10-02", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.PV)!.id],
      });
      await invoices.finalizeInvoice(actor, korrekturPv.id, kleinunternehmerStand);
      await invoices.settleInvoices(actor, { invoiceId: r.id, counterInvoiceId: korrekturPv.id, amount: 20_000, date: "2026-10-05", note: "Gutschrift" });
      await zahlung("2026-10-20", 80_000, r.id);
      const korrekturLehre = await invoices.createCorrection(actor, r.id, "2026-11-03", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.LEHRE)!.id],
      });
      await invoices.finalizeInvoice(actor, korrekturLehre.id, kleinunternehmerStand);
      await zahlung("2026-12-10", -80_000, korrekturLehre.id);
      const gesamt = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz48;
      expect([await gesamt(11), await gesamt(12)]).toEqual([0, -80_000]);
      const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
      expect({ nov: await kz48(11), dez: await kz48(12) }).toEqual({
        nov: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        dez: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", -80_000],
          ["Ohne KOST1", 0],
        ],
      });
    },
    60_000,
  );

  // Review Runde 2, B: Die gehaltene Minderung einer bezahlten Rechnung (gehalteneMinderungen) trägt die Id der Originalrechnung
  // und teilt nach deren ganzen Erlösen. Korrigiert die Korrektur nur die PV-Position, gehört der gehaltene Betrag zur PV.
  // Von Hand: September Lehre 800 €, PV 200 €; Oktober Korrektur −200 € und gehalten +200 €, beides PV: 0 je Gruppe;
  // November Rückzahlung: PV −200 €, Lehre 0 €.
  it.each(["SKR03", "SKR04"] as const)(
    "Ist (%s): bezahlte steuerfreie Rechnung Lehre und Photovoltaik, Korrektur nur der PV-Position, Rückzahlung im November: Kz 48 je Betrieb nur bei der Photovoltaik",
    async (kr) => {
      await firma(kr, "ist");
      const r = await rechnung(
        "2026-09-10",
        [
          { preis: 80_000, satz: 0, kost: "LEHRE" },
          { preis: 20_000, satz: 0, kost: "PV" },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
      );
      await zahlung("2026-09-20", 100_000, r.id);
      const zeilen = await sql<{ id: string; kost1_id: string | null }[]>`select id, kost1_id from invoice_lines where invoice_id = ${r.id}`;
      const korrektur = await invoices.createCorrection(actor, r.id, "2026-10-02", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.PV)!.id],
      });
      await invoices.finalizeInvoice(actor, korrektur.id, kleinunternehmerStand);
      await zahlung("2026-11-10", -20_000, korrektur.id);
      const gesamt = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz48;
      expect([await gesamt(9), await gesamt(10), await gesamt(11)]).toEqual([100_000, 0, -20_000]);
      const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
      expect({ sep: await kz48(9), okt: await kz48(10), nov: await kz48(11) }).toEqual({
        sep: [
          ["Photovoltaik", 20_000],
          ["Lehrtätigkeit", 80_000],
          ["Ohne KOST1", 0],
        ],
        okt: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        nov: [
          ["Photovoltaik", -20_000],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
      });
    },
    60_000,
  );

  // Review Runde 2, C: Ohne Steuerzeile teilt bemessungNachSteuerteilen nach den Erlösen der Rechnung über alle Sätze
  // (erloeseDerRechnungen, `.flat()`). Der Skonto auf den 0-%-Teil gehört zur KOST1 der 0-%-Erlöse, nicht zu denen zu 19 %.
  // Von Hand: 1.000 € zu 19 % Lehre, 1.000 € zu 0 % PV, brutto 2.190 €; bezahlt 1.971 €, Skonto 219 €: 19 %-Teil 100 € und
  // 19 € (Lehre), 0-%-Teil 100 € (PV, Kz 87).
  it.each(["SKR03", "SKR04"] as const)(
    "Soll (%s): Skonto auf eine Rechnung mit Lehre zu 19 Prozent und Photovoltaik zu 0 Prozent: Kz 87 des Skonto allein bei der Photovoltaik",
    async (kr) => {
      await firma(kr, "soll");
      const r = await rechnung(
        "2026-09-02",
        [
          { preis: 100_000, satz: 1900, kost: "LEHRE" },
          { preis: 100_000, satz: 0, kost: "PV" },
        ],
        { serviceFrom: null },
      );
      await zahlung("2026-10-05", 197_100, r.id);
      await bank.writeOff(actor, { kind: "skonto", invoiceId: r.id, date: "2026-10-06" });
      const okt = { year: 2026, month: 10 };
      expect((await figures.computeVatFigures(okt)).kz87).toBe(-10_000);
      const daten = (await bericht(okt))!;
      expect(daten.gruppen.map((g) => [g.name, g.kennzahlen.kz87, g.kennzahlen.kz81])).toEqual([
        ["Photovoltaik", -10_000, 0],
        ["Lehrtätigkeit", 0, -10_000],
        ["Ohne KOST1", 0, 0],
      ]);
    },
    60_000,
  );

  // Review Runde 2, D: Eine Position ohne KOST1 zu 0 % neben Positionen mit KOST1 zu einem anderen Satz bleibt bei Ohne KOST1
  // (wie zu 19 % im Test „Rechnung mit einer Position ohne KOST1“). Von Hand: Lehre 1.000 € zu 19 %, ohne KOST1 500 € zu 0 %.
  it.each(["SKR03", "SKR04"] as const)(
    "Soll (%s): Rechnung mit Lehre zu 19 Prozent und einer Position zu 0 Prozent ohne KOST1: deren Kz 87 allein bei Ohne KOST1",
    async (kr) => {
      await firma(kr, "soll");
      await rechnung(
        "2026-09-02",
        [
          { preis: 100_000, satz: 1900, kost: "LEHRE" },
          { preis: 50_000, satz: 0, kost: null },
        ],
        { serviceFrom: null },
      );
      const sep = { year: 2026, month: 9 };
      expect((await figures.computeVatFigures(sep)).kz87).toBe(50_000);
      const daten = (await bericht(sep))!;
      expect(daten.gruppen.map((g) => [g.name, g.kennzahlen.kz87, g.kennzahlen.kz81])).toEqual([
        ["Photovoltaik", 0, 0],
        ["Lehrtätigkeit", 0, 100_000],
        ["Ohne KOST1", 50_000, 0],
      ]);
    },
    60_000,
  );
  // Review Runde 3, 1: gewichteDerQuelle nimmt alle Stornos und Korrekturen der Kette, auch spätere. Die gehaltene Minderung
  // der PV-Korrektur (Oktober) und ihre Rückzahlung (November) teilen nach PV und der erst im Dezember angelegten
  // Lehre-Korrektur, ebenso der gehaltene Betrag der Lehre im Dezember nach beiden. Von Hand: Oktober Korrektur −200 € und
  // gehalten +200 €, beides PV: 0 je Gruppe; November Rückzahlung PV −200 €; Dezember Korrektur −800 € und gehalten +800 €,
  // beides Lehre: 0 je Gruppe. Der Oktober ändert sich durch die Korrektur im Dezember nicht.
  it.each(["SKR03", "SKR04"] as const)(
    "Ist (%s): Korrektur der PV mit Rückzahlung, danach Korrektur der Lehre: gehaltene Beträge je Betrieb nach der Korrektur, die mindert",
    async (kr) => {
      await firma(kr, "ist");
      const r = await rechnung(
        "2026-09-10",
        [
          { preis: 80_000, satz: 0, kost: "LEHRE" },
          { preis: 20_000, satz: 0, kost: "PV" },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
      );
      await zahlung("2026-09-20", 100_000, r.id);
      const zeilen = await sql<{ id: string; kost1_id: string | null }[]>`select id, kost1_id from invoice_lines where invoice_id = ${r.id}`;
      const korrekturPv = await invoices.createCorrection(actor, r.id, "2026-10-02", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.PV)!.id],
      });
      await invoices.finalizeInvoice(actor, korrekturPv.id, kleinunternehmerStand);
      await zahlung("2026-11-10", -20_000, korrekturPv.id);
      const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
      const oktVorher = await kz48(10);
      const korrekturLehre = await invoices.createCorrection(actor, r.id, "2026-12-03", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.LEHRE)!.id],
      });
      await invoices.finalizeInvoice(actor, korrekturLehre.id, kleinunternehmerStand);
      const gesamt = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz48;
      expect([await gesamt(10), await gesamt(11), await gesamt(12)]).toEqual([0, -20_000, 0]);
      expect({ oktVorher, okt: await kz48(10), nov: await kz48(11), dez: await kz48(12) }).toEqual({
        oktVorher: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        okt: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        nov: [
          ["Photovoltaik", -20_000],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        dez: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
      });
    },
    60_000,
  );

  // Review Runde 3, 2: Eine Korrektur ohne KOST1 bringt in gewichteDerQuelle kein eigenes Gewicht (rechnungKost1Gewichte ist
  // ohne KOST1 leer), ihre Verrechnung aber schon (Erlöse der Rechnung ohne minus mit Verrechnung, mit der Zeile ohne KOST1).
  // Von Hand: Rechnung Lehre 800 €, PV 200 €, Fahrtkosten 100 € ohne KOST1; Korrektur der Fahrtkosten am 02.10., verrechnet am
  // 05.10.; Zahlung 1.000 € am 20.10.; Korrektur der PV am 03.11. (gehalten 200 €), Rückzahlung 200 € am 10.12. November:
  // Korrektur −200 € und gehalten +200 €, beides PV: 0 je Gruppe; Dezember Rückzahlung PV −200 €. Ohne KOST1 bleibt 0.
  it.each(["SKR03", "SKR04"] as const)(
    "Ist (%s): verrechnete Korrektur einer Position ohne KOST1, später Korrektur der PV einer bezahlten Rechnung: gehaltener Betrag bei der PV, nichts bei Ohne KOST1",
    async (kr) => {
      await firma(kr, "ist");
      const r = await rechnung(
        "2026-09-10",
        [
          { preis: 80_000, satz: 0, kost: "LEHRE" },
          { preis: 20_000, satz: 0, kost: "PV" },
          { preis: 10_000, satz: 0, kost: null },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
      );
      const zeilen = await sql<{ id: string; kost1_id: string | null }[]>`select id, kost1_id from invoice_lines where invoice_id = ${r.id}`;
      const korrekturOhne = await invoices.createCorrection(actor, r.id, "2026-10-02", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === null)!.id],
      });
      await invoices.finalizeInvoice(actor, korrekturOhne.id, kleinunternehmerStand);
      await invoices.settleInvoices(actor, { invoiceId: r.id, counterInvoiceId: korrekturOhne.id, amount: 10_000, date: "2026-10-05", note: "Gutschrift" });
      await zahlung("2026-10-20", 100_000, r.id);
      const korrekturPv = await invoices.createCorrection(actor, r.id, "2026-11-03", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.PV)!.id],
      });
      await invoices.finalizeInvoice(actor, korrekturPv.id, kleinunternehmerStand);
      await zahlung("2026-12-10", -20_000, korrekturPv.id);
      const gesamt = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz48;
      expect([await gesamt(11), await gesamt(12)]).toEqual([0, -20_000]);
      const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
      expect({ nov: await kz48(11), dez: await kz48(12) }).toEqual({
        nov: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        dez: [
          ["Photovoltaik", -20_000],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
      });
    },
    60_000,
  );
  // Review Runde 3, 3 (seit bf6317a86, nicht durch die Fixes): Bei Soll zieht kennzahlenJeKost1 je Gruppe alle Bemessungen an
  // Buchungen nach dem Leistungstag ab (zahlungOhneAnzahlung), auch die gehaltene Minderung, die das Journal mit dem Storno
  // bucht (Zeilen mit `basis` und KOST1). Die Voranmeldung zieht bei Soll nur Anzahlungen und Zahlungen eines Ist-Jahres ab;
  // die Differenz landet bei Ohne KOST1. Von Hand: September Lehre 800 €, PV 200 €; Oktober Storno −1.000 € und gehalten
  // +1.000 €, je Betrieb 0; November Rückzahlung Lehre −800 €, PV −200 €. Ohne KOST1 bleibt 0.
  it.each(["SKR03", "SKR04"] as const)(
    "Soll (%s): Storno einer bezahlten steuerfreien Rechnung Lehre und Photovoltaik, Rückzahlung im November: Kz 48 je Betrieb, nichts bei Ohne KOST1",
    async (kr) => {
      await firma(kr, "soll");
      const r = await rechnung(
        "2026-09-10",
        [
          { preis: 80_000, satz: 0, kost: "LEHRE" },
          { preis: 20_000, satz: 0, kost: "PV" },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
      );
      await zahlung("2026-09-20", 100_000, r.id);
      const storno = await invoices.cancelInvoice(actor, r.id, "2026-10-02");
      await zahlung("2026-11-10", -100_000, storno.id);
      const gesamt = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz48;
      expect([await gesamt(9), await gesamt(10), await gesamt(11)]).toEqual([100_000, 0, -100_000]);
      const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
      expect({ sep: await kz48(9), okt: await kz48(10), nov: await kz48(11) }).toEqual({
        sep: [
          ["Photovoltaik", 20_000],
          ["Lehrtätigkeit", 80_000],
          ["Ohne KOST1", 0],
        ],
        okt: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        nov: [
          ["Photovoltaik", -20_000],
          ["Lehrtätigkeit", -80_000],
          ["Ohne KOST1", 0],
        ],
      });
    },
    60_000,
  );

  // Restfall (Review Runde 3 und 4): Zwei Korrekturen sind gleichzeitig gehalten, nur eine wird erstattet. Die Rückzahlung
  // trägt die Rechnung der Korrektur (allocation.invoiceId), der gehaltene Betrag sinkt deshalb bei deren KOST1 und nicht im
  // Verhältnis des Bestands. Von Hand: Lehre 800 €, PV 200 €, bezahlt 1.000 €; Korrektur PV 02.10. (+200 € gehalten, PV),
  // Korrektur Lehre 03.10. (+800 €, Lehre); Rückzahlung 800 € der Korrektur Lehre am 10.11.: PV 0, Lehre −800 €.
  it("Ist (SKR03): zwei Korrekturen gehalten, nur die der Lehre erstattet: die Lehre trägt die Rückzahlung", async () => {
    await firma("SKR03", "ist");
    const r = await rechnung(
      "2026-09-10",
      [
        { preis: 80_000, satz: 0, kost: "LEHRE" },
        { preis: 20_000, satz: 0, kost: "PV" },
      ],
      { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
    );
    await zahlung("2026-09-20", 100_000, r.id);
    const zeilen = await sql<{ id: string; kost1_id: string | null }[]>`select id, kost1_id from invoice_lines where invoice_id = ${r.id}`;
    const korrektur = async (kostId: string, datum: string) => {
      const k = await invoices.createCorrection(actor, r.id, datum, { kind: "positionen", lineIds: [zeilen.find((z) => z.kost1_id === kostId)!.id] });
      await invoices.finalizeInvoice(actor, k.id, kleinunternehmerStand);
      return k;
    };
    await korrektur(kost.PV, "2026-10-02");
    const korrekturLehre = await korrektur(kost.LEHRE, "2026-10-03");
    await zahlung("2026-11-10", -80_000, korrekturLehre.id);
    const gesamt = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz48;
    expect([await gesamt(10), await gesamt(11)]).toEqual([0, -80_000]);
    const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
    expect({ okt: await kz48(10), nov: await kz48(11) }).toEqual({
      okt: [
        ["Photovoltaik", 0],
        ["Lehrtätigkeit", 0],
        ["Ohne KOST1", 0],
      ],
      nov: [
        ["Photovoltaik", 0],
        ["Lehrtätigkeit", -80_000],
        ["Ohne KOST1", 0],
      ],
    });
  }, 60_000);

  // N+1 (Review Runde 3): Die mindernden Belege einer Kette lädt gehalteneMinderungen nur für den Bericht je Betrieb, und für alle
  // Ketten in einer Abfrage. Die Voranmeldung und die Kleinunternehmer stellen sie nicht (wie auf upstream/main).
  it("Ist (SKR03): gehaltene Minderungen laden die mindernden Belege nur je Betrieb und in einer Abfrage für alle Ketten", async () => {
    await firma("SKR03", "ist");
    for (const tag of ["10", "11", "12"]) {
      const r = await rechnung(`2026-09-${tag}`, [{ preis: 10_000, satz: 0, kost: "PV" }], {
        taxTreatment: "steuerfrei",
        exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG",
      });
      await zahlung("2026-09-20", 10_000, r.id);
      await invoices.cancelInvoice(actor, r.id, "2026-10-02");
    }
    const { db } = await import("../../db/index.ts");
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const { gehalteneMinderungen } = await import("../umsatzsteuer/leistung-belege.ts");
    const dialect = new PgDialect();
    const laden = async (jeKost1: boolean) => {
      let abfragen = 0;
      const q = new Proxy(db, {
        get(ziel, name) {
          const wert = Reflect.get(ziel, name, ziel);
          if (name !== "execute") return typeof wert === "function" ? wert.bind(ziel) : wert;
          return (anfrage: Parameters<typeof dialect.sqlToQuery>[0]) => {
            if (dialect.sqlToQuery(anfrage).sql.includes("wurzel")) abfragen++;
            return wert.call(ziel, anfrage);
          };
        },
      });
      const quellen = await gehalteneMinderungen(
        { year: 2026, month: 10 },
        ["steuerfrei"],
        async () => true,
        (r, taxes) => invoices.nachLeistungBisZurRueckzahlung(r, q, taxes),
        q,
        jeKost1,
      );
      return { abfragen, quellen: quellen.length };
    };
    expect(await laden(false)).toEqual({ abfragen: 0, quellen: 3 });
    expect(await laden(true)).toEqual({ abfragen: 1, quellen: 3 });
  }, 60_000);

  // Review Runde 4, 1 (durch 58ac96e8d): Bei Soll zieht kennzahlenJeKost1 je Gruppe nur noch Buchungen von Zuordnungen und
  // Kasse ab (istZahlung). Die Voranmeldung zieht bei Soll alle Zahlungen eines Ist-Jahres ab (zahlungsQuellenBeiIst), dazu
  // gehört auch die Kursdifferenz (Ausbuchung mit `basis` je KOST1, exchangeDifferencePosting). Von Hand: Dezember 2025 (Ist)
  // Leistung Lehre 500 CHF, PV 500 CHF zum Kurs 1; Februar 2026 (Soll) Zahlung 990 € und Kursdifferenz 10 €: Kz 48 gesamt 0,
  // je Gruppe 0, Ohne KOST1 0.
  it.each(["SKR03", "SKR04"] as const)(
    "Wechsel Ist → Soll (%s): Zahlung mit Kursdifferenz im Februar 2026 auf eine steuerfreie Leistung vom Dezember 2025: in keiner Gruppe Kz 48",
    async (kr) => {
      await firma(kr, "ist");
      const r = await rechnung(
        "2025-12-05",
        [
          { preis: 50_000, satz: 0, kost: "LEHRE" },
          { preis: 50_000, satz: 0, kost: "PV" },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG", currency: "CHF", exchangeRate: "1" },
      );
      await sql`update company set versteuerung = 'soll'`;
      const zweck = `CHF-Zahlung ${++lauf}`;
      const csv =
        `"Girokonto";"DE89 3704 0044 0532 0130 00"\n\n` +
        `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
        `"10.02.26";"10.02.26";"Gebucht";"Kunde";"Testfirma";"${zweck}";"Eingang";"DE02100100100006820101";"990,00";"";"";""\n`;
      await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: `sonder-${lauf}.csv` }, null);
      const id = (await sql`select id from bank_transactions where purpose = ${zweck}`)[0]!.id as string;
      await bank.allocateWithRest(actor, { transactionId: id, target: { kind: "invoice", invoiceId: r.id }, rest: "kursdifferenz" });
      const feb = { year: 2026, month: 2 };
      expect([(await figures.computeVatFigures({ year: 2025, month: 12 })).kz48, (await figures.computeVatFigures(feb)).kz48]).toEqual([100_000, 0]);
      expect((await bericht(feb))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48])).toEqual([
        ["Photovoltaik", 0],
        ["Lehrtätigkeit", 0],
        ["Ohne KOST1", 0],
      ]);
    },
    60_000,
  );

  // Review Runde 4, 2 (Gegenprobe Soll zu docs/buchhaltung.md:397): Bei Soll bucht das Journal den gehaltenen Betrag selbst
  // („Umsatzsteuer bis zur Rückzahlung“, withAdvanceVatChange), mit der KOST1 nach den Erlösen der Rechnung (Lehre 80 %,
  // PV 20 %), nicht nach der Korrektur, die mindert. Von Hand: Oktober Korrektur der PV −200 € und gehalten +200 €, beides PV:
  // 0 je Gruppe; November Rückzahlung PV −200 €.
  it.each(["SKR03", "SKR04"] as const)(
    "Soll (%s): Korrektur der PV einer bezahlten steuerfreien Rechnung, Rückzahlung im November: gehaltener Betrag bei der PV",
    async (kr) => {
      await firma(kr, "soll");
      const r = await rechnung(
        "2026-09-10",
        [
          { preis: 80_000, satz: 0, kost: "LEHRE" },
          { preis: 20_000, satz: 0, kost: "PV" },
        ],
        { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
      );
      await zahlung("2026-09-20", 100_000, r.id);
      const zeilen = await sql<{ id: string; kost1_id: string | null }[]>`select id, kost1_id from invoice_lines where invoice_id = ${r.id}`;
      const korrekturPv = await invoices.createCorrection(actor, r.id, "2026-10-02", {
        kind: "positionen",
        lineIds: [zeilen.find((z) => z.kost1_id === kost.PV)!.id],
      });
      await invoices.finalizeInvoice(actor, korrekturPv.id, kleinunternehmerStand);
      await zahlung("2026-11-10", -20_000, korrekturPv.id);
      const gesamt = async (month: number) => (await figures.computeVatFigures({ year: 2026, month })).kz48;
      expect([await gesamt(10), await gesamt(11)]).toEqual([0, -20_000]);
      const kz48 = async (month: number) => (await bericht({ year: 2026, month }))!.gruppen.map((g) => [g.name, g.kennzahlen.kz48]);
      expect({ okt: await kz48(10), nov: await kz48(11) }).toEqual({
        okt: [
          ["Photovoltaik", 0],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
        nov: [
          ["Photovoltaik", -20_000],
          ["Lehrtätigkeit", 0],
          ["Ohne KOST1", 0],
        ],
      });
    },
    60_000,
  );
});
