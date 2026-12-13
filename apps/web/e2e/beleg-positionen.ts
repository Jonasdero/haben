import { expect, type Locator, type Page } from "@playwright/test";
import { pickOption } from "./pick-option.ts";

/*
 * Positionen im Belegformular (#1975): je Zeile Kategorie, Beschreibung, Betrag und Satz, benannt über die Nummer der
 * Position („Brutto Position 2 in Euro“). Die Beträge stehen brutto oder netto, umgeschaltet über „Brutto“/„Netto“ im
 * Kopf der Karte; bei § 13b und Erwerb immer netto, dann ohne Umschalter.
 */

export const positionsKarte = (page: Page): Locator => page.locator(".positionen-karte");

export const kategorieFeld = (page: Page, n = 1): Locator => positionsKarte(page).getByLabel(`Kategorie Position ${n}`, { exact: true });

export const bruttoFeld = (page: Page, n = 1, waehrung = "Euro"): Locator =>
  positionsKarte(page).getByLabel(`Brutto Position ${n} in ${waehrung}`, { exact: true });

export const nettoFeld = (page: Page, n = 1, waehrung = "Euro"): Locator =>
  positionsKarte(page).getByLabel(`Netto Position ${n} in ${waehrung}`, { exact: true });

export const beschreibungFeld = (page: Page, n = 1): Locator => positionsKarte(page).getByLabel(`Beschreibung Position ${n}`, { exact: true });

/** Die Beträge netto zeigen, falls umschaltbar */
export async function aufNetto(page: Page): Promise<void> {
  await umschalten(page, "Netto");
}

/** Klickt, bis der Knopf gedrückt ist: Direkt nach dem Laden kann ein Klick vor der Hydrierung verpuffen */
async function umschalten(page: Page, name: "Brutto" | "Netto"): Promise<void> {
  const knopf = positionsKarte(page).getByRole("button", { name, exact: true });
  if ((await knopf.count()) === 0) return;
  await expect(async () => {
    if ((await knopf.getAttribute("aria-pressed")) !== "true") await knopf.click();
    await expect(knopf).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
  }).toPass();
}

/** Netto der Position n eintragen; schaltet die Beträge dafür auf netto */
export async function nettoEintragen(page: Page, text: string, n = 1, waehrung = "Euro"): Promise<void> {
  // Gleich nach dem Laden baut die Seite das Formular noch einmal auf; dann stünden die Beträge wieder brutto
  await expect(async () => {
    await aufNetto(page);
    await nettoFeld(page, n, waehrung).fill(text, { timeout: 2_000 });
    await expect(nettoFeld(page, n, waehrung)).toHaveValue(text, { timeout: 1_000 });
  }).toPass();
}

/** Umsatzsteuer laut Beleg zu einem Satz, etwa „19“ oder „7“; leer folgt sie dem Netto der Positionen */
export const steuerLautBeleg = (page: Page, satz: string): Locator =>
  positionsKarte(page).getByLabel(new RegExp(`^Umsatzsteuer ${satz}\\s%(\\s\\(eigener Satz\\))? laut Beleg$`));

export const gesamtLautBeleg = (page: Page, waehrung = "Euro"): Locator => positionsKarte(page).getByLabel(`Gesamt laut Beleg in ${waehrung}`, { exact: true });

/** Am Handy ist jede Position ein Knopf („Position 2: Telefon …“); er öffnet ein Blatt mit ihren Feldern */
export const positionKnopf = (page: Page, n = 1): Locator => positionsKarte(page).getByRole("button", { name: new RegExp(`^Position ${n}: `) });

export const positionBlatt = (page: Page): Locator => page.getByRole("dialog", { name: /^Position \d+$/ });

/** Am Handy: das Blatt der Position n öffnen */
export async function positionOeffnen(page: Page, n = 1): Promise<void> {
  await positionKnopf(page, n).click();
  await expect(positionBlatt(page)).toBeVisible();
}

/** Am Handy: das Blatt mit „Fertig“ schließen */
export async function blattFertig(page: Page): Promise<void> {
  await positionBlatt(page).getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(positionBlatt(page)).toHaveCount(0);
}

export async function positionHinzufuegen(page: Page): Promise<void> {
  await positionsKarte(page).getByRole("button", { name: "Position hinzufügen" }).click();
}

/** Die Beträge brutto zeigen */
export async function aufBrutto(page: Page): Promise<void> {
  await umschalten(page, "Brutto");
}

/** Spalte „Positionen“ einer Zeile der Summen, etwa /^Netto 19/, /^USt 7/ oder /^Gesamt/ */
export const summenWert = (page: Page, zeile: RegExp): Locator =>
  positionsKarte(page)
    .locator(".summen-tabelle tr")
    .filter({ has: page.locator("th", { hasText: zeile }) })
    .locator("td")
    .first();

/** Satz der Position n */
export const satzFeld = (page: Page, n = 1): Locator => positionsKarte(page).getByRole("combobox", { name: `Satz Position ${n}`, exact: true });

const UMSATZSTEUER = {
  "": "Vom Lieferanten ausgewiesen",
  eu: "§ 13b, EU-Leistung",
  drittland: "§ 13b, Drittland-Leistung",
  bau: "§ 13b, Bauleistung im Inland",
  ig_erwerb: "§ 1a, Erwerb aus der EU",
} as const;

export const umsatzsteuerFeld = (page: Page): Locator => page.getByLabel("Umsatzsteuer", { exact: true });

/** Wer die Umsatzsteuer schuldet, in den Belegdaten: leer der Lieferant, sonst § 13b oder Erwerb */
export async function umsatzsteuerWaehlen(page: Page, wahl: keyof typeof UMSATZSTEUER): Promise<void> {
  await pickOption(umsatzsteuerFeld(page), UMSATZSTEUER[wahl]);
}

export const bezahlungFeld = (page: Page): Locator => page.getByLabel("Bezahlung", { exact: true });

/** Wie der Beleg bezahlt ist; „privat“ heißt je nach Rechtsform anders (ownerLabels) */
export async function bezahlungWaehlen(page: Page, wahl: "bank" | "privat" | "kasse", privat = "Privat bezahlt (Privateinlage)"): Promise<void> {
  await pickOption(bezahlungFeld(page), wahl === "bank" ? "Über das Geschäftskonto" : wahl === "kasse" ? "Bar aus der Kasse" : privat);
}
