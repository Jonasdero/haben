import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StripeClient } from "@haben/import";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Verbindung entfernen oder ändern, während ihr Abruf speichert (#4175): Beide sperren in derselben Reihenfolge und warten
 * höchstens aufeinander. Der Test hält das Speichern über eine Tabellensperre an, bis auch die zweite Seite wartet.
 */

const HEUTE = new Date("2026-11-07T10:00:00Z");
const actor = "test-user";

describe.skipIf(!testDatabaseUrl)("Sperren von Abruf und Verbindung (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  /** Läuft einmal, während Haben die Bewegungen holt */
  let beimHolen: (() => Promise<unknown>) | null = null;

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    psp.setStripeClientFactory(
      ({ apiKey }) =>
        ({
          accountId: async () => `acct_${apiKey.slice(8)}`,
          balanceTransactions: async () => {
            const einmal = beimHolen;
            beimHolen = null;
            await einmal?.();
            return [
              {
                id: `txn_${apiKey.slice(8)}`,
                amount: 2000,
                created: Math.floor(Date.parse("2026-11-05T10:00:00Z") / 1000),
                currency: "eur",
                description: "Zahlung",
                fee: 0,
                net: 2000,
                reporting_category: "charge",
                source: null,
                status: "available",
                type: "charge",
              },
            ];
          },
        }) as unknown as StripeClient,
    );
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });

  /** Wartet, bis so viele Sitzungen dieser Datenbank an einer Sperre hängen */
  async function wartende(zahl: number) {
    const lies = async () =>
      (await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n as number;
    await expect.poll(lies, { timeout: 8_000, interval: 20 }).toBeGreaterThanOrEqual(zahl);
  }

  async function waehrendDesSpeicherns(
    id: string,
    stoeren: () => Promise<unknown>,
    { tabelle = "import_batches", tag = HEUTE }: { tabelle?: "import_batches" | "import_sources" | "bank_imports"; tag?: Date } = {},
  ) {
    const halter = await sql.reserve();
    const laufend: Promise<unknown>[] = [];
    try {
      await halter`begin`;
      await halter`lock table ${halter(tabelle)} in share mode`;
      laufend.push(psp.abrufen(actor, id, tag));
      await wartende(1);
      laufend.push(stoeren());
      await wartende(2);
    } finally {
      await halter`commit`;
      halter.release();
    }
    return Promise.all(laufend);
  }

  const verbinden = (apiKey: string, name: string) =>
    psp.speichereVerbindung(actor, { provider: "stripe", name, eingabe: { apiKey }, fetchFrom: "2026-11-01" });

  it("Entfernen wartet auf den Abruf, der seine Umsätze übernimmt", async () => {
    const { id } = await verbinden("rk_live_entfernenaaaaa", "Entfernen");
    const [abruf] = await waehrendDesSpeicherns(id, () => psp.entferneVerbindung(actor, id));
    expect(abruf).toMatchObject({ error: null, added: 1 });
    expect(await psp.ladeVerbindung(id)).toBeNull();
  }, 30_000);

  it("Entfernen wartet auch, bevor der Abruf die Sperre des Audit-Logs hält", async () => {
    const { id } = await verbinden("rk_live_entfernenfrueh", "Entfernen früh");
    const [abruf] = await waehrendDesSpeicherns(id, () => psp.entferneVerbindung(actor, id), { tabelle: "import_sources" });
    expect(abruf).toMatchObject({ error: null, added: 1 });
  }, 30_000);

  it("Wechsel auf ein anderes Stripe-Konto mit neuem Konto in Haben wartet ebenso", async () => {
    const { id } = await verbinden("rk_live_wechselaltaaaa", "Wechsel");
    expect((await psp.abrufen(actor, id, HEUTE)).error).toBeNull();
    const alt = (await psp.ladeVerbindung(id))!.row.bankAccountId;
    const [abruf] = await waehrendDesSpeicherns(
      id,
      () => psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Wechsel", eingabe: { apiKey: "rk_live_wechselneuaaaa" }, fetchFrom: "2026-11-01" }),
      { tabelle: "bank_imports", tag: new Date("2026-11-08T10:00:00Z") },
    );
    expect(abruf).toMatchObject({ error: null });
    const neu = (await psp.ladeVerbindung(id))!.row;
    expect(neu.accountId).toBe("acct_wechselneuaaaa");
    expect(neu.bankAccountId).not.toBe(alt);
    // Der Stand des alten Kontos gilt nicht für das neue
    expect(neu).toMatchObject({ fetchFrom: "2026-11-01", lastSyncAt: null, lastError: null });
  }, 30_000);

  it("Umbenennen wartet ebenso", async () => {
    const { id } = await verbinden("rk_live_umbenennenaaaa", "Umbenennen");
    const bankAccountId = (await psp.ladeVerbindung(id))!.row.bankAccountId;
    const [abruf] = await waehrendDesSpeicherns(id, () =>
      psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Neuer Name", bankAccountId, fetchFrom: "2026-11-01" }),
    );
    expect(abruf).toMatchObject({ error: null, added: 1 });
    expect((await psp.ladeVerbindung(id))!.row.name).toBe("Neuer Name");
  }, 30_000);

  it("übernimmt nichts, wenn die Verbindung beim Holen ein anderes Stripe-Konto oder ein anderes Konto in Haben bekommt", async () => {
    const { id } = await verbinden("rk_live_kontoaltaaaa", "Geändert");
    const konto = (await psp.ladeVerbindung(id))!.row.bankAccountId!;
    const aendern = (rest: { eingabe?: Record<string, string>; bankAccountId: string }) =>
      psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Geändert", fetchFrom: "2026-11-01", ...rest });
    beimHolen = () => aendern({ eingabe: { apiKey: "rk_live_kontoneuaaaa" }, bankAccountId: konto });
    expect(await psp.abrufen(actor, id, HEUTE)).toMatchObject({ added: 0, error: expect.stringContaining("während des Abrufs") });
    const bank = await import("../bank/index.ts");
    const ziel = await bank.createProviderAccount(actor, { name: "Anderes Ziel", provider: "stripe" });
    beimHolen = () => aendern({ bankAccountId: ziel.id });
    expect(await psp.abrufen(actor, id, HEUTE)).toMatchObject({ added: 0, error: expect.stringContaining("während des Abrufs") });
    expect(await sql`select id from bank_transactions where bank_account_id in (${konto}, ${ziel.id})`).toHaveLength(0);
  });

  it("ein Abruf von Hand oder nach Zeitplan schreibt nach dem Wechsel des Stripe-Kontos weder Stand noch Fehler", async () => {
    for (const { id } of await sql<{ id: string }[]>`select id from psp_connections`) await psp.entferneVerbindung(actor, id);
    const { id } = await verbinden("rk_live_standaltaaaaa", "Stand");
    const wechseln = (apiKey: string) => () =>
      psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Stand", eingabe: { apiKey }, fetchFrom: "2026-10-01" });
    const unberuehrt = { fetchFrom: "2026-10-01", lastSyncAt: null, lastError: null, coveredFrom: null, coveredTo: null };
    beimHolen = wechseln("rk_live_standneuaaaaa");
    expect((await psp.abrufen(actor, id, HEUTE)).error).toContain("während des Abrufs");
    expect((await psp.ladeVerbindung(id))!.row).toMatchObject({ accountId: "acct_standneuaaaaa", ...unberuehrt });
    beimHolen = wechseln("rk_live_standplanaaaa");
    expect((await psp.runDuePspSyncs(HEUTE)).errors).toEqual([expect.stringContaining("während des Abrufs")]);
    expect((await psp.ladeVerbindung(id))!.row).toMatchObject({ accountId: "acct_standplanaaaa", ...unberuehrt });
  });

  it("ein beim Holen vorgezogenes „Abruf ab“ bleibt der nächste Startpunkt", async () => {
    const { id } = await verbinden("rk_live_vorziehenaaaa", "Vorziehen");
    beimHolen = () => psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Vorziehen", fetchFrom: "2026-09-01" });
    expect(await psp.abrufen(actor, id, HEUTE)).toMatchObject({ added: 1, error: null });
    expect((await psp.ladeVerbindung(id))!.row).toMatchObject({ fetchFrom: "2026-09-01", lastSyncAt: null });
    // Der nächste Abruf rückt den Stand wieder vor
    expect((await psp.abrufen(actor, id, HEUTE)).error).toBeNull();
    const danach = (await psp.ladeVerbindung(id))!.row;
    expect(danach.lastSyncAt).toEqual(HEUTE);
    expect(danach.fetchFrom > "2026-09-01").toBe(true);
    expect(danach).toMatchObject({ coveredFrom: "2026-09-01", coveredTo: "2026-11-07" });
    // Auch der abgerufene Zeitraum (#4137) bleibt stehen, wenn sich „Abruf ab“ beim Holen ändert
    beimHolen = () => psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Vorziehen", fetchFrom: "2026-08-01" });
    expect((await psp.abrufen(actor, id, new Date("2026-11-09T10:00:00Z"))).error).toBeNull();
    expect((await psp.ladeVerbindung(id))!.row).toMatchObject({ fetchFrom: "2026-08-01", coveredFrom: "2026-09-01", coveredTo: "2026-11-07" });
  });

  it("ein gelungener Abruf löscht den alten Fehler, auch wenn beim Holen „Abruf ab“ geändert wird", async () => {
    const { id } = await verbinden("rk_live_fehleraltaaaa", "Alter Fehler");
    beimHolen = () => Promise.reject(new Error("Stripe antwortet nicht"));
    expect((await psp.abrufen(actor, id, HEUTE, "zeitplan")).error).toContain("Stripe antwortet nicht");
    expect((await psp.ladeVerbindung(id))!.row.lastSyncAt).toEqual(HEUTE);
    beimHolen = () => psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Alter Fehler", fetchFrom: "2026-09-01" });
    expect((await psp.abrufen(actor, id, HEUTE)).error).toBeNull();
    // Ohne Fehler gälte lastSyncAt als Abruf ab dem neuen Tag; leer holt der Zeitplan gleich nach
    expect((await psp.ladeVerbindung(id))!.row).toMatchObject({ lastError: null, fetchFrom: "2026-09-01", lastSyncAt: null });
  });

  it("der Zeitplan zählt den Fehlschlag einer Verbindung, die während des Abrufs einer anderen umgestellt wurde", async () => {
    for (const { id } of await sql<{ id: string }[]>`select id from psp_connections`) await psp.entferneVerbindung(actor, id);
    await verbinden("rk_live_planersteaaaa", "Erste");
    const { id } = await verbinden("rk_live_planzweiteaaa", "Zweite");
    beimHolen = async () => {
      await psp.speichereVerbindung(actor, { id, provider: "stripe", name: "Zweite", fetchFrom: "2026-09-01" });
      beimHolen = () => Promise.reject(new Error("Stripe antwortet nicht"));
    };
    expect((await psp.runDuePspSyncs(HEUTE)).errors).toEqual([expect.stringContaining("Zweite: Abruf fehlgeschlagen")]);
    expect((await psp.ladeVerbindung(id))!.row).toMatchObject({
      lastError: expect.stringContaining("Stripe antwortet nicht"),
      lastSyncAt: HEUTE,
      fetchFrom: "2026-09-01",
    });
  });
});
