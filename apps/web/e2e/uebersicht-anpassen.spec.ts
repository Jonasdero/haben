import { expect, type Page, type Route, test } from "@playwright/test";
import { ANONYMOUS, USER } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { gehe } from "./warten.ts";
import { angemeldet, anmelden, inhaberEinladen, zugangAnlegen, zugangEntfernen } from "./zugaenge.ts";

/*
 * Übersicht anpassen (#4067) mit den Daten aus dem Grundbestand: Ein zweiter Inhaber ordnet seine Karten mit der Tastatur
 * und am Handy. Der erste behält die Übersicht wie ab Werk; seine Sitzung nutzen die übrigen Tests, er passt deshalb nichts an.
 */

test.use(ANONYMOUS);

const ZWEITE = { name: "Karla Karten", email: "karla.karten@example.com", password: "karla-passwort-e2e" };
const AB_WERK = ["Zu erledigen", "Kennzahlen", "Letzte Voranmeldungen", "Letzte Rechnungen"];

/** Was auf der Übersicht untereinander steht; die Kennzahlen haben keine Überschrift */
const karten = (page: Page) => page.locator("main :is(h2, .grid-4)").evaluateAll((alle) => alle.map((e) => (e.matches("h2") ? e.textContent : "Kennzahlen")));
const fenster = (page: Page) => page.getByRole("dialog", { name: "Übersicht anpassen" });

async function speichern(page: Page) {
  await fenster(page).getByRole("button", { name: "Speichern" }).click();
  await expect(fenster(page)).toHaveCount(0);
}

test("Karten ordnen und ausblenden: gilt nur für diesen Zugang, auch nach dem Abmelden", async ({ page: owner, browser }) => {
  test.setTimeout(180_000);
  await anmelden(owner, USER);
  await angemeldet(owner);
  const url = await inhaberEinladen(owner, ZWEITE.name);
  const context = await browser.newContext(ANONYMOUS);
  const page = await context.newPage();
  await gehe(page, url);
  await zugangAnlegen(page, ZWEITE);
  await expect.poll(() => karten(page)).toEqual(AB_WERK);

  await test.step("mit der Tastatur: Kennzahlen ausblenden und ganz nach unten", async () => {
    await gehe(page, "/");
    await page.getByRole("button", { name: "Anpassen" }).focus();
    await page.keyboard.press("Enter");
    expect(await axeVerstoesse(page), "Fenster am Desktop").toEqual([]);
    const haken = fenster(page).getByRole("checkbox", { name: "Kennzahlen" });
    await expect(haken).toBeFocused();
    await page.keyboard.press("Space");
    await expect(haken).not.toBeChecked();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(fenster(page).getByRole("button", { name: "Kennzahlen nach unten" })).toBeFocused();
    await page.keyboard.press("Enter");
    // Am Rand fehlt der Pfeil nach unten, der Fokus geht an den anderen
    await expect(fenster(page).getByRole("button", { name: "Kennzahlen nach oben" })).toBeFocused();
    await expect(fenster(page).getByText("Kennzahlen: jetzt an Stelle 3 von 3")).toBeAttached();
    await fenster(page).getByRole("button", { name: "Speichern" }).focus();
    await page.keyboard.press("Enter");
    await expect(fenster(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Anpassen" })).toBeFocused();
    await expect.poll(() => karten(page)).toEqual(["Zu erledigen", "Letzte Voranmeldungen", "Letzte Rechnungen"]);
  });

  await test.step("am Handy: Kennzahlen zurück, Rechnungen nach oben", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gehe(page, "/");
    await page.getByRole("button", { name: "Anpassen" }).click();
    expect(await axeVerstoesse(page), "Fenster am Handy").toEqual([]);
    await fenster(page).getByRole("checkbox", { name: "Kennzahlen" }).check();
    await fenster(page).getByRole("button", { name: "Letzte Rechnungen nach oben" }).click();
    await speichern(page);
    await expect.poll(() => karten(page)).toEqual(["Zu erledigen", "Letzte Rechnungen", "Letzte Voranmeldungen", "Kennzahlen"]);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step("bleibt nach dem Abmelden, der erste Inhaber sieht alles wie ab Werk", async () => {
    await page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("button", { name: "Abmelden" }).click();
    await page.waitForURL(/\/login/);
    await anmelden(page, ZWEITE);
    await angemeldet(page);
    await expect.poll(() => karten(page)).toEqual(["Zu erledigen", "Letzte Rechnungen", "Letzte Voranmeldungen", "Kennzahlen"]);
    await gehe(owner, "/");
    expect(await karten(owner)).toEqual(AB_WERK);
  });

  await test.step("Schlägt das Speichern fehl, bleibt das Fenster trotz Escape mit Meldung offen und der Fokus auf „Speichern“", async () => {
    const { promise: gehalten, resolve: scheitern } = Promise.withResolvers<void>();
    const speichernFehlt = async (route: Route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await gehalten;
      await route.abort();
    };
    await page.route("**/_serverFn/**", speichernFehlt);
    await page.getByRole("button", { name: "Anpassen" }).click();
    const knopf = fenster(page).getByRole("button", { name: "Speichern" });
    await knopf.focus();
    await page.keyboard.press("Enter");
    await expect(knopf).toBeDisabled();
    // Zweimal: Beim zweiten schließt Chrome auch einen Dialog, der das erste abgelehnt hat
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    scheitern();
    await expect(fenster(page).getByRole("alert")).toBeVisible();
    await expect(knopf).toBeFocused();
    await page.unroute("**/_serverFn/**", speichernFehlt);
  });

  await test.step("Abbrechen verwirft, Zurücksetzen und Speichern stellt ab Werk her", async () => {
    await gehe(page, "/");
    await page.getByRole("button", { name: "Anpassen" }).click();
    await fenster(page).getByRole("button", { name: "Zurücksetzen" }).click();
    await fenster(page).getByRole("button", { name: "Abbrechen" }).click();
    await expect(fenster(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Anpassen" })).toBeFocused();
    expect((await karten(page)).at(-1)).toBe("Kennzahlen");
    await page.getByRole("button", { name: "Anpassen" }).click();
    await fenster(page).getByRole("button", { name: "Zurücksetzen" }).click();
    await speichern(page);
    await expect.poll(() => karten(page)).toEqual(AB_WERK);
  });

  await context.close();
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await zugangEntfernen(owner, ZWEITE.name);
});
