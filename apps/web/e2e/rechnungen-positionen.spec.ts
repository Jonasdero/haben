import { expect, type Page, test } from "@playwright/test";
import { abzugEinspielen } from "./abzug.ts";
import { axeVerstoesse, bestaetigen, CUSTOMERS, durchlaufSeite, editorMenue, enterFreeText, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, warteAufHydrierung } from "./warten.ts";

/**
 * Positionskopien in den drei Editoren und Zeiteinträge mit ihrer Abrechnung, mit eigenem Server und dem Abzug aus
 * rechnungen.spec.ts. Die Zeiteinträge stehen hier, damit rechnungen-abrechnung unter 240 s bleibt (e2e/dauern.ts).
 */
let sitzung: string;
let page: Page;
let pageErrors: string[] = [];
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  sitzung = await abzugEinspielen("rechnungen", "rechnungen-positionen");
  ({ page, pageErrors } = await durchlaufSeite(browser, sitzung));
});
test.afterAll(async () => {
  await page?.context().close();
});

const go = (path: string) => gehe(page, path);
const positionen = (page: Page) => page.getByRole("region", { name: "Positionen", exact: true });
const beschreibung = (page: Page, nr: string) => positionen(page).getByLabel(`Bezeichnung Position ${nr}`, { exact: true });
const preis = (page: Page, nr: string) => positionen(page).getByLabel(new RegExp(`^Einzelpreis (?:netto |brutto )?Position ${nr} in Euro$`));
const menue = (page: Page, nr: string) => positionen(page).getByRole("button", { name: `Mehr zu Position ${nr}`, exact: true });

async function kopieren(page: Page, nr: string) {
  await menue(page, nr).click();
  await page.getByRole("menuitem", { name: "Duplizieren", exact: true }).click();
}

test("Angebot: Hauptposition und Alternative getrennt kopieren, Summe und Nummern prüfen", async () => {
  await gehe(page, "/angebote/neu");
  await beschreibung(page, "1").fill("Beratung");
  await preis(page, "1").fill("100,00");
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 1" }).click();
  await beschreibung(page, "1a").fill("Beratung vor Ort");
  await preis(page, "1a").fill("150,00");

  await kopieren(page, "1");
  await expect(beschreibung(page, "2")).toHaveValue("Beratung");
  await expect(beschreibung(page, "1a")).toHaveValue("Beratung vor Ort");
  await kopieren(page, "1a");
  await expect(beschreibung(page, "1b")).toHaveValue("Beratung vor Ort");
  await expect(positionen(page).getByText("Alternative", { exact: true })).toHaveCount(2);
  await expect(positionen(page).locator(".summen-gesamt")).toContainText(/238,00\s*€/);
});

test("Rechnung: eine Position kopieren, unabhängig bearbeiten und als Entwurf speichern", async () => {
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, `${CUSTOMERS[0]!.name} · ${CUSTOMERS[0]!.city}`);
  await beschreibung(page, "1").fill("Wartung");
  await positionen(page).getByLabel("Menge Position 1").fill("2,5");
  await preis(page, "1").fill("120,00");

  // Alle Angaben der Kopie, Überschrift und Zwischensumme: positionszeilen.test.ts (Position duplizieren)
  await kopieren(page, "1");
  await expect(beschreibung(page, "2")).toHaveValue("Wartung");
  await expect(positionen(page).getByLabel("Menge Position 2")).toHaveValue("2,5");
  await expect(preis(page, "2")).toHaveValue("120,00");
  await expect(positionen(page).locator(".line-net-value")).toHaveText([/300,00\s*€/, /300,00\s*€/]);

  await beschreibung(page, "2").fill("Wartung vor Ort");
  await expect(beschreibung(page, "1")).toHaveValue("Wartung");
  await kopieren(page, "2");
  await positionen(page).getByRole("button", { name: "Position 3 entfernen" }).click();
  await expect(beschreibung(page, "3")).toHaveCount(0);

  const serverFunktion = /\/_serverFn\//;
  const antwort = Promise.withResolvers<void>();
  await page.route(serverFunktion, async (route) => {
    if (route.request().method() === "POST") await antwort.promise;
    await route.fallback();
  });
  try {
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(menue(page, "1")).toBeDisabled();
  } finally {
    antwort.resolve();
  }
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await page.unroute(serverFunktion);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(beschreibung(page, "1")).toHaveValue("Wartung");
  await expect(beschreibung(page, "2")).toHaveValue("Wartung vor Ort");
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen(?:\?|$)/);
});

