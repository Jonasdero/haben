import { expect, test } from "@playwright/test";
import { currentYear, SESSION, YEAR } from "./daten.ts";
import { gehe } from "./warten.ts";
import { optionList } from "./pick-option.ts";

/*
 * Anzeige nach Rechtsform im Einzelunternehmen aus dem Grundbestand: nichts, was es nur in GmbH und UG gibt (docs/einrichtung.md,
 * Abschnitt Rechtsform). Das Gegenstück für die GmbH steht in gmbh-abschluss.spec.ts.
 */

test.use({ storageState: SESSION });

test("Einzelunternehmen: Lohn ohne Gesellschafter-Geschäftsführer, Journal ohne Herkunft aus GmbH und UG", async ({ page }) => {
  // Einen Gesellschafter-Geschäftsführer gibt es nur in einer Kapitalgesellschaft; der Lohn des Inhabers ist eine Entnahme
  await gehe(page, "/lohn/mitarbeiter/neu");
  const art = page.getByLabel("Art der Beschäftigung");
  await expect(art.getByRole("option")).toHaveText(["Minijob (geringfügig entlohnt)"]);
  await expect(art).toHaveValue("minijob");
  await expect(page.getByLabel("Statusfeststellung (§ 7a SGB IV)")).toHaveCount(0);

  // Eröffnung und Ausschüttung entstehen nur in GmbH und UG; die Auswahl der Herkunft bietet nur, was im Monat vorkommt (#1974)
  await gehe(page, "/buchungen");
  const herkunft = page.getByRole("search", { name: "Buchungen filtern" }).getByLabel("Herkunft").locator("option");
  for (const option of await herkunft.allInnerTexts()) expect(option).not.toMatch(/· 0$/);
  for (const text of [/^Eröffnung/, /^Ausschüttung/]) await expect(herkunft.filter({ hasText: text })).toHaveCount(0);
});

test("Einzelunternehmen: was nur ein Einzelunternehmen hat, bleibt sichtbar", async ({ page }) => {
  await gehe(page, "/finanzamt");
  await expect(page.getByRole("radio", { name: "Vorauszahlungen herabsetzen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: `Einkommensteuer-Vorauszahlungen ${currentYear()}` })).toBeVisible();
  // Ohne Steuerprognose (#2739): Gewinn bis heute, Hochrechnung und Vorjahr als Grundlage für die Begründung
  await expect(page.getByRole("rowheader", { name: `Hochgerechnet auf ${currentYear()}` })).toBeVisible();

  await gehe(page, `/jahreserklaerung/${YEAR}`);
  await expect(page.getByRole("heading", { name: "Für die Einkommensteuer" })).toBeVisible();

  await gehe(page, `/auswertungen?jahr=${YEAR}`);
  await expect(page.getByRole("link", { name: "EÜR als CSV" })).toBeVisible();
  await expect(page.getByRole("heading", { name: `Einnahmen-Überschuss-Rechnung ${YEAR}` })).toBeVisible();
  // Der Gewinn ist nicht netto minus netto: Die Karte nennt die Bruttosummen, aus denen er sich ergibt (in der GmbH steht dort etwas anderes, gmbh-abschluss.spec.ts)
  await expect(page.getByText(/Brutto: .+ Einnahmen minus .+ Ausgaben \(EÜR\)/)).toBeVisible();

  await gehe(page, "/dauerbelege/neu");
  const bezahlung = page.getByRole("combobox", { name: "Bezahlung", exact: true });
  await bezahlung.click();
  await expect((await optionList(bezahlung)).getByRole("option", { name: "Privat bezahlt (Privateinlage)" })).toHaveCount(1);
  await bezahlung.press("Escape");

  await gehe(page, "/einstellungen?bereich=persoenlich");
  await expect(page.getByRole("heading", { name: "Steuerpflichtige Person" })).toBeVisible();
});
