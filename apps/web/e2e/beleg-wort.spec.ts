import { expect, type Locator, type Page, test } from "@playwright/test";
import { textPdf } from "../src/server/modules/belege/test-text-pdf.ts";
import { SESSION } from "./daten.ts";
import { axeVerstoesse, belegLoeschen } from "./einrichtung.ts";
import { LAPTOP } from "./kopfzeile.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/** Wort aus der Vorschau in ein Belegfeld übernehmen (#2289). */

test.use({ storageState: SESSION, viewport: LAPTOP });
test.describe.configure({ mode: "serial" });

const NAME = "wort-aus-vorschau.pdf";
/** Beschriftung links, Wert rechts: Im PDF steht erst die ganze linke Spalte. Seite 2 hat keinen Text */
const PDF = textPdf([["Kontor Nord GmbH\nRechnungsnummer\nRechnungsdatum", "\nKN-4711\n14.12.2026"], "", "Anhang"]);
let adresse = "";

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: SESSION });
  await gehe(page, "/belege");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: NAME, mimeType: "application/pdf", buffer: Buffer.from(PDF) }]);
  await expect(page.getByText(`${NAME}: abgelegt.`)).toBeVisible();
  await page.getByRole("link", { name: new RegExp(NAME) }).click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  adresse = new URL(page.url()).pathname;
  await page.close();
});

test.afterAll(async ({ browser }) => {
  if (!adresse) return;
  const page = await browser.newPage({ storageState: SESSION });
  await page.goto(adresse);
  await belegLoeschen(page);
  await page.waitForURL((url) => url.pathname !== adresse);
  await page.close();
});

test("Wort aus der Vorschau in den Lieferanten übernehmen; gebuchte Belege haben keine Auswahl", async ({ page }) => {
  await gehe(page, adresse);
  const wahl = page.getByLabel("Wort übernehmen in");
  await expect(wahl).toBeVisible();
  // Wie auf der alten Seitenansicht: oben die Leiste, darunter die Wahl, dann die Seiten (Habens Leiste über `createToolbar`)
  const lage = async (l: Locator) => (await l.boundingBox())!;
  const [leiste, zeile, seiten] = await Promise.all([
    lage(page.getByRole("group", { name: "Ansicht", exact: true })),
    lage(page.locator(".beleg-ansicht-wahl")),
    lage(page.getByRole("region", { name: "Seitenansicht" })),
  ]);
  expect(zeile.y).toBeGreaterThanOrEqual(leiste.y + leiste.height - 1);
  expect(seiten.y).toBeGreaterThanOrEqual(zeile.y + zeile.height - 1);
  await expect(page.locator(".beleg-ansicht-wahl")).toContainText("Wort übernehmen in");
  await wahl.click();
  await page.getByRole("option", { name: "Rechnungssteller", exact: true }).click();
  await page
    .locator(".pdf-text-word")
    // Die Textebene hängt die Lücke zum nächsten Wort an („Kontor “); übernommen wird nur das Wort
    .filter({ hasText: /^Kontor\s*$/ })
    .click();
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Kontor");
  await expect(page.locator(".beleg-wort-wahl [role=status]")).toHaveText("„Kontor“ steht in Rechnungssteller.");

  // Der Grundbestand bucht den Dauerbeleg mit PDF-Vertrag vor den Gruppen von „mit-daten“.
  await gehe(page, "/belege?status=alle");
  await page.getByRole("link", { name: /Hafen Immobilien GmbH MV-2026-17/ }).click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();
  await expect(page.locator(".pdf-text-word").filter({ hasText: "Mietvertrag" })).toBeVisible();
  await expect(page.getByLabel("Wort übernehmen in")).toHaveCount(0);
  await expect(page.locator(".wort-halt")).toHaveCount(0);
});

/** Das Wort, auf dem der einzige Halt gerade steht */
const wortAuf = (page: Page, seite: number, name: string) =>
  page.getByRole("listbox", { name: `Wort übernehmen, Seite ${seite}` }).getByRole("option", { name, exact: true });

/** Von der Wahl in die Seitenansicht und von dort auf das Wort */
async function zweimalTab(page: Page) {
  await page.getByLabel("Wort übernehmen in").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("region", { name: "Seitenansicht" })).toBeFocused();
  await page.keyboard.press("Tab");
}

