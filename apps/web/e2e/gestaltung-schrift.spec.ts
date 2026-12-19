import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { optionList, pickOption } from "./pick-option.ts";
import { HANDY } from "./kopfzeile.ts";
import { abgearbeitet, warteAufHydrierung } from "./warten.ts";
import { bezeichnungFeld } from "./positionen.ts";
import {
  WCAG,
  BREIT,
  editor,
  einstellungen,
  dialog,
  panel,
  blatt,
  gesetzt,
  ruhigesBlatt,
  fontSelect,
  pickFont,
  gestaltungOeffnen,
  slowRenderer,
  gestaltungEinrichten,
} from "./gestaltung.ts";

/**
 * Gestaltung der Belege (#113), Schrift: Probe, Wahl und Speichern. Eigener Durchlauf mit eigener Firma (e2e/gestaltung.ts).
 */

gestaltungEinrichten();

test("Schrift: Probe per Maus und Pfeiltasten im Blatt, Esc und Zuklappen nehmen sie zurück", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const chosen = await ruhigesBlatt(page);
  const field = fontSelect(page);
  const display = (await field.textContent())!;
  const saveButton = panel(page).getByRole("button", { name: "Gestaltung speichern" });

  await field.click();
  const options = await optionList(field);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  // Jeder Eintrag steht in seiner Schrift; die Probezeile darunter gehört nicht zum Namen
  await expect(options.getByRole("option", { name: "Lora", exact: true })).toHaveCount(1);
  // Name und Probezeile in der eigenen Schrift, das geschlossene Feld in der Schrift der Oberfläche
  expect(await options.locator(".letterhead-font-name", { hasText: "Lora" }).evaluate((el) => getComputedStyle(el).fontFamily)).toContain('"Belegschrift I"');
  expect(await field.locator(".select-value").evaluate((el) => getComputedStyle(el).fontFamily)).not.toContain("Belegschrift");
  // Die Teilmenge von Lora ist geladen, nicht nur genannt
  await expect.poll(() => page.evaluate(() => document.fonts.check('16px "Belegschrift I"'))).toBe(true);

  await options.getByRole("option", { name: "Lora", exact: true }).hover();
  await expect.poll(() => gesetzt(page)).not.toBe(chosen);
  const loraSheet = await ruhigesBlatt(page);
  await expect(dialog(page).locator(".sheet-preview-note")).toHaveText(/^Probe: Lora\./);
  await expect(field).toHaveText(display);
  await expect(saveButton).toBeDisabled();
  await field.press("Escape");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => gesetzt(page)).toBe(chosen);
  await expect(dialog(page).locator(".sheet-preview-note")).toHaveCount(0);

  // Pfeiltasten: Ende springt auf Lora, Pfeil hoch auf Literata; zuklappen ohne Wahl nimmt die Probe zurück
  await field.press("Alt+ArrowDown");
  await field.press("End");
  await expect.poll(() => gesetzt(page)).toBe(loraSheet);
  await field.press("ArrowUp");
  await expect.poll(() => gesetzt(page)).not.toBe(loraSheet);
  await panel(page).getByRole("heading", { name: "Logo" }).click();
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => gesetzt(page)).toBe(chosen);
  await expect(field).toHaveText(display);
  await expect(saveButton).toBeDisabled();
  await page.context().close();
});

test("Schrift: gespeichert wird die Wahl, nie die Probe", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const field = fontSelect(page);
  const display = (await field.textContent())!;

  await field.click();
  const options = await optionList(field);
  await options.getByRole("option", { name: "Lora", exact: true }).click();
  await expect(field).toHaveText("Lora");
  await expect(field).toHaveAttribute("aria-expanded", "true");
  await expect(options.getByRole("option", { name: "Lora", exact: true })).toHaveClass(/\bselected\b/);
  const loraSheet = await ruhigesBlatt(page);
  // Während der Probe speichern: Der Klick daneben schließt die Liste, gespeichert wird Lora
  await options.getByRole("option", { name: "Inter", exact: true }).hover();
  await panel(page).getByRole("button", { name: "Gestaltung speichern" }).click();
  await expect(panel(page).getByRole("status").last()).toContainText("Gespeichert");
  // Vor dem Neuladen: Das Blatt zeigt Lora, kein gemerktes Blatt von vor der Wahl
  await expect.poll(() => gesetzt(page)).toBe(loraSheet);

  await page.reload();
  await warteAufHydrierung(page);
  await gestaltungOeffnen(page);
  await expect(fontSelect(page)).toHaveText("Lora");

  await pickFont(page, display);
  await panel(page).getByRole("button", { name: "Gestaltung speichern" }).click();
  await expect(panel(page).getByRole("status").last()).toContainText("Gespeichert");
  await page.context().close();
});

