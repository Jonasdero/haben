import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { protokollEintragen } from "../src/server/db/test-protokoll.ts";
import { day } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { LAPTOP, sichtbar, zumEnde } from "./kopfzeile.ts";
import {
  axeVerstoesse,
  kontoVerbinden,
  bestaetigen,
  faktenZeigen,
  durchlaufSeite,
  kundeWaehlen,
  ohneAxeVerstoesse,
  rechnungFestschreiben,
} from "./einrichtung.ts";
import { abzugEinspielen } from "./abzug.ts";
import { editorAbschnittKopf, editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { pickOption } from "./pick-option.ts";
import { abgearbeitet, gehe, warteAufSeite } from "./warten.ts";

/**
 * Abschnitt von rechnungen (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Kassenbuch und Bareinnahmen, SEPA-Lastschrift, Beleggestaltung mit eigenem Layout und Rechnungsdatum vor
 * der letzten Rechnung.
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-kasse" satisfies Durchlauf;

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

test("Kassenbuch: leeres Pflichtfeld meldet sich am Feld, der Fokus steht dort, keine Blase des Browsers", async () => {
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  const betrag = form.getByLabel("Betrag (€)");
  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(betrag).toBeFocused();
  await expect(betrag).toHaveAttribute("aria-invalid", "true");
  await expect(betrag).toHaveAccessibleDescription("Betrag fehlt.");
  // Für Screenreader bleibt das Feld Pflicht; prüfen tut das Formular, nicht der Browser
  await expect(betrag).toHaveAttribute("required", "");
  expect(await form.evaluate((f: HTMLFormElement) => f.noValidate)).toBe(true);
  await expect(page.getByRole("status").filter({ hasText: "gebucht" })).toHaveCount(0);
  // Die Meldung verschwindet, sobald die Angabe stimmt
  await betrag.fill("50");
  await expect(betrag).not.toHaveAttribute("aria-invalid");
  await expect(form.getByText("Betrag fehlt.")).toHaveCount(0);
});

test("Kassenbuch: Einlage, Entnahme über Bestand abgelehnt, Storno", async () => {
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await form.getByLabel("Betrag (€)").fill("50");
  await form.getByLabel("Anlass (optional)").fill("Wechselgeld");
  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Nr. 1 gebucht" })).toBeVisible();
  await pickOption(form.getByRole("combobox", { name: "Art" }), "Entnahme");
  await form.getByLabel("Betrag (€)").fill("80");
  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(page.getByRole("alert")).toContainText("negativ");
  const liste = page.getByRole("region", { name: "Kassenbuch" });
  await expect(liste).toContainText("Wechselgeld");
  const stornieren = liste.getByRole("button", { name: "Nr. 1 stornieren" });
  await stornieren.click();
  await faktenZeigen(page, "Nummer", "Text", "Betrag");
  await bestaetigen(page, "Stornieren");
  await expect(page.getByRole("status").filter({ hasText: "Storniert mit Nr. 2" })).toBeVisible();
  await expect(liste).toContainText("Storno Nr. 1: Wechselgeld");
  // Nur ein nachgetragener Eintrag nennt den Tag der Erfassung (#3363); diese beiden sind von heute
  await expect(liste).not.toContainText("erfasst am");
});

test("Kassenbuch: Beleg beim Eintragen und danach, Eigenbeleg als PDF, nach dem Storno keins von beiden (#3377)", async () => {
  const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4 ${name}`) });
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  const liste = page.getByRole("region", { name: "Kassenbuch" });
  await form.getByLabel("Betrag (€)").fill("30");
  await form.getByLabel("Anlass (optional)").fill("Münzen für den Automaten");
  await form.getByLabel("Beleg (optional)").setInputFiles(pdf("Bankquittung.pdf"));
  await form.getByRole("button", { name: "Buchen" }).click();
  const zeile = liste.locator(".table-row").filter({ hasText: "Münzen für den Automaten" });
  await expect(zeile.getByRole("link", { name: "Bankquittung.pdf" })).toBeVisible();
  await expect(form.getByText("Keine Datei gewählt")).toBeVisible();

  const menue = zeile.getByRole("button", { name: /^Aktionen für Nr\. \d+$/ });
  await menue.click();
  await page.getByRole("menuitem", { name: "Beleg anhängen" }).click();
  const dialog = page.getByRole("dialog", { name: /^Beleg anhängen: Nr\. / });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(menue).toBeFocused();
  await menue.click();
  await page.getByRole("menuitem", { name: "Beleg anhängen" }).click();
  await dialog.getByRole("button", { name: "Anhängen" }).click();
  await expect(dialog.getByText("Wähle eine Datei.")).toBeVisible();
  expect(await axeVerstoesse(page, undefined, "dialog[open]")).toEqual([]);
  await dialog.getByLabel("Datei").setInputFiles(pdf("Bankquittung.pdf"));
  await dialog.getByRole("button", { name: "Anhängen" }).click();
  await expect(dialog.getByRole("alert")).toContainText("hängt schon an der Kassenzeile");
  await dialog.getByLabel("Datei").setInputFiles(pdf("Eigenbeleg-unterschrieben.pdf"));
  await dialog.getByRole("button", { name: "Anhängen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(menue).toBeFocused();
  const datei = zeile.getByRole("link", { name: "Eigenbeleg-unterschrieben.pdf" });
  const antwort = await page.request.get((await datei.getAttribute("href"))!);
  expect(await antwort.text()).toBe("%PDF-1.4 Eigenbeleg-unterschrieben.pdf");

  await menue.click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Eigenbeleg herunterladen (PDF)" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^Eigenbeleg-Kasse-\d+-.*\.pdf$/);

  await zeile.getByRole("button", { name: /stornieren$/ }).click();
  await bestaetigen(page, "Stornieren");
  await expect(page.getByRole("status").filter({ hasText: "Storniert mit" })).toBeVisible();
  await expect(liste.getByRole("button", { name: /^Aktionen für Nr/ })).toHaveCount(0);
  await expect(datei).toBeVisible();
});

test("Kassenbuch: Nach Esc schließt ein Beleg, der noch ankommt, nicht den Dialog der nächsten Zeile (#4267)", async () => {
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  const liste = page.getByRole("region", { name: "Kassenbuch" });
  const zeile = (text: string) =>
    liste
      .locator(".table-row")
      .filter({ hasText: text })
      .filter({ has: page.getByRole("button", { name: /stornieren$/ }) });
  for (const text of ["Erste Einlage", "Zweite Einlage"]) {
    await form.getByLabel("Betrag (€)").fill("10");
    await form.getByLabel("Anlass (optional)").fill(text);
    await form.getByRole("button", { name: "Buchen" }).click();
    await expect(zeile(text)).toBeVisible();
  }
  const dialog = page.getByRole("dialog", { name: /^Beleg anhängen: Nr\. / });
  const oeffnen = async (text: string) => {
    await zeile(text)
      .getByRole("button", { name: /^Aktionen für Nr\. \d+$/ })
      .click();
    await page.getByRole("menuitem", { name: "Beleg anhängen" }).click();
    await expect(dialog).toContainText(text);
  };

  let ankommen = () => {};
  const gehalten = new Promise<void>((resolve) => {
    ankommen = resolve;
  });
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() === "POST") await gehalten;
    await route.fallback();
  });
  await oeffnen("Erste Einlage");
  await dialog.getByLabel("Datei").setInputFiles({ name: "Erster.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 Erster") });
  await dialog.getByRole("button", { name: "Anhängen" }).click();
  await expect(dialog.getByRole("button", { name: "Hänge an …" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await oeffnen("Zweite Einlage");
  ankommen();
  await expect(page.getByText(/^Beleg an Nr\. \d+ angehängt\.$/)).toBeAttached();
  await abgearbeitet(page);
  await expect(dialog).toContainText("Zweite Einlage");
  await page.unrouteAll({ behavior: "wait" });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();

  // Die Tests danach rechnen mit dem Bestand davor
  for (const text of ["Erste Einlage", "Zweite Einlage"]) {
    await zeile(text)
      .getByRole("button", { name: /stornieren$/ })
      .click();
    await bestaetigen(page, "Stornieren");
    await expect(zeile(text)).toHaveCount(0);
  }
});

test("Kasse: nennt bar bezahlte Belege, die noch nicht gebucht sind, und führt zu ihnen (#3363)", async () => {
  const hinweis = page.getByRole("link", { name: "1 bar bezahlten Beleg", exact: true });
  await go("/kasse");
  await expect(hinweis).toHaveCount(0);
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`insert into documents (filename, mime_type, size, sha256, supplier_name, payment)
      values ('parkschein.pdf', 'application/pdf', 1, 'e2e-kasse-ungebucht', 'Parkhaus Altstadt', 'kasse')`;
    await go("/kasse");
    await hinweis.click();
    await expect(page).toHaveURL(/\/belege\?status=pruefen/);
    await expect(page.getByText("Parkhaus Altstadt").first()).toBeVisible();
    // Beim Zählen erklärt er die Differenz (#3364)
    await go("/kasse/zaehlen");
    await expect(page.getByText("1 bar bezahlter Beleg ist noch nicht gebucht")).toBeVisible();
    await expect(page.getByRole("link", { name: "Parkhaus Altstadt" })).toBeVisible();
  } finally {
    await sql`delete from documents where sha256 = 'e2e-kasse-ungebucht'`;
    await sql.end();
  }
});

test("Kassenbuch je Monat: Auswahl, Blättern, Datum im Formular, Download als PDF und CSV (#3363)", async () => {
  await go("/kasse?jahr=2025&zeitraum=m12");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kassenbuch Dezember 2025");
  await expect(page.getByText("Keine Einträge im gewählten Zeitraum")).toBeVisible();
  const datum = page.getByRole("form", { name: "Kassenbuchung eintragen" }).getByLabel("Datum");
  await expect(datum).toHaveValue("31.12.2025");
  const zeitraum = page.getByRole("navigation", { name: "Zeitraum wählen" });
  await zeitraum.getByRole("link", { name: "Vormonat November 2025" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kassenbuch November 2025");
  await expect(datum).toHaveValue("30.11.2025");
  await zeitraum.getByRole("combobox", { name: "Zeitraum" }).selectOption("q4");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kassenbuch 4. Quartal 2025");
  for (const [name, datei] of [
    ["PDF", "Kassenbuch-2025-Q4-Mustermann-IT-Max-Mustermann.pdf"],
    ["CSV", "Kassenbuch-2025-Q4-Mustermann-IT-Max-Mustermann.csv"],
  ] as const) {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name, exact: true }).click()]);
    expect(download.suggestedFilename()).toBe(datei);
  }
});

test("Kasse: Rechnung bar bezahlt, erst ein Teil, dann der Rest von der Rechnung aus, Storno der Bareinnahme", async ({ browser }) => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await page.getByLabel("Rechnungsdatum").fill(day(-3));
  await bezeichnungFeld(page, 1).fill("Flyer gedruckt, bar bezahlt");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const invoicePath = new URL(page.url()).pathname;
  const number = (await page.getByRole("heading", { level: 1 }).textContent())?.match(/^Rechnung (\S+)/)?.[1] ?? "";
  expect(number).not.toBe("");
  const zahlungen = page.getByRole("region", { name: "Zahlungen" });
  await expect(zahlungen).toContainText("Noch keine Zahlung");
  // Offen und nicht versendet: genau eine Hauptaktion, der Versand (#2113)
  const hauptaktionen = page.locator("main .btn-primary").filter({ visible: true });
  await expect(hauptaktionen).toHaveCount(1);
  await expect(hauptaktionen).toHaveText("Rechnung senden");

  // Das Storno nennt, was storniert würde; hier nur ansehen
  await page.getByRole("button", { name: "Stornieren" }).click();
  await faktenZeigen(page, "Nummer", "Kunde", "Betrag");
  await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();

  // Teilzahlung in der Kasse: 50,00 € von 119,00 €
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await pickOption(form.getByRole("combobox", { name: "Art" }), "Rechnung bar bezahlt");
  const option = form.getByRole("option", { name: new RegExp(`^${number} · Rheinpixel GmbH`) });
  await form.getByRole("combobox", { name: /^Rechnung/ }).selectOption((await option.getAttribute("value"))!);
  await expect(form.getByLabel("Betrag (€)")).toHaveValue("119,00");
  await form.getByLabel("Betrag (€)").fill("50,00");
  await expect(form).toContainText(/Danach bleiben 69,00\s€ offen/);
  await expect(form.getByRole("checkbox", { name: /als Skonto ausbuchen/ })).not.toBeChecked();
  await form.getByRole("button", { name: "Buchen" }).click();
  const teilGebucht = page.getByRole("status").filter({ hasText: `gebucht: Bareinnahme Rechnung ${number} über 50,00` });
  await expect(teilGebucht).toBeVisible();
  const teilNr = (await teilGebucht.textContent())?.match(/Nr\. (\d+) gebucht/)?.[1] ?? "";
  const liste = page.getByRole("region", { name: "Kassenbuch" });
  await expect(liste.getByRole("link", { name: `Rechnung ${number} · Rheinpixel GmbH` })).toBeVisible();

  await go(invoicePath);
  await expect(page.getByText("Teilbezahlt").first()).toBeVisible();
  await expect(zahlungen).toContainText("bar am");

  // Kasse ausgeblendet (Einstellungen › Bereiche): Die Barzahlung an der Rechnung fällt mit weg
  await go("/einstellungen?bereich=bereiche");
  const kasseSchalter = page.getByRole("region", { name: "Bereiche im Menü" }).getByRole("checkbox", { name: "Kasse", exact: true });
  await expect(kasseSchalter).toHaveAccessibleDescription("Blendet auch die Barzahlung an der Rechnung aus");
  await kasseSchalter.uncheck();
  await expect(page.getByText("Kasse ist ausgeblendet.")).toBeVisible();
  await go(invoicePath);
  await expect(zahlungen).toContainText("bar am");
  await expect(zahlungen.getByRole("link", { name: "Barzahlung in der Kasse erfassen" })).toHaveCount(0);
  await go("/einstellungen?bereich=bereiche");
  await kasseSchalter.check();
  await expect(page.getByText("Kasse steht wieder im Menü.")).toBeVisible();
  await go(invoicePath);

  // Der Rest von der Rechnung aus: Rechnung und offener Betrag sind vorbelegt; mehr als offen lehnt Haben ab
  await zahlungen.getByRole("link", { name: "Barzahlung in der Kasse erfassen" }).click();
  await page.waitForURL(/\/kasse\?rechnung=/);
  await warteAufSeite(page);
  await expect(form.getByRole("combobox", { name: "Art" })).toHaveText("Rechnung bar bezahlt");
  await expect(form.getByLabel("Betrag (€)")).toHaveValue("69,00");
  // Die Bareinnahme mit Rechnung prüft axe hier, am Desktop und am Handy (WCAG 2.2 AA wie barrierefreiheit.spec.ts)
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  for (const width of [1440, 390]) {
    await axePage.setViewportSize({ width, height: 900 });
    await gehe(axePage, page.url());
    await expect(axePage.getByLabel("Betrag (€)")).toHaveValue("69,00");
    const { violations } = await new AxeBuilder({ page: axePage })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
      `/kasse mit Rechnung bei ${width} px`,
    ).toEqual([]);
  }
  await context.close();
  // Mehr als offen wird nicht mehr abgelehnt, sondern aufgeteilt (#455): Der Teil darüber wäre eine weitere Einnahme
  await form.getByLabel("Betrag (€)").fill("70,00");
  await expect(form).toContainText(/1,00\s€ darüber werden eine weitere Einnahme/);
  await expect(form.getByRole("group", { name: /Weitere Einnahme über 1,00/ })).toBeVisible();
  await form.getByLabel("Betrag (€)").fill("69,00");
  await expect(form.getByRole("group", { name: /Weitere Einnahme/ })).toHaveCount(0);
  await form.getByRole("button", { name: "Buchen" }).click();
  const gebucht = page.getByRole("status").filter({ hasText: `gebucht: Bareinnahme Rechnung ${number} über 69,00` });
  await expect(gebucht).toBeVisible();
  const restNr = (await gebucht.textContent())?.match(/Nr\. (\d+) gebucht/)?.[1] ?? "";

  await go(invoicePath);
  await expect(page.getByText("Bezahlt").first()).toBeVisible();
  await expect(zahlungen.getByRole("link", { name: "Barzahlung in der Kasse erfassen" })).toBeHidden();
  // Bezahlt: kein nächster Schritt, also keine Hauptaktion; der Versand bleibt als normaler Knopf
  await expect(page.getByRole("region", { name: "Per E-Mail" }).getByRole("button", { name: "Rechnung senden" })).toBeVisible();
  await expect(hauptaktionen).toHaveCount(0);

  // Storno der Restzahlung als Gegenzeile: Die Rechnung ist wieder teilweise offen
  await go("/kasse");
  const stornieren = liste.getByRole("button", { name: `Nr. ${restNr} stornieren` });
  await stornieren.click();
  await bestaetigen(page, "Stornieren");
  await expect(page.getByRole("status").filter({ hasText: "Storniert mit Nr." })).toBeVisible();
  await expect(liste).toContainText(`Storno Nr. ${restNr}: Rechnung ${number}`);
  await go(invoicePath);
  await expect(page.getByText("Teilbezahlt").first()).toBeVisible();
  await expect(zahlungen).toContainText("storniert");

  await test.step("In einem zweiten Tab die Teilzahlung storniert: Der alte Rest wird nicht als Skonto ausgebucht", async () => {
    await zahlungen.getByRole("link", { name: "Barzahlung in der Kasse erfassen" }).click();
    await page.waitForURL(/\/kasse\?rechnung=/);
    await restNachStorno(page, teilNr);
  });
});

/** Von 119,00 sind 50,00 gezahlt, 60,00 bar ließen 9,00 Rest; nach dem Storno der Teilzahlung wären es 59,00 */
async function restNachStorno(page: Page, teilNr: string) {
  await warteAufSeite(page);
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await expect(form.getByLabel("Betrag (€)")).toHaveValue("69,00");
  await form.getByLabel("Betrag (€)").fill("60,00");
  await form.getByRole("checkbox", { name: /^Rest von 9,00\s€ als Skonto ausbuchen$/ }).check();

  const zweiterTab = await page.context().newPage();
  await gehe(zweiterTab, "/kasse");
  await zweiterTab.getByRole("button", { name: `Nr. ${teilNr} stornieren` }).click();
  await bestaetigen(zweiterTab, "Stornieren");
  await expect(zweiterTab.getByRole("status").filter({ hasText: "Storniert mit Nr." })).toBeVisible();
  await zweiterTab.close();

  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(page.getByRole("alert")).toContainText(/Auszubuchen wären jetzt 59,00\s€, nicht 9,00\s€\. Gebucht wurde nichts\./);
  await gehe(page, page.url());
  await expect(form.getByLabel("Betrag (€)")).toHaveValue("119,00");

  // Mit dem neuen Rest geht es
  await form.getByLabel("Betrag (€)").fill("60,00");
  await form.getByRole("checkbox", { name: /^Rest von 59,00\s€ als Skonto ausbuchen$/ }).check();
  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(page.getByRole("status").filter({ hasText: /über 60,00\s€, Rest als Skonto ausgebucht/ })).toBeVisible();
}

test("Kasse: Bareinnahme ohne Rechnung als Tagessumme mit Steuer und Notiz, Storno (#276)", async ({ browser }) => {
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await pickOption(form.getByRole("combobox", { name: "Art" }), "Bareinnahme ohne Rechnung");
  // Regelbesteuert: 19 %, 7 % oder steuerfrei; die Kleinunternehmer-Option fehlt
  const steuer = form.getByLabel("Umsatzsteuer");
  await expect(steuer).toHaveValue("regulaer:1900");
  await expect(steuer.getByRole("option")).toHaveText(["Regulär 19 %", "Regulär 7 %", "steuerfrei (§ 4 Nr. 8 bis 29 UStG)"]);
  // Die Notiz ist Pflicht: Ohne Rechnung ist sie der Nachweis
  await expect(form.getByLabel("Notiz")).toHaveAttribute("required", "");
  // Das Formular der Bareinnahme prüft axe am Desktop und am Handy (WCAG 2.2 AA wie barrierefreiheit.spec.ts)
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  for (const width of [1440, 390]) {
    await axePage.setViewportSize({ width, height: 900 });
    await gehe(axePage, page.url());
    await pickOption(axePage.getByRole("combobox", { name: "Art" }), "Bareinnahme ohne Rechnung");
    await expect(axePage.getByLabel("Umsatzsteuer")).toBeVisible();
    const { violations } = await new AxeBuilder({ page: axePage })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
      `/kasse mit Bareinnahme bei ${width} px`,
    ).toEqual([]);
  }
  await context.close();

  await form.getByLabel("Betrag (€)").fill("107,00");
  await steuer.selectOption("regulaer:700");
  await form.getByLabel("Notiz").fill("Wochenmarkt, Tagessumme Bücher");
  await form.getByRole("button", { name: "Buchen" }).click();
  const gebucht = page.getByRole("status").filter({ hasText: "gebucht: Bareinnahme über 107,00 €, 7 %." });
  await expect(gebucht).toBeVisible();
  const nr = (await gebucht.textContent())?.match(/Nr\. (\d+) gebucht/)?.[1] ?? "";
  const liste = page.getByRole("region", { name: "Kassenbuch" });
  await expect(liste).toContainText("Wochenmarkt, Tagessumme Bücher");
  await expect(liste).toContainText("Bareinnahme · 7 %");

  await liste.getByRole("button", { name: `Nr. ${nr} stornieren` }).click();
  await bestaetigen(page, "Stornieren");
  await expect(page.getByRole("status").filter({ hasText: "Storniert mit Nr." })).toBeVisible();
  await expect(liste).toContainText(`Storno Nr. ${nr}: Wochenmarkt, Tagessumme Bücher`);
});

