import { expect, type Locator, type Page } from "@playwright/test";
import { aufgeklappt } from "./warten.ts";

/** Klappt `abschnitt` auf, bis `ziel` zu sehen ist; nochmal, falls die Hydrierung einen frühen Klick verschluckt */
async function aufklappen(abschnitt: Locator, ziel: Locator): Promise<Locator> {
  await expect(async () => {
    if (!(await ziel.isVisible())) await abschnitt.locator(":scope > details > summary").click();
    await expect(ziel).toBeVisible({ timeout: 1_000 });
  }).toPass();
  // Sichtbar ist das Formular schon beim Aufgleiten; seine Knöpfe unten erst danach
  await aufgeklappt(abschnitt.locator(":scope > details"));
  return ziel;
}

/**
 * Die E2E-Läufe haben kein ERiC, die Sendekarte steht deshalb zugeklappt als „Über ERiC senden“ (#2114). Klappt den
 * Abschnitt in `bereich` auf und gibt das Formular mit dem Titel `titel` zurück.
 */
export function ericSenden(bereich: Page | Locator, titel: string): Promise<Locator> {
  // Genau der Abschnitt, in dem dieses Formular steht: Die Fristen der Voranmeldung sind selbst ein Abschnitt und tragen
  // die Dauerfristverlängerung mit ihrem eigenen „Über ERiC senden“
  const abschnitt = bereich.locator(`section.form-section-zu:has(> details > .form-section-inhalt > form[aria-label=${JSON.stringify(titel)}])`);
  return aufklappen(abschnitt, bereich.getByRole("form", { name: titel, exact: true }));
}

/** Klappt auf der Jahreserklärung „Schon anders abgegeben?“ bei beiden Erklärungen auf, damit jeder „Abgabe vermerken“ zu sehen ist */
export async function vermerkeAufklappen(page: Page, jahr: number): Promise<void> {
  for (const art of ["ust", "euer"] as const) await vermerkKarte(page, art, jahr);
}

/**
 * Auf der Jahreserklärung steht „Außerhalb von Haben abgegeben“ zugeklappt unter „Schon anders abgegeben?“ (#2114), bei GmbH
 * und UG auch für Körperschaft- und Gewerbesteuer (#2174). Klappt ihn für `art` auf und gibt die Karte zurück; ist die
 * Erklärung schon vermerkt, steht die Karte ohne Abschnitt da.
 */
export async function vermerkKarte(page: Page, art: "ust" | "euer" | "kst" | "gewst", jahr: number): Promise<Locator> {
  const titel = {
    ust: "Umsatzsteuererklärung",
    euer: "Anlage EÜR",
    kst: "Körperschaftsteuererklärung",
    gewst: "Gewerbesteuererklärung",
  }[art];
  const karte = page.getByRole("region", { name: `Abgabe außerhalb von Haben: ${titel} ${jahr}`, exact: true });
  const abschnitt = page.locator(`section:has(> details > summary > #jahr-${art}-vermerk)`);
  if ((await abschnitt.count()) === 0) return karte;
  return aufklappen(abschnitt, karte);
}
