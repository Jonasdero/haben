import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { einrichten } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { fokusAuf, gehe, warteAufSeite } from "./warten.ts";

/**
 * Tags an Kontakten (#2377): im Formular per Tastatur und Maus vergeben, in der Liste mit ODER filtern und unter
 * Einstellungen › Stammdaten umbenennen, zusammenführen und löschen. Die Tests laufen nacheinander auf denselben Daten.
 */

// Ein Konto für alle Tests, einmal eingerichtet und angemeldet: Mehrere Anmeldungen hintereinander drosselt der Server (429)
const SITZUNG = "test-results/kontakte-tags-sitzung.json";
mkdirSync("test-results", { recursive: true });
writeFileSync(SITZUNG, JSON.stringify({ cookies: [], origins: [] }));
test.use({ storageState: SITZUNG });
test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });
  const page = await context.newPage();
  await einrichten(page);
  writeFileSync(SITZUNG, JSON.stringify(await context.storageState()));
  await context.close();
});

const tagFeld = (page: Page) => page.getByRole("combobox", { name: "Tags", exact: true });
const tagListe = (page: Page) => page.getByRole("listbox", { name: "Tags Einträge" });
const pillen = (page: Page) => page.locator(".multi-combobox .pill-text");
const kopfTags = (page: Page) => page.locator(".page-head").getByRole("list", { name: "Tags" });

