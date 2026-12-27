import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { neuenKontaktOeffnen } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/**
 * Safari auf dem iPhone vergrößert die Seite beim Fokus in ein Feld mit einer Schrift unter 16 px und bleibt danach
 * vergrößert: Die Seite lässt sich seitlich verschieben und ist links und rechts abgeschnitten. Chromium zoomt nicht,
 * darum prüft der Test die Ursache, die berechnete Schriftgröße der Felder auf einem Touch-Gerät, und dass die größere
 * Schrift nichts über den Rand schiebt. Mit den Daten und der Sitzung aus dem Grundbestand (Projekt „mit-daten“).
 */

test.use({ storageState: SESSION, viewport: HANDY, hasTouch: true, isMobile: true });

/** Kleinstes Handy, für das die Oberfläche gedacht ist (WCAG 1.4.10) */
const SCHMAL = { width: 320, height: 640 };

const FORMULARE = [
  "/rechnungen/neu",
  "/buchungen/neu",
  "/dauerbelege/neu",
  "/anlagen/neu",
  "/kontakte/neu",
  "/lohn/mitarbeiter/neu",
  "/einstellungen?bereich=firma",
  "/einstellungen?bereich=gestaltung",
];

/** Felder, in die getippt wird oder die eine Auswahl öffnen; Häkchen und Datei-Wähler zoomen nicht */
function zuKleineFelder(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement>("input, select, textarea")]
      .filter((feld) => feld.getClientRects().length > 0 && !["checkbox", "radio", "file", "hidden"].includes(feld.type))
      .map((feld) => ({ feld, groesse: Number.parseFloat(getComputedStyle(feld).fontSize) }))
      .filter(({ groesse }) => groesse < 16)
      .map(({ feld, groesse }) => `${feld.tagName.toLowerCase()}.${feld.className || feld.name}: ${groesse}px`),
  );
}

function ueberstand(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function laden(page: Page, pfad: string): Promise<void> {
  await gehe(page, pfad);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

for (const pfad of FORMULARE) {
  test(`${pfad}: kein Feld zoomt die Seite beim Fokus`, async ({ page }) => {
    await laden(page, pfad);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "Touch-Gerät").toBe(true);
    expect(await zuKleineFelder(page)).toEqual([]);
  });

  test(`${pfad}: größere Schrift schiebt nichts über den Rand, auch auf dem schmalsten Handy`, async ({ page }) => {
    await laden(page, pfad);
    expect(await ueberstand(page)).toBeLessThanOrEqual(1);
    await page.setViewportSize(SCHMAL);
    expect(await ueberstand(page)).toBeLessThanOrEqual(1);
  });
}

test("„Spalten zuordnen“: Bricht die Knopfzeile um, bleiben beide Knöpfe ganz im Bild (#4123)", async ({ page }) => {
  await page.setViewportSize(SCHMAL);
  await laden(page, "/bank");
  const datei = readFileSync(new URL("../../../packages/import/test-fixtures/unbekannte-bank-soll-haben.csv", import.meta.url));
  await page.locator('input[type=file][aria-label="Kontoauszugsdateien"]').setInputFiles([{ name: "umsaetze.csv", mimeType: "text/csv", buffer: datei }]);
  await page.getByRole("button", { name: "Spalten zuordnen" }).click();
  const dialog = page.getByRole("dialog", { name: "Spalten zuordnen" });
  // Erst mit gelesener Datei steht der Dialog in seiner Höhe
  await expect(dialog.getByRole("status")).toContainText("4 Umsätze");
  const abbrechen = dialog.getByRole("button", { name: "Abbrechen" });
  const importieren = dialog.getByRole("button", { name: "4 Umsätze importieren" });
  await expect(importieren).toBeInViewport({ ratio: 1 });
  await expect(abbrechen).toBeInViewport({ ratio: 1 });
  expect((await importieren.boundingBox())!.y, "umgebrochen").toBeGreaterThan((await abbrechen.boundingBox())!.y);
  await abbrechen.click();
  await expect(dialog).toBeHidden();
});

test("Beim Tippen kommt ein Feld hinter der Knopfzeile eines Dialogs hervor, auch wenn sie erst beim Drehen umbricht (#4123)", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 640 });
  await laden(page, "/rechnungen/neu");
  await neuenKontaktOeffnen(page);
  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  const feld = dialog.getByLabel("Straße und Hausnummer");
  const knopfzeile = dialog.locator("form > .actions");
  await feld.focus();
  const einzeilig = (await knopfzeile.boundingBox())!.height;
  await page.setViewportSize(SCHMAL);
  await expect.poll(async () => (await knopfzeile.boundingBox())!.height, "umgebrochen").toBeGreaterThan(einzeilig + 30);
  /** Wie weit das Feld unter die Knopfzeile reicht */
  const verdeckt = () =>
    feld.evaluate((el) => el.getBoundingClientRect().bottom - el.closest("form")!.querySelector(":scope > .actions")!.getBoundingClientRect().top);
  // Bis auf 6 px dahinter schieben, wie beim Scrollen mit dem Finger
  await feld.evaluate((el) => {
    const form = el.closest("form")!;
    form.scrollTop -= form.querySelector(":scope > .actions")!.getBoundingClientRect().top - el.getBoundingClientRect().top - 6;
  });
  expect(await verdeckt()).toBeGreaterThan(20);
  await page.keyboard.type("Hafenstraße 5");
  await expect.poll(verdeckt).toBeLessThanOrEqual(0);
});

test("Die Darstellung im Handy-Menü zoomt die Seite nicht und ist 44px hoch", async ({ page }) => {
  await laden(page, "/");
  await page.getByRole("button", { name: "Menü" }).click();
  // Ein Knopf, kein Eingabefeld: Safari vergrößert nur beim Fokus in ein Feld. Die schmale Leiste des Desktops steht
  // verborgen daneben im DOM
  const themeField = page.getByRole("combobox", { name: "Darstellung" }).filter({ visible: true });
  await expect(themeField).toHaveCount(1);
  expect(await themeField.evaluate((el) => el.tagName)).toBe("BUTTON");
  expect((await themeField.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await themeField.click();
  // Am Handy ein Blatt von unten mit Modus und Farbe als Radiogruppen (ThemeSheet)
  await expect(page.getByRole("dialog", { name: "Darstellung wählen" }).getByRole("group", { name: "Farbe" })).toBeVisible();
  expect(await zuKleineFelder(page)).toEqual([]);
});
