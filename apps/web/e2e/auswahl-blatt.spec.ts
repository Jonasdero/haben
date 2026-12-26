import { testStylesheet } from "./test-stylesheet.ts";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { kundeWaehlen } from "./einrichtung.ts";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/**
 * Die aufgeklappte Liste von Auswahl und Combobox (Optionsliste, OptionSheet; DESIGN.md: Felder, Blätter am Handy): am
 * Handy ein Blatt von unten, am Desktop ein Popover, das nach links ausweicht. Läuft in einer Gruppe von „mit-daten“ (Chromium) und in
 * „handy-webkit“ (WebKit wie Safari am iPhone, nur die Tests am Handy). Nur lesend: Kein Test speichert die Rechnung.
 */

test.use({ storageState: SESSION });

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Höhe der nachgestellten Bildschirmtastatur */
const KEYBOARD = 300;

async function load(page: Page, mode: "hell" | "dunkel"): Promise<void> {
  await page.addInitScript((m) => localStorage.setItem("haben-modus", m), mode);
  await gehe(page, "/rechnungen/neu");
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode === "hell" ? "light" : "dark");
}

/** Klappt „Steuer und Währung“ auf und gibt die Auswahl „Umsatzsteuer“ zurück (#355) */
async function umsatzsteuerFeld(page: Page): Promise<Locator> {
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  return page.getByRole("combobox", { name: "Umsatzsteuer", exact: true });
}

async function expectNoViolations(page: Page, area: Locator): Promise<void> {
  const id = await area.getAttribute("id");
  const { violations } = await new AxeBuilder({ page }).include(`[id="${id}"]`).withTags(WCAG).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Das offene Blatt eines Felds, über dessen aria-controls */
async function sheetOf(field: Locator): Promise<Locator> {
  await expect(field).toHaveAttribute("aria-expanded", "true");
  await expect(field).toHaveAttribute("aria-haspopup", "dialog");
  return field.page().locator(`dialog[id="${await field.getAttribute("aria-controls")}"]`);
}

/** Wie eine Bildschirmtastatur: Das Layout behält seine Höhe, nur `visualViewport` wird kleiner (Safari, Chrome unter Android) */
async function openKeyboard(page: Page): Promise<void> {
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    const visibleHeight = window.innerHeight - height;
    Object.defineProperty(viewport, "height", { configurable: true, get: () => visibleHeight });
    viewport.dispatchEvent(new Event("resize"));
  }, KEYBOARD);
}

const boxOf = async (element: Locator) => (await element.boundingBox())!;

