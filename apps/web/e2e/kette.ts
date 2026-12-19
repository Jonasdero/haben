import { expect, type Page } from "@playwright/test";
import { gehe } from "./warten.ts";

/**
 * „Kette prüfen“ unter Einstellungen → Betrieb meldet Kette, Siegel und Sperren unverändert: am Ende eines Abschnitts,
 * damit das, was er bucht und ändert, die Audit-Kette nicht bricht
 */
export async function ketteUnveraendert(page: Page): Promise<void> {
  await gehe(page, "/einstellungen?bereich=betrieb");
  const card = page.getByRole("region", { name: "Änderungsprotokoll prüfen" });
  await card.getByRole("button", { name: "Kette prüfen", exact: true }).click();
  await expect(card.getByRole("status")).toContainText("Kette, Siegel und Sperren sind unverändert");
}
