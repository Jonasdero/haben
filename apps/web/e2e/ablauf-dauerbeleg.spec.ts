import { betragFeld, kopfAktion, nachweisWaehlen, summen } from "./dauerbeleg.ts";
import { waehleKategorie } from "./kategorie.ts";
import { addMonthsAnchored } from "@haben/core";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { textPdf } from "../src/server/modules/belege/test-text-pdf.ts";
import { testClient } from "../src/server/test-db-client.ts";
import { currentYear, day } from "./daten.ts";
import { databaseUrlFuer, portFuer, type Durchlauf } from "./durchlaeufe.ts";
import { axeVerstoesse, dkb, durchlaufSeite, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";
import { abzugEinspielen } from "./abzug.ts";
import { ketteUnveraendert } from "./kette.ts";

/**
 * Abschnitt von ablauf mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten: Lohn mit Minijob, Dauerbeleg
 * für die Miete im Bankabgleich und die Umsatzsteuer an das Finanzamt.
 * Beginnt mit dem Abzug am Ende von app.spec.ts, nach der Prüfung der Buchungen (e2e/abzug.ts).
 */

const DURCHLAUF = "ablauf-dauerbeleg" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("ablauf", DURCHLAUF)));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

/** Für Server-Module, die ein Test von außen aufruft: Datenbank und Ablage des Servers dieses Abschnitts */
function serverUmgebung() {
  Object.assign(process.env, {
    DATABASE_URL: databaseUrlFuer(DURCHLAUF),
    BETTER_AUTH_URL: `http://localhost:${portFuer(DURCHLAUF)}`,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    HABEN_ENCRYPTION_KEY: process.env.HABEN_ENCRYPTION_KEY ?? Buffer.alloc(32, 7).toString("base64"),
    DOCUMENTS_DIR: `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}-${DURCHLAUF}`,
  });
}

test("Lohn: Minijob anlegen und den laufenden Monat abrechnen", async ({ browser }) => {
  // Ohne Mitarbeiter kein SV-Meldeportal im Menü; die Seite selbst bleibt erreichbar und verweist auf Lohn
  const personal = page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("group", { name: "Personal" });
  await go("/sv-meldeportal");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SV-Meldeportal");
  await expect(personal.getByRole("link")).toHaveText(["Lohn"]);
  // Den Hinweis ohne Mitarbeiter sieht barrierefreiheit.spec.ts nicht mehr. AxeBuilder braucht einen eigenen Kontext, mit derselben Sitzung
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  await gehe(axePage, new URL("/sv-meldeportal", page.url()).toString());
  await expect(axePage.getByRole("heading", { level: 1 })).toHaveText("SV-Meldeportal");
  const { violations } = await new AxeBuilder({ page: axePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
    "/sv-meldeportal ohne Mitarbeiter",
  ).toEqual([]);
  await context.close();
  await page.getByRole("main").getByRole("link", { name: "Lohn", exact: true }).click();
  await page.waitForURL(/\/lohn$/);
  await warteAufSeite(page);
  await page.getByRole("link", { name: "Mitarbeiter anlegen" }).click();
  await page.waitForURL("**/lohn/mitarbeiter/neu");
  await warteAufSeite(page);
  const form = page.getByRole("form", { name: "Stammdaten des Mitarbeiters" });
  await form.getByLabel("Vorname").fill("Jonas");
  await form.getByLabel("Nachname").fill("Aushilfe");
  await form.getByLabel("Straße und Hausnummer").fill("Am Markt 2");
  await form.getByLabel("PLZ").fill("93047");
  await form.getByLabel("Ort", { exact: true }).fill("Regensburg");
  await form.getByLabel("Geburtsdatum").fill("2001-03-15");
  await form.getByLabel("Art der Beschäftigung").selectOption("minijob");
  const gehalt = form.getByLabel("Monatsgehalt brutto in Euro");
  await gehalt.fill("3.000 Euro");
  await form.getByLabel("Eintritt", { exact: true }).fill(`${currentYear()}-01-01`);
  await form.getByLabel("Steuer-ID").fill("47291830467");
  await form.getByLabel("Versicherungsnummer").fill("65150301A123");
  await form.getByLabel("Personengruppe").fill("109");
  await form.getByLabel("Beitragsgruppenschlüssel").fill("6100");
  // Ein nicht lesbarer Betrag: Meldung an genau diesem Feld, Fokus dort, nichts angelegt (#1277)
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await expect(form.getByText("Trag den Betrag ein, etwa 1.234,56.")).toBeVisible();
  await expect(gehalt).toBeFocused();
  await expect(gehalt).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/lohn\/mitarbeiter\/neu$/);
  await gehalt.fill("520,00");
  await form.getByRole("button", { name: "Mitarbeiter anlegen" }).click();
  await page.waitForURL(/\/lohn$/);
  await expect(page.getByRole("link", { name: "Jonas Aushilfe", exact: true })).toBeVisible();
  await expect(personal.getByRole("link")).toHaveText(["Lohn", "SV-Meldeportal"]);

  // Minijob mit Pauschsteuer: keine Lohnsteuer, der Beschäftigte trägt 3,6 % zur Rentenversicherung (520 € → 18,72 €)
  await page.getByRole("button", { name: "Monat abrechnen" }).click();
  await expect(page.getByText("Ein Entwurf angelegt.")).toBeVisible();
  const abrechnung = page.getByRole("region", { name: /^1\. Abrechnung Stufe B/ });
  await expect(abrechnung.getByRole("row", { name: /Sozialversicherung \(Anteil Beschäftigte\)/ })).toContainText("-18,72");
  await expect(abrechnung.getByRole("row", { name: "Auszahlung" })).toContainText("501,28");
});

