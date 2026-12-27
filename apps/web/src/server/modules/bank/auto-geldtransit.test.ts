import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { testfirma, testkunde, testrechnung } from "../auswertungen/test-automatik.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Umbuchungen zwischen eigenen Konten ohne Klick (#4057, Stufe 1): nur mit dem Haken an beiden Konten und der IBAN des
 * anderen Kontos auf beiden Seiten, gebucht wie „Beide Seiten als Geldtransit buchen“. Nur Testdaten.
 */

const GESCHAEFT = "DE12120300001234567890";
const STEUER = "DE02120300000000202051";
const FREMD = "DE75512108001245126199";
const NICHTS = { gebucht: 0, fehler: [] };

interface Angaben {
  /** IBAN der Gegenpartei; ohne Angabe die des anderen Kontos */
  iban?: string | null;
  betrag?: number;
  currency?: string;
}

describe.skipIf(!testDatabaseUrl)("Umbuchungen ohne Klick (Postgres)", () => {
  let bank: typeof import("./index.ts");
  let auto: typeof import("./auto-zuordnung.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let geschaeft: string;
  let steuer: string;
  let seq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    auto = await import("./auto-zuordnung.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  const konto = async (name: string, iban: string, purpose: string, automatik = true) =>
    (
      await sql<{ id: string }[]>`
        insert into bank_accounts (name, iban, purpose, auto_transfer_enabled) values (${name}, ${iban}, ${purpose}, ${automatik}) returning id`
    )[0]!.id;

  async function firma(...art: [kontenrahmen?: "SKR03" | "SKR04", versteuerung?: "ist" | "soll"]) {
    await leeren(
      sql,
    )`truncate audit_log, audit_chain, import_movements, import_batches, import_sources, bank_transactions, bank_imports, bank_accounts cascade`;
    await testfirma(sql, ...art);
    geschaeft = await konto("Geschäftskonto", GESCHAEFT, "geschaeft");
    steuer = await konto("Steuerkonto", STEUER, "steuer");
  }

  beforeEach(() => firma());

  async function umsatz(kontoId: string, tag: string, amount: number, iban: string | null, currency = "EUR", q: postgres.Sql | postgres.TransactionSql = sql) {
    seq += 1;
    const [abruf] = await q<{ id: string }[]>`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${kontoId}, 'umsatz.csv', ${String(seq).padStart(64, "0")}, 'swan', 1, 0) returning id`;
    const [row] = await q<{ id: string }[]>`
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, currency, counterparty_name, counterparty_iban, purpose, dedup_hash)
      values (${kontoId}, ${abruf!.id}, ${tag}, ${amount}, ${currency}, 'Testfirma', ${iban}, 'Steuerrücklage', ${`h${seq}`}) returning id`;
    return row!.id;
  }
  const abgang = (tag: string, { iban = STEUER, betrag = 50_000, currency }: Angaben = {}) => umsatz(geschaeft, tag, -betrag, iban, currency);
  const zugang = (tag: string, { iban = GESCHAEFT, betrag = 50_000, currency }: Angaben = {}) => umsatz(steuer, tag, betrag, iban, currency);

  /** Gebuchter Eingangsbeleg über 595 €, noch nicht bezahlt */
  async function offenerBeleg() {
    const belege = await import("../belege/index.ts");
    const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x57]), filename: "software.jpg" });
    const amounts = [{ taxRate: 1900 as const, net: 500_00, tax: 95_00 }];
    const angaben = { supplierName: "Papierhaus Nord GmbH", supplierUstId: "", invoiceNumber: "PN-1", documentDate: "2026-09-15", dueDate: null };
    await belege.updateDocument(actor, id, mitKontierung({ ...angaben, category: "software", payment: "bank", note: "", amounts }));
    await belege.bookDocument(actor, id);
  }

  /** Umsätze mit einer Zuordnung */
  const zugeordnet = async () => (await sql<{ id: string }[]>`select distinct transaction_id as id from allocations`).map((z) => z.id).toSorted();

  const buchungen = () => sql<{ tag: string; text: string; konten: string[] }[]>`
    select e.date::text as tag, e.description as text, array_agg(l.account || ' ' || l.debit || ' ' || l.credit order by l.account) as konten
      from journal_entries e join journal_lines l on l.entry_id = e.id where e.source_type = 'allocation'
     group by e.id, e.date, e.description order by e.date, e.description`;

  it.each([
    ["SKR03", "soll", "1200", "1360"],
    ["SKR03", "ist", "1200", "1360"],
    ["SKR04", "soll", "1800", "1460"],
    ["SKR04", "ist", "1800", "1460"],
  ] as const)("bucht beide Seiten wie „Beide Seiten als Geldtransit buchen“ von Hand (%s, %s)", async (kontenrahmen, versteuerung, bankkonto, geldtransit) => {
    await firma(kontenrahmen, versteuerung);
    const paar = [await abgang("2026-10-01"), await zugang("2026-10-02")];
    expect(await auto.automatischZuordnen()).toEqual({ gebucht: 2, fehler: [] });
    expect(await zugeordnet()).toEqual(paar.toSorted());
    const ohneKlick = await buchungen();
    expect(ohneKlick.map(({ tag, konten }) => [tag, konten])).toEqual([
      ["2026-10-01", [`${bankkonto} 0 50000`, `${geldtransit} 50000 0`].toSorted()],
      ["2026-10-02", [`${bankkonto} 50000 0`, `${geldtransit} 0 50000`].toSorted()],
    ]);

    await firma(kontenrahmen, versteuerung);
    await bank.allocateTransfer(actor, { transactionId: await abgang("2026-10-01"), counterpartId: await zugang("2026-10-02") });
    expect(ohneKlick).toEqual(await buchungen());
  });

  it.each([
    ["am Geschäftskonto", GESCHAEFT],
    ["am Steuerkonto", STEUER],
  ])("fehlt der Haken %s, bleibt es ein Vorschlag", async (_wo, iban) => {
    await sql`update bank_accounts set auto_transfer_enabled = false where iban = ${iban}`;
    await abgang("2026-10-01");
    await zugang("2026-10-02");
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
    expect(await zugeordnet()).toEqual([]);
  });

  it("der Haken für Zahlungseingänge bucht keine Umbuchung", async () => {
    await sql`update bank_accounts set auto_transfer_enabled = false, auto_allocation_enabled = true`;
    await abgang("2026-10-01");
    await zugang("2026-10-02");
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
  });

  it("zwei gleich hohe Überträge in denselben Tagen bleiben Vorschläge, einer mit anderem Betrag nicht", async () => {
    for (const tag of ["2026-10-01", "2026-10-02"]) {
      await abgang(tag);
      await zugang(tag);
    }
    const anderer = [await abgang("2026-10-01", { betrag: 30_000 }), await zugang("2026-10-01", { betrag: 30_000 })];
    expect(await auto.automatischZuordnen()).toEqual({ gebucht: 2, fehler: [] });
    expect(await zugeordnet()).toEqual(anderer.toSorted());
  });

  it("kann ein zweiter Umsatz die Gegenbuchung sein, bleibt alles offen, auch auf einem Konto ohne Haken", async () => {
    const drittes = await konto("Rücklage", "DE02100100100006820101", "ruecklage", false);
    await abgang("2026-10-01");
    await zugang("2026-10-02");
    await umsatz(drittes, "2026-10-03", 50_000, null);
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
  });

  it.each<[string, Angaben, Angaben]>([
    ["am Abgang fehlt die IBAN", { iban: null }, {}],
    ["am Zugang fehlt die IBAN", {}, { iban: null }],
    ["der Zugang nennt eine fremde IBAN", {}, { iban: FREMD }],
    ["der Betrag weicht um einen Cent ab", {}, { betrag: 50_001 }],
    ["fremde Währung", { currency: "USD" }, { currency: "USD" }],
  ])("bucht nicht: %s", async (_fall, aus, ein) => {
    await abgang("2026-10-01", aus);
    await zugang("2026-10-02", ein);
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
    expect(await zugeordnet()).toEqual([]);
  });

  it("fünf Tage Abstand reichen, sechs sind zu viel", async () => {
    await abgang("2026-10-01");
    await zugang("2026-10-07");
    const paar = [await abgang("2026-11-02", { betrag: 30_000 }), await zugang("2026-11-07", { betrag: 30_000 })];
    expect(await auto.automatischZuordnen()).toEqual({ gebucht: 2, fehler: [] });
    expect(await zugeordnet()).toEqual(paar.toSorted());
  });

  it("nicht mit einem Umsatz aus einer externen Quelle der REST-API: das Recht bank:importieren bucht nichts", async () => {
    await bank.addExternalSource(actor, { accountId: steuer, provider: "eigene-plattform", externalAccountId: "konto-1", cutoverDate: "2026-09-30" });
    const { importExternalBatch } = await import("./externe-quellen.ts");
    const ab = await abgang("2026-10-01");
    await importExternalBatch("api:test", {
      contractVersion: 1,
      provider: "eigene-plattform",
      externalAccountId: "konto-1",
      idempotencyKey: "lieferung-1",
      fetchedAt: "2026-10-03T08:00:00+02:00",
      coverage: { from: "2026-10-01", to: "2026-10-02" },
      part: { fetchId: "lieferung-1", index: 0, last: true },
      movements: [
        {
          sourceEventId: "E-1",
          component: "main",
          kind: "payment",
          bookingDate: "2026-10-02",
          amount: 50_000,
          currency: "EUR",
          counterpartyName: "Testfirma",
          counterpartyIban: GESCHAEFT,
          purpose: "Steuerrücklage",
        },
      ],
    });
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
    // Gegenprobe: Von Hand lässt sich dasselbe Paar bestätigen
    expect(await bank.bestaetigeVorschlaege(actor, [ab])).toBe(2);
  });

  it("mehrere Läufe zugleich buchen das Paar einmal und melden keinen Fehler", async () => {
    await abgang("2026-10-01");
    await zugang("2026-10-02");
    const laeufe = await Promise.all([auto.automatischZuordnen(), auto.automatischZuordnen(), auto.automatischZuordnen()]);
    expect(laeufe.flatMap((lauf) => lauf.fehler)).toEqual([]);
    expect(laeufe.reduce((summe, lauf) => summe + lauf.gebucht, 0)).toBe(2);
    expect(await sql`select id from allocations`).toHaveLength(2);
  });

  it.each<[string, (tx: postgres.TransactionSql) => Promise<unknown>]>([
    ["verliert ein Konto den Haken", (tx) => tx`update bank_accounts set auto_transfer_enabled = false where id = ${steuer}`],
    ["kommt ein zweiter Zugang dazu", (tx) => umsatz(steuer, "2026-10-03", 59_500, GESCHAEFT, "EUR", tx)],
    ["wird eine Rechnung über den Betrag festgeschrieben", async () => testrechnung(await testkunde())],
    ["wird ein Beleg über den Betrag gebucht", () => offenerBeleg()],
  ])(
    "%s zwischen Auswahl und Buchung, bleibt es ein Vorschlag",
    async (_was, aendern) => {
      await abgang("2026-10-01", { betrag: 59_500 });
      await zugang("2026-10-02", { betrag: 59_500 });
      const { lauf } = await sql.begin(async (tx) => {
        // Hält die Buchung an, nachdem die Automatik das Paar ausgewählt hat
        const [sperre] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid from bank_accounts where id = ${steuer} for update`;
        const lauf = auto.automatischZuordnen();
        const wartende = () => sql`select pid from pg_stat_activity where ${sperre!.pid} = any(pg_blocking_pids(pid))`;
        await expect.poll(wartende, { timeout: 10_000 }).toHaveLength(1);
        await aendern(tx);
        return { lauf };
      });
      expect(await lauf).toEqual(NICHTS);
      expect(await zugeordnet()).toEqual([]);
    },
    30_000,
  );

  it("nicht bei offenem Dublettenverdacht an einer Seite", async () => {
    await abgang("2026-10-01");
    const verdaechtig = await zugang("2026-10-02");
    const anderer = await umsatz(steuer, "2026-08-02", 777, null);
    await sql`insert into bank_duplicate_reviews (transaction_id, original_transaction_id) values (${verdaechtig}, ${anderer})`;
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
  });

  it("nicht, solange ein Konflikt aus dem Bankabruf ungeklärt ist: Die Bank hat den Abgang später mit anderem Betrag geliefert", async () => {
    const ab = await abgang("2026-10-01");
    await zugang("2026-10-02");
    const [quelle] = await sql`insert into import_sources (bank_account_id, provider, external_account_id, account_kind)
      values (${geschaeft}, 'enablebanking', 'konto-1', 'bank') returning id`;
    const [abruf] =
      await sql`insert into import_batches (source_id, idempotency_key, fetch_id, part_index, part_last, coverage_from, coverage_to, blocking, fingerprint, bank_import_id, complete)
      select ${quelle!.id}, 'k', 'f', 0, true, '2026-10-01', '2026-10-02', 0, 'fp', import_id, true from bank_transactions where id = ${ab} returning id`;
    const [bewegung] =
      await sql`insert into import_movements (source_id, batch_id, source_event_id, component, kind, booking_date, amount, currency, details, transaction_id)
      values (${quelle!.id}, ${abruf!.id}, 'E1', 'main', 'payment', '2026-10-01', -50000, 'EUR', 'alt', ${ab}) returning id`;
    await sql`insert into import_conflicts (movement_id, kind, booking_date, amount, currency, details, transaction, bank_import_id)
      select ${bewegung!.id}, 'payment', '2026-10-01', -60000, 'EUR', 'neu', '{}'::jsonb, import_id from bank_transactions where id = ${ab}`;
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
  });

  it("nicht, wenn ein offener Beleg denselben Betrag hat: Der Abgang könnte seine Zahlung sein", async () => {
    await offenerBeleg();
    await abgang("2026-10-01", { betrag: 59_500 });
    await zugang("2026-10-02", { betrag: 59_500 });
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
  });

  it("nicht, wenn eine offene Rechnung denselben Betrag hat: Der Zugang könnte ihre Zahlung sein", async () => {
    await testrechnung(await testkunde());
    await abgang("2026-10-01", { betrag: 59_500 });
    await zugang("2026-10-02", { betrag: 59_500 });
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
    expect(await zugeordnet()).toEqual([]);
  });

  it("lässt Paare vor der Eröffnung still offen: Dorthin lässt sich nie buchen", async () => {
    const { createManualEntry } = await import("../buchhaltung/index.ts");
    await sql`update company set rechtsform = 'gmbh'`;
    const lines = [
      { account: "1200", debit: 100, credit: 0 },
      { account: "9000", debit: 0, credit: 100 },
    ];
    await createManualEntry(actor, { kind: "eroeffnung", date: "2026-01-01", description: "Eröffnungsbilanz", lines }, "2026-12-01");
    // Auch ohne Meldung zum gemeldeten Zeitraum: Von Hand ginge es ebenso wenig
    await sql`insert into vat_returns (year, month, status, kz81, kz86, kz66, kz83, sent_at) values (2025, 12, 'sent', 0, 0, 0, 0, now())`;
    await abgang("2025-12-30");
    await zugang("2026-01-02");
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
  });

  it("lässt Paare in einem abgeschlossenen Jahr ohne Meldung offen", async () => {
    await sql`insert into year_closings (year) values (2025)`;
    try {
      await abgang("2025-12-30");
      await zugang("2026-01-02");
      expect(await auto.automatischZuordnen()).toEqual(NICHTS);
      expect(await zugeordnet()).toEqual([]);
    } finally {
      await leeren(sql)`truncate year_closings cascade`;
    }
  });

  it("nennt in einer Fehlermeldung, um welche Umbuchung es geht", async () => {
    await abgang("2026-10-01");
    await zugang("2026-10-02");
    // Wie eine Sperre, die erst die Buchung selbst merkt
    await sql.unsafe(`create function test_sperre() returns trigger language plpgsql as $$ begin raise exception 'gesperrt'; end $$;
      create trigger test_sperre before insert on allocations for each row execute function test_sperre()`);
    try {
      const { gebucht, fehler } = await auto.automatischZuordnen();
      expect(gebucht).toBe(0);
      expect(fehler).toEqual([expect.stringMatching(/^Automatische Zuordnung \(Umbuchung Testfirma vom 01\.10\.2026\): /)]);
    } finally {
      await sql.unsafe("drop trigger test_sperre on allocations; drop function test_sperre()");
    }
  });

  it("steht als „automatisch zugeordnet“ in der Liste und mit eigenem Akteur im Änderungsprotokoll", async () => {
    const paar = [await abgang("2026-10-01"), await zugang("2026-10-02")];
    await auto.automatischZuordnen();
    const akteure = await sql<{ actor: string }[]>`select actor from audit_log where table_name = 'allocations' and action = 'INSERT'`;
    expect(akteure.map((a) => a.actor)).toEqual([auto.AUTO_ZUORDNUNG_ACTOR, auto.AUTO_ZUORDNUNG_ACTOR]);
    const liste = await bank.listTransactions([geschaeft, steuer], "alle", "");
    expect(liste.map((z) => [z.id, z.automatisch]).toSorted()).toEqual(paar.map((id) => [id, true]).toSorted());
  });

  it("ein aufgehobener Umsatz bleibt offen, auch im nächsten Lauf", async () => {
    await abgang("2026-10-01");
    await zugang("2026-10-02");
    await auto.automatischZuordnen();
    for (const { id } of await sql<{ id: string }[]>`select id from allocations where reverses_id is null`) await bank.reverseAllocation(actor, id);
    const vorher = (await sql`select id from allocations`).length;
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
    expect(await sql`select id from allocations`).toHaveLength(vorher);
    expect((await bank.listTransactions([geschaeft, steuer], "offen", "")).map((z) => z.open).toSorted()).toEqual([-50_000, 50_000]);
  });

  it.each([
    ["des Abgangs", 9],
    ["des Zugangs", 10],
  ])("bucht nicht in den gemeldeten Monat %s und meldet es im stündlichen Lauf einmal", async (_seite, month) => {
    await sql`insert into vat_returns (year, month, status, kz81, kz86, kz66, kz83, sent_at) values (2026, ${month}, 'sent', 0, 0, 0, 0, now())`;
    await abgang("2026-09-30");
    await zugang("2026-10-01");
    const lauf = await auto.automatischZuordnen({ einmalMelden: true });
    expect(lauf).toEqual({ gebucht: 0, fehler: [expect.stringContaining("bleibt ein Vorschlag, sein Zeitraum ist schon gemeldet")] });
    expect(await auto.automatischZuordnen({ einmalMelden: true })).toEqual(NICHTS);
    expect(await zugeordnet()).toEqual([]);
  });

  it.each([
    ["stillgelegt", "closed_on = '2026-10-31'"],
    ["ausgeschlossen", "excluded_at = now()"],
  ])("bucht nicht, wenn ein Konto %s ist", async (_stand, setzen) => {
    await abgang("2026-10-01");
    await zugang("2026-10-02");
    await sql`update bank_accounts set ${sql.unsafe(setzen)} where id = ${steuer}`;
    expect(await auto.automatischZuordnen()).toEqual(NICHTS);
  });

  it("nur Geschäfts-, Steuer- und Rücklagenkonto haben den Haken; ein neuer Zweck schaltet ihn aus", async () => {
    await bank.updateAccount(actor, { id: steuer, name: "Steuerkonto", autoTransferEnabled: true });
    await expect(bank.updateAccount(actor, { id: steuer, name: "Privat", purpose: "privat", autoTransferEnabled: true })).rejects.toThrow(/Umbuchungen/);
    await bank.updateAccount(actor, { id: steuer, name: "Privat", purpose: "privat" });
    expect((await bank.listAccounts()).find((k) => k.id === steuer)).toMatchObject({ purpose: "privat", autoTransferEnabled: false });
    await expect(sql`update bank_accounts set auto_transfer_enabled = true where id = ${steuer}`).rejects.toThrow(/bank_accounts_auto_transfer/);
  });
});