test("Kasse: Barzahlung aufteilen, Rechnung voll und Trinkgeld als weitere Einnahme (#455)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await page.getByLabel("Rechnungsdatum").fill(day(-1));
  await bezeichnungFeld(page, 1).fill("Fotoshooting, bar bezahlt mit Trinkgeld");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const invoicePath = new URL(page.url()).pathname;
  const number = (await page.getByRole("heading", { level: 1 }).textContent())?.match(/^Rechnung (\S+)/)?.[1] ?? "";

  await go("/einstellungen?bereich=konten");
  const karte = page.getByRole("region", { name: "Kostenstellen", exact: true });
  const neu = karte.getByRole("form", { name: "Neue Kostenstelle" });
  await neu.getByLabel("Kennung").fill("SERVICE");
  await neu.getByLabel("Name", { exact: true }).fill("Service");
  await neu.getByRole("button", { name: "Kostenstelle anlegen" }).click();
  await expect(karte.getByText("KOST1 · SERVICE", { exact: true })).toBeVisible();

  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  // Eine Kostenstelle der Bareinnahme geht beim Wechsel der Art nicht auf die weitere Einnahme über (#3770)
  await pickOption(form.getByRole("combobox", { name: "Art" }), "Bareinnahme ohne Rechnung");
  await pickOption(form.getByRole("combobox", { name: "KOST1" }), "SERVICE Service");
  await pickOption(form.getByRole("combobox", { name: "Art" }), "Rechnung bar bezahlt");
  const option = form.getByRole("option", { name: new RegExp(`^${number} · Rheinpixel GmbH`) });
  await form.getByRole("combobox", { name: /^Rechnung/ }).selectOption((await option.getAttribute("value"))!);
  // 125,00 € für 119,00 €: Die Rechnung ist bezahlt, 6,00 € werden eine weitere Einnahme
  await form.getByLabel("Betrag (€)").fill("125,00");
  await expect(form).toContainText(/6,00\s€ darüber werden eine weitere Einnahme/);
  const weitere = form.getByRole("group", { name: /Weitere Einnahme über 6,00/ });
  await expect(weitere.getByLabel("Umsatzsteuer")).toHaveValue("regulaer:1900");
  await weitere.getByLabel("Notiz zur weiteren Einnahme").fill("Trinkgeld");
  const kost1 = weitere.getByRole("combobox", { name: "KOST1 der weiteren Einnahme", exact: true });
  await expect(kost1).toHaveText("Ohne Kostenstelle");
  await expect(kost1).not.toHaveAttribute("aria-required");
  await pickOption(kost1, "SERVICE Service");
  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: `gebucht: Bareinnahme Rechnung ${number} über 119,00 €, dazu 6,00 € als weitere Einnahme (19 %).` }),
  ).toBeVisible();
  const liste = page.getByRole("region", { name: "Kassenbuch" });
  await expect(liste).toContainText(`Trinkgeld zu Rechnung ${number}`);
  await expect(liste).toContainText("Bareinnahme · 19 %");
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    // Erlös und Umsatzsteuer der weiteren Einnahme, nicht die Rechnung
    expect(await sql`select credit from journal_lines where kost1 = 'SERVICE' order by credit desc`).toEqual([{ credit: 5_04 }, { credit: 96 }]);
  } finally {
    await sql.end();
  }
  await go(invoicePath);
  await expect(page.getByText("Bezahlt").first()).toBeVisible();
});

