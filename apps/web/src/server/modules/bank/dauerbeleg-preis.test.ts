import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Anders abgebucht als im Dauerbeleg (#4053): „Software“ über 49,00 € (41,18 € und 7,82 € Steuer) zum 12.06.2026, der
 * Lieferant steht mit IBAN in den Kontakten. Namen, Beträge und IBANs sind erfunden.
 */

const KONTO = "DE89370400440532013000";
const LIEFERANT = "DE75512108001245126199";

describe.skipIf(!testDatabaseUrl)("Dauerbeleg mit neuem Preis im Bankabgleich (Postgres, #4053)", () => {
  let bank: typeof import("./index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let dauer: typeof import("../belege/dauerbelege.ts");
  let lauf: typeof import("../belege/dauerbelege-lauf.ts");
  let documents: typeof import("../belege/documents.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    dauer = await import("../belege/dauerbelege.ts");
    lauf = await import("../belege/dauerbelege-lauf.ts");
    documents = await import("../belege/documents.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate document_cancellations, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, recurring_documents, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
  });

  const lieferant = async (iban = LIEFERANT) =>
    (
      await contacts.createContact(actor, {
        kundennummer: "",
        name: "Tarifwerk Software GmbH",
        strasse: "Teststraße 2",
        plz: "93047",
        ort: "Regensburg",
        land: "DE",
        email: "",
        ustId: "",
        iban,
        leitwegId: "",
        defaultFormat: null,
        isCustomer: false,
        isSupplier: true,
      })
    ).id;

  type Vorlage = Partial<import("../belege/dauerbelege.ts").DauerbelegInput>;
  const software = (supplierContactId: string | null, felder: Vorlage = {}) => ({
    name: "Software",
    supplierName: "Tarifwerk Software GmbH",
    supplierUstId: "",
    supplierContactId,
    reference: "",
    payment: "bank" as const,
    amounts: [{ taxRate: 1900 as const, net: 41_18, tax: 7_82, category: "sonstiges" as const }],
    taxShown: true,
    note: "",
    recurrence: "P1M" as const,
    nextDate: "2026-06-12",
    endDate: null,
    dueDays: 0,
    ...felder,
  });
  const anlegen = (eingabe: ReturnType<typeof software>) =>
    dauer.createDauerbeleg(actor, eingabe, { bytes: new TextEncoder().encode(`%PDF-1.4\n% ${eingabe.name}\n%%EOF\n`), filename: "vertrag.pdf" });
  /** Dauerbeleg mit seinem angelegten, ungebuchten Beleg vom 12.06.2026 */
  async function mitBeleg(supplierContactId: string | null, felder: Vorlage = {}) {
    const { id } = await anlegen(software(supplierContactId, felder));
    await lauf.runDueDauerbelege("2026-06-12");
    const [beleg] = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${id}`;
    return { id, belegId: beleg!.id };
  }

  /** Umsatz importieren, Betrag wie im Kontoauszug; gibt seine Id zurück */
  async function abbuchung(betrag: string, tag = "12.06.26", iban = LIEFERANT) {
    const richtung = betrag.startsWith("-") ? "Ausgang" : "Eingang";
    const csv =
      `"Girokonto";"${KONTO}"\n""\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `"${tag}";"${tag}";"Gebucht";"Testfirma";"TWS";"Monatsabo";"${richtung}";"${iban}";"${betrag}";"";"";""\n`;
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: "konto.csv" }, null);
    const [umsatz] = await sql<{ id: string }[]>`select id from bank_transactions order by created_at desc, id limit 1`;
    return umsatz!.id;
  }

  const detail = async (id: string) => (await bank.transactionDetail(id))!;
  const hinweise = async (id: string) => (await detail(id)).dauerbelegPreise.map((p) => [p.name, p.bisher, p.neu]);
  /** Die Aufgabe der Übersicht: Zahl der Abbuchungen, älteste davon und ihre Dauerbelege; ohne Aufgabe `null` */
  const aufgabe = async () => {
    const offen = await bank.umsaetzeMitNeuemPreis();
    return offen && [offen.anzahl, offen.umsatzId, offen.preise.map((p) => p.name)];
  };

  it("59,00 € statt 49,00 €: kein „Buchen und zuordnen“ für den alten Betrag, sondern Hinweis und Aufgabe", async () => {
    const { id, belegId } = await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    // IBAN und Datum ergeben zusammen einen Vorschlag; gebucht würden 49,00 €, 10,00 € blieben offen
    expect((await detail(umsatz)).dauerbelege).toEqual([]);
    expect((await detail(umsatz)).dauerbelegPreise).toEqual([
      { belegId, dauerbelegId: id, name: "Software", termin: "2026-06-12", bisher: 49_00, neu: 59_00, dauerbelegAngepasst: false, uebernehmbar: true },
    ]);
    // Für die Übersicht nur, was sie zeigt
    expect(await bank.umsaetzeMitNeuemPreis()).toEqual({
      anzahl: 1,
      umsatzId: umsatz,
      bookingDate: "2026-06-12",
      preise: [{ name: "Software", bisher: 49_00, neu: 59_00 }],
    });
  });

  it("49,00 € wie im Dauerbeleg: Vorschlag wie bisher, kein Hinweis; der Klick bucht und ordnet zu", async () => {
    const { belegId } = await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-49,00");
    const { dauerbelege, dauerbelegPreise } = await detail(umsatz);
    expect(dauerbelege.map((d) => [d.item.id, d.amount])).toEqual([[belegId, -49_00]]);
    expect(dauerbelegPreise).toEqual([]);
    expect(await aufgabe()).toBeNull();
    await lauf.bookAndAllocateDauerbeleg(actor, { documentId: belegId, transactionId: umsatz });
    expect((await detail(umsatz)).transaction.open).toBe(0);
  });

  // 49,00 € ± 24,50 €; Termin 12.06., also 02.06. bis 22.06.
  it.each([
    ["-39,00", "12.06.26", true],
    ["-73,50", "12.06.26", true],
    ["-73,51", "12.06.26", false],
    ["-24,50", "12.06.26", true],
    ["-24,49", "12.06.26", false],
    ["-59,00", "02.06.26", true],
    ["-59,00", "01.06.26", false],
    ["-59,00", "22.06.26", true],
    ["-59,00", "23.06.26", false],
    ["59,00", "12.06.26", false],
  ])("%s € am %s: am Umsatz und in der Übersicht dieselben Grenzen", async (betrag, tag, erwartet) => {
    await mitBeleg(await lieferant());
    const umsatz = await abbuchung(betrag, tag);
    expect((await detail(umsatz)).dauerbelege).toEqual([]);
    expect(await hinweise(umsatz)).toHaveLength(erwartet ? 1 : 0);
    expect(await aufgabe()).toEqual(erwartet ? [1, umsatz, ["Software"]] : null);
  });

  it("ohne IBAN am Kontakt, ohne Kontakt oder bei anderer IBAN kein Hinweis", async () => {
    await mitBeleg(null);
    await mitBeleg(await lieferant(""), { name: "Ohne IBAN" });
    await mitBeleg(await lieferant("DE12500105170648489890"), { name: "Andere IBAN" });
    const umsatz = await abbuchung("-59,00");
    expect(await hinweise(umsatz)).toEqual([]);
    expect(await aufgabe()).toBeNull();
  });

  it("zwei Dauerbelege desselben Lieferanten: beide, bis einer angepasst ist", async () => {
    const kontakt = await lieferant();
    const { id } = await mitBeleg(kontakt);
    const hosting = { name: "Hosting", amounts: [{ taxRate: 1900 as const, net: 37_82, tax: 7_18, category: "sonstiges" as const }] };
    await mitBeleg(kontakt, hosting);
    const umsatz = await abbuchung("-59,00");
    expect((await hinweise(umsatz)).sort()).toEqual([
      ["Hosting", 45_00, 59_00],
      ["Software", 49_00, 59_00],
    ]);
    expect((await aufgabe())![2]).toHaveLength(2);

    // „Ab jetzt 59,00 €“ gespeichert: Die Aufgabe ist weg, am Umsatz bleibt der alte Beleg zu prüfen
    const neu = { amounts: [{ taxRate: 1900 as const, net: 49_58, tax: 9_42, category: "sonstiges" as const }], nextDate: "2026-07-12" };
    await dauer.updateDauerbeleg(actor, id, software(kontakt, neu), null);
    expect(await aufgabe()).toBeNull();
    expect((await detail(umsatz)).dauerbelegPreise).toMatchObject([{ name: "Software", bisher: 49_00, dauerbelegAngepasst: true, uebernehmbar: false }]);
  });

  it("Beleg auf 59,00 € geändert: Hinweis und Aufgabe weg, jetzt passt der Betrag", async () => {
    const { belegId } = await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    await belegAendern(belegId, { amounts: [{ taxRate: 1900, net: 49_58, tax: 9_42 }] });
    expect(await hinweise(umsatz)).toEqual([]);
    expect(await aufgabe()).toBeNull();
    expect((await detail(umsatz)).dauerbelege.map((d) => d.item.id)).toEqual([belegId]);
  });

  /** Beleg wie auf der Belegseite speichern */
  async function belegAendern(id: string, felder: Partial<Parameters<typeof mitKontierung>[0]>) {
    const [{ kontakt }] = (await sql`select supplier_contact_id as kontakt from documents where id = ${id}`) as unknown as [{ kontakt: string | null }];
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Tarifwerk Software GmbH",
        supplierUstId: "",
        supplierContactId: kontakt,
        invoiceNumber: "R-1",
        documentDate: "2026-06-12",
        dueDate: null,
        category: "sonstiges",
        payment: "bank",
        note: "",
        reverseCharge: null,
        currency: "EUR",
        exchangeRate: null,
        amounts: [{ taxRate: 1900, net: 41_18, tax: 7_82 }],
        ...felder,
      }),
    );
  }

  it("Beleg in Fremdwährung: kein Hinweis, der Betrag in Euro steht erst mit dem Kurs fest", async () => {
    const { belegId } = await mitBeleg(await lieferant());
    await sql`update documents set currency = 'USD' where id = ${belegId}`;
    const umsatz = await abbuchung("-59,00");
    expect(await hinweise(umsatz)).toEqual([]);
    expect(await aufgabe()).toBeNull();
  });

  it.each([
    ["beendeter Dauerbeleg", (id: string) => sql`update recurring_documents set status = 'beendet' where id = ${id}`],
    ["Beleg auf § 13b umgestellt", (id: string) => sql`update documents set reverse_charge = 'eu' where recurring_document_id = ${id}`],
  ])("%s: Hinweis nur zum Prüfen des Belegs", async (_fall, umstellen) => {
    const { id } = await mitBeleg(await lieferant());
    await umstellen(id);
    const umsatz = await abbuchung("-59,00");
    expect((await detail(umsatz)).dauerbelegPreise).toMatchObject([{ name: "Software", uebernehmbar: false }]);
  });

  it("schon teilweise zugeordnet: kein Hinweis", async () => {
    await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    await bank.allocate(actor, { kind: "privat", transactionId: umsatz, amount: -5_00 });
    expect((await detail(umsatz)).transaction.open).toBe(-54_00);
    expect(await hinweise(umsatz)).toEqual([]);
    expect(await aufgabe()).toBeNull();
  });

  it("bleibt nach einer Teilzuordnung genau der Betrag des Belegs offen, ist er wieder der Vorschlag", async () => {
    const { belegId } = await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    await bank.allocate(actor, { kind: "privat", transactionId: umsatz, amount: -10_00 });
    expect((await detail(umsatz)).dauerbelege.map((d) => d.item.id)).toEqual([belegId]);
    expect(await hinweise(umsatz)).toEqual([]);
  });

  it("mehrere Abbuchungen über Monate: gezählt werden alle, genannt wird die älteste", async () => {
    await mitBeleg(await lieferant());
    await abbuchung("-59,00", "22.06.26");
    await abbuchung("-99,00", "12.06.26"); // mehr als die Hälfte darüber, zählt nicht
    const iban = "DE12500105170648489890";
    await mitBeleg(await lieferant(iban), { name: "Hosting", recurrence: "P1Y", nextDate: "2026-05-12" });
    const mai = await abbuchung("-59,00", "02.05.26", iban);
    expect(await aufgabe()).toEqual([2, mai, ["Hosting"]]);
  });

  it("Verdacht auf Doppelimport: weder Hinweis noch Aufgabe", async () => {
    await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    const original = await abbuchung("-59,00", "01.01.26");
    await sql`insert into bank_duplicate_reviews (transaction_id, original_transaction_id) values (${umsatz}, ${original})`;
    expect(await hinweise(umsatz)).toEqual([]);
    expect(await aufgabe()).toBeNull();
  });

  it("ausgeschlossenes Konto: keine Aufgabe", async () => {
    await mitBeleg(await lieferant());
    await abbuchung("-59,00");
    await sql`update bank_accounts set open_by_default = false, excluded_at = now()`;
    expect(await aufgabe()).toBeNull();
  });

  it("privat gekennzeichneter Umsatz: keine Aufgabe, der Hinweis am Umsatz bleibt", async () => {
    await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    await sql`update bank_accounts set purpose = 'privat'`;
    expect(await aufgabe()).toEqual([1, umsatz, ["Software"]]);
    await sql`insert into bank_private_marks (transaction_id) values (${umsatz})`;
    expect(await aufgabe()).toBeNull();
    expect(await hinweise(umsatz)).toHaveLength(1);
  });

  it("Umsatz in Fremdwährung: weder Hinweis noch Aufgabe", async () => {
    await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    const [usd] = await sql<
      { id: string }[]
    >`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, currency, counterparty_iban, dedup_hash)
      select bank_account_id, import_id, booking_date, amount, 'USD', counterparty_iban, 'usd' from bank_transactions where id = ${umsatz} returning id`;
    expect(await hinweise(usd!.id)).toEqual([]);
    expect(await aufgabe()).toEqual([1, umsatz, ["Software"]]);
  });

  it("Beleg bar bezahlt oder schon gebucht: weder Hinweis noch Aufgabe", async () => {
    const { belegId } = await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    await belegAendern(belegId, { payment: "kasse" });
    expect([await hinweise(umsatz), await aufgabe()]).toEqual([[], null]);
    await belegAendern(belegId, { payment: "bank" });
    expect(await hinweise(umsatz)).toHaveLength(1);
    await documents.bookDocument(actor, belegId);
    expect([await hinweise(umsatz), await aufgabe()]).toEqual([[], null]);
  });

  /** Derselbe Umsatz noch einmal, auf einem anderen Konto, mit anderem Betrag oder mit einer Referenz */
  const kopie = async (vorlage: string, { konto, amount = -59_00, referenz = null }: { konto?: string; amount?: number; referenz?: string | null }) =>
    (
      await sql<{ id: string }[]>`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_iban, end_to_end_id, dedup_hash)
        select coalesce(${konto ?? null}::uuid, bank_account_id), import_id, booking_date, ${amount}, counterparty_iban, ${referenz}, gen_random_uuid()::text
        from bank_transactions where id = ${vorlage} returning id`
    )[0]!.id;
  const paypal = async () => (await bank.createProviderAccount(actor, { name: "PayPal", provider: "paypal" })).id;

  it("dieselbe Referenz im PayPal-Konto (#1949): Der Beleg gehört zur Zahlung dort, am Bankumsatz weder Hinweis noch Aufgabe", async () => {
    await mitBeleg(await lieferant());
    const ohne = await abbuchung("-59,00");
    const umsatz = await kopie(ohne, { referenz: "1234567890121" });
    expect(await hinweise(umsatz)).toHaveLength(1);
    expect((await aufgabe())![0]).toBe(2);
    await kopie(ohne, { konto: await paypal(), amount: 59_00, referenz: "1234567890121" });
    expect((await detail(umsatz)).direct?.counterpart).toMatchObject({ ueberReferenz: true });
    expect(await hinweise(umsatz)).toEqual([]);
    expect(await aufgabe()).toEqual([1, ohne, ["Software"]]);
  });

  it("gemischte Umsätze: Die Übersicht zählt genau die mit Hinweis, ohne privat gekennzeichnete und ausgeschlossene Konten", async () => {
    await mitBeleg(await lieferant());
    const konto = async (iban: string, purpose: string) =>
      (await sql<{ id: string }[]>`insert into bank_accounts (name, iban, purpose) values (${purpose}, ${iban}, ${purpose}) returning id`)[0]!.id;
    const [privatkonto, fremdkonto, dienstleister] = [
      await konto("DE12120300001234567890", "privat"),
      await konto("DE12500105170648489890", "geschaeft"),
      await paypal(),
    ];
    const gewoehnlich = await abbuchung("-59,00");
    const spaeter = await abbuchung("-69,00", "15.06.26");
    const mitReferenz = await kopie(gewoehnlich, { referenz: "1234567890121" });
    await kopie(gewoehnlich, { konto: dienstleister, amount: 59_00, referenz: "1234567890121" });
    // Zwei Bankumsätze nennen dieselbe Referenz: keiner gehört eindeutig zu PayPal, beide behalten den Hinweis
    const mehrdeutig = [await kopie(spaeter, { referenz: "1234567890122" }), await kopie(spaeter, { referenz: "1234567890122" })];
    await kopie(spaeter, { konto: dienstleister, amount: 59_00, referenz: "1234567890122" });
    const privat = await kopie(gewoehnlich, { konto: privatkonto });
    await sql`insert into bank_private_marks (transaction_id) values (${privat})`;
    const ausgeschlossen = await kopie(gewoehnlich, { konto: fremdkonto });
    await sql`update bank_accounts set open_by_default = false, excluded_at = now() where id = ${fremdkonto}`;
    await abbuchung("-49,00"); // wie im Dauerbeleg

    /** Alle Umsätze mit Hinweis, der älteste zuerst */
    const mitHinweis = async () => {
      const ids: string[] = [];
      for (const { id } of await sql<{ id: string }[]>`select id from bank_transactions order by booking_date, id`)
        if ((await hinweise(id)).length > 0) ids.push(id);
      return ids;
    };
    const alle = await mitHinweis();
    expect(alle.toSorted()).toEqual([gewoehnlich, spaeter, ...mehrdeutig, privat, ausgeschlossen].toSorted());
    expect(alle).not.toContain(mitReferenz);

    // Die Übersicht nennt Anzahl und ältesten: einen nach dem anderen zuordnen vergleicht die ganze Liste. Ist einer der beiden
    // mehrdeutigen zugeordnet, gehört der andere eindeutig zu PayPal und fällt auf beiden Seiten weg
    const inUebersicht = async () => (await mitHinweis()).filter((id) => id !== privat && id !== ausgeschlossen);
    let schritte = 0;
    for (let offen = await inUebersicht(); offen.length > 0; offen = await inUebersicht()) {
      expect(await aufgabe()).toEqual([offen.length, offen[0], ["Software"]]);
      const { amount } = (await detail(offen[0]!)).transaction;
      await bank.allocate(actor, { kind: "privat", transactionId: offen[0]!, amount });
      schritte++;
    }
    expect(schritte).toBe(3);
    expect(await aufgabe()).toBeNull();
  });

  it("Ansehen ändert und bucht nichts", async () => {
    await mitBeleg(await lieferant());
    const umsatz = await abbuchung("-59,00");
    const stand = async () => [
      await sql`select id, status, gross, updated_at from documents`,
      await sql`select id, amounts, updated_at from recurring_documents`,
      await sql`select count(*)::int as n from allocations`,
      await sql`select count(*)::int as n from journal_entries`,
      await sql`select count(*)::int as n from audit_log`,
    ];
    const vorher = await stand();
    expect(await hinweise(umsatz)).toHaveLength(1);
    expect(await aufgabe()).not.toBeNull();
    expect(await stand()).toEqual(vorher);
  });
});
