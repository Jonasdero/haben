import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { day } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { HANDY } from "./kopfzeile.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, editorMenue, kundeWaehlen, ohneAxeVerstoesse, searchCombobox, trefferliste } from "./einrichtung.ts";
import { belegTextFeld } from "./editor-abschnitte.ts";
import { footerAction, optionList, pickAndClear } from "./pick-option.ts";
import { gehe, mitServerAufrufen, serverAufrufe, warteAufSeite } from "./warten.ts";
import { abzugEinspielen } from "./abzug.ts";
import { bezeichnungFeld } from "./positionen.ts";

/**
 * Abschnitt von rechnungen mit eigenem Server und eigener Datenbank (e2e/durchlaeufe.ts), aus rechnungen-artikel
 * geteilt, damit beide unter 240 s bleiben (e2e/dauern.ts): Textbausteine, Textknöpfe, Feldnamen über den Positionen,
 * Absenderzeile und die Suche nach Kunden (#359).
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-textbausteine" satisfies Durchlauf;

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

test("Textbausteine: Kopftext für einen Kunden anlegen und im Rechnungseditor einfügen", async () => {
  await go("/textbausteine");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Textbaustein" }).click();
  const form = page.getByRole("form", { name: "Neuer Textbaustein" });
  await form.getByLabel("Bezeichnung").fill("Bestellnummer Nordwerk");
  await form.getByRole("textbox", { name: "Text", exact: true }).fill("Bestellnummer 4500012345 laut Rahmenvertrag 2026.");
  // Leeres Feld heißt „für alle Kunden“; erst die Wahl macht den Baustein zum Baustein dieses Kunden
  const kundenfeld = form.getByRole("combobox", { name: "Kunde (optional)" });
  await expect(kundenfeld).toHaveAttribute("placeholder", "Für alle Kunden");
  await expect(kundenfeld).toHaveValue("");
  await kundenfeld.fill("Nordwerk");
  await trefferliste(page)
    .getByRole("option", { name: /Nordwerk Software GmbH/ })
    .click();
  await kundenfeld.fill("");
  await kundenfeld.blur();
  await expect(kundenfeld).toHaveValue("");
  await kundenfeld.fill("Nordwerk");
  await trefferliste(page)
    .getByRole("option", { name: /Nordwerk Software GmbH/ })
    .click();
  await expect(form.getByRole("combobox", { name: "Kunde (optional)" })).toHaveValue("Nordwerk Software GmbH · Hamburg");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("region", { name: "Textbausteine" })).toContainText("Bestellnummer Nordwerk");

  const filter = page.getByRole("search", { name: "Textbausteine filtern" });
  await filter.getByRole("searchbox").fill("Kein solcher Textbaustein");
  await expect(filter.getByRole("status")).toContainText("0 von");
  await expect(page).toHaveURL((url) => url.searchParams.get("suche") === "Kein solcher Textbaustein");
  const ruecksetzen = page.getByRole("link", { name: "Filter zurücksetzen" });
  const neuerTab = page.context().waitForEvent("page");
  await ruecksetzen.click({ modifiers: ["ControlOrMeta"] });
  const ziel = await neuerTab;
  await expect(ziel).toHaveURL(/\/textbausteine$/);
  await ziel.close();
  await expect(filter.getByRole("searchbox")).toHaveValue("Kein solcher Textbaustein");
  await ruecksetzen.click();
  await expect(page.getByRole("region", { name: "Textbausteine" })).toContainText("Bestellnummer Nordwerk");

  // Für diesen Kunden steht der Baustein oben; eingefügt wird eine Kopie in den Kopftext, gespeichert wird nichts
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  const kopftext = await belegTextFeld(page, "Kopftext");
  const insert = page.getByLabel("Kopftext aus den Textbausteinen einfügen", { exact: true });
  await insert.click();
  await expect((await optionList(insert)).getByRole("group", { name: "Für diesen Kunden" }).getByRole("option")).toHaveText(["Bestellnummer Nordwerk"]);
  await page.keyboard.press("Escape");
  await pickAndClear(insert, "Bestellnummer Nordwerk");
  await expect(kopftext).toHaveValue("Bestellnummer 4500012345 laut Rahmenvertrag 2026.");
  await expect(insert).toHaveText("Textbaustein einfügen …");
});

test("Textbausteine: Löschen fragt nach, Abbrechen behält den Baustein, Löschen nimmt ihn weg (#1896)", async () => {
  await go("/textbausteine");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Textbaustein" }).click();
  const form = page.getByRole("form", { name: "Neuer Textbaustein" });
  await form.getByLabel("Bezeichnung").fill("Probetext zum Löschen");
  await form.getByRole("textbox", { name: "Text", exact: true }).fill("Nur zum Ausprobieren.");
  await form.getByRole("button", { name: "Anlegen" }).click();
  const liste = page.getByRole("region", { name: "Textbausteine" });
  await expect(liste).toContainText("Probetext zum Löschen");

  await liste.getByRole("button", { name: "Probetext zum Löschen löschen" }).click();
  const dialog = page.getByRole("dialog", { name: "Textbaustein „Probetext zum Löschen“ löschen?" });
  await expect(dialog).toContainText("behalten ihren Text");
  // Aktiv: Der Dialog rät, ihn stattdessen zu archivieren
  await expect(dialog).toContainText("steht danach nicht mehr zur Auswahl");
  await expect(dialog).toContainText("archiviere ihn stattdessen");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(liste).toContainText("Probetext zum Löschen");

  // Archiviert steht er schon nicht mehr zur Auswahl: kein Rat zum Archivieren, löschen geht trotzdem
  await liste.getByRole("button", { name: "Probetext zum Löschen archivieren" }).click();
  // Erst gespeichert verschwindet er aus den aktiven; das Neuladen unten bräche die Anfrage sonst ab
  await expect(liste).not.toContainText("Probetext zum Löschen");
  await page.getByRole("search", { name: "Textbausteine filtern" }).getByRole("link", { name: "Archiviert" }).click();
  await expect(page).toHaveURL(/archiv=true/);
  await page.reload();
  // Erst nach dem Hydrieren öffnet der Knopf die Rückfrage; vorher verpufft der Klick
  await warteAufSeite(page);

  await liste.getByRole("button", { name: "Probetext zum Löschen löschen" }).click();
  await expect(dialog).toContainText("lässt sich danach nicht wiederherstellen");
  await expect(dialog).not.toContainText("archiviere ihn stattdessen");
  await dialog.getByRole("button", { name: "Löschen" }).click();
  await expect(page.getByText("Textbaustein gelöscht.")).toBeVisible();
  await expect(liste).not.toContainText("Probetext zum Löschen");
  // Auch nicht wieder unter den aktiven
  await page.getByRole("search", { name: "Textbausteine filtern" }).getByRole("link", { name: "Aktiv" }).click();
  await expect(liste).not.toContainText("Probetext zum Löschen");
});

test("Bank am Handy: kein globaler Dateiimport im Seitenkopf", async () => {
  const vorher = page.viewportSize();
  await page.setViewportSize(HANDY);
  try {
    await go("/bank");
    const kopf = page.locator(".main > .page-head");
    await expect(kopf.getByRole("heading", { name: "Bank", exact: true })).toBeVisible();
    await expect(kopf.getByRole("button")).toHaveCount(0);
    const ueberlauf = await kopf.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(ueberlauf).toBeLessThanOrEqual(1);
  } finally {
    if (vorher) await page.setViewportSize(vorher);
  }
});

test("Textknöpfe: Auswahl per Knopf und Kürzel auszeichnen, Strg+Z nimmt es zurück, Leiste an der Markierung", async () => {
  await go("/rechnungen/neu");
  const einleitung = await belegTextFeld(page, "Kopftext");
  const fett = page.getByRole("button", { name: "Fett", exact: true });
  await expect(fett).toBeHidden();

  await einleitung.fill("Vielen Dank für Ihren Auftrag");
  await einleitung.focus();
  // Ohne Markierung keine Leiste, auch nicht im Feld
  await expect(fett).toBeHidden();
  await einleitung.evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(17, 20));
  await expect(fett).toBeVisible();
  await fett.click();
  await expect(einleitung).toHaveValue("Vielen Dank für *Ihren* Auftrag");
  await expect(einleitung).toBeFocused();
  await expect(page.locator(".sheet")).toContainText("Vielen Dank für Ihren Auftrag");

  await page.keyboard.press("ControlOrMeta+i");
  await expect(einleitung).toHaveValue("Vielen Dank für *_Ihren_* Auftrag");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(einleitung).toHaveValue("Vielen Dank für *Ihren* Auftrag");
  await einleitung.evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(17, 22));
  await fett.click();
  await expect(einleitung).toHaveValue("Vielen Dank für Ihren Auftrag");

  const verstoesse = await new AxeBuilder({ page }).include(".format-field:focus-within").analyze();
  expect(verstoesse.violations).toEqual([]);

  // Per Tastatur: ein Tabstopp für die Leiste, darin die Pfeiltasten
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  const detail = page.getByLabel("Beschreibung zu Position 1 (optional)");
  await detail.fill("Wartung");
  await detail.focus();
  await detail.evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(0, 7));
  await expect(fett).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(fett).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "Kursiv", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(detail).toHaveValue("_Wartung_");
  await expect(detail).toBeFocused();
});

test("Textknöpfe: Leiste folgt der Markierung und schließt mit Esc", async () => {
  await go("/rechnungen/neu");
  const einleitung = await belegTextFeld(page, "Kopftext");
  const leiste = page.getByRole("toolbar", { name: "Textformatierung" });
  await einleitung.fill("Erstes Wort weit vorn und ein ganz anderes am Ende der Zeile");
  await einleitung.focus();
  const markiere = (start: number, end: number) => einleitung.evaluate((feld: HTMLTextAreaElement, [a, b]) => feld.setSelectionRange(a!, b!), [start, end]);

  await markiere(0, 6);
  await expect(leiste).toBeVisible();
  const links = (await leiste.boundingBox())!;
  const feld = (await einleitung.boundingBox())!;
  // Über der ersten Zeile, also oberhalb des Felds
  expect(links.y + links.height).toBeLessThanOrEqual(feld.y + 12);

  await markiere(50, 55);
  await expect.poll(async () => (await leiste.boundingBox())!.x).toBeGreaterThan(links.x + 100);

  await page.keyboard.press("Escape");
  await expect(leiste).toBeHidden();
  await markiere(0, 6);
  await expect(leiste).toBeVisible();
  await einleitung.evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(3, 3));
  await expect(leiste).toBeHidden();
});

test("Textknöpfe: Doppelklick am rechten Rand markiert das Wort, das dort stand, bevor das Feld den Fokus hatte", async () => {
  await go("/rechnungen/neu");
  const einleitung = await belegTextFeld(page, "Kopftext");
  const woerter = Array.from({ length: 20 }, (_, i) => `wort${String(i).padStart(2, "0")}`);
  await einleitung.fill(woerter.join(" "));
  await einleitung.evaluate((feld: HTMLTextAreaElement) => feld.blur());
  await einleitung.scrollIntoViewIfNeeded();

  // Wo das letzte Wort der ersten Zeile steht, solange das Feld keinen Fokus hat
  const ziel = await einleitung.evaluate((feld: HTMLTextAreaElement, liste: string[]) => {
    const stil = getComputedStyle(feld);
    const messen = document.createElement("canvas").getContext("2d")!;
    messen.font = stil.font;
    const links = parseFloat(stil.paddingLeft);
    const breite = feld.clientWidth - links - parseFloat(stil.paddingRight);
    let anzahl = 1;
    while (messen.measureText(liste.slice(0, anzahl + 1).join(" ")).width <= breite) anzahl++;
    const davor = messen.measureText(`${liste.slice(0, anzahl - 1).join(" ")} `).width;
    const box = feld.getBoundingClientRect();
    return {
      wort: liste[anzahl - 1]!,
      x: box.left + feld.clientLeft + links + davor + messen.measureText(liste[anzahl - 1]!).width / 2,
      y: box.top + feld.clientTop + parseFloat(stil.paddingTop) + parseFloat(stil.fontSize) / 2,
    };
  }, woerter);

  await page.mouse.dblclick(ziel.x, ziel.y);
  const markiert = await einleitung.evaluate((feld: HTMLTextAreaElement) => feld.value.slice(feld.selectionStart, feld.selectionEnd).trim());
  expect(markiert).toBe(ziel.wort);
  await einleitung.fill("");
});

test("Wiederkehrende Rechnung: Beschreibung über den Knopf, die Vorschau zeigt die Auszeichnung statt der Zeichen", async () => {
  await go("/rechnungen/wiederkehrend/neu");
  await bezeichnungFeld(page, 1).fill("Hosting");
  // Leer steht die Beschreibung hinter dem Knopf wie im Rechnungseditor; der Knopf öffnet das Feld mit Fokus (#2642)
  const text = page.getByLabel("Beschreibung zu Position 1 (optional)");
  await expect(text).toHaveCount(0);
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await expect(text).toBeFocused();
  await text.fill("Wartung");
  await text.focus();
  await text.evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(0, 7));
  await page.getByRole("button", { name: "Fett", exact: true }).click();
  await expect(text).toHaveValue("*Wartung*");

  const vorschau = page.getByRole("region", { name: "Nächste Rechnung" });
  await expect(vorschau).toContainText("Wartung");
  await expect(vorschau).not.toContainText("*Wartung*");
});

test("Wiederkehrende Rechnung: Beschreibung einer gespeicherten Vorlage bleibt beim Leeren als Feld (#2642)", async () => {
  await go("/rechnungen/wiederkehrend/neu");
  await page.getByLabel("Name der Vorlage", { exact: true }).fill("Wartung mit Beschreibung");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Wartung");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await page.getByLabel("Beschreibung zu Position 1 (optional)").fill("Updates im {monat}");
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await page.waitForURL(/\/rechnungen\/wiederkehrend\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Wartung mit Beschreibung", level: 1 })).toBeVisible();

  // Frisch geladen steht das Feld wegen seines Inhalts; geleert bleibt es samt Fokus, statt zum Knopf zu werden
  const text = page.getByLabel("Beschreibung zu Position 1 (optional)");
  await expect(text).toHaveValue("Updates im {monat}");
  await text.fill("");
  await expect(text).toBeFocused();
  await expect(page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" })).toHaveCount(0);

  await editorMenue(page, "Vorlage löschen");
  await bestaetigen(page, "Vorlage löschen");
  await expect(page).toHaveURL(/\/rechnungen\/wiederkehrend(?:\?.*)?$/);
});

test("Entfernen fehlt an der einzigen Position und erscheint mit der zweiten, in Rechnung und Vorlage (#2199)", async () => {
  const entfernen = page.getByRole("button", { name: /^Position \d+ entfernen$/ });
  for (const pfad of ["/rechnungen/neu", "/rechnungen/wiederkehrend/neu"]) {
    await go(pfad);
    await expect(bezeichnungFeld(page, 1)).toBeVisible();
    // Eine Rechnung braucht eine Position: Der Knopf fehlt, statt gesperrt dazustehen (DESIGN.md, Gesperrte Knöpfe)
    await expect(entfernen).toHaveCount(0);
    await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
    await expect(page.getByRole("button", { name: "Position 1 entfernen" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Position 2 entfernen" })).toBeEnabled();
    await page.getByRole("button", { name: "Position 2 entfernen" }).click();
    await expect(bezeichnungFeld(page, 2)).toHaveCount(0);
    await expect(entfernen).toHaveCount(0);
  }
});

test("Feldnamen stehen über den Feldern der Positionen, bündig mit ihnen (#2343, #355)", async () => {
  await go("/rechnungen/neu");
  await page.getByRole("region", { name: "Vorschau", exact: true }).getByRole("button", { name: "Ausblenden" }).click();
  // Gemessen wird in der breiten Stufe, für die der Test die Vorschau ausblendet: Erst wenn sie hinausgefahren ist,
  // misst die Karte ihre volle Breite und stellt die Zahlen neben die Bezeichnung (DocumentPreview, usePositionenBreite)
  await expect(page.locator(".positionen-beleg-rahmen")).toHaveAttribute("data-breite", "breit");
  // Kein Spaltenkopf: Jede Position nennt die Namen über ihren Feldern, wie im Beleg (#355)
  const kopf = page.locator(".line-row.with-discount").first().locator(".field-label");
  await expect(kopf.getByText("Menge", { exact: true })).toBeVisible();
  const links = async (locator: Locator) => (await locator.boundingBox())!.x;
  // Abstand zwischen Name und Feld, beide in derselben Abfrage gemessen: Nach dem Ausblenden der Vorschau wird
  // der Editor breiter und die Positionen ordnen sich neu an; ein einmal vorab gemessenes Feld stünde noch am alten Platz
  const versatz = async (name: string, feld: Locator) => Math.round(await links(kopf.getByText(name, { exact: true }))) - Math.round(await links(feld));
  // „Menge“ beginnt dort, wo das Feld Menge beginnt
  await expect.poll(() => versatz("Menge", page.getByLabel("Menge Position 1"))).toBe(0);
  await expect.poll(() => versatz("USt", page.getByLabel("Steuersatz Position 1", { exact: true }))).toBe(0);
  // Der Name ist ein <label> nur so breit wie er selbst (Field): Ein Klick daneben trifft nicht das Feld
  const name1 = kopf.getByText("Bezeichnung", { exact: true });
  expect((await name1.boundingBox())!.width).toBeLessThan((await bezeichnungFeld(page, 1).boundingBox())!.width / 2);
  await name1.click();
  await expect(bezeichnungFeld(page, 1)).toBeFocused();
  // Klare Kanten: Art.-Nr. und Bezeichnung beginnen in jeder Position an derselben Stelle, mit und ohne Griff;
  // „Beschreibung ergänzen“ und die Beschreibung stehen unter der Bezeichnung, bündig mit ihr. Der Rabatt steht in jeder Position
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  const kante = Math.round(await links(page.getByLabel("Artikelnummer Position 1 (optional)")));
  expect(Math.round(await links(page.getByLabel("Artikelnummer Position 2 (optional)")))).toBe(kante);
  const name = Math.round(await links(bezeichnungFeld(page, 1)));
  expect(Math.round(await links(bezeichnungFeld(page, 2)))).toBe(name);
  const ergaenzen = (nr: number) => page.getByRole("button", { name: `Beschreibung ergänzen zu Position ${nr}` });
  expect(Math.round(await links(ergaenzen(2)))).toBe(Math.round(await links(ergaenzen(1))));
  // Das „+“ des stillen Knopfs steht an der Kante der Bezeichnung (das Symbol hat 1 px Luft im Rahmen)
  expect(Math.abs(Math.round(await links(ergaenzen(2).locator("svg"))) - name)).toBeLessThanOrEqual(1);
  await expect(page.getByLabel("Rabatt Position 2, Prozent oder Betrag")).toBeVisible();
  await ergaenzen(1).click();
  expect(Math.round(await links(page.getByLabel("Beschreibung zu Position 1 (optional)")))).toBe(name);
  await page.getByRole("button", { name: "Position 2 entfernen" }).click();
});

test("Textknöpfe: Esc auf einem Knopf schließt die Leiste und führt zurück ins Feld", async () => {
  await go("/rechnungen/neu");
  const einleitung = await belegTextFeld(page, "Kopftext");
  const leiste = page.getByRole("toolbar", { name: "Textformatierung" });
  await einleitung.fill("Vielen Dank für Ihren Auftrag");
  await einleitung.focus();
  await einleitung.evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(17, 20));
  await expect(leiste).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Fett", exact: true })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(einleitung).toBeFocused();
  await expect(leiste).toBeHidden();
  await einleitung.fill("");
});

test("Textknöpfe: am ersten Wort einer umbrochenen Zeile steht die Leiste über dem Wort, nicht am Ende der Zeile davor", async () => {
  await go("/rechnungen/neu");
  const einleitung = await belegTextFeld(page, "Kopftext");
  const leiste = page.getByRole("toolbar", { name: "Textformatierung" });
  const woerter = Array.from({ length: 40 }, (_, i) => `wort${String(i).padStart(2, "0")}`);
  await einleitung.fill(woerter.join(" "));
  await einleitung.focus();

  // Wie viele Wörter in die erste Zeile passen; das nächste beginnt die zweite Zeile
  const start = await einleitung.evaluate((feld: HTMLTextAreaElement, liste: string[]) => {
    const stil = getComputedStyle(feld);
    const messen = document.createElement("canvas").getContext("2d")!;
    messen.font = stil.font;
    const breite = feld.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight);
    let anzahl = 1;
    while (messen.measureText(liste.slice(0, anzahl + 1).join(" ")).width <= breite) anzahl++;
    return liste.slice(0, anzahl).join(" ").length + 1;
  }, woerter);
  await einleitung.evaluate((feld: HTMLTextAreaElement, von: number) => feld.setSelectionRange(von, von + 6), start);

  await expect(leiste).toBeVisible();
  const box = (await leiste.boundingBox())!;
  const feld = (await einleitung.boundingBox())!;
  expect(box.x - feld.x).toBeLessThan(40);
  await einleitung.fill("");
});

test("Textknöpfe: ein Klick zwischen die Knöpfe lässt Leiste und Markierung stehen", async () => {
  await go("/rechnungen/neu");
  const einleitung = await belegTextFeld(page, "Kopftext");
  const leiste = page.getByRole("toolbar", { name: "Textformatierung" });
  await einleitung.fill("Vielen Dank für Ihren Auftrag");
  await einleitung.focus();
  await einleitung.evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(17, 20));
  await expect(leiste).toBeVisible();

  const fett = (await page.getByRole("button", { name: "Fett", exact: true }).boundingBox())!;
  await page.mouse.click(fett.x + fett.width + 1, fett.y + fett.height / 2);

  await expect(einleitung).toBeFocused();
  await expect(leiste).toBeVisible();
  await einleitung.fill("");
});

test("Artikel und Textbausteine: die Liste zeigt die Auszeichnung statt der Zeichen", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const artikel = page.getByRole("form", { name: "Neuer Artikel" });
  await artikel.getByLabel("Bezeichnung").fill("Wartung mit Auszeichnung");
  await artikel.getByLabel("Text zur Position (optional)").fill("Monatliche Wartung");
  await artikel.getByLabel("Text zur Position (optional)").evaluate((feld: HTMLTextAreaElement) => feld.setSelectionRange(0, 10));
  await artikel.getByLabel("Text zur Position (optional)").focus();
  await artikel.getByRole("button", { name: "Fett", exact: true }).click();
  await expect(artikel.getByLabel("Text zur Position (optional)")).toHaveValue("*Monatliche* Wartung");
  await artikel.getByLabel("Preis (€)").fill("10,00");
  await artikel.getByRole("button", { name: "Anlegen" }).click();
  const zeile = page.locator(".table-row").filter({ hasText: "Wartung mit Auszeichnung" });
  await expect(zeile.locator("strong").filter({ hasText: "Monatliche" })).toBeVisible();
  await expect(zeile).not.toContainText("*Monatliche*");

  await go("/textbausteine");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Textbaustein" }).click();
  const baustein = page.getByRole("form", { name: "Neuer Textbaustein" });
  await baustein.getByLabel("Bezeichnung").fill("Baustein mit Auszeichnung");
  await baustein.getByRole("textbox", { name: "Text", exact: true }).fill("Bitte *sofort* zahlen");
  await baustein.getByRole("button", { name: "Anlegen" }).click();
  const liste = page.getByRole("region", { name: "Textbausteine" });
  await expect(liste.locator("strong").filter({ hasText: "sofort" })).toBeVisible();
  await expect(liste).not.toContainText("*sofort*");
});

/** Ob der Knopf in der Mitte wirklich oben liegt; verdeckt oder abgeschnitten bliebe er für Maus und Finger unerreichbar */
function liegtObenAuf(p: Page): Promise<boolean> {
  return p.getByRole("button", { name: "Fett", exact: true }).evaluate((knopf) => {
    const rect = knopf.getBoundingClientRect();
    return !!document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('[role="toolbar"]');
  });
}

