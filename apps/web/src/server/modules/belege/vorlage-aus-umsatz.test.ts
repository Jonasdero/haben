import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { positionenDerReihe } from "./vorlage-aus-umsatz.ts";

/*
 * „Als Dauerbeleg anlegen“ an einer regelmäßigen Abbuchung (#4063): was das Formular aus der Reihe und ihrem letzten Beleg
 * übernimmt. Welche Umsätze eine Reihe sind, prüft bank/abbuchungsreihen.test.ts.
 */

describe("Positionen aus dem letzten Beleg (#4063)", () => {
  const zeile = (net: number, tax: number, taxRate = 1900, category: string | null = "software", ownAccountId: string | null = null) => ({
    taxRate,
    net,
    tax,
    category,
    ownAccountId,
  });

  it("übernimmt Beträge und Steuer, wenn der Beleg zum abgebuchten Betrag passt", () => {
    expect(positionenDerReihe(4_900, [zeile(4_118, 782)], true)).toEqual([zeile(4_118, 782)]);
    // Zwei Positionen mit gleichem Satz und gleicher Kategorie stehen in einer Vorlage einmal
    expect(positionenDerReihe(4_900, [zeile(3_000, 570), zeile(1_118, 212)], true)).toEqual([zeile(4_118, 782)]);
    expect(positionenDerReihe(6_040, [zeile(4_118, 782), zeile(1_065, 75, 700, "literatur")], true)).toEqual([
      zeile(4_118, 782),
      zeile(1_065, 75, 700, "literatur"),
    ]);
  });

  it.each([
    ["anderer Betrag", [zeile(5_000, 950)], true, "software"],
    ["Fremdwährung", [zeile(4_900, 0, 0)], false, "software"],
    ["anderer Steuersatz", [zeile(4_224, 676, 1600)], true, "software"],
    ["Anlagegut", [zeile(4_118, 782, 1900, "anlage")], true, ""],
    ["Privatanteil", [zeile(2_118, 402), zeile(2_000, 380, 1900, "privatentnahme")], true, ""],
    ["zwei Kategorien, anderer Betrag", [zeile(4_118, 782), zeile(1_000, 190, 1900, "telefon")], true, ""],
    ["noch kein Beleg", [], false, ""],
  ])("sonst steht der abgebuchte Betrag ohne Umsatzsteuer da: %s", (_name, zeilen, inlandInEuro, category) => {
    expect(positionenDerReihe(4_900, zeilen, inlandInEuro)).toEqual([zeile(4_900, 0, 0, category)]);
  });
});

