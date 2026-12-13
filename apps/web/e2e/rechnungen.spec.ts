import { expect, type Page, test } from "@playwright/test";
import { CUSTOMERS, durchlaufSeite, einrichten, INVOICES, kontaktAnlegen, kundeWaehlen, rechnungFestschreiben } from "./einrichtung.ts";

import { abzugSichern } from "./abzug.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { optionList, pickOption } from "./pick-option.ts";
import { gehe, warteAufHydrierung } from "./warten.ts";

/**
 * Rechnungen, Angebote und Kasse in eigener, leerer Datenbank (Projekt „rechnungen“, e2e/durchlaeufe.ts), parallel zu
 * app.spec.ts. Hier nur dieselbe Einrichtung, dieselben drei Kunden und eine festgeschriebene Rechnung wie in app.spec.ts;
 * der Abzug danach (e2e/abzug.ts) ist der Anfang der Abschnitte rechnungen-*.spec.ts, die parallel mit je eigenem Server
 * laufen (ABZUG_AUS in e2e/durchlaeufe.ts).
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
});

test.afterAll(async () => {
  await page.context().close();
});

const _go = (path: string) => gehe(page, path);

test("Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung", async () => {
  await einrichten(page);
  for (const kunde of CUSTOMERS) await kontaktAnlegen(page, kunde);
  // „Rechnung per E-Mail“ verschickt die erste festgeschriebene Rechnung der Liste
  await rechnungFestschreiben(page, INVOICES[0]!);
});

test("Rechnungen nach Zeitraum, Status und Suche eingrenzen und alle Filter zurücksetzen", async () => {
  await _go("/rechnungen");
  const filter = page.getByRole("search", { name: "Rechnungen filtern" });
  const datum = INVOICES[0]!.date;
  const dialog = page.getByRole("dialog", { name: "Zeitraum wählen" });
  await filter.getByRole("button", { name: "Zeitraum wählen" }).click();
  await dialog.getByLabel("Von").fill(datum);
  await dialog.getByLabel("Bis").fill(datum);
  await dialog.getByRole("button", { name: "Anzeigen" }).click();
  await expect(page).toHaveURL(new RegExp(`von=${datum}&bis=${datum}`));
  await filter.getByRole("link", { name: "Überfällig · 1" }).click();
  await filter.getByRole("searchbox").fill("Nordwerk");
  await expect(page).toHaveURL(/suche=Nordwerk/);
  await page.reload();
  await expect(filter.getByRole("searchbox")).toHaveValue("Nordwerk");
  await expect(filter.getByRole("link", { name: "Überfällig · 1" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Rechnungsliste" })).toContainText("Nordwerk");
  await filter.getByRole("link", { name: "Erledigt" }).click();
  await expect(filter.getByRole("status")).toHaveText("0 von 1 Rechnung");
  await expect(page.getByText(/Keine Rechnung.*Nordwerk.*Zeitraum.*Erledigt/)).toBeVisible();
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(page).toHaveURL(/\/rechnungen$/);
  await expect(filter.getByRole("status")).toHaveText("1 Rechnung");
  await page.goBack();
  await expect(filter.getByRole("link", { name: "Erledigt" })).toHaveAttribute("aria-current", "page");
  await expect(filter.getByRole("status")).toHaveText("0 von 1 Rechnung");
});

test("Beim Statuswechsel zählt die Suche aus der Adresse, auch während der Eingabe", async () => {
  await _go("/rechnungen?suche=Nordwerk");
  const filter = page.getByRole("search", { name: "Rechnungen filtern" });
  const jetzt = Date.now();
  await page.clock.install({ time: jetzt });
  await page.clock.pauseAt(jetzt + 1000);
  try {
    await filter.getByRole("searchbox").fill("Noch nicht übernommen");
    await expect(filter.getByRole("link", { name: "Alle", exact: true })).toHaveAttribute("aria-current", "page");
    await filter.getByRole("link", { name: "Offen", exact: true }).click();
    await expect(filter.getByRole("searchbox")).toHaveValue("Nordwerk");
  } finally {
    await page.clock.resume();
  }
});

test("Der Rücksetzlink der Rechnungssuche leert nur den gewählten Tab", async () => {
  await _go("/rechnungen?suche=UnbekannterKunde");
  const suche = page.getByLabel("Rechnungen durchsuchen");
  const zaehler = page.getByRole("search", { name: "Rechnungen filtern" }).getByRole("status");
  const reset = page.getByRole("link", { name: "Filter zurücksetzen" });
  await expect(zaehler).toHaveText("0 von 1 Rechnung");

  const neuerTab = page.context().waitForEvent("page");
  await reset.click({ modifiers: ["ControlOrMeta"] });
  const ziel = await neuerTab;
  await expect(ziel).toHaveURL(/\/rechnungen$/);
  await expect(ziel.getByLabel("Rechnungen durchsuchen")).toHaveValue("");
  await ziel.close();
  await expect(suche).toHaveValue("UnbekannterKunde");
  await expect(page).toHaveURL(/\?suche=UnbekannterKunde$/);

  await reset.click();
  await expect(zaehler).toHaveText("1 Rechnung");
  await expect(suche).toHaveValue("");
  await expect(page).toHaveURL(/\/rechnungen$/);
  await page.goBack();
  await expect(suche).toHaveValue("UnbekannterKunde");
  await expect(zaehler).toHaveText("0 von 1 Rechnung");
});

test("Mahnung bietet in Einleitung und Schluss nur den Ansprechpartner an", async () => {
  await _go("/rechnungen/mahnwesen");
  await page.getByRole("link", { name: "Zahlungserinnerung", exact: true }).click();
  for (const feld of ["Einleitung", "Schluss"]) {
    const text = page.getByRole("textbox", { name: feld, exact: true });
    await text.fill("Hallo ");
    await page.getByRole("button", { name: `Platzhalter für ${feld}` }).click();
    const eintrag = page.getByRole("menuitem");
    await expect(eintrag).toHaveCount(1);
    await expect(eintrag).toContainText("{ansprechpartner}");
    await expect(eintrag).toContainText("Ansprechpartner beim Kunden");
    await eintrag.click();
    await expect(text).toHaveValue("Hallo {ansprechpartner}");
  }
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});

test("Abzug für die Abschnitte sichern", async () => {
  await abzugSichern("rechnungen", page.context());
});

test("Freie Intervalle eingeben, in der Vorschau prüfen und nach dem Speichern wieder öffnen", async () => {
  const search = "Wartungsvertrag E2E";
  const name = `${search} ${"Nordwerk".repeat(10)}`;
  await _go("/rechnungen/wiederkehrend/neu");
  await page.getByLabel("Name der Vorlage", { exact: true }).fill(name);
  await kundeWaehlen(page, INVOICES[0]!.customer);
  await page.getByLabel("Nächste Rechnung am").fill("2027-05-31");
  await bezeichnungFeld(page, 1).fill("Wartung {zeitraum}");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro").fill("450,00");
  const interval = page.getByLabel("Intervall", { exact: true });
  const preview = page.getByRole("region", { name: "Vorschau" });
  await interval.click();
  await expect((await optionList(interval)).getByRole("option")).toHaveCount(10);
  await page.keyboard.press("Escape");
  await pickOption(interval, "alle … Monate");

  const months = page.getByRole("spinbutton", { name: "Abstand in Monaten" });
  await expect(months).toHaveAccessibleDescription("Ganze Zahl ab 1.");
  await months.fill("2.5");
  await expect(months).toHaveAttribute("aria-invalid", "true");
  await expect(preview).toBeHidden();
  await months.clear();
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await expect(months).toBeFocused();
  await expect(months).toHaveAccessibleDescription("Abstand muss eine ganze Zahl ab 1 sein, die in den Kalender passt.");
  await months.fill("4");
  const date = page.getByLabel("Nächste Rechnung am");
  await date.fill("10000-01-01");
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await expect(date).toBeFocused();
  await expect(date).toHaveAccessibleDescription(/zwischen dem 01.01.0001 und dem 31.12.9999/);
  await date.fill("2027-05-31");
  await expect(months).not.toHaveAttribute("aria-invalid", "true");
  await expect(preview).toContainText("01.05.2027 – 31.08.2027");
  await pickOption(page.getByLabel("Leistungszeitraum", { exact: true }), "Bis zum Rechnungsmonat");
  await expect(preview).toContainText("01.02.2027 – 31.05.2027");
  await pickOption(page.getByLabel("Leistungszeitraum", { exact: true }), "Vergangener Zeitraum");
  await expect(preview).toContainText("01.01.2027 – 30.04.2027");
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  await _go("/rechnungen/wiederkehrend");
  const row = page.getByRole("link", { name: new RegExp(name) });
  await expect(row).toContainText("alle 4 Monate");
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 812 });
  expect(await row.evaluate((el) => el.firstElementChild!.scrollWidth <= el.firstElementChild!.clientWidth)).toBe(true);
  await expect(row.getByText("alle 4 Monate", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(row.getByText("alle 4 Monate", { exact: true })).toBeVisible();
  await expect(row.getByText(CUSTOMERS[0]!.name, { exact: true })).toBeHidden();
  await page.setViewportSize(viewport);
  await row.click();
  await expect(months).toHaveValue("4");
  await expect(preview).toContainText("01.01.2027 – 30.04.2027");

  await pickOption(interval, "alle … Jahre");
  const years = page.getByRole("spinbutton", { name: "Abstand in Jahren" });
  await years.fill("3");
  await page.getByLabel("Nächste Rechnung am").fill("2028-02-29");
  await pickOption(page.getByLabel("Leistungszeitraum", { exact: true }), "Kein Leistungszeitraum");
  await expect(preview).toContainText("Am 29.02.2028, netto");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Gespeichert.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(years).toHaveValue("3");

  // Das Kürzel hört erst nach der Hydrierung, der Wert steht schon im HTML vom Server
  await warteAufHydrierung(page);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Befehlspalette" });
  await palette.getByRole("combobox").fill(search);
  await expect(palette.getByText(/alle 3 Jahre/)).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("Solange die Vorlage speichert, lässt sie sich nicht löschen", async () => {
  await _go("/rechnungen/wiederkehrend");
  await page.getByRole("link", { name: /Wartungsvertrag E2E/ }).click();
  await warteAufHydrierung(page);
  // Die Antwort aufs Speichern zurückhalten, bis das Menü geprüft ist
  let freigeben = () => {};
  const freigegeben = new Promise<void>((resolve) => {
    freigeben = resolve;
  });
  await page.route(/\/_serverFn\//, async (route) => {
    if (route.request().method() === "POST") await freigegeben;
    await route.continue();
  });
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.getByRole("button", { name: "Weitere Aktionen" }).click();
  await expect(page.getByRole("menuitem", { name: "Vorlage löschen" })).toBeDisabled();
  await page.keyboard.press("Escape");
  freigeben();
  await expect(page.getByText("Gespeichert.", { exact: true })).toBeVisible();
  await page.unroute(/\/_serverFn\//);
  expect(pageErrors).toEqual([]);
});
