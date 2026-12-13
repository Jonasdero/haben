import { createHash, generateKeyPairSync, sign } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type postgres from "postgres";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
export const EBAY_LOESCH_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();

/** Die Meldung wird vom nachgebauten eBay signiert, über den öffentlichen Pfad zugestellt und in der Oberfläche geprüft. */
export async function pruefeEbayLoeschung(page: Page, request: APIRequestContext, sql: postgres.Sql) {
  await page.goto("/bank/verbindungen");
  const empfang = page.getByRole("region", { name: "eBay-Kontolöschungen", exact: true });
  await expect(empfang).toContainText("Empfang eingerichtet");
  await expect(empfang).toContainText("automatisch zugeordnet");
  const endpoint = "/api/eingang/ebay-kontoloeschung";
  const challenge = await request.get(endpoint + "?challenge_code=test");
  expect(await challenge.json()).toEqual({
    challengeResponse: createHash("sha256")
      .update("teste2e-" + "t".repeat(32) + "https://meldungen.example/api/eingang/ebay-kontoloeschung")
      .digest("hex"),
  });
  const body = JSON.stringify({
    metadata: { topic: "MARKETPLACE_ACCOUNT_DELETION", schemaVersion: "1.0" },
    notification: {
      notificationId: "e2e-kontoloeschung",
      eventDate: "2026-12-04T10:00:00Z",
      data: { username: "muster-kaeufer", userId: "e2e-nutzerkennung", eiasToken: "e2e-eias" },
    },
  });
  const headers = {
    "content-type": "application/json",
    "x-ebay-signature": Buffer.from(JSON.stringify({ kid: "e2e-key", signature: sign("sha1", Buffer.from(body), privateKey).toString("base64") })).toString(
      "base64",
    ),
  };
  expect((await request.post(endpoint, { data: body, headers })).status()).toBe(204);
  expect((await request.post(endpoint, { data: body, headers })).status()).toBe(204);
  expect((await request.post(endpoint, { data: body.replace("muster-kaeufer", "fremd"), headers })).status()).toBe(412);
  expect(await sql`select count(*)::int as n from ebay_deletion_notifications`).toEqual([{ n: 1 }]);
  expect(await sql`select count(*)::int as n from bank_transactions`).toEqual([{ n: 3 }]);

  expect(JSON.stringify(await sql`select * from ebay_deletion_notifications`)).not.toMatch(/muster-kaeufer|e2e-nutzerkennung|e2e-eias/);
  expect(await sql`select result from ebay_deletion_notifications`).toEqual([{ result: "keine_kaeuferdaten_finanzaufbewahrung" }]);
  await pruefeEmpfangsauswahl(page, request, sql);
  expect((await request.post("/api/eingang/unbekannt", { data: {} })).status()).toBe(404);
  await page.goto("/einstellungen?bereich=bank");
  const liste = page.getByRole("region", { name: "eBay-Kontolöschungen", exact: true });
  await expect(liste.getByText("Dokumentiert", { exact: true })).toBeVisible();
  await expect(liste).toContainText("Keine Käuferdaten importiert");
  await expect(liste).not.toContainText("Offen");
  for (const modus of ["hell", "dunkel"]) {
    await page.addInitScript((m) => localStorage.setItem("haben-modus", m), modus);
    for (const [groesse, width, height] of [
      ["desktop", 1280, 950],
      ["handy", 375, 812],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const [ansicht, path] of [
        ["verbindungen", "/einstellungen?bereich=bank"],
        ["uebersicht", "/"],
      ] as const) {
        await page.goto(path);
        await expect(page.getByText("auf Prüfung. Es wurden noch keine Daten gelöscht.", { exact: false })).toHaveCount(0);
        await page.screenshot({ path: test.info().outputPath(`${ansicht}-${modus}-${groesse}-nachher.png`), fullPage: true });
        const ergebnis = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(ergebnis.violations).toEqual([]);
      }
    }
  }
}

/** Mehrdeutige Zuordnung bleibt aus, bis der Inhaber den passenden Zugang nach Namen auswählt. */
async function pruefeEmpfangsauswahl(page: Page, request: APIRequestContext, sql: postgres.Sql) {
  await sql.begin(async (tx) => {
    await tx`select set_config('haben.actor', 'test:eBay-Empfang', true)`;
    await tx`insert into psp_connections (id, provider, name, account_id, config, ciphertext, fetch_from, abruf_start)
      select '00000000-0000-4000-8000-000000000001', provider, 'Empfangstest', account_id || '-empfang', config, ciphertext, fetch_from, abruf_start
      from psp_connections limit 1`;
  });
  await page.reload();
  const empfang = page.getByRole("region", { name: "eBay-Kontolöschungen", exact: true });
  await expect(empfang).toContainText("Einrichtung unvollständig");
  expect((await request.get("/api/eingang/ebay-kontoloeschung?challenge_code=test")).status()).toBe(404);
  await empfang.getByRole("combobox", { name: "Verbindung für den Empfang", exact: true }).click();
  await page.getByRole("option", { name: "Empfangstest", exact: true }).click();
  await empfang.getByRole("button", { name: "Empfangszugang speichern" }).click();
  await expect(empfang).toContainText("Empfang eingerichtet");
  expect((await request.get("/api/eingang/ebay-kontoloeschung?challenge_code=test")).status()).toBe(200);
  expect(await sql`select connection_id from ebay_deletion_settings`).toEqual([{ connection_id: "00000000-0000-4000-8000-000000000001" }]);
}