test("Textknöpfe: auf dem Handy liegt die Leiste auch bei einem hochgescrollten Feld nicht hinter der Navigation", async ({ browser }) => {
  // Mit offener Tastatur bleibt auf dem Handy nur rund die halbe Höhe
  const context = await browser.newContext({
    storageState: await page.context().storageState(),
    viewport: { width: HANDY.width, height: 420 },
    hasTouch: true,
    isMobile: true,
  });
  const handy = await context.newPage();
  await gehe(handy, "/textbausteine");
  await handy.locator(".page-head").getByRole("button", { name: "Neuer Textbaustein" }).click();
  const text = handy.getByRole("form", { name: "Neuer Textbaustein" }).getByLabel("Text", { exact: true });
  await text.fill(["eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "Wartung"].join("\n"));
  const zeileZuSehen = await text.evaluate((feld: HTMLTextAreaElement) => {
    // Das Feld steht oben unter der Navigation, sein unteres Ende ist noch zu sehen und wird markiert
    window.scrollBy(0, feld.getBoundingClientRect().top - 40);
    feld.focus({ preventScroll: true });
    feld.setSelectionRange(feld.value.length - 7, feld.value.length);
    feld.scrollTop = feld.scrollHeight;
    const rect = feld.getBoundingClientRect();
    return document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 8) === feld;
  });
  expect(zeileZuSehen, "die markierte Zeile ist nicht verdeckt").toBe(true);
  await expect(handy.getByRole("toolbar", { name: "Textformatierung" })).toBeVisible();
  expect(await liegtObenAuf(handy)).toBe(true);
  await context.close();
});

test("Textknöpfe: im gescrollten Artikel-Dialog schneidet der Rand die Leiste nicht ab, Esc auf einem Knopf lässt den Dialog offen", async () => {
  await go("/rechnungen/neu");
  const beschreibung = bezeichnungFeld(page, 1);
  await beschreibung.fill("Lektorat im Dialog");
  await footerAction(page, "„Lektorat im Dialog“ als neuen Artikel anlegen").click();
  const dialog = page.getByRole("dialog", { name: "Neuen Artikel anlegen" });
  const text = dialog.getByLabel("Text zur Position (optional)");
  await text.fill("Wartung");
  // Niedriges Fenster, etwa ein Handy quer oder mit offener Tastatur: Das Formular im Dialog scrollt
  await page.setViewportSize({ width: 1280, height: 460 });
  try {
    await text.evaluate((feld: HTMLTextAreaElement) => {
      const form = feld.closest("form")!;
      form.scrollTop += feld.getBoundingClientRect().top - form.getBoundingClientRect().top;
      feld.focus({ preventScroll: true });
      feld.setSelectionRange(0, 7);
    });
    const leiste = dialog.getByRole("toolbar", { name: "Textformatierung" });
    await expect(leiste).toBeVisible();
    expect(await liegtObenAuf(page)).toBe(true);

    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Fett", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(leiste).toBeHidden();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
  }
});

test("Standard-Textbaustein: je für Rechnungen und Angebote vorbelegt und änderbar, für Mahnungen je Stufe, archiviert kein Standard mehr (#1494, #1678)", async () => {
  const standardBaustein = async (name: string, text: string, standardFuer: string) => {
    await go("/textbausteine");
    await page.locator(".page-head").getByRole("button", { name: "Neuer Textbaustein" }).click();
    const formular = page.getByRole("form", { name: "Neuer Textbaustein" });
    await formular.getByLabel("Bezeichnung").fill(name);
    await formular.getByLabel("Art").selectOption("kopf");
    await formular.getByLabel("Text", { exact: true }).fill(text);
    await formular.getByLabel("Standard für").selectOption({ label: standardFuer });
    await formular.getByRole("button", { name: "Anlegen" }).click();
    await expect(page.getByText("Textbaustein angelegt.")).toBeVisible();
  };
  await standardBaustein("Einleitung Rechnung", "Für die erbrachten Leistungen berechne ich Ihnen:", "Rechnungen");
  await standardBaustein("Einleitung Angebot", "Gerne biete ich Ihnen an:", "Angebote");
  await expect(page.getByRole("region", { name: "Textbausteine" })).toContainText("Standard für Rechnungen");
  await standardBaustein("Einleitung letzte Mahnung", "Trotz Erinnerung und Mahnung ist die Rechnung weiter offen.", "Mahnungen: Letzte Mahnung");
  await expect(page.locator(".table-row").filter({ hasText: "Einleitung letzte Mahnung" })).toContainText("Standard für Mahnungen: Letzte Mahnung");

  // Mit einem Standard steht der Kopftext gleich da, ohne „Kopftext hinzufügen“
  const einleitung = page.getByLabel("Kopftext über den Positionen", { exact: true });
  const hinzufuegen = page.getByRole("button", { name: "Kopftext hinzufügen", exact: true });
  await go("/rechnungen/neu");
  await expect(einleitung).toHaveValue("Für die erbrachten Leistungen berechne ich Ihnen:");
  await expect(hinzufuegen).toHaveCount(0);
  await einleitung.fill("Für das Projekt Relaunch berechne ich Ihnen:");
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText("Für das Projekt Relaunch berechne ich Ihnen:");
  await go("/angebote/neu");
  await expect(einleitung).toHaveValue("Gerne biete ich Ihnen an:");

  // Die folgenden Tests rechnen mit leerer Einleitung: archivierte Bausteine sind kein Standard mehr
  await go("/textbausteine");
  for (const name of ["Einleitung Rechnung", "Einleitung Angebot", "Einleitung letzte Mahnung"]) {
    await page.locator(".table-row").filter({ hasText: name }).getByRole("button", { name: "Archivieren" }).click();
    await expect(page.getByText("Textbaustein archiviert.")).toBeVisible();
  }
  // Ohne Standard bleibt der Kopftext leer und steht erst nach „Kopftext hinzufügen“ da
  await go("/rechnungen/neu");
  await expect(einleitung).toHaveCount(0);
  await hinzufuegen.click();
  await expect(einleitung).toHaveValue("");
});

test("Absenderzeile: in der Vorschau von Rechnung und Angebot ganz zu sehen, lang umbrochen statt abgeschnitten (#518)", async () => {
  const firma = page.getByRole("form", { name: "Firmendaten" });
  const firmendaten = async (name: string, strasse: string, plz: string, ort: string) => {
    await go("/einstellungen");
    await firma.getByLabel("Name", { exact: true }).fill(name);
    await firma.getByRole("region", { name: "Anschrift", exact: true }).getByLabel("Straße und Hausnummer").fill(strasse);
    await firma.getByRole("region", { name: "Anschrift", exact: true }).getByLabel("PLZ").fill(plz);
    await firma.getByRole("region", { name: "Anschrift", exact: true }).getByLabel("Ort").fill(ort);
    await mitServerAufrufen(page, () => firma.getByRole("button", { name: "Speichern" }).click());
    await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  };
  // Beispiel aus dem Issue, 81 Zeichen: im PDF bricht die Zeile im 85 mm breiten Anschriftfeld um
  const zeile = "Muster Consulting, Inh. Max Mustermann · Musterweg 8 · 09999 Musterhausen-Neudorf";
  await firmendaten("Muster Consulting, Inh. Max Mustermann", "Musterweg 8", "09999", "Musterhausen-Neudorf");
  try {
    for (const [pfad, vorschau] of [
      ["/rechnungen/neu", "Vorschau der Rechnung"],
      ["/angebote/neu", "Vorschau des Angebots"],
    ] as const) {
      await go(pfad);
      // Der Umbruch im 85 mm breiten Feld kommt jetzt aus derselben Vorlage wie das PDF
      await expect(page.getByLabel(vorschau)).toContainText(zeile);
    }
  } finally {
    await firmendaten("Mustermann IT · Max Mustermann", "Musterstraße 12", "93047", "Regensburg");
  }
});

test("Kunde suchen und mit Tastatur oder Maus wählen (#359)", async () => {
  await go("/rechnungen/neu");
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  const treffer = trefferliste(page);

  // Suche nach dem Ort, Name und Ort stehen im Treffer
  await kunde.fill("hamburg");
  await expect(kunde).toHaveAttribute("aria-expanded", "true");
  await expect(treffer.getByRole("option", { name: "Nordwerk Software GmbH" })).toContainText("Hamburg");

  // Enter übernimmt den ersten Treffer und schickt das Formular nicht ab
  await kunde.fill("rhein");
  await page.keyboard.press("Enter");
  await expect(kunde).toHaveValue("Rheinpixel GmbH · Köln");
  await expect(kunde).toHaveAttribute("aria-expanded", "false");
  await expect(page).toHaveURL(/rechnungen\/neu/);
  await expect(page.locator(".sheet").getByText("Rheinpixel GmbH")).toBeVisible();

  // Pfeile bewegen den aktiven Eintrag, der Fokus bleibt im Feld
  await kunde.fill("gmbh");
  const ersterAktiv = await kunde.getAttribute("aria-activedescendant");
  await page.keyboard.press("ArrowDown");
  await expect(kunde).not.toHaveAttribute("aria-activedescendant", ersterAktiv!);
  await expect(kunde).toBeFocused();

  // Escape schließt; ohne Auswahl bleibt der bisherige Kunde
  await page.keyboard.press("Escape");
  await expect(kunde).toHaveAttribute("aria-expanded", "false");
  await bezeichnungFeld(page, 1).click();
  await expect(kunde).toHaveValue("Rheinpixel GmbH · Köln");

  // Klick zeigt die Liste mit dem gewählten Kunden, die Maus wählt einen anderen
  await kunde.click();
  await expect(treffer.locator(".combobox-option.selected")).toContainText("Rheinpixel GmbH");
  await treffer.getByRole("option", { name: "Alpenblick Media AG" }).click();
  await expect(kunde).toHaveValue("Alpenblick Media AG · München");

  // Tab übernimmt den aktiven Treffer
  await kunde.fill("nordwerk");
  await page.keyboard.press("Tab");
  await expect(kunde).toHaveValue("Nordwerk Software GmbH · Hamburg");

  // Ein geleertes Feld nimmt den Kunden weg
  await kunde.fill("");
  await bezeichnungFeld(page, 1).click();
  await expect(kunde).toHaveValue("");
  await expect(page.locator(".sheet").getByText("Nordwerk Software GmbH")).toHaveCount(0);
});

test("Kundenauswahl: leeres Feld zeigt „Zuletzt verwendet“ und alle Kunden A bis Z, die Suche hebt den Treffer hervor", async () => {
  const customer = page.getByRole("combobox", { name: "Kunde", exact: true });
  const hits = trefferliste(page);
  // Mit den drei Kunden der Einrichtung bleibt es bei einer Liste ohne Überschrift und ohne Doppelte
  await go("/rechnungen/neu");
  await customer.click();
  await expect(hits.getByRole("option").first()).toBeVisible();
  await expect(hits.getByRole("group")).toHaveCount(0);
  await expect(hits.getByRole("option", { name: "Rheinpixel GmbH" })).toHaveCount(1);
  await page.keyboard.press("Escape");

  // Ab neun Kunden: oben die zuletzt verwendeten (aus den Rechnungen der Einrichtung), darunter alle von A bis Z
  const more = ["Ostwind", "Nordlicht", "Elbe", "Fuchs", "Lotus", "Morgenrot"].map((name) => ({ name: `Gruppenkunde ${name}`, ort: "Kiel" }));
  await mitKunden(more, async () => {
    await go("/rechnungen/neu");
    await customer.click();
    await expect(hits.getByRole("group", { name: "Zuletzt verwendet" }).getByRole("option").first()).toBeVisible();
    const all = hits.getByRole("group", { name: "Alle Kunden, A bis Z" });
    const names = await all.getByRole("option").evaluateAll((options) => options.map((option) => option.firstElementChild?.textContent ?? ""));
    expect(names).toContain("Rheinpixel GmbH");
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "de")));
    expect(await axeVerstoesse(page)).toEqual([]);
    await page.keyboard.press("Escape");
  });

  // Die Suche zeigt alle Treffer unter ihrer Zahl und das Gesuchte im Namen hervorgehoben
  await customer.fill("pix");
  await expect(hits.getByRole("group", { name: "1 Treffer" })).toBeVisible();
  await expect(hits.getByRole("option", { name: "Rheinpixel GmbH" }).locator("mark")).toHaveText("pix");
  await page.keyboard.press("Escape");
});

