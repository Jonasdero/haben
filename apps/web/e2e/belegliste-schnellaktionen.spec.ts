import { expect, type Locator, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { axeVerstoesse, bestaetigen, editorMenue, kundeWaehlen } from "./einrichtung.ts";
import { HANDY, LAPTOP } from "./kopfzeile.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { geteilt, teilenNachstellen } from "./teilen.ts";
import { abgearbeitet, gehe } from "./warten.ts";

/** Schnellaktionen (Herunterladen, Drucken, ⋯-Menü) in den Beleglisten (#3468) */

test.use({ storageState: SESSION, viewport: LAPTOP });
test.describe.configure({ mode: "serial" });

/** Prüft, dass der Download-Link ein PDF als Anhang liefert und der Drucken-Link dasselbe PDF inline in neuem Tab öffnet */
async function pruefePdfLinks(page: Page, zeile: Locator) {
  const download = zeile.getByRole("link", { name: /^PDF herunterladen:/ });
  const drucken = zeile.getByRole("link", { name: /^Drucken:/ });

  await expect(download).toBeVisible();
  const downloadHref = await download.getAttribute("href");
  expect(downloadHref).toMatch(/\?download$/);
  const downloadResp = await page.request.get(downloadHref!);
  expect(downloadResp.status()).toBe(200);
  expect(downloadResp.headers()["content-type"]).toContain("application/pdf");
  expect(downloadResp.headers()["content-disposition"]).toContain("attachment");

  await expect(drucken).toBeVisible();
  await expect(drucken).toHaveAttribute("target", "_blank");
  await expect(drucken).toHaveAttribute("rel", "noopener noreferrer");
  const printHref = await drucken.getAttribute("href");
  expect(printHref).not.toMatch(/\?download$/);
  const printResp = await page.request.get(printHref!);
  expect(printResp.status()).toBe(200);
  expect(printResp.headers()["content-type"]).toContain("application/pdf");
  expect(printResp.headers()["content-disposition"]).toContain("inline");
}

let entwurfLieferscheinUrl = "";

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: SESSION, viewport: LAPTOP });
  try {
    // 1. Eigenes Angebot anlegen, festschreiben und annehmen
    await gehe(page, "/angebote/neu");
    await kundeWaehlen(page);
    await bezeichnungFeld(page, 1).fill("Schnellaktionen Testposition");
    await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
    await page.getByRole("button", { name: "Festschreiben" }).click();
    await bestaetigen(page, "Festschreiben");
    await page.waitForURL(/\/angebote\/[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "Angenommen" }).click();

    // 2. Daraus eine Auftragsbestätigung festschreiben
    await page.getByRole("link", { name: "Bestätigung festschreiben" }).click();
    await page.getByRole("button", { name: "Festschreiben" }).click();
    await bestaetigen(page, "Festschreiben");
    await page.waitForURL(/\/auftragsbestaetigungen(?:\?|$)/);

    // 3. Festgeschriebenen Lieferschein an der Auftragsbestätigung erzeugen
    await page.locator(".doc-wrap > a.table-row").first().click();
    await page.waitForURL(/\/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "Lieferschein anlegen" }).click();
    await page.waitForURL(/\/lieferscheine\/[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "Festschreiben" }).click();
    await bestaetigen(page, "Festschreiben");
    await expect(page.getByRole("link", { name: "PDF herunterladen" })).toBeVisible();

    // 4. Freien Lieferschein-Entwurf anlegen (wird in afterAll gelöscht)
    await gehe(page, "/lieferscheine");
    await page.getByRole("button", { name: "Neuer Lieferschein" }).click();
    await page.waitForURL(/\/lieferscheine\/[0-9a-f-]{36}$/);
    entwurfLieferscheinUrl = page.url();
  } finally {
    await page.close();
  }
});

test.afterAll(async ({ browser }) => {
  if (!entwurfLieferscheinUrl) return;
  const page = await browser.newPage({ storageState: SESSION, viewport: LAPTOP });
  try {
    await gehe(page, entwurfLieferscheinUrl);
    await editorMenue(page, "Entwurf löschen");
    await bestaetigen(page, "Entwurf löschen");
    await page.waitForURL(/\/lieferscheine(?:\?|$)/);
  } finally {
    await page.close();
  }
});

