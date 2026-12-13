import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { belegTextFeld } from "./editor-abschnitte.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe } from "./warten.ts";

/**
 * Platzhalter am Feld (DESIGN.md: Platzhalter am Feld, #355): der Knopf „{ } Platzhalter“ in der Zeile des Feldnamens mit
 * Gruppen und Werten des Belegs, getipptes „{“ mit der Liste an der Schreibmarke, der Hinweis auf Unbekanntes. Nur lesend:
 * Kein Test speichert die Rechnung.
 */

test.use({ storageState: SESSION });

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const KNOPF = "Platzhalter für Fußtext unter den Summen";

async function fusstext(page: Page, text: string): Promise<Locator> {
  await gehe(page, "/rechnungen/neu");
  const feld = await belegTextFeld(page, "Fußtext");
  await feld.fill(text);
  return feld;
}

const schreibmarke = (feld: Locator, an: number) => feld.evaluate((el: HTMLTextAreaElement, at) => el.setSelectionRange(at, at), an);
const markeSteht = (feld: Locator) => feld.evaluate((el: HTMLTextAreaElement) => el.selectionStart);

async function keineBefunde(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).include(".placeholder-field").withTags(WCAG).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test("Knopf am Feld: Gruppen mit Werten des Belegs, Einfügen an der Schreibmarke, Fokus zurück ins Feld", async ({ page }) => {
  const feld = await fusstext(page, "Bitte  zahlen.");
  await feld.focus();
  await schreibmarke(feld, 6);

  const knopf = page.getByRole("button", { name: KNOPF });
  await knopf.click();
  const menue = page.getByRole("menu", { name: KNOPF });
  await expect(menue.getByRole("menuitem")).toHaveText([/^Beleg/, /^Kunde und Firma/, /^Bankverbindung/]);
  await expect(menue.getByRole("menuitem", { name: /^Beleg/ })).toBeFocused();
  await keineBefunde(page);

  // Pfeil rechts öffnet die Gruppe daneben, der Fokus steht auf ihrem ersten Platzhalter
  await page.keyboard.press("ArrowRight");
  const beleg = page.getByRole("menu", { name: "Beleg", exact: true });
  await expect(beleg.getByRole("menuitem").first()).toBeFocused();
  await expect(beleg.getByRole("menuitem", { name: /^\{art\}/ })).toContainText("Rechnung");
  await expect(beleg.getByRole("menuitem", { name: /^\{faellig\}/ })).toContainText(/\d{2}\.\d{2}\.\d{4}/);
  await keineBefunde(page);
  // Pfeil links zurück zur Gruppe, Esc schließt und gibt den Fokus an den Knopf
  await page.keyboard.press("ArrowLeft");
  await expect(beleg).toBeHidden();
  await expect(menue.getByRole("menuitem", { name: /^Beleg/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menue).toBeHidden();
  await expect(knopf).toBeFocused();

  // Ein Platzhalter landet an der Stelle, an der die Schreibmarke stand, und sie steht dahinter
  await knopf.click();
  await menue.getByRole("menuitem", { name: /^Beleg/ }).click();
  await beleg.getByRole("menuitem", { name: /^\{faellig\}/ }).click();
  await expect(menue).toBeHidden();
  await expect(feld).toHaveValue("Bitte {faellig} zahlen.");
  await expect(feld).toBeFocused();
  expect(await markeSteht(feld)).toBe("Bitte {faellig}".length);
});

test("„{“ öffnet die Liste an der Schreibmarke: Tippen filtert, Pfeile wählen, Enter und Tab setzen ein, Esc lässt den Text", async ({ page }) => {
  const feld = await fusstext(page, "Summe");
  await feld.press("End");
  await feld.pressSequentially(" {be");

  const liste = page.getByRole("listbox", { name: "Platzhalter" });
  await expect(liste).toBeVisible();
  await expect(feld).toHaveAttribute("aria-autocomplete", "list");
  await expect(feld).toHaveAttribute("aria-controls", (await liste.getAttribute("id")) ?? "");
  const erste = liste.getByRole("option").first();
  await expect(erste).toContainText("{betrag}");
  // Die Gruppe steht dabei, der aktive Treffer über aria-activedescendant, die Zahl der Treffer als Ansage
  await expect(erste).toContainText("Beleg");
  await expect(feld).toHaveAttribute("aria-activedescendant", (await erste.getAttribute("id")) ?? "");
  await expect(page.locator(".placeholder-field [aria-live]").filter({ hasText: /^\d+ Platzhalter$/ })).toHaveCount(1);
  await keineBefunde(page);

  await feld.press("ArrowDown");
  await feld.press("ArrowUp");
  await feld.press("Enter");
  await expect(liste).toBeHidden();
  await expect(feld).toHaveValue("Summe {betrag}");
  await expect(feld).not.toHaveAttribute("aria-activedescendant");

  // Esc schließt die Liste und lässt das Getippte samt Klammer stehen; weiteres Tippen öffnet sie nicht wieder
  await feld.pressSequentially(" {");
  await expect(liste).toBeVisible();
  await feld.press("Escape");
  await expect(liste).toBeHidden();
  await expect(feld).toHaveValue("Summe {betrag} {");
  await feld.pressSequentially("x");
  await expect(liste).toBeHidden();

  // Tab setzt ein und bleibt im Feld
  await feld.press("Backspace");
  await feld.press("Backspace");
  await feld.pressSequentially("{num");
  await expect(liste.getByRole("option").first()).toContainText("{nummer}");
  await feld.press("Tab");
  await expect(feld).toHaveValue("Summe {betrag} {nummer}");
  await expect(feld).toBeFocused();

  // Umschalt+Tab geht zurück zum Knopf, ohne etwas einzusetzen
  await feld.pressSequentially(" {nu");
  await expect(liste).toBeVisible();
  await feld.press("Shift+Tab");
  await expect(liste).toBeHidden();
  await expect(feld).toHaveValue("Summe {betrag} {nummer} {nu");
  await expect(page.getByRole("button", { name: KNOPF })).toBeFocused();
});

test("Am Zeichenlimit setzt der Knopf nichts halb ein, sondern sagt, dass der Platzhalter nicht mehr passt", async ({ page }) => {
  const feld = await fusstext(page, "x".repeat(1995));
  await feld.focus();
  await page.getByRole("button", { name: KNOPF }).click();
  const menue = page.getByRole("menu", { name: KNOPF });
  await menue.getByRole("menuitem", { name: /^Beleg/ }).click();
  await page
    .getByRole("menu", { name: "Beleg", exact: true })
    .getByRole("menuitem", { name: /^\{nummer\}/ })
    .click();
  await expect(feld).toHaveValue("x".repeat(1995));
  await expect(page.getByText("{nummer} passt nicht mehr, das Feld hat höchstens 2000 Zeichen.")).toBeVisible();
  await feld.press("Backspace");
  await expect(page.getByText(/passt nicht mehr/)).toHaveCount(0);
});

test("Knapp über der Handy-Breite bleibt jedes Menü im Fenster, notfalls mit Ebenenwechsel", async ({ page }) => {
  for (const width of [660, 700, 760]) {
    await page.setViewportSize({ width, height: 900 });
    await fusstext(page, "Rechnung ");
    await page.getByRole("button", { name: KNOPF }).click();
    await page
      .getByRole("menu", { name: KNOPF })
      .getByRole("menuitem", { name: /^Beleg/ })
      .click();
    await expect(page.getByRole("menuitem", { name: /^\{nummer\}/ })).toBeVisible();
    const menues = await page.getByRole("menu").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    for (const box of menues) {
      expect(box.left, `links bei ${width} px`).toBeGreaterThanOrEqual(0);
      expect(box.right, `rechts bei ${width} px`).toBeLessThanOrEqual(width);
    }
  }
});

test("Passt das Untermenü nicht ins Fenster, steht der Fokus nach Pfeil rechts auf dem ersten Platzhalter der Ebene", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await fusstext(page, "Rechnung ");
  await page.getByRole("button", { name: KNOPF }).click();
  const menue = page.getByRole("menu", { name: KNOPF });
  await expect(menue.getByRole("menuitem", { name: /^Beleg/ })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(menue.getByRole("menuitem").first()).toContainText("Zurück");
  await expect(menue.getByRole("menuitem").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menue.getByRole("menuitem").nth(2)).toBeFocused();
});

test("Ändert sich die Fenstergröße, geht der Fokus aus der Gruppe auf ihren Eintrag, und Esc schließt weiter", async ({ page }) => {
  await fusstext(page, "Rechnung ");
  await page.getByRole("button", { name: KNOPF }).click();
  const menue = page.getByRole("menu", { name: KNOPF });
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menu", { name: "Beleg", exact: true }).getByRole("menuitem").first()).toBeFocused();
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect(menue.getByRole("menuitem", { name: /^Beleg/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menue).toBeHidden();
  await expect(page.getByRole("button", { name: KNOPF })).toBeFocused();
});

test("Ein Platzhalter, den das Feld nicht kennt, steht als Hinweis unter dem Feld, ohne das Speichern zu sperren", async ({ page }) => {
  const feld = await fusstext(page, "Danke, {foo} und {nummer}");
  await expect(page.getByText("{foo} kennt Haben hier nicht und lässt ihn als Text stehen.")).toBeVisible();
  await expect(feld).not.toHaveAttribute("aria-invalid", "true");
  await feld.fill("Danke, {nummer}");
  await expect(page.getByText(/kennt Haben hier nicht/)).toHaveCount(0);
});

test("Handy: Das Menü wechselt die Ebene, mit „Zurück“ als erstem Punkt, und bleibt im Fenster", async ({ page }) => {
  await page.setViewportSize(HANDY);
  const feld = await fusstext(page, "Rechnung ");
  await page.getByRole("button", { name: KNOPF }).click();
  const menue = page.getByRole("menu", { name: KNOPF });
  await menue.getByRole("menuitem", { name: /^Beleg/ }).click();
  const zurueck = menue.getByRole("menuitem", { name: /^Zurück/ });
  await expect(zurueck).toBeVisible();
  await expect(page.getByRole("menu", { name: "Beleg", exact: true })).toHaveCount(0);
  const lage = await menue.evaluate((el) => ({ ...el.getBoundingClientRect().toJSON(), breite: window.innerWidth, hoehe: window.innerHeight }));
  expect(lage.left).toBeGreaterThanOrEqual(0);
  expect(lage.right).toBeLessThanOrEqual(lage.breite);
  expect(lage.bottom).toBeLessThanOrEqual(lage.hoehe);
  await keineBefunde(page);

  await zurueck.click();
  await expect(menue.getByRole("menuitem", { name: /^Beleg/ })).toBeFocused();
  await menue.getByRole("menuitem", { name: /^Beleg/ }).click();
  await menue.getByRole("menuitem", { name: /^\{nummer\}/ }).click();
  await expect(feld).toHaveValue("Rechnung {nummer}");
});

test("Dauerbeleg: Vertragsnummer und Notiz mit Knopf und Liste nach „{“, Werte zum ersten Termin, Hinweis auf Unbekanntes", async ({ page }) => {
  await gehe(page, "/dauerbelege/neu");
  await page.getByLabel("Erster Beleg am").fill("15.01.2027");
  const nummer = page.getByRole("combobox", { name: "Vertrags- oder Kundennummer (optional)" });
  await nummer.fill("M-4711 ");

  // Eine Gruppe: Das Menü zeigt die Platzhalter direkt, mit ihrem Wert am ersten Termin
  const knopf = page.getByRole("button", { name: "Platzhalter für Vertrags- oder Kundennummer (optional)" });
  await knopf.click();
  const menue = page.getByRole("menu", { name: "Platzhalter für Vertrags- oder Kundennummer (optional)" });
  await expect(menue.getByRole("menuitem")).toHaveText([/^\{monat\}.*Januar/, /^\{jahr\}.*2027/, /^\{quartal\}.*Q1/, /^\{zeitraum\}.*Januar 2027/]);
  await keineBefunde(page);
  await menue.getByRole("menuitem", { name: /^\{monat\}/ }).click();
  await expect(nummer).toHaveValue("M-4711 {monat}");
  await expect(nummer).toBeFocused();

  // „{“ in der Notiz öffnet die Liste; Enter setzt ein und schließt die Klammer
  const notiz = page.getByRole("textbox", { name: "Notiz an jedem Beleg (optional)" });
  await notiz.pressSequentially("Miete {zei");
  const liste = page.getByRole("listbox", { name: "Platzhalter" });
  await expect(liste.getByRole("option").first()).toContainText("{zeitraum}");
  await keineBefunde(page);
  await page.keyboard.press("Enter");
  await expect(notiz).toHaveValue("Miete {zeitraum}");

  // Ein ungültiges Datum lässt den letzten Termin im Formular stehen; das Menü zeigt dann keine Werte, bis es stimmt
  await page.getByLabel("Erster Beleg am").fill("29.02.2027");
  await page.getByLabel("Erster Beleg am").blur();
  await knopf.click();
  await expect(menue.getByRole("menuitem", { name: /^\{monat\}/ })).not.toContainText("Januar");
  await page.keyboard.press("Escape");

  // Unbekanntes sperrt das Speichern nicht, der Hinweis nennt es
  await nummer.fill("M-4711 {woche}");
  await expect(page.getByText("{woche} kennt Haben hier nicht und lässt ihn als Text stehen.")).toBeVisible();
  await expect(nummer).not.toHaveAttribute("aria-invalid", "true");
});
