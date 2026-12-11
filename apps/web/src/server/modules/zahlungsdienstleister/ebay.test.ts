import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import type { EbayClient, EbayZugang } from "@haben/import";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("eBay-Abruf und OAuth (Postgres)", () => {
  let sql: postgres.Sql;
  let psp: typeof import("./index.ts");
  let id: string;
  let ticket: string;
  let fail = false;
  let exchanges = 0;
  let erneuern = false;
  const actor = "test-user";
  const zugang: EbayZugang = {
    art: "oauth",
    clientId: "appid",
    clientSecret: "privates-secret",
    ruName: "runame",
    accessToken: "privater-token",
    refreshToken: "privater-refresh",
    expiresAt: Date.now() + 7200_000,
    gueltigBis: Date.now() + 365 * 86400_000,
  };
  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    const api: EbayClient = {
      exchange: async () => {
        exchanges++;
        return zugang;
      },
      erneuern: async (old) => (erneuern ? { ...old, accessToken: "erneuerter-token", expiresAt: Date.now() + 7200_000 } : old),
      accountId: async () => "verkaeufer1",
      transaktionen: async () => {
        if (fail) throw new Error("Dienst vorübergehend nicht erreichbar.");
        return [
          {
            transactionId: "verkauf",
            transactionType: "SALE",
            transactionDate: new Date().toISOString(),
            transactionStatus: "PAYOUT",
            bookingEntry: "CREDIT",
            amount: { value: "39.93", currency: "EUR" },
            totalFeeAmount: { value: "10.06", currency: "EUR" },
            orderId: "12-34567-89012",
          },
        ];
      },
      auszahlungen: async () => [
        { payoutId: "p1", payoutDate: new Date().toISOString(), payoutStatus: "SUCCEEDED", amount: { value: "39.93", currency: "EUR" } },
      ],
    };
    psp.setEbayClientFactory(() => api);
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });

  it("bindet die Anmeldung an den Inhaber und nimmt eine Rückleitung nur einmal an", async () => {
    const result = await psp.starteOAuth(actor, "ebay", { clientId: "appid", clientSecret: "privates-secret", ruName: "runame" }, { sandbox: true });
    const url = new URL(result.url);
    expect(url.host).toBe("auth.sandbox.ebay.com");
    expect(url.searchParams.get("redirect_uri")).toBe("runame");
    expect(result.url).not.toContain("privates-secret");
    const state = url.searchParams.get("state")!;
    await expect(psp.beendeOAuth("fremder-user", state, "code")).rejects.toThrow("anderen Zugang");
    expect(exchanges).toBe(0);
    const completed = await psp.beendeOAuth(actor, state, "code");
    ticket = completed.ticket;
    await expect(psp.beendeOAuth(actor, state, "code")).rejects.toThrow("anderen Zugang");
    expect(exchanges).toBe(1);
    expect(JSON.stringify(await psp.oauthStand(actor, ticket))).not.toContain("privater");
    const [row] = await sql`select ciphertext::text as c from psp_oauth where id=${ticket}`;
    expect(row!.c).not.toContain("privates-secret");
    const audit = JSON.stringify(await sql`select new_value from audit_log where table_name='psp_oauth'`);
    expect(audit).not.toContain("privates-secret");
    expect(audit).not.toContain("privater-token");
  });
  it("prüft den Zugang, speichert verschlüsselt und erhält die Kontobindung", async () => {
    const config = { sandbox: true };
    const eingabe = { _oauthTicket: ticket };
    await expect(psp.zugangPruefen("ebay", eingabe, config, "fremder-user")).rejects.toThrow();
    const result = await psp.zugangPruefen("ebay", eingabe, config, actor);
    expect(result.accountId).toBe("verkaeufer1");
    const heute = new Date().toISOString().slice(0, 10);
    id = (await psp.speichereVerbindung(actor, { provider: "ebay", name: "eBay Test", config, eingabe, fetchFrom: heute })).id;
    const [row] = await sql`select ciphertext::text as c, zugang_gueltig_bis from psp_connections where id=${id}`;
    expect(row!.c).not.toContain("privater-token");
    expect(row!.zugang_gueltig_bis).not.toBeNull();
  });
  it("übernimmt Brutto, Gebühr und Auszahlung und erkennt wiederholte Abrufe", async () => {
    const first = await psp.abrufen(actor, id);
    expect(first.error).toBeNull();
    expect(first.added).toBe(3);
    const second = await psp.abrufen(actor, id);
    expect(second.error).toBeNull();
    expect(second.added).toBe(0);
    expect(await sql`select amount from bank_transactions order by amount`).toEqual([{ amount: -3993 }, { amount: -1006 }, { amount: 4999 }]);
  });
  it("erhält bei einem fehlgeschlagenen Abruf den Stand und protokolliert den Fehler", async () => {
    const before = await sql`select fetch_from from psp_connections where id=${id}`;
    fail = true;
    erneuern = true;
    const result = await psp.abrufen(actor, id);
    expect(result.error).toContain("vorübergehend");
    expect(await sql`select fetch_from from psp_connections where id=${id}`).toEqual(before);
    const [row] = await sql`select last_error from psp_connections where id=${id}`;
    expect(row!.last_error).toContain("vorübergehend");
    const gespeichert = await psp.ladeVerbindung(id);
    expect(gespeichert!.zugang).toMatchObject({ accessToken: "erneuerter-token" });
  });

  it("zeigt die ablaufende Anbieterfreigabe rechtzeitig in der Übersicht", async () => {
    const { ueberfaelligeFristen } = await import("../finanzamt/index.ts");
    await sql`update psp_connections set zugang_gueltig_bis='2027-01-02T12:00:00Z' where id=${id}`;
    const vorher = await ueberfaelligeFristen("2026-12-02", { year: 2026, month: 12 });
    expect(vorher.some((f) => f.art === "zugang")).toBe(false);
    const rechtzeitig = await ueberfaelligeFristen("2026-12-03", { year: 2026, month: 12 });
    expect(rechtzeitig.find((f) => f.art === "zugang")).toMatchObject({
      datum: "2027-01-02",
      titel: "Freigabe für eBay Test erneuern",
      link: "/einstellungen?bereich=bank",
      status: "offen",
    });
  });
});
