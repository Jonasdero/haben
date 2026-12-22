import { TAX_TREATMENTS } from "@haben/core";
import { expect, type Page, test } from "@playwright/test";
import { currentYear } from "./daten.ts";
import { bestaetigen, CUSTOMERS, durchlaufSeite, einrichten, enterFreeText, kontaktAnlegen, kundeWaehlen, weitereAngabenOeffnen } from "./einrichtung.ts";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { pickOption } from "./pick-option.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/**
 * Eigener Durchlauf zu #2938: Die Firma war regelbesteuert und ist jetzt Kleinunternehmer, für das ganze laufende Jahr.
 * Eine Rechnung über eine Leistung im Dezember des Vorjahres geht mit Umsatzsteuer (Abschn. 19.7 Abs. 5 UStAE), § 19 ist
 * dafür gesperrt. Kleinunternehmer einschalten geht nur, solange im Jahr nichts gebucht ist, deshalb eine eigene Firma. Der Wechsel
 * gilt ab dem 1. Januar des Kalenderjahres von heute, deshalb `currentYear()` statt `YEAR` (das in den ersten Wochen das Vorjahr ist).
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test.afterAll(async () => {
  try {
    expect(pageErrors).toEqual([]);
  } finally {
    await page?.context().close();
  }
});

const KUNDE = `${CUSTOMERS[0]!.name} · ${CUSTOMERS[0]!.city}`;
const KU = TAX_TREATMENTS.kleinunternehmer.label;
const REGULAER = TAX_TREATMENTS.regulaer.label;
const BAU = TAX_TREATMENTS.bauleistung_13b;
const VORGABE_GILT_NICHT = /gilt nicht, weil du die Kleinunternehmerregelung nutzt/;

/** Rechnungseditor mit Kunde und Leistungszeitraum, die Umsatzsteuer aufgeklappt (#355) */
async function editorMitLeistung(von: string, bis: string): Promise<void> {
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, KUNDE);
  await page.getByLabel("Leistung von").fill(von);
  await page.getByLabel("Leistung bis").fill(bis);
  await editorAbschnittOeffnen(page, "Steuer und Währung");
}

test("regelbesteuert eingerichtet, dann Kleinunternehmer", async () => {
  await einrichten(page);
  await kontaktAnlegen(page, CUSTOMERS[0]!);
  // Vorgabe aus der Zeit vor dem Wechsel (#3502)
  await weitereAngabenOeffnen(page);
  const kontakt = page.getByRole("form", { name: "Kontakt" });
  await pickOption(kontakt.getByRole("combobox", { name: "Umsatzsteuer", exact: true }), BAU.label);
  await kontakt.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Gespeichert.")).toBeVisible();
  await gehe(page, "/einstellungen?bereich=firma");
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Kleinunternehmer nach § 19 UStG").check();
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
});

test("Rechnung über eine Leistung vor dem Wechsel: § 19 gesperrt, Regulär mit Hinweis wählbar und festschreibbar", async () => {
  await editorMitLeistung(`${currentYear() - 1}-12-01`, `${currentYear() - 1}-12-15`);
  // Auch hier nimmt der Entwurf die Vorgabe des Kunden nicht (#3502)
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveAccessibleDescription(VORGABE_GILT_NICHT);
  await enterFreeText(bezeichnungFeld(page, 1), "Beratung Dezember");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("1.500,00");
  const feld = page.getByLabel("Umsatzsteuer", { exact: true });
  await feld.click();
  const ku = page.getByRole("option", { name: KU });
  await expect(ku).toHaveAttribute("aria-disabled", "true");
  await expect(ku).toHaveAccessibleDescription(/vor deinem Wechsel zum Kleinunternehmer/);
  await expect(page.getByRole("option", { name: REGULAER })).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await pickOption(feld, REGULAER);
  await expect(feld).toHaveAccessibleDescription(/Abschn\. 19\.7 Abs\. 5 UStAE/);
  await pickOption(page.getByRole("combobox", { name: "Steuersatz Position 1", exact: true }), "19 %");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("1.785,00 €").first()).toBeVisible();
});

test("Rechnung über eine Leistung im Jahr des Wechsels: Regulär gesperrt, § 19 wie gewohnt", async () => {
  await editorMitLeistung(`${currentYear()}-01-01`, `${currentYear()}-01-02`);
  await page.getByLabel("Umsatzsteuer", { exact: true }).click();
  const regulaer = page.getByRole("option", { name: REGULAER });
  await expect(regulaer).toHaveAttribute("aria-disabled", "true");
  await expect(regulaer).toHaveAccessibleDescription(/Als Kleinunternehmer/);
  await expect(page.getByRole("option", { name: KU })).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
});

test("Vorgabe am Kunden passt nach dem Wechsel nicht mehr: am Kontakt gekennzeichnet, die Rechnung nimmt § 19 mit Hinweis (#3502)", async () => {
  await gehe(page, "/kontakte");
  await page
    .getByRole("link", { name: new RegExp(CUSTOMERS[0]!.name) })
    .first()
    .click();
  await weitereAngabenOeffnen(page);
  const vorgabe = page.getByRole("form", { name: "Kontakt" }).getByRole("combobox", { name: "Umsatzsteuer", exact: true });
  await expect(vorgabe).toContainText(`(gilt nicht) ${BAU.kurz}`);
  await expect(vorgabe).toHaveAccessibleDescription(VORGABE_GILT_NICHT);

  await editorMitLeistung(`${currentYear()}-01-01`, `${currentYear()}-01-02`);
  await expect(page.getByLabel("Umsatzsteuer", { exact: true })).toContainText(TAX_TREATMENTS.kleinunternehmer.kurz);
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveAccessibleDescription(VORGABE_GILT_NICHT);
});