test.describe("Handy: Liste als Blatt von unten", () => {
  test.use({ viewport: HANDY, hasTouch: true, isMobile: true });

  test("Auswahl: Blatt mit Titel und Haken, schließt per Wahl, Tipp daneben, Esc und Wischen", async ({ page, browserName }) => {
    await load(page, "hell");
    const field = await umsatzsteuerFeld(page);
    await field.scrollIntoViewIfNeeded();
    const before = await field.textContent();
    const scrolled = await page.evaluate(() => window.scrollY);

    await field.tap();
    const sheet = await sheetOf(field);
    await expect(sheet).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Umsatzsteuer" })).toBeVisible();
    // Unten bündig über die ganze Breite
    const box = await boxOf(sheet);
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.width)).toBe(HANDY.width);
    expect(Math.round(box.y + box.height)).toBe(HANDY.height);
    // Die Liste hat den Fokus, der gewählte Eintrag den Haken
    const list = sheet.getByRole("listbox");
    await expect(list).toBeFocused();
    // Den Wert zeigen Haken und Fettdruck (selected); aria-selected trägt nach APG der aktive Eintrag
    const selectedLabel = before?.replace(/^[^:]+: /, "") ?? "";
    await expect(sheet.locator(".combobox-option.selected")).toContainText(selectedLabel);
    await expect(sheet.locator(".selected .option-list-check")).toBeVisible();
    await expectNoViolations(page, sheet);

    // Die Seite dahinter rollt nicht mit; das Mausrad gibt es im mobilen WebKit von Playwright nicht
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe("hidden");
    if (browserName === "chromium") {
      await page.mouse.move(HANDY.width / 2, 12);
      await page.mouse.wheel(0, 600);
      expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    }

    // Tipp daneben: zu, Wert bleibt, Fokus im Feld
    await page.touchscreen.tap(HANDY.width / 2, 8);
    await expect(sheet).toBeHidden();
    await expect(field).toHaveText(before ?? "");
    await expect(field).toBeFocused();

    // Esc
    await field.tap();
    await expect(await sheetOf(field)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await expect(field).toBeFocused();
    // Ohne Wahl springt die Seite beim Schließen nicht; nach einer Wahl kann das Formular wachsen
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);

    // Am Griff nach unten wischen
    await field.tap();
    const grip = (await sheetOf(field)).locator(".sheet-grip");
    const g = await boxOf(grip);
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2, g.y + 200, { steps: 5 });
    await page.mouse.up();
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await expect(field).toBeFocused();

    // Für Screenreader ein Knopf „Schließen“ am Ende, sichtbar nur mit Fokus
    await field.tap();
    const closeVia = (await sheetOf(field)).getByRole("button", { name: "Schließen" });
    await closeVia.evaluate((button: HTMLElement) => button.click());
    await expect(field).toHaveAttribute("aria-expanded", "false");

    // Wahl: übernimmt, schließt, Fokus zurück ins Feld
    await field.tap();
    const option = (await sheetOf(field)).getByRole("option", { name: "Dienstleistung, Kunde schuldet die Steuer (Reverse Charge)" });
    await option.tap();
    // Das geschlossene Feld zeigt die kurze Form mit Ort (#2223)
    await expect(field).toHaveText("EU: Dienstleistung, Kunde schuldet die Steuer (Reverse Charge)");
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await expect(field).toBeFocused();
  });

  test("Combobox: Suchfeld oben im Blatt, Blatt endet über der Tastatur", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await field.tap();
    const sheet = await sheetOf(field);
    await expect(page.getByRole("dialog", { name: "Kunde" })).toBeVisible();
    // Das Feld öffnet keine zweite Tastatur, getippt wird im Blatt; nicht readOnly, sonst hieße es „schreibgeschützt“
    await expect(field).toHaveAttribute("inputmode", "none");
    await expect(field).not.toHaveAttribute("readonly");
    const search = sheet.getByRole("combobox", { name: "Kunde suchen" });
    await expect(search).toBeFocused();
    await expectNoViolations(page, sheet);

    await openKeyboard(page);
    await expect
      .poll(async () => {
        const box = await boxOf(sheet);
        return Math.round(box.y + box.height);
      })
      .toBe(HANDY.height - KEYBOARD);
    // Suchfeld oben und die Aktion „anlegen“ in der Fußzeile bleiben über der Tastatur sichtbar
    const top = await boxOf(search);
    expect(top.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.type("Rhein");
    const hit = sheet.getByRole("option", { name: /Rheinpixel GmbH/ });
    await expect(hit).toBeVisible();
    const createRow = sheet.getByRole("group", { name: "Aktionen" }).getByRole("button", { name: "„Rhein“ als neuen Kunden anlegen" });
    const bottom = await boxOf(createRow);
    expect(bottom.y + bottom.height).toBeLessThanOrEqual(HANDY.height - KEYBOARD);

    await hit.tap();
    await expect(sheet).toBeHidden();
    await expect(field).toHaveValue(/^Rheinpixel GmbH/);
    await expect(field).toBeFocused();
  });

  // Dunkel nur die Farben: Ablauf und Maße prüfen die beiden Tests darüber
  test("Auswahl und Combobox: Blatt im dunklen Modus ohne axe-Verstöße", async ({ page }) => {
    await load(page, "dunkel");
    const auswahl = await umsatzsteuerFeld(page);
    await auswahl.tap();
    const blatt = await sheetOf(auswahl);
    await expect(blatt.getByRole("listbox")).toBeFocused();
    await expectNoViolations(page, blatt);
    await page.keyboard.press("Escape");
    await expect(auswahl).toHaveAttribute("aria-expanded", "false");

    const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
    await kunde.tap();
    const suche = await sheetOf(kunde);
    await expect(suche.getByRole("combobox", { name: "Kunde suchen" })).toBeFocused();
    await expectNoViolations(page, suche);
  });

  test("Combobox: die Aktion der Fußzeile im Blatt per Tippen und per Tastatur", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    for (const via of ["Tippen", "Tastatur"] as const) {
      await field.tap();
      const sheet = await sheetOf(field);
      await sheet.getByRole("combobox", { name: "Kunde suchen" }).fill("Rhein");
      const create = sheet.getByRole("group", { name: "Aktionen" }).getByRole("button", { name: "„Rhein“ als neuen Kunden anlegen" });
      if (via === "Tippen") await create.tap();
      else {
        // Pfeil hoch vom ersten Treffer erreicht die Fußzeile
        await page.keyboard.press("ArrowUp");
        await expect(sheet.getByRole("combobox", { name: "Kunde suchen" })).toHaveAttribute("aria-activedescendant", (await create.getAttribute("id"))!);
        await page.keyboard.press("Enter");
      }
      await expect(sheet, via).toBeHidden();
      const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
      await expect(dialog.getByLabel("Name oder Firma"), via).toHaveValue("Rhein");
      await expect(dialog.getByLabel("Name oder Firma"), via).toBeFocused();
      await dialog.getByRole("button", { name: "Abbrechen" }).click();
      await expect(dialog).toBeHidden();
    }
  });

  test("Combobox: die Aktion der Fußzeile bleibt unten im Blatt, bei vielen, einem und keinem Treffer", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await field.tap();
    const sheet = await sheetOf(field);
    const search = sheet.getByRole("combobox", { name: "Kunde suchen" });
    const actions = sheet.getByRole("group", { name: "Aktionen" });
    const bottomOf = async () => {
      const box = await boxOf(actions);
      return Math.round(box.y + box.height);
    };
    const many = await bottomOf();
    // Unten im Blatt, nicht direkt unter den Treffern
    const sheetBox = await boxOf(sheet);
    expect(sheetBox.y + sheetBox.height - many).toBeLessThanOrEqual(48);
    await search.fill("Rheinpixel");
    await expect(sheet.getByRole("option")).toHaveCount(1);
    expect(await bottomOf()).toBe(many);
    await search.fill("Zzzz");
    await expect(sheet.getByText("Kein Kunde passt.")).toBeVisible();
    expect(await bottomOf()).toBe(many);
    await actions.getByRole("button", { name: "„Zzzz“ als neuen Kunden anlegen" }).tap();
    await expect(page.getByRole("dialog", { name: "Neuen Kunden anlegen" }).getByLabel("Name oder Firma")).toHaveValue("Zzzz");
  });

  test("Auswahl: per Tastatur im Blatt wählen", async ({ page }) => {
    await load(page, "hell");
    const field = await umsatzsteuerFeld(page);
    await field.focus();
    await page.keyboard.press("Alt+ArrowDown");
    const list = (await sheetOf(field)).getByRole("listbox");
    await expect(list).toBeFocused();
    await page.keyboard.press("ArrowDown");
    const active = await list.getAttribute("aria-activedescendant");
    const name = await page.locator(`[id="${active}"]`).textContent();
    await page.keyboard.press("Enter");
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await expect(field).toBeFocused();
    expect(name && (await field.textContent())?.endsWith(name)).toBeTruthy();
  });

  test("Auswahl: Tab im Blatt übernimmt, schließt und geht vom Feld aus weiter", async ({ page }) => {
    await load(page, "hell");
    const field = await umsatzsteuerFeld(page);
    await field.focus();
    await page.keyboard.press("Alt+ArrowDown");
    const list = (await sheetOf(field)).getByRole("listbox");
    await expect(list).toBeFocused();
    await page.keyboard.press("ArrowDown");
    // Übernommen wird der aktive Eintrag, wie „per Tastatur im Blatt wählen“ am Anfang seines Namens erkannt
    const name = await page.locator(`[id="${await list.getAttribute("aria-activedescendant")}"]`).textContent();
    await page.keyboard.press("Tab");
    await expect(field).toHaveAttribute("aria-expanded", "false");
    expect(name && (await field.textContent())?.endsWith(name)).toBeTruthy();
    // Der Fokus steht hinter dem Feld, nicht mehr darin und nicht im Blatt
    await expect(field).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.closest("dialog"))).toBeNull();
  });

  test("Combobox: die Standardaktion eines Screenreaders öffnet das Blatt, ein Tipp aufs Label fokussiert nur", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    // Ein Klick ohne Maustaste wie TalkBack: Das Feld öffnet keine Tastatur (inputMode="none"), tippen lässt sich also nicht
    await field.evaluate((element: HTMLElement) => element.click());
    const sheet = await sheetOf(field);
    await expect(sheet.getByRole("combobox", { name: "Kunde suchen" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toBeFocused();
    // Wie bei der Auswahl und am Desktop: Das Label setzt nur den Fokus
    await field.evaluate((element) => element.blur());
    await page.locator(`[id="${await field.getAttribute("id")}-label"]`).tap();
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-expanded", "false");
  });

  test("Combobox: Schließen ohne Wahl stellt den Text im Feld wieder her (Esc, Tipp daneben, Schließen)", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    const before = await field.inputValue();
    // Tab übernimmt beim Kunden den ersten Treffer (commitOnTab), das prüft rechnungen-artikel.spec.ts am Desktop
    for (const closeVia of ["Escape", "daneben", "Schließen"] as const) {
      await field.tap();
      const sheet = await sheetOf(field);
      await sheet.getByRole("combobox", { name: "Kunde suchen" }).fill("Rhein");
      if (closeVia === "daneben") await page.touchscreen.tap(HANDY.width / 2, 8);
      else if (closeVia === "Schließen") await sheet.getByRole("button", { name: "Schließen" }).evaluate((button: HTMLElement) => button.click());
      else await page.keyboard.press(closeVia);
      await expect(sheet).toBeHidden();
      await expect(field, closeVia).toHaveValue(before);
      await expect(field).toBeFocused();
    }
  });

  test("Combobox: nach Schließen ohne Wahl zeigt das Blatt beim nächsten Öffnen wieder alle Einträge", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await kundeWaehlen(page);
    const selected = await field.inputValue();
    expect(selected).not.toBe("");
    await field.tap();
    const total = await (await sheetOf(field)).getByRole("option").count();
    expect(total).toBeGreaterThan(2);
    await (await sheetOf(field)).getByRole("combobox", { name: "Kunde suchen" }).fill("Rhein");
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue(selected);
    // Wie nach dem ersten Öffnen: alle Kunden, nicht nur der Treffer zum Text im Feld
    await field.tap();
    await expect((await sheetOf(field)).getByRole("option")).toHaveCount(total);
  });

  test("Combobox: Leeren und Tab entfernt den Kunden wie am Desktop, Leeren und Esc behält ihn", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await kundeWaehlen(page);
    const selected = await field.inputValue();
    expect(selected).not.toBe("");
    // Esc bricht ab: Der Kunde bleibt, auch wenn das Suchfeld leer war
    await field.tap();
    await (await sheetOf(field)).getByRole("combobox", { name: "Kunde suchen" }).fill("");
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue(selected);
    // Tab schließt nur; das Verlassen des Felds wertet das leere Feld aus und entfernt den Kunden
    await field.tap();
    await (await sheetOf(field)).getByRole("combobox", { name: "Kunde suchen" }).fill("");
    await page.keyboard.press("Tab");
    await expect(page.locator("dialog.option-sheet[open]")).toHaveCount(0);
    await expect(field).toHaveValue("");
    await expect(field).not.toBeFocused();
  });

  test("Wird das Fenster bei offener Suche schmal, bricht das Blatt auf den Text vom Öffnen ab", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 812 });
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await kundeWaehlen(page);
    const selected = await field.inputValue();
    await field.fill("Rhein");
    await expect(page.getByRole("listbox", { name: "Treffer" })).toBeVisible();
    await page.setViewportSize(HANDY);
    const sheet = await sheetOf(field);
    await expect(sheet.getByRole("combobox", { name: "Kunde suchen" })).toHaveValue("Rhein");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(field).toHaveValue(selected);
  });

  test("Wechselt das Fenster bei offener Liste zwischen Popover und Blatt, bleibt der aktive Eintrag im Bild", async ({ page, browserName }) => {
    // WebKit rollt schon im Popover am Desktop (#2380, hier mit dem iPhone als Gerät) den Eintrag nach „Ende“ nicht ins Bild;
    // das ist nicht der Wechsel, den dieser Test prüft (die Combobox prüft ihn auch in WebKit), offener Punkt im Pull Request
    test.skip(browserName === "webkit", "Popover am Desktop rollt in WebKit nach „Ende“ nicht mit (#2380)");
    // Niedrig, damit die Liste rollt: Ende ist erst nach Rollen zu sehen, in beiden Darstellungen
    const desktop = { width: 1024, height: 500 };
    await page.setViewportSize(desktop);
    await load(page, "hell");
    const field = await umsatzsteuerFeld(page);
    await field.click();
    await field.press("End");
    const active = page.locator(`[id="${await field.getAttribute("aria-activedescendant")}"]`);
    await expect(active).toBeInViewport({ ratio: 1 });
    // Enter nähme den aktiven Eintrag: Er muss auch nach dem Wechsel zu sehen sein, sonst übernähme man Unsichtbares
    await page.setViewportSize({ width: HANDY.width, height: 500 });
    await sheetOf(field);
    await expect(active).toBeInViewport({ ratio: 1 });
    // Zurück ins Popover nach Mausbewegung, damit die Tastatur den Eintrag nicht von sich aus ins Bild rollt.
    await active.hover();
    await expect(page.locator(".combobox-popup")).not.toHaveClass(/option-list-keyboard/);
    await page.setViewportSize(desktop);
    await expect(page.locator("dialog.option-sheet[open]")).toHaveCount(0);
    await expect(active).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
  });

  test("Combobox: Pfeil auf einen Eintrag, der schon ganz zu sehen ist, rollt die Liste im Blatt nicht", async ({ page }) => {
    // Niedrig, damit die Liste im Blatt mit Suche rollt
    await page.setViewportSize({ width: HANDY.width, height: 320 });
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await field.tap();
    const sheet = await sheetOf(field);
    const list = sheet.getByRole("listbox");
    const search = sheet.getByRole("combobox", { name: "Kunde suchen" });
    const scrollTop = () => list.evaluate((element) => element.scrollTop);
    for (let i = 0; i < 3; i++) await search.press("ArrowDown");
    await expect.poll(scrollTop).toBeGreaterThan(0);
    const before = await scrollTop();
    // Bedingung des Tests: Der Eintrag darüber ist schon ganz zu sehen, Pfeil hoch muss nichts rollen
    const previous = sheet.getByRole("option").nth(1);
    const area = await boxOf(list);
    const row = await boxOf(previous);
    expect(row.y).toBeGreaterThanOrEqual(area.y);
    expect(row.y + row.height).toBeLessThanOrEqual(area.y + area.height);
    await search.press("ArrowUp");
    await expect(search).toHaveAttribute("aria-activedescendant", (await previous.getAttribute("id"))!);
    expect(await scrollTop()).toBe(before);
  });

  test("Combobox: Wechselt das Fenster bei offener Liste vom Popover zum Blatt, bleibt der aktive Eintrag im Bild", async ({ page }) => {
    // Niedrig, damit die Liste rollt, im Popover wie im Blatt
    await page.setViewportSize({ width: 1024, height: 320 });
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await field.click();
    for (let i = 0; i < 3; i++) await field.press("ArrowDown");
    const id = await field.getAttribute("aria-activedescendant");
    expect(id).toBeTruthy();
    const active = page.locator(`[id="${id}"]`);
    await expect(active).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: HANDY.width, height: 320 });
    const sheet = await sheetOf(field);
    await expect(sheet.getByRole("combobox", { name: "Kunde suchen" })).toHaveAttribute("aria-activedescendant", id!);
    await expect(active).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
  });

  test("Combobox: ein Zeichen im geschlossenen Feld öffnet das Blatt mit markiertem Treffer, erst dann übernimmt Enter", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await field.focus();
    await page.keyboard.press("R");
    const sheet = await sheetOf(field);
    await expect(sheet.getByRole("combobox", { name: "Kunde suchen" })).toHaveValue("R");
    // Der Treffer, den Enter nähme, trägt den Fokusring der Tastatur
    const marked = sheet.locator(".combobox-popup.option-list-keyboard .combobox-option.active");
    await expect(marked).toHaveCount(1);
    const name = (await marked.locator("span").first().textContent()) ?? "";
    expect(name).toMatch(/^R/);
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  });

  test("Combobox: geleert, denselben Namen neu getippt und Esc: Das nächste Öffnen zeigt wieder alle Einträge", async ({ page }) => {
    await load(page, "hell");
    const field = page.getByRole("combobox", { name: "Kunde", exact: true });
    await kundeWaehlen(page);
    const selected = await field.inputValue();
    await field.tap();
    const total = await (await sheetOf(field)).getByRole("option").count();
    const search = (await sheetOf(field)).getByRole("combobox", { name: "Kunde suchen" });
    await search.fill("");
    await search.fill(selected);
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue(selected);
    await field.tap();
    await expect((await sheetOf(field)).getByRole("option")).toHaveCount(total);
  });

  test("Wird das Fenster bei offener Liste breiter, wird aus dem Blatt das Popover", async ({ page }) => {
    await load(page, "hell");
    const field = await umsatzsteuerFeld(page);
    await field.tap();
    await expect(await sheetOf(field)).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 812 });
    await expect(page.locator("dialog.option-sheet")).toHaveCount(0);
    await expect(field).toHaveAttribute("aria-haspopup", "listbox");
    await expect(page.getByRole("listbox", { name: "Umsatzsteuer Einträge" })).toBeVisible();
  });
});

