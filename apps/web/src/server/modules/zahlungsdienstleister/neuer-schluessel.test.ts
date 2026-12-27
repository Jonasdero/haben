import { randomBytes } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EbayClient, EbayZugang, PayPalClient, StripeClient } from "@haben/import";
import { env } from "../../env.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";

/*
 * Läuft Haben mit einem neuen HABEN_ENCRYPTION_KEY, etwa nach einer Wiederherstellung ohne den alten, ist der gespeicherte
 * Zugang nicht mehr lesbar (#4189). Er lässt sich vollständig neu eintragen, und der Abruf macht dort weiter, wo er
 * aufgehört hat. Die Anbieter sind nachgebaut, Kennungen erfunden.
 */

const ACTOR = "test-user";
const vorTagen = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const START = vorTagen(60);
const STAND = vorTagen(5);

const EBAY_APP = { clientId: "appid", clientSecret: "privates-secret", ruName: "runame" };
const ebayZugang: EbayZugang = {
  art: "oauth",
  ...EBAY_APP,
  accessToken: "token",
  refreshToken: "refresh",
  expiresAt: Date.now() + 7_200_000,
  gueltigBis: Date.now() + 365 * 86_400_000,
};

const ANBIETER = {
  stripe: { eingabe: { apiKey: "rk_live_shopdeaaaaaaaa" }, config: {}, fehlt: "Der API-Schlüssel von Stripe fehlt." },
  paypal: {
    eingabe: { clientId: "AaBbCcDdEeFf1234", clientSecret: "geheim" },
    config: { sandbox: false, zeitzone: "Europe/Berlin" },
    fehlt: "Client-ID und Secret der PayPal-App fehlen.",
  },
};

describe.skipIf(!testDatabaseUrl)("Zahlungsdienstleister nach einem neuen HABEN_ENCRYPTION_KEY (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  /** Erster Tag jedes Abrufs beim nachgebauten Anbieter */
  const abrufe: string[] = [];

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    const holen = async (von: string) => {
      abrufe.push(von);
      return [];
    };
    psp.setStripeClientFactory(() => ({ accountId: async () => "acct_shop", balanceTransactions: holen }) as unknown as StripeClient);
    psp.setPayPalClientFactory(() => ({ accountId: async () => "HAENDLER1", transactions: holen }) as unknown as PayPalClient);
    psp.setEbayClientFactory(
      () => ({ exchange: async () => ebayZugang, erneuern: async (z: EbayZugang) => z, accountId: async () => "verkaeufer1" }) as unknown as EbayClient,
    );
  }, 60_000);

  beforeEach(async () => {
    abrufe.length = 0;
    await leeren(sql)`truncate psp_connections, psp_oauth, import_sources, bank_transactions, bank_imports, bank_accounts cascade`;
  });

  afterAll(async () => {
    await sql?.end();
  });

  const neuerSchluessel = () => {
    env().HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  };
  const verbindung = async () => (await psp.verbindungenUebersicht()).verbindungen[0]!;
  const speichern = (provider: string, eingabe: Record<string, string>, config: Record<string, unknown>, id?: string) =>
    psp.speichereVerbindung(ACTOR, { id, provider, name: "Shop", eingabe, config, fetchFrom: START });

  /** Verbunden und bis STAND abgerufen, danach mit neuem Schlüssel gestartet */
  async function verbundenMitAltemSchluessel(provider: string, eingabe: Record<string, string>, config: Record<string, unknown>) {
    const { id } = await speichern(provider, eingabe, config);
    await sql`update psp_connections set fetch_from = ${STAND}, last_sync_at = now()`;
    const vorher = await verbindung();
    neuerSchluessel();
    return { id, vorher };
  }

  it.each(Object.entries(ANBIETER))("trägt den Zugang neu ein und ruft ab dem letzten Stand weiter ab: %s", async (provider, { eingabe, config, fehlt }) => {
    const { id, vorher } = await verbundenMitAltemSchluessel(provider, eingabe, config);
    expect(await verbindung()).toMatchObject({ unlesbar: true, lastError: expect.stringContaining("neu ein") });
    await expect(psp.abrufen(ACTOR, id)).rejects.toThrow(/nicht mehr lesen/);

    await expect(speichern(provider, {}, config, id)).rejects.toThrow(fehlt);
    await speichern(provider, eingabe, config, id);
    const { updatedAt: _neu, ...nachher } = await verbindung();
    const { updatedAt: _alt, ...bisher } = vorher;
    expect(nachher).toEqual({ ...bisher, unlesbar: false });
    expect(nachher.bankAccountId).not.toBeNull();

    expect(await psp.abrufen(ACTOR, id)).toMatchObject({ error: null });
    expect(abrufe).toHaveLength(1);
    expect(abrufe[0]! >= vorTagen(12), `ab ${abrufe[0]}`).toBe(true);
  });

  it("nennt bei PayPal das eine fehlende Feld", async () => {
    const { eingabe, config } = ANBIETER.paypal;
    const { id } = await verbundenMitAltemSchluessel("paypal", eingabe, config);
    await expect(speichern("paypal", { clientId: eingabe.clientId }, config, id)).rejects.toThrow("Das Secret der PayPal-App fehlt.");
    await expect(speichern("paypal", { clientSecret: eingabe.clientSecret }, config, id)).rejects.toThrow("Die Client-ID der PayPal-App fehlt.");
  });

  it("verbindet eBay über eine neue Anmeldung", async () => {
    const config = { sandbox: false };
    const anmelden = async (eingabe: Record<string, string>, id?: string) => {
      const { url } = await psp.starteOAuth(ACTOR, "ebay", eingabe, config, new Date(), id);
      return { _oauthTicket: (await psp.beendeOAuth(ACTOR, new URL(url).searchParams.get("state")!, "code")).ticket };
    };
    const { id, vorher } = await verbundenMitAltemSchluessel("ebay", await anmelden(EBAY_APP), config);

    await expect(anmelden({}, id)).rejects.toThrow("Client-ID, Client Secret und RuName der eBay-App fehlen.");
    await expect(anmelden({ ...EBAY_APP, ruName: "" }, id)).rejects.toMatchObject({ message: "RuName der eBay-App fehlt.", felder: ["ruName"] });
    await speichern("ebay", await anmelden(EBAY_APP, id), config, id);
    expect(await verbindung()).toMatchObject({ unlesbar: false, lastError: null, naechsterAbrufAb: STAND, bankAccountId: vorher.bankAccountId });
  });

  it("entfernt eine Verbindung mit nicht lesbarem Zugang", async () => {
    const { id } = await verbundenMitAltemSchluessel("stripe", ANBIETER.stripe.eingabe, {});
    await psp.entferneVerbindung(ACTOR, id);
    expect((await psp.verbindungenUebersicht()).verbindungen).toEqual([]);
  });
});