async function kontaktAnlegen(page: Page, name: string) {
  await gehe(page, "/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill(name);
}

async function anlegenUndWarten(page: Page) {
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await warteAufSeite(page);
}

test("Tastatur: Enter legt Tags an, Rücktaste nimmt den letzten ab, gespeichert stehen sie im Kopf", async ({ page }) => {
  await kontaktAnlegen(page, "Nordwerk GmbH");
  const feld = tagFeld(page);
  // Per Tab erreicht, ohne Maus; die Liste öffnet erst mit dem Tippen
  await page.getByLabel("Name oder Firma").focus();
  await feld.focus();

  for (const name of ["Stammkunde", "Messe 2026", "Agentur"]) {
    await feld.pressSequentially(name);
    await expect(page.getByRole("group", { name: "Aktionen" }).getByRole("button", { name: `Tag „${name}“ anlegen` })).toBeVisible();
    await feld.press("Enter");
    // Die Liste bleibt offen, der Suchtext leert sich, der Fokus bleibt im Feld
    await expect(feld).toHaveValue("");
    await expect(feld).toBeFocused();
  }
  await expect(pillen(page)).toHaveText(["Stammkunde", "Messe 2026", "Agentur"]);
  await expect(tagListe(page).getByRole("option", { name: "Agentur" })).toHaveAttribute("aria-selected", "true");

  await feld.press("Backspace");
  await expect(pillen(page)).toHaveText(["Stammkunde", "Messe 2026"]);
  await expect(page.locator(".multi-combobox [role=status]")).toHaveText("Tag „Agentur“ entfernt");

  // Ein Komma trennt Tags im Export: kein Anlegen, der Grund steht in der Liste
  await feld.pressSequentially("Hamburg, Altona");
  await expect(page.getByText("Ein Tag enthält kein Komma; Kommas trennen Tags im Export.")).toBeVisible();
  await feld.press("Enter");
  await expect(pillen(page)).toHaveText(["Stammkunde", "Messe 2026"]);
  await feld.fill("");

  await feld.press("Escape");
  await anlegenUndWarten(page);
  await expect(kopfTags(page).getByRole("listitem")).toHaveText(["Messe 2026", "Stammkunde"]);
  await expect(pillen(page)).toHaveText(["Messe 2026", "Stammkunde"]);
});

test("Maus: vorhandene Tags wählen und abwählen, über die Fußzeile anlegen, × entfernt", async ({ page }) => {
  await kontaktAnlegen(page, "Rheinpixel Agentur");
  const feld = tagFeld(page);
  await feld.click();
  const liste = tagListe(page);
  await expect(liste).toHaveAttribute("aria-multiselectable", "true");
  await expect(liste.getByRole("option")).toHaveText(["Messe 2026", "Stammkunde"]);

  await liste.getByRole("option", { name: "Stammkunde" }).click();
  await expect(liste.getByRole("option", { name: "Stammkunde" })).toHaveAttribute("aria-selected", "true");
  await liste.getByRole("option", { name: "Messe 2026" }).click();
  await liste.getByRole("option", { name: "Messe 2026" }).click();
  await expect(liste.getByRole("option", { name: "Messe 2026" })).toHaveAttribute("aria-selected", "false");

  // Gleicher Name in anderer Schreibweise ist derselbe Tag: kein Anlegen, der vorhandene steht zuerst
  await feld.pressSequentially("stammkunde");
  await expect(page.getByRole("button", { name: /^Tag „.*“ anlegen$/ })).toHaveCount(0);
  await feld.fill("Agentur");
  await page.getByRole("button", { name: "Tag „Agentur“ anlegen" }).click();
  await expect(pillen(page)).toHaveText(["Stammkunde", "Agentur"]);

  await page.getByRole("button", { name: "Tag Stammkunde entfernen" }).click();
  await expect(pillen(page)).toHaveText(["Agentur"]);
  await expect(feld).toBeFocused();
  await page.getByRole("button", { name: "Tag Stammkunde entfernen" }).waitFor({ state: "detached" });

  await feld.press("Escape");
  await anlegenUndWarten(page);
  await expect(kopfTags(page).getByRole("listitem")).toHaveText(["Agentur"]);
});

test("Esc, dann Enter: Passt ein Tag zum Text, entsteht kein neuer", async ({ page }) => {
  // Ohne Name bleibt das Formular stehen, das Enter bei geschlossener Liste abschickt
  await gehe(page, "/kontakte/neu");
  const feld = tagFeld(page);
  await feld.pressSequentially("Stamm");
  await expect(tagListe(page).getByRole("option", { name: "Stammkunde" })).toBeVisible();
  await feld.press("Escape");
  await feld.press("Enter");
  await expect(page.getByLabel("Name oder Firma")).toBeFocused();
  await expect(pillen(page)).toHaveCount(0);
});

test("Liste: Pillen in den Zeilen, Filter mit ODER in der Adresse, ohne Treffer ein Satz zum Zurücksetzen", async ({ page }) => {
  await kontaktAnlegen(page, "Ohne Tags KG");
  await anlegenUndWarten(page);

  await gehe(page, "/kontakte");
  const liste = page.getByRole("region", { name: "Kontaktliste" });
  const zeile = (name: string) => liste.getByRole("link", { name: new RegExp(`^${name}`) });
  // Die Zeile ist ein Link; sein Name nennt die Tags
  await expect(zeile("Nordwerk GmbH")).toHaveAccessibleName(/^Nordwerk GmbH Tags: Messe 2026, Stammkunde/);
  await expect(zeile("Nordwerk GmbH").locator(".pill-text")).toHaveText(["Messe 2026", "Stammkunde"]);
  await expect(zeile("Ohne Tags KG").locator(".tag-list")).toHaveCount(0);

  const filter = tagFeld(page);
  await expect(filter).toHaveAttribute("placeholder", "Alle Tags");
  await filter.click();
  // Im Filter kein Anlegen, nur Tags mit Kontakten; „Agentur“ hat einen, „Messe 2026“ einen, „Stammkunde“ einen
  await filter.pressSequentially("Neu");
  await expect(page.getByText("Kein Tag passt.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Tag „.*“ anlegen$/ })).toHaveCount(0);
  await filter.fill("");

  await tagListe(page).getByRole("option", { name: "Stammkunde" }).click();
  await expect(page).toHaveURL(/[?&]tags=[0-9a-f-]{36}(?:&|$)/);
  await expect(page.getByRole("status").filter({ hasText: /von 3 Kontakten/ })).toHaveText(/^1 von 3 Kontakten/);
  await expect(zeile("Nordwerk GmbH")).toBeVisible();
  await expect(zeile("Rheinpixel Agentur")).toHaveCount(0);

  // Der zweite Tag erweitert die Liste (ODER), beide stehen in der Adresse
  await tagListe(page).getByRole("option", { name: "Agentur" }).click();
  await expect(page).toHaveURL(/[?&]tags=[0-9a-f-]{36}%2C[0-9a-f-]{36}|[?&]tags=[0-9a-f-]{36},[0-9a-f-]{36}/);
  await expect(zeile("Rheinpixel Agentur")).toBeVisible();
  await expect(zeile("Nordwerk GmbH")).toBeVisible();
  await expect(zeile("Ohne Tags KG")).toHaveCount(0);
  await expect(pillen(page)).toHaveText(["Stammkunde", "Agentur"]);

  // Zurück im Browser: wieder nur „Stammkunde“, Pillen und Zeilen passen zur Adresse; vor wieder beide
  await page.goBack();
  await expect(pillen(page)).toHaveText(["Stammkunde"]);
  await expect(zeile("Rheinpixel Agentur")).toHaveCount(0);
  await page.goBack();
  await expect(pillen(page)).toHaveCount(0);
  await expect(zeile("Ohne Tags KG")).toBeVisible();
  await page.goForward();
  await page.goForward();
  await expect(pillen(page)).toHaveText(["Stammkunde", "Agentur"]);
  await expect(zeile("Ohne Tags KG")).toHaveCount(0);

  // Zurück, bevor die Liste geladen ist: Die abgebrochene Wahl bleibt nicht stehen
  await page.route("**/_serverFn/**", async (route) => {
    await new Promise((weiter) => setTimeout(weiter, 800));
    await route.continue();
  });
  await page.getByRole("button", { name: "Tag Agentur entfernen" }).click();
  await expect(pillen(page)).toHaveText(["Stammkunde"]);
  await page.goBack();
  await expect(pillen(page)).toHaveText(["Stammkunde", "Agentur"]);
  await page.unrouteAll({ behavior: "wait" });
  await expect(zeile("Rheinpixel Agentur")).toBeVisible();
  await expect(pillen(page)).toHaveText(["Stammkunde", "Agentur"]);

  // Neu laden zeigt dieselbe Liste, die Tags in der Reihenfolge der Adresse
  await page.reload();
  await warteAufSeite(page);
  await expect(pillen(page)).toHaveText(["Stammkunde", "Agentur"]);
  await expect(zeile("Ohne Tags KG")).toHaveCount(0);

  // Mit Suche, die keinen der getaggten trifft
  await page.getByRole("searchbox", { name: "Kontakte durchsuchen" }).fill("Ohne");
  await expect(liste.getByText("Kein Kontakt passt zu „Ohne“.")).toBeVisible();
  await liste.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(page).not.toHaveURL(/tags=/);
  await expect(zeile("Ohne Tags KG")).toBeVisible();
});

test("Einstellungen › Stammdaten: umbenennen, zusammenführen und löschen mit Rückfrage", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=stammdaten");
  const karte = page.getByRole("region", { name: "Tags" });
  const zeile = (name: string) => karte.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  await expect(zeile("Stammkunde")).toContainText("1 Kontakt");
  await expect(page.getByRole("heading", { name: "Einheiten" })).toBeVisible();

  // Die Zahl führt zur gefilterten Liste, mit den archivierten Kontakten, die sie mitzählt
  await expect(zeile("Stammkunde").getByRole("link", { name: "1 Kontakt mit Tag Stammkunde zeigen" })).toHaveAttribute(
    "href",
    /\/kontakte\?(?=.*tags=)(?=.*archiv=true)/,
  );

  // Umbenennen im ⋯ der Zeile; Esc bricht ab, danach steht der Fokus wieder auf ⋯
  const menue = (tag: string) => karte.getByRole("button", { name: `Aktionen für Tag ${tag}` });
  await menue("Messe 2026").click();
  await page.getByRole("menuitem", { name: "Umbenennen" }).click();
  const name = karte.getByRole("textbox", { name: "Neuer Name für „Messe 2026“" });
  await name.fill("Messe Hamb");
  await name.press("Escape");
  await expect(name).toHaveCount(0);
  await expect(menue("Messe 2026")).toBeFocused();
  await menue("Messe 2026").click();
  await page.getByRole("menuitem", { name: "Umbenennen" }).click();
  await name.fill("Messe Hamburg");
  await name.press("Enter");
  await expect(zeile("Messe Hamburg")).toBeVisible();
  await expect(menue("Messe Hamburg")).toBeFocused();

  // Ein vergebener Name: Die Meldung steht da, der Fokus bleibt auf „Speichern“ statt auf der Seite
  await menue("Messe Hamburg").click();
  await page.getByRole("menuitem", { name: "Umbenennen" }).click();
  await karte.getByRole("textbox", { name: "Neuer Name für „Messe Hamburg“" }).fill("Agentur");
  const speichern = karte.getByRole("button", { name: "Speichern" });
  await speichern.focus();
  await speichern.press("Enter");
  await expect(karte.getByText("gibt es schon")).toBeVisible();
  await expect(speichern).toBeFocused();
  await karte.getByRole("button", { name: "Abbrechen" }).click();

  // Zusammenführen: Nordwerk trägt dann „Stammkunde“ einmal
  await menue("Messe Hamburg").click();
  await page.getByRole("menuitem", { name: "Zusammenführen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Tag „Messe Hamburg“ zusammenführen" });
  await dialog.getByRole("combobox", { name: "Aufgehen in" }).click();
  await page.getByRole("option", { name: /^Stammkunde/ }).click();
  await dialog.getByRole("button", { name: "Zusammenführen" }).click();
  await expect(zeile("Messe Hamburg")).toHaveCount(0);
  // Mit der Zeile verschwindet ⋯, der Fokus geht auf die Meldung
  await fokusAuf(page, karte.getByRole("status").filter({ hasText: "„Messe Hamburg“ ist jetzt „Stammkunde“." }));
  await expect(zeile("Stammkunde")).toContainText("1 Kontakt");

  await menue("Agentur").click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  const rueckfrage = page.getByRole("dialog", { name: "Tag „Agentur“ löschen?" });
  await expect(rueckfrage).toContainText("1 Kontakt verliert den Tag.");
  await rueckfrage.getByRole("button", { name: "Tag löschen" }).click();
  await expect(zeile("Agentur")).toHaveCount(0);

  await gehe(page, "/kontakte");
  const liste = page.getByRole("region", { name: "Kontaktliste" });
  await expect(liste.getByRole("link", { name: /^Nordwerk GmbH/ }).locator(".pill-text")).toHaveText(["Stammkunde"]);
  await expect(liste.getByRole("link", { name: /^Rheinpixel Agentur/ }).locator(".tag-list")).toHaveCount(0);
});

test("Unberührtes Feld: Nach Umbenennen im zweiten Tab bringt das Speichern der Adresse den alten Tag nicht zurück", async ({ page, context }) => {
  await kontaktAnlegen(page, "Zweitab GmbH");
  await tagFeld(page).pressSequentially("Altname");
  await tagFeld(page).press("Enter");
  await tagFeld(page).press("Escape");
  await anlegenUndWarten(page);

  const zweiter = await context.newPage();
  await gehe(zweiter, "/einstellungen?bereich=stammdaten");
  const karte = zweiter.getByRole("region", { name: "Tags", exact: true });
  await karte.getByRole("button", { name: "Aktionen für Tag Altname" }).click();
  await zweiter.getByRole("menuitem", { name: "Umbenennen" }).click();
  await karte.getByRole("textbox", { name: "Neuer Name für „Altname“" }).fill("Neuname");
  await zweiter.keyboard.press("Enter");
  await expect(karte.getByText("Neuname", { exact: true })).toBeVisible();
  await zweiter.close();

  // Archivieren lädt die Seite neu, das Formular bleibt stehen
  await page.getByRole("button", { name: "Archivieren", exact: true }).click();
  await expect(kopfTags(page).getByRole("listitem")).toHaveText(["Neuname"]);
  await expect(pillen(page)).toHaveText(["Neuname"]);
  await page.getByRole("textbox", { name: "Straße" }).first().fill("Hafenstr. 1");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await expect(page.getByText("Gespeichert. Die vorige Fassung")).toBeVisible();
  await page.reload();
  await warteAufSeite(page);
  await expect(kopfTags(page).getByRole("listitem")).toHaveText(["Neuname"]);
});

test("Zusammenführen: Ein Fehler vom Umbenennen steht nicht mehr hinter dem Dialog (#4267)", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=stammdaten");
  const karte = page.getByRole("region", { name: "Tags", exact: true });
  await karte.getByRole("button", { name: "Aktionen für Tag Neuname" }).click();
  await page.getByRole("menuitem", { name: "Umbenennen" }).click();
  const name = karte.getByRole("textbox", { name: "Neuer Name für „Neuname“" });
  await name.fill("Stammkunde");
  await name.press("Enter");
  await expect(karte.getByRole("alert")).toBeVisible();
  await name.press("Escape");
  await karte.getByRole("button", { name: "Aktionen für Tag Neuname" }).click();
  await page.getByRole("menuitem", { name: "Zusammenführen …" }).click();
  await expect(page.getByRole("dialog", { name: "Tag „Neuname“ zusammenführen" })).toBeVisible();
  // Über das Attribut: Hinter dem modalen Dialog findet getByRole nichts
  await expect(karte.locator('[role="alert"]')).toHaveCount(0);
});

/** Zusammenführen von „Neuname“ abschicken, während der Server hängt; `scheitern` lässt die Anfrage danach abbrechen */
async function zusammenfuehrenHaengt(page: Page) {
  await gehe(page, "/einstellungen?bereich=stammdaten");
  const karte = page.getByRole("region", { name: "Tags", exact: true });
  await karte.getByRole("button", { name: "Aktionen für Tag Neuname" }).click();
  await page.getByRole("menuitem", { name: "Zusammenführen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Tag „Neuname“ zusammenführen" });
  await dialog.getByRole("combobox", { name: "Aufgehen in" }).click();
  await page.getByRole("option", { name: /^Stammkunde/ }).click();
  let scheitern = () => {};
  const gehalten = new Promise<void>((resolve) => {
    scheitern = resolve;
  });
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await gehalten;
    await route.abort();
  });
  const absenden = dialog.getByRole("button", { name: "Zusammenführen" });
  await absenden.focus();
  await absenden.press("Enter");
  await expect(absenden).toBeDisabled();
  return { dialog, absenden, scheitern };
}

