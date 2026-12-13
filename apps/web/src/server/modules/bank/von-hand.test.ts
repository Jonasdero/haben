import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Umsätze von Hand (#1867): Auf einem Bankkonto ohne Abruf und ohne externe Quelle trägt die Person Ein- und Ausgänge selbst
 * ein. Sie sind Bankumsätze wie andere, mit eigenem Import „hand“, bleiben unverändert und werden per Storno aufgehoben:
 * Gegenzeile am selben Tag, mit dem Original verrechnet. Die Fundstelle auf dem Auszug wird angehängt; es gilt die letzte.
 */

const GIRO = "DE45 1203 0000 1234 5678 90";

function dkbCsv(rows: [date: string, name: string, purpose: string, amount: string][]) {
  const header = `"Girokonto";"${GIRO}"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  const body = rows
    .map(([date, name, purpose, amount]) =>
      [date, date, "Gebucht", amount.startsWith("-") ? "Nordlicht" : name, amount.startsWith("-") ? name : "Nordlicht", purpose, "", "", amount, "", "", ""]
        .map((c) => `"${c}"`)
        .join(";"),
    )
    .join("\n");
  return { bytes: new TextEncoder().encode(`﻿${header}${columns}${body}\n`), filename: "auszug.csv" };
}

describe.skipIf(!testDatabaseUrl)("Umsätze von Hand (Postgres, #1867)", () => {
  let bank: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let kontoId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate bank_manual_entries, bank_neutralizations, allocations, import_sources, bank_transactions, bank_imports,
      bank_accounts, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung)
      values (1, 'Nordlicht Software', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'ist')`;
    kontoId = (await bank.createAccount(actor, { name: "Geschäftskonto", iban: GIRO })).id;
  });

  const eintrag = (angaben: Partial<import("./von-hand.ts").UmsatzEintragenInput> = {}) => ({
    id: crypto.randomUUID(),
    bankAccountId: kontoId,
    bookingDate: "2026-03-03",
    amount: -119_00,
    counterpartyName: "Werkzeugkiste GmbH",
    purpose: "Rechnung 2026-17 Software",
    counterpartyIban: "DE89 3704 0044 0532 0130 00",
    reference: "Auszug 3/2026, Blatt 1, Position 4",
    ...angaben,
  });

  it("trägt einen Ausgang als Bankumsatz mit eigenem Import ein", async () => {
    const { transactionId } = await bank.umsatzEintragen(actor, eintrag());
    const [umsatz] = await sql`select t.booking_date::text, t.amount, t.counterparty_name, t.counterparty_iban, t.purpose, t.currency,
        i.format, i.filename, i.period_from::text, i.period_to::text, i.added
      from bank_transactions t join bank_imports i on i.id = t.import_id where t.id = ${transactionId}`;
    expect(umsatz).toEqual({
      booking_date: "2026-03-03",
      amount: -119_00,
      counterparty_name: "Werkzeugkiste GmbH",
      counterparty_iban: "DE89370400440532013000",
      purpose: "Rechnung 2026-17 Software",
      currency: "EUR",
      format: "hand",
      filename: "Von Hand",
      period_from: "2026-03-03",
      period_to: "2026-03-03",
      added: 1,
    });
    expect(await bank.vonHand(transactionId)).toMatchObject({
      reference: "Auszug 3/2026, Blatt 1, Position 4",
      createdBy: actor,
      storniert: false,
      stornoVon: null,
    });
    expect((await bank.listAccounts()).find((k) => k.id === kontoId)).toMatchObject({ openCount: 1, lastImport: { format: "hand" } });
    const [protokoll] = await sql`select actor, action from audit_log where table_name = 'bank_manual_entries'`;
    expect(protokoll).toEqual({ actor, action: "INSERT" });
  });

  it("legt bei einem zweiten Klick nichts doppelt an, zwei gleiche Zahlungen mit eigenem Eintrag aber schon", async () => {
    const angaben = eintrag();
    const erster = await bank.umsatzEintragen(actor, angaben);
    expect(await bank.umsatzEintragen(actor, angaben)).toEqual(erster);
    await bank.umsatzEintragen(actor, { ...angaben, id: crypto.randomUUID() });
    expect(await sql`select id from bank_transactions`).toHaveLength(2);
  });

  it("lehnt Konten mit einer anderen Quelle, Zahlungsdienstleister, Tage vor dem letzten Import und die Zukunft ab", async () => {
    const paypal = await bank.createProviderAccount(actor, { name: "PayPal", provider: "paypal" });
    await expect(bank.umsatzEintragen(actor, eintrag({ bankAccountId: paypal.id }))).rejects.toThrow(/nicht bei einem Zahlungsdienstleister/);

    await bank.importStatement(actor, dkbCsv([["10.03.26", "Kundin Meyer", "Rechnung 2026-003", "2380,00"]]), kontoId);
    await expect(bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-10" }))).rejects.toThrow(/bis 10\.03\.2026 importiert/);
    await expect(bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-11" }))).resolves.toBeDefined();
    await expect(bank.umsatzEintragen(actor, eintrag({ bookingDate: "2099-01-01" }))).rejects.toThrow(/in der Zukunft/);
    await expect(bank.umsatzEintragen(actor, eintrag({ amount: 0 }))).rejects.toThrow(/Betrag fehlt/);
    await expect(bank.umsatzEintragen(actor, eintrag({ counterpartyIban: "DE00 1234" }))).rejects.toThrow(/IBAN ist ungültig/);

    await bank.addExternalSource(actor, { accountId: kontoId, provider: "haben-test", externalAccountId: "giro-1" });
    await expect(bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-12" }))).rejects.toThrow(/nur aus einer Quelle/);
  });

  it("storniert mit einer verrechneten Gegenzeile am selben Tag, die sich nicht aufheben lässt", async () => {
    const { transactionId } = await bank.umsatzEintragen(actor, eintrag());
    const storno = await bank.umsatzStornieren(actor, transactionId);
    const [gegenzeile] = await sql`select booking_date::text, amount, purpose from bank_transactions where id = ${storno.transactionId}`;
    expect(gegenzeile).toEqual({ booking_date: "2026-03-03", amount: 119_00, purpose: "Storno: Rechnung 2026-17 Software" });
    expect(await bank.vonHand(transactionId)).toMatchObject({ storniert: true });
    // Die Gegenzeile steht auf keinem Kontoauszug
    expect(await bank.vonHand(storno.transactionId)).toMatchObject({ stornoVon: transactionId, reference: "" });
    await expect(bank.fundstelleSetzen(actor, { transactionId: storno.transactionId, reference: "x" })).rejects.toThrow(/keine Fundstelle/);
    expect((await bank.listAccounts()).find((k) => k.id === kontoId)).toMatchObject({ openCount: 0 });

    await expect(bank.umsatzStornieren(actor, transactionId)).rejects.toThrow(/schon storniert|verrechnet/);
    await expect(bank.umsatzStornieren(actor, storno.transactionId)).rejects.toThrow(/schon die Gegenzeile/);
    const verrechnung = (await bank.neutralizationView(transactionId)).active!;
    await expect(bank.reverseNeutralization(actor, verrechnung.id)).rejects.toThrow(/Storno lässt sich nicht aufheben/);
  });

  it("kennzeichnet Umsätze von Hand in der Umsatzliste, importierte nicht", async () => {
    await bank.importStatement(actor, dkbCsv([["02.03.26", "Kundin Meyer", "Rechnung 2026-003", "2380,00"]]), kontoId);
    await bank.umsatzEintragen(actor, eintrag());
    const liste = await bank.listTransactions(kontoId, "alle", "");
    expect(liste.map((t) => [t.counterpartyName, t.vonHand])).toEqual(
      expect.arrayContaining([
        ["Kundin Meyer", false],
        ["Werkzeugkiste GmbH", true],
      ]),
    );
  });

  it("storniert einen Eintrag auch, nachdem das Konto eine andere Quelle bekommen hat", async () => {
    const { transactionId } = await bank.umsatzEintragen(actor, eintrag());
    await bank.addExternalSource(actor, { accountId: kontoId, provider: "haben-test", externalAccountId: "giro-1" });
    await expect(bank.umsatzStornieren(actor, transactionId)).resolves.toBeDefined();
    expect(await bank.vonHand(transactionId)).toMatchObject({ storniert: true });
  });

  it("storniert einen zugeordneten Umsatz erst nach dem Aufheben der Zuordnung", async () => {
    const { transactionId } = await bank.umsatzEintragen(actor, eintrag({ amount: -9_90, counterpartyName: "Sparkasse", purpose: "Kontoführung" }));
    await bank.allocate(actor, { kind: "gebuehren", transactionId, amount: -9_90 });
    await expect(bank.umsatzStornieren(actor, transactionId)).rejects.toThrow(/Erst die Zuordnung aufheben/);
    const [zuordnung] = await sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
    await bank.reverseAllocation(actor, zuordnung!.id);
    await expect(bank.umsatzStornieren(actor, transactionId)).resolves.toBeDefined();
  });

  it("hängt jede Fundstelle als neue Zeile an, es gilt die letzte; nichts lässt sich ändern", async () => {
    const { transactionId } = await bank.umsatzEintragen(actor, eintrag({ reference: "" }));
    expect(await bank.vonHand(transactionId)).toMatchObject({ reference: "" });
    await bank.fundstelleSetzen(actor, { transactionId, reference: "Auszug 3/2026, Blatt 2, Position 1" });
    await bank.fundstelleSetzen(actor, { transactionId, reference: "Auszug 3/2026, Blatt 2, Position 2" });
    // Dieselbe noch einmal legt keine Zeile an
    await bank.fundstelleSetzen(actor, { transactionId, reference: "Auszug 3/2026, Blatt 2, Position 2" });
    expect(await bank.vonHand(transactionId)).toMatchObject({ reference: "Auszug 3/2026, Blatt 2, Position 2" });
    const protokoll = await sql`select l.new_value->>'reference' as fundstelle from audit_log l
      join bank_manual_entries e on e.id = (l.new_value->>'entry_id')::uuid
      where l.table_name = 'bank_manual_entry_references' and l.action = 'INSERT' and e.transaction_id = ${transactionId} order by l.id`;
    expect(protokoll.map((z) => z.fundstelle)).toEqual(["Auszug 3/2026, Blatt 2, Position 1", "Auszug 3/2026, Blatt 2, Position 2"]);

    await expect(sql`update bank_manual_entries set created_by = 'jemand'`).rejects.toThrow(/nur ergänzt/);
    await expect(sql`delete from bank_manual_entries`).rejects.toThrow(/nur ergänzt/);
    await expect(sql`update bank_manual_entry_references set reference = 'x'`).rejects.toThrow(/nur ergänzt/);
    await expect(sql`delete from bank_manual_entry_references`).rejects.toThrow(/nur ergänzt/);
    await expect(sql`update bank_transactions set amount = 1`).rejects.toThrow();
    await expect(bank.fundstelleSetzen(actor, { transactionId: crypto.randomUUID(), reference: "x" })).rejects.toThrow(/nur an einem von Hand/);
  });

  it("nimmt einen Eintrag nur für einen Umsatz aus einem Import „hand“ an und eine Gegenzeile nur mit umgekehrtem Betrag", async () => {
    await bank.importStatement(actor, dkbCsv([["10.03.26", "Kundin Meyer", "Rechnung 2026-003", "2380,00"]]), kontoId);
    const [importiert] = await sql<{ id: string }[]>`select id from bank_transactions`;
    await expect(sql`insert into bank_manual_entries (transaction_id, created_by) values (${importiert!.id}, 'x')`).rejects.toThrow(/Import „hand“/);

    const a = await bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-11" }));
    const b = await bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-11", amount: -50_00 }));
    const [original] = await sql<{ id: string }[]>`select id from bank_manual_entries where transaction_id = ${a.transactionId}`;
    // b ist kein Gegenstück zu a (anderer Betrag); sein eigener Eintrag weicht ohne Trigger, damit der Umsatz frei ist
    await expect(
      sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`delete from bank_manual_entries where transaction_id = ${b.transactionId}`;
        await tx`set local session_replication_role = origin`;
        await tx`insert into bank_manual_entries (transaction_id, reverses_id, created_by) values (${b.transactionId}, ${original!.id}, 'x')`;
      }),
    ).rejects.toThrow(/Gegenzeile eines Stornos/);
  });

  it("lehnt die Gegenzeile einer Verrechnung, die ein Storno aufheben würde, auch ohne den Server ab", async () => {
    const { transactionId } = await bank.umsatzEintragen(actor, eintrag());
    await bank.umsatzStornieren(actor, transactionId);
    const [verrechnung] = await sql<{ id: string; transaction_id: string; counter_transaction_id: string }[]>`select id, transaction_id,
      counter_transaction_id from bank_neutralizations`;
    await expect(
      sql`insert into bank_neutralizations (transaction_id, counter_transaction_id, reverses_id, created_by)
        values (${verrechnung!.transaction_id}, ${verrechnung!.counter_transaction_id}, ${verrechnung!.id}, 'x')`,
    ).rejects.toThrow(/Storno lässt sich nicht aufheben/);
  });

  it("lässt den ersten Abruf am Tag nach dem letzten eingetragenen Umsatz beginnen", async () => {
    const { syncStart } = await import("./abruf-beginn.ts");
    await bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-03" }));
    await bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-20", amount: 2_380_00 }));
    const konto = { uid: "x", iban: GIRO, name: "Geschäftskonto", bankAccountId: kontoId, syncedTo: null };
    expect(await syncStart(konto, "2026-04-02")).toEqual({ from: "2026-03-21", fallback: null });
  });

  it("übernimmt aus einer späteren Datei nur Umsätze nach dem letzten eingetragenen Tag", async () => {
    await bank.umsatzEintragen(actor, eintrag({ bookingDate: "2026-03-20" }));
    const ergebnis = await bank.importStatement(
      actor,
      dkbCsv([
        ["01.03.26", "Werkzeugkiste GmbH", "Rechnung 2026-17", "-119,00"],
        ["20.03.26", "Kundin Meyer", "Rechnung 2026-003", "2380,00"],
        ["25.03.26", "Sparkasse", "Kontoführung", "-9,90"],
      ]),
      kontoId,
    );
    expect(ergebnis).toMatchObject({ added: 1, vonHandAusgelassen: { anzahl: 2, von: "2026-03-01", bis: "2026-03-20", letzterEintrag: "2026-03-20" } });
    expect(await sql`select booking_date::text from bank_transactions order by booking_date`).toEqual([
      { booking_date: "2026-03-20" },
      { booking_date: "2026-03-25" },
    ]);

    // Eine Datei ganz aus der Zeit von Hand legt keinen Import an
    const vorher = await bank.importStatement(actor, dkbCsv([["05.03.26", "Kundin Meyer", "Anzahlung", "100,00"]]), kontoId);
    expect(vorher).toMatchObject({ added: 0, vonHandAusgelassen: { anzahl: 1, von: "2026-03-05", bis: "2026-03-05" } });
    expect(await sql`select format from bank_imports order by created_at`).toEqual([{ format: "hand" }, { format: "dkb-csv" }]);
  });
});