describe.skipIf(!testDatabaseUrl)("Vorlage aus einer regelmäßigen Abbuchung (Postgres, #4063)", () => {
  let vorlage: typeof import("./vorlage-aus-umsatz.ts");
  let bank: typeof import("../bank/index.ts");
  let belege: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const HEUTE = "2026-12-20";
  const IBAN = "DE75512108001245126199";
  let konto: string;
  let seq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    vorlage = await import("./vorlage-aus-umsatz.ts");
    bank = await import("../bank/index.ts");
    belege = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate recurring_document_dismissals, recurring_documents, document_cancellations, document_splits, document_amounts, documents,
      own_accounts, contacts, allocations, journal_lines, journal_entries, bank_transactions, bank_imports, bank_accounts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'SKR03', 'ist')`;
    const [row] = await sql<{ id: string }[]>`insert into bank_accounts (name, iban) values ('Geschäftskonto', 'DE89370400440532013000') returning id`;
    konto = row!.id;
  });

  async function abo(tage = ["2026-10-05", "2026-11-05", "2026-12-07"]) {
    const ids: string[] = [];
    for (const tag of tage) {
      seq += 1;
      const [abruf] = await sql<{ id: string }[]>`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
        values (${konto}, 'umsatz.csv', ${String(seq).padStart(64, "0")}, 'swan', 1, 0) returning id`;
      const [row] = await sql<{ id: string }[]>`
        insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
        values (${konto}, ${abruf!.id}, ${tag}, -4900, 'TARIFWERK SOFTWARE GMBH', ${IBAN}, 'Abo', ${`v${seq}`}) returning id`;
      ids.push(row!.id);
    }
    return ids;
  }

  async function belegBuchen(transactionId: string, datum: string, kontakt: string | null = null) {
    seq += 1;
    const [row] = await sql<{ id: string }[]>`
      insert into documents (sha256, filename, mime_type, size, extracted_by, supplier_name, supplier_ust_id, supplier_contact_id, invoice_number, document_date,
        gross, net, tax, payment)
      values (${String(seq).padStart(64, "b")}, 'rechnung.pdf', 'application/pdf', 100, 'hand', 'Tarifwerk Software GmbH', 'DE123456788', ${kontakt},
        ${`TW-${seq}`}, ${datum}, 4900, 4118, 782, 'bank') returning id`;
    await sql`insert into document_amounts (document_id, tax_rate, net, tax) values (${row!.id}, 1900, 4118, 782)`;
    await sql`insert into document_splits (document_id, position, tax_rate, net, tax, category) values (${row!.id}, 1, 1900, 4118, 782, 'software')`;
    await belege.bookDocument(actor, row!.id);
    await bank.allocate(actor, { kind: "document", documentId: row!.id, transactionId, amount: -4_900 });
    return row!.id;
  }

  it("nimmt Lieferant, Kategorie und Steuer vom letzten Beleg und legt nichts an", async () => {
    const [kontakt] = await sql<{ id: string }[]>`insert into contacts (name, is_supplier) values ('Tarifwerk', true) returning id`;
    const ids = await abo();
    await belegBuchen(ids[0]!, "2026-10-01");
    const letzter = await belegBuchen(ids[1]!, "2026-11-01", kontakt!.id);
    // Aus jedem Umsatz der Reihe dieselben Angaben, auch aus einem offenen
    for (const id of ids)
      expect(await vorlage.vorlageAusUmsatz(id, HEUTE)).toEqual({
        transactionId: id,
        beleg: { id: letzter, datum: "2026-11-01" },
        initial: {
          name: "Tarifwerk Software GmbH",
          supplierName: "Tarifwerk Software GmbH",
          supplierUstId: "DE123456788",
          supplierContactId: kontakt!.id,
          reference: "",
          payment: "bank",
          amounts: [{ taxRate: 1900, net: 4_118, tax: 782, category: "software", ownAccountId: null }],
          taxShown: true,
          kleinbetrag: false,
          note: "",
          recurrence: "P1M",
          nextDate: "2027-01-05",
          anchorDay: 5,
          startDate: null,
          endDate: null,
          dueDays: 0,
        },
      });
    expect(await sql`select id from recurring_documents`).toEqual([]);
  });

  it("findet ohne Beleg den Lieferanten über die IBAN, solange sie eindeutig ist", async () => {
    const ids = await abo();
    const [kontakt] = await sql<{ id: string }[]>`
      insert into contacts (name, ust_id, iban, is_supplier) values ('Tarifwerk Software GmbH', 'DE123456788', 'DE75 5121 0800 1245 1261 99', true) returning id`;
    expect((await vorlage.vorlageAusUmsatz(ids[0]!, HEUTE))?.initial).toMatchObject({
      supplierName: "Tarifwerk Software GmbH",
      supplierUstId: "DE123456788",
      supplierContactId: kontakt!.id,
      amounts: [{ taxRate: 0, net: 4_900, tax: 0, category: "" }],
      taxShown: false,
    });
    await sql`insert into contacts (name, iban, is_supplier) values ('Zahlstelle', ${IBAN}, true)`;
    expect((await vorlage.vorlageAusUmsatz(ids[0]!, HEUTE))?.initial).toMatchObject({ supplierName: "TARIFWERK SOFTWARE GMBH", supplierContactId: null });
  });

  it("übernimmt von einer Buchung ohne Beleg nur die Kategorie, nicht die Steuer", async () => {
    const ids = await abo();
    await bank.allocate(actor, { kind: "kategorie", transactionId: ids[2]!, amount: -4_900, kategorie: { kategorie: "versicherung", steuersatz: 0 } });
    expect((await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE))?.initial.amounts).toEqual([
      { taxRate: 0, net: 4_900, tax: 0, category: "versicherung", ownAccountId: null },
    ]);
  });

  it("ein Beleg geht vor eine jüngere Buchung ohne Beleg", async () => {
    const ids = await abo();
    const beleg = await belegBuchen(ids[0]!, "2026-10-01");
    await bank.allocate(actor, { kind: "kategorie", transactionId: ids[2]!, amount: -4_900, kategorie: { kategorie: "versicherung", steuersatz: 0 } });
    expect(await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE)).toMatchObject({ beleg: { id: beleg }, initial: { amounts: [{ category: "software", tax: 782 }] } });
  });

  it("eine aufgehobene Buchung liefert keine Kategorie", async () => {
    const ids = await abo();
    await bank.allocate(actor, { kind: "kategorie", transactionId: ids[2]!, amount: -4_900, kategorie: { kategorie: "versicherung", steuersatz: 0 } });
    const [zuordnung] = await sql<{ id: string }[]>`select id from allocations`;
    await bank.reverseAllocation(actor, zuordnung!.id, HEUTE);
    expect((await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE))?.initial.amounts).toMatchObject([{ category: "" }]);
  });

  it("übernimmt keinen archivierten Lieferanten", async () => {
    const ids = await abo();
    await sql`insert into contacts (name, iban, is_supplier, archived_at) values ('Tarifwerk alt', ${IBAN}, true, now())`;
    expect((await vorlage.vorlageAusUmsatz(ids[0]!, HEUTE))?.initial).toMatchObject({ supplierName: "TARIFWERK SOFTWARE GMBH", supplierContactId: null });
  });

  it.each([
    ["aktives", "SKR03", false, true],
    ["archiviertes", "SKR03", true, false],
    ["nach einem Wechsel des Kontenrahmens fremdes", "SKR04", false, false],
  ])("%s eigenes Konto: Die Kategorie bleibt, das Formular lässt sich unverändert speichern", async (_was, kontenrahmen, archiviert, bleibt) => {
    const eigenes = await (await import("../eigene-konten/index.ts")).createOwnAccount(actor, {
      account: "4926",
      name: "Mobilfunk",
      parentCategory: "telefon",
    });
    const ids = await abo();
    const beleg = await belegBuchen(ids[2]!, "2026-12-01");
    await sql`set session_replication_role = replica`;
    await sql`update document_splits set category = 'telefon', own_account_id = ${eigenes} where document_id = ${beleg}`;
    await sql`update own_accounts set archived_at = case when ${archiviert} then now() end`;
    await sql`update company set kontenrahmen = ${kontenrahmen}`;
    await sql`set session_replication_role = default`;
    const { initial } = (await vorlage.vorlageAusUmsatz(ids[0]!, HEUTE))!;
    expect(initial.amounts).toMatchObject([{ category: "telefon", net: 4_118, tax: 782 }]);
    expect(initial.amounts[0]!.ownAccountId ?? null).toBe(bleibt ? eigenes : null);
    const vertrag = { bytes: new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer<<>>\n%%EOF"), filename: "vertrag.pdf" };
    await expect(belege.createDauerbeleg(actor, initial as Parameters<typeof belege.createDauerbeleg>[1], vertrag)).resolves.toMatchObject({ status: "aktiv" });
  });

  it("schlägt nichts vor, wenn ein Beleg der Reihe aus einem Dauerbeleg stammt, auch bei inzwischen anderem Betrag", async () => {
    const ids = await abo();
    const [dauerbeleg] = await sql<{ id: string }[]>`
      insert into recurring_documents (name, supplier_name, status, amounts, recurrence, anchor_day, next_date, sha256, filename, mime_type, size)
      values ('Zeiterfassung', 'Tarifwerk Software GmbH', 'aktiv', ${JSON.stringify([{ taxRate: 1900, net: 5_000, tax: 950, category: "software" }])}::text::jsonb,
              'P1M', 5, '2027-01-05', ${"a".repeat(64)}, 'vertrag.pdf', 'application/pdf', 100) returning id`;
    const beleg = await belegBuchen(ids[2]!, "2026-12-01");
    expect(await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE)).not.toBeNull();
    await sql`set session_replication_role = replica`;
    await sql`update documents set recurring_document_id = ${dauerbeleg!.id}, recurring_period = '2026-12-01' where id = ${beleg}`;
    await sql`set session_replication_role = default`;
    expect(await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE)).toBeNull();
  });

  it("übernimmt auch festgeschriebene Belege ohne gespeicherte Positionen, mit Privatanteil ohne Kategorie", async () => {
    const ids = await abo();
    const altbeleg = await belegBuchen(ids[2]!, "2026-12-01");
    const werte = async () => (await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE))?.initial.amounts;
    await sql`set session_replication_role = replica`;
    await sql`delete from document_splits where document_id = ${altbeleg}`;
    await sql`update documents set category = 'software' where id = ${altbeleg}`;
    await sql`set session_replication_role = default`;
    expect(await werte()).toMatchObject([{ taxRate: 1900, net: 4_118, tax: 782, category: "software" }]);
    await sql`set session_replication_role = replica`;
    await sql`update documents set private_share = 30 where id = ${altbeleg}`;
    await sql`set session_replication_role = default`;
    expect(await werte()).toMatchObject([{ taxRate: 0, net: 4_900, tax: 0, category: "" }]);
  });

  it("schlägt nichts vor, wenn ein Beleg der Reihe die Steuer nach § 13b schuldet: Ein Dauerbeleg trägt sie nicht", async () => {
    const ids = await abo();
    const beleg = await belegBuchen(ids[1]!, "2026-11-01");
    expect(await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE)).not.toBeNull();
    await sql`set session_replication_role = replica`;
    await sql`update documents set reverse_charge = 'eu' where id = ${beleg}`;
    await sql`set session_replication_role = default`;
    expect(await vorlage.vorlageAusUmsatz(ids[2]!, HEUTE)).toBeNull();
  });

  it("gibt nichts vor, wenn der Umsatz zu keinem Vorschlag gehört", async () => {
    const ids = await abo();
    const [einzeln] = await abo(["2026-12-10"]);
    expect(await vorlage.vorlageAusUmsatz(einzeln!, HEUTE)).toBeNull();
    await bank.dauerbelegNichtVorschlagen(actor, ids[0]!);
    expect(await vorlage.vorlageAusUmsatz(ids[0]!, HEUTE)).toBeNull();
  });
});