test("Zusammenführen: Der Dialog bleibt mit Esc offen, solange er speichert, und zeigt einen Fehler (#4267)", async ({ page }) => {
  const { dialog, scheitern } = await zusammenfuehrenHaengt(page);
  // Zweimal: Beim zweiten schließt Chrome auch einen Dialog, der das erste abgelehnt hat
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  scheitern();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
});

test("Zusammenführen: Scheitert es, steht der Fokus wieder auf „Zusammenführen“ (#4267)", async ({ page }) => {
  const { dialog, absenden, scheitern } = await zusammenfuehrenHaengt(page);
  scheitern();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(absenden).toBeEnabled();
  await fokusAuf(page, absenden);
  await page.unrouteAll({ behavior: "wait" });
});

test.describe("Handy", () => {
  test.use({ viewport: HANDY, hasTouch: true, isMobile: true });

  test("Handy: Blatt mit Suche, Haken und Fertig, Anlegen mit Enter und Fertig", async ({ page }) => {
    await kontaktAnlegen(page, "Handywerk GmbH");
    await tagFeld(page).tap();
    const blatt = page.getByRole("dialog", { name: /^Tags/ });
    const suche = blatt.getByRole("combobox", { name: "Tags suchen" });
    await expect(suche).toHaveAttribute("placeholder", "Suchen oder neu anlegen");
    await blatt.getByRole("option", { name: "Stammkunde" }).tap();
    await expect(blatt.getByRole("option", { name: "Stammkunde" })).toHaveAttribute("aria-selected", "true");
    await suche.fill("Baustelle");
    await suche.press("Enter");
    await expect(suche).toHaveValue("");
    // „Fertig“ mit getipptem Namen legt ihn an wie Enter, statt ihn zu verwerfen
    await suche.fill("Herbst");
    await blatt.getByRole("button", { name: "Fertig" }).tap();
    await expect(blatt).toHaveCount(0);
    await expect(pillen(page)).toHaveText(["Stammkunde", "Baustelle", "Herbst"]);
    await anlegenUndWarten(page);
    await expect(kopfTags(page).getByRole("listitem")).toHaveText(["Baustelle", "Herbst", "Stammkunde"]);

    // Passen die Tags in die Zeile, sind sie kein Halt für die Tastatur; rollen sie, nehmen sie den Fokus an (WCAG 2.1.1)
    await expect(kopfTags(page)).not.toHaveAttribute("tabindex");
    await tagFeld(page).tap();
    for (const name of ["Zahlt immer pünktlich", "Agentur für Gestaltung"]) {
      await suche.fill(name);
      await suche.press("Enter");
    }
    await blatt.getByRole("button", { name: "Fertig" }).tap();
    await page.getByRole("button", { name: "Speichern", exact: true }).first().tap();
    await expect(kopfTags(page).getByRole("listitem")).toHaveCount(5);
    await expect(kopfTags(page)).toHaveAttribute("tabindex", "0");
  });
});