test("Kundenauswahl: Pfeiltasten erreichen die Fußzeile an beiden Enden, Enter löst die Aktion aus, Tab nie (#359)", async () => {
  await go("/rechnungen/neu");
  const customer = page.getByRole("combobox", { name: "Kunde", exact: true });
  const createAction = footerAction(page, "Neuen Kunden anlegen");
  const activeId = () => customer.getAttribute("aria-activedescendant");

  await customer.focus();
  await page.keyboard.press("ArrowDown");
  await expect(customer).toHaveAttribute("aria-expanded", "true");
  // Die Fußzeile gehört zur Liste, die das Feld steuert
  await expect(customer).toHaveAttribute("aria-controls", new RegExp(`${await createAction.evaluate((button) => button.parentElement!.id)}$`));
  // Von keiner Zeile aus geht Pfeil hoch an das Ende: auf die Aktion
  await page.keyboard.press("ArrowUp");
  expect(await activeId()).toBe(await createAction.getAttribute("id"));
  await expect(createAction).toHaveClass(/active/);
  // Pfeil runter läuft von der Aktion zur ersten Option um, Pfeil hoch wieder zurück
  await page.keyboard.press("ArrowDown");
  expect(await activeId()).toBe(await trefferliste(page).getByRole("option").first().getAttribute("id"));
  await page.keyboard.press("ArrowUp");
  expect(await activeId()).toBe(await createAction.getAttribute("id"));
  // Pfeil hoch von der Aktion geht auf die letzte Option, Pfeil runter von dort in die Fußzeile
  await page.keyboard.press("ArrowUp");
  expect(await activeId()).toBe(await trefferliste(page).getByRole("option").last().getAttribute("id"));
  await page.keyboard.press("ArrowDown");
  expect(await activeId()).toBe(await createAction.getAttribute("id"));
  await expect(customer).toBeFocused();

  // Tab auf der Aktion löst sie nicht aus und wählt niemanden
  await page.keyboard.press("Tab");
  await expect(customer).not.toBeFocused();
  await expect(page.getByRole("dialog", { name: "Neuen Kunden anlegen" })).toHaveCount(0);
  await expect(customer).toHaveValue("");

  // Enter löst sie aus: Der Dialog öffnet
  await customer.focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await expect(dialog).toBeVisible();

  // Esc in einer Liste im Dialog schließt nur die Liste, das nächste Esc den Dialog
  const country = dialog.getByRole("combobox", { name: "Land", exact: true });
  await country.focus();
  await page.keyboard.press("ArrowDown");
  await expect(country).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(country).toHaveAttribute("aria-expanded", "false");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Kundenauswahl: der Stift im Feld bearbeitet den gewählten Kunden im Dialog (#359)", async () => {
  await go("/rechnungen/neu");
  const customer = page.getByRole("combobox", { name: "Kunde", exact: true });
  const pencil = page.getByRole("button", { name: "Rheinpixel GmbH bearbeiten" });
  await expect(page.getByRole("button", { name: /bearbeiten$/ })).toHaveCount(0);
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  // Ein gültiger Entwurf, der sich speichern ließe
  await bezeichnungFeld(page, 1).fill("Pflege der Website");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("300");
  // Während getippt wird, gilt der gewählte Kunde noch nicht: kein Stift
  await customer.fill("Rhein");
  await expect(pencil).toHaveCount(0);
  await page.keyboard.press("Escape");
  await bezeichnungFeld(page, 1).click();
  await expect(customer).toHaveValue("Rheinpixel GmbH · Köln");

  await pencil.click();
  const dialog = page.getByRole("dialog", { name: "Kontakt bearbeiten" });
  await expect(dialog.getByLabel("Name oder Firma")).toHaveValue("Rheinpixel GmbH");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await expect(pencil).toBeFocused();

  await pencil.press("Enter");
  await dialog.getByRole("button", { name: "Telefonnummer hinzufügen" }).click();
  await dialog.getByLabel("Telefonnummer 1", { exact: true }).fill("+49 221 987654");
  const calls = serverAufrufe(page);
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toBeHidden();
  await calls.fertig();
  await expect(pencil).toBeFocused();
  // Das Absenden im Dialog speichert den Entwurf darunter nicht mit (er stünde sonst unter seiner Adresse); die Eingaben bleiben
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
  await expect(customer).toHaveValue("Rheinpixel GmbH · Köln");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Pflege der Website");
  await pencil.click();
  await expect(dialog.getByLabel("Telefonnummer 1", { exact: true })).toHaveValue("+49 221 987654");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
});

test("Kundenauswahl: ein anderer Kunde, per Klick gewählt, während der Stift noch lädt, öffnet keinen Dialog (#359)", async () => {
  await go("/rechnungen/neu");
  const customer = page.getByRole("combobox", { name: "Kunde", exact: true });
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  // Die Server Functions hängen, bis der andere Kunde gewählt ist
  let release = () => {};
  const held = new Promise<void>((resume) => {
    release = resume;
  });
  await page.route(/\/_serverFn\//, async (route) => {
    await held;
    await route.continue();
  });
  try {
    const calls = serverAufrufe(page);
    const pencil = page.getByRole("button", { name: "Rheinpixel GmbH bearbeiten" });
    await pencil.click();
    await expect(pencil).toHaveAttribute("aria-busy", "true");
    // Ohne zu tippen: Klick ins Feld, Klick auf den anderen Kunden
    await customer.click();
    await trefferliste(page)
      .getByRole("option", { name: /Nordwerk Software GmbH/ })
      .click();
    await expect(customer).toHaveValue("Nordwerk Software GmbH · Hamburg");
    release();
    await calls.fertig();
  } finally {
    await page.unroute(/\/_serverFn\//);
  }
  await expect(page.getByRole("dialog", { name: "Kontakt bearbeiten" })).toHaveCount(0);
});

test("Kundenauswahl: lange Liste stückweise, Screenreader hören die ganze Zahl, Pfeiltasten erreichen das Ende (#359)", async () => {
  // Mehr als zwei Stücke: Auch nach einmal Rollen fehlt das Ende noch
  const many = Array.from({ length: 200 }, (_, i) => ({ name: `Aaa Testkunde ${String(i).padStart(3, "0")}`, ort: "Testdorf" }));
  await mitKunden(many, async () => {
    await go("/rechnungen/neu");
    const customer = page.getByRole("combobox", { name: "Kunde", exact: true });
    const all = trefferliste(page).getByRole("group", { name: "Alle Kunden, A bis Z" });
    await customer.click();
    const first = all.getByRole("option").first();
    await expect(first).toHaveAttribute("aria-posinset", "1");
    const total = Number(await first.getAttribute("aria-setsize"));
    expect(total).toBeGreaterThanOrEqual(203);
    const rendered = await all.getByRole("option").count();
    expect(rendered).toBeLessThan(total);
    // Ans Ende gerollt, kommt das nächste Stück dazu
    await trefferliste(page).evaluate((list) => list.scrollTo({ top: list.scrollHeight }));
    await expect.poll(() => all.getByRole("option").count()).toBeGreaterThan(rendered);
    // Pfeil hoch über die Fußzeile erreicht die letzte Option, auch wenn sie noch nicht gezeichnet war
    await expect(all.getByRole("option").last()).not.toHaveAttribute("aria-posinset", String(total));
    await trefferliste(page).evaluate((list) => list.scrollTo({ top: 0 }));
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    const last = all.getByRole("option").last();
    await expect(last).toHaveAttribute("aria-posinset", String(total));
    expect(await customer.getAttribute("aria-activedescendant")).toBe(await last.getAttribute("id"));
    await expect(last).toBeInViewport();
    await page.keyboard.press("Escape");
  });
});

test("Suchfeld: Klick neben den Feldnamen und Mausbewegung stören nicht (#359)", async () => {
  await go("/rechnungen/neu");
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  const feldname = page.locator(".field-label", { hasText: /^Kunde$/ });

  // Der leere Bereich rechts vom Feldnamen gehört nicht zum Feld
  await kunde.scrollIntoViewIfNeeded();
  const feld = (await kunde.boundingBox())!;
  const name = (await feldname.boundingBox())!;
  const punkt = { x: feld.x + feld.width - 20, y: name.y + name.height / 2 };
  // Dort liegt die Hülle des Felds (`.field`, im Kopf der Rechnung mit der Klasse ihres Platzes im Raster)
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains("field"), punkt)).toBe(true);
  await page.mouse.click(punkt.x, punkt.y);
  await expect(kunde).not.toBeFocused();
  await expect(kunde).toHaveAttribute("aria-expanded", "false");

  // Der Feldname selbst fokussiert wie jedes Label, öffnet die Liste aber nicht
  await feldname.click();
  await expect(kunde).toBeFocused();
  await expect(kunde).toHaveAttribute("aria-expanded", "false");

  // Die Maus ändert den aktiven Eintrag der Tastatur nicht, sonst rendert jede Zeile das Feld neu
  await kunde.fill("gmbh");
  const aktiv = await kunde.getAttribute("aria-activedescendant");
  await trefferliste(page).getByRole("option").nth(1).hover();
  await expect(kunde).toHaveAttribute("aria-activedescendant", aktiv!);
  await page.keyboard.press("Escape");
});

