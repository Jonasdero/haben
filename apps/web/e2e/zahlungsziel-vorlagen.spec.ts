import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { editorAbschnittKopf, editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { kundeWaehlen } from "./einrichtung.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe } from "./warten.ts";

test.use({ storageState: SESSION });

for (const [pfad, label, speichern] of [
  ["/rechnungen/wiederkehrend/neu", "Zahlungsziel in Tagen", "Vorlage anlegen"],
  ["/dauerbelege/neu", "Fällig Tage nach dem Termin", "Dauerbeleg anlegen"],
] as const) {
  test(`${speichern}: leeres Zahlungsziel meldet einen Feldfehler`, async ({ page }) => {
    await gehe(page, pfad);
    const serie = pfad.startsWith("/rechnungen/wiederkehrend");
    if (serie) {
      // Alles andere ausgefüllt, damit das Zahlungsziel der einzige Fehler ist und den Fokus bekommt
      await page.getByLabel("Name der Vorlage", { exact: true }).fill("Zahlungsziel leer");
      await kundeWaehlen(page);
      await bezeichnungFeld(page, 1).fill("Wartung");
      await page.getByLabel("Einzelpreis netto Position 1 in Euro").fill("100,00");
      // Das Zahlungsziel steht eingeklappt unter „Zahlung“ (#355)
      await editorAbschnittOeffnen(page, "Zahlung");
    }
    const feld = page.getByLabel(label, { exact: true });
    await feld.fill("");
    // Wieder zugeklappt: Speichern klappt den Abschnitt mit dem Fehler auf, der Fokus steht im Feld
    if (serie) await editorAbschnittKopf(page, "Zahlung").click();
    await page.getByRole("button", { name: speichern, exact: true }).click();
    await expect(feld).toHaveAttribute("aria-invalid", "true");
    if (serie) await expect(feld).toBeFocused();
    await expect(feld).toHaveAccessibleDescription(/(ganzen? Tagen?|ganze Zahl) von 0 bis 120/i);
    await feld.fill("0");
    await expect(feld).not.toHaveAttribute("aria-invalid", "true");
  });
}