test("Wiederkehrende Rechnung: Menü am Handy per Tastatur und Touch bedienen", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: sitzung, viewport: { width: 375, height: 812 }, hasTouch: true });
  try {
    const page = await context.newPage();
    await gehe(page, "/rechnungen/wiederkehrend/neu");
    await enterFreeText(beschreibung(page, "1"), "Monatliche Wartung");
    await preis(page, "1").fill("80,00");
    await menue(page, "1").press("Enter");
    const aktion = page.getByRole("menuitem", { name: "Duplizieren", exact: true });
    await expect(aktion).toBeFocused();
    expect(await axeVerstoesse(page, ["aria-required-children", "aria-required-parent", "button-name"])).toEqual([]);
    await aktion.press("Enter");
    await expect(menue(page, "1")).toBeFocused();
    await expect(beschreibung(page, "2")).toHaveValue("Monatliche Wartung");
    await expect(preis(page, "2")).toHaveValue("80,00");

    await menue(page, "2").tap();
    await aktion.tap();
    await expect(beschreibung(page, "3")).toHaveValue("Monatliche Wartung");

    await page.locator("summary").filter({ hasText: "Am Termin" }).click();
    await page.getByLabel("Vorlage aktiv", { exact: true }).uncheck();
    await page.getByLabel("Name der Vorlage", { exact: true }).fill("Monatlicher Support");
    await kundeWaehlen(page, `${CUSTOMERS[0]!.name} · ${CUSTOMERS[0]!.city}`);
    await page.getByRole("button", { name: "Vorlage anlegen" }).click();
    await page.waitForURL(/\/rechnungen\/wiederkehrend\/[0-9a-f-]{36}$/);
    await page.reload();
    await warteAufHydrierung(page);
    await expect(beschreibung(page, "3")).toHaveValue("Monatliche Wartung");
    await editorMenue(page, "Vorlage löschen");
    await bestaetigen(page, "Vorlage löschen");
    await page.waitForURL(/\/rechnungen\/wiederkehrend(?:\?|$)/);
  } finally {
    await context.close();
  }
});

test("Auftragsbestätigung: Position kopieren, unabhängig bearbeiten und Summen prüfen", async () => {
  await gehe(page, "/auftragsbestaetigungen/neu");
  await positionen(page).getByLabel("Artikelnummer Position 1 (optional)").fill("AB-10");
  await beschreibung(page, "1").fill("Montage");
  await positionen(page).getByLabel("Menge Position 1").fill("2");
  await preis(page, "1").fill("100,00");
  await positionen(page).getByLabel("Rabatt Position 1, Prozent oder Betrag").fill("10 %");

  await kopieren(page, "1");
  await expect(positionen(page).getByLabel("Artikelnummer Position 2 (optional)")).toHaveValue("AB-10");
  await expect(beschreibung(page, "2")).toHaveValue("Montage");
  await expect(positionen(page).getByLabel("Menge Position 2")).toHaveValue("2");
  await expect(preis(page, "2")).toHaveValue("100,00");
  await expect(positionen(page).getByLabel("Rabatt Position 2, Prozent oder Betrag")).toHaveValue("10 %");
  await expect(positionen(page).locator(".summen-gesamt")).toContainText(/428,40\s*€/);

  await beschreibung(page, "2").fill("Montage vor Ort");
  await expect(beschreibung(page, "1")).toHaveValue("Montage");
});

