import { TAX_TREATMENTS } from "@haben/core";
import { expect, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { type Kontakt, kontaktAnlegen, kundeWaehlen, weitereAngabenOeffnen } from "./einrichtung.ts";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { gehe } from "./warten.ts";
import { pickOption } from "./pick-option.ts";

/*
 * Umsatzsteuer als Vorgabe am Kontakt (#2512, docs/rechnungen-umsatzsteuer.md#umsatzsteuer-vom-kunden): an einem eigenen
 * Kunden „Bauleistung“ wählen, der neue Rechnungsentwurf übernimmt sie mit dem Kunden; ein Kunde ohne Vorgabe bringt die aus
 * den Einstellungen zurück, selbst gewählt bleibt sie. Ein eigener Kunde, weil die übrigen Tests von „mit-daten“ parallel mit
 * den Kunden aus „ablauf“ rechnen; am Ende archiviert, damit Listen und Auswahl wie nach „ablauf“ aussehen. Was REST,
 * Vorlagen und Abrechnen übernehmen, prüfen die Unit-Tests.
 */

test.use({ storageState: SESSION });
test.describe.configure({ mode: "serial" });

const BAU = TAX_TREATMENTS.bauleistung_13b.label;
const REGULAER = TAX_TREATMENTS.regulaer.label;
const BAUTRAEGER: Kontakt = { name: "ZZZ Bauträger Umsatzsteuer GmbH", street: "Bahnhofstraße 3", zip: "89073", city: "Ulm" };

async function archivieren(page: Page) {
  await gehe(page, "/kontakte");
  const link = page.getByRole("link", { name: new RegExp(BAUTRAEGER.name) });
  if ((await link.count()) === 0) return;
  await link.first().click();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
}

test("Umsatzsteuer am Kontakt vorgeben, der neue Entwurf übernimmt sie mit dem Kunden", async ({ page }) => {
  await kontaktAnlegen(page, BAUTRAEGER);
  await weitereAngabenOeffnen(page);
  await pickOption(page.getByRole("form", { name: "Kontakt" }).getByRole("combobox", { name: "Umsatzsteuer", exact: true }), BAU);
  // Die Auswahl allein zählt als ungespeicherte Änderung (#2550)
  await page.getByRole("link", { name: "Rechnungen", exact: true }).first().click();
  const rueckfrage = page.getByRole("dialog", { name: "Ohne Speichern verlassen?" });
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).click();
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText(/Gespeichert/)).toBeVisible();

  await gehe(page, "/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  const umsatzsteuer = page.getByRole("combobox", { name: "Umsatzsteuer", exact: true });
  await expect(umsatzsteuer).toContainText(REGULAER);
  await kundeWaehlen(page, `${BAUTRAEGER.name} · ${BAUTRAEGER.city}`);
  await expect(umsatzsteuer).toContainText(BAU);
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(umsatzsteuer).toContainText(REGULAER);

  // Selbst gewählt bleibt sie beim Kundenwechsel
  await pickOption(umsatzsteuer, BAU);
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  await expect(umsatzsteuer).toContainText(BAU);

  await archivieren(page);
});

test.afterAll(async ({ browser }) => {
  // Falls der Test vor dem Archivieren abbrach
  const page = await browser.newPage({ storageState: SESSION });
  await archivieren(page);
  await page.close();
});
