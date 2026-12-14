import { expect, type Page, test } from "@playwright/test";
import { textPdf } from "../src/server/modules/belege/test-text-pdf.ts";
import { SESSION } from "./daten.ts";
import { belegLoeschen } from "./einrichtung.ts";
import { HANDY, LAPTOP } from "./kopfzeile.ts";
import { bilder, gehe } from "./warten.ts";

/** Fundstellen der Werte im Beleg (#2028): Boxen im Blatt, Nummern am Formular. Alle Daten sind erfunden. */

test.use({ storageState: SESSION, viewport: LAPTOP });
test.describe.configure({ mode: "serial" });

const NAME = "fundstellen-rechnung.pdf";
const PDF = textPdf([
  "Kontor Nord GmbH\nRechnung Nr. KN-4711          Datum 30.09.2025\n\nBeratung September          33,84 EUR\nUSt 19 %                    6,43 EUR\nRechnungsbetrag            40,27 EUR",
]);

let adresse = "";

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: SESSION, viewport: LAPTOP });
  await gehe(page, "/belege");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: NAME, mimeType: "application/pdf", buffer: Buffer.from(PDF) }]);
  await expect(page.getByText(`${NAME}: abgelegt.`)).toBeVisible();
  await page.getByRole("link", { name: new RegExp(NAME) }).click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  adresse = new URL(page.url()).pathname;
  await page.getByRole("textbox", { name: "Rechnungsnummer" }).fill("KN-4711");
  await page.getByLabel("Belegdatum").fill("2025-09-30");
  await page.getByLabel("Gesamt laut Beleg in Euro").fill("40,27");
  await page.locator(".page-head").getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.locator(".page-head").getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Andere Tests zählen die Belege
  const page = await browser.newPage({ storageState: SESSION });
  await gehe(page, adresse);
  await belegLoeschen(page);
  await page.waitForURL((url) => url.pathname !== adresse);
  await page.close();
});

const box = (page: Page, nr: number) => page.locator(`.preview-pane-file [data-fund-box="${nr}"]`);

async function oeffnen(page: Page) {
  await gehe(page, adresse);
  await expect(box(page, 1)).toBeVisible();
}

test("umrahmt jeden gefundenen Wert und nummeriert ihn am Feld; Zeigen hebt beide Seiten hervor", async ({ page }) => {
  await oeffnen(page);
  const beleg = page.getByRole("region", { name: "Beleg" });
  await expect(beleg.locator("[data-fund-box]")).toHaveCount(3);
  await expect(beleg.getByRole("button", { name: "1: Rechnungsnummer KN-4711, zum Feld" })).toBeVisible();
  await expect(page.locator("#beleg-form [data-fund-marke]")).toHaveText(["1", "2", "3"]);

  // Feld → Box
  await page.getByRole("textbox", { name: "Rechnungsnummer" }).hover();
  await expect(box(page, 1)).toHaveClass(/aktiv/);
  await expect(box(page, 2)).not.toHaveClass(/aktiv/);
  await page.screenshot({ path: test.info().outputPath("fundstellen-desktop.png") });

  // Box → Feld: Zeigen hebt die Nummer am Feld hervor, ein Klick führt ins Feld
  await beleg.getByRole("button", { name: /^3: Gesamt/ }).hover();
  await expect(page.locator('#beleg-form [data-fund-marke="3"]')).toHaveClass(/aktiv/);
  await beleg.getByRole("button", { name: /^3: Gesamt/ }).click();
  await expect(page.getByLabel("Gesamt laut Beleg in Euro")).toBeFocused();
});

test("Fokus im Feld rollt die Box ins Bild; die Boxen bleiben beim Zoomen an ihrer Stelle und lassen sich ausblenden", async ({ page }) => {
  await oeffnen(page);
  const beleg = page.getByRole("region", { name: "Beleg" });
  // Seite und Box gemeinsam in einem Frame messen: sonst verschiebt weiches Scrollen die Seite zwischen beiden Abfragen
  const lage = () =>
    beleg.evaluate((el) => {
      const seite = el.querySelector(".seite")!.getBoundingClientRect();
      const b = el.querySelector('[data-fund-box="1"]')!.getBoundingClientRect();
      return { x: (b.x - seite.x) / seite.width, y: (b.y - seite.y) / seite.height };
    });
  const vorher = await lage();
  await beleg.getByRole("button", { name: "Heranzoomen" }).click();
  await beleg.getByRole("button", { name: "Heranzoomen" }).click();
  await bilder(page);
  // Rollt die Box aus dem Bild, holt ein Fokus im Feld sie zurück
  await beleg.getByRole("region", { name: "Seitenansicht" }).evaluate((el) => el.scrollTo(el.scrollWidth, el.scrollHeight));
  await page.getByRole("textbox", { name: "Rechnungsnummer" }).focus();
  await expect(box(page, 1)).toBeInViewport({ ratio: 1 });
  const nachher = await lage();
  expect(nachher.x).toBeCloseTo(vorher.x, 2);
  expect(nachher.y).toBeCloseTo(vorher.y, 2);

  const schalter = beleg.getByRole("button", { name: "Fundstellen zeigen" });
  await expect(schalter).toHaveAttribute("aria-pressed", "true");
  await schalter.click();
  await expect(schalter).toHaveAttribute("aria-pressed", "false");
  await expect(beleg.locator("[data-fund-box]")).toHaveCount(0);

  // Die Wahl gilt auch beim nächsten Aufruf, bis man sie wieder einblendet
  await gehe(page, adresse);
  await expect(beleg.getByRole("button", { name: "Fundstellen zeigen" })).toHaveAttribute("aria-pressed", "false");
  await expect(beleg.locator("[data-fund-box]")).toHaveCount(0);
  await beleg.getByRole("button", { name: "Fundstellen zeigen" }).click();
  await oeffnen(page);
  await expect(beleg.getByRole("button", { name: "Fundstellen zeigen" })).toHaveAttribute("aria-pressed", "true");
});

test.describe("am Handy", () => {
  test.use({ viewport: HANDY });

  test("stehen die gefundenen Werte unter dem Beleg; ein Eintrag hebt seine Box hervor", async ({ page }) => {
    await gehe(page, adresse);
    await page.locator(".action-bar").getByRole("button", { name: "Beleg" }).click();
    const blatt = page.getByRole("dialog", { name: "Beleg" });
    const liste = blatt.getByRole("region", { name: "Im Beleg gefunden" });
    await expect(liste.getByRole("button")).toHaveCount(3);
    await liste.getByRole("button", { name: /Gesamt/ }).click();
    await expect(liste.getByRole("button", { name: /Gesamt/ })).toHaveClass(/aktiv/);
    await expect(blatt.locator('[data-fund-box="3"]')).toHaveClass(/aktiv/);
    await expect(blatt.locator('[data-fund-box="3"]')).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("fundstellen-handy.png") });
  });

  test("führt die Nummer an der Box wie am Rechner ins Feld und schließt dabei den Beleg", async ({ page }) => {
    await gehe(page, adresse);
    await page.locator(".action-bar").getByRole("button", { name: "Beleg" }).click();
    const blatt = page.getByRole("dialog", { name: "Beleg" });
    await blatt.getByRole("button", { name: /^3: Gesamt/ }).click();
    await expect(blatt).toBeHidden();
    await expect(page.getByLabel("Gesamt laut Beleg in Euro")).toBeFocused();
    await expect(page.getByLabel("Gesamt laut Beleg in Euro")).toBeInViewport();
  });
});
