import { expect, test } from "@playwright/test";
import { ANONYMOUS, SESSION } from "./daten.ts";
import { axeVerstoesse, bestaetigen, kundeWaehlen } from "./einrichtung.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe } from "./warten.ts";

/*
 * Rolle „Angebote und Rechnungen“ (#607), mit den Daten aus dem Grundbestand: Der Inhaber lädt ein; der Zugang öffnet Angebote,
 * Rechnungsentwürfe und Zeiteinträge, ohne dass eine Seite etwas Gesperrtes anfragt, und kommt nicht an die Buchhaltung.
 */

test.use({ storageState: SESSION });

const LEITUNG = { name: "Projekt Leitung", email: "projekt@example.com", password: "projekt-passwort-e2e" };

test("Einladung als „Angebote und Rechnungen“: Verkauf ja, Buchhaltung nein", async ({ page: owner, browser }) => {
  test.setTimeout(240_000);
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await owner.getByRole("combobox", { name: "Rolle" }).click();
  await owner.getByRole("option", { name: "Angebote und Rechnungen" }).click();
  await owner.getByLabel("Bezeichnung").fill(LEITUNG.name);
  await sitzungAuffrischen();
  await owner.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  const link = owner.getByRole("textbox", { name: /Einladungslink für/ });
  await expect(link).toHaveValue(/\/einladung\//);
  const url = await link.inputValue();

  const context = await browser.newContext(ANONYMOUS);
  const page = await context.newPage();
  await gehe(page, url);
  await expect(page.getByRole("heading", { name: "Zugang „Angebote und Rechnungen“" })).toBeVisible();
  await page.getByLabel("Name").fill(LEITUNG.name);
  await page.getByLabel("E-Mail").fill(LEITUNG.email);
  await page.getByLabel("Passwort").fill(LEITUNG.password);
  await page.getByRole("button", { name: "Zugang anlegen" }).click();
  await page.getByRole("link", { name: "Später" }).click();
  await page.waitForURL(/\/angebote$/);

  // Jede Antwort mit Fehler wäre eine Seite, die etwas anfragt, was die Rolle nicht darf
  const abgelehnt: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) abgelehnt.push(`${response.status()} ${new URL(response.url()).pathname} auf ${new URL(page.url()).pathname}`);
  });

  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await expect(nav.getByRole("link", { name: "Angebote" }).first()).toBeVisible();
  for (const name of ["Belege", "Bank", "Einstellungen", "Übersicht"]) await expect(nav.getByRole("link", { name }), name).toHaveCount(0);
  expect(await axeVerstoesse(page), "/angebote").toEqual([]);

  // Die Listen
  for (const path of ["/leistungen", "/rechnungen", "/zugang"]) {
    await gehe(page, path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  // Angebot festschreiben ja
  await gehe(page, "/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Vertrieb Testposition");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await page.waitForURL(/\/angebote\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Angenommen" })).toBeVisible();

  // Rechnung: Entwurf speichern ja, festschreiben nein
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Vertrieb Entwurf");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  await expect(page.getByRole("button", { name: "Festschreiben" })).toHaveCount(0);
  await page.getByRole("button", { name: "Speichern" }).first().click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await axeVerstoesse(page), "Rechnungsentwurf").toEqual([]);
  await gehe(page, "/rechnungen");
  await expect(page.getByRole("link", { name: /Entwurf/ }).first()).toBeVisible();
  // Offen, Überfällig und Erledigt blieben für „vertrieb“ immer leer
  await expect(page.getByRole("navigation", { name: "Filter" })).toHaveCount(0);
  // Entwürfe gehören nicht in die ZIP der Liste (#4059)
  await expect(page.getByRole("link", { name: /Als ZIP herunterladen/ })).toHaveCount(0);

  // Die Buchhaltung bleibt zu
  for (const path of ["/belege", "/bank", "/einstellungen", "/kontakte", "/"]) {
    await gehe(page, path);
    await expect(page).toHaveURL(/\/angebote$/);
  }
  expect(abgelehnt).toEqual([]);
  expect((await page.request.get(`/api/export/${new Date().getFullYear()}`)).status()).toBe(403);
  await context.close();
});
