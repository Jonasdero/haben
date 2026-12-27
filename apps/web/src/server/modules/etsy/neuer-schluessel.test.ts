import { randomBytes } from "node:crypto";
import type { EtsyClient } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../env.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Etsy nach einem neuen HABEN_ENCRYPTION_KEY (#4189): Die Einstellungen laden, der Zugang lässt sich neu eintragen, trennen und
 * entfernen, und der Abruf macht dort weiter, wo er aufgehört hat. Shop und Kennungen sind erfunden.
 */

const ACTOR = "test-user";
const JETZT = new Date("2026-07-05T10:00:00Z");
const ZUGANG = { keystring: "abc", fetchFrom: "2026-03" };

describe.skipIf(!testDatabaseUrl)("Etsy nach einem neuen HABEN_ENCRYPTION_KEY (Postgres)", () => {
  let etsy: typeof import("./index.ts");
  let sql: postgres.Sql;
  /** Shop, den Etsy nach der Freigabe nennt; leer: Die Abfrage scheitert, etwa an einem vertippten Geheimnis */
  let shopId = "";
  /** Beginn jedes Abrufs bei der nachgebauten API */
  const abrufe: string[] = [];

  beforeAll(async () => {
    sql = await setupTestDb();
    etsy = await import("./index.ts");
    const client: EtsyClient = {
      ledger: async (von) => {
        abrufe.push(new Date(von * 1000).toISOString().slice(0, 10));
        return [];
      },
      ordersFor: async () => new Map(),
      shop: async () => {
        if (!shopId) throw new Error("Invalid API key");
        return { shopId, shopName: "BeispielShop" };
      },
      tokens: () => ({ accessToken: "gut", refreshToken: "erneuern", expiresAt: 4_000_000_000 }),
    };
    etsy.setEtsyClientFactory(() => client);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ access_token: "zugang", refresh_token: "erneuern", expires_in: 3600 }));
  }, 60_000);

  // Verbunden und bis zum 28. Juni abgerufen, danach mit neuem Schlüssel gestartet
  beforeEach(async () => {
    abrufe.length = 0;
    shopId = "12345678";
    await leeren(sql)`truncate etsy_connections, import_sources, bank_transactions, bank_imports, bank_accounts cascade`;
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
    await verbinden();
    await sql`update etsy_connections set fetch_from = '2026-06-28'`;
    env().HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await sql?.end();
  });

  async function verbinden() {
    const state = new URL(await etsy.startEtsyConnection(ACTOR)).searchParams.get("state") ?? "";
    expect(await etsy.completeEtsyConnection(ACTOR, { state, code: "code" })).toMatchObject({ ok: true });
  }

  it("lädt die Einstellungen und sagt an der Verbindung, dass der Zugang neu eingetragen werden muss", async () => {
    const neuEintragen = expect.stringContaining("neu ein");
    expect(await etsy.etsySummary()).toMatchObject({ configured: true, connected: true, zugangFehlt: true, shopId: "12345678", lastError: neuEintragen });
    expect(await etsy.etsyAbrufStand()).toMatchObject({ lastError: neuEintragen });
    await expect(etsy.startEtsyConnection(ACTOR)).rejects.toThrow(/nicht mehr lesen/);
    await expect(etsy.syncEtsy(ACTOR, JETZT)).rejects.toThrow(/nicht mehr lesen/);
    await expect(etsy.runDueEtsySyncs(JETZT)).rejects.toThrow(/nicht mehr lesen/);
  });

  it("trägt den Zugang neu ein, der Abruf macht nach der Freigabe beim letzten Stand weiter", async () => {
    await expect(etsy.saveEtsyConnection(ACTOR, ZUGANG)).rejects.toThrow("Das gemeinsame Geheimnis der Etsy-App (shared secret) fehlt.");
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
    expect(await etsy.etsySummary()).toMatchObject({ connected: false, zugangFehlt: false, lastError: null, naechsterAbrufAb: "2026-06-28" });
    await verbinden();
    expect(await etsy.syncEtsy(ACTOR, JETZT)).toMatchObject({ error: null, accountName: "Etsy" });
    expect(abrufe).toEqual(["2026-06-28"]);
  });

  it("behält den Stand auch, wenn das Geheimnis vor der Freigabe berichtigt wird", async () => {
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "vertippt" });
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
    expect(await etsy.etsySummary()).toMatchObject({ connected: false, naechsterAbrufAb: "2026-06-28" });
  });

  it("behält den Stand auch, wenn erst die Abfrage des Shops am vertippten Geheimnis scheitert", async () => {
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "vertippt" });
    shopId = "";
    const state = new URL(await etsy.startEtsyConnection(ACTOR)).searchParams.get("state") ?? "";
    expect(await etsy.completeEtsyConnection(ACTOR, { state, code: "code" })).toMatchObject({ ok: false });
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
    shopId = "12345678";
    await verbinden();
    expect(await etsy.etsySummary()).toMatchObject({ connected: true, naechsterAbrufAb: "2026-06-28" });
  });

  describe("ein anderer Shop beginnt beim gewählten Monat, denn der Stand gehört zum bisherigen", () => {
    it("nach dem neuen Eintragen", async () => {
      await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
      shopId = "87654321";
      await verbinden();
      expect(await etsy.etsySummary()).toMatchObject({ shopId: "87654321", naechsterAbrufAb: "2026-03-01" });
    });

    it("nach Trennen und neuem Eintragen", async () => {
      await etsy.disconnectEtsyConnection(ACTOR);
      await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
      shopId = "87654321";
      await verbinden();
      expect(await etsy.etsySummary()).toMatchObject({ shopId: "87654321", naechsterAbrufAb: "2026-03-01" });
    });

    it("mit lesbarem Zugang nach Trennen und Speichern", async () => {
      await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
      await verbinden();
      await sql`update etsy_connections set fetch_from = '2026-06-28'`;
      await etsy.disconnectEtsyConnection(ACTOR);
      await etsy.saveEtsyConnection(ACTOR, ZUGANG);
      shopId = "87654321";
      await verbinden();
      expect(await etsy.etsySummary()).toMatchObject({ shopId: "87654321", naechsterAbrufAb: "2026-03-01" });
    });
  });

  it("beginnt mit einer anderen App beim gewählten Monat", async () => {
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, keystring: "andere", sharedSecret: "geheim" });
    expect(await etsy.etsySummary()).toMatchObject({ naechsterAbrufAb: "2026-03-01" });
  });

  it("nimmt Shop und alten Fehler beim neuen Eintragen weg", async () => {
    await sql`update etsy_connections set last_error = 'alter Fehler'`;
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
    expect(await etsy.etsySummary()).toMatchObject({ shopId: "", shopName: "", lastError: null });
    expect(await etsy.etsyAbrufStand()).toBeNull();
  });

  it("bleibt mit lesbarem Zugang beim Speichern ohne Geheimnis verbunden und beginnt wie bisher beim Monat", async () => {
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
    await verbinden();
    await etsy.saveEtsyConnection(ACTOR, ZUGANG);
    expect(await etsy.etsySummary()).toMatchObject({ connected: true, zugangFehlt: false, naechsterAbrufAb: "2026-03-01" });
  });

  it("beginnt beim gewählten Monat, wenn er sich beim neuen Eintragen ändert", async () => {
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim", fetchFrom: "2026-02" });
    expect(await etsy.etsySummary()).toMatchObject({ fetchFrom: "2026-02", naechsterAbrufAb: "2026-02-01" });
  });

  it("trennt die Verbindung; danach fehlt das Geheimnis, der Stand des Abrufs bleibt", async () => {
    await etsy.disconnectEtsyConnection(ACTOR);
    expect(await etsy.etsySummary()).toMatchObject({ configured: true, connected: false, zugangFehlt: true, shopId: "", lastError: null });
    await expect(etsy.startEtsyConnection(ACTOR)).rejects.toThrow("Das gemeinsame Geheimnis der Etsy-App (shared secret) fehlt.");
    await etsy.saveEtsyConnection(ACTOR, { ...ZUGANG, sharedSecret: "geheim" });
    expect(await etsy.etsySummary()).toMatchObject({ zugangFehlt: false, naechsterAbrufAb: "2026-06-28" });
  });

  it("entfernt den Zugang", async () => {
    await etsy.deleteEtsyConnection(ACTOR);
    expect(await etsy.etsySummary()).toMatchObject({ configured: false, zugangFehlt: true });
  });
});
