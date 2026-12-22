import { parseDatevBuchungsstapel } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/* KOST1 und KOST2 an Bareinnahmen ohne Rechnung (#3770): Sphärenbericht, Storno, DATEV, Betriebe und die Pflicht aus #3325 */
describe.skipIf(!testDatabaseUrl)("Kostenstellen in der Kasse (Postgres, #3770)", () => {
  let sql: postgres.Sql;
  let kasse: typeof import("./index.ts");
  let kostenstellen: typeof import("../kostenstellen/index.ts");
  let bericht: typeof import("../auswertungen/sphaeren-bericht.ts").sphaerenBericht;
  let datev: typeof import("../auswertungen/datev-export.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  const actor = "kasse-kostenstellen";
  const today = "2026-12-15";

  beforeAll(async () => {
    sql = await setupTestDb();
    kasse = await import("./index.ts");
    kostenstellen = await import("../kostenstellen/index.ts");
    bericht = (await import("../auswertungen/sphaeren-bericht.ts")).sphaerenBericht;
    datev = await import("../auswertungen/datev-export.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: string, versteuerung: string, sphaeren = true) {
    await leeren(sql)`truncate write_offs, allocations, cash_entries, journal_lines, journal_entries, year_closings, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, cost_centers, betriebe, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, kontenrahmen, versteuerung, rechtsform,
                                   sphaeren, payment_term_days, datev_berater_nr, datev_mandant_nr)
      values (1, 'Nordlicht gGmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '+49 421 1', '60/145/12345', 'HB', 'DE89370400440532013000',
              ${kontenrahmen}, ${versteuerung}, 'gmbh', ${sphaeren}, 14, '29098', '55003')`;
  }
  beforeEach(() => firma("SKR03", "soll"));

  type Sphaere = "ideell" | "wirtschaftlich" | "sammelposten" | null;
  const stelle = (code: string, sphaere: Sphaere, dimension: "kost1" | "kost2" = "kost1") =>
    kostenstellen.createCostCenter(actor, { dimension, code, name: `Stelle ${code}`, sphaere });
  const einnahme = (amount: number, wahl: { kost1Id?: string | null; kost2Id?: string | null } = {}, steuersatz = 0) =>
    kasse.createCashIncome(
      actor,
      {
        date: "2026-11-28",
        amount,
        text: "Sommerfest",
        steuer: steuersatz ? { behandlung: "regulaer", steuersatz } : { behandlung: "steuerfrei", steuersatz: 0 },
        ...wahl,
      },
      today,
    );
  const ertrag = async (gruppe: string) =>
    (await bericht({ von: "2026-01-01", bis: "2026-12-31", seite: 1 }))!.gruppen.find((g) => g.gruppe === gruppe)?.ertrag;

  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ])("%s, %s: trägt die Einnahmen in ihre Sphäre und in den DATEV-Export, das Storno auch nach dem Archivieren zurück", async (kontenrahmen, versteuerung) => {
    await firma(kontenrahmen, versteuerung);
    const ideell = await stelle("1", "ideell");
    const wirtschaftlich = await stelle("4", "wirtschaftlich");
    const projekt = await stelle("FEST", null, "kost2");
    const spende = await einnahme(180_00, { kost1Id: ideell, kost2Id: projekt });
    const verkauf = await einnahme(95_00, { kost1Id: wirtschaftlich }, 1900);
    expect([await ertrag("ideell"), await ertrag("wirtschaftlich"), await ertrag("ohneZuordnung")]).toEqual([180_00, 79_83, 0]);

    const { bookings } = parseDatevBuchungsstapel((await datev.datevExport(2026)).bytes);
    expect(bookings.map((b) => [b.amount, b.costCenter1, b.costCenter2]).sort((a, b) => Number(b[0]) - Number(a[0]))).toEqual([
      [180_00, "1", "FEST"],
      [79_83, "4", ""],
      // Die Steuerzeile geht ohne Kostenstelle hinaus, im Journal trägt sie die KOST1 (datev-steuerzeilen.test.ts)
      [15_17, "", ""],
    ]);

    await kostenstellen.setCostCenterArchived(actor, ideell, true);
    await kasse.reverseCashEntry(actor, spende.id, today);
    await kasse.reverseCashEntry(actor, verkauf.id, today);
    expect([await ertrag("ideell"), await ertrag("wirtschaftlich"), await ertrag("ohneZuordnung")]).toEqual([0, 0, 0]);
  });

  it("verlangt mit Sphären eine KOST1 mit Sphäre, der Sammelposten zählt, KOST2 bleibt freiwillig", async () => {
    await expect(einnahme(10_00)).rejects.toThrow(/^Bareinnahme ohne Sphäre\. Wähle eine KOST1 mit Sphäre\./);
    await expect(einnahme(10_00, { kost1Id: await stelle("ALT", null) })).rejects.toThrow("Bareinnahme (KOST1 „ALT“) ohne Sphäre");
    expect(await sql`select id from cash_entries`).toHaveLength(0);
    await einnahme(10_00, { kost1Id: await stelle("9", "sammelposten") });
    expect(await ertrag("sammelposten")).toBe(10_00);
  });

  it("ohne Sphären bleibt die KOST1 freiwillig; archivierte und vertauschte Kostenstellen lehnt Haben ab", async () => {
    await firma("SKR03", "soll", false);
    await einnahme(10_00);
    const kost1Id = await stelle("LADEN", null);
    await expect(einnahme(10_00, { kost2Id: kost1Id })).rejects.toThrow("Die Kostenstelle gehört zu KOST1.");
    await kostenstellen.setCostCenterArchived(actor, kost1Id, true);
    await expect(einnahme(10_00, { kost1Id })).rejects.toThrow("Die Kostenstelle „LADEN“ ist archiviert.");
  });

  it("storniert eine Bareinnahme ohne KOST1 auch, nachdem die Sphären eingeschaltet sind", async () => {
    await firma("SKR03", "soll", false);
    const alt = await einnahme(50_00);
    await sql`update company set sphaeren = true`;
    expect(await ertrag("ohneZuordnung")).toBe(50_00);
    await kasse.reverseCashEntry(actor, alt.id, today);
    expect(await ertrag("ohneZuordnung")).toBe(0);
  });

  it("zählt in EÜR und Umsatzsteuer zum Betrieb der KOST1 statt zum ersten (#484)", async () => {
    const { euerJeBetrieb } = await import("../auswertungen/betriebe-euer.ts");
    const { betriebeUmsatzsteuer } = await import("../auswertungen/betriebe-umsatzsteuer.ts");
    await firma("SKR03", "ist", false);
    await sql`update company set rechtsform = 'einzelunternehmen', mehrere_betriebe = true, einkunftsart = 'selbstaendig'`;
    const betrieb = async (name: string, isFallback: boolean) =>
      (
        await sql<{ id: string }[]>`insert into betriebe (name, einkunftsart, is_fallback, created_by)
          values (${name}, 'selbstaendig', ${isFallback}, ${actor}) returning id`
      )[0]!.id;
    const beratung = await betrieb("Beratung", true);
    const lehre = await betrieb("Lehre", false);
    const kost1Id = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "LEHRE", name: "Lehre", betriebId: lehre });
    await einnahme(119_00, { kost1Id }, 1900);
    await einnahme(50_00, { kost1Id });

    const ust = (await betriebeUmsatzsteuer({ year: 2026, month: 11 }))!;
    const kennzahlen = (id: string) => {
      const { kz81, tax81, kz48 } = ust.gruppen.find((g) => g.gruppe === id)!.kennzahlen;
      return [kz81, tax81, kz48];
    };
    expect([kennzahlen(lehre), kennzahlen(beratung), ust.rest]).toEqual([[100_00, 19_00, 50_00], [0, 0, 0], null]);
    const { je } = (await euerJeBetrieb(2026))!;
    const einnahmen = (id: string) => je.get(id)!.euer.einnahmen.reduce((summe, zeile) => summe + zeile.amount, 0);
    expect([einnahmen(lehre), einnahmen(beratung)]).toEqual([169_00, 0]);
  });

  it("verlangt die Sphäre auch für das Trinkgeld über dem Rechnungsbetrag und bucht sonst auch die Rechnung nicht", async () => {
    const kost1Id = await stelle("4", "wirtschaftlich");
    const trinkgeld = { kost1Id: await stelle("1", "ideell"), kost2Id: await stelle("FEST", null, "kost2") };
    const { id: contactId } = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Bäckerei Kranz",
      strasse: "Marktplatz 3",
      plz: "93047",
      ort: "Regensburg",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const entwurf = await invoices.createDraft(actor, {
      ...(await invoices.newDraftDefaults("2026-11-20")),
      contactId,
      lines: [{ description: "Kurs", quantity: 1000, unit: "Psch.", unitPrice: 100_00, taxRate: 1900, kost1Id }],
    });
    const { id: invoiceId } = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    const bar = (wahl: { kost1Id?: string; kost2Id?: string }) =>
      kasse.createCashInvoiceEntry(
        actor,
        { invoiceId, date: "2026-11-28", amount: 119_00, extra: { amount: 5_95, steuer: { behandlung: "regulaer", steuersatz: 1900 }, ...wahl } },
        today,
      );
    await expect(bar({})).rejects.toThrow(/^Weitere Einnahme ohne Sphäre\./);
    expect(await sql`select id from cash_entries`).toHaveLength(0);
    await bar(trinkgeld);
    expect([await ertrag("wirtschaftlich"), await ertrag("ideell"), await ertrag("ohneZuordnung")]).toEqual([100_00, 5_00, 0]);
    // Eigene Kostenstellen, nicht die der Rechnung: KOST1 und KOST2 am Erlös, an der Steuer nur KOST1
    const zeilen = await sql`select kost1, kost2 from journal_lines where entry_id =
      (select journal_entry_id from cash_entries where kind = 'einnahme') order by kost1 nulls first, kost2 nulls first`;
    expect(zeilen.map((z) => [z.kost1, z.kost2])).toEqual([
      [null, null],
      ["1", null],
      ["1", "FEST"],
    ]);
  });
});
