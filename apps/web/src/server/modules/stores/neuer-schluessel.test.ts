import { generateKeyPairSync, randomBytes } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AppStoreClient, GooglePlayClient } from "@haben/import";
import { env } from "../../env.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* App-Stores nach einem neuen HABEN_ENCRYPTION_KEY (#4189): Schlüssel neu hochladen, Berichte und Stand bleiben. */

const ACTOR = "test-user";
const JETZT = new Date("2026-11-10T10:00:00Z");
const p8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const serviceAccountJson = JSON.stringify({ type: "service_account", client_email: "haben@projekt.iam.gserviceaccount.com", private_key: rsa });

const GOOGLE = { store: "googleplay", bucket: "pubsite_prod_rev_0123", fetchFrom: "2026-09" } as const;
const APPLE = {
  store: "appstore",
  issuerId: "57246542-96fe-1a63-e053-0824d011072a",
  keyId: "2X9R4HXF34",
  vendorNumber: "85012345",
  fetchFrom: "2026-09",
} as const;

describe.skipIf(!testDatabaseUrl)("App-Stores nach einem neuen HABEN_ENCRYPTION_KEY (Postgres)", () => {
  let stores: typeof import("./index.ts");
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    stores = await import("./index.ts");
    const google: GooglePlayClient = {
      listEarnings: async () => [{ name: "earnings/earnings_202609_1-1.zip", month: "2026-09", size: 5 }],
      download: async () => new Uint8Array([0x50, 0x4b, 3, 4, 9]),
    };
    const apple: AppStoreClient = { financeDetail: async (period) => new TextEncoder().encode(`Bericht ${period}`) };
    stores.setStoreClientFactories({ googleplay: () => google, appstore: () => apple });
  }, 60_000);

  beforeEach(async () => {
    await leeren(sql)`truncate store_connections, store_reports cascade`;
  });

  afterAll(async () => {
    await sql?.end();
  });

  it.each([
    { angaben: GOOGLE, schluessel: { serviceAccountJson }, fehlt: "Die Schlüsseldatei des Servicekontos (JSON) fehlt." },
    { angaben: APPLE, schluessel: { privateKey: p8 }, fehlt: "Der Schlüssel (.p8) fehlt." },
  ])("trägt den Zugang neu ein, abgerufene Berichte kommen nicht noch einmal: $angaben.store", async ({ angaben, schluessel, fehlt }) => {
    await stores.saveStoreConnection(ACTOR, { ...angaben, ...schluessel });
    expect((await stores.syncStore(ACTOR, angaben.store, JETZT)).added.length).toBeGreaterThan(0);
    const [vorher] = await stores.storeConnectionsSummary();
    env().HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");

    const fetchFrom = vorher!.fetchFrom;
    expect(await stores.storeConnectionsSummary()).toMatchObject([{ unlesbar: true, lastError: expect.stringContaining("neu ein") }]);
    await expect(stores.syncStore(ACTOR, angaben.store, JETZT)).rejects.toThrow(/nicht mehr lesen/);
    await expect(stores.saveStoreConnection(ACTOR, { ...angaben, fetchFrom })).rejects.toThrow(fehlt);

    await stores.saveStoreConnection(ACTOR, { ...angaben, ...schluessel, fetchFrom });
    expect(await stores.storeConnectionsSummary()).toEqual([{ ...vorher, updatedAt: expect.any(Date) }]);
    expect(await stores.syncStore(ACTOR, angaben.store, JETZT)).toMatchObject({ error: null, added: [] });
  });

  it("entfernt einen nicht lesbaren Zugang", async () => {
    await stores.saveStoreConnection(ACTOR, { ...GOOGLE, serviceAccountJson });
    env().HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    await stores.deleteStoreConnection(ACTOR, "googleplay");
    expect(await stores.storeConnectionsSummary()).toEqual([]);
  });
});
