import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Eine Auswahl (components/Select.tsx) bedienen wie `selectOption` ein `<select>`: Knopf klicken, Eintrag nach seiner
 * Bezeichnung wählen. Der Knopf zeigt danach die Bezeichnung, bei Steuerbehandlungen davor den Ort (`kurz`); deshalb
 * prüft er, dass sie darin steht. Beschreibung und Grund gehören nicht zum Namen des Eintrags.
 */
export async function pickOption(field: Locator, item: string): Promise<void> {
  await field.click();
  await (await optionList(field)).getByRole("option", { name: item, exact: true }).click();
  await expect(field).toContainText(item);
  await expect(field).toHaveAttribute("aria-expanded", "false");
}

/**
 * Eine Auswahl, die beim Wählen etwas einfügt und danach wieder leer steht, etwa „Vorlage übernehmen“ oder „Textbaustein
 * einfügen …“: Knopf klicken, Eintrag wählen, die Liste ist zu.
 */
export async function pickAndClear(field: Locator, item: string): Promise<void> {
  await field.click();
  await (await optionList(field)).getByRole("option", { name: item, exact: true }).click();
  await expect(field).toHaveAttribute("aria-expanded", "false");
}

/**
 * Dasselbe nur mit der Tastatur: öffnen, mit Pos1 zum ersten Eintrag, Pfeil runter bis zum gesuchten, Enter. Am Handy hat
 * im Blatt die Liste den Fokus, darum gehen die Tasten an die Seite, nicht an den Knopf.
 */
export async function pickOptionByKeyboard(field: Locator, item: string): Promise<void> {
  const keyboard = field.page().keyboard;
  await field.focus();
  await keyboard.press("Alt+ArrowDown");
  const names = await (await optionList(field))
    .getByRole("option")
    .evaluateAll((options) =>
      options.map((option) => document.getElementById(option.getAttribute("aria-labelledby") ?? "")?.textContent ?? option.textContent),
    );
  expect(names).toContain(item);
  await keyboard.press("Home");
  for (let i = 0; i < names.indexOf(item); i++) await keyboard.press("ArrowDown");
  await keyboard.press("Enter");
  await expect(field).toContainText(item);
}

/** Eine Aktion in der Fußzeile der offenen Liste (OptionList), etwa „Neuen Kunden anlegen“: ein Knopf, keine Option */
export const footerAction = (page: Page, name: string | RegExp): Locator =>
  page.getByRole("group", { name: "Aktionen", exact: true }).getByRole("button", { name, exact: typeof name === "string" });

/**
 * Die aufgeklappte Liste einer Auswahl, über `aria-controls` des Knopfs: die erste id, die Liste vor der Fußzeile; am
 * Handy das Blatt um die Liste
 */
export async function optionList(field: Locator): Promise<Locator> {
  await expect(field).toHaveAttribute("aria-expanded", "true");
  const [id] = (await field.getAttribute("aria-controls"))?.split(" ") ?? [];
  return field.page().locator(`[id="${id}"]`);
}