test("Ein langes Wort im Titel des Dialogs wird umbrochen, nicht abgeschnitten", async () => {
  const name = "Warenwirtschaftsbestelluebersichtsseiten"; // 40 Zeichen, mehr nimmt das Formular nicht
  await go("/einstellungen?bereich=seiten");
  const form = page.getByRole("form", { name: "Neue eigene Seite" });
  await form.getByLabel("Name im Menü").fill(name);
  await form.getByLabel("Adresse").fill("https://n8n.example.com/form");
  await form.getByRole("button", { name: "Seite hinzufügen" }).click();
  const entfernen = page.getByRole("button", { name: `${name} entfernen` });
  await expect(entfernen).toBeVisible();
  await page.setViewportSize({ width: 320, height: 720 });
  await entfernen.click();
  const dialog = page.getByRole("dialog", { name: /aus dem Menü entfernen\?$/ });
  const titel = dialog.getByRole("heading");
  await expect(titel).toBeVisible();
  const passt = await titel.evaluate((element) => element.scrollWidth <= element.clientWidth);
  await dialog.getByRole("button", { name: "Entfernen" }).click();
  await expect(entfernen).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(passt).toBe(true);
});

test("Doppelklick auf Stornieren im Kassenbuch: Liegt der rote Knopf des Dialogs darunter, bestätigt der zweite Klick nicht", async () => {
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await form.getByLabel("Betrag (€)").fill("20");
  await form.getByLabel("Anlass (optional)").fill("Doppelklick");
  await form.getByRole("button", { name: "Buchen" }).click();
  const eintrag = page.getByRole("region", { name: "Kassenbuch" }).locator(".table-row").filter({ hasText: "Doppelklick" });
  await expect(eintrag).toBeVisible();

  // Handy: Der Knopf der Zeile steht rechts wie die Aktion im Dialog; ob sie sich decken, hängt nur noch an der Höhe
  await page.setViewportSize({ width: 375, height: 812 });
  const stornieren = eintrag.getByRole("button", { name: /stornieren$/ });
  await stornieren.click();
  const dialog = page.getByRole("dialog", { name: /stornieren\?$/ });
  const aktion = (await dialog.getByRole("button", { name: "Stornieren" }).boundingBox())!;
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.evaluate(() => window.scrollTo(0, 0));
  const unterDerAktion = aktion.y + aktion.height / 2 - 812 / 2;
  const zeile = (await stornieren.boundingBox())!;
  const mitte = { x: zeile.x + zeile.width / 2, y: zeile.y + zeile.height / 2 };
  expect(mitte.x).toBeGreaterThan(aktion.x);
  expect(mitte.x).toBeLessThan(aktion.x + aktion.width);
  await page.setViewportSize({ width: 375, height: Math.round(2 * (mitte.y - unterDerAktion)) });

  await page.mouse.dblclick(mitte.x, mitte.y);
  await expect(dialog).toBeVisible();
  await expect(eintrag).not.toContainText("storniert");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("Entwurf aus dem stehenden Kopf speichern: die Bestätigung erscheint im Fenster (#356)", async () => {
  const vorher = page.viewportSize();
  await page.setViewportSize(LAPTOP);
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page);
  // Leere Position: „Festschreiben“ fragt nicht nach, sondern nennt direkt unter jedem Feld, was fehlt (DESIGN.md, Gesperrte
  // Knöpfe, Felder); der Fokus geht ins erste Feld mit Fehler (#1277, #355)
  const festschreiben = page.locator(".main > .page-head").getByRole("button", { name: "Festschreiben" });
  const menge = page.getByLabel("Menge Position 1");
  const preis = page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/);
  await festschreiben.click();
  await expect(bezeichnungFeld(page, 1)).toBeFocused();
  await expect(bezeichnungFeld(page, 1)).toHaveAccessibleDescription("Bezeichnung fehlt.");
  await expect(preis).toHaveAttribute("aria-invalid", "true");
  await expect(preis).toHaveAccessibleDescription("Einzelpreis fehlt.");
  const direktDarunter = async (feld: Locator, text: string) => {
    const f = (await feld.boundingBox())!;
    const m = (await page.getByText(text, { exact: true }).boundingBox())!;
    expect(m.y - (f.y + f.height)).toBeGreaterThanOrEqual(0);
    expect(m.y - (f.y + f.height)).toBeLessThanOrEqual(8);
    expect(Math.abs(m.x - f.x)).toBeLessThanOrEqual(12);
  };
  await direktDarunter(bezeichnungFeld(page, 1), "Bezeichnung fehlt.");
  await direktDarunter(preis, "Einzelpreis fehlt.");
  await expect(menge).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await bezeichnungFeld(page, 1).fill("Beratung");
  await menge.fill("0");
  await festschreiben.click();
  await expect(menge).toBeFocused();
  await expect(menge).toHaveAccessibleDescription("Menge muss eine Zahl über 0 sein.");
  await expect(bezeichnungFeld(page, 1)).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await menge.fill("1");
  await preis.fill("100");
  const speichern = page.locator(".main > .page-head").getByRole("button", { name: "Speichern", exact: true });
  await speichern.click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}/);
  await expect(speichern).toBeDisabled();
  // Nach dem ersten Speichern lädt die Seite neu: eine zu frühe Eingabe ginge dabei verloren
  await expect(async () => {
    await bezeichnungFeld(page, 1).fill("Beratung geändert");
    await expect(speichern).toBeEnabled({ timeout: 1000 });
  }).toPass();
  await zumEnde(page);
  await speichern.click();
  await sichtbar(page.getByRole("status").filter({ hasText: "Entwurf gespeichert." }));
  if (vorher) await page.setViewportSize(vorher);
});

