import { expect, test, type Page } from "@playwright/test";
import { THEMES } from "../src/lib/theme.ts";
import { SESSION } from "./daten.ts";
import { HANDY, LAPTOP, kopfUnterkante } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

test.use({ storageState: SESSION });

async function sichtbarUnterKopf(page: Page, id: string) {
  const ziel = page.locator(id);
  await expect(ziel).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => (await ziel.evaluate((el) => el.getBoundingClientRect().top)) - (await kopfUnterkante(page))).toBeGreaterThanOrEqual(-1);
}

for (const [geraet, viewport] of [
  ["Laptop", LAPTOP],
  ["Handy", HANDY],
] as const) {
  for (const { id } of THEMES) {
    for (const modus of ["hell", "dunkel"]) {
      test(`Ankerziel unter dem Seitenkopf am ${geraet} (${id}, ${modus})`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.addInitScript(
          ({ id, modus }) => {
            localStorage.setItem("haben-theme", id);
            localStorage.setItem("haben-modus", modus);
          },
          { id, modus },
        );
        await gehe(page, "/rechnungen/mahnwesen");
        await expect(page.locator("html")).toHaveAttribute("data-theme", id);
        await expect(page.locator("html")).toHaveAttribute("data-mode", modus === "hell" ? "light" : "dark");
        await page.locator('a[href$="#company-dunning"]').click();
        await sichtbarUnterKopf(page, "#company-dunning");
        const adresse = page.url();
        await page.goto("about:blank");
        await gehe(page, adresse);
        await sichtbarUnterKopf(page, "#company-dunning");
        await page.evaluate(() => {
          location.hash = "company-tax";
        });
        await sichtbarUnterKopf(page, "#company-tax");
      });
    }
  }
}