test("Suchfeld in einem Field: Text und Platzhalter enden vor dem Pfeil mit Auslassungszeichen", async () => {
  await go("/rechnungen/neu");
  const customer = page.getByRole("combobox", { name: "Kunde", exact: true });
  // .field input (padding 0 12px) gewann gegen .combobox input, der Platzhalter lief unter den Pfeil
  const styles = await customer.evaluate((input) => {
    const css = getComputedStyle(input);
    const placeholder = getComputedStyle(input, "::placeholder");
    return { right: Number.parseFloat(css.paddingRight), ellipsis: css.textOverflow, placeholder: placeholder.textOverflow };
  });
  // Der Pfeil sitzt 14px vom Rand und ist 12px breit; davor bleiben 10px frei
  expect(styles.right).toBeGreaterThanOrEqual(36);
  expect(styles.ellipsis).toBe("ellipsis");
  expect(styles.placeholder).toBe("ellipsis");
});

test("Kunde aus der Trefferliste neu anlegen, ohne die Eingaben zu verlieren (#359)", async () => {
  await go("/rechnungen/neu");
  // Ohne Eingabe steht das Anlegen in der Fußzeile und öffnet den leeren Dialog, auch neben Treffern
  await page.getByRole("combobox", { name: "Kunde", exact: true }).click();
  await footerAction(page, "Neuen Kunden anlegen").click();
  const leer = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await expect(leer.getByLabel("Name oder Firma")).toHaveValue("");
  await leer.getByRole("button", { name: "Abbrechen" }).click();
  await expect(leer).toBeHidden();

  // Trotz Teiltreffer: „Rhein“ findet Rheinpixel, das Anlegen bleibt daneben angeboten
  await page.getByRole("combobox", { name: "Kunde", exact: true }).fill("Rhein");
  await expect(trefferliste(page).getByRole("option", { name: "Rheinpixel GmbH" })).toBeVisible();
  await expect(footerAction(page, "„Rhein“ als neuen Kunden anlegen")).toBeVisible();

  await bezeichnungFeld(page, 1).fill("Workshop Suche");
  await page.getByLabel("Rechnungsdatum").fill(day(-3));
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  await kunde.fill("Kieler Neukunde KG");
  await footerAction(page, "„Kieler Neukunde KG“ als neuen Kunden anlegen").click();

  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await expect(dialog.getByLabel("Name oder Firma")).toHaveValue("Kieler Neukunde KG");
  await dialog.getByLabel("Ort").fill("Kiel");
  await dialog.getByRole("button", { name: "Kunden anlegen" }).click();
  await expect(dialog).toBeHidden();

  await expect(kunde).toHaveValue("Kieler Neukunde KG · Kiel");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Workshop Suche");
  await expect(page.getByLabel("Rechnungsdatum")).toHaveValue(day(-3).split("-").reverse().join("."));

  // Nicht speichern; den Kunden archivieren, damit die folgenden Tests mit den bisherigen Kunden rechnen
  await go("/kontakte");
  await page.getByRole("link", { name: /Kieler Neukunde KG/ }).click();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

/** Testkunden direkt in die Datenbank; danach archiviert, damit die folgenden Tests mit den bisherigen Kunden rechnen */
async function mitKunden<T>(kunden: { name: string; ort: string }[], lauf: () => Promise<T>): Promise<T> {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const angelegt = await sql<{ id: string }[]>`insert into contacts ${sql(kunden, "name", "ort")} returning id`;
    try {
      return await lauf();
    } finally {
      await sql`update contacts set archived_at = now() where id in ${sql(angelegt.map((k) => k.id))}`;
    }
  } finally {
    await sql.end();
  }
}

test("Kunde: geleertes Feld und Tab nehmen den Kunden weg (#359)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  await kunde.fill("");
  await page.keyboard.press("Tab");
  await expect(kunde).not.toBeFocused();
  await expect(kunde).toHaveValue("");
  await expect(page.locator(".sheet").getByText("Rheinpixel GmbH")).toHaveCount(0);
});