test("Rechnungsliste: PDF-Download, Drucken, Tastatur-Menü, Zeilenklick, Öffnen, Kopieren und axe", async ({ page }) => {
  await teilenNachstellen(page);
  await gehe(page, "/rechnungen");
  const zeile = page.locator(".doc-wrap:has(> .zeilen-aktionen)").first();
  await expect(zeile).toBeVisible();

  await pruefePdfLinks(page, zeile);

  // Menü per Tastatur öffnen, Fokus prüfen und mit Escape schließen
  const menueKnopf = zeile.getByRole("button", { name: /^Weitere Aktionen:/ });
  await menueKnopf.focus();
  await page.keyboard.press("ArrowDown");
  const menue = zeile.getByRole("menu");
  await expect(menue).toBeVisible();
  await expect(menue.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menue).toBeHidden();
  await expect(menueKnopf).toBeFocused();

  expect(await axeVerstoesse(page)).toEqual([]);

  // Direkter Zeilenklick öffnet die Rechnung
  const detailHref = await zeile.locator("a.table-row").getAttribute("href");
  await zeile.locator("a.table-row").click();
  await page.waitForURL(new RegExp(`${detailHref}$`));

  // ⋯ → Öffnen öffnet dieselbe Rechnung
  await gehe(page, "/rechnungen");
  await zeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await zeile.getByRole("menuitem", { name: "Öffnen" }).click();
  await page.waitForURL(new RegExp(`${detailHref}$`));

  // ⋯ → Kopieren legt einen neuen Entwurf an; danach über das Listen-Menü wieder löschen (Abbrechen + Bestätigen)
  await gehe(page, "/rechnungen");
  await zeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await expect(zeile.getByRole("menuitem", { name: "Entwurf löschen" })).toHaveCount(0);
  await zeile.getByRole("menuitem", { name: "Kopieren" }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  expect(page.url()).not.toContain(detailHref!);
  const draftId = page.url().split("/").at(-1)!;
  await expect(page.locator(".title-with-status")).toContainText("Entwurf");

  await gehe(page, "/rechnungen");
  const entwurfZeile = page.locator(`.doc-wrap:has(a.table-row[href="/rechnungen/${draftId}"])`);
  await expect(entwurfZeile).toBeVisible();
  await entwurfZeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await expect(entwurfZeile.getByRole("menuitem", { name: "Teilen" })).toHaveCount(0);
  await entwurfZeile.getByRole("menuitem", { name: "Entwurf löschen" }).click();
  await expect(page.getByRole("dialog")).toContainText("Entwurf löschen?");
  await bestaetigen(page, "Abbrechen");
  await expect(entwurfZeile).toBeVisible();
  await entwurfZeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await entwurfZeile.getByRole("menuitem", { name: "Entwurf löschen" }).click();
  await bestaetigen(page, "Entwurf löschen");
  await expect(entwurfZeile).toHaveCount(0);
});

test("Rechnungsliste bündelt Schnellaktionen am Handy im ⋯-Menü ohne Überlauf", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await gehe(page, "/rechnungen");
  const zeile = page.locator(".doc-wrap:has(> .zeilen-aktionen)").first();
  await expect(zeile).toBeVisible();

  await expect(zeile.locator(".zeilen-aktionen-direkt").first()).toBeHidden();
  const menueKnopf = zeile.getByRole("button", { name: /^Aktionen:/ });
  await expect(menueKnopf).toBeVisible();

  await menueKnopf.click();
  const menue = zeile.getByRole("menu");
  await expect(menue).toBeVisible();
  await expect(menue.getByRole("menuitem", { name: "PDF herunterladen" })).toBeVisible();
  await expect(menue.getByRole("menuitem", { name: /Drucken/ })).toBeVisible();

  const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(ueberlauf).toBe(false);
});

test("Angebotsliste: PDF-Download, Drucken und Kopieren mit Aufräumen", async ({ page }) => {
  await teilenNachstellen(page);
  await gehe(page, "/angebote");
  const zeile = page.locator(".doc-wrap:has(> .zeilen-aktionen)").first();
  await expect(zeile).toBeVisible();

  await pruefePdfLinks(page, zeile);

  const detailHref = await zeile.locator("a.table-row").getAttribute("href");
  await zeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await expect(zeile.getByRole("menuitem", { name: "Entwurf löschen" })).toHaveCount(0);
  await zeile.getByRole("menuitem", { name: "Kopieren" }).click();
  await page.waitForURL(/\/angebote\/[0-9a-f-]{36}$/);
  expect(page.url()).not.toContain(detailHref!);
  const draftId = page.url().split("/").at(-1)!;
  await expect(page.locator(".title-with-status")).toContainText("Entwurf");

  await gehe(page, "/angebote");
  const entwurfZeile = page.locator(`.doc-wrap:has(a.table-row[href="/angebote/${draftId}"])`);
  await expect(entwurfZeile).toBeVisible();
  await entwurfZeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await expect(entwurfZeile.getByRole("menuitem", { name: "Teilen" })).toHaveCount(0);
  await entwurfZeile.getByRole("menuitem", { name: "Entwurf löschen" }).click();
  await expect(page.getByRole("dialog")).toContainText("Entwurf löschen?");
  await bestaetigen(page, "Abbrechen");
  await expect(entwurfZeile).toBeVisible();
  await entwurfZeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await entwurfZeile.getByRole("menuitem", { name: "Entwurf löschen" }).click();
  await bestaetigen(page, "Entwurf löschen");
  await expect(entwurfZeile).toHaveCount(0);
});

