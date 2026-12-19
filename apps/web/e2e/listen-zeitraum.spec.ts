import { expect, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";

/**
 * Zeitraum in der Filterleiste von Bank und Belegen (#2330): Jahr aus dem Fenster und eigener Zeitraum in die Adresse,
 * Zähler, „Filter zurücksetzen“, Bis vor Von. Mit den Daten und der Sitzung aus dem Grundbestand (Projekt „mit-daten“); geschrieben wird nichts.
 */

test.use({ storageState: SESSION });

const fenster = (page: Page) => page.getByRole("dialog", { name: "Zeitraum wählen" });

/** Eigener Zeitraum ab 2099: Danach passt nichts, und „Filter zurücksetzen“ führt zur Liste ohne Zeitraum */
async function eigenerZeitraumOhneTreffer(page: Page, leiste: string, leer: string) {
  const filter = page.getByRole("search", { name: leiste });
  const ausloeser = filter.getByRole("button", { name: "Zeitraum wählen" });
  await ausloeser.click();
  // Bis vor Von: Meldung am Feld, die Adresse bleibt
  await fenster(page).getByLabel("Von").fill("2099-03-01");
  await fenster(page).getByLabel("Bis").fill("2099-01-01");
  await fenster(page).getByRole("button", { name: "Anzeigen" }).click();
  await expect(fenster(page).getByLabel("Bis")).toHaveAccessibleDescription("Bis liegt vor Von.");
  await expect(page).not.toHaveURL(/von=/);
  await fenster(page).getByLabel("Bis").fill("");
  await fenster(page).getByLabel("Von").fill("2099-01-01");
  await fenster(page).getByRole("button", { name: "Anzeigen" }).click();
  await expect(page).toHaveURL(/von=2099-01-01/);
  await expect(fenster(page)).toHaveCount(0);
  await expect(filter.getByRole("button", { name: "Zeitraum: ab 01.01.2099" })).toBeVisible();
  await expect(page.getByText(leer)).toBeVisible();
  await expect(filter.getByRole("status")).toHaveText(/^0 von \d+/);
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(page).not.toHaveURL(/von=|bis=/);
  await expect(ausloeser).toBeVisible();
}

test("Bank: Zeitraum nach Buchungsdatum in der Filterleiste", async ({ page }) => {
  await gehe(page, "/bank?filter=alle");
  const jahr = new Date().getFullYear();
  const filter = page.getByRole("search", { name: "Umsätze filtern" });
  await filter.getByRole("button", { name: "Zeitraum wählen" }).click();
  await fenster(page)
    .getByRole("button", { name: `Ganzes Jahr ${jahr}` })
    .click();
  await expect(page).toHaveURL(new RegExp(`von=${jahr}-01-01&bis=${jahr}-12-31`));
  await expect(page).toHaveURL(/filter=alle/);
  await expect(page.locator(".tx-row").filter({ hasNotText: `.${jahr}` })).toHaveCount(0);
  await expect(filter.getByRole("button", { name: `Zeitraum: ${jahr}` })).toBeVisible();

  await page.goto("/bank?filter=alle");
  await eigenerZeitraumOhneTreffer(page, "Umsätze filtern", "Keine Umsätze.");
});

test("Belege: Zeitraum nach Belegdatum in der Filterleiste", async ({ page }) => {
  // „Alle“ ausdrücklich wie bei der Bank: Ohne Filter öffnet die Liste mit „Zu prüfen“, sobald eine Spec daneben gerade einen
  // Beleg hochgeladen hat (belegvorschau.spec.ts), und der Leertext nennt dann den Filter
  await gehe(page, "/belege?status=alle");
  await eigenerZeitraumOhneTreffer(page, "Belege filtern", "Kein Beleg in diesem Zeitraum.");
});
