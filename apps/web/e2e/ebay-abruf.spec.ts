import { createServer, type Server } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { EBAY_PORT, databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { einrichten } from "./einrichtung.ts";
import { EBAY_LOESCH_PUBLIC_KEY, pruefeEbayLoeschung } from "./ebay-loeschung.ts";

/** eBay ist vollständig nachgebaut. Keine echten Zugangsdaten, Käufer oder Aufrufe an eBay. */
let api: Server;
const privateKey = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
test.beforeAll(async () => {
  api = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const json = (body: unknown) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on("end", () => {
      if (url.pathname === "/authorize") {
        response.writeHead(302, {
          location: `http://localhost:${portFuer("ebay-abruf")}/api/zahlungsdienstleister/callback?state=${url.searchParams.get("state")}&code=testcode`,
        });
        return response.end();
      }
      if (url.pathname === "/token")
        return json({ access_token: "test-access", refresh_token: "test-refresh", expires_in: 7200, refresh_token_expires_in: 47_304_000 });
      if (url.pathname.endsWith("/signing_key")) return json({ privateKey, jwe: "test-jwe", expirationTime: Math.floor(Date.now() / 1000) + 94_608_000 });
      if (url.pathname === "/commerce/identity/v1/user/") return json({ userId: "verkaeufer-test" });
      if (url.pathname === "/commerce/notification/v1/public_key/e2e-key") return json({ key: EBAY_LOESCH_PUBLIC_KEY });
      if (!request.headers.signature || !request.headers["signature-input"]) {
        response.writeHead(403);
        return response.end();
      }
      if (url.pathname.endsWith("/transaction"))
        return json({
          total: 1,
          transactions: [
            {
              transactionId: "t1",
              transactionType: "SALE",
              transactionDate: new Date().toISOString(),
              transactionStatus: "PAYOUT",
              bookingEntry: "CREDIT",
              amount: { value: "39.93", currency: "EUR" },
              totalFeeAmount: { value: "10.06", currency: "EUR" },
              orderId: "12-34567-89012",
              buyer: { username: "nicht-speichern" },
            },
          ],
        });
      if (url.pathname.endsWith("/payout"))
        return json({
          total: 1,
          payouts: [
            {
              payoutId: "p1",
              payoutDate: new Date().toISOString(),
              payoutStatus: "SUCCEEDED",
              amount: { value: "39.93", currency: "EUR" },
            },
          ],
        });
      response.writeHead(404);
      response.end();
    });
  });
  await new Promise<void>((resolve) => api.listen(EBAY_PORT, "127.0.0.1", resolve));
});
test.afterAll(async () => {
  await new Promise<void>((resolve) => api?.close(() => resolve()));
});

test("eBay verbinden, ohne Dubletten abrufen und Löschmeldungen dokumentieren", async ({ page, request }) => {
  await einrichten(page);
  await page.goto("/bank/verbinden/ebay");
  await page.getByRole("radio", { name: /Über die API/ }).check();
  await page.getByRole("form", { name: "Weg", exact: true }).getByRole("button", { name: "Weiter" }).click();
  const form = page.getByRole("form", { name: "Zugang", exact: true });
  await form.getByLabel("Client-ID", { exact: true }).fill("test-client");
  await form.getByLabel("Client Secret", { exact: true }).fill("test-secret");
  await form.getByLabel("RuName", { exact: true }).fill("test-runame");
  await form.getByRole("button", { name: "Mit eBay verbinden" }).click();
  await page.getByRole("link", { name: "Bei eBay freigeben" }).click();
  await page.waitForURL(/ticket=[a-f0-9]{64}/);
  await page.getByRole("radio", { name: /Über die API/ }).check();
  await page.getByRole("form", { name: "Weg", exact: true }).getByRole("button", { name: "Weiter" }).click();
  await form.getByRole("button", { name: "Zugang prüfen" }).click();
  await expect(page.getByRole("status", { name: "Zugang geprüft" })).toContainText("verkaeufer-test");
  await form.getByRole("button", { name: "Weiter", exact: true }).click();
  await page.getByRole("button", { name: "Speichern und abrufen" }).click();
  await expect(page.getByRole("region", { name: "Erster Abruf" })).toContainText("3 neue Umsätze");

  const sql = testClient(databaseUrlFuer("ebay-abruf"), { max: 1 });
  try {
    expect(await sql`select amount from bank_transactions order by amount`).toEqual([{ amount: -3993 }, { amount: -1006 }, { amount: 4999 }]);
    expect(JSON.stringify(await sql`select counterparty_name,purpose from bank_transactions`)).not.toContain("nicht-speichern");
    await page.goto("/einstellungen?bereich=bank");
    await page.getByRole("button", { name: "eBay jetzt abrufen" }).click();
    await expect(page.getByText("eBay: Abruf durchgelaufen.")).toBeVisible();
    expect(await sql`select count(*)::int as n from bank_transactions`).toEqual([{ n: 3 }]);
    await pruefeEbayLoeschung(page, request, sql);
  } finally {
    await sql.end();
  }
});
