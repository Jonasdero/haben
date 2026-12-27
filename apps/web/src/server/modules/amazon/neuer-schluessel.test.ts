import { randomBytes } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "../../env.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { amazonApi } from "./test-amazon-api.ts";

/* Amazon nach einem neuen HABEN_ENCRYPTION_KEY (#4189): Zugang vollständig neu eintragen, Zeitplan und Stand bleiben. */

const ACTOR = "test-user";
const ZUGANG = { clientId: "amzn1.application-oa2-client.beispielAB12", clientSecret: "amzn1.oa2-cs.v1.geheim", refreshToken: "Atzr|token" };
const JETZT = new Date("2026-12-05T05:30:00Z");

describe.skipIf(!testDatabaseUrl)("Amazon nach einem neuen HABEN_ENCRYPTION_KEY (Postgres)", () => {
  let amazon: typeof import("./index.ts");
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    amazon = await import("./index.ts");
    amazon.setAmazonSpClientFactory(amazonApi().factory);
    const bank = await import("../bank/index.ts");
    await bank.createProviderAccount(ACTOR, { name: "Amazon.de", provider: "amazon", marketplace: "Amazon.de" });
  }, 60_000);

  beforeEach(async () => {
    await leeren(sql)`truncate amazon_sp_connections`;
    await amazon.saveAmazonSpConnection(ACTOR, ZUGANG);
    await amazon.saveAmazonZeitplan(ACTOR, { intervall: "woechentlich", stunde: 7, aktiv: true });
    await sql`update amazon_sp_connections set last_check_at = '2026-11-20T06:00:00Z'`;
    env().HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  });

  afterAll(async () => {
    await sql?.end();
  });

  it("nennt fehlende Felder, trägt den Zugang neu ein und behält Zeitplan und Stand", async () => {
    expect(await amazon.amazonSpSummary()).toMatchObject({ configured: true, unlesbar: true });
    expect(await amazon.loadAmazonZeitplan()).toMatchObject({ lastError: expect.stringContaining("neu ein") });
    await expect(amazon.amazonDatenabruf(ACTOR)).rejects.toThrow(/nicht mehr lesen/);

    await expect(amazon.saveAmazonSpConnection(ACTOR, { refreshToken: ZUGANG.refreshToken })).rejects.toThrow("Client-ID, Client-Secret fehlt.");
    await amazon.saveAmazonSpConnection(ACTOR, ZUGANG);
    expect((await amazon.loadAmazonSpConnection())?.credentials).toEqual(ZUGANG);
    expect(await amazon.amazonSpSummary()).toMatchObject({
      unlesbar: false,
      pruefIntervall: "woechentlich",
      pruefStunde: 7,
      aktiv: true,
      lastCheckAt: new Date("2026-11-20T06:00:00Z"),
      lastError: null,
    });
  });

  it("lässt den am nicht lesbaren Zugang gescheiterten Abruf nach dem neuen Eintragen nicht als Fehler oder als Stand stehen", async () => {
    expect(await amazon.runDueAmazonAbruf(JETZT)).toMatchObject({ geprueft: true, fehler: [expect.stringContaining("nicht mehr lesen")] });
    await amazon.saveAmazonSpConnection(ACTOR, ZUGANG);
    expect(await amazon.loadAmazonZeitplan()).toMatchObject({ lastError: null, lastCheckAt: null });
    // Fällig gleich beim nächsten Lauf des Zeitplans statt erst nach einem Tag
    expect(await amazon.runDueAmazonAbruf(new Date(JETZT.getTime() + 2 * 3_600_000))).toMatchObject({ geprueft: true, fehler: [] });
  });

  it("entfernt den Zugang", async () => {
    await amazon.deleteAmazonSpConnection(ACTOR);
    expect(await amazon.amazonSpSummary()).toMatchObject({ configured: false, unlesbar: false });
  });
});
