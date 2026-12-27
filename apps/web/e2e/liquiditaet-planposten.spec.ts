import { addMonthsAnchored } from "@haben/core";
import { expect, type Page, test } from "@playwright/test";
import { formatDate } from "../src/lib/format.ts";
import { currentDay, SESSION } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { fokusAuf, gehe } from "./warten.ts";

/*
 * Planposten der Liquiditätsvorschau (#2760): eintragen, im Verlauf sehen und von dort ändern, im Szenario weglassen, am Handy ohne
 * Scrollen, wieder löschen.
 *
 * Die Termine liegen mehr als ein halbes Jahr in der Zukunft: liquiditaet-szenario.spec.ts vergleicht gleichzeitig Zahlen
 * derselben Firma über sechs Monate. Einen abgelaufenen legt der Test nicht an: Sein Hinweis verschöbe oben auf der Seite, was dort
 * andere Tests messen; ihn prüft src/routes/_app/-liquiditaet-planposten.test.ts.
 */

test.use({ storageState: SESSION });
// Planposten gehören zu den Daten, die „mit-daten“ teilt: Die Tests legen sie nacheinander an, afterAll löscht, was übrig ist
test.describe.configure({ mode: "serial" });

const SEITE = "/auswertungen/liquiditaet?horizont=12m";
const LAPTOP = "E2E Laptop";
const FOERDERUNG = "E2E Förderung";
const TERMIN = addMonthsAnchored(currentDay(), 8, 15);

const karte = (page: Page) => page.getByRole("region", { name: "Planposten", exact: true });
const zeile = (page: Page, text: string) => karte(page).getByRole("row", { name: text });
const dialog = (page: Page, titel: string) => page.getByRole("dialog", { name: titel });

interface Eingabe {
  text: string;
  betrag: string;
  termin: string;
  eingang?: boolean;
  monatlichBis?: string;
  sicherheit?: string;
}

async function hinzufuegen(page: Page, p: Eingabe) {
  await karte(page).getByRole("button", { name: "Planposten hinzufügen" }).click();
  const formular = dialog(page, "Planposten hinzufügen");
  await formular.getByLabel("Text").fill(p.text);
  if (p.eingang) await formular.getByLabel("Eingang (Geld kommt an)").check();
  await formular.getByLabel("Betrag in €").fill(p.betrag);
  if (p.sicherheit) {
    await formular.getByRole("combobox", { name: "Sicherheit" }).click();
    await page.getByRole("option", { name: p.sicherheit }).click();
  }
  if (p.monatlichBis) {
    await formular.getByRole("combobox", { name: "Rhythmus" }).click();
    await page.getByRole("option", { name: "monatlich", exact: true }).click();
    await formular.getByRole("textbox", { name: "Ende" }).fill(formatDate(p.monatlichBis));
  }
  await formular.getByRole("textbox", { name: p.monatlichBis ? "Erster Termin" : "Termin", exact: true }).fill(formatDate(p.termin));
  await formular.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(formular).toHaveCount(0);
  await expect(karte(page).getByRole("status")).toHaveText("Planposten gespeichert.");
}

/** Im offenen Dialog „Planposten ändern“ löschen und bestätigen */
async function loeschen(page: Page) {
  await dialog(page, "Planposten ändern").getByRole("button", { name: "Löschen" }).click();
  await dialog(page, "Planposten löschen?").getByRole("button", { name: "Löschen" }).click();
  await expect(karte(page).getByRole("status")).toHaveText("Planposten gelöscht.");
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: SESSION });
  await gehe(page, SEITE);
  for (const text of [LAPTOP, FOERDERUNG]) {
    if ((await zeile(page, text).count()) === 0) continue;
    await zeile(page, text).getByRole("button", { name: "Ändern" }).click();
    await loeschen(page);
  }
  await page.close();
});

test("Planposten: eintragen, im Verlauf sehen und von dort ändern", async ({ page }) => {
  await gehe(page, SEITE);
  await karte(page).getByRole("button", { name: "Planposten hinzufügen" }).click();
  const neu = dialog(page, "Planposten hinzufügen");
  await neu.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(neu.getByLabel("Text")).toHaveAttribute("aria-invalid", "true");
  await expect(neu.getByLabel("Text")).toBeFocused();
  await neu.getByRole("button", { name: "Abbrechen" }).click();
  await expect(neu).toHaveCount(0);
  await fokusAuf(page, karte(page).getByRole("button", { name: "Planposten hinzufügen" }));

  await hinzufuegen(page, { text: LAPTOP, betrag: "2.500,00", termin: TERMIN });
  await expect(zeile(page, LAPTOP)).toContainText(`einmalig am ${formatDate(TERMIN)}`);
  await expect(zeile(page, LAPTOP)).toContainText("-2.500,00");

  // Der neunte Monat enthält ihn; der Link des Postens öffnet den Dialog
  await gehe(page, `${SEITE}&zeitraum=${TERMIN.slice(0, 8)}01`);
  await page.locator(".liq-posten").getByRole("link", { name: LAPTOP }).click();
  const aendern = dialog(page, "Planposten ändern");
  await expect(aendern.getByLabel("Text")).toHaveValue(LAPTOP);
  await aendern.getByLabel("Betrag in €").fill("3.000");
  await aendern.getByRole("button", { name: "Speichern" }).click();
  await expect(karte(page).getByRole("status")).toHaveText("Planposten gespeichert.");
  await expect(zeile(page, LAPTOP)).toContainText("-3.000,00");
  await expect(page.locator(".liq-posten").getByRole("row", { name: LAPTOP })).toContainText("-3.000,00");

  // Noch einmal öffnen und abbrechen: Die Meldung vom Speichern davor kommt nicht wieder, und „Zurück“ führt auf die vorige Seite
  const verlauf = () => page.evaluate(() => history.length);
  const vorher = await verlauf();
  await page.locator(".liq-posten").getByRole("link", { name: LAPTOP }).click();
  await aendern.getByRole("button", { name: "Abbrechen" }).click();
  await expect(aendern).toHaveCount(0);
  await expect(karte(page).getByRole("status")).toHaveCount(0);
  await zeile(page, LAPTOP).getByRole("button", { name: "Ändern" }).click();
  await aendern.getByRole("button", { name: "Abbrechen" }).click();
  await expect(aendern).toHaveCount(0);
  await fokusAuf(page, zeile(page, LAPTOP).getByRole("button", { name: "Ändern" }));
  expect(await verlauf()).toBe(vorher);
});

