import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { type Kontakt, kontaktAnlegen, ueberSchnellsuche } from "./einrichtung.ts";
import { fokusAuf, gehe } from "./warten.ts";

/*
 * Notizen am Kontakt (#2378, docs/kontakte.md): schreiben, über die Schnellsuche wiederfinden, ändern und löschen. Ein eigener
 * Kontakt, am Ende archiviert, weil die übrigen Tests von „mit-daten“ parallel mit den Kunden aus dem Grundbestand rechnen.
 */

test.use({ storageState: SESSION });

const KUNDE: Kontakt = { name: "ZZZ Notizen Handel GmbH", street: "Bahnhofstraße 7", zip: "89073", city: "Ulm" };

test("Notiz schreiben, über die Schnellsuche finden, ändern und löschen", async ({ page }) => {
  await kontaktAnlegen(page, KUNDE);
  const kopf = page.locator("summary", { has: page.locator("#notizen") });
  await expect(kopf).toContainText("Noch keine Notiz");
  await kopf.click();
  const feld = page.getByRole("textbox", { name: "Neue Notiz" });

  // Leer: Meldung am Feld statt einer leeren Notiz
  await page.getByRole("button", { name: "Notiz speichern" }).click();
  await expect(page.getByText("Neue Notiz fehlt.")).toBeVisible();
  await expect(feld).toBeFocused();

  await feld.fill("Rahmenvertrag bis Quittenernte\nRuft Montag zurück");
  // Während des Speicherns ist auch das Feld gesperrt, sonst ginge verloren, was man dabei weitertippt
  const weiter = Promise.withResolvers<void>();
  await page.route(/_serverFn/, async (route) => {
    if (route.request().method() === "POST") await weiter.promise;
    await route.fallback();
  });
  await page.getByRole("button", { name: "Notiz speichern" }).click();
  await expect(feld).toBeDisabled();
  weiter.resolve();
  await expect(page.getByText("Notiz gespeichert.")).toBeFocused();
  await expect(feld).toHaveValue("");
  await expect(kopf).toContainText("1 Notiz, zuletzt");
  // Der Text einer Notiz steht nie in der Adresse
  expect(new URL(page.url()).search).toBe("");

  // Kontaktliste und Schnellsuche finden den Text; der Treffer nennt die Notiz als Fundstelle und öffnet den Abschnitt
  await gehe(page, "/kontakte");
  await page.getByRole("searchbox", { name: "Kontakte durchsuchen" }).fill("quittenernte");
  await expect(page.getByRole("region", { name: "Kontaktliste" }).getByRole("link", { name: /ZZZ Notizen Handel GmbH/ })).toBeVisible();
  await ueberSchnellsuche(page, "quittenernte", /ZZZ Notizen Handel GmbH/);
  await expect(page.getByText("Rahmenvertrag bis Quittenernte")).toBeVisible();
  // Noch einmal derselbe Treffer, inzwischen zugeklappt
  await kopf.click();
  await expect(page.getByText("Rahmenvertrag bis Quittenernte")).toBeHidden();
  await ueberSchnellsuche(page, "quittenernte", /ZZZ Notizen Handel GmbH/);
  await expect(page.getByText("Rahmenvertrag bis Quittenernte")).toBeVisible();

  // Scheitert das Löschen, steht der Grund an der Notiz: Aus „Alle n Notizen“ läge eine Meldung oben auf der Seite hinter dem Dialog
  const zeile = page.locator(".history-row", { hasText: "Rahmenvertrag" });
  const loeschen = page.getByRole("dialog", { name: "Notiz löschen?" }).getByRole("button", { name: "Löschen" });
  await page.route(/_serverFn/, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await page.getByRole("button", { name: /^Notiz vom .* löschen$/ }).click();
  await loeschen.click();
  await expect(zeile.getByRole("alert")).toBeVisible();
  await page.unroute(/_serverFn/);

  await page.getByRole("button", { name: /^Notiz vom .* ändern$/ }).click();
  const dialog = page.getByRole("dialog", { name: "Notiz ändern" });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await fokusAuf(page, page.getByRole("button", { name: /^Notiz vom .* ändern$/ }));
  await page.getByRole("button", { name: /^Notiz vom .* ändern$/ }).click();
  await dialog.getByRole("textbox", { name: "Notiz" }).fill("Rahmenvertrag verlängert");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Notiz vom .* ändern$/ })).toBeFocused();
  await expect(page.getByText("Rahmenvertrag verlängert")).toBeVisible();
  // Der alte Fehler sähe sonst aus, als wäre das Ändern gescheitert
  await expect(zeile.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/ · geändert /)).toBeVisible();

  await page.getByRole("button", { name: /^Notiz vom .* löschen$/ }).click();
  await loeschen.click();
  await expect(page.getByText("Notiz gelöscht.")).toBeFocused();
  await expect(kopf).toContainText("Noch keine Notiz");

  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});
