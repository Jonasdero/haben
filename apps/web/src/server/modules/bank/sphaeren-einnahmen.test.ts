import { parseDatevBuchungsstapel } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { dkbCsv } from "./test-kontoauszug.ts";

/*
 * Spende und Zuschuss ohne Gegenleistung (#3769) in Bank und Kasse: Journal, Voranmeldung, Gesamtumsatz, Übersicht nach
 * Zahlung, Sphärenbericht, DATEV und Storno; nur mit eingeschalteten Sphären. Alle Daten sind erfunden.
 */

const heute = today();
const [jahr, monat] = [Number(heute.slice(0, 4)), Number(heute.slice(5, 7))];
const heuteDkb = `${heute.slice(8, 10)}.${heute.slice(5, 7)}.${heute.slice(2, 4)}`;
const SPENDE = "Spende (erhalten)";
const ZUSCHUSS = "Zuschuss (ohne Gegenleistung)";

describe.skipIf(!testDatabaseUrl)("Spende und Zuschuss in Bank und Kasse (Postgres, #3769)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("./index.ts");
  let kostenstellen: typeof import("../kostenstellen/index.ts");
  let auswertungen: typeof import("../auswertungen/index.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let bericht: typeof import("../auswertungen/sphaeren-bericht.ts").sphaerenBericht;
  let datev: typeof import("../auswertungen/datev-export.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  const actor = "sphaeren-einnahmen";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    kostenstellen = await import("../kostenstellen/index.ts");
    auswertungen = await import("../auswertungen/index.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    bericht = (await import("../auswertungen/sphaeren-bericht.ts")).sphaerenBericht;
    datev = await import("../auswertungen/datev-export.ts");
    reports = await import("../auswertungen/reports.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  let ideell: string;
  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", kleinunternehmer = false) {
    // audit_log mit: Den Stand als Kleinunternehmer liest Haben aus dem Protokoll
    await leeren(sql)`truncate audit_log, audit_chain, write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines,
      journal_entries, year_closings, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, cost_centers, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, kontenrahmen, versteuerung, rechtsform,
                                   sphaeren, kleinunternehmer, payment_term_days, datev_berater_nr, datev_mandant_nr)
      values (1, 'Nordlicht gGmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '+49 421 1', '60/145/12345', 'HB', 'DE89370400440532013000',
              ${kontenrahmen}, ${versteuerung}, 'gmbh', true, ${kleinunternehmer}, 14, '29098', '55003')`;
    ideell = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "1", name: "Ideell", sphaere: "ideell" });
  }
  beforeEach(() => firma("SKR03", "soll"));

  async function eingang(euro: string, name = "Erika Beispiel", zweck = "Danke") {
    await bank.importStatement(actor, dkbCsv([[heuteDkb, name, zweck, euro]]), null);
    return (await sql<{ id: string }[]>`select id from bank_transactions where purpose = ${zweck}`)[0]!.id;
  }
  const zuordnen = (transactionId: string, amount: number, kategorie: string, wahl: { kost1Id?: string; steuersatz?: number } = { kost1Id: ideell }) =>
    bank.allocate(
      actor,
      bank.allocationSchema.parse({
        kind: "kategorie",
        transactionId,
        amount,
        kategorie: { kategorie, steuersatz: wahl.steuersatz ?? 0 },
        kost1Id: wahl.kost1Id,
      }),
    );
  const bar = (amount: number, behandlung: "spendeErhalten" | "zuschuss", wahl: { kost1Id?: string } = { kost1Id: ideell }) =>
    bank.createCashIncome(actor, { date: heute, amount, text: "Sommerfest", steuer: { behandlung, steuersatz: 0 }, ...wahl }, heute);
  const sphaerenAus = () => sql`update company set sphaeren = false`;
  const salden = async () =>
    Object.fromEntries(
      (
        await sql<{ account: string; saldo: number }[]>`
          select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0`
      ).map((r) => [r.account, r.saldo]),
    );
  const ertragIdeell = async () => {
    const auswahl = { von: `${jahr}-01-01`, bis: `${jahr}-12-31`, seite: 1, gruppe: "ideell" } as const;
    return (await bericht(auswahl))!.gruppen.find((g) => g.gruppe === "ideell")!.ertrag;
  };
  const einnahmen = async () => (await reports.euerForYear(jahr)).einnahmen.reduce((summe, zeile) => summe + zeile.amount, 0);
  const keineAbweichung = async () => {
    expect(abgleich.abweichungen((await abgleich.vatAbgleich({ year: jahr, month: monat })).zeilen)).toEqual([]);
    expect(abgleich.abweichungen((await abgleich.euerAbgleich(jahr)).zeilen)).toEqual([]);
  };

  it.each([
    ["SKR03", "ist", false, { bank: "1200", kasse: "1000", ertrag: "8603" }],
    ["SKR03", "soll", true, { bank: "1200", kasse: "1000", ertrag: "8603" }],
    ["SKR04", "ist", true, { bank: "1800", kasse: "1600", ertrag: "4830" }],
    ["SKR04", "soll", false, { bank: "1800", kasse: "1600", ertrag: "4830" }],
  ] as const)("%s, %s, Kleinunternehmer %s: bucht, wertet aus und storniert, auch nach dem Ausschalten der Sphären", async (kr, art, ku, konten) => {
    await firma(kr, art, ku);
    await zuordnen(await eingang("250,00"), 250_00, "spendeErhalten");
    await zuordnen(await eingang("1000,00", "Stadt Beispiel", "Förderung"), 1_000_00, "zuschuss");
    const spendeBar = await bar(35_00, "spendeErhalten");
    const zuschussBar = await bar(15_00, "zuschuss");

    expect(await salden()).toEqual({ [konten.bank]: 1_250_00, [konten.kasse]: 50_00, [konten.ertrag]: -1_300_00 });
    const zeilen =
      await sql`select e.description, l.tax_code, l.kost1 from journal_entries e join journal_lines l on l.entry_id = e.id and l.account = ${konten.ertrag}`;
    expect(zeilen.map((z) => [z.description, z.tax_code, z.kost1]).sort()).toEqual([
      [`${SPENDE} · Erika Beispiel`, null, "1"],
      [`${SPENDE} · Sommerfest`, null, "1"],
      [`${ZUSCHUSS} · Sommerfest`, null, "1"],
      [`${ZUSCHUSS} · Stadt Beispiel`, null, "1"],
    ]);

    // Keine Kennzahl und keine Quelle in der Voranmeldung
    expect(await figures.computeVatFigures({ year: jahr, month: monat })).toMatchObject({
      kz81: 0,
      kz86: 0,
      kz45: 0,
      kz48: 0,
      kz48Kleinunternehmer: 0,
      revenue: [],
    });
    // Kein Gesamtumsatz; die Aufstellung nennt jede Art für sich
    const gesamt = await auswertungen.gesamtumsatzForYear(jahr);
    expect([gesamt.included, gesamt.complete]).toEqual([0, true]);
    expect(gesamt.items.map((i) => [i.label, i.net, i.decision]).sort()).toEqual([
      [`Sommerfest · ${SPENDE}`, 35_00, "excluded"],
      [`Sommerfest · ${ZUSCHUSS}`, 15_00, "excluded"],
      [SPENDE, 250_00, "excluded"],
      [ZUSCHUSS, 1_000_00, "excluded"],
    ]);
    // Einnahmen nach Zahlung und Sphärenbericht
    expect([await einnahmen(), await ertragIdeell()]).toEqual([1_300_00, 1_300_00]);
    await keineAbweichung();
    // DATEV: kein Automatikkonto, ohne BU-Schlüssel
    const { bookings } = parseDatevBuchungsstapel((await datev.datevExport(jahr)).bytes);
    expect(bookings.map((b) => [b.amount, b.buKey ?? "", b.costCenter1]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [15_00, "", "1"],
      [35_00, "", "1"],
      [250_00, "", "1"],
      [1_000_00, "", "1"],
    ]);

    await sphaerenAus();
    for (const { id } of await sql<{ id: string }[]>`select id from allocations`) await bank.reverseAllocation(actor, id, heute);
    for (const { id } of [spendeBar, zuschussBar]) await bank.reverseCashEntry(actor, id, heute);
    expect(await salden()).toEqual({});
    expect(await einnahmen()).toBe(0);
    const danach = await auswertungen.gesamtumsatzForYear(jahr);
    expect(danach.items.filter((i) => i.nonTaxableIncome).reduce((summe, i) => summe + i.net!, 0)).toBe(0);
    await keineAbweichung();
  });

  it("nennt die Art auch im gekürzten Buchungstext des DATEV-Exports, bei der Kasse auch im Storno", async () => {
    const lang = "Förderkreis Beispiel für Musik, Sport und Begegnung im Stadtteil Hafen";
    await zuordnen(await eingang("250,00", lang), 250_00, "spendeErhalten");
    await bank.createCashIncome(actor, { date: heute, amount: 15_00, text: lang, steuer: { behandlung: "zuschuss", steuersatz: 0 }, kost1Id: ideell }, heute);
    const [zeile] = await sql<{ id: string }[]>`select id from cash_entries`;
    await bank.reverseCashEntry(actor, zeile!.id, heute);
    const texte = parseDatevBuchungsstapel((await datev.datevExport(jahr)).bytes).bookings.map((b) => b.text);
    expect(texte).toHaveLength(3);
    expect(texte.filter((text) => text?.includes(SPENDE))).toHaveLength(1);
    expect(texte.filter((text) => text?.includes(ZUSCHUSS))).toHaveLength(2);
  });

  it("lehnt beide Arten ohne Sphären ab, im Einzelunternehmen auch mit gesetztem Schalter, und bucht nichts", async () => {
    const umsatz = await eingang("250,00");
    const abgelehnt = async () => {
      for (const art of ["spendeErhalten", "zuschuss"] as const) {
        await expect(zuordnen(umsatz, 250_00, art, {})).rejects.toThrow(/nur mit eingeschalteten Sphären/);
        await expect(bar(35_00, art, {})).rejects.toThrow(/nur mit eingeschalteten Sphären/);
      }
      expect(await sql`select id from journal_entries`).toHaveLength(0);
    };
    await sphaerenAus();
    await abgelehnt();
    await sql`update company set sphaeren = true, rechtsform = 'einzelunternehmen'`;
    await abgelehnt();
  });

  it("verlangt eine KOST1 mit Sphäre und lehnt einen Steuersatz ab", async () => {
    const umsatz = await eingang("250,00");
    await expect(zuordnen(umsatz, 250_00, "spendeErhalten", {})).rejects.toThrow(/ohne Sphäre/);
    await expect(bar(35_00, "zuschuss", {})).rejects.toThrow(/^Bareinnahme ohne Sphäre/);
    await expect(zuordnen(umsatz, 250_00, "zuschuss", { kost1Id: ideell, steuersatz: 1900 })).rejects.toThrow(/keine Umsatzsteuer/);
    await expect(
      bank.createCashIncome(
        actor,
        { date: heute, amount: 35_00, text: "Fest", steuer: { behandlung: "spendeErhalten", steuersatz: 1900 }, kost1Id: ideell },
        heute,
      ),
    ).rejects.toThrow(/ohne Steuer/);
    expect(await sql`select id from journal_entries`).toHaveLength(0);
  });

  it("teilt einen Eingang in Eintritt und Spende auf; nur der Eintritt steht in der Voranmeldung", async () => {
    const teil = (amount: number, kategorie: string, steuersatz: number) =>
      ({ kind: "kategorie", amount, kategorie: { kategorie, steuersatz }, kost1Id: ideell }) as const;
    const transactionId = await eingang("150,00");
    const parts = [teil(119_00, "erloese", 1900), teil(31_00, "spendeErhalten", 0)];
    await bank.allocateSplit(actor, { transactionId, parts });
    expect(await salden()).toEqual({ "1200": 150_00, "1776": -19_00, "8400": -100_00, "8603": -31_00 });
    const voranmeldung = await figures.computeVatFigures({ year: jahr, month: monat });
    expect([voranmeldung.kz81, voranmeldung.tax81, voranmeldung.revenue.length]).toEqual([100_00, 19_00, 1]);
    expect((await auswertungen.gesamtumsatzForYear(jahr)).included).toBe(100_00);
    await keineAbweichung();
  });

  it("bucht, was über den Rechnungsbetrag hinaus bar gegeben wird, als Spende", async () => {
    const [kontakt] = await sql<
      { id: string }[]
    >`insert into contacts (name, strasse, plz, ort, land) values ('Bäckerei Kranz', 'Markt 3', '28195', 'Bremen', 'DE') returning id`;
    const { createDraft, finalizeInvoice, newDraftDefaults } = await import("../rechnungen/index.ts");
    const entwurf = await createDraft(actor, {
      ...(await newDraftDefaults(heute)),
      contactId: kontakt!.id,
      lines: [{ description: "Kurs", quantity: 1000, unit: "Psch.", unitPrice: 100_00, taxRate: 1900, kost1Id: ideell }],
    });
    const { id: invoiceId } = await finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    const extra = { amount: 11_00, steuer: { behandlung: "spendeErhalten", steuersatz: 0 }, kost1Id: ideell } as const;
    const zahlung = { invoiceId, date: heute, amount: 119_00, extra };
    await sphaerenAus();
    await expect(bank.createCashInvoiceEntry(actor, zahlung, heute)).rejects.toThrow(/nur mit eingeschalteten Sphären/);
    await sql`update company set sphaeren = true`;
    await bank.createCashInvoiceEntry(actor, zahlung, heute);
    expect(await salden()).toMatchObject({ "1000": 130_00, "8603": -11_00 });
  });

  it("schlägt die gelernte Spende nur mit eingeschalteten Sphären vor", async () => {
    for (const zweck of ["Eins", "Zwei"]) await zuordnen(await eingang("20,00", "Erika Beispiel", zweck), 20_00, "spendeErhalten");
    await eingang("20,00", "Erika Beispiel", "Drei");
    const { learnedDirectSuggestions } = await import("./learned-suggestions.ts");
    const vorschlag = async () => {
      const [t] = await sql<{ id: string; amount: number; iban: string | null; name: string }[]>`
        select id, amount::int as amount, counterparty_iban as iban, counterparty_name as name from bank_transactions where purpose = 'Drei'`;
      const zeile = { id: t!.id, amount: t!.amount, bookingDate: heute, counterpartyIban: t!.iban, counterpartyName: t!.name };
      return (await learnedDirectSuggestions([zeile])).get(t!.id)?.kategorie?.kategorie;
    };
    expect(await vorschlag()).toBe("spendeErhalten");
    await sphaerenAus();
    expect(await vorschlag()).toBeUndefined();
  });
});