test("Freier Lieferschein: Position kopieren und Überschrift am Original lassen", async () => {
  await gehe(page, "/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
  await page.waitForURL(/\/lieferscheine\/[0-9a-f-]{36}$/);
  await warteAufHydrierung(page);

  await positionen(page).getByLabel("Artikelnummer Position 1 (optional)").fill("LS-10");
  await beschreibung(page, "1").fill("Hardware-Paket");
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await positionen(page).getByLabel("Beschreibung zu Position 1 (optional)").fill("Mit Netzteil");
  await positionen(page).getByLabel("Menge Position 1").fill("3");
  await menue(page, "1").click();
  await page.getByRole("menuitem", { name: "Überschrift darüber einfügen" }).click();
  await positionen(page).getByLabel("Überschrift über Position 1", { exact: true }).fill("Paket A");

  await kopieren(page, "1");
  await expect(positionen(page).getByLabel("Überschrift über Position 2", { exact: true })).toHaveCount(0);
  await expect(positionen(page).getByLabel("Artikelnummer Position 2 (optional)")).toHaveValue("LS-10");
  await expect(beschreibung(page, "2")).toHaveValue("Hardware-Paket");
  await expect(positionen(page).getByLabel("Beschreibung zu Position 2 (optional)")).toHaveValue("Mit Netzteil");
  await expect(positionen(page).getByLabel("Menge Position 2")).toHaveValue("3");

  await beschreibung(page, "2").fill("Ersatzteil");
  await expect(beschreibung(page, "1")).toHaveValue("Hardware-Paket");
});

test("Leistungen: Eintrag mit eigenem Stundensatz anlegen, ändern, nach Kunde filtern und löschen (#417)", async () => {
  await go("/leistungen");
  // Die Seite heißt Zeiteinträge, die Adresse bleibt /leistungen (#1253)
  await expect(page.getByRole("heading", { level: 1, name: "Zeiteinträge" })).toBeVisible();
  await expect(page).toHaveTitle("Zeiteinträge · Haben");
  await expect(page.getByText("Hier stehen deine Zeiteinträge je Kunde.")).toBeVisible();
  await page.locator(".page-head").getByRole("button", { name: "Neuer Eintrag" }).click();
  const neu = page.getByRole("form", { name: "Neuer Eintrag" });
  await neu.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
  await neu.getByLabel("Dauer", { exact: true }).fill("1:30");
  await neu.getByLabel(/Stundensatz/).fill("95");
  await neu.getByLabel(/Tätigkeit/).fill("Konzept Datenmodell");
  await neu.getByLabel(/Projekt/).fill("Relaunch Shop");
  await neu.getByLabel(/Abrechenbare Dauer/).fill("1:00");
  await neu.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText("Eintrag angelegt.")).toBeVisible();

  const liste = page.getByRole("region", { name: "Leistungsliste" });
  await expect(liste).toContainText("Rheinpixel GmbH");
  await expect(liste).toContainText("Konzept Datenmodell");
  await expect(liste).toContainText("1:30 Std.");
  await expect(liste).toContainText("Relaunch Shop");
  // Berechnet wird die abrechenbare Stunde, nicht die erfassten 90 Minuten
  await expect(liste).toContainText("abr. 1:00");
  await expect(liste.getByTitle("abrechenbar")).toHaveText("abr.");
  await expect(liste).toContainText("95,00");
  await expect(liste).not.toContainText("142,50");
  // Kopf und Zeilen teilen das Raster: „Betrag“ steht rechtsbündig über dem Betrag, nicht über den Knöpfen (#1547)
  const kopfBetrag = await liste.locator(".table-row.head > div", { hasText: "Betrag" }).boundingBox();
  const zelleBetrag = await liste.locator(".table-row:not(.head) > .num").nth(2).boundingBox();
  expect(Math.round(kopfBetrag!.x + kopfBetrag!.width)).toBe(Math.round(zelleBetrag!.x + zelleBetrag!.width));
  // Mit Eintrag: keine axe-Verstöße, am Handy nicht breiter als der Bildschirm
  await ohneAxeVerstoesse(page, ["/leistungen"]);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Dauer unlesbar: Meldung, nichts gespeichert
  await liste.getByRole("button", { name: /bearbeiten/ }).click();
  const aendern = page.getByRole("form", { name: "Eintrag ändern" });
  await aendern.getByLabel("Dauer", { exact: true }).fill("abc");
  await aendern.getByRole("button", { name: "Speichern" }).click();
  await expect(aendern.getByLabel("Dauer", { exact: true })).toHaveAccessibleDescription(/Die Dauer ist nicht lesbar/);
  await aendern.getByLabel("Dauer", { exact: true }).fill("2");
  await aendern.getByLabel(/Abrechenbare Dauer/).fill("");
  await aendern.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Eintrag gespeichert.")).toBeVisible();
  await expect(liste).toContainText("2:00 Std.");
  await expect(liste).toContainText("190,00");

  const filter = page.getByRole("search", { name: "Zeiteinträge filtern" });
  await expect(filter.getByLabel("Kunde").getByRole("option", { name: "Nordwerk Software GmbH" })).toHaveCount(0);
  const stand = filter.getByRole("group", { name: "Stand" });
  const alle = stand.getByRole("link", { name: "Alle", exact: true });
  await expect(alle).toHaveAttribute("aria-current", "page");
  const jetzt = Date.now();
  await page.clock.install({ time: jetzt });
  await page.clock.pauseAt(jetzt + 1000);
  await filter.getByLabel("Projekt").fill("Shop");
  await expect(alle).toHaveAttribute("aria-current", "page");
  await expect(alle).toHaveClass(/\bactive\b/);
  const abgerechnet = stand.getByRole("link", { name: "Abgerechnet", exact: true });
  const neuerTab = page.context().waitForEvent("page");
  await abgerechnet.click({ modifiers: ["ControlOrMeta"] });
  const ziel = await neuerTab;
  await page.clock.runFor(350);
  await expect(ziel).toHaveURL(
    (url) => url.pathname === "/leistungen" && url.searchParams.get("projekt") === "Shop" && url.searchParams.get("stand") === "abgerechnet",
  );
  await expect(page).toHaveURL((url) => url.searchParams.get("projekt") === "Shop" && !url.searchParams.has("stand"));
  await ziel.close();
  await expect(filter.getByRole("status")).toHaveText("1 Zeiteintrag");
  await expect(liste).toContainText("Konzept Datenmodell");
  await filter.getByLabel("Tätigkeit").fill("Konzept");
  await abgerechnet.click();
  await page.clock.runFor(350);
  await page.clock.resume();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("projekt") === "Shop" && url.searchParams.get("taetigkeit") === "Konzept" && url.searchParams.get("stand") === "abgerechnet",
  );
  await expect(abgerechnet).toHaveAttribute("aria-current", "page");
  await expect(stand.locator("[aria-current]")).toHaveCount(1);
  await expect(filter.getByRole("status")).toHaveText("0 von 1 Zeiteintrag");
  await expect(liste).toContainText("Keine Einträge für diesen Filter.");
  await liste.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(liste).toContainText("Konzept Datenmodell");

  // Nicht abrechenbar: erfasst, aber ohne Betrag
  await liste.getByRole("button", { name: /bearbeiten/ }).click();
  await page
    .getByRole("form", { name: "Eintrag ändern" })
    .getByLabel(/Nicht abrechenbar/)
    .check();
  await page.getByRole("form", { name: "Eintrag ändern" }).getByRole("button", { name: "Speichern" }).click();
  await expect(liste).toContainText("nicht abrechenbar");
  await expect(liste).toContainText("davon abrechenbar 0:00 Std. mit 0,00");

  // Löschen fragt vorher nach; Abbrechen löscht nichts
  await liste.getByRole("button", { name: /löschen/ }).click();
  const dialog = page.getByRole("dialog", { name: "Eintrag löschen?" });
  await expect(dialog).toContainText("Rheinpixel GmbH");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(liste).toContainText("Konzept Datenmodell");
  await liste.getByRole("button", { name: /löschen/ }).click();
  await page.getByRole("dialog", { name: "Eintrag löschen?" }).getByRole("button", { name: "Löschen" }).click();
  await expect(page.getByText("Eintrag gelöscht.")).toBeVisible();
  await expect(page.getByText("Hier stehen deine Zeiteinträge je Kunde.")).toBeVisible();
});