test.describe("Desktop: Liste weicht nach links aus", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Popover am Desktop nur in Chromium");
  /** Schmal, aber über der Breite des Blatts (640px): Die Spalte des Formulars reicht bis an den rechten Rand */
  const WINDOW = { width: 720, height: 900 };
  test.use({ viewport: WINDOW });

  /** Das Feld rückt an den rechten Rand seiner Spalte; `width` bekommt das Feld und gibt die Mindestbreite der Liste */
  async function prepare(page: Page, mode: "hell" | "dunkel", width: (field: { x: number; width: number }) => number) {
    await load(page, mode);
    const field = await umsatzsteuerFeld(page);
    await field.evaluate((button) => Object.assign((button.parentElement as HTMLElement).style, { alignSelf: "flex-end", width: "240px" }));
    await field.scrollIntoViewIfNeeded();
    const f = await boxOf(field);
    const minWidth = Math.round(width(f));
    await testStylesheet(page, `.select .combobox-popup { min-width: ${minWidth}px; }`);
    await field.click();
    const popup = page.locator(".combobox-popup");
    await expect(popup).toBeVisible();
    return { field, f, p: await boxOf(popup), minWidth };
  }

  for (const mode of ["hell", "dunkel"] as const) {
    test(`rechtsbündig ans Feld, wenn sie rechts nicht passt (${mode})`, async ({ page }) => {
      // Rechtsbündig endet die Liste 40px vor dem linken Rand des Fensters
      const { f, p, minWidth } = await prepare(page, mode, (field) => field.x + field.width - 40);
      // Die Bedingung des Tests: links bündig ragte die Liste über das Fenster
      expect(f.x + minWidth).toBeGreaterThan(WINDOW.width - 8);
      expect(Math.abs(p.x + p.width - (f.x + f.width))).toBeLessThanOrEqual(1);
      expect(Math.round(p.x)).toBe(40);
      await expectNoViolations(page, page.getByRole("listbox", { name: "Umsatzsteuer Einträge" }));
    });
  }

  test("an den linken Rand, wenn sie auch rechtsbündig nicht passt", async ({ page }) => {
    const { p } = await prepare(page, "hell", (field) => field.x + field.width + 8);
    expect(Math.round(p.x)).toBe(8);
    expect(p.x + p.width).toBeLessThanOrEqual(WINDOW.width - 8 + 1);
  });

  test("ohne Not bleibt sie links bündig unter dem Feld", async ({ page }) => {
    const { f, p } = await prepare(page, "hell", (field) => field.width);
    expect(Math.abs(p.x - f.x)).toBeLessThanOrEqual(1);
    expect(await page.locator("dialog.option-sheet").count()).toBe(0);
  });
});
