import { expect, type Page } from "@playwright/test";
import { bestaetigen } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/* Ein weiterer Inhaber mit eigenem Konto (#3937): anmelden, einladen, anlegen und wieder entfernen */

export interface Person {
  name: string;
  email: string;
  password: string;
}

/** Füllt die Anmeldung mit Passwort aus und schickt sie ab, ob sie gelingt oder nicht; danach `angemeldet` */
export async function anmelden(page: Page, { email, password }: Omit<Person, "name">): Promise<void> {
  await gehe(page, "/login");
  await page.getByRole("button", { name: "Passwort verwenden" }).click();
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Mit Passwort anmelden" }).click();
}

export const angemeldet = (page: Page) => page.waitForURL((adresse) => !adresse.pathname.startsWith("/login"));

/** Der frisch angemeldete `owner` lädt einen weiteren Inhaber ein; liefert dessen Einladungslink */
export async function inhaberEinladen(owner: Page, name: string): Promise<string> {
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await owner.getByRole("combobox", { name: "Rolle" }).click();
  await owner.getByRole("option", { name: "Inhaber" }).click();
  await expect(owner.getByRole("combobox", { name: "Rolle" })).toHaveAccessibleDescription(/Ein Inhaber hat dieselben Rechte wie du/);
  await owner.getByLabel("Bezeichnung").fill(name);
  await owner.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  // Die Rolle steht am Link, damit niemand versehentlich einen Zugang mit allen Rechten verschickt
  const link = owner.getByRole("textbox", { name: `Einladungslink für „${name}“ · Inhaber` });
  await expect(link).toHaveValue(/\/einladung\//);
  return link.inputValue();
}

/** Legt auf der geöffneten Einladung den Zugang an, ohne Passkey, und endet auf der Übersicht */
export async function zugangAnlegen(page: Page, { name, email, password }: Person): Promise<void> {
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort").fill(password);
  await page.getByRole("button", { name: "Zugang anlegen" }).click();
  await page.getByRole("link", { name: "Später" }).click();
  await page.waitForURL((adresse) => adresse.pathname === "/");
}

/** Wählt im Menü eines Zugangs unter Einstellungen › Sicherheit einen Punkt */
export async function zugangAktion(owner: Page, name: string, punkt: string): Promise<void> {
  await owner.getByRole("button", { name: `Aktionen für ${name}` }).click();
  await owner.getByRole("menuitem", { name: punkt }).click();
}

export async function zugangEntfernen(owner: Page, name: string): Promise<void> {
  await zugangAktion(owner, name, "Entfernen");
  await bestaetigen(owner, "Entfernen");
  await expect(owner.getByRole("button", { name: `Aktionen für ${name}` })).toHaveCount(0);
}