test("Dauerbeleg: Miete mit Vertrag anlegen, Beleg zu prüfen, im Bankabgleich buchen und zuordnen", async () => {
  const termin = day(-4);
  await go("/dauerbelege");
  await page.locator(".page-head").getByRole("link", { name: "Neuer Dauerbeleg" }).click();
  await page.waitForURL(/\/dauerbelege\/neu$/);
  await warteAufSeite(page);
  await page.getByLabel("Bezeichnung").fill("Büromiete Hafenstraße");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hafen Immobilien GmbH");
  // Kategorie vor der Vertragsnummer: Die Liste der Lieferanten schließt mit dem nächsten Feld
  // Eigene Kategorie für Miete (#312): DATEV 4210 bzw. 6310
  await waehleKategorie(page.getByRole("combobox", { name: "Kategorie Position 1" }), "miete");
  await page.getByLabel("Erster Beleg am").fill(termin);
  await page.getByLabel("Fällig Tage nach dem Termin").fill("3");
  // Die Seitenspalte nennt die folgenden Termine; ein vertipptes Ende lässt sie weg, statt nach dem vorigen Ende zu rechnen
  const danach = page.getByText(/^Danach am /);
  await expect(danach).toBeVisible();
  const ende = page.getByLabel("Endet nach dem (optional)");
  await ende.fill("31.02.2099");
  await ende.blur();
  await expect(danach).toBeHidden();
  await ende.fill("");
  await ende.blur();
  await expect(danach).toBeVisible();
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "mietvertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from(textPdf(["Mietvertrag Hafenstrasse 5"])) }]);
  // Ohne Steuerausweis gibt es keine Vorsteuer; der Vertrag weist sie hier aus (Option nach § 9 UStG)
  await expect(page.getByText(/Ohne Steuerausweis ziehst du keine Vorsteuer ab/)).toBeVisible();
  // Der Steuerausweis setzt den Satz auf 19 %; ohne ihn steht er fest auf 0 %
  await nachweisWaehlen(page, "Gesondert ausgewiesen");
  await expect(page.getByRole("combobox", { name: "Steuersatz Position 1", exact: true })).toHaveText("19 %");
  await betragFeld(page, "Netto", 1).fill("500,00");
  await expect(betragFeld(page, "Umsatzsteuer", 1)).toHaveValue("95,00");
  await expect(summen(page)).toContainText(/Gesamt je Beleg\s*595,00\s€/);
  // Die Vertragsnummer steht offen in den Vorlagedaten, sie ist bei der Miete der Normalfall (#355)
  await page.getByLabel("Vertrags- oder Kundennummer (optional)", { exact: true }).fill("MV-2026-17");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Büromiete Hafenstraße" })).toBeVisible();
  await expect(page.getByRole("link", { name: "mietvertrag.pdf" })).toBeVisible();

  // Der Termin liegt zurück: der Knopf öffnet die Rückfrage (#3094), Abbrechen legt nichts an, erst die Aktion startet den Lauf
  await go("/dauerbelege");
  await page.getByRole("button", { name: "1 fälligen Beleg jetzt anlegen" }).click();
  const rueckfrage = page.getByRole("dialog", { name: "1 fälligen Beleg jetzt anlegen?" });
  await expect(rueckfrage).toBeVisible();
  await expect(rueckfrage).toContainText("Betroffene Vorlagen");
  await expect(rueckfrage).toContainText("Erster Termin");
  await expect(rueckfrage).toContainText("Letzter Termin");
  await expect(rueckfrage).toContainText("„Abbrechen“ legt nichts an.");
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(rueckfrage).toBeHidden();
  await expect(page.getByText("1 Beleg zum Prüfen angelegt.")).toBeHidden();
  await expect(page.getByRole("link", { name: /Büromiete Hafenstraße/ })).toContainText("0 Belege");
  await page.getByRole("button", { name: "1 fälligen Beleg jetzt anlegen" }).click();
  await page.getByRole("dialog", { name: "1 fälligen Beleg jetzt anlegen?" }).getByRole("button", { name: "Beleg anlegen" }).click();
  await expect(page.getByText("1 Beleg zum Prüfen angelegt.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Büromiete Hafenstraße/ })).toContainText("1 zu prüfen");
  await expect(page.getByRole("link", { name: /Büromiete Hafenstraße/ })).toContainText("Miete für Geschäftsräume");
  await go("/belege");
  await expect(page.getByRole("link", { name: /Hafen Immobilien GmbH/ })).toContainText("Dauerbeleg");
  await expect(page.getByRole("link", { name: /Hafen Immobilien GmbH/ })).toContainText("Zu prüfen");

  // Abbuchung der Miete: Haben schlägt den Beleg vor, ein Klick bucht und ordnet zu
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    [
      dkb(termin),
      dkb(termin),
      "Gebucht",
      "Max Mustermann",
      "Hafen Immobilien GmbH",
      "Miete MV-2026-17",
      "Ausgang",
      "DE02100100100006820101",
      "-595,00",
      "",
      "",
      "",
    ]
      .map((v) => `"${v}"`)
      .join(";") +
    "\n";
  await go("/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "miete.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/1 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  await page
    .getByRole("link", { name: /Hafen Immobilien GmbH/ })
    .first()
    .click();
  await warteAufSeite(page);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await expect(panel.getByRole("button", { name: "Erklärung zu Dauerbeleg" })).toBeVisible();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen und zuordnen" }).click());
  await expect(panel.getByRole("heading", { name: "Hafen Immobilien GmbH" })).toBeHidden();

  // Der Beleg ist gebucht, verweist auf den Dauerbeleg und hat den Vertrag als Datei
  await go("/belege");
  await page.getByRole("link", { name: /Hafen Immobilien GmbH/ }).click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Büromiete Hafenstraße" })).toBeVisible();

  // Pausieren und fortsetzen auf der Seite der Vorlage
  await page.getByRole("link", { name: "Büromiete Hafenstraße" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await kopfAktion(page, "Pausieren");
  await expect(page.getByText(/Pausiert: Bis zum Fortsetzen/)).toBeVisible();
  await kopfAktion(page, "Fortsetzen");
  await expect(page.getByText(/Aktiv: Haben legt zu jedem Termin/)).toBeVisible();
});

/** Drei Abbuchungen im Abstand von einem Monat, die letzte vor drei Tagen; `monate` verschiebt alle weiter zurück */
function monatlich(gegenpartei: string, iban: string, betrag: string, monate = [2, 1, 0]): string[][] {
  const letzte = day(-3);
  return monate
    .map((n) => dkb(addMonthsAnchored(letzte, -n, Number(letzte.slice(8)))))
    .map((tag) => [tag, tag, "Gebucht", "Max Mustermann", gegenpartei, "Monatsabo", "Ausgang", iban, betrag, "", "", ""]);
}

async function kontoauszugEinlesen(zeilen: string[][], name: string) {
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `${zeilen.map((zeile) => zeile.map((v) => `"${v}"`).join(";")).join("\n")}\n`;
  await go("/bank");
  await page.locator('input[type=file][aria-label="Kontoauszugsdateien"]').setInputFiles([{ name, mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(new RegExp(`${zeilen.length} neue Umsätze`))).toBeVisible({ timeout: 30_000 });
}

test("Regelmäßige Abbuchung: vorschlagen, nicht mehr vorschlagen und als Dauerbeleg anlegen (#4063)", async () => {
  const funknetz = "DE12500105170648489890";
  await kontoauszugEinlesen(
    [...monatlich("Tarifwerk Software GmbH", "DE75512108001245126199", "-49,00"), ...monatlich("Funknetz Mobil GmbH", funknetz, "-29,99")],
    "abos.csv",
  );
  const karte = page.getByRole("region", { name: "Regelmäßige Abbuchungen ohne Dauerbeleg" });
  const zeile = (name: string) => karte.locator(".history-row").filter({ hasText: name });
  await go("/auswertungen/vertraege");
  await expect(karte.locator(".history-row")).toHaveCount(2);
  await expect(zeile("Tarifwerk")).toContainText("49,00 € monatlich");
  await ohneAxeVerstoesse(page, ["/auswertungen/vertraege"]);

  // Abbrechen lässt den Vorschlag stehen; bestätigt geht der Fokus auf die Meldung, weil der Knopf weg ist
  const rueckfrage = page.getByRole("dialog", { name: "Für „Funknetz Mobil GmbH“ keinen Dauerbeleg mehr vorschlagen?" });
  await karte.getByRole("button", { name: "Nicht mehr vorschlagen: Funknetz Mobil GmbH" }).click();
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(zeile("Funknetz")).toBeVisible();
  await karte.getByRole("button", { name: "Nicht mehr vorschlagen: Funknetz Mobil GmbH" }).click();
  await mitServerAufrufen(page, () => rueckfrage.getByRole("button", { name: "Nicht mehr vorschlagen" }).click());
  await expect(zeile("Funknetz")).toBeHidden();
  await expect(page.locator(".banner").filter({ hasText: "Für „Funknetz Mobil GmbH“ kommt kein Vorschlag mehr." })).toBeFocused();

  // Weitere Umsätze derselben Gegenpartei bringen den Vorschlag nicht zurück, auch nicht am Umsatz
  await kontoauszugEinlesen(monatlich("Funknetz Mobil GmbH", funknetz, "-29,99", [4, 3]), "aeltere-abos.csv");
  const amUmsatz = page.getByRole("region", { name: "Regelmäßige Abbuchung", exact: true });
  const oeffnen = async (name: string) => {
    await page.locator(".tx-row").filter({ hasText: name }).first().click();
    await expect(page.getByRole("region", { name: "Umsatzdetails" }).getByRole("heading", { name })).toBeVisible();
  };
  await oeffnen("Funknetz Mobil GmbH");
  await expect(amUmsatz).toBeHidden();

  await oeffnen("Tarifwerk Software GmbH");
  await expect(amUmsatz).toContainText("monatlich");
  await amUmsatz.getByRole("link", { name: "Als Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/neu\?umsatz=/);
  await warteAufSeite(page);
  await expect(page.getByText("Vorbelegt aus der regelmäßigen Abbuchung")).toBeVisible();
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Tarifwerk Software GmbH");
  await expect(betragFeld(page, "Betrag", 1)).toHaveValue("49,00");
  await expect(page.getByRole("combobox", { name: "Intervall" })).toHaveText("monatlich");
  await waehleKategorie(page.getByRole("combobox", { name: "Kategorie Position 1" }), "software");
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "abovertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from(textPdf(["Abovertrag Zeiterfassung"])) }]);
  // Bis hier ist nichts gespeichert
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Tarifwerk Software GmbH" })).toBeVisible();

  // Mit dem Dauerbeleg ist der Vorschlag weg, er steht jetzt unter den festen Ausgaben
  await go("/auswertungen/vertraege");
  await expect(page.getByRole("region", { name: "Feste Ausgaben" })).toContainText("Tarifwerk Software GmbH");
  await expect(karte).toBeHidden();
});

test("Anders abgebucht als im Dauerbeleg: Aufgabe, Hinweis am Umsatz und neuer Betrag im Dauerbeleg (#4053)", async () => {
  // Kontakt, Dauerbeleg und Umsatz über die Server-Module; geprüft wird der Weg von der Übersicht bis zum Speichern.
  // Die Verbindung schließt der Test zur Umsatzsteuer
  serverUmgebung();
  const contacts = await import("../src/server/modules/stammdaten/contacts.ts");
  const dauer = await import("../src/server/modules/belege/dauerbelege.ts");
  const lauf = await import("../src/server/modules/belege/dauerbelege-lauf.ts");
  const bank = await import("../src/server/modules/bank/index.ts");
  const termin = day(-5);
  const iban = "DE02120300000000202051";
  const adresse = { kundennummer: "", strasse: "Teststraße 2", plz: "93047", ort: "Regensburg", land: "DE", email: "", ustId: "", leitwegId: "" };
  const { id: supplierContactId } = await contacts.createContact("e2e-ablauf", {
    ...adresse,
    name: "Klarwerk Software GmbH",
    iban,
    defaultFormat: null,
    isCustomer: false,
    isSupplier: true,
  });
  // Ein Wort, das am Handy breiter ist als die Aufgabe in der Übersicht
  const name = "Softwareabonnementsverwaltungsgesellschaft";
  const text = new RegExp(`Dauerbeleg ${name}: 59,00\\s€ statt 49,00\\s€`);
  const vorlage = {
    ...{ name, supplierName: "Klarwerk Software GmbH", supplierUstId: "", supplierContactId, reference: "", note: "" },
    ...{ payment: "bank" as const, taxShown: true, recurrence: "P1Y" as const, nextDate: termin, endDate: null, dueDays: 0 },
    amounts: [{ taxRate: 1900 as const, net: 41_18, tax: 7_82, category: "software" as const }],
  };
  const { id } = await dauer.createDauerbeleg("e2e-ablauf", vorlage, { bytes: new Uint8Array(textPdf(["Vertrag Software"])), filename: "software.pdf" });
  await lauf.runDueDauerbelege(termin);
  const csv =
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `"${dkb(termin)}";"${dkb(termin)}";"Gebucht";"Max Mustermann";"Klarwerk Software GmbH";"Monatsabo";"Ausgang";"${iban}";"-59,00";"";"";""\n`;
  await bank.importStatement("e2e-ablauf", { bytes: new TextEncoder().encode(csv), filename: "software.csv" }, null);
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const beleg = async () => (await sql`select id, status, gross::int as gross from documents where recurring_document_id = ${id}`)[0]!;
  const { id: belegId } = await beleg();

  const aufgabe = page.getByRole("region", { name: "Zu erledigen" }).getByRole("link", { name: text });
  await go("/");
  // Nahe Fristen stehen vorn und können die Aufgabe hinter „n weitere“ schieben (TrimmedList)
  const weitere = page.getByRole("region", { name: "Zu erledigen" }).getByRole("button", { name: /^\d+ weitere$/ });
  if ((await weitere.count()) > 0) await weitere.click();
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 812 });
  const pruefen = await aufgabe.getByText("Prüfen", { exact: true }).boundingBox();
  expect(pruefen!.x + pruefen!.width, "„Prüfen“ steht am Handy im Bild").toBeLessThanOrEqual(375);
  await page.setViewportSize(desktop);
  await aufgabe.click();
  await page.waitForURL(/\/bank\?/);
  await warteAufSeite(page);
  const hinweis = page.getByRole("region", { name: "Anderer Betrag als im Dauerbeleg" });
  await expect(hinweis).toContainText(text);
  await expect(page.getByRole("button", { name: "Buchen und zuordnen" })).toHaveCount(0);
  await expect(hinweis.getByRole("link", { name: "Beleg prüfen" })).toHaveAttribute("href", `/belege/${belegId}`);
  expect(await axeVerstoesse(page)).toEqual([]);

  await hinweis.getByRole("link", { name: /Ab jetzt 59,00\s€/ }).click();
  await page.waitForURL(`**/dauerbelege/${id}?betrag=5900`);
  await warteAufSeite(page);
  await expect(page.getByText("noch nicht gespeichert")).toBeVisible();
  await expect(betragFeld(page, "Netto", 1)).toHaveValue("49,58");
  await expect(betragFeld(page, "Umsatzsteuer", 1)).toHaveValue("9,42");
  expect(await axeVerstoesse(page)).toEqual([]);
  // Der eingetragene Betrag zählt als ungespeichert: Pausieren fragt erst nach
  await kopfAktion(page, "Pausieren");
  await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Speichern", exact: true }).first().click());
  await page.waitForURL(`**/dauerbelege/${id}`);
  await expect(page.getByText("Gespeichert. Die Änderung gilt für künftige Belege.")).toBeVisible();
  await expect(page.getByText("noch nicht gespeichert")).toBeHidden();
  await expect(summen(page)).toContainText(/Gesamt je Beleg\s*59,00\s€/);

  // Der angelegte Beleg bleibt ungebucht bei 49,00 €, zugeordnet ist nichts; die Aufgabe ist erledigt
  expect(await beleg()).toEqual({ id: belegId, status: "neu", gross: 49_00 });
  expect(await sql`select id from allocations where document_id = ${belegId}`).toHaveLength(0);
  await sql.end();
  await go("/");
  if ((await weitere.count()) > 0) await weitere.click();
  await expect(aufgabe).toHaveCount(0);
});

test("Umsatzsteuer an das Finanzamt ohne Beleg, für den Drilldown der BWA (#1635)", async () => {
  // Von außen über die Server-Module wie in dauerfrist-euer.spec.ts: Der Bankabgleich ist hier nicht das Thema
  serverUmgebung();
  const bank = await import("../src/server/modules/bank/index.ts");
  const csv =
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    [
      dkb(day(-2)),
      dkb(day(-2)),
      "Gebucht",
      "Max Mustermann",
      "Finanzamt Regensburg",
      "USt-Vorauszahlung",
      "Ausgang",
      "DE76750000000075001007",
      // kleiner als die Miete (595,00 €): bank-sortierung.spec.ts erwartet die Miete als größten Ausgang
      "-234,00",
      "",
      "",
      "",
    ]
      .map((v) => `"${v}"`)
      .join(";") +
    "\n";
  await bank.importStatement("e2e-ablauf", { bytes: new TextEncoder().encode(csv), filename: "finanzamt.csv" }, null);
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const [umsatz] = await sql<{ id: string }[]>`select id from bank_transactions where purpose = 'USt-Vorauszahlung'`;
  await sql.end();
  await bank.allocate("e2e-ablauf", { kind: "ustVorauszahlung", transactionId: umsatz!.id, amount: -234_00 });
  await (await import("../src/server/db/index.ts")).closeDatabase();
});

// Auf main prüfte ablauf die Kette erst nach diesen Tests
test("Kette prüfen: Kette, Siegel und Sperren nach den Tests dieses Abschnitts unverändert", async () => {
  await ketteUnveraendert(page);
});

test("Keine Fehler im Browser", () => {
  expect(pageErrors).toEqual([]);
});
