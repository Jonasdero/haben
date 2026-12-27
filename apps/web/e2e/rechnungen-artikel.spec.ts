import { expect, type Page, test } from "@playwright/test";
import type { Durchlauf } from "./durchlaeufe.ts";
import {
  artikelEinfuegen,
  artikelInPosition,
  axeVerstoesse,
  bestaetigen,
  durchlaufSeite,
  editorMenue,
  kundeWaehlen,
  ohneAxeVerstoesse,
  randImDialog,
  trefferliste,
} from "./einrichtung.ts";
import { editorAbschnittOeffnen, preiseWaehlen } from "./editor-abschnitte.ts";
import { footerAction, optionList, pickOption } from "./pick-option.ts";
import { gehe, warteAufSeite } from "./warten.ts";
import { abzugEinspielen } from "./abzug.ts";
import { bezeichnungFeld } from "./positionen.ts";

/**
 * Abschnitt von rechnungen (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Artikel, Rabatte je Kunde, Einheiten, Positionstexte, Bruttopreise, Pflichtfelder und die Suche nach Artikeln (#359).
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-artikel" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

/** „Als Artikel speichern“ steht im Menü der Position (#355) */
async function alsArtikelSpeichern(nummer: number) {
  await page.getByRole("button", { name: `Mehr zu Position ${nummer}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Als Artikel speichern", exact: true }).click();
}

/** Ob das Menü der Position „Als Artikel speichern“ anbietet; schließt es wieder */
async function bietetArtikelAn(nummer: number) {
  await page.getByRole("button", { name: `Mehr zu Position ${nummer}`, exact: true }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  const da = (await page.getByRole("menuitem", { name: "Als Artikel speichern", exact: true }).count()) > 0;
  await page.keyboard.press("Escape");
  return da;
}

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("rechnungen", DURCHLAUF)));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

test("Rabatt je Kunde gilt beim Einfügen und bleibt bei einem Kundenwechsel an der Position", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Katalograbatt Wartung");
  await form.getByLabel("Auf Englisch (optional)").fill("Maintenance");
  await form.getByLabel("Preis (€)").fill("200,00");
  await form.getByText("Rabatte je Kunde", { exact: true }).click();
  // Im lokalen Netz über HTTP steht randomUUID nicht zur Verfügung.
  await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true }));
  await form.getByRole("button", { name: "Rabatt hinzufügen" }).click();
  await page.evaluate(() => Reflect.deleteProperty(crypto, "randomUUID"));
  await form.getByRole("combobox", { name: "Kunde 1" }).fill("Nordwerk");
  await trefferliste(page)
    .getByRole("option", { name: /Nordwerk Software GmbH/ })
    .click();
  await form.getByRole("textbox", { name: "Rabatt 1", exact: true }).fill("10 %");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel angelegt." })).toBeVisible();

  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelEinfuegen(page, "Katalograbatt Wartung");
  const rabatt = page.getByLabel("Rabatt Position 1, Prozent oder Betrag");
  await expect(rabatt).toHaveValue("10 %");
  await expect(page.getByText("180,00 €", { exact: true }).first()).toBeVisible();
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(rabatt).toHaveValue("10 %");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await artikelInPosition(page, 2, "Katalograbatt Wartung");
  await expect(page.getByLabel("Rabatt Position 2, Prozent oder Betrag")).toHaveValue("");
  await rabatt.fill("");
  await expect(rabatt).toHaveValue("");
});

test("Betrag und Rabatt der direkten Bestätigung stehen breit nebeneinander und schmal untereinander", async () => {
  await go("/auftragsbestaetigungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelInPosition(page, 1, "Katalograbatt Wartung");
  await page.getByLabel("Menge Position 1").fill("3");
  const rabatt = page.getByLabel("Rabatt Position 1, Prozent oder Betrag");
  await expect(rabatt).toHaveValue("10 %");
  const betrag = page.locator(".line-row .line-net-value").first();
  await expect(betrag).toHaveText("540,00 €");
  const vorher = page.viewportSize()!;
  await page.setViewportSize({ width: 1280, height: 900 });
  const breit = (await rabatt.boundingBox())!;
  expect(breit.x + breit.width).toBeLessThanOrEqual((await betrag.boundingBox())!.x);
  for (const width of [900, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(async () => {
        const feld = (await rabatt.boundingBox())!;
        return (await betrag.boundingBox())!.y - (feld.y + feld.height);
      })
      .toBeGreaterThanOrEqual(0);
    await expect(betrag).toHaveText("540,00 €");
  }
  await page.setViewportSize(vorher);
});

test("Rabatt je Kunde im Angebot und in der direkten Auftragsbestätigung", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelInPosition(page, 1, "Katalograbatt Wartung");
  await expect(page.getByLabel("Rabatt Position 1, Prozent oder Betrag")).toHaveValue("10 %");

  await go("/auftragsbestaetigungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelEinfuegen(page, "Katalograbatt Wartung");
  await expect(page.getByLabel("Rabatt Position 1, Prozent oder Betrag")).toHaveValue("10 %");
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Auftragsbestätigung festschreiben?" });
  await expect(dialog).toContainText("214,20");
  await dialog.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await expect(page).toHaveURL(/\/auftragsbestaetigungen\?suche=/);
});

test("Wiederkehrende Rechnung: Artikel aus dem Katalog, ein Rabatt je Kunde steht als Hinweis am Einzelpreis (#3826)", async () => {
  await go("/rechnungen/wiederkehrend/neu");
  await page.getByLabel("Name der Vorlage", { exact: true }).fill("Wartung aus dem Katalog");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelInPosition(page, 1, "Katalograbatt Wartung");
  await artikelEinfuegen(page, "Katalograbatt Wartung");
  const preis = (nummer: number) => page.getByLabel(`Einzelpreis netto Position ${nummer} in Euro`);
  for (const nummer of [1, 2]) {
    await expect(bezeichnungFeld(page, nummer)).toHaveValue("Katalograbatt Wartung");
    await expect(preis(nummer)).toHaveValue("200,00");
    await expect(preis(nummer)).toHaveAccessibleDescription(/Rabatt von 10\s%.*180,00\s€/);
  }
  await expect(page.getByLabel(/^Rabatt Position/)).toHaveCount(0);
  expect(await axeVerstoesse(page)).toEqual([]);
  await preis(1).fill("180,00");
  await expect(preis(1)).toHaveAccessibleDescription("");
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await page.waitForURL(/\/rechnungen\/wiederkehrend\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Wartung aus dem Katalog", level: 1 })).toBeVisible();
  await expect(preis(1)).toHaveValue("180,00");
  await expect(preis(2)).toHaveAccessibleDescription(/180,00\s€/);
  await editorMenue(page, "Vorlage löschen");
  await bestaetigen(page, "Vorlage löschen");
  await expect(page).toHaveURL(/\/rechnungen\/wiederkehrend(?:\?.*)?$/);
});

test("Rabatt je Kunde am Kontakt öffnen, als Betrag je Stunde bearbeiten und entfernen", async () => {
  await go("/kontakte");
  const kontakt = page.getByRole("link", { name: /Nordwerk Software GmbH/ }).first();
  await kontakt.click();
  const link = page.getByRole("link", { name: "Katalograbatt Wartung" });
  await expect(page.getByRole("region", { name: "Artikel mit Rabatt" })).toContainText("10 %");
  await link.click();
  const form = page.getByRole("form", { name: "Artikel bearbeiten" });
  const rabatt = form.getByRole("textbox", { name: "Rabatt 1", exact: true });
  await expect(rabatt).toHaveValue("10 %");
  await rabatt.fill("5,00");
  await page.getByRole("link", { name: "Archiviert", exact: true }).click();
  await expect(rabatt).toHaveValue("5,00");
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(rabatt).toHaveValue("5,00");
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form).toHaveCount(0);
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelInPosition(page, 1, "Katalograbatt Wartung");
  await page.getByLabel("Menge Position 1").fill("3");
  await expect(page.getByLabel("Rabatt Position 1, Prozent oder Betrag")).toHaveValue("15,00");

  await go("/auftragsbestaetigungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await artikelEinfuegen(page, "Katalograbatt Wartung");
  await page.getByLabel("Menge Position 1").fill("3");
  await expect(page.getByLabel("Rabatt Position 1, Prozent oder Betrag")).toHaveValue("15,00");
  await page.getByRole("button", { name: "Zwischensumme nach der letzten Position hinzufügen" }).click();
  await expect(page.locator(".line-subtotal .num")).toHaveText("585,00 €");

  await go("/artikel");
  await page.getByRole("button", { name: "Katalograbatt Wartung bearbeiten" }).click();
  await form.getByRole("button", { name: "Rabatt 1 entfernen" }).click();
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form).toHaveCount(0);
  await go("/kontakte");
  await kontakt.click();
  await expect(page.getByRole("heading", { name: "Nordwerk Software GmbH" })).toBeVisible();
  await expect(link).toHaveCount(0);
});

test("Rabatt je Kunde: Die direkte Bestätigung verwendet die Artikelsprache des Kunden", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Harbour Labs Ltd");
  await page.getByLabel("Ort").fill("London");
  await page.getByRole("combobox", { name: /^Sprache von Rechnungen/ }).selectOption("en");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await go("/auftragsbestaetigungen/neu");
  await kundeWaehlen(page, "Harbour Labs Ltd · London");
  await artikelEinfuegen(page, "Katalograbatt Wartung");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Maintenance");
});

test("Rabatt je Kunde: Doppelte Kunden und zu hohe Beträge direkt am Feld korrigieren", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Rabattprüfung");
  await form.getByLabel("Preis (€)").fill("50,00");
  const toggle = form.getByText("Rabatte je Kunde", { exact: true });
  const add = form.getByRole("button", { name: "Rabatt hinzufügen" });
  await expect(add).toBeHidden();
  await toggle.click();
  const save = form.getByRole("button", { name: "Anlegen" });
  for (const i of [1, 2]) {
    await add.click();
    const customer = form.getByRole("combobox", { name: `Kunde ${i}` });
    await expect(customer).toBeFocused();
    await customer.fill("Nordwerk");
    await trefferliste(page)
      .getByRole("option", { name: /Nordwerk Software GmbH/ })
      .click();
    await form.getByLabel(`Rabatt ${i}`, { exact: true }).fill("10 %");
  }
  await save.click();
  const duplicate = form.getByRole("combobox", { name: "Kunde 2" });
  await expect(duplicate).toBeFocused();
  await expect(duplicate).toHaveAttribute("aria-invalid", "true");
  await expect(duplicate).toHaveAccessibleDescription(/nur einmal/);
  await form.getByRole("button", { name: "Rabatt 2 entfernen" }).click();
  await expect(add).toBeFocused();
  const discount = form.getByLabel("Rabatt 1", { exact: true });
  await discount.fill("51,00");
  await toggle.click();
  await save.click();
  await expect(discount).toBeFocused();
  await expect(discount).toHaveAccessibleDescription(/Einzelpreis/);
  await discount.fill("50,00");
  await expect(discount).not.toHaveAttribute("aria-invalid");
  await form.getByRole("button", { name: "Abbrechen" }).click();
});

test("Artikelkatalog: anlegen und im Rechnungseditor einfügen", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Beratung Softwarearchitektur");
  await form.getByLabel("Artikelnummer (optional)").fill("B-01");
  await form.getByLabel("Preis (€)").fill("110,00");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel angelegt." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Artikelliste" })).toContainText("110,00\u00a0€ je Std.");

  const filter = page.getByRole("search", { name: "Artikel filtern" });
  await filter.getByRole("searchbox").fill("B-01");
  await filter.getByRole("link", { name: "Archiviert" }).click();
  await expect(page).toHaveURL(/archiv=true/);
  await page.reload();
  // Erst nach dem Hydrieren öffnet der Knopf die Rückfrage; vorher verpufft der Klick
  await warteAufSeite(page);
  await expect(filter.getByRole("searchbox")).toHaveValue("B-01");
  await expect(filter.getByRole("status")).toContainText("0 von");
  const ruecksetzen = page.getByRole("link", { name: "Filter zurücksetzen" });
  const neuerTab = page.context().waitForEvent("page");
  await ruecksetzen.click({ modifiers: ["ControlOrMeta"] });
  const ziel = await neuerTab;
  await expect(ziel).toHaveURL(/\/artikel$/);
  await ziel.close();
  await expect(filter.getByRole("searchbox")).toHaveValue("B-01");
  await ruecksetzen.click();
  await expect(page.getByRole("region", { name: "Artikelliste" })).toContainText("Beratung Softwarearchitektur");

  // Im Editor ersetzt der Artikel die leere erste Zeile; gespeichert wird nichts
  await go("/rechnungen/neu");
  await artikelEinfuegen(page, "Beratung Softwarearchitektur");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Beratung Softwarearchitektur");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).toHaveValue("110,00");
  await expect(bezeichnungFeld(page, 2)).toHaveCount(0);
  // Die Artikelnummer geht in die Position über (BT-155, #388)
  await expect(page.getByLabel("Artikelnummer Position 1 (optional)")).toHaveValue("B-01");
  // Bereits im Katalog: Der Eintrag im Menü fehlt, statt gesperrt ohne sichtbaren Grund dazustehen (#2110)
  await expect.poll(() => bietetArtikelAn(1)).toBe(false);

  // Auswahl aus der Trefferliste der Position: die Bezeichnung übernimmt Einheit und Preis
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await artikelInPosition(page, 2, "Beratung Softwarearchitektur");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/)).toHaveValue("110,00");
  await expect(page.getByLabel("Artikelnummer Position 2 (optional)")).toHaveValue("B-01");

  // Eine neue Position als Artikel speichern; danach steht sie im Katalog. Ohne Preis nennt der Eintrag den Fehler am Feld (#2110)
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 3).fill("Wartungspauschale");
  // Position 3 verlassen: Ihr Preis ist rot markiert, der Fokus geht trotzdem in die Position, an der gedrückt wurde
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 4).fill("Anfahrt");
  await alsArtikelSpeichern(4);
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 4/)).toBeFocused();
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 4/)).toHaveAttribute("aria-invalid", "true");
  // Nur die Position zählt: Die übrigen Felder des Entwurfs melden noch nichts
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).not.toHaveAttribute("aria-invalid", "true");
  // Auch eine danach angefügte Position meldet noch nichts, geprüft war nur Position 4; deren Fehler bleibt stehen
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await expect(bezeichnungFeld(page, 5)).toBeVisible();
  await expect(bezeichnungFeld(page, 5)).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 5/)).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 4/)).toHaveAccessibleDescription(/Einzelpreis/);
  await page.getByRole("button", { name: "Position 5 entfernen" }).click();
  await page.getByRole("button", { name: "Position 4 entfernen" }).click();
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 3/).fill("250,00");
  await alsArtikelSpeichern(3);
  await expect(page.getByRole("status").filter({ hasText: "„Wartungspauschale“ ist jetzt im Artikelkatalog." })).toBeVisible();
  await expect.poll(() => bietetArtikelAn(3)).toBe(false);
  await page.getByLabel("Aus dem Artikelkatalog einfügen").fill("Wartungspauschale");
  await expect(trefferliste(page).getByRole("option", { name: "Wartungspauschale" })).toContainText("250,00");
});

test("Eigene Einheiten: in den Einstellungen anlegen, im Artikel und in der Rechnung wählen, Code im XML (#748)", async () => {
  await go("/einstellungen?bereich=stammdaten");
  const karte = page.getByRole("region", { name: "Einheiten" });
  // Bezeichnung und Code nach UN/ECE Rec. 20 eintippen; danach steht die Einheit mit ihrem Code in der Tabelle
  await karte.getByLabel("Bezeichnung").fill("m²");
  await karte.getByLabel("Code (UN/ECE Rec. 20)").fill("MTK");
  await karte.getByRole("button", { name: "Einheit anlegen" }).click();
  await expect(karte.getByRole("status").filter({ hasText: "Einheit „m²“ angelegt." })).toBeVisible();
  await expect(karte.getByRole("row", { name: /m²\s+MTK/ })).toBeVisible();
  await expect(karte.getByLabel("Bezeichnung")).toHaveValue("");
  // Groß- und Kleinschreibung zählen nicht: neben m² kein M²
  await karte.getByLabel("Bezeichnung").fill("M²");
  await expect(karte.getByText("Die Einheit „M²“ gibt es schon")).toBeVisible();
  await karte.getByLabel("Bezeichnung").fill("");
  // Ohne Code nennt das Feld, was fehlt, statt den Knopf zu sperren (DESIGN.md, Gesperrte Knöpfe)
  await karte.getByLabel("Bezeichnung").fill("UE");
  await karte.getByRole("button", { name: "Einheit anlegen" }).click();
  await expect(karte.getByLabel("Code (UN/ECE Rec. 20)")).toBeFocused();
  await expect(karte.getByText("Gib den Code ein, ohne passenden C62.")).toBeVisible();
  await karte.getByLabel("Code (UN/ECE Rec. 20)").fill("c62");
  await karte.getByRole("button", { name: "Einheit anlegen" }).click();
  await expect(karte.getByRole("status").filter({ hasText: "Einheit „UE“ angelegt." })).toBeVisible();
  await expect(karte.getByRole("row", { name: /UE\s+C62/ })).toBeVisible();
  // Eine feste Einheit lässt sich nicht noch einmal anlegen
  await karte.getByLabel("Bezeichnung").fill("std.");
  await expect(karte.getByText("Die Einheit „std.“ gibt es schon")).toBeVisible();
  await karte.getByLabel("Bezeichnung").fill("");
  // Archiviert steht m² nicht mehr zur Auswahl
  await karte.getByRole("row", { name: /m²/ }).getByRole("button", { name: "Archivieren" }).click();
  await expect(karte.getByRole("row", { name: /m² \(archiviert\)/ })).toBeVisible();

  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await expect(form.getByLabel("Einheit").locator("option", { hasText: "m²" })).toHaveCount(0);
  await form.getByLabel("Bezeichnung").fill("Nachhilfe Mathematik");
  await form.getByLabel("Einheit").selectOption("UE");
  await form.getByLabel("Preis (€)").fill("25,00");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("region", { name: "Artikelliste" })).toContainText("25,00\u00a0€ je UE");

  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await artikelEinfuegen(page, "Nachhilfe Mathematik");
  const einheit = page.getByLabel("Einheit Position 1", { exact: true });
  await expect(einheit).toHaveText("UE");
  await einheit.click();
  const einheiten = await optionList(einheit);
  await expect(einheiten.getByRole("option", { name: "UE", exact: true })).toBeVisible();
  await expect(einheiten.getByRole("option", { name: "m²", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByLabel("Menge Position 1").fill("2");
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText("2 UE");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).first().click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const id = /rechnungen\/([0-9a-f-]{36})/.exec(page.url())![1];
  const xml = await (await page.request.get(`/api/rechnung/${id}/xml`)).text();
  expect(xml).toContain('<ram:BilledQuantity unitCode="C62">2</ram:BilledQuantity>');
});

test("Positionstext: Artikel mit Bezeichnung und Text, die Vorschau zeigt beides", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Website-Relaunch");
  await form.getByLabel("Text zur Position (optional)").fill("Konzeption, Design und Umsetzung");
  await form.getByLabel("Artikelnummer (optional)").fill("W-01");
  await form.getByLabel("Preis (€)").fill("4.800,00");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel angelegt." })).toBeVisible();

  // Aus dem Katalog: Bezeichnung und Text des Artikels in die Position
  await go("/rechnungen/neu");
  await artikelEinfuegen(page, "Website-Relaunch");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Website-Relaunch");
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("Konzeption, Design und Umsetzung");
  await expect.poll(() => bietetArtikelAn(1)).toBe(false);
  // Den mitgebrachten Text leeren: das Feld bleibt samt Fokus, statt zum Knopf zu werden (#358)
  const text1 = page.getByLabel("Beschreibung zu Position 1 (optional)");
  await text1.fill("");
  await expect(text1).toBeFocused();
  await expect(page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" })).toHaveCount(0);
  await text1.fill("Konzeption, Design und Umsetzung");

  // Auswahl in der Bezeichnung: ebenso, dazu Preis und Einheit
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await artikelInPosition(page, 2, "Website-Relaunch");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/)).toHaveValue("4.800,00");
  await expect(page.getByLabel("Beschreibung zu Position 2 (optional)")).toHaveValue("Konzeption, Design und Umsetzung");

  // Eigener Text: in der Vorschau unter der Bezeichnung, die Position ist dann nicht mehr die aus dem Katalog
  await page.getByLabel("Beschreibung zu Position 2 (optional)").fill("Nachtrag laut Bestellung 4500123456\nAbnahme am 30.09.");
  await expect(page.locator(".sheet").getByText("Nachtrag laut Bestellung 4500123456")).toBeVisible();
  expect(await bietetArtikelAn(2)).toBe(true);
});

test("Positionstext: über 500 Zeichen lässt sich die Position als Artikel speichern und kommt vollständig zurück", async () => {
  // Artikel und Positionen fassen denselben Text (LINE_DETAIL_MAX), die Bezeichnung bleibt bei 500 Zeichen
  const leistungsumfang = "Leistungsumfang ".repeat(40).trim();
  await go("/rechnungen/neu");
  await bezeichnungFeld(page, 1).fill("Wartungsvertrag");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("90,00");
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await page.getByLabel("Beschreibung zu Position 1 (optional)").fill(leistungsumfang);
  await alsArtikelSpeichern(1);
  await expect(page.getByRole("status").filter({ hasText: "„Wartungsvertrag“ ist jetzt im Artikelkatalog." })).toBeVisible();
  await artikelEinfuegen(page, "Wartungsvertrag");
  await expect(page.getByLabel("Beschreibung zu Position 2 (optional)")).toHaveValue(leistungsumfang);
});

test("Positionstext: ein einzeiliger Artikel lässt bei der Auswahl den eigenen Text der Position stehen", async () => {
  await go("/rechnungen/neu");
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await page.getByLabel("Beschreibung zu Position 1 (optional)").fill("laut Bestellung 4500123456");
  await artikelInPosition(page, 1, "Beratung Softwarearchitektur");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).toHaveValue("110,00");
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("laut Bestellung 4500123456");
});

test("Artikel auf Englisch: Rechnung und Angebot auf Englisch nehmen die englischen Texte, sonst die deutschen (#2150)", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Schulung");
  await form.getByLabel("Text zur Position (optional)").fill("Ein Tag vor Ort");
  await form.getByLabel("Auf Englisch (optional)").fill("Training");
  await form.getByLabel("Englischer Text (optional)").fill("One day on site");
  await form.getByLabel("Preis (€)").fill("900,00");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel angelegt." })).toBeVisible();

  // Deutsche Rechnung: die deutschen Texte
  await go("/rechnungen/neu");
  await artikelEinfuegen(page, "Schulung");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Schulung");
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("Ein Tag vor Ort");
  // Sprache danach wechseln: die unveränderte Position wechselt mit, eine geänderte bleibt
  await artikelEinfuegen(page, "Schulung");
  await page.getByLabel("Beschreibung zu Position 2 (optional)").fill("Zwei Tage vor Ort");
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Sprache", { exact: true }), "Englisch");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Training");
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("One day on site");
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Schulung");
  await pickOption(page.getByLabel("Sprache", { exact: true }), "Deutsch");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Schulung");

  // Englische Rechnung: die englischen Texte, über den Katalog wie über die Suche in der Position
  await go("/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Sprache", { exact: true }), "Englisch");
  await artikelEinfuegen(page, "Schulung");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Training");
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("One day on site");
  // Steht so schon im Katalog
  await expect.poll(() => bietetArtikelAn(1)).toBe(false);
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await artikelInPosition(page, 2, "Schulung");
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Training");
  // Ohne englischen Text bleibt es deutsch
  await artikelEinfuegen(page, "Beratung Softwarearchitektur");
  await expect(bezeichnungFeld(page, 3)).toHaveValue("Beratung Softwarearchitektur");

  await go("/angebote/neu");
  await editorAbschnittOeffnen(page, "Sprache");
  // Der Abschnitt heißt wie das Feld: über die Rolle nur die Auswahl
  await pickOption(page.getByRole("combobox", { name: "Sprache", exact: true }), "Englisch");
  await artikelEinfuegen(page, "Schulung");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Training");
});

test("Bruttopreise: Artikel mit Endpreis, Umrechnung beim Einfügen, Vorschau mit „darin enthalten“", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Fotoabzug 13 × 18 cm");
  await form.getByLabel("Einheit").selectOption("Stk.");
  await form.getByLabel("Preis (€)").fill("9,80");
  await form.getByLabel(/^Preis ist/).selectOption("brutto");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("region", { name: "Artikelliste" })).toContainText("9,80\u00a0€ brutto je Stk.");

  // Netto-Rechnung: der Endpreis wird herausgerechnet
  await go("/rechnungen/neu");
  await artikelEinfuegen(page, "Fotoabzug 13 × 18 cm");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).toHaveValue("8,24");

  // Brutto-Rechnung: der Endpreis bleibt, die Steuer steht unter dem Gesamtbetrag
  await preiseWaehlen(page, "Brutto");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("9,80");
  const preview = page.getByLabel("Vorschau der Rechnung");
  await expect(preview).toContainText("Gesamtbetrag (inkl. USt): 9,80\u00a0€");
  await expect(preview).toContainText("darin enthalten");
  await expect(preview).toContainText("Umsatzsteuer 19 %: 1,56\u00a0€");
  await artikelEinfuegen(page, "Fotoabzug 13 × 18 cm");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/)).toHaveValue("9,80");
});

test("Artikel in der Position suchen: übernimmt Preis, Einheit und USt, bleibt änderbar, Neuanlage aus der Liste (#359)", async () => {
  await go("/rechnungen/neu");
  await page.getByLabel("Menge Position 1").fill("3");
  const beschreibung = bezeichnungFeld(page, 1);

  // Ein Klick zeigt den Katalog wie beim Kunden; vorgewählt ist nichts, denn die Eingabe bleibt frei
  await beschreibung.click();
  await expect(trefferliste(page).getByRole("option", { name: "Beratung Softwarearchitektur" })).toBeVisible();
  await expect(beschreibung).not.toHaveAttribute("aria-activedescendant", /.+/);
  // Das Anlegen steht immer in der Fußzeile, auch neben Treffern; ein schon vorhandener Name wird nicht angeboten
  await expect(footerAction(page, "Neuen Artikel anlegen")).toBeVisible();
  await beschreibung.fill("Beratung");
  await expect(trefferliste(page).getByRole("option", { name: "Beratung Softwarearchitektur" })).toBeVisible();
  await expect(footerAction(page, "„Beratung“ als neuen Artikel anlegen")).toBeVisible();
  await beschreibung.fill("beratung softwarearchitektur");
  await expect(footerAction(page, /als neuen Artikel anlegen/)).toHaveCount(0);
  await expect(footerAction(page, "Neuen Artikel anlegen")).toBeVisible();
  await beschreibung.fill("");
  await page.keyboard.press("Escape");
  await expect(trefferliste(page)).toBeHidden();

  // Nichts passt: anlegen im Dialog, die Position übernimmt den neuen Artikel
  await beschreibung.fill("Lektorat Fachtext");
  await footerAction(page, "„Lektorat Fachtext“ als neuen Artikel anlegen").click();
  const dialog = page.getByRole("dialog", { name: "Neuen Artikel anlegen" });
  await expect(dialog.getByLabel("Bezeichnung")).toHaveValue("Lektorat Fachtext");
  await randImDialog(dialog, [dialog.getByLabel("Bezeichnung"), dialog.getByRole("button", { name: "Anlegen" })]);
  await dialog.getByLabel("Artikelnummer (optional)").fill("L-07");
  await dialog.getByLabel("Einheit").selectOption("Stk.");
  await dialog.getByLabel("Preis (€)").fill("45,00");
  await dialog.getByRole("combobox", { name: "Umsatzsteuer", exact: true }).selectOption("700");
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(dialog).toBeHidden();
  await expect(beschreibung).toHaveValue("Lektorat Fachtext");
  await expect(page.getByLabel("Artikelnummer Position 1 (optional)")).toHaveValue("L-07");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).toHaveValue("45,00");
  await expect(page.getByLabel("Einheit Position 1", { exact: true })).toHaveText("Stk.");
  await expect(page.getByLabel("Steuersatz Position 1", { exact: true })).toHaveText("7 %");
  await expect(page.getByLabel("Menge Position 1")).toHaveValue("3");

  // Danach von Hand änderbar
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("50,00");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).toHaveValue("50,00");
  await expect(page.getByLabel("Steuersatz Position 1", { exact: true })).toHaveText("7 %");

  // Suche nach der Nummer mit der Tastatur; der Treffer nennt Preis und Einheit
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  const zweite = bezeichnungFeld(page, 2);
  await zweite.fill("L-07");
  await expect(trefferliste(page).getByRole("option", { name: "Lektorat Fachtext" })).toContainText("45,00\u00a0€ netto je Stk.");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(zweite).toHaveValue("Lektorat Fachtext");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/)).toHaveValue("45,00");

  // Freier Text bleibt frei, auch wenn er wie ein Artikel heißt: Nur die Auswahl übernimmt Preis und Einheit
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  const dritte = bezeichnungFeld(page, 3);
  await dritte.fill("Lektorat Fachtext");
  await page.keyboard.press("Escape");
  await expect(dritte).toHaveValue("Lektorat Fachtext");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 3/)).toHaveValue("");
});

test("Katalogfeld: Klick und Tab fügen keine Position ein (#359)", async () => {
  await go("/rechnungen/neu");
  const katalog = page.getByLabel("Aus dem Artikelkatalog einfügen");
  await katalog.click();
  await expect(trefferliste(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(katalog).not.toBeFocused();
  await expect(bezeichnungFeld(page, 1)).toHaveValue("");
  await expect(bezeichnungFeld(page, 2)).toHaveCount(0);
});

test("Katalogfeld: Tab nach dem Tippen fügt keine Position ein, nur beim Kunden übernimmt Tab (#359)", async () => {
  await go("/rechnungen/neu");
  await bezeichnungFeld(page, 1).fill("Eigene Leistung");
  await page.keyboard.press("Escape");
  const katalog = page.getByLabel("Aus dem Artikelkatalog einfügen");
  await katalog.fill("Beratung");
  await expect(trefferliste(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(katalog).not.toBeFocused();
  await expect(bezeichnungFeld(page, 2)).toHaveCount(0);
});

test("Pflichtfelder: am Artikel anlegen, an jeder Position ausfüllen, ohne Angabe kein Festschreiben (#1142)", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Messgerät ZZ");
  await form.getByLabel("Preis (€)").fill("240,00");
  await form.getByText("Pflichtfelder", { exact: true }).click();
  await form.getByRole("button", { name: "Pflichtfeld hinzufügen" }).click();
  await expect(form.getByLabel("Pflichtfeld 1", { exact: true })).toBeFocused();
  await page.keyboard.type("Seriennummer");
  // Die Rechnung findet die Pflichtfelder über die Artikelnummer
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(form.getByLabel(/^Artikelnummer/)).toBeFocused();
  await page.keyboard.type("MG-ZZ");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel angelegt." })).toBeVisible();

  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await artikelInPosition(page, 1, "Messgerät ZZ");
  const nummer = (position: number) => page.getByLabel(`Seriennummer zu Position ${position}`, { exact: true });
  await nummer(1).fill("SN-0001");
  // Das zweite Gerät hat eine eigene Nummer
  await page.getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplizieren", exact: true }).click();
  await expect(nummer(1)).toHaveValue("SN-0001");
  await expect(nummer(2)).toHaveValue("");

  // Speichern geht ohne die Angabe, Festschreiben nicht
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Position 2 („Messgerät ZZ“): Seriennummer fehlt.")).toBeVisible();
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await expect(nummer(2)).toBeFocused();
  await expect(nummer(2)).toHaveAccessibleDescription("Seriennummer fehlt.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await axeVerstoesse(page)).toEqual([]);

  // In der Beschreibung getippt, wandert die Zeile erst beim Verlassen in ihr Feld
  await page.getByRole("button", { name: "Beschreibung ergänzen" }).last().click();
  await page.keyboard.type("Gebraucht\nSeriennummer: SN-0002");
  const beschreibung = page.getByLabel("Beschreibung zu Position 2 (optional)");
  await expect(beschreibung).toHaveValue("Gebraucht\nSeriennummer: SN-0002");
  await nummer(2).focus();
  await expect(beschreibung).toHaveValue("Gebraucht");
  await expect(nummer(2)).toHaveValue("SN-0002");

  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("button", { name: "Festschreiben", exact: true })).toHaveCount(0);
  // Die festgeschriebene Rechnung zeigt nur noch das PDF; in der E-Rechnung steht jede Nummer an ihrer Position (BT-154)
  const adresse = await page.getByRole("link", { name: "XML herunterladen", exact: true }).getAttribute("href");
  const xml = await (await page.request.get(adresse!)).text();
  const nummern = [...xml.matchAll(/<ram:Description>[^<]*(Seriennummer: [^<]*)<\/ram:Description>/g)].map((treffer) => treffer[1]);
  expect(nummern).toEqual(["Seriennummer: SN-0001", "Seriennummer: SN-0002"]);
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/artikel"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