test("Wort mit der Tastatur: ein Halt mit Tab, Pfeile durch die Zeilen und auf die nächste Seite mit Text, Enter übernimmt", async ({ page }) => {
  await gehe(page, adresse);
  await expect(wortAuf(page, 1, "Kontor")).toBeAttached();
  await zweimalTab(page);
  await expect(wortAuf(page, 1, "Kontor")).toBeFocused();
  // Neben der Beschriftung steht der Wert, auch wenn die Textebene erst die ganze linke Spalte liefert
  await page.keyboard.press("ArrowDown");
  await expect(wortAuf(page, 1, "Rechnungsnummer")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(wortAuf(page, 1, "KN-4711")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Rechnungsnummer", { exact: true })).toHaveValue("KN-4711");
  await expect(page.locator(".beleg-wort-wahl [role=status]")).toHaveText("„KN-4711“ steht in Rechnungsnummer.");
  await expect(wortAuf(page, 1, "KN-4711")).toBeFocused();
  expect(await axeVerstoesse(page)).toEqual([]);

  // Am Rand geht es über Seite 2 ohne Text hinweg; am letzten Wort bleibt der Pfeil stehen, statt den Beleg zu wechseln
  await page.keyboard.press("ArrowDown");
  await expect(wortAuf(page, 1, "14.12.2026")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const anhang = wortAuf(page, 3, "Anhang");
  await expect(anhang).toBeFocused();
  await expect(anhang).toBeInViewport();
  await page.keyboard.press("ArrowRight");
  await expect(anhang).toBeFocused();
  expect(new URL(page.url()).pathname).toBe(adresse);

  // Tab verlässt die Wörter: Es gibt nur diesen einen Halt. Zurück steht er noch auf demselben Wort
  await expect(page.locator(".wort-halt")).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(page.locator(".wort-halt:focus")).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(anhang).toBeFocused();
});

test("Wer mit dem Fokus auf einem Wort weiterrollt, macht nach dem Verlassen auf der gezeigten Seite weiter", async ({ page }) => {
  await gehe(page, adresse);
  const kontor = wortAuf(page, 1, "Kontor");
  await expect(kontor).toBeAttached();
  await zweimalTab(page);
  await expect(kontor).toBeFocused();
  await page.getByRole("region", { name: "Seitenansicht" }).evaluate((bereich) => bereich.scrollTo(0, bereich.scrollHeight));
  await expect(kontor).not.toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(wortAuf(page, 3, "Anhang")).toBeAttached();
  await page.keyboard.press("Shift+Tab");
  await expect(wortAuf(page, 3, "Anhang")).toBeFocused();
});

/** Hält den Text einer Seite zurück, bis die Rückgabe aufgerufen wird: Nur diese Anfrage nennt eine Seite */
async function halteText(page: Page, seite: number): Promise<() => void> {
  const freigabe = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname.startsWith("/_serverFn/") && new RegExp(`"seite".*"s":${seite}\\b`).test(decodeURIComponent(url.search)),
    async (route) => {
      await freigabe.promise;
      await route.continue();
    },
  );
  return freigabe.resolve;
}

async function zeigeSeite(page: Page, seite: number) {
  const feld = page.getByRole("textbox", { name: "Seite", exact: true });
  await feld.fill(String(seite));
  await feld.press("Enter");
}

test("Lädt der Text der gezeigten Seite noch, holt er den Fokus nicht zurück, wenn man inzwischen woanders ist", async ({ page }) => {
  const freigeben = await halteText(page, 3);
  await gehe(page, adresse);
  await expect(wortAuf(page, 1, "Kontor")).toBeAttached();
  await zeigeSeite(page, 3);
  await zweimalTab(page);
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByLabel("Wort übernehmen in")).toBeFocused();
  freigeben();
  await expect(wortAuf(page, 3, "Anhang")).toBeAttached();
  await expect(page.getByLabel("Wort übernehmen in")).toBeFocused();
});

test("Hat die gezeigte Seite keinen Text, bleibt der Fokus in der Seitenansicht, statt auf eine frühere Seite zu springen", async ({ page }) => {
  const freigeben = await halteText(page, 2);
  await gehe(page, adresse);
  await expect(wortAuf(page, 1, "Kontor")).toBeAttached();
  await zeigeSeite(page, 2);
  await zweimalTab(page);
  freigeben();
  await expect(page.locator(".wort-halt")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Seitenansicht" })).toBeFocused();
});

test("Ist eine spätere Seite gezeigt, führt Tab auf ihr Wort statt zu den Fundstellen davor (#2028), auch wenn ihr Text noch lädt", async ({ page }) => {
  const freigeben = await halteText(page, 3);
  await gehe(page, adresse);
  const lieferant = page.getByLabel("Lieferant", { exact: true });
  await lieferant.fill("Kontor Nord GmbH");
  await lieferant.press("Escape");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.locator(".fund-nr").first().focus();
  await expect(page.locator(".fund-box.aktiv")).toHaveCount(1);
  // Ohne Fokus ist das Wort ausgeblendet und kein zu kleines Ziel neben der Nummer (WCAG 2.5.8)
  await expect(page.locator(".wort-halt")).toBeAttached();
  expect(await axeVerstoesse(page)).toEqual([]);

  await zeigeSeite(page, 3);
  await zweimalTab(page);
  // Ein Pfeil gleich danach wechselt nicht den Beleg
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".fund-nr:focus, .wort-halt:focus")).toHaveCount(0);
  freigeben();
  await expect(wortAuf(page, 3, "Anhang")).toBeFocused();
  expect(new URL(page.url()).pathname).toBe(adresse);
  await expect(page.locator(".fund-box.aktiv")).toHaveCount(0);
});