test("Leistungen mit Von und Bis: anlegen, Meldung über Mitternacht, ändern, zurück auf Dauer (#2572)", async () => {
  await go("/leistungen");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Eintrag" }).click();
  const neu = page.getByRole("form", { name: "Neuer Eintrag" });
  await neu.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
  await neu.getByRole("radio", { name: "Von/Bis" }).check();
  await expect(neu.getByLabel("Dauer", { exact: true })).toHaveCount(0);
  await neu.getByLabel("Von", { exact: true }).fill("22:00");
  await neu.getByLabel("Bis", { exact: true }).fill("1:00");
  await neu.getByRole("button", { name: "Anlegen" }).click();
  const bisFeld = neu.getByLabel("Bis", { exact: true });
  await expect(bisFeld).toHaveAccessibleDescription(/zwei Einträge/);
  await expect(bisFeld).toBeFocused();
  await neu.getByLabel("Von", { exact: true }).fill("9:00");
  await neu.getByLabel("Bis", { exact: true }).fill("10:30");
  await expect(neu).toContainText("Dauer: 1:30 Std.");
  await neu.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText("Eintrag angelegt.")).toBeVisible();

  const liste = page.getByRole("region", { name: "Leistungsliste" });
  await expect(liste).toContainText("9:00–10:30");
  await expect(liste).toContainText("1:30 Std.");
  await ohneAxeVerstoesse(page, ["/leistungen"]);
  await page.setViewportSize({ width: 1440, height: 900 });

  await liste.getByRole("button", { name: /bearbeiten/ }).click();
  const aendern = page.getByRole("form", { name: "Eintrag ändern" });
  await expect(aendern.getByLabel("Von", { exact: true })).toHaveValue("9:00");
  await aendern.getByLabel("Bis", { exact: true }).fill("11:00");
  await aendern.getByRole("button", { name: "Speichern" }).click();
  await expect(liste).toContainText("9:00–11:00");
  await expect(liste.getByRole("button", { name: /9:00–11:00 bearbeiten/ })).toBeVisible();

  await liste.getByRole("button", { name: /bearbeiten/ }).click();
  await aendern.getByRole("radio", { name: "Nur Dauer" }).check();
  // Die Dauer folgt Von und Bis, nicht dem zuletzt gespeicherten Stand
  await expect(aendern.getByLabel("Dauer", { exact: true })).toHaveValue("2:00");
  await aendern.getByRole("button", { name: "Speichern" }).click();
  await expect(liste).toContainText("2:00 Std.");
  await expect(liste).not.toContainText("9:00–11:00");

  // Aufräumen: Die folgenden Tests beginnen ohne Einträge
  await liste.getByRole("button", { name: /löschen/ }).click();
  await page.getByRole("dialog", { name: "Eintrag löschen?" }).getByRole("button", { name: "Löschen" }).click();
  await expect(page.getByText("Eintrag gelöscht.")).toBeVisible();
});