test("Planposten: Der Dialog bleibt offen, solange er speichert, und zeigt einen Fehler", async ({ page }) => {
  await gehe(page, SEITE);
  let scheitern = () => {};
  const gehalten = new Promise<void>((resolve) => {
    scheitern = resolve;
  });
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await gehalten;
    await route.abort();
  });
  await zeile(page, LAPTOP).getByRole("button", { name: "Ändern" }).click();
  const aendern = dialog(page, "Planposten ändern");
  const speichern = aendern.getByRole("button", { name: "Speichern" });
  await speichern.click();
  await expect(speichern).toBeDisabled();
  // Zweimal: Beim zweiten schließt Chrome auch einen Dialog, der das erste abgelehnt hat
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(aendern).toBeVisible();

  scheitern();
  await expect(aendern.getByRole("alert")).toBeVisible();
  await expect(speichern).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(aendern).toHaveCount(0);
  await expect(karte(page).getByRole("alert")).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
});

test("Planposten: im Szenario weglassen, ohne ihn zu löschen", async ({ page }) => {
  await gehe(page, SEITE);
  await page.getByRole("combobox", { name: "Szenario: ohne Planposten" }).click();
  await page.getByRole("option", { name: LAPTOP }).click();
  await expect(page).toHaveURL(/ohnePlanposten=[0-9a-f-]{36}$/);
  await expect(page.locator(".liq-kurve > [aria-live=polite]")).toContainText(`Szenario: ohne Planposten „${LAPTOP}“.`);
  const ende = page.locator(".liq-kennzahlen .card").filter({ hasText: "Am Ende" });
  await expect(ende.locator(".liq-im-szenario")).toBeVisible();
  // Die Kurve zeigt wirklich das Szenario, nicht zweimal die Zahlen ohne
  const vergleich = page.locator(".liq-kurve .line-vergleich");
  await expect(vergleich).toHaveCount(1);
  await expect(vergleich).not.toHaveAttribute("d", (await page.locator(".liq-kurve .line-series").getAttribute("d"))!);
  await expect(zeile(page, LAPTOP)).toBeVisible();
});

for (const modus of ["hell", "dunkel"]) {
  test(`Planposten ohne Verstöße gegen die Barrierefreiheit (${modus})`, async ({ page }) => {
    await page.addInitScript((m) => localStorage.setItem("haben-modus", m), modus);
    await gehe(page, SEITE);
    await expect(zeile(page, LAPTOP)).toBeVisible();
    expect(await axeVerstoesse(page)).toEqual([]);
    await zeile(page, LAPTOP).getByRole("button", { name: "Ändern" }).click();
    await expect(dialog(page, "Planposten ändern")).toBeVisible();
    expect(await axeVerstoesse(page)).toEqual([]);
  });
}

test("Planposten am Handy: Die Karte passt ins Bild, „Speichern“ steht im Dialog ohne Scrollen", async ({ page }) => {
  // So niedrig, dass die umgebrochene Knopfzeile und der Inhalt um den Platz streiten
  await page.setViewportSize({ ...HANDY, height: 667 });
  await gehe(page, SEITE);
  await expect(zeile(page, LAPTOP)).toBeVisible();
  const { inhalt, platz } = await karte(page).evaluate((k) => ({ inhalt: k.scrollWidth, platz: k.clientWidth }));
  expect(inhalt).toBeLessThanOrEqual(platz);

  await zeile(page, LAPTOP).getByRole("button", { name: "Ändern" }).click();
  await expect(dialog(page, "Planposten ändern").getByRole("button", { name: "Speichern" })).toBeInViewport({ ratio: 1 });
});

test("Planposten: ein monatlicher Eingang mit Ende steht mit allen Angaben da, danach beide löschen", async ({ page }) => {
  await gehe(page, SEITE);
  const ende = addMonthsAnchored(TERMIN, 2, 15);
  await hinzufuegen(page, { text: FOERDERUNG, betrag: "5000", termin: TERMIN, eingang: true, monatlichBis: ende, sicherheit: "geschätzt" });
  await expect(zeile(page, FOERDERUNG)).toContainText(`monatlich ab ${formatDate(TERMIN)} bis ${formatDate(ende)}`);
  await expect(zeile(page, FOERDERUNG)).toContainText("geschätzt");
  await expect(zeile(page, FOERDERUNG).getByRole("cell", { name: /^5\.000,00/ })).toBeVisible();

  for (const text of [FOERDERUNG, LAPTOP]) {
    await zeile(page, text).getByRole("button", { name: "Ändern" }).click();
    await loeschen(page);
    await expect(zeile(page, text)).toHaveCount(0);
  }
});
