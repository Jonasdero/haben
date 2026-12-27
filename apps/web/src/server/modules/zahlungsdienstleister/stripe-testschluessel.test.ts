import { randomBytes } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { StripeBalanceTransaction, StripeClient } from "@haben/import";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Testschlüssel von Stripe mit STRIPE_ALLOW_TEST_KEYS (#4175) gegen Postgres: ab Werk abgelehnt, erlaubt nur in ein eigenes
 * Konto mit der Kennung „…:test“, nie zusammen mit echten Umsätzen. Testmodus und Livemodus eines Stripe-Kontos melden dieselbe
 * Kennung (`acct_…`), deshalb antwortet der nachgebaute Client beiden Schlüsseln gleich.
 */

const LIVE = "rk_live_echtaaaaaaaa";
const TEST = "rk_test_probeaaaaaaaa";
const HEUTE = new Date("2026-11-07T10:00:00Z");
const actor = "test-user";

const zahlung = (id: string): StripeBalanceTransaction => ({
  id,
  amount: 2000,
  created: Math.floor(Date.parse("2026-11-05T10:00:00Z") / 1000),
  currency: "eur",
  description: `Zahlung ${id}`,
  fee: 0,
  net: 2000,
  reporting_category: "charge",
  source: null,
  status: "available",
  type: "charge",
});

describe.skipIf(!testDatabaseUrl)("Stripe-Testschlüssel (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let e: ReturnType<typeof import("../../env.ts").env>;
  let sql: postgres.Sql;
  /** Schlüssel, mit denen Haben Stripe gefragt hat */
  const gefragt: string[] = [];

  const verbinden = (apiKey: string, name: string, rest: { id?: string; bankAccountId?: string } = {}) =>
    psp.speichereVerbindung(actor, { provider: "stripe", name, eingabe: { apiKey }, fetchFrom: "2026-11-01", ...rest });
  const zeile = async (id: string) => (await psp.ladeVerbindung(id))!.row;

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    bank = await import("../bank/index.ts");
    e = (await import("../../env.ts")).env();
    psp.setStripeClientFactory(({ apiKey }) => {
      gefragt.push(apiKey);
      const id = apiKey.includes("_test_") ? "txn_test" : "txn_live";
      return { accountId: async () => "acct_shop", balanceTransactions: async () => [zahlung(id)] } as unknown as StripeClient;
    });
  }, 60_000);

  beforeEach(() => {
    e.STRIPE_ALLOW_TEST_KEYS = true;
    gefragt.length = 0;
  });

  afterAll(async () => {
    e.STRIPE_ALLOW_TEST_KEYS = false;
    await sql?.end();
  });

  it("lehnt Testschlüssel ohne die Variable beim Prüfen und Speichern ab, ohne Stripe zu fragen", async () => {
    e.STRIPE_ALLOW_TEST_KEYS = false;
    for (const apiKey of [TEST, "sk_test_probeaaaaaaaa"]) {
      await expect(psp.zugangPruefen("stripe", { apiKey }, {})).rejects.toMatchObject({
        message: expect.stringContaining("nur Live-Umsätze"),
        felder: ["apiKey"],
      });
      await expect(verbinden(apiKey, "Probe")).rejects.toThrow("nur Live-Umsätze");
    }
    expect(gefragt).toEqual([]);
    expect(await sql`select id from psp_connections`).toHaveLength(0);
  });

  it("verbindet mit der Variable rk_test_ und sk_test_, sagt „Testdaten“ und legt trotz freiem Konto ein eigenes an", async () => {
    // Ein freies Stripe-Konto mit echten Umsätzen aus dem CSV-Export: „Automatisch“ nähme es für einen Live-Schlüssel
    await bank.createProviderAccount(actor, { name: "Echter Shop", provider: "stripe" });
    expect((await psp.zugangPruefen("stripe", { apiKey: LIVE }, {})).konto?.name).toBe("Echter Shop");

    for (const apiKey of [TEST, "sk_test_probeaaaaaaaa"]) {
      const pruefung = await psp.zugangPruefen("stripe", { apiKey }, {});
      expect(pruefung).toMatchObject({ accountId: "acct_shop:test", konto: null, testdaten: true });
      expect(pruefung.hinweise.join(" ")).toContain("Testdaten");
      const { id } = await verbinden(apiKey, "Sandbox");
      const row = await zeile(id);
      expect(row.accountId).toBe("acct_shop:test");
      const uebersicht = await psp.verbindungenUebersicht();
      expect(uebersicht.verbindungen.find((v) => v.id === id)).toMatchObject({
        kontoName: "Sandbox",
        testdaten: true,
        hinweis: expect.stringContaining("Testdaten"),
      });
      expect(await bank.testkonten()).toEqual([row.bankAccountId]);
      await psp.entferneVerbindung(actor, id);
      // Ohne Abruf und ohne Verbindung ist das Konto leer und kein Testkonto mehr
      expect(await bank.testkonten()).toEqual([]);
    }
  });

  it("hält Livemodus und Testmodus desselben Stripe-Kontos in getrennten Konten", async () => {
    const { id: live } = await verbinden(LIVE, "Live");
    const { id: test } = await verbinden(TEST, "Test");
    for (const id of [live, test]) expect((await psp.abrufen(actor, id, HEUTE)).error).toBeNull();
    const [liveKonto, testKonto] = [(await zeile(live)).bankAccountId!, (await zeile(test)).bankAccountId!];
    expect(testKonto).not.toBe(liveKonto);
    expect(await sql`select bank_reference as ref, bank_account_id as konto from bank_transactions order by ref`).toEqual([
      { ref: "txn_live", konto: liveKonto },
      { ref: "txn_test", konto: testKonto },
    ]);
    expect(await sql`select external_account_id as id, bank_account_id as konto from import_sources order by id`).toEqual([
      { id: "acct_shop", konto: liveKonto },
      { id: "acct_shop:test", konto: testKonto },
    ]);
    expect(await bank.testkonten()).toEqual([testKonto]);
  });

  it("nimmt an einer Verbindung keinen Schlüssel des anderen Modus und ändert dabei nichts", async () => {
    const vorher = await sql`select name, account_id, key_hint, bank_account_id, ciphertext from psp_connections order by name`;
    for (const [name, apiKey] of [
      ["Live", "rk_test_wechselaaaaaa"],
      ["Test", "rk_live_wechselaaaaaa"],
    ] as const) {
      const [row] = await sql`select id from psp_connections where name = ${name}`;
      await expect(verbinden(apiKey, name, { id: row!.id })).rejects.toMatchObject({
        message: expect.stringContaining("eigene Verbindung"),
        felder: ["apiKey"],
      });
    }
    expect(await sql`select name, account_id, key_hint, bank_account_id, ciphertext from psp_connections order by name`).toEqual(vorher);
  });

  it("ruft ohne die Variable nicht mehr ab und behält die Kennzeichnung, auch nach dem Entfernen der Verbindung", async () => {
    const [row] = await sql`select id, bank_account_id as konto from psp_connections where name = 'Test'`;
    e.STRIPE_ALLOW_TEST_KEYS = false;
    const result = await psp.abrufen(actor, row!.id, HEUTE);
    expect(result).toMatchObject({ added: 0, error: expect.stringContaining("STRIPE_ALLOW_TEST_KEYS") });
    expect(gefragt).toEqual([]);
    expect(await bank.testkonten()).toEqual([row!.konto]);
    await psp.entferneVerbindung(actor, row!.id);
    expect(await bank.testkonten()).toEqual([row!.konto]);
  });

  it("nimmt nach neuem Verbinden wieder das gebundene Testkonto, auch gewählt; ein stillgelegtes lässt sich weiter bearbeiten", async () => {
    const [quelle] = await sql`select bank_account_id as konto from import_sources where external_account_id = 'acct_shop:test'`;
    const { id } = await verbinden(TEST, "Test", { bankAccountId: quelle!.konto });
    expect((await zeile(id)).bankAccountId).toBe(quelle!.konto);
    await sql`update bank_accounts set closed_on = '2026-11-20' where id = ${quelle!.konto}`;
    await psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Stillgelegt", bankAccountId: quelle!.konto, fetchFrom: "2026-11-01" });
    await psp.entferneVerbindung(actor, id);
    await expect(verbinden(TEST, "Test")).rejects.toThrow("stillgelegte Konto");
    await sql`update bank_accounts set closed_on = null where id = ${quelle!.konto}`;
  });

  it("bleibt nach einem neuen HABEN_ENCRYPTION_KEY gekennzeichnet und nimmt nur wieder einen Testschlüssel (#4189)", async () => {
    const { id } = await verbinden(TEST, "Test");
    const { bankAccountId } = await zeile(id);
    const alterSchluessel = e.HABEN_ENCRYPTION_KEY;
    e.HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    try {
      const stand = async () => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.id === id);
      expect(await stand()).toMatchObject({ unlesbar: true, testdaten: true, hinweis: expect.stringContaining("Testdaten") });
      await expect(verbinden(LIVE, "Test", { id })).rejects.toThrow("Diese Verbindung holt Testdaten");
      await verbinden(TEST, "Test", { id });
      expect(await stand()).toMatchObject({ unlesbar: false, testdaten: true, accountId: "acct_shop:test", bankAccountId });
    } finally {
      e.HABEN_ENCRYPTION_KEY = alterSchluessel;
      await psp.entferneVerbindung(actor, id);
    }
  });

  it("lässt den Hinweis zur Sandbox eines anderen Anbieters stehen", async () => {
    await sql`insert into psp_connections (provider, name, account_id, config, ciphertext, fetch_from, abruf_start)
      values ('paypal', 'PayPal Sandbox', 'pp-1', '{"sandbox":true}', '\\x00', '2026-11-01', '2026-11-01')`;
    const verbindung = (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.name === "PayPal Sandbox")!;
    expect(verbindung).toMatchObject({ hinweis: expect.stringContaining("Sandbox"), testdaten: false });
    await psp.entferneVerbindung(actor, verbindung.id);
  });

  it("gibt einem Live-Schlüssel kein Testkonto und einem Testschlüssel kein Konto mit echten Umsätzen, auch nicht gewählt", async () => {
    const [quelle] = await sql`select bank_account_id as konto from import_sources where external_account_id = 'acct_shop:test'`;
    const [live] = await sql`select id, bank_account_id as konto from psp_connections where name = 'Live'`;
    await psp.entferneVerbindung(actor, live!.id);
    await expect(verbinden(LIVE, "Live", { bankAccountId: quelle!.konto })).rejects.toMatchObject({ felder: ["bankAccountId"] });
    await expect(verbinden(TEST, "Test", { bankAccountId: live!.konto })).rejects.toMatchObject({ felder: ["bankAccountId"] });
  });

  describe("Umsätze aus einer Datei und Änderungen während des Abrufs", () => {
    const csv = (id: string) => ({
      bytes: new TextEncoder().encode(
        `balance_transaction_id,created_utc,reporting_category,gross,fee,net,currency,description\n${id},2026-10-05 10:00:00,charge,20.00,0.00,20.00,eur,Echt`,
      ),
      filename: "balance-history.csv",
    });
    const umsaetze = async (konto: string) =>
      (await sql`select bank_reference as ref from bank_transactions where bank_account_id = ${konto} order by ref`).map((z) => z.ref as string);
    /** Läuft einmal, während Haben die Bewegungen des Testschlüssels holt */
    let waehrend: (() => Promise<unknown>) | null = null;

    beforeEach(() => {
      waehrend = null;
      psp.setStripeClientFactory(({ apiKey }) => {
        const [, modus, konto] = /^rk_(live|test)_([a-z]+)$/.exec(apiKey)!;
        return {
          accountId: async () => `acct_${konto}`,
          balanceTransactions: async () => {
            const einmal = waehrend;
            waehrend = null;
            await einmal?.();
            return [zahlung(`txn_${modus}_${konto}`)];
          },
        } as unknown as StripeClient;
      });
    });

    it("nimmt vor dem Abruf, danach und nach dem Entfernen keine Datei ins Testkonto", async () => {
      const { id } = await verbinden("rk_test_dateiaaaaaaa", "Datei");
      const konto = (await zeile(id)).bankAccountId!;
      const ablehnung = () => expect(bank.importStatementFile(actor, csv("txn_echt"), konto)).rejects.toThrow("nimmt keine Datei an");
      await ablehnung();
      expect((await psp.abrufen(actor, id, HEUTE)).error).toBeNull();
      await ablehnung();
      await psp.entferneVerbindung(actor, id);
      await ablehnung();
      expect(await umsaetze(konto)).toEqual(["txn_test_dateiaaaaaaa"]);
    });

    it("übernimmt nichts, wenn die Verbindung während des Abrufs entfernt wird und ihr Konto schon einer Live-Verbindung gehört", async () => {
      const { id } = await verbinden("rk_test_wechselaaaaa", "Test entfernt");
      const konto = (await zeile(id)).bankAccountId!;
      let live = "";
      waehrend = async () => {
        await psp.entferneVerbindung(actor, id);
        live = (await verbinden("rk_live_wechselaaaaa", "Live danach", { bankAccountId: konto })).id;
      };
      expect(await psp.abrufen(actor, id, HEUTE)).toMatchObject({ added: 0, error: expect.stringContaining("während des Abrufs") });
      expect((await psp.abrufen(actor, live, HEUTE)).error).toBeNull();
      expect(await umsaetze(konto)).toEqual(["txn_live_wechselaaaaa"]);
      expect(await bank.testkonten()).not.toContain(konto);
    });

    it("übernimmt nichts, wenn nach dem Entfernen schon eine Datei im Konto steht", async () => {
      const { id } = await verbinden("rk_test_leeraaaaaaaa", "Test mit Datei");
      const konto = (await zeile(id)).bankAccountId!;
      waehrend = async () => {
        await psp.entferneVerbindung(actor, id);
        await bank.importStatementFile(actor, csv("txn_echt_danach"), konto);
      };
      expect((await psp.abrufen(actor, id, HEUTE)).error).toContain("während des Abrufs");
      expect(await umsaetze(konto)).toEqual(["txn_echt_danach"]);
    });
  });

  it("gibt Testdaten immer ein eigenes Konto, ein anderes lässt sich nicht wählen; Umbenennen geht weiter", async () => {
    psp.setStripeClientFactory(() => ({ accountId: async () => "acct_zweites" }) as unknown as StripeClient);
    const leer = await bank.createProviderAccount(actor, { name: "Leer", provider: "stripe" });
    const testschluessel = "rk_test_zweitesaaaaaa";
    await expect(verbinden(testschluessel, "Zweiter Test", { bankAccountId: leer.id })).rejects.toMatchObject({
      message: expect.stringContaining("eigenes Konto"),
      felder: ["bankAccountId"],
    });
    const { id } = await verbinden(testschluessel, "Zweiter Test");
    const konto = (await zeile(id)).bankAccountId!;
    expect(konto).not.toBe(leer.id);
    await psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Umbenannt", bankAccountId: konto, fetchFrom: "2026-11-01" });
    expect(await zeile(id)).toMatchObject({ name: "Umbenannt", bankAccountId: konto });
    await expect(
      psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Umbenannt", bankAccountId: leer.id, fetchFrom: "2026-11-01" }),
    ).rejects.toThrow("eigenes Konto");
  });
});