test("Leistungen abrechnen: Filter und Kästchen, Vorschau, Rechnungsentwurf nur mit den gewählten Einträgen, nicht zweimal abrechenbar, Stundennachweis im Entwurf ansehen und als Anhang (#417, #1933, #2397)", async () => {
  await go("/leistungen");
  const eintraege: [string, string, string, boolean][] = [
    ["1:30", "Konzept Datenmodell", "Relaunch Shop", false],
    ["2:00", "Entwicklung Warenkorb", "Relaunch Shop", false],
    ["1:00", "Rufbereitschaft", "Wartung", false],
    ["0:45", "Interne Abstimmung", "", true],
  ];
  for (const [dauer, text, projekt, intern] of eintraege) {
    await page.locator(".page-head").getByRole("button", { name: "Neuer Eintrag" }).click();
    const neu = page.getByRole("form", { name: "Neuer Eintrag" });
    await neu.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
    await neu.getByLabel("Dauer", { exact: true }).fill(dauer);
    await neu.getByLabel(/Stundensatz/).fill("95");
    await neu.getByLabel(/Tätigkeit/).fill(text);
    if (projekt) await neu.getByLabel(/Projekt/).fill(projekt);
    if (intern) await neu.getByLabel(/Nicht abrechenbar/).check();
    await neu.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByText("Eintrag angelegt.")).toBeVisible();
  }

  const liste = page.getByRole("region", { name: "Leistungsliste" });
  const filter = page.getByRole("search", { name: "Zeiteinträge filtern" });
  const zeile = (text: string) => liste.locator(".table-row").filter({ hasText: text });

  // Projekt und Tätigkeit filtern ohne Rücksicht auf Groß- und Kleinschreibung und stehen in der Adresse
  await filter.getByLabel("Projekt").fill("WARTUNG");
  await expect(liste).toContainText("Rufbereitschaft");
  await expect(liste).not.toContainText("Konzept Datenmodell");
  await expect(page).toHaveURL(/projekt=WARTUNG/);
  await filter.getByLabel("Projekt").fill("");
  await filter.getByLabel("Tätigkeit").fill("warenkorb");
  await expect(liste).not.toContainText("Rufbereitschaft");
  await expect(liste).toContainText("Entwicklung Warenkorb");
  await filter.getByLabel("Tätigkeit").fill("");
  await expect(liste).toContainText("Rufbereitschaft");

  // Abrechnen ohne Kunden zeigt je Kunde die offene, abrechenbare Zeit (#2552); der Stand ist fest „offen“
  await page.getByRole("button", { name: "Abrechnen", exact: true }).click();
  const abrechnen = page.getByRole("form", { name: "Leistungen abrechnen" });
  await expect(abrechnen.locator(".table-row").filter({ hasText: "Rheinpixel GmbH" })).toContainText(/3 Einträge.*4:30 Std\..*427,50/);
  await expect(filter.getByRole("button", { name: "Offen" })).toHaveAttribute("aria-pressed", "true");
  await expect(filter.getByRole("button", { name: "Abgerechnet" })).toBeDisabled();
  // „Filter zurücksetzen“ im neuen Tab lässt die laufende Abrechnung im ursprünglichen Tab offen.
  await filter.getByLabel("Tätigkeit").fill("Kein solcher Eintrag");
  await expect(filter.getByRole("status")).toHaveText("0 von 4 Zeiteinträgen");
  const ruecksetzen = liste.getByRole("link", { name: "Filter zurücksetzen" });
  const neuerTab = page.context().waitForEvent("page");
  await ruecksetzen.click({ modifiers: ["ControlOrMeta"] });
  const ziel = await neuerTab;
  await expect(ziel).toHaveURL(/\/leistungen$/);
  await ziel.close();
  await expect(abrechnen).toBeVisible();
  await expect(filter.getByLabel("Tätigkeit")).toHaveValue("Kein solcher Eintrag");
  await ruecksetzen.click();
  await expect(abrechnen).toHaveCount(0);
  await expect(filter.getByRole("status")).toHaveText("4 Zeiteinträge");
  await page.getByRole("button", { name: "Abrechnen", exact: true }).click();
  // Einzelne Einträge wählt man mit dem Kunden im Filter
  await filter.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
  // Die offenen, abrechenbaren Einträge sind gewählt, der interne fehlt: 4,5 Std. zu 95,00 € = 427,50 €
  await expect(liste.getByRole("checkbox", { name: /Eintrag vom .* abrechnen/ })).toHaveCount(3);
  await expect(liste.getByText("Interne Abstimmung")).toHaveCount(0);
  await expect(abrechnen).toContainText("3 Einträge gewählt, 4:30 Std., zusammen 427,50");

  // Der Filter grenzt ein und wählt wieder alle; ein abgehaktes Kästchen nimmt den Eintrag heraus
  await filter.getByLabel("Projekt").fill("shop");
  await expect(liste.getByRole("checkbox", { name: /Eintrag vom .* abrechnen/ })).toHaveCount(2);
  await expect(abrechnen).toContainText("2 Einträge gewählt, 3:30 Std., zusammen 332,50");
  await zeile("Entwicklung Warenkorb")
    .getByRole("checkbox", { name: /abrechnen/ })
    .uncheck();
  await expect(abrechnen).toContainText("1 Eintrag gewählt, 1:30 Std., zusammen 142,50");
  await abrechnen.getByRole("button", { name: "Rechnungsentwurf anlegen" }).click();

  // Der Entwurf zeigt, aus welchen Einträgen er entstanden ist: nur aus dem gewählten
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}/);
  const nachweis = page.getByRole("region", { name: "Enthaltene Leistungen" });
  await expect(nachweis).toContainText("Konzept Datenmodell");
  await expect(nachweis).not.toContainText("Entwicklung Warenkorb");
  await expect(nachweis).not.toContainText("Rufbereitschaft");
  await expect(nachweis).not.toContainText("Interne Abstimmung");
  // Den Stundennachweis gibt es schon im Entwurf zum Ansehen, in einem eigenen Tab, ohne Nummer (#2397); Inhalt und
  // Entwurfsvermerk prüfen stundennachweis.test.ts hier und in packages/dokumente
  const ansehen = nachweis.getByRole("link", { name: "Stundennachweis ansehen" });
  await expect(ansehen).toHaveAttribute("target", "_blank");
  const entwurfsNachweis = await page.request.get((await ansehen.getAttribute("href"))!);
  expect(entwurfsNachweis.headers()["content-type"]).toBe("application/pdf");
  expect(entwurfsNachweis.headers()["content-disposition"]).toMatch(/^inline; filename\*=UTF-8''Stundennachweis-Entwurf-\d{4}-\d{2}-\d{2}\.pdf$/);
  // Die Position nennt den Stundennachweis schon im Entwurf als Anlage (#2398)
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Leistungen");
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue(
    "Projekt: Relaunch Shop\nEinzelaufstellung im Stundennachweis zu dieser Rechnung (Anlage)",
  );

  // Zurück in der Liste: der abgerechnete Eintrag ist verknüpft und nicht mehr änderbar, die übrigen bleiben offen
  await go("/leistungen");
  await expect(liste.getByRole("link", { name: "Rechnungsentwurf" })).toHaveCount(1);
  // Statt gesperrter Knöpfe ohne sichtbaren Grund fehlen sie; die Zeile sagt, was zu tun ist (#2110)
  await expect(zeile("Konzept Datenmodell").getByRole("button", { name: /bearbeiten|löschen/ })).toHaveCount(0);
  await expect(zeile("Konzept Datenmodell")).toContainText("Rechnungsentwurf: zum Ändern den Entwurf löschen");
  await expect(zeile("Entwicklung Warenkorb").getByRole("button", { name: /bearbeiten/ })).toBeEnabled();
  await expect(zeile("Interne Abstimmung").getByRole("button", { name: /bearbeiten/ })).toBeEnabled();
  await filter.getByRole("link", { name: "Abgerechnet" }).click();
  await expect(liste).toContainText("Konzept Datenmodell");
  await expect(liste).not.toContainText("Interne Abstimmung");

  // Das zweite Abrechnen bietet nur noch die offenen an; danach findet ein drittes nichts mehr
  await page.getByRole("button", { name: "Abrechnen", exact: true }).click();
  await filter.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
  const zweites = page.getByRole("form", { name: "Leistungen abrechnen" });
  await expect(liste.getByRole("checkbox", { name: /abrechnen/ })).toHaveCount(2);
  await expect(zweites).toContainText("2 Einträge gewählt, 3:00 Std., zusammen 285,00");
  await zweites.getByRole("button", { name: "Rechnungsentwurf anlegen" }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}/);

  // Festgeschrieben hängt der Stundennachweis als PDF an, gesperrt wie die Rechnung (#417); die Wahl beim Versand prüft
  // der Test „Anhänge an der Rechnung“ in rechnungen-abrechnung.spec.ts, den Nachweis darin stundennachweis.test.ts
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const nummer = (await page.getByRole("heading", { level: 1 }).textContent())!.replace("Rechnung ", "").trim();
  const datei = `Stundennachweis-${nummer.replace(/[\\/:*?"<>|\s]+/g, "-")}.pdf`;
  const anhaenge = page.getByRole("region", { name: "Anhänge" });
  await expect(anhaenge.getByRole("link", { name: `${datei} (öffnet in neuem Tab)`, exact: true })).toBeVisible();
  await expect(anhaenge.getByRole("button", { name: /entfernen/ })).toHaveCount(0);
  // Festgeschrieben ist der Nachweis ein Anhang; die Aktion des Entwurfs fällt weg
  await expect(page.getByRole("region", { name: "Enthaltene Leistungen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Stundennachweis ansehen" })).toHaveCount(0);
  const pdf = await page.request.get((await anhaenge.getByRole("link", { name: `${datei} herunterladen` }).getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await go("/leistungen");
  await page.getByRole("button", { name: "Abrechnen", exact: true }).click();
  await filter.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
  const noch = page.getByRole("form", { name: "Leistungen abrechnen" });
  await expect(noch).toContainText("keine offenen, abrechenbaren Einträge");
  await expect(liste.getByRole("checkbox")).toHaveCount(0);
  await expect(noch.getByRole("button", { name: "Rechnungsentwurf anlegen" })).toBeDisabled();
});

