import { expect, type Locator, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { fokusAuf, gehe } from "./warten.ts";

/*
 * Fokus nach dem Schließen eines Formulars im Dialog (`FormDialog`): zurück auf den Knopf, der es geöffnet hat (WCAG 2.4.3).
 * Am Download eines eingebauten Layouts, weil dessen Formular beim Absenden schließt und nichts speichert.
 */

const TITEL = "Eingebautes Layout herunterladen";

let page: Page;
let ausloeser: Locator;
let dialog: Locator;

test.beforeEach(async ({ browser }) => {
  page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 }, storageState: SESSION })).newPage();
  await gehe(page, "/einstellungen?bereich=gestaltung");
  ausloeser = page.getByRole("button", { name: TITEL });
  dialog = page.getByRole("dialog", { name: TITEL });
  await ausloeser.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
});

test.afterEach(() => page.context().close());

async function fokusZurueck() {
  await expect(dialog).toHaveCount(0);
  await fokusAuf(page, ausloeser);
}

test("Formular im Dialog: „Abbrechen“ gibt den Fokus an den Auslöser zurück", async () => {
  await dialog.getByRole("button", { name: "Abbrechen" }).press("Enter");
  await fokusZurueck();
});

test("Formular im Dialog: Das Absenden gibt den Fokus an den Auslöser zurück", async () => {
  await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Herunterladen" }).press("Enter")]);
  await fokusZurueck();
});

test("Formular im Dialog: Esc gibt den Fokus an den Auslöser zurück", async () => {
  await page.keyboard.press("Escape");
  await fokusZurueck();
});

test("Formular im Dialog: Ein beim Schließen noch gesperrter Auslöser bekommt den Fokus, sobald er frei ist", async () => {
  await page.keyboard.press("Escape");
  await gehe(page, "/fristen");
  // „Einrichten“ öffnet den Dialog und sperrt den Knopf, bis der Link da ist; die Anfrage scheitert, damit kein Abo entsteht
  let scheitern = () => {};
  const gehalten = new Promise<void>((resolve) => {
    scheitern = resolve;
  });
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await gehalten;
    await route.abort();
  });
  const knopf = page.getByRole("button", { name: "Kalender-Abo einrichten" });
  const abo = page.getByRole("dialog", { name: "Erinnerungen im Kalender" });
  await knopf.focus();
  await page.keyboard.press("Enter");
  await expect(abo).toBeVisible();
  await expect(knopf).toBeDisabled();
  await abo.getByRole("button", { name: "Schließen" }).press("Enter");
  await expect(abo).toHaveCount(0);
  await expect(knopf).toBeDisabled();
  scheitern();
  await expect(knopf).toBeEnabled();
  await fokusAuf(page, knopf);
  await page.unrouteAll({ behavior: "wait" });
});