test("Schrift in den Einstellungen: Die Liste schließt nach der Wahl, ohne Blatt daneben", async ({ browser }) => {
  const page = await einstellungen(browser);
  const card = page.getByRole("region", { name: "Logo und Blatt" });
  const field = card.getByRole("combobox", { name: "Schrift" });
  await field.click();
  await (await optionList(field)).getByRole("option", { name: "Lora", exact: true }).click();
  await expect(field).toHaveText("Lora");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(field).toBeFocused();
  // Nicht gespeichert: Der Test ändert die Gestaltung nicht
  await expect(card.getByRole("button", { name: "Speichern" })).toBeEnabled();
  await page.context().close();
});

test("Schrift auf einem langsamen Rechner: Die Probe setzt das Blatt ohne Aktualisieren, die Wahl lässt es stehen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  const rewritten = await slowRenderer(page);
  await gestaltungOeffnen(page);
  const before = await ruhigesBlatt(page);
  expect(rewritten()).toBeGreaterThan(0);
  const field = fontSelect(page);
  const outdatedNote = blatt(page).locator(".sheet-outdated");

  await field.click();
  const options = await optionList(field);
  await options.getByRole("option", { name: "Lora", exact: true }).hover();
  await expect.poll(() => gesetzt(page), { timeout: 30_000 }).not.toBe(before);
  await expect(outdatedNote).toHaveCount(0);
  const loraSheet = await gesetzt(page);

  // Die geprobte Schrift wählen: dasselbe Blatt, kein „vorigen Stand“
  await options.getByRole("option", { name: "Lora", exact: true }).click();
  await expect(field).toHaveText("Lora");
  await abgearbeitet(page);
  expect(await gesetzt(page)).toBe(loraSheet);
  await expect(outdatedNote).toHaveCount(0);

  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await page.context().close();
});

test("Schrift am Handy, dunkel: Liste ohne Befund von axe, Pfeiltaste probt, Esc nimmt zurück, Tipp wählt und schließt", async ({ browser }) => {
  const page = await editor(browser, HANDY, "ueberblendung", "dunkel");
  await gestaltungOeffnen(page);
  const chosen = await ruhigesBlatt(page);
  const field = fontSelect(page);

  await field.click();
  // Am Handy ein Blatt von unten (OptionSheet); darin hat die Liste den Fokus, die Tasten gehen an sie
  const list = await optionList(field);
  await expect(list.getByRole("listbox")).toBeFocused();
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press("End");
  await expect.poll(() => gesetzt(page)).not.toBe(chosen);
  // Das Blatt liegt über der stehenden Fußleiste der Gestaltung: Der aktive Eintrag ist ganz zu sehen
  await expect(list.getByRole("option", { name: "Lora", exact: true })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => gesetzt(page)).toBe(chosen);

  // Ohne keepOpen am Handy: Das Blatt deckte die Vorschau zu, ein Tipp wählt und schließt, danach ist das Ergebnis zu sehen
  await field.click();
  await (await optionList(field)).getByRole("option", { name: "Lora", exact: true }).click();
  await expect(page.locator("dialog.option-sheet")).toHaveCount(0);
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(field).toHaveText("Lora");
  await expect.poll(() => gesetzt(page)).not.toBe(chosen);
  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await expect.poll(() => gesetzt(page)).toBe(chosen);
  await page.context().close();
});

test("Vorschau: Die Steuerzeile bricht auch in einer breiten Schrift nicht um", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await bezeichnungFeld(page, 1).fill("Workshop");
  await page.getByLabel("Menge Position 1").fill("400");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("12345,67");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Fachbuch");
  await page.getByLabel("Menge Position 2").fill("400");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/).fill("4990,00");
  await pickOption(page.getByLabel("Steuersatz Position 2", { exact: true }), "7 %");
  await gestaltungOeffnen(page);
  await pickFont(page, "Inter");
  // Dass die Zeile nicht umbricht, prüft das PDF (gestaltung.test.ts); hier nur, dass sie im gesetzten Blatt ankommt
  await expect(blatt(page).locator('[data-teil="summen"]')).toContainText("19 %");
  await page.context().close();
});
