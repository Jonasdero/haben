import { expect, type Page, type Route, test } from "@playwright/test";
import { bestaetigen, durchlaufSeite, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import type { Durchlauf } from "./durchlaeufe.ts";
import { abzugEinspielen } from "./abzug.ts";
import { belegTextFeld } from "./editor-abschnitte.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { pickOption } from "./pick-option.ts";
import { gehe, warteAufSeite } from "./warten.ts";

/**
 * Abschnitt von rechnungen mit eigenem Server und eigener Datenbank (e2e/durchlaeufe.ts), aus rechnungen-kasse
 * geteilt, damit beide unter 240 s bleiben (e2e/dauern.ts): Ansprechpartner am Kontakt und in Rechnung und Angebot
 * und die Anrede. Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-ansprechpartner" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("rechnungen", DURCHLAUF)));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

/** Öffnet den Kontakt aus der Liste und gibt seinen Pfad zurück */
async function kontaktOeffnen(name: string) {
  await go("/kontakte");
  const pfad = (await page
    .getByRole("link", { name: new RegExp(name) })
    .first()
    .getAttribute("href"))!;
  await go(pfad);
  return pfad;
}

test("Ansprechpartner: am Kontakt anlegen, in der Rechnung wählen und festschreiben; die Rechnung behält den Stand (#424)", async () => {
  await kontaktOeffnen("Rheinpixel GmbH");
  const karte = page.getByRole("region", { name: "Ansprechpartner" });
  await karte.getByRole("button", { name: "Ansprechpartner hinzufügen" }).click();
  const neu = karte.getByRole("form", { name: "Neuer Ansprechpartner" });
  await neu.getByLabel("Name").fill("Mara Beispiel");
  await neu.getByLabel("E-Mail").fill("mara@rheinpixel.example");
  await neu.getByLabel("Telefon").fill("+49 221 7654321");
  await neu.getByLabel("Funktion").fill("Leitung");
  await neu.getByLabel("Abteilung").fill("Einkauf");
  await neu.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Ansprechpartner angelegt.")).toBeVisible();
  await expect(karte).toContainText("Leitung · Einkauf · mara@rheinpixel.example · +49 221 7654321");

  // Ein Kunde ohne Ansprechpartner bekommt das Feld nicht
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await expect(page.getByRole("combobox", { name: "Ansprechpartner" })).toHaveCount(0);

  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  const feld = page.getByRole("combobox", { name: "Ansprechpartner" });
  // Genau ein aktiver Ansprechpartner: gleich gewählt und abwählbar (#1335)
  await expect(feld).toHaveText("Mara Beispiel");
  await pickOption(feld, "Keiner");
  await pickOption(feld, "Mara Beispiel");
  await bezeichnungFeld(page, 1).fill("Wartung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("300");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  // Gespeichert: die Auswahl steht nach dem Neuladen noch da
  await expect(page.getByRole("combobox", { name: "Ansprechpartner" })).toHaveText("Mara Beispiel");
  await page.getByRole("button", { name: "Festschreiben" }).first().click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const id = /rechnungen\/([0-9a-f-]{36})/.exec(page.url())![1];
  const buyer = (xml: string) => /<ram:BuyerTradeParty>([\s\S]*?)<\/ram:BuyerTradeParty>/.exec(xml)![1]!;
  const xml = await (await page.request.get(`/api/rechnung/${id}/xml`)).text();
  expect(buyer(xml)).toContain("<ram:PersonName>Mara Beispiel</ram:PersonName>");

  // Die Person ändert sich und wird deaktiviert; die festgeschriebene Rechnung behält den Stand
  await kontaktOeffnen("Rheinpixel GmbH");
  await karte.getByRole("button", { name: "Mara Beispiel ändern" }).click();
  const aendern = karte.getByRole("form", { name: "Ansprechpartner ändern" });
  await aendern.getByLabel("Name").fill("Mara Beispielmann");
  await aendern.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Ansprechpartner gespeichert.")).toBeVisible();
  await karte.getByRole("button", { name: "Mara Beispielmann deaktivieren" }).click();
  // exact (case-sensitive, ganzes Wort): sonst trifft der Substring auch den Hinweis „Wer nicht mehr dabei ist, wird deaktiviert.“ (#881)
  await expect(karte.getByText("deaktiviert", { exact: true })).toBeVisible();
  expect(buyer(await (await page.request.get(`/api/rechnung/${id}/xml`)).text())).toContain("<ram:PersonName>Mara Beispiel</ram:PersonName>");

  // Eine deaktivierte Person wird im neuen Entwurf nicht mehr angeboten
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(page.getByRole("combobox", { name: "Ansprechpartner" })).toHaveCount(0);
});

test("Ansprechpartner: der einzige aktive ist in Rechnung und Angebot gleich gewählt, bei zweien keiner (#1335)", async () => {
  const kontakt = await kontaktOeffnen("Rheinpixel GmbH");
  const karte = page.getByRole("region", { name: "Ansprechpartner" });
  // Mara Beispielmann ist deaktiviert (#424): Jonas ist danach der einzige aktive
  await karte.getByRole("button", { name: "Ansprechpartner hinzufügen" }).click();
  const neu = karte.getByRole("form", { name: "Neuer Ansprechpartner" });
  await neu.getByLabel("Name").fill("Jonas Muster");
  await neu.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Ansprechpartner angelegt.")).toBeVisible();

  // „Rechnung schreiben“ am Kontakt (#1557): Kunde und Ansprechpartner stehen schon
  await page.getByRole("link", { name: "Rechnung schreiben" }).click();
  await page.waitForURL(/rechnungen\/neu/);
  await warteAufSeite(page);
  await expect(page.getByRole("combobox", { name: "Ansprechpartner" })).toHaveText("Jonas Muster");

  // Angebot: beim Wählen des Kunden ebenso
  await go("/angebote/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(page.getByRole("combobox", { name: "Ansprechpartner" })).toHaveText("Jonas Muster");

  // Zwei aktive: Haben wählt nicht für dich
  await go(kontakt);
  await karte.getByRole("button", { name: "Ansprechpartner hinzufügen" }).click();
  await neu.getByLabel("Name").fill("Lea Beispiel");
  await neu.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Ansprechpartner angelegt.")).toBeVisible();
  await go("/angebote/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(page.getByRole("combobox", { name: "Ansprechpartner" })).toHaveText("Keiner");
});

test("Ansprechpartner: der Standard ist bei mehreren in Rechnung und Angebot gleich gewählt, im Entwurf leerbar; ohne ihn bleibt es bei „Keiner“ (#3880)", async () => {
  const kontakt = await kontaktOeffnen("Rheinpixel GmbH");
  const karte = page.getByRole("region", { name: "Ansprechpartner" });
  const aendern = karte.getByRole("form", { name: "Ansprechpartner ändern" });
  const haken = aendern.getByLabel("Standard für neue Belege");
  const merkmal = karte.getByText("Standard", { exact: true });
  // Jonas Muster und Lea Beispiel sind aktiv (#1335), Mara Beispielmann ist deaktiviert (#424)
  async function standardSetzen(name: string, an: boolean) {
    await karte.getByRole("button", { name: `${name} ändern` }).click();
    await haken.setChecked(an);
    await aendern.getByRole("button", { name: "Speichern" }).click();
    await expect(aendern).toHaveCount(0);
    await expect(merkmal).toHaveCount(an ? 1 : 0);
  }
  await expect(merkmal).toHaveCount(0);
  await standardSetzen("Lea Beispiel", true);

  // „Rechnung schreiben“ am Kontakt und Wahl des Kunden im Angebot
  await page.getByRole("link", { name: "Rechnung schreiben" }).click();
  await page.waitForURL(/rechnungen\/neu/);
  await warteAufSeite(page);
  const feld = page.getByRole("combobox", { name: "Ansprechpartner" });
  await expect(feld).toHaveText("Lea Beispiel");
  await go("/angebote/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(feld).toHaveText("Lea Beispiel");

  // Im Entwurf leerbar: Nach dem Speichern bleibt es bei „Keiner“
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(feld).toHaveText("Lea Beispiel");
  await pickOption(feld, "Keiner");
  await bezeichnungFeld(page, 1).fill("Wartung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("300");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await expect(feld).toHaveText("Keiner");

  // Höchstens einer: Jonas löst Lea ab; eine deaktivierte Person hat den Haken nicht
  await go(kontakt);
  // Auch wenn das Neuladen dauert: Das nächste Formular zeigt den gespeicherten Stand, nicht den vorigen
  const spaeter = async (route: Route) => {
    if (route.request().method() === "GET") await new Promise((weiter) => setTimeout(weiter, 1000));
    await route.continue();
  };
  await page.route("**/_serverFn/**", spaeter);
  await standardSetzen("Jonas Muster", true);
  await karte.getByRole("button", { name: "Lea Beispiel ändern" }).click();
  await expect(haken).not.toBeChecked();
  await page.unroute("**/_serverFn/**", spaeter);
  await aendern.getByRole("button", { name: "Abbrechen" }).click();
  await karte.getByRole("button", { name: "Mara Beispielmann ändern" }).click();
  await expect(aendern).toBeVisible();
  await expect(haken).toHaveCount(0);
  await aendern.getByRole("button", { name: "Abbrechen" }).click();

  // Deaktivieren nimmt den Standard weg, Aktivieren bringt ihn nicht zurück
  await karte.getByRole("button", { name: "Jonas Muster deaktivieren" }).click();
  await karte.getByRole("button", { name: "Jonas Muster aktivieren" }).click();
  await expect(karte.getByRole("button", { name: "Jonas Muster deaktivieren" })).toBeVisible();
  await expect(merkmal).toHaveCount(0);

  // Abwählen: Bei zwei aktiven ohne Standard wählt Haben wieder niemanden
  await standardSetzen("Lea Beispiel", true);
  await standardSetzen("Lea Beispiel", false);
  await go("/angebote/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(feld).toHaveText("Keiner");
});

test("Anrede: {anrede} folgt dem gewählten Ansprechpartner in Vorschau und Menü und steht nach dem Festschreiben in der Rechnung (#3129)", async () => {
  await kontaktOeffnen("Alpenblick Media AG");
  const karte = page.getByRole("region", { name: "Ansprechpartner" });
  const neu = karte.getByRole("form", { name: "Neuer Ansprechpartner" });
  for (const [name, anrede] of [
    ["Lena Sommer", "Sehr geehrte Frau Sommer"],
    ["Jonas Winter", ""],
  ] as const) {
    await karte.getByRole("button", { name: "Ansprechpartner hinzufügen" }).click();
    await neu.getByLabel("Name").fill(name);
    if (anrede) await neu.getByLabel("Anrede").fill(anrede);
    await neu.getByRole("button", { name: "Speichern" }).click();
    await expect(neu).toHaveCount(0);
  }

  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  const person = page.getByRole("combobox", { name: "Ansprechpartner" });
  // Zwei aktive Personen: Haben wählt keine, dann gilt „Guten Tag“
  await expect(person).toHaveText("Keiner");
  const kopf = await belegTextFeld(page, "Kopftext");
  await kopf.fill("{anrede}, vielen Dank für Ihren Auftrag.");
  const vorschau = page.getByLabel("Vorschau der Rechnung");
  await expect(vorschau).toContainText("Guten Tag, vielen Dank für Ihren Auftrag.");

  // Wechsel der Person: Die Anrede folgt der Auswahl, auch im Menü der Platzhalter
  await pickOption(person, "Lena Sommer");
  await expect(vorschau).toContainText("Sehr geehrte Frau Sommer, vielen Dank für Ihren Auftrag.");
  const knopf = "Platzhalter für Kopftext über den Positionen";
  await page.getByRole("button", { name: knopf }).click();
  await page
    .getByRole("menu", { name: knopf })
    .getByRole("menuitem", { name: /^Kunde und Firma/ })
    .click();
  await expect(page.getByRole("menuitem", { name: /^\{anrede\}/ })).toContainText("Sehr geehrte Frau Sommer");
  await page.keyboard.press("Escape");
  await pickOption(person, "Jonas Winter");
  await expect(vorschau).toContainText("Guten Tag, vielen Dank für Ihren Auftrag.");
  await pickOption(person, "Lena Sommer");
  await expect(vorschau).toContainText("Sehr geehrte Frau Sommer, vielen Dank für Ihren Auftrag.");

  // Festschreiben setzt den Wert in die Rechnung (hier die XML der E-Rechnung); der Platzhalter steht dort nicht mehr
  await bezeichnungFeld(page, 1).fill("Wartung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("300");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await expect(page.getByRole("combobox", { name: "Ansprechpartner" })).toHaveText("Lena Sommer");
  await page.getByRole("button", { name: "Festschreiben" }).first().click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const id = /rechnungen\/([0-9a-f-]{36})/.exec(page.url())![1];
  const xml = await (await page.request.get(`/api/rechnung/${id}/xml`)).text();
  expect(xml).toContain("Sehr geehrte Frau Sommer, vielen Dank für Ihren Auftrag.");
  expect(xml).not.toContain("{anrede}");
});

test("Anrede am Kontakt: {anrede} nimmt sie in der Vorschau, wenn keine Person gewählt ist (#3847)", async () => {
  await kontaktOeffnen("Rheinpixel GmbH");
  const formular = page.getByRole("form", { name: "Kontakt", exact: true });
  await formular.getByLabel("Anrede").fill("Hallo Rheinpixel-Team");
  await formular.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Gespeichert. Die vorige Fassung bleibt als Version erhalten.")).toBeVisible();
  await expect(formular.getByLabel("Anrede")).toHaveValue("Hallo Rheinpixel-Team");

  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await (await belegTextFeld(page, "Kopftext")).fill("{anrede}, vielen Dank für Ihren Auftrag.");
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText("Hallo Rheinpixel-Team, vielen Dank für Ihren Auftrag.");
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  // Der Kontakt mit den Ansprechpartnern, darunter eine deaktivierte Person
  await ohneAxeVerstoesse(page, [await kontaktOeffnen("Rheinpixel GmbH")]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