test("Mehrere Kunden in einem Durchgang abrechnen: je Kunde ein Entwurf, ohne Satz mit Grund im Ergebnis (#2552)", async () => {
  await go("/leistungen");
  for (const [kunde, satz] of [
    ["Rheinpixel GmbH", "95"],
    ["Alpenblick Media AG", "120"],
    ["Nordwerk Software GmbH", ""],
  ] as const) {
    await page.locator(".page-head").getByRole("button", { name: "Neuer Eintrag" }).click();
    const neu = page.getByRole("form", { name: "Neuer Eintrag" });
    await neu.getByLabel("Kunde").selectOption({ label: kunde });
    await neu.getByLabel("Dauer", { exact: true }).fill("2:00");
    if (satz) await neu.getByLabel(/Stundensatz/).fill(satz);
    await neu.getByLabel(/Tätigkeit/).fill("Monatsbetreuung");
    await neu.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByText("Eintrag angelegt.")).toBeVisible();
  }
  await page.getByRole("button", { name: "Abrechnen", exact: true }).click();
  const abrechnen = page.getByRole("form", { name: "Leistungen abrechnen" });
  const zeile = (kunde: string) => abrechnen.locator(".table-row").filter({ hasText: kunde });
  await expect(zeile("Alpenblick Media AG")).toContainText(/1 Eintrag.*2:00 Std\..*240,00/);
  await expect(zeile("Nordwerk Software GmbH")).toContainText("fehlt der Stundensatz");
  await abrechnen.getByRole("button", { name: "Entwürfe anlegen" }).click();

  const ergebnis = abrechnen.getByRole("region", { name: "Ergebnis" });
  await expect(ergebnis).toContainText("2 von 3 Entwürfen angelegt");
  await expect(ergebnis.getByRole("link", { name: "Rechnungsentwurf öffnen" })).toHaveCount(2);
  await expect(ergebnis.getByRole("listitem").filter({ hasText: "Nordwerk Software GmbH" })).toContainText("fehlt der Stundensatz");
  // Abgerechnete Kunden verschwinden aus der Übersicht, der ohne Satz bleibt
  await expect(zeile("Rheinpixel GmbH")).toHaveCount(0);
  await expect(zeile("Nordwerk Software GmbH")).toBeVisible();
  // Der übrige Eintrag lässt sich aus der Liste löschen, das Ergebnis der Abrechnung bleibt stehen
  await page
    .getByRole("region", { name: "Leistungsliste" })
    .locator(".table-row")
    .filter({ hasText: "Nordwerk Software GmbH" })
    .getByRole("button", { name: /löschen/ })
    .click();
  await page.getByRole("dialog", { name: "Eintrag löschen?" }).getByRole("button", { name: "Löschen" }).click();
  await expect(page.getByText("Eintrag gelöscht.")).toBeVisible();
  await ergebnis.getByRole("listitem").filter({ hasText: "Alpenblick Media AG" }).getByRole("link").click();
  await expect(page.getByRole("region", { name: "Enthaltene Leistungen" })).toContainText("Monatsbetreuung");
});

