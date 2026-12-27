import { expect, test } from "@playwright/test";
import { ANONYMOUS, USER } from "./daten.ts";
import { axeVerstoesse, bestaetigen } from "./einrichtung.ts";
import { gehe } from "./warten.ts";
import { angemeldet, anmelden, inhaberEinladen, zugangAktion, zugangAnlegen, zugangEntfernen } from "./zugaenge.ts";

/*
 * Mehrere Inhaber ohne Single Sign-on (#3937), mit den Daten aus dem Grundbestand: Der erste lädt einen zweiten ein, der
 * dieselben Rechte hat, sperrt ihn, gibt ihn frei und entfernt ihn. Umgekehrt ginge es genauso, beendete hier aber die
 * Sitzung, mit der die übrigen Tests arbeiten; das prüft mehrere-inhaber.test.ts. Zugänge von Inhabern ändert nur, wer
 * sich gerade angemeldet hat; die gespeicherte Sitzung der übrigen Tests ist dafür zu alt.
 */

test.use(ANONYMOUS);

const ZWEITE = { name: "Erika Muster", email: "erika.muster@example.com", password: "erika-passwort-e2e" };

test("zweiter Inhaber: einladen, alle Rechte, sperren, freigeben, entfernen", async ({ page: owner, browser }) => {
  test.setTimeout(180_000);
  await anmelden(owner, USER);
  await angemeldet(owner);
  const url = await inhaberEinladen(owner, ZWEITE.name);

  const context = await browser.newContext(ANONYMOUS);
  const page = await context.newPage();
  await gehe(page, url);
  await expect(page.getByRole("heading", { name: "Zugang als Inhaber" })).toBeVisible();
  await expect(page.getByText("Mit diesem Zugang hast du alle Rechte")).toBeVisible();
  expect(await axeVerstoesse(page), "Einladung").toEqual([]);
  await zugangAnlegen(page, ZWEITE);

  // Alle Rechte: die Buchhaltung und die Zugänge, dort der andere mit Menü und der eigene ohne
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  for (const name of ["Belege", "Bank", "Einstellungen"]) await expect(nav.getByRole("link", { name, exact: true }).first(), name).toBeVisible();
  expect((await page.request.get(`/api/export/${new Date().getFullYear()}`)).status()).toBe(200);
  await gehe(page, "/einstellungen?bereich=sicherheit");
  await expect(page.getByRole("button", { name: "Aktionen für Max Mustermann" })).toBeVisible();
  await expect(page.getByRole("button", { name: `Aktionen für ${ZWEITE.name}` })).toHaveCount(0);

  // Sperren beendet die Sitzung, auch die Rückfrage ist zugänglich
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await expect(owner.getByRole("button", { name: "Aktionen für Max Mustermann" })).toHaveCount(0);
  await zugangAktion(owner, ZWEITE.name, "Sperren");
  await expect(owner.getByRole("dialog", { name: `Zugang ${ZWEITE.name} sperren?` })).toBeVisible();
  expect(await axeVerstoesse(owner), "Rückfrage zum Sperren").toEqual([]);
  await bestaetigen(owner, "Sperren");
  const zeile = owner.locator(".history-row").filter({ has: owner.getByRole("button", { name: `Aktionen für ${ZWEITE.name}` }) });
  await expect(zeile.getByText("gesperrt")).toBeVisible();
  await gehe(page, "/belege");
  await expect(page).toHaveURL(/\/login/);

  // Freigegeben meldet er sich wieder an, entfernt nicht mehr
  await zugangAktion(owner, ZWEITE.name, "Freigeben");
  await expect(zeile.getByText("gesperrt")).toHaveCount(0);
  await anmelden(page, ZWEITE);
  await angemeldet(page);
  await zugangEntfernen(owner, ZWEITE.name);
  await anmelden(page, ZWEITE);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await context.close();
});
