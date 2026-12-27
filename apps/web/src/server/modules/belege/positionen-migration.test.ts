import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { altbestandSchreiben, leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "./test-kontierung.ts";

/*
 * Migration 0352 (#1975, docs/adr/belege-positionen.md): Offene Belege aus der Zeit vor den Positionen, mit Kategorie,
 * eigenem Konto und Privatanteil am Beleg, werden zu Positionen. Bedingung: Jede Buchung ergibt danach auf jedem Konto
 * (mit Steuerschlüssel und Bemessungsgrundlage) dasselbe wie vorher.
 *
 * Je Fall entstehen zwei gleiche Entwürfe im Stand der bisherigen Version: Kategorie, Konto und Privatanteil am Beleg,
 * keine Positionen. Der erste wird so gebucht, wie Haben einen solchen Beleg bucht (Kategorie und Prozentsatz, wie vor dem
 * Update); danach läuft die Migration, die nur den zweiten, offenen Beleg umstellt, und er wird aus seinen Positionen
 * gebucht. Verglichen werden alle Buchungen beider Belege Konto für Konto, auch die Freigabe der Vorsteuer bei späterer
 * Leistung.
 */

const MIGRATION = readFileSync(new URL("../../../../drizzle/0352_belege_positionen.sql", import.meta.url), "utf8");

type Fall = {
  name: string;
  category: string;
  privateShare?: number;
  amounts: { taxRate: 1900 | 700 | 0; net: number; tax: number; originalNet?: number; originalTax?: number; vorsteuerAnteil?: number | null }[];
  extra?: Record<string, unknown>;
  eigenesKonto?: boolean;
};

const FAELLE: Fall[] = [
  {
    // Das Telefon-Beispiel aus #1975: Internet 33,60 € netto zu 25 % privat
    name: "Privatanteil 25 % (Internet)",
    category: "internet",
    privateShare: 25,
    amounts: [{ taxRate: 1900, net: 3_360, tax: 638 }],
  },
  {
    // Je Position nach Netto verteilt bekäme die Entnahme 0,47 € statt 0,48 € Steuer; die Migration rundet wie der Beleg
    name: "Privatanteil mit halbem Cent in der Steuer",
    category: "telefon",
    privateShare: 25,
    amounts: [{ taxRate: 1900, net: 1_001, tax: 190 }],
  },
  {
    name: "Privatanteil 40 % über zwei Sätze, privat bezahlt",
    category: "telefon",
    privateShare: 40,
    amounts: [
      { taxRate: 1900, net: 853, tax: 162 },
      { taxRate: 700, net: 1_999, tax: 140 },
    ],
    extra: { payment: "privat" },
  },
  { name: "Bewirtung (70 % abziehbar, gebucht über die Kategorie)", category: "bewirtung", amounts: [{ taxRate: 1900, net: 8_403, tax: 1_597 }] },
  {
    name: "Fremdwährung mit Privatanteil",
    category: "software",
    privateShare: 20,
    amounts: [{ taxRate: 0, net: 0, tax: 0, originalNet: 9_999, originalTax: 0 }],
    extra: { currency: "USD", exchangeRate: "1,0812" },
  },
  {
    name: "§ 13b mit Privatanteil",
    category: "fremdleistung",
    privateShare: 30,
    amounts: [{ taxRate: 1900, net: 10_001, tax: 1_900 }],
    extra: { reverseCharge: "eu" },
  },
  {
    name: "Vorsteueranteil § 15 Abs. 4 mit Privatanteil",
    category: "sonstiges",
    privateShare: 10,
    amounts: [{ taxRate: 1900, net: 12_345, tax: 2_346, vorsteuerAnteil: 6_000 }],
  },
  { name: "Gutschrift mit Privatanteil", category: "telefon", privateShare: 25, amounts: [{ taxRate: 1900, net: -1_001, tax: -190 }] },
  {
    name: "Innergemeinschaftlicher Erwerb mit Privatanteil",
    category: "buero",
    privateShare: 50,
    amounts: [{ taxRate: 700, net: 5_001, tax: 350 }],
    extra: { reverseCharge: "ig_erwerb", supplierUstId: "NL123456789B01" },
  },
  { name: "Eigenes Konto", category: "software", amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }], eigenesKonto: true },
  {
    name: "Anlage",
    category: "anlage",
    amounts: [{ taxRate: 1900, net: 150_000, tax: 28_500 }],
    extra: { asset: { name: "Rechner", kind: "edv", method: "digital", usefulLifeMonths: null } },
  },
  { name: "Einfuhrumsatzsteuer", category: "einfuhrumsatzsteuer", amounts: [{ taxRate: 0, net: 1_234, tax: 0 }] },
  // 1 % von 0,20 € ergibt 0 Cent: keine Entnahme, eine Position
  { name: "Privatanteil ohne Cent", category: "telefon", privateShare: 1, amounts: [{ taxRate: 700, net: 20, tax: 1 }] },
  {
    // Vorsteuer erst im Oktober abziehbar: gebucht wird auch die Freigabe
    name: "Leistung erst nach dem Belegdatum, mit Privatanteil",
    category: "telefon",
    privateShare: 40,
    amounts: [{ taxRate: 1900, net: 4_999, tax: 950 }],
    extra: { serviceFrom: "2026-10-01", serviceTo: "2026-10-31" },
  },
  {
    name: "Fremdwährung zu 19 % mit Steuer und Privatanteil",
    category: "telefon",
    privateShare: 25,
    amounts: [{ taxRate: 1900, net: 0, tax: 0, originalNet: 3_333, originalTax: 633 }],
    extra: { currency: "USD", exchangeRate: "1,0812" },
  },
  {
    name: "§ 13b Drittland mit Privatanteil über zwei Sätze",
    category: "fremdleistung",
    privateShare: 15,
    amounts: [
      { taxRate: 1900, net: 7_777, tax: 1_478 },
      { taxRate: 700, net: 3_333, tax: 233 },
    ],
    extra: { reverseCharge: "drittland" },
  },
  {
    name: "Ganz privat über zwei Sätze",
    category: "internet",
    privateShare: 100,
    amounts: [
      { taxRate: 1900, net: 1_001, tax: 190 },
      { taxRate: 700, net: 501, tax: 35 },
    ],
  },
  {
    name: "Vorsteueranteil je Satz mit Privatanteil",
    category: "sonstiges",
    privateShare: 33,
    amounts: [
      { taxRate: 1900, net: 9_999, tax: 1_900, vorsteuerAnteil: 3_333 },
      { taxRate: 700, net: 4_444, tax: 311, vorsteuerAnteil: null },
    ],
  },
];

