import { generateKeyPairSync } from "node:crypto";
import { type EbTransaction, EnableBankingClient, enableBankingStatement } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { abrufNachVertrag } from "./vertrag-abruf.ts";

/*
 * Erster Abruf eines gut genutzten Kontos (#4115): mehr Umsätze, als eine einzige Anweisung aufnimmt (65.534 Werte, 13 je Umsatz
 * und 11 je Bewegung des Importvertrags). Dateien prüft import-viele-umsaetze.test.ts.
 */
const VIELE = 6000;

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const tag = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const umsaetze: EbTransaction[] = Array.from({ length: VIELE }, (_, i) => ({
  entry_reference: `ER-${i + 1}`,
  transaction_amount: { currency: "EUR", amount: `${(i % 90) + 1}.00` },
  credit_debit_indicator: "DBIT",
  status: "BOOK",
  booking_date: tag(-1 - (i % 6)),
  value_date: tag(-1 - (i % 6)),
  creditor: { name: `Laden ${i % 50}` },
  remittance_information: [`Einkauf ${i + 1}`],
}));

describe.skipIf(!testDatabaseUrl)("Abruf mit vielen Umsätzen über Enable Banking (Postgres, #4115)", () => {
  let sync: typeof import("./bank-sync.ts");
  let sql: postgres.Sql;

  const bankFetch = (async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input));
    if (pathname === "/aspsps")
      return json({ aspsps: [{ name: "Beispielbank", country: "DE", maximum_consent_validity: 90 * 86400, psu_types: ["business"] }] });
    if (pathname === "/auth") return json({ url: "https://bank.example/login", authorization_id: "a1" });
    if (pathname === "/sessions")
      return json({
        session_id: "sess-1",
        access: { valid_until: `${tag(80)}T00:00:00Z` },
        accounts: [{ uid: "uid-1", account_id: { iban: "DE12500105170648489890" }, identification_hash: "hash-1", name: "Geschäftskonto", currency: "EUR" }],
      });
    if (pathname.endsWith("/balances")) return json({ balances: [] });
    return json({ transactions: umsaetze, continuation_key: null });
  }) as typeof fetch;

  beforeAll(async () => {
    sql = await setupTestDb();
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    Object.assign(process.env, { ENABLE_BANKING_APP_ID: "app-1", ENABLE_BANKING_KEY: privateKey.replace(/\n/g, "\\n") });
    sync = await import("./bank-sync.ts");
    const zugang = await import("./eb-zugang.ts");
    zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: bankFetch }));
  }, 60_000);

  beforeEach(async () => {
    await leeren(sql)`truncate bank_transactions, bank_imports, import_sources, bank_connections, bank_accounts cascade`;
    // Warum nicht mit `leeren`, steht in import-viele-umsaetze.test.ts
    await ohneTrigger(sql, (tx) => tx`truncate audit_log cascade`);
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("übernimmt beim ersten Abruf alle, der nächste erkennt sie wieder", async () => {
    await sync.startConnection("test-user", { aspspName: "Beispielbank", country: "DE", psuType: "business", fetchFrom: tag(-20) });
    const [wartet] = await sql`select state from bank_connections`;
    const erster = await sync.completeConnection("test-user", { state: wartet!.state, code: "code-1" });
    expect(erster).toMatchObject({ ok: true, message: expect.stringContaining(`Beispielbank verbunden, ${VIELE} neue Umsätze.`) });
    expect(await sql`select added, skipped from bank_imports`).toEqual([{ added: VIELE, skipped: 0 }]);
    const [stand] = await sql`select (select count(*) from bank_transactions)::int as umsaetze, count(distinct transaction_id)::int as bewegungen
      from import_movements m join bank_transactions t on t.id = m.transaction_id and t.bank_reference = m.source_event_id`;
    expect(stand).toEqual({ umsaetze: VIELE, bewegungen: VIELE });

    const zweiter = await sync.syncConnection("test-user", erster.connectionId);
    expect(zweiter).toMatchObject({ added: 0, error: null, accounts: [{ added: 0, skipped: VIELE }] });
    expect(await sql`select count(*)::int as n from bank_import_transactions`).toEqual([{ n: VIELE }]);
  }, 60_000);

  describe("ein späterer Block scheitert", () => {
    // Drei Blöcke, der letzte nur halb voll
    const transactions = umsaetze.slice(0, 2500);

    /** Lieferung mit diesen Umsätzen, wie sie der Abruf an `storeBatch` gibt */
    const lieferung = (fetchId: string, umsaetzeDerBank = transactions) => {
      const fenster = { transactions: umsaetzeDerBank, balances: [], dateFrom: tag(-20), dateTo: tag(0) };
      return abrufNachVertrag({
        ...fenster,
        identificationHash: "hash-1",
        now: new Date(`${tag(0)}T12:00:00Z`),
        fetchId,
        statement: enableBankingStatement({ account: { uid: "uid-1", account_id: { iban: "DE12500105170648489890" } }, ...fenster }),
        source: { filename: fetchId, sha256: fetchId },
      }).input;
    };
    const speichere = async (input: ReturnType<typeof lieferung>) => {
      const { storeBatch } = await import("./import-batch.ts");
      const { withActor } = await import("../../db/actor.ts");
      return withActor("test-user", (tx) => storeBatch(tx, input, null));
    };
    const stand = async () =>
      (
        await sql`select (select count(*) from bank_accounts)::int as konten, (select count(*) from bank_imports)::int as importe,
          (select count(*) from bank_transactions)::int as umsaetze, (select count(*) from import_sources)::int as quellen,
          (select count(*) from import_batches)::int as lieferungen, (select count(*) from import_movements)::int as bewegungen,
          (select count(*) from bank_import_transactions)::int as wieder, (select count(*) from import_conflicts)::int as konflikte,
          (select count(*) from audit_log)::int as protokoll`
      )[0];
    /** Lehnt für die Dauer des Speicherns genau eine Zeile ab, die erst im letzten Block steht */
    const scheitertAn = async (tabelle: string, bedingung: string, speichern: () => Promise<unknown>) => {
      await sql.unsafe(`alter table ${tabelle} add constraint test_letzter_block check (${bedingung}) not valid`);
      try {
        await expect(speichern()).rejects.toMatchObject({ cause: { code: "23514", constraint_name: "test_letzter_block" } });
      } finally {
        await sql.unsafe(`alter table ${tabelle} drop constraint test_letzter_block`);
      }
    };

    it("speichert nichts, weder bei neuen Bewegungen noch bei wieder gelieferten Umsätzen", async () => {
      const leer = await stand();
      await scheitertAn("import_movements", "source_event_id <> 'ER-2500'", () => speichere(lieferung("erster")));
      expect(await stand()).toEqual(leer);

      expect(await speichere(lieferung("erster"))).toMatchObject({ added: 2500, skipped: 0 });
      const gespeichert = await stand();
      expect(gespeichert).toMatchObject({ konten: 1, importe: 1, umsaetze: 2500, quellen: 1, lieferungen: 1, bewegungen: 2500, wieder: 0 });
      // Wieder gelieferte Umsätze schreibt Haben nach ihrer Kennung sortiert
      const [letzter] = await sql`select id from bank_transactions order by id desc limit 1`;
      await scheitertAn("bank_import_transactions", `transaction_id <> '${letzter!.id}'`, () => speichere(lieferung("zweiter")));
      expect(await stand()).toEqual(gespeichert);
    }, 60_000);

    it("hält von einem abgelehnten Abruf keinen Konflikt und keinen Import fest", async () => {
      const { recordRefusedBatch } = await import("./import-konflikt.ts");
      const { withActor } = await import("../../db/actor.ts");
      const { accountId } = await speichere(lieferung("erster"));
      const gespeichert = await stand();
      // Dieselben Kennungen mit anderem Betrag: je Umsatz ein Konflikt
      const anders = lieferung(
        "zweiter",
        transactions.map((t) => ({ ...t, transaction_amount: { currency: "EUR", amount: "99.99" } })),
      );
      const abgelehnt = await speichere(anders).catch((error: unknown) => error);
      expect(abgelehnt).toMatchObject({ conflicts: { length: 2500 } });
      const festhalten = () => withActor("test-user", (tx) => recordRefusedBatch(tx, accountId, anders, abgelehnt as Parameters<typeof recordRefusedBatch>[3]));
      await scheitertAn("import_conflicts", "transaction ->> 'bankReference' <> 'ER-2500'", festhalten);
      expect(await stand()).toEqual(gespeichert);
    }, 60_000);
  });
});