test("Kasse: Bareinnahme ohne Rechnung aus einem Monat, in dem noch § 19 galt, bietet „Kleinunternehmer“ an (#276)", async () => {
  // Stand im Änderungsprotokoll: vor 40 Tagen Kleinunternehmer, heute nicht mehr (Ausschalten geht jederzeit), wie in
  // belege-steuern-bank.spec.ts (#295). Der Server prüft die Behandlung gegen den Stand am Ende des Monats der Bareinnahme.
  const datum = day(-40);
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await protokollEintragen(
      sql,
      [
        { at: `${datum}T12:00:00Z`, tableName: "company", rowId: "1", action: "UPDATE", newValue: { kleinunternehmer: true } },
        { at: new Date().toISOString(), tableName: "company", rowId: "1", action: "UPDATE", newValue: { kleinunternehmer: false } },
      ],
      "e2e",
    );
  } finally {
    await sql.end();
  }
  await go("/kasse");
  const form = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await pickOption(form.getByRole("combobox", { name: "Art" }), "Bareinnahme ohne Rechnung");
  await form.getByLabel("Datum").fill(datum);
  const steuer = form.getByLabel("Umsatzsteuer");
  // Für dieses Datum ist nur „Kleinunternehmer“ oder „steuerfrei“ buchbar; 19 % lehnt der Server ab
  await expect(steuer.getByRole("option")).toHaveText(["Kleinunternehmer (§ 19 UStG)", "steuerfrei (§ 4 Nr. 8 bis 29 UStG)"]);
  await expect(steuer).toHaveValue("kleinunternehmer:0");
  await form.getByLabel("Betrag (€)").fill("25,00");
  await form.getByLabel("Notiz").fill("Flohmarkt, Tagessumme");
  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "gebucht: Bareinnahme über 25,00 €, Kleinunternehmer (§ 19 UStG)." })).toBeVisible();
  // Nachgetragen: Die Zeile nennt den Tag der Erfassung (#3363)
  await go(`/kasse?jahr=${datum.slice(0, 4)}`);
  await expect(
    page.getByRole("region", { name: "Kassenbuch" }).getByText(/^Bareinnahme · Kleinunternehmer .* · erfasst am \d{2}\.\d{2}\.\d{4}$/),
  ).toBeVisible();
});