test("Auftragsbestätigungen: PDF-Download (attachment), Drucken (inline) und Öffnen", async ({ page }) => {
  await gehe(page, "/auftragsbestaetigungen");
  const zeile = page.locator(".doc-wrap:has(> .zeilen-aktionen)").first();
  await expect(zeile).toBeVisible();

  await pruefePdfLinks(page, zeile);

  const detailHref = await zeile.locator("a.table-row").getAttribute("href");
  await zeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await zeile.getByRole("menuitem", { name: "Öffnen" }).click();
  await page.waitForURL(new RegExp(`${detailHref}$`));
});

test("Lieferscheine: festgeschriebener mit PDF-Knöpfen, Entwurf ohne PDF-Knöpfe und kein Überlauf hell/dunkel", async ({ page }) => {
  await gehe(page, "/lieferscheine");
  const finalZeile = page.locator(".doc-wrap:has(> .zeilen-aktionen)").filter({ hasText: "Festgeschrieben" }).first();
  await expect(finalZeile).toBeVisible();
  await pruefePdfLinks(page, finalZeile);
  await finalZeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await expect(finalZeile.getByRole("menuitem", { name: "Entwurf löschen" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const entwurfZeile = page.locator(".doc-wrap:has(> .zeilen-aktionen)").filter({ hasText: "Entwurf" }).first();
  await expect(entwurfZeile).toBeVisible();
  await expect(entwurfZeile.locator(".zeilen-aktionen-direkt")).toHaveCount(0);
  await entwurfZeile.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await expect(entwurfZeile.getByRole("menuitem", { name: "Entwurf öffnen" })).toBeVisible();
  await entwurfZeile.getByRole("menuitem", { name: "Entwurf löschen" }).click();
  await expect(page.getByRole("dialog")).toContainText("Entwurf löschen?");
  await bestaetigen(page, "Abbrechen");
  await expect(entwurfZeile).toBeVisible();

  for (const pfad of ["/rechnungen", "/angebote", "/auftragsbestaetigungen", "/lieferscheine"]) {
    await gehe(page, pfad);
    for (const mode of ["light", "dark"]) {
      await page.evaluate((m) => {
        document.documentElement.dataset.mode = m;
      }, mode);
      const ueberlauf = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(ueberlauf, `${pfad} (${mode})`).toBe(false);
    }
  }
});

const zeileMit = (page: Page, text: string | RegExp) => page.locator(".doc-wrap:has(> .zeilen-aktionen)").filter({ hasText: text }).first();
const festgeschrieben = (page: Page) => page.locator(".doc-wrap:has(> .zeilen-aktionen)").filter({ hasNotText: "Entwurf" }).first();

async function teilenAusMenue(zeile: Locator) {
  await zeile.getByRole("button", { name: /^Aktionen:/ }).click();
  await zeile.getByRole("menuitem", { name: "Teilen" }).click();
}

test("Teilen am Handy gibt die Datei mit dem Namen des Downloads weiter, Abbrechen zeigt keinen Fehler (#4054)", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await teilenNachstellen(page, "AbortError");
  for (const pfad of ["/rechnungen", "/angebote", "/auftragsbestaetigungen", "/lieferscheine"]) {
    await gehe(page, pfad);
    const zeile = festgeschrieben(page);
    const download = await page.request.get((await zeile.getByRole("link", { name: /^PDF herunterladen:/, includeHidden: true }).getAttribute("href"))!);
    const name = decodeURIComponent(/filename\*=UTF-8''(.+)$/.exec(download.headers()["content-disposition"]!)![1]!);
    await teilenAusMenue(zeile);
    await expect.poll(async () => (await geteilt(page))[0]?.[0], pfad).toEqual({ name, type: "application/pdf", anfang: "%PDF-" });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("Teilen steht auf der Seite der Rechnung, bei Entwürfen und ohne Unterstützung im Browser fehlt es (#4054)", async ({ page, browser }) => {
  await teilenNachstellen(page);
  await gehe(page, "/lieferscheine");
  const entwurf = zeileMit(page, "Entwurf");
  await entwurf.getByRole("button", { name: /^Weitere Aktionen:/ }).click();
  await expect(entwurf.getByRole("menuitem", { name: "Entwurf öffnen" })).toBeVisible();
  await expect(entwurf.getByRole("menuitem", { name: "Teilen" })).toHaveCount(0);

  await gehe(page, "/rechnungen");
  const rechnung = (await festgeschrieben(page).locator("a.table-row").getAttribute("href"))!;
  await gehe(page, rechnung);
  await page.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect.poll(async () => (await geteilt(page)).length).toBe(1);
  expect(await axeVerstoesse(page)).toEqual([]);

  const ohne = await browser.newPage({ storageState: SESSION, viewport: LAPTOP });
  try {
    await ohne.addInitScript(() => {
      Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
    });
    await gehe(ohne, rechnung);
    await expect(ohne.getByRole("link", { name: "PDF herunterladen" })).toBeVisible();
    await expect(ohne.getByRole("button", { name: "Teilen", exact: true })).toHaveCount(0);
  } finally {
    await ohne.close();
  }
});

test("Teilen fragt nach langem Laden noch einmal und bietet sonst das Herunterladen an (#4054)", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await teilenNachstellen(page, "NotAllowedError");
  await gehe(page, "/angebote");
  const zeile = festgeschrieben(page);
  const dialog = page.getByRole("dialog");

  // Die Datei kommt erst, wenn der Test es sagt
  const { promise: angekommen, resolve: liefern } = Promise.withResolvers<void>();
  await page.route("**/api/angebot/*?download", async (route) => {
    await angekommen;
    await route.continue();
  });
  await teilenAusMenue(zeile);
  await expect(dialog).toContainText("Lädt …");
  await expect(dialog.getByRole("button", { name: "Teilen" })).toBeDisabled();
  liefern();
  await expect(dialog).toContainText("Jetzt teilen?");
  expect(await geteilt(page)).toHaveLength(0);
  await dialog.getByRole("button", { name: "Teilen" }).click();

  await expect(dialog).toContainText("Dieser Browser kann das nicht teilen");
  expect(await geteilt(page)).toHaveLength(1);
  expect(await axeVerstoesse(page)).toEqual([]);
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Herunterladen" }).click();
  expect((await download).suggestedFilename()).toMatch(/^Angebot-.+\.pdf$/);
  await expect(dialog).toHaveCount(0);

  await page.unroute("**/api/angebot/*?download");
  await page.route("**/api/angebot/*?download", (route) => route.abort());
  await teilenAusMenue(zeile);
  await expect(dialog).toContainText("Haben ist gerade nicht erreichbar.");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);

  // Kommt der Fehler erst im offenen Dialog, bleibt der Fokus, wo er war: Der Screenreader muss den Text ansagen
  await page.unroute("**/api/angebot/*?download");
  const { promise: gescheitert, resolve: scheitern } = Promise.withResolvers<void>();
  await page.route("**/api/angebot/*?download", async (route) => {
    await gescheitert;
    await route.fulfill({ status: 500, body: "Die Datei ist nicht lesbar." });
  });
  await teilenAusMenue(zeile);
  await expect(dialog).toContainText("Lädt …");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const absatz = (await dialog.getByRole("status").elementHandle())!;
  scheitern();
  await expect(dialog.getByRole("alert")).toHaveText("Die Datei ist nicht lesbar.");
  // Ein neuer Absatz, nicht der umbenannte vom Laden
  expect(await absatz.evaluate((element) => element.isConnected)).toBe(false);
});

test("Teilen hört auf, wenn man das Laden abbricht oder die Seite verlässt (#4054)", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await teilenNachstellen(page);
  await gehe(page, "/angebote");
  const { promise: angekommen, resolve: liefern } = Promise.withResolvers<void>();
  await page.route("**/api/angebot/*?download", async (route) => {
    await angekommen;
    // Die Anfrage gibt es dann nicht mehr
    await route.continue().catch(() => {});
  });
  const abgebrochen = () => page.waitForEvent("requestfailed", (request) => request.url().includes("/api/angebot/"));
  const dialog = page.getByRole("dialog");

  await teilenAusMenue(festgeschrieben(page));
  await expect(dialog).toContainText("Lädt …");
  const nachAbbrechen = abgebrochen();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await nachAbbrechen;
  await expect(dialog).toHaveCount(0);

  await festgeschrieben(page).locator("a.table-row").click();
  await page.waitForURL(/\/angebote\/[0-9a-f-]{36}$/);
  const unterwegs = page.waitForRequest("**/api/angebot/*?download");
  await page.getByRole("button", { name: "Teilen", exact: true }).click();
  await unterwegs;
  const nachVerlassen = abgebrochen();
  await page.goBack();
  await nachVerlassen;

  liefern();
  await abgearbeitet(page);
  await expect(dialog).toHaveCount(0);
  expect(await geteilt(page)).toHaveLength(0);
});