test("Leistungen: Eine alte Meldung des Formulars bleibt nicht neben der Meldung am Feld stehen (#2572)", async () => {
  await go("/leistungen");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Eintrag" }).click();
  const neu = page.getByRole("form", { name: "Neuer Eintrag" });
  await neu.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
  await neu.getByLabel("Dauer", { exact: true }).fill("1:30");
  await neu.getByLabel(/Stundensatz/).fill("abc");
  await neu.getByRole("button", { name: "Anlegen" }).click();
  await expect(neu.getByRole("alert")).toBeVisible();
  await neu.getByLabel(/Stundensatz/).fill("");
  await neu.getByRole("radio", { name: "Von/Bis" }).check();
  await neu.getByLabel("Von", { exact: true }).fill("22:00");
  await neu.getByLabel("Bis", { exact: true }).fill("1:00");
  await neu.getByRole("button", { name: "Anlegen" }).click();
  await expect(neu.getByLabel("Bis", { exact: true })).toHaveAccessibleDescription(/zwei Einträge/);
  await expect(neu.getByRole("alert")).toHaveCount(0);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});

test("Zeiteintrag mit Artikel: Satz aus dem Artikel, je Artikel eine Position im Entwurf (#2920)", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const artikel = page.getByRole("form", { name: "Neuer Artikel" });
  await artikel.getByLabel("Bezeichnung").fill("Beratung je Stunde");
  await artikel.getByLabel("Einheit").selectOption("Std.");
  await artikel.getByLabel("Preis (€)").fill("120,00");
  await artikel.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.locator(".table-row").filter({ hasText: "Beratung je Stunde" })).toBeVisible();

  await go("/leistungen");
  for (const [dauer, mitArtikel] of [
    ["2:00", true],
    ["1:00", false],
  ] as const) {
    await page.locator(".page-head").getByRole("button", { name: "Neuer Eintrag" }).click();
    const neu = page.getByRole("form", { name: "Neuer Eintrag" });
    await neu.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
    await neu.getByLabel("Dauer", { exact: true }).fill(dauer);
    await neu.getByLabel(/Projekt/).fill("Artikelprojekt");
    if (mitArtikel) {
      const wahl = neu.getByLabel("Artikel (optional)");
      await wahl.selectOption((await wahl.locator("option", { hasText: "Beratung je Stunde" }).getAttribute("value"))!);
      await expect(neu.getByLabel(/Stundensatz/)).toBeDisabled();
      await expect(neu.getByLabel(/Stundensatz/)).toHaveValue("120,00");
      expect(await axeVerstoesse(page)).toEqual([]);
    } else await neu.getByLabel(/Stundensatz/).fill("95");
    await neu.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByText("Eintrag angelegt.")).toBeVisible();
  }

  await page.getByRole("button", { name: "Abrechnen", exact: true }).click();
  const filter = page.getByRole("search", { name: "Zeiteinträge filtern" });
  await filter.getByLabel("Kunde").selectOption({ label: "Rheinpixel GmbH" });
  await filter.getByLabel("Projekt").fill("Artikelprojekt");
  const abrechnen = page.getByRole("form", { name: "Leistungen abrechnen" });
  await expect(abrechnen).toContainText("2 Einträge gewählt, 3:00 Std., zusammen 335,00");
  await expect(abrechnen).toContainText("Position: Beratung je Stunde, 2 Std. zu 120,00");
  await abrechnen.getByRole("button", { name: "Rechnungsentwurf anlegen" }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}/);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Leistungen");
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Beratung je Stunde");
});