test("Rechnung per SEPA-Lastschrift: Mandat wählen, festschreiben, Vorabankündigung und Zahlungsart 59 in der E-Rechnung (#445)", async () => {
  // Gläubiger-ID (Test-ID der Bundesbank) und ein Mandat für Alpenblick
  await go("/einstellungen");
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Gläubiger-ID").fill("DE98ZZZ09999999999");
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  await go("/kontakte");
  const kontaktPfad = (await page
    .getByRole("link", { name: /Alpenblick Media AG/ })
    .first()
    .getAttribute("href"))!;
  // Ohne Mandat erklärt der Editor das Mandat und verlinkt auf die Stelle beim Kontakt, an der es angelegt wird
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  await editorAbschnittOeffnen(page, "Zahlung");
  await pickOption(page.getByLabel("Zahlungsart", { exact: true }), "SEPA-Lastschrift");
  await expect(page.getByText("Das Mandat ist die Einzugsermächtigung deines Kunden")).toBeVisible();
  const mandatLink = page.getByRole("link", { name: "SEPA-Lastschriftmandate (öffnet in neuem Tab)" });
  await expect(mandatLink).toHaveAttribute("href", `${kontaktPfad}#mandate-heading`);
  await expect(mandatLink).toHaveAttribute("target", "_blank");
  await go(kontaktPfad);
  const karte = page.getByRole("region", { name: "SEPA-Lastschriftmandate" });
  await karte.getByRole("button", { name: "Mandat anlegen" }).click();
  const mandat = karte.getByRole("form", { name: "Neues Mandat" });
  await mandat.getByLabel("Mandatsreferenz").fill("AB-2026-01");
  await mandat.getByLabel("Unterschrieben am").fill(day(-30));
  await mandat.getByLabel("IBAN").fill("DE02120300000000202051");
  await mandat.getByRole("button", { name: "Mandat speichern" }).click();
  await expect(page.getByText("Mandat angelegt.")).toBeVisible();

  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  // Fällig in 7 Tagen: Auch wenn ein Wochenende oder Ostern die Fälligkeit um bis zu 4 Tage verschiebt, liegt sie
  // weniger als 14 Tage entfernt, und der nächste Test kann die Lastschrift sofort einreichen (#904)
  await page.getByLabel("Rechnungsdatum").fill(day(-7));
  await editorAbschnittOeffnen(page, "Zahlung");
  await pickOption(page.getByLabel("Zahlungsart", { exact: true }), "SEPA-Lastschrift");
  // Das jüngste gültige Mandat des Kunden ist vorgewählt; Skonto entfällt bei Lastschrift
  // Über die Rolle: getByLabel mit exact vergleicht den ganzen Text des umschließenden Labels samt gewählter Option
  const mandatFeld = page.getByRole("combobox", { name: "Mandat", exact: true });
  await expect(mandatFeld).toHaveText("AB-2026-01 (CORE)");
  // Mit gewähltem Mandat entfällt die Erklärung, der Hinweis zur Ankündigung bleibt
  await expect(page.getByText("Das Mandat ist die Einzugsermächtigung deines Kunden")).toHaveCount(0);
  await expect(page.getByText("14 Kalendertage vorher beim Kunden sein")).toBeVisible();
  await expect(page.getByRole("button", { name: "Skontostufe hinzufügen" })).toHaveCount(0);
  await bezeichnungFeld(page, 1).fill("Wartung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("250");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await expect(page.getByLabel("Zahlungsart", { exact: true })).toContainText("SEPA-Lastschrift");
  await expect(editorAbschnittKopf(page, "Zahlung").locator(".form-section-kurz")).toHaveText(/^SEPA-Lastschrift/);
  await page.getByRole("button", { name: "Festschreiben" }).first().click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const id = /rechnungen\/([0-9a-f-]{36})/.exec(page.url())![1];
  const xml = await (await page.request.get(`/api/rechnung/${id}/xml`)).text();
  expect(xml).toMatch(/<ram:TypeCode>59<\/ram:TypeCode>/);
  expect(xml).toContain("<ram:DirectDebitMandateID>AB-2026-01</ram:DirectDebitMandateID>");
  expect(xml).toContain("<ram:CreditorReferenceID>DE98ZZZ09999999999</ram:CreditorReferenceID>");
  expect(xml).toContain("per SEPA-Lastschrift");
});

test("Lastschriftdatei: fällige Rechnung wählen, pain.008 herunterladen, danach nicht mehr angeboten (#445)", async () => {
  await go("/lastschriften");
  // Ohne Bankkonto gibt es kein Gläubigerkonto, auf dem der Betrag eingeht
  await expect(page.getByText(/braucht Haben das Konto, auf dem der Betrag eingeht/)).toBeVisible();
  await go("/bank");
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  const kontoForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Konto anlegen" }) });
  await kontoForm.getByRole("textbox", { name: "Name" }).fill("Girokonto");
  await kontoForm.getByRole("textbox", { name: "IBAN" }).fill("DE89 3704 0044 0532 0130 00");
  await kontoForm.getByRole("button", { name: "Konto anlegen" }).click();
  // Das neue Konto ist gewählt: seine Karte steht in der Leiste (#1951)
  await expect(page.getByRole("navigation", { name: "Konten" }).getByRole("link", { name: /^Girokonto/ })).toHaveAttribute("aria-current", "page");
  // Ein zweites Konto, damit Rückfrage und Datei nachweislich das gewählte nehmen (#4078)
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  await kontoForm.getByRole("textbox", { name: "Name" }).fill("Zweitkonto");
  await kontoForm.getByRole("textbox", { name: "IBAN" }).fill("DE75 5121 0800 1245 1261 99");
  await kontoForm.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByRole("navigation", { name: "Konten" }).getByRole("link", { name: /^Zweitkonto/ })).toHaveAttribute("aria-current", "page");

  await go("/lastschriften");
  const form = page.getByRole("form", { name: "SEPA-Lastschrift erzeugen" });
  // Einleitung in drei Schritten statt Dateiformat und Fachwort
  await expect(page.getByRole("list").filter({ hasText: "Online-Banking hochladen" }).getByRole("listitem")).toHaveCount(3);
  await expect(form.getByLabel("Konto, auf das das Geld kommt")).toContainText("Girokonto · DE89 3704 0044 0532 0130 00");
  const zeile = form.getByRole("checkbox", { name: /Alpenblick Media AG .* einziehen/ });
  await expect(form).toContainText("AB-2026-01");
  await expect(form).toContainText("CORE · Erstlastschrift");
  // Filter nach Verfahren und Einzugstag (#2636): steht in der Adresse, „Alle auswählen“ nimmt nur das Gezeigte
  const alle = form.getByRole("button", { name: "Alle auswählen" });
  const leiste = form.getByRole("search", { name: "Lastschriften filtern" });
  await zeile.check();
  await pickOption(leiste.getByRole("combobox", { name: "Verfahren" }), "CORE (Basis)");
  await expect(page).toHaveURL(/verfahren=CORE/);
  // Ein Unsinn als Einzugstag filtert nicht
  await go("/lastschriften?einzug=abc");
  await expect(leiste.getByRole("status")).toHaveText("1 Rechnung");
  // Ein Verfahren ohne Rechnungen, etwa aus einem Lesezeichen
  await go("/lastschriften?verfahren=B2B");
  await expect(leiste.getByRole("status")).toHaveText("0 von 1 Rechnung");
  await expect(alle).toBeDisabled();
  await expect(form.getByText("0 ausgewählt · 0,00 €")).toBeVisible();
  await form.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await leiste.getByRole("combobox", { name: "Einzugstag" }).click();
  await page.getByRole("option", { name: /^Einzug \d/ }).click();
  await expect(page).toHaveURL(/einzug=\d{4}-\d{2}-\d{2}/);
  await alle.click();
  await expect(form.getByText("1 ausgewählt · 297,50 €")).toBeVisible();
  // Erst die Rückfrage (#4078), per Tastatur: Der Fokus steht auf „Abbrechen“, Abbrechen erzeugt nichts und behält die Auswahl
  await form.getByLabel("Konto, auf das das Geld kommt").selectOption({ label: "Zweitkonto · DE75 5121 0800 1245 1261 99" });
  const erzeugen = form.getByRole("button", { name: "Lastschriftdatei erzeugen" });
  const dialog = page.getByRole("dialog", { name: "Lastschriftdatei erzeugen?" });
  await erzeugen.press("Enter");
  await faktenZeigen(page, "Lastschriften", "Summe", "Konto", "Dateien");
  await expect(dialog.locator("dd")).toHaveText(["1", /^297,50\s€$/, /^Zweitkonto · DE75\s5121\s0800\s1245\s1261\s99$/, "1"]);
  await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(erzeugen).toBeFocused();
  await expect(zeile).toBeChecked();
  await expect(page.getByRole("region", { name: "Erzeugte Dateien" })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await erzeugen.click();
  await bestaetigen(page, "Datei erzeugen");
  const datei = await download;
  expect(datei.suggestedFilename()).toMatch(/^HABEN-[0-9A-F]{16}\.xml$/);
  const { readFile } = await import("node:fs/promises");
  const xml = await readFile((await datei.path())!, "utf8");
  expect(xml).toContain("urn:iso:std:iso:20022:tech:xsd:pain.008.001.08");
  expect(xml).toContain("<MndtId>AB-2026-01</MndtId>");
  expect(xml).toContain("<CdtrAcct><Id><IBAN>DE75512108001245126199</IBAN></Id></CdtrAcct>");
  expect(xml).toContain("<SeqTp>FRST</SeqTp>");
  // formatEuro trennt den Betrag mit einem geschützten Leerzeichen vom Euro-Zeichen
  await expect(page.getByText(/1 Lastschrift über 297,50\s€/)).toBeVisible();
  // Der Auslöser ist jetzt gesperrt: Der Fokus steht auf dem Ergebnis statt am Anfang der Seite
  await expect(form.getByRole("status").filter({ hasText: "erzeugt" })).toBeFocused();
  await expect(form.getByRole("checkbox", { name: /Alpenblick Media AG .* einziehen/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Erzeugte Dateien" })).toContainText("297,50 €");
});

test("Beleggestaltung: Einstellungen, die das zugeordnete eigene Layout nicht verwendet, sind aus und sagen warum (#113)", async () => {
  // Hier statt in layouts.spec.ts: Ein eigenes Layout für Rechnungen sähen dort die parallelen Tests der Rechnungsvorschau
  const karte = page.getByRole("region", { name: "Layouts", exact: true });
  const eigeneLayouts = karte.getByRole("region", { name: "Eigene Layouts" });
  const blatt = page.getByRole("region", { name: "Logo und Blatt" });
  const giroCode = blatt.getByRole("checkbox", { name: "GiroCode" });
  const falzmarken = blatt.getByRole("checkbox", { name: "Falz- und Lochmarken" });
  const zuordnen = async (art: string, layout: string) => {
    // Die Wahl je Belegart steht eingeklappt, solange alle Belegarten dasselbe Layout haben
    const jeBeleg = karte.locator("details.layouts-je-beleg");
    if (!(await jeBeleg.evaluate((element: HTMLDetailsElement) => element.open))) await jeBeleg.locator("summary").click();
    await karte.getByLabel(`Layout für ${art}`).selectOption({ label: layout });
    await expect(karte.getByRole("status").first()).toContainText("Gespeichert");
    await go("/einstellungen?bereich=gestaltung");
  };
  const hochladen = async (name: string, art: "beleg" | "mahnung") => {
    // Die eingebaute Vorlage ohne GiroCode und ohne Falz- und Lochmarken
    const quelltext = (await (await page.request.get(`/api/belegvorlagen?datei=start&art=${art}`)).text())
      .replace(/(?<![A-Za-z0-9_])qr(?![A-Za-z0-9_])/g, "ohneqr")
      .replaceAll("look.foldMarks", "false")
      .replaceAll("foldMarks: true, ", "");
    const form = karte.getByRole("form", { name: "Layout hochladen" });
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Für").selectOption(art);
    await form.getByLabel("Typst-Datei").setInputFiles({ name: `${name}.typ`, mimeType: "text/plain", buffer: Buffer.from(quelltext) });
    await form.getByRole("button", { name: "Prüfen und speichern" }).click();
    // Die Meldung stünde vom vorigen Hochladen noch da; erst der Eintrag in der Liste zeigt, dass dieses gespeichert ist
    await expect(eigeneLayouts.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) })).toBeVisible({ timeout: 60_000 });
  };

  await go("/einstellungen?bereich=gestaltung");
  await expect(giroCode).toBeEnabled();
  await expect(giroCode).toHaveAccessibleDescription("");
  await hochladen("Schlicht", "beleg");
  await hochladen("Schlicht Mahnung", "mahnung");
  // Hochgeladen, aber noch nirgends zugeordnet: ändert nichts
  await go("/einstellungen?bereich=gestaltung");
  await expect(giroCode).toHaveAccessibleDescription("");

  try {
    // Die Mahnung hat noch das eingebaute Layout: GiroCode bleibt an, der Hinweis nennt die Rechnungen
    await zuordnen("Rechnung, Storno und Korrektur", "Schlicht");
    await expect(giroCode).toBeEnabled();
    await expect(giroCode).toHaveAccessibleDescription("Wirkt nicht auf Rechnungen: Das Layout „Schlicht“ verwendet qr nicht.");

    // GiroCode gibt es nur auf Rechnung und Mahnung; ohne qr in beiden Layouts ist er aus
    await zuordnen("Mahnung", "Schlicht Mahnung");
    await expect(giroCode).toBeDisabled();
    await expect(giroCode).toHaveAccessibleDescription("Die Layouts „Schlicht“ und „Schlicht Mahnung“ verwenden qr nicht.");
    await expect(blatt.getByText("Die Layouts „Schlicht“ und „Schlicht Mahnung“ verwenden qr nicht.")).toBeVisible();
    // Falzmarken wirken noch auf Angebot, Auftragsbestätigung und Lieferschein mit dem eingebauten Layout
    await expect(falzmarken).toBeEnabled();
    await expect(falzmarken).toHaveAccessibleDescription(/^Wirkt nicht auf Rechnungen und Mahnungen: /);
    await expect(blatt.getByRole("checkbox", { name: "Kundennummer" })).toHaveAccessibleDescription("");
    expect(await axeVerstoesse(page)).toEqual([]);
  } finally {
    // Löschen setzt die Zuordnung auf das eingebaute Layout zurück
    for (const name of ["Schlicht", "Schlicht Mahnung"]) {
      await eigeneLayouts
        .getByRole("listitem")
        .filter({ has: page.getByText(name, { exact: true }) })
        .getByRole("button", { name: "Löschen" })
        .click();
      await page
        .getByRole("dialog", { name: `Layout „${name}“ löschen?` })
        .getByRole("button", { name: "Layout löschen" })
        .click();
      await expect(eigeneLayouts.getByText(name, { exact: true })).toHaveCount(0);
    }
  }
  await go("/einstellungen?bereich=gestaltung");
  await expect(giroCode).toBeEnabled();
  await expect(giroCode).toHaveAccessibleDescription("");
});

test("Rechnungsdatum vor der letzten festgeschriebenen Rechnung: Warnung beim Festschreiben ohne Sperre (#713)", async () => {
  await rechnungFestschreiben(page, {
    customer: "Rheinpixel GmbH · Köln",
    date: "2026-11-09",
    lines: [["Beratung", "1", "500,00"]],
    gross: "595,00",
  });

  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await page.getByLabel("Rechnungsdatum").fill("2026-10-01");
  await bezeichnungFeld(page, 1).fill("Rückdatierte Leistung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("200");

  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toContainText("Das Rechnungsdatum (01.10.2026) liegt vor der zuletzt festgeschriebenen Rechnung");
  await expect(dialog.getByRole("status")).toContainText("vom 09.11.2026");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();

  // Datum in der Vergangenheit allein (anderer Nummernkreis ohne Rechnung) warnt nicht
  await page.getByLabel("Rechnungsdatum").fill("2024-12-15");
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();

  // Warnung sperrt nicht: Festschreiben bleibt möglich
  await page.getByLabel("Rechnungsdatum").fill("2026-10-01");
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("01.10.2026");
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText("Festgeschrieben", { exact: true })).toBeVisible();

  // Rückweg zur Buchung (#1855): unter Angaben „Im Journal“, die Zeile im Journal hervorgehoben
  await page
    .locator("section[aria-labelledby=facts-heading]")
    .getByRole("link", { name: /^Buchung vom / })
    .click();
  await page.waitForURL(/\/buchungen\?.*#buchung-/);
  await expect(page.locator('tr[aria-current="true"]')).toContainText("Rechnung");
  await expect(page.locator('tr[aria-current="true"]')).toBeFocused();
});

test("Kasse zählen: Summe und Differenz, geänderter Bestand wird abgelehnt, Protokoll als PDF (#3364)", async () => {
  await go("/kasse");
  await page.getByRole("link", { name: "Kasse zählen" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kasse zählen");
  await warteAufSeite(page);
  const form = page.getByRole("form", { name: "Kasse zählen" });
  const speichern = form.getByRole("button", { name: "Zählung speichern" });
  const fuenfhundert = form.getByLabel("Anzahl 500 €", { exact: true });

  await speichern.click();
  await expect(fuenfhundert).toBeFocused();
  await expect(fuenfhundert).toHaveAccessibleDescription("Trage mindestens eine Anzahl ein, bei leerer Kasse eine 0.");
  await fuenfhundert.fill("1,5");
  await speichern.click();
  await expect(fuenfhundert).toHaveAccessibleDescription("Trage eine ganze Zahl bis 99999 ein.");
  await fuenfhundert.fill("1000");
  await form.getByLabel("Anzahl 50 ct", { exact: true }).fill("3");
  await expect(form).toContainText(/Gezählt500\.001,50\s€/);
  await expect(form).toContainText("Differenz (Überschuss)");

  // Eine Buchung in einem anderen Fenster ändert den Bestand: nichts gespeichert, der neue steht da
  const daneben = await page.context().newPage();
  await gehe(daneben, "/kasse");
  const eintragen = daneben.getByRole("form", { name: "Kassenbuchung eintragen" });
  await eintragen.getByLabel("Betrag (€)").fill("600000");
  await eintragen.getByRole("button", { name: "Buchen" }).click();
  await expect(daneben.getByRole("status").filter({ hasText: "gebucht" })).toBeVisible();
  await daneben.close();
  await speichern.click();
  await expect(form.getByRole("alert")).toContainText("Der Bestand laut Kassenbuch hat sich geändert");
  await expect(form).toContainText("Differenz (Fehlbetrag)");
  await expect(fuenfhundert).toHaveValue("1000");
  await expect(speichern).toBeFocused();

  await form.getByLabel("Bemerkung (optional)").fill("Wechselgeld fehlt");
  await speichern.click();
  await page.waitForURL(/\/kasse$/);
  await expect(page.getByText(/^Zuletzt gezählt am .*, Fehlbetrag /)).toBeVisible();
  const zeile = page.getByRole("region", { name: "Zählungen" }).locator(".table-row").filter({ hasText: "Wechselgeld fehlt" });
  await expect(zeile).toContainText("500.001,50");
  const [download] = await Promise.all([page.waitForEvent("download"), zeile.getByRole("link", { name: /^PDF der Zählung vom / }).click()]);
  expect(download.suggestedFilename()).toMatch(/^Zaehlprotokoll-Kasse-\d{4}-\d{2}-\d{2}-.*\.pdf$/);
  expect((await page.request.get("/api/zaehlprotokoll/keine-id")).status()).toBe(404);
});

test("Kasse zählen: Enter geht ins nächste Feld, Verlassen fragt nach, Liste und Formular passen in schmale Fenster (#3364)", async () => {
  await go("/kasse/zaehlen");
  const form = page.getByRole("form", { name: "Kasse zählen" });
  const einCent = form.getByLabel("Anzahl 1 ct", { exact: true });
  const zweihundert = form.getByLabel("Anzahl 200 €", { exact: true });
  await zweihundert.fill("2");
  await form.getByLabel("Anzahl 500 €", { exact: true }).fill("2");
  await page.keyboard.press("Enter");
  await expect.soft(zweihundert).toBeFocused();
  // Wie mit Tab: Tippen ersetzt die Anzahl, statt aus 2 und 3 eine 23 zu machen
  await page.keyboard.type("3");
  await expect.soft(zweihundert).toHaveValue("3");
  await einCent.press("Enter");
  await expect.soft(form.getByLabel("Bemerkung (optional)")).toBeFocused();
  await expect.soft(page).toHaveURL(/\/kasse\/zaehlen$/);

  await form.getByRole("link", { name: "Abbrechen" }).click();
  const rueckfrage = page.getByRole("dialog", { name: "Ohne Speichern verlassen?" });
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole("button", { name: "Ohne Speichern verlassen" }).click();
  await page.waitForURL(/\/kasse$/);

  // Neben der Seitenleiste (ab 861 px) ist weniger Platz als am Handy
  const fenster = page.viewportSize()!;
  const ragtHinaus = (bereich: Locator) =>
    bereich.evaluate((el) => {
      const rand = el.getBoundingClientRect().right + 1;
      return [...el.querySelectorAll("*:not(.visually-hidden)")].some((kind) => kind.getBoundingClientRect().right > rand);
    });
  const zaehlungen = page.getByRole("region", { name: "Zählungen" });
  const name = zaehlungen.locator(".table-row:not(.head) > :nth-child(2)").first();
  for (const width of [761, 861, 1000]) {
    await page.setViewportSize({ width, height: fenster.height });
    expect.soft((await name.boundingBox())!.width, `Spalte „Gezählt von“ bei ${width} px`).toBeGreaterThanOrEqual(160);
    expect.soft(await ragtHinaus(zaehlungen), `Zählungen bei ${width} px in der Karte`).toBe(false);
  }
  await page.setViewportSize({ width: 1101, height: fenster.height });
  await go("/kasse/zaehlen");
  expect.soft(await ragtHinaus(page.locator(".zaehlen-gruppen")), "Scheine und Münzen bei 1101 px in der Karte").toBe(false);
  await page.setViewportSize(fenster);
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/kasse", "/kasse/zaehlen"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