test("CSV-Import: Spalte „Tags“ ist zugeordnet, ein gekürzter Tag steht als Hinweis da, die Tags stehen in der Liste", async ({ page }) => {
  const lang = "Langer Name ".repeat(4).trim();
  const datei = ["Firmenname;Tags", 'Brückenbau Süd GmbH;"stammkunde, Baustelle"', `Weinhaus Ahr GmbH;${lang}`].join("\r\n");
  await gehe(page, "/csv-import?art=kontakte");
  await page.getByLabel("CSV-Datei").setInputFiles([{ name: "kontakte.csv", mimeType: "text/csv", buffer: Buffer.from(datei) }]);
  await page.getByRole("button", { name: "Vorschau" }).click();
  const vorschau = page.getByRole("region", { name: "Vorschau" });
  await expect(vorschau.getByRole("row", { name: /Weinhaus Ahr GmbH/ })).toContainText(`Auf 40 Zeichen gekürzt: Tag „${lang.slice(0, 40).trim()}“`);
  // Mit Hinweis vor den übrigen neuen, sonst fiele er in einer langen Datei hinter die 200 gezeigten Zeilen
  await expect(vorschau.locator("tbody tr").first()).toContainText("Weinhaus Ahr GmbH");
  await vorschau.getByRole("button", { name: "2 Kontakte übernehmen" }).click();
  await expect(page.getByText(/2 Kontakte übernommen/)).toBeVisible();

  await gehe(page, "/kontakte");
  const zeile = page.getByRole("region", { name: "Kontaktliste" }).getByRole("link", { name: /^Brückenbau Süd GmbH/ });
  await expect(zeile.locator(".pill-text")).toHaveText([/baustelle/i, /stammkunde/i]);
});