test("Kunde: Klick ins leere Feld und Tab wählen niemanden (#359)", async () => {
  await go("/rechnungen/neu");
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  await kunde.click();
  await expect(trefferliste(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(kunde).not.toBeFocused();
  await expect(kunde).toHaveValue("");
});

test("Kunde weit hinten in einer langen Liste: Klick und Tab oder Enter wechseln ihn nicht (#359)", async () => {
  const viele = Array.from({ length: 60 }, (_, i) => ({ name: `Aaa Testkunde ${String(i).padStart(2, "0")}`, ort: "Testdorf" }));
  await mitKunden(viele, async () => {
    await go("/rechnungen/neu");
    await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
    const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
    await kunde.click();
    // Die Liste öffnet beim gewählten Kunden, auch wenn er weit unten steht
    await expect(trefferliste(page).locator(".combobox-option.selected")).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(kunde).toHaveValue("Rheinpixel GmbH · Köln");
    await kunde.click();
    await expect(trefferliste(page)).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(kunde).not.toBeFocused();
    await expect(kunde).toHaveValue("Rheinpixel GmbH · Köln");
  });
});

test("Kunde: Der genau getippte Name gewinnt mit Enter gegen den schon gewählten Kunden (#359)", async () => {
  await mitKunden([{ name: "Rhein", ort: "Bonn" }], async () => {
    await go("/rechnungen/neu");
    await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
    const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
    await kunde.fill("Rhein");
    await expect(trefferliste(page).getByRole("option", { name: "Rhein Bonn" })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(kunde).toHaveValue("Rhein · Bonn");
  });
});

test("Trefferliste ist barrierefrei, hell und dunkel, am Desktop und am Handy (#359)", async () => {
  await go("/rechnungen/neu");
  const pruefen = async () => {
    const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
    // Ohne Suche: Liste und Fußzeile (die Gruppen prüft der Test zur leeren Liste); mit gewähltem Kunden der Stift im Feld
    await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
    await kunde.click();
    await expect(trefferliste(page)).toBeVisible();
    await expect(footerAction(page, "Neuen Kunden anlegen")).toBeVisible();
    expect(await axeVerstoesse(page)).toEqual([]);
    // Esc schließt nur die Liste; ein Klick in die Position öffnete deren Katalog über dem Knopf darunter
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Rheinpixel GmbH bearbeiten" })).toBeVisible();
    // Der Fokus kehrt ins Feld zurück und rollt die Seite; was dann halb unter der Aktionsleiste am Handy liegt, meldete axe
    // je nach Lage als zu kleines Ziel. Ganz unten steht die Leiste an ihrem Platz (wie in rechnungen-angebote.spec.ts)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await axeVerstoesse(page)).toEqual([]);
    // Am Handy tippt man im Blatt (searchCombobox); Esc schließt es vor dem nächsten Feld
    await searchCombobox(kunde, "gmbh");
    await expect(trefferliste(page)).toBeVisible();
    await expect(trefferliste(page).locator("mark").first()).toBeVisible();
    expect(await axeVerstoesse(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await searchCombobox(bezeichnungFeld(page, 1), "gibt es nicht im Katalog");
    await expect(footerAction(page, /als neuen Artikel anlegen/)).toBeVisible();
    expect(await axeVerstoesse(page)).toEqual([]);
  };
  await pruefen();
  await page.evaluate(() => localStorage.setItem("haben-modus", "dunkel"));
  await go("/rechnungen/neu");
  await pruefen();
  const desktop = page.viewportSize()!;
  await page.setViewportSize(HANDY);
  await go("/rechnungen/neu");
  await pruefen();
  await page.evaluate(() => localStorage.removeItem("haben-modus"));
  await go("/rechnungen/neu");
  await pruefen();
  await page.setViewportSize(desktop);
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/textbausteine"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
