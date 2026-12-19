import { JOURNAL_KENNZAHLEN, type JournalKennzahlen } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

/*
 * Umsatzsteuer je Betrieb (#484, Stufe 2a-3): Ein Einzelunternehmer mit den Betrieben Photovoltaik (für Zeilen ohne KOST1) und
 * Lehre, dazu eine KOST1 ohne Betrieb. Gebucht wird über die Module wie im Betrieb: Rechnungen mit Positionen in beiden Betrieben und
 * mit Gesamtrabatt, Teilzahlungen, ein Beleg mit Positionen in zwei Betrieben, ein Beleg ohne KOST1, Direktbuchungen und die
 * Privatnutzung eines Fahrzeugs. Die erwarteten Werte sind von Hand aus den Beträgen unten gerechnet, nicht aus dem Bericht.
 */

type Profil = { kr: "SKR03" | "SKR04"; versteuerung: "ist" | "soll" };
const PROFILE: Profil[] = [
  { kr: "SKR03", versteuerung: "soll" },
  { kr: "SKR04", versteuerung: "ist" },
];

/** Nur die Kennzahlen, die nicht 0 sind */
const ohneNull = (k: JournalKennzahlen) => Object.fromEntries(Object.entries(k).filter(([, v]) => v !== 0));

describe.skipIf(!testDatabaseUrl).each(PROFILE)("Umsatzsteuer je Betrieb (Postgres, #484, $kr $versteuerung)", (p) => {
  const ist = p.versteuerung === "ist";
  let bericht: typeof import("./betriebe-umsatzsteuer.ts").betriebeUmsatzsteuer;
  let figures: typeof import("../umsatzsteuer/index.ts");
  let bank: typeof import("../bank/index.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let documents: typeof import("../belege/documents.ts");
  let assets: typeof import("../buchhaltung/assets.ts");
  let sql: postgres.Sql;
  const actor = "betriebe-ust";
  let lauf = 0;
  let pv: string;
  let lehre: string;
  let kost: Record<"PV" | "LEHRE" | "ALT", string>;

  beforeAll(async () => {
    sql = await setupTestDb();
    bericht = (await import("./betriebe-umsatzsteuer.ts")).betriebeUmsatzsteuer;
    figures = await import("../umsatzsteuer/index.ts");
    bank = await import("../bank/index.ts");
    invoices = await import("../rechnungen/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    documents = await import("../belege/documents.ts");
    assets = await import("../buchhaltung/assets.ts");
    await leeren(
      sql,
    )`truncate vat_return_submissions, vat_returns, asset_depreciations, assets, document_cancellations, document_settlements, write_offs, allocations,
      cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, document_amounts, document_splits, documents,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, cost_centers, betriebe, company cascade`;
    await sql`insert into company (id, name, rechtsform, mehrere_betriebe, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, kontenrahmen, versteuerung)
      values (1, 'Testfirma', 'einzelunternehmen', true, 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '0941 1', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', ${p.kr}, ${p.versteuerung})`;
    const betrieb = async (name: string, einkunftsart: string, isFallback: boolean) =>
      (
        await sql<
          { id: string }[]
        >`insert into betriebe (name, einkunftsart, is_fallback, created_by) values (${name}, ${einkunftsart}, ${isFallback}, 'test') returning id`
      )[0]!.id;
    pv = await betrieb("Photovoltaik", "gewerbe", true);
    lehre = await betrieb("Lehrtätigkeit", "selbstaendig", false);
    const kostenstelle = async (code: string, betriebId: string | null) =>
      (
        await sql<
          { id: string }[]
        >`insert into cost_centers (dimension, code, name, betrieb_id, created_by) values ('kost1', ${code}, ${code}, ${betriebId}, 'test') returning id`
      )[0]!.id;
    kost = { PV: await kostenstelle("PV1", pv), LEHRE: await kostenstelle("LEHRE", lehre), ALT: await kostenstelle("ALT", null) };
    await daten();
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function umsatz(datum: string, betrag: number) {
    const euro = (Math.abs(betrag) / 100).toFixed(2).replace(".", ",");
    const [jahr, monat, tag] = datum.split("-");
    const csv =
      `"Girokonto";"DE89 3704 0044 0532 0130 00"\n\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `"${tag}.${monat}.${jahr!.slice(2)}";"${tag}.${monat}.${jahr!.slice(2)}";"Gebucht";"Nordwerk Software GmbH";"Testfirma";"Zahlung ${++lauf}";"${betrag < 0 ? "Ausgang" : "Eingang"}";"DE02100100100006820101";"${betrag < 0 ? "-" : ""}${euro}";"";"";""\n`;
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: `ust-${lauf}.csv` }, null);
    return (await sql`select id from bank_transactions where purpose = ${`Zahlung ${lauf}`}`)[0]!.id as string;
  }

  async function rechnung(datum: string, lines: { preis: number; satz: number; kost?: string }[], extra: Record<string, unknown> = {}) {
    const kontakt = await stammdaten.createContact(actor, {
      kundennummer: "",
      name: `Nordwerk Software GmbH ${++lauf}`,
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "rechnung@nordwerk.example",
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
        ...(l.kost ? { kost1Id: kost[l.kost as keyof typeof kost] } : {}),
      })),
      ...extra,
    } as never);
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  async function beleg(datum: string, net: number, positions: { net: number; kost?: keyof typeof kost }[] | null) {
    lauf++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, lauf % 256, Math.floor(lauf / 256), 77]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `ust-${lauf}.jpg` });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Stadtwerke Beispiel GmbH",
        supplierUstId: "",
        invoiceNumber: `U-${lauf}`,
        documentDate: datum,
        dueDate: null,
        payment: "bank",
        note: "",
        category: "software",
        amounts: [{ taxRate: 1900, net, tax: Math.round(net * 0.19) }],
        ...(positions
          ? { positions: positions.map((x) => ({ category: "software", taxRate: 1900, net: x.net, ...(x.kost ? { kost1Id: kost[x.kost] } : {}) })) }
          : {}),
      } as never),
    );
    await documents.bookDocument(actor, id);
  }

  /** Alle Buchungen im September 2026; bei Ist die erste Hälfte der Rechnung im September, die zweite im Oktober */
  async function daten() {
    // R1 (brutto 134,70 €): 19 % 60 € Photovoltaik und 40 € Lehre, 7 % 10 € Photovoltaik, 0 % 5 € Lehre
    const r1 = await rechnung("2026-09-05", [
      { preis: 6_000, satz: 1900, kost: "PV" },
      { preis: 4_000, satz: 1900, kost: "LEHRE" },
      { preis: 1_000, satz: 700, kost: "PV" },
      { preis: 500, satz: 0, kost: "LEHRE" },
    ]);
    // R2: 70 € Photovoltaik und 30 € Lehre, 10 % Gesamtrabatt: 63 € und 27 € mit 11,97 € und 5,13 € Steuer
    const r2 = await rechnung(
      "2026-09-06",
      [
        { preis: 7_000, satz: 1900, kost: "PV" },
        { preis: 3_000, satz: 1900, kost: "LEHRE" },
      ],
      { discount: { kind: "prozent", value: 1000 } },
    );
    if (ist) {
      await bank.allocate(actor, { kind: "invoice", transactionId: await umsatz("2026-09-20", 6_735), invoiceId: r1.id, amount: 6_735 });
      await bank.allocate(actor, { kind: "invoice", transactionId: await umsatz("2026-10-05", 6_735), invoiceId: r1.id, amount: 6_735 });
      await bank.allocate(actor, { kind: "invoice", transactionId: await umsatz("2026-09-21", 10_710), invoiceId: r2.id, amount: 10_710 });
    }
    // Belege: 100 € netto in zwei Betrieben (Vorsteuer 11,40 € und 7,60 €), 50 € ohne KOST1, 10 € auf die KOST1 ohne Betrieb
    await beleg("2026-09-10", 10_000, [
      { net: 6_000, kost: "PV" },
      { net: 4_000, kost: "LEHRE" },
    ]);
    await beleg("2026-09-11", 5_000, null);
    await beleg("2026-09-12", 1_000, [{ net: 1_000, kost: "ALT" }]);
    // Direktbuchung: Einnahme 120 € brutto (100,84 € und 19,16 €) in der Photovoltaik; eine Ausgabe mit Vorsteuer bucht Haben nur über einen Beleg
    await bank.allocate(actor, {
      kind: "kategorie",
      transactionId: await umsatz("2026-09-15", 12_000),
      amount: 12_000,
      kategorie: { kategorie: "erloese", steuersatz: 1900 },
      kost1Id: kost.PV,
    });
    // Privatnutzung: 1 % von 50.000 € mit Abschlag für nicht abziehbare Kosten, 400 € Bemessungsgrundlage im Monat, ohne Journalbuchung
    await assets.createAsset(actor, {
      name: "Firmenwagen",
      kind: "kfz",
      method: "linear",
      acquisitionDate: "2023-01-10",
      cost: 3_600_000,
      usefulLifeMonths: 72,
      openingDate: "2025-01-01",
      openingBookValue: 2_400_000,
      disposalDate: null,
      privateUse: { listPrice: 5_000_000, drive: "verbrenner", rate: 100, vat: true },
      note: "",
    });
  }

  const september = { year: 2026, month: 9 };
  const aktiv = async (period = september) => {
    const daten = await bericht(period);
    if (!daten) throw new Error("Bericht fehlt");
    return daten;
  };
  const gruppe = async (id: string, period = september) => (await aktiv(period)).gruppen.find((g) => g.gruppe === id)!;

  it("ordnet jede Kennzahl dem Betrieb ihrer Buchungszeilen zu; Photovoltaik, Lehre, KOST1 ohne Betrieb und Ohne KOST1", async () => {
    const { gruppen } = await aktiv();
    expect(gruppen.map((g) => [g.name, g.hinweis])).toEqual([
      ["Photovoltaik", null],
      ["Lehrtätigkeit", null],
      ["KOST1 ohne Betrieb", null],
      ["Ohne KOST1", "Gehört zu Photovoltaik"],
    ]);
    // R1 bei Ist zur Hälfte (60 € → 30 €, 40 € → 20 €, 10 € → 5 €, 5 € → 2,50 €), R2 voll, Direkteinnahme 100,84 € mit 19,16 €
    expect(ohneNull((await gruppe(pv)).kennzahlen)).toEqual(
      ist ? { kz81: 19_384, tax81: 3_683, kz86: 500, tax86: 35, kz66: 1_140 } : { kz81: 22_384, tax81: 4_253, kz86: 1_000, tax86: 70, kz66: 1_140 },
    );
    expect(ohneNull((await gruppe(lehre)).kennzahlen)).toEqual(
      ist ? { kz81: 4_700, tax81: 893, kz87: 250, kz66: 760 } : { kz81: 6_700, tax81: 1_273, kz87: 500, kz66: 760 },
    );
    expect(ohneNull((await aktiv()).gruppen.find((g) => g.gruppe === "ohneBetrieb")!.kennzahlen)).toEqual({ kz66: 190 });
  });

  it("legt den Rest außerhalb des Journals (Privatnutzung des Fahrzeugs) nach „Ohne KOST1“, neben die Zeilen ohne KOST1", async () => {
    const daten = await aktiv();
    expect(ohneNull(daten.rest!)).toEqual({ kz81: 40_000, tax81: 7_600 });
    expect(ohneNull((await gruppe("ohneKost1")).kennzahlen)).toEqual({ kz81: 40_000, tax81: 7_600, kz66: 950 });
  });

  it("ergibt je Kennzahl in der Summe der Gruppen die Voranmeldung wie gebucht, auch im Quartal und im Oktober", async () => {
    for (const period of [september, { year: 2026, month: 43 }, { year: 2026, month: 10 }]) {
      const daten = await aktiv(period);
      const voranmeldung = await figures.computeVatFigures(period);
      for (const feld of JOURNAL_KENNZAHLEN) {
        expect(
          daten.gruppen.reduce((s, g) => s + g.kennzahlen[feld], 0),
          `${period.month} ${feld}`,
        ).toBe(voranmeldung[feld]);
        expect(daten.gesamt.kennzahlen[feld], `${period.month} gesamt ${feld}`).toBe(voranmeldung[feld]);
      }
    }
  });

  it("zählt bei Ist die zweite Hälfte der Teilzahlung im Oktober; bei Soll ist der Oktober leer", async () => {
    const oktober = await aktiv({ year: 2026, month: 10 });
    const { gruppen } = oktober;
    // Der Rest ist im Oktober die Privatnutzung des Fahrzeugs, wie im September
    expect(ohneNull(gruppen.find((g) => g.gruppe === pv)!.kennzahlen)).toEqual(ist ? { kz81: 3_000, tax81: 570, kz86: 500, tax86: 35 } : {});
    expect(ohneNull(gruppen.find((g) => g.gruppe === lehre)!.kennzahlen)).toEqual(ist ? { kz81: 2_000, tax81: 380, kz87: 250 } : {});
  });

  it("rechnet die Zahllast je Gruppe; die Summe weicht von Kz 83 nur um das Abschneiden auf volle Euro ab", async () => {
    const daten = await aktiv();
    const zahllast = (g: string) => daten.gruppen.find((x) => x.gruppe === g)!.zahllast;
    // Umsatzsteuer minus Vorsteuer je Gruppe, von Hand aus den Beträgen oben
    expect(zahllast(pv)).toBe(ist ? 3_683 + 35 - 1_140 : 4_253 + 70 - 1_140);
    expect(zahllast(lehre)).toBe(ist ? 893 - 760 : 1_273 - 760);
    expect(zahllast("ohneBetrieb")).toBe(-190);
    expect(zahllast("ohneKost1")).toBe(7_600 - 950);
    expect(daten.gruppen.reduce((s, g) => s + g.zahllast, 0)).toBe(daten.gesamt.zahllast);
    expect(daten.gesamt.umsatzsteuer - daten.gesamt.vorsteuer).toBe(daten.gesamt.zahllast);
    // Kz 81 insgesamt in vollen Euro: 640 bzw. 690 €, davon 19 %; die gebuchte Steuer liegt 0,16 € darüber
    expect(daten.kz83.rundung).toBe(-16);
    expect(daten.kz83.sondervorauszahlung).toBe(0);
    expect(daten.kz83.voranmeldung).toBe(daten.gesamt.zahllast - 16);
    expect(daten.kz83.voranmeldung).toBe(ist ? 12_160 + 35 - 3_040 : 13_110 + 70 - 3_040);
  });

  it("zeigt eine gesendete Anmeldung nur, wenn ihre Kz 83 von der Voranmeldung und der gebuchten Steuer abweicht", async () => {
    const { kz83 } = await aktiv();
    const sent = async (wert: number) => {
      await sql`delete from vat_returns where year = 2026 and month = 9`;
      await sql.begin(async (tx) => {
        await tx`select set_config('haben.actor', 'test', true)`;
        await tx`insert into vat_returns (year, month, status, source, kz83, sent_at) values (2026, 9, 'sent', 'berechnet', ${wert}, now())`;
      });
    };
    await sent(kz83.voranmeldung);
    expect((await aktiv()).kz83.gesendet).toBeNull();
    await sent(kz83.voranmeldung + 5_000);
    expect((await aktiv()).kz83.gesendet).toMatchObject({ kz83: kz83.voranmeldung + 5_000 });
    await sql`delete from vat_returns where year = 2026 and month = 9`;
    expect((await aktiv()).kz83.gesendet).toBeNull();
  });

  it("liefert ohne eingeschaltete Betriebe keinen Bericht (andere Rechtsformen schließt betriebeAktiv aus, die Rechtsform lässt sich nach der ersten Buchung nicht mehr ändern)", async () => {
    await sql`update company set mehrere_betriebe = false`;
    expect(await bericht(september)).toBeNull();
    await sql`update company set mehrere_betriebe = true`;
    expect(await bericht(september)).not.toBeNull();
  });
});