const EIGENES_KONTO = { SKR03: "4999", SKR04: "6999" } as const;

describe.skipIf(!testDatabaseUrl)("Migration 0352: offene Belege werden Positionen, ihre Buchung bleibt (Postgres, #1975)", () => {
  let documents: typeof import("./documents.ts");
  let konten: typeof import("../eigene-konten/index.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    konten = await import("../eigene-konten/index.ts");
    reports = await import("../auswertungen/reports.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", kleinunternehmer = false) {
    await leeren(sql)`truncate document_cancellations, vat_returns, write_offs, allocations, cash_entries, asset_depreciations, assets,
      journal_lines, journal_entries, document_splits, document_amounts, documents, own_accounts, exchange_rates, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen}, ${kleinunternehmer})`;
    return konten.createOwnAccount(actor, { account: EIGENES_KONTO[kontenrahmen], name: "Software: Entwicklung", parentCategory: "software" });
  }

  /** Ein Entwurf im Stand vor dem Update: Kategorie, Konto und Privatanteil am Beleg, keine Positionen */
  async function altEntwurf(fall: Fall, eigenesKonto: string): Promise<string> {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 40]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `alt-${fileSeq}.jpg` });
    const ownAccountId = fall.eigenesKonto ? eigenesKonto : null;
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Lieferant GmbH",
        supplierUstId: "",
        invoiceNumber: `L-${fileSeq}`,
        documentDate: "2026-09-15",
        dueDate: null,
        category: fall.category,
        ownAccountId,
        payment: "bank",
        note: "",
        privateShare: 0,
        amounts: fall.amounts,
        ...fall.extra,
      } as never),
    );
    // Zurück in die Form der bisherigen Version: die Kontierung am Beleg, ohne Positionen
    await sql`delete from document_splits where document_id = ${id}`;
    await altbestandSchreiben(
      sql,
      (tx) =>
        tx`update documents set category = ${fall.category}, own_account_id = ${ownAccountId}, private_share = ${fall.privateShare ?? 0} where id = ${id}`,
    );
    return id;
  }

  /** Salden aller Buchungen des Belegs (Beleg und Freigabe) je Konto und Steuerschlüssel, dazu die Bemessungsgrundlage */
  async function salden(id: string) {
    const rows = await sql<{ source_type: string; account: string; tax_code: string | null; saldo: number; basis: number }[]>`
      select e.source_type, l.account, l.tax_code, sum(l.debit - l.credit)::int as saldo, coalesce(sum(l.basis), 0)::int as basis
        from journal_lines l join journal_entries e on e.id = l.entry_id
       where e.source_id = ${id} and e.reverses_id is null
       group by e.source_type, l.account, l.tax_code order by e.source_type, l.account, l.tax_code`;
    return rows.map((r) => ({ ...r })).filter((r) => r.saldo !== 0 || r.basis !== 0);
  }

  async function migrieren() {
    await sql.begin(async (tx) => {
      for (const statement of MIGRATION.split("--> statement-breakpoint")) await tx.unsafe(statement);
    });
  }

  for (const [kontenrahmen, versteuerung, kleinunternehmer] of [
    ["SKR03", "soll", false],
    ["SKR03", "ist", false],
    ["SKR04", "soll", false],
    ["SKR04", "ist", false],
    ["SKR03", "ist", true],
  ] as const) {
    it(`${kontenrahmen}, ${versteuerung}${kleinunternehmer ? ", Kleinunternehmer" : ""}: jede Buchung bleibt Konto für Konto gleich`, async () => {
      const eigenesKonto = await reset(kontenrahmen, versteuerung, kleinunternehmer);
      // Als Kleinunternehmer bucht Haben weder den Erwerb (Erwerbsschwelle, § 1a Abs. 3 UStG) noch Einfuhrumsatzsteuer für sich
      const faelle = FAELLE.filter((fall) => !kleinunternehmer || (fall.extra?.reverseCharge !== "ig_erwerb" && fall.category !== "einfuhrumsatzsteuer"));
      const paare = [];
      for (const fall of faelle) paare.push({ fall, vorher: await altEntwurf(fall, eigenesKonto), nachher: await altEntwurf(fall, eigenesKonto) });
      for (const { vorher } of paare) await documents.bookDocument(actor, vorher);

      await migrieren();

      for (const { fall, vorher, nachher } of paare) {
        const [doc] = await sql`select category, own_account_id, private_share from documents where id = ${nachher}`;
        expect(doc, fall.name).toEqual({ category: null, own_account_id: null, private_share: 0 });
        // Der gebuchte Beleg bleibt, wie er ist: Kategorie am Beleg, keine Positionen
        expect(await sql`select count(*)::int as n from document_splits where document_id = ${vorher}`, fall.name).toEqual([{ n: 0 }]);
        await documents.bookDocument(actor, nachher);
        const erwartet = await salden(vorher);
        expect(erwartet.length, fall.name).toBeGreaterThan(0);
        expect(await salden(nachher), fall.name).toEqual(erwartet);
      }
    }, 120_000);
  }

  // Privat bezahlt, damit auch die EÜR bei Ist jeden Beleg im Jahr zählt; dazu Bewirtung mit Privatanteil und ganz privat
  const BEZAHLT: Fall[] = (
    [
      ...FAELLE,
      { name: "Bewirtung mit Privatanteil", category: "bewirtung", privateShare: 33, amounts: [{ taxRate: 1900, net: 8_403, tax: 1_597 }] },
      { name: "Ganz privat", category: "telefon", privateShare: 100, amounts: [{ taxRate: 1900, net: 999, tax: 190 }] },
    ] satisfies Fall[]
  ).map((fall: Fall) => ({ ...fall, extra: { ...fall.extra, payment: "privat" } }));

  /** Listen in fester Reihenfolge: Belege gleichen Datums und Lieferanten ordnen die Nebenbücher nach ihrer zufälligen ID */
  const sortiert = (wert: unknown): unknown => {
    if (Array.isArray(wert)) return wert.map(sortiert).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    if (wert && typeof wert === "object") return Object.fromEntries(Object.entries(wert).map(([key, value]) => [key, sortiert(value)]));
    return wert;
  };

  /** EÜR des Jahres und Voranmeldung des Belegmonats und des Monats der späteren Leistung, ohne Kennungen und Nummern der Belege */
  async function auswertung() {
    const euer = await reports.euerForYear(2026);
    const september = await figures.computeVatFigures({ year: 2026, month: 9 });
    const oktober = await figures.computeVatFigures({ year: 2026, month: 10 });
    return sortiert(JSON.parse(JSON.stringify({ euer, september, oktober }, (key, value) => (/^(id|number)$|Id$/.test(key) ? undefined : value))));
  }

  for (const [kontenrahmen, versteuerung] of [
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const) {
    it(`${kontenrahmen}, ${versteuerung}: EÜR und Voranmeldung (September und Oktober) bleiben gleich`, async () => {
      let eigenesKonto = await reset(kontenrahmen, versteuerung);
      const vorher = [];
      for (const fall of BEZAHLT) vorher.push(await altEntwurf(fall, eigenesKonto));
      for (const id of vorher) await documents.bookDocument(actor, id);
      const erwartet = await auswertung();

      eigenesKonto = await reset(kontenrahmen, versteuerung);
      const nachher = [];
      for (const fall of BEZAHLT) nachher.push(await altEntwurf(fall, eigenesKonto));
      await migrieren();
      for (const id of nachher) await documents.bookDocument(actor, id);
      expect(await auswertung()).toEqual(erwartet);
    }, 120_000);
  }

  it("spaltet den Privatanteil je Satz als Position ab, mit dem Netto laut Beleg bei Fremdwährung", async () => {
    const eigenesKonto = await reset("SKR03", "soll");
    const telefon = await altEntwurf(FAELLE[2]!, eigenesKonto);
    const usd = await altEntwurf(FAELLE[4]!, eigenesKonto);
    await migrieren();
    const positionen = (id: string) =>
      sql`select position, category, tax_rate, net, tax, original_net::int as original_net from document_splits where document_id = ${id} order by position`;
    expect(await positionen(telefon)).toEqual([
      { position: 1, category: "telefon", tax_rate: 1900, net: 512, tax: 97, original_net: null },
      { position: 2, category: "privatentnahme", tax_rate: 1900, net: 341, tax: 65, original_net: null },
      { position: 3, category: "telefon", tax_rate: 700, net: 1_199, tax: 84, original_net: null },
      { position: 4, category: "privatentnahme", tax_rate: 700, net: 800, tax: 56, original_net: null },
    ]);
    // 99,99 USD zum Kurs 1,0812 sind 92,48 €; 20 % privat
    expect(await positionen(usd)).toEqual([
      { position: 1, category: "software", tax_rate: 0, net: 7_398, tax: 0, original_net: 7_999 },
      { position: 2, category: "privatentnahme", tax_rate: 0, net: 1_850, tax: 0, original_net: 2_000 },
    ]);
  });

  it("teilt auch ein Netto laut Beleg jenseits von int4, etwa in Forint", async () => {
    // original_net ist bigint (HUF, JPY); der private Teil von 30 Mio. Forint zu 80 % passt nicht in integer
    const eigenesKonto = await reset("SKR03", "soll");
    const huf = await altEntwurf(
      {
        name: "Forint",
        category: "software",
        privateShare: 80,
        amounts: [{ taxRate: 0, net: 0, tax: 0, originalNet: 3_000_000_000, originalTax: 0 }],
        extra: { currency: "HUF", exchangeRate: "400,00" },
      },
      eigenesKonto,
    );
    await migrieren();
    expect(
      await sql`select category, net, original_net::bigint::text as original_net from document_splits where document_id = ${huf} order by position`,
    ).toEqual([
      { category: "software", net: 1_500_000, original_net: "600000000" },
      { category: "privatentnahme", net: 6_000_000, original_net: "2400000000" },
    ]);
  });

  it("lässt gebuchte und schon aufgeteilte Belege unberührt und hält die Hash-Kette", async () => {
    const eigenesKonto = await reset("SKR04", "ist");
    const gebucht = await altEntwurf(FAELLE[0]!, eigenesKonto);
    await documents.bookDocument(actor, gebucht);
    const aufgeteilt = await altEntwurf(FAELLE[0]!, eigenesKonto);
    await sql`update documents set category = null, private_share = 0 where id = ${aufgeteilt}`;
    await sql`insert into document_splits (document_id, position, category, tax_rate, net, tax)
      values (${aufgeteilt}, 1, 'internet', 1900, 2000, 380), (${aufgeteilt}, 2, 'telefon', 1900, 1360, 258)`;
    const vorher = await sql`select * from document_splits order by document_id, position`;
    await migrieren();
    expect(await sql`select * from document_splits order by document_id, position`).toEqual(vorher);
    expect(await sql`select category, private_share from documents where id = ${gebucht}`).toEqual([{ category: "internet", private_share: 25 }]);
    // Nur die Belege dieses Falls: die Siegel der Fälle davor zeigen nach dem Leeren der Tabellen auf nichts mehr
    expect(await sql`select art, befund from haben_integrity_problems(100) where zeile in (${gebucht}, ${aufgeteilt})`).toEqual([]);
  });
});
