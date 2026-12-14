import { expect, type Locator, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { textPdf } from "../src/server/modules/belege/test-text-pdf.ts";
import { currentDay, day, firstLink, YEAR } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { statusBleibtSichtbar } from "./kopfzeile.ts";
import {
  axeVerstoesse,
  bestaetigen,
  durchlaufSeite,
  editorMenue,
  kundeWaehlen,
  neuenKontaktOeffnen,
  ohneAxeVerstoesse,
  rechnungFestschreiben,
  ueberSchnellsuche,
} from "./einrichtung.ts";
import { editorAbschnittKopf, editorAbschnittOeffnen, gesamtrabattEintragen, gesamtrabattFeld, preiseWaehlen } from "./editor-abschnitte.ts";
import { abzugEinspielen } from "./abzug.ts";
import { optionList, pickAndClear, pickOption } from "./pick-option.ts";
import { sondergebietePruefen, sondergebietsLeistungsortPruefen } from "./sondergebiete.ts";
import { eingabeNachAktion, fokusNachFehlschlag, kurzNacheinanderSpeichern } from "./felder-sperre.ts";
import { bezeichnungFeld, alleBezeichnungsfelder } from "./positionen.ts";
import { gehe, mitServerAufrufen, warteAufHydrierung, warteAufSeite } from "./warten.ts";

/**
 * Abschnitt von rechnungen (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Angebote bis zur Abschlags- und Schlussrechnung, Versand per E-Mail mit Anhängen, Leistungen und ihre Abrechnung,
 * Verrechnung, „Bereits bezahlt“, Festschreiben nach dem Speichern, gesperrte Felder beim Speichern (auch der
 * wiederkehrenden Rechnung), Artikel-API, Kopieren und Zeiteinträge auf der Kontaktseite und umsatzsteuerliche
 * Sondergebiete.
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-angebote" satisfies Durchlauf;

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

test("Angebot festschreiben, annehmen und abrechnen", async () => {
  await go("/angebote/neu");
  await expect(page.getByRole("heading", { name: /^Angebot AN-\d{4}-001$/, level: 1 })).toBeVisible();
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Workshop Softwarearchitektur");
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await page.getByLabel("Beschreibung zu Position 1 (optional)").fill("Agenda nach Abstimmung\nzwei Tage vor Ort");
  await page.getByLabel("Menge Position 1").fill("16");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("110");
  // Bestellnummer des Kunden (BT-13) als eigenes Feld; geht in die Rechnung aus dem Angebot über (#389)
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await page.getByLabel("Bestellnummer (optional)").fill("4500012345");
  // Abweichende Lieferanschrift (#913): steht in der Vorschau und geht in die Rechnung aus dem Angebot über
  await page.getByLabel("Nur für diesen Beleg", { exact: true }).check();
  await page.getByLabel("Empfänger", { exact: true }).fill("Nordwerk Software GmbH, Lager Süd");
  await page.getByLabel("Straße und Hausnummer").fill("Lagerweg 7");
  await page.getByLabel("PLZ", { exact: true }).fill("80331");
  await page.getByLabel("Ort", { exact: true }).fill("München");
  await expect(page.getByLabel("Vorschau des Angebots")).toContainText("Lieferanschrift");
  await expect(page.getByLabel("Vorschau des Angebots")).toContainText("Dieses Angebot gilt bis zum");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  const antwort = page.getByRole("region", { name: /Antwort des Kunden/ });
  await expect(antwort).toContainText("Offen", { timeout: 30_000 });
  await expect(page.getByText("2.094,40\u00a0€").first()).toBeVisible();

  // Abschlag aus dem Angebot: Rechnungsart und Angebot vorbelegt, den Betrag trägt man selbst ein; danach wieder verwerfen
  const angebotUrl = page.url();
  await antwort.getByRole("button", { name: "Abschlagsrechnung erstellen" }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  // Die Rechnungsart steht eingeklappt, die Überschrift nennt sie
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Abschlagsrechnung");
  await expect(page.getByLabel("Rechnungsart", { exact: true })).toContainText("Abschlagsrechnung");
  await expect(page.getByRole("combobox", { name: /^Angebot\b/ })).toHaveText(/^Angebot AN-\d{4}-001 vom/);
  await expect(bezeichnungFeld(page, 1)).toHaveValue(/^Abschlag gemäß Angebot AN-\d{4}-001 vom/);
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);
  await gehe(page, angebotUrl);

  await antwort.getByRole("button", { name: "Rechnung erstellen", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Workshop Softwarearchitektur");
  // Der Text zur Position geht aus dem Angebot in die Rechnung über
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("Agenda nach Abstimmung\nzwei Tage vor Ort");
  await expect(page.getByLabel("Fußtext unter den Summen", { exact: true })).toHaveValue(/^Gemäß unserem Angebot AN-\d{4}-001 vom/);
  // Bestellnummer aus dem Angebot, als eigene Auftragsnummer (BT-14) dessen Nummer
  await expect(editorAbschnittKopf(page, "Bestellung und Lieferung")).toContainText(/Bestellnr\. 4500012345, Auftragsnr\. AN-\d{4}-001, Lieferanschrift/);
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await expect(page.getByLabel("Bestellnummer (optional)")).toHaveValue("4500012345");
  await expect(page.getByLabel("Eigene Auftragsnummer (optional)")).toHaveValue(/^AN-\d{4}-001$/);
  await expect(page.getByLabel("Nur für diesen Beleg", { exact: true })).toBeChecked();
  await expect(page.getByLabel("Empfänger", { exact: true })).toHaveValue("Nordwerk Software GmbH, Lager Süd");
  // Den Entwurf wieder verwerfen; das Angebot lässt sich danach erneut abrechnen
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);
  await go("/angebote");
  const angebotsfilter = page.getByRole("search", { name: "Angebote filtern" });
  await angebotsfilter.getByRole("searchbox").fill("Kein Angebot mit diesem Text");
  await expect(angebotsfilter.getByRole("status")).toContainText("0 von");
  await expect(page).toHaveURL((url) => url.searchParams.get("suche") === "Kein Angebot mit diesem Text");
  const ruecksetzen = page.getByRole("link", { name: "Filter zurücksetzen" });
  const neuerTab = page.context().waitForEvent("page");
  await ruecksetzen.click({ modifiers: ["ControlOrMeta"] });
  const ziel = await neuerTab;
  await expect(ziel).toHaveURL(/\/angebote$/);
  await ziel.close();
  await expect(angebotsfilter.getByRole("searchbox")).toHaveValue("Kein Angebot mit diesem Text");
  await ruecksetzen.click();

  await expect(page.getByRole("link", { name: /AN-\d{4}-001/ })).toContainText("Angenommen");

  // Zum angenommenen Angebot: Auftragsbestätigung als PDF; Lieferscheine entstehen an der festgeschriebenen Bestätigung (#2479)
  await page.getByRole("link", { name: /AN-\d{4}-001/ }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  const response = await page.request.get((await page.getByRole("link", { name: "Auftragsbestätigung (PDF)" }).getAttribute("href"))!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");

  await page.getByRole("link", { name: "Bestätigung festschreiben" }).click();
  await expect(page.getByText(/^Aus Angebot AN-/)).toBeVisible();
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await page.waitForURL(/\/auftragsbestaetigungen(?:\?|$)/);
  await expect(page.getByText(/^AB-\d{4}-001$/)).toBeVisible();

  // Am Angebot stehen die festgeschriebenen Bestätigungen; eine weitere ist erlaubt (später Teilmengen), der Dialog warnt
  await gehe(page, angebotUrl);
  // Der Eintrag führt auf die Seite der Bestätigung (#2479), dort liegt das gespeicherte PDF
  const bestaetigungen = page.getByRole("region", { name: "Auftragsbestätigungen zu diesem Angebot" });
  await bestaetigungen.getByRole("link", { name: /^Auftragsbestätigung AB-\d{4}-001$/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Auftragsbestätigung AB-\d{4}-001$/ })).toBeVisible();
  const pdf = await page.getByRole("link", { name: "PDF herunterladen" }).getAttribute("href");
  expect((await page.request.get(pdf!)).headers()["content-type"]).toBe("application/pdf");
  await gehe(page, angebotUrl);
  await page.getByRole("link", { name: "Bestätigung festschreiben" }).click();
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    /Zu diesem Angebot gibt es schon die Auftragsbestätigung AB-\d{4}-001\. Festschreiben legt eine weitere an\./,
  );
  await bestaetigen(page, "Abbrechen");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("Auftrag direkt bestätigen und das gespeicherte PDF abrufen", async () => {
  await go("/auftragsbestaetigungen");
  for (const counter of [2, 3]) {
    await page.getByRole("link", { name: "Neue Auftragsbestätigung" }).click();
    await kundeWaehlen(page);
    // Die Bestellnummer steht eingeklappt unter „Bestellung“ (#355)
    await editorAbschnittOeffnen(page, "Bestellung");
    await page.getByLabel("Bestellnummer (optional)").fill(`TEST-AUFTRAG-${counter}`);
    await bezeichnungFeld(page, 1).fill("Bausatz Beta");
    await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("25");
    await page.getByRole("button", { name: "Festschreiben" }).click();
    await bestaetigen(page, "Festschreiben");
    await page.waitForURL(/\/auftragsbestaetigungen(?:\?|$)/);
    // Die ganze Zeile führt zur Bestätigung, dort liegt das gespeicherte PDF
    await page.getByRole("link", { name: new RegExp(`^AB-\\d{4}-00${counter}(?!\\d)`) }).click();
    await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
    const file = page.getByRole("link", { name: "PDF herunterladen" });
    const response = await page.request.get((await file.getAttribute("href"))!);
    expect(response.ok()).toBe(true);
    expect((await response.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await go("/auftragsbestaetigungen");
  }
  // Suche wie über den anderen Listen: ohne Knopf, mit Zähler und „Filter zurücksetzen“
  const filter = page.getByRole("search", { name: "Auftragsbestätigungen filtern" });
  const dritte = (await page.getByText(/^AB-\d{4}-003$/).textContent())!;
  await filter.getByRole("searchbox", { name: "Auftragsbestätigungen durchsuchen" }).fill(dritte);
  await expect(filter.getByRole("status")).toHaveText(/^1 von \d+ Auftragsbestätigungen$/);
  await expect(page.getByRole("link", { name: /^AB-\d{4}-002(?!\d)/ })).toBeHidden();
  await filter.getByRole("searchbox").fill("gibt-es-nicht");
  await expect(page.getByText("Keine Auftragsbestätigung passt zu „gibt-es-nicht“.")).toBeVisible();
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(page.getByRole("link", { name: /^AB-\d{4}-002(?!\d)/ })).toBeVisible();
});

test("Lieferscheine zur Auftragsbestätigung: eigene Nummer, Restmenge, Übermenge als Hinweis (#2479)", async () => {
  // axe an Bestätigung, Entwurf und festgeschriebenem Lieferschein, am Desktop und am Handy
  test.slow();
  await go("/auftragsbestaetigungen");
  await page.getByRole("link", { name: /^AB-\d{4}-001(?!\d)/ }).click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  const bestaetigung = new URL(page.url()).pathname;
  const karte = page.getByRole("region", { name: "Lieferscheine" });
  await expect(karte).toContainText("Noch kein Lieferschein");
  await karte.getByRole("button", { name: "Lieferschein anlegen" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Lieferscheinentwurf" })).toBeVisible();
  // Vorgeschlagen ist die ganze offene Menge
  const menge = page.getByLabel("Diese Lieferung Position 1");
  await expect(menge).toHaveValue("16");
  // Die Mengentabelle bleibt in ihrer Karte, auch neben dem PDF am Desktop
  const tabelle = (await page.getByRole("table", { name: "Mengen je Position" }).boundingBox())!;
  const formular = (await page.getByRole("form", { name: "Lieferscheinentwurf" }).boundingBox())!;
  expect(tabelle.x + tabelle.width).toBeLessThanOrEqual(formular.x + formular.width);
  await menge.fill("10");
  // Text je Position wie über die REST-API (#2433): erst auf Klick, mehrzeilig, die Zeilen bleiben nach dem Speichern
  await page.getByRole("button", { name: "Zusatztext zu Position 1" }).click();
  await page.getByLabel("Zusatztext zu Position 1 (optional)").fill("S/N 1001\nS/N 1002");
  // Abweichende Lieferanschrift; neben dem PDF bricht sie nach der Breite des Formulars um, der Ort bleibt bedienbar
  await page.getByLabel("Nur für diesen Beleg", { exact: true }).check();
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  await entwurf.getByLabel("Empfänger", { exact: true }).fill("Baustelle Nord");
  await entwurf.getByLabel("Straße und Hausnummer").fill("Feldweg 1");
  await entwurf.getByLabel("PLZ", { exact: true }).fill("24103");
  await entwurf.getByLabel("Ort", { exact: true }).fill("Kiel");
  expect((await entwurf.getByLabel("Ort", { exact: true }).boundingBox())!.width).toBeGreaterThan(120);
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await gehe(page, new URL(page.url()).pathname);
  await expect(page.getByLabel("Zusatztext zu Position 1 (optional)")).toHaveValue("S/N 1001\nS/N 1002");
  await expect(entwurf.getByLabel("Ort", { exact: true })).toHaveValue("Kiel");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  // Die Rückfrage nennt die Mengen, die danach als geliefert zählen
  await expect(page.getByRole("dialog")).toContainText("10\u00a0");
  await bestaetigen(page, "Festschreiben");
  const titel = page.getByRole("heading", { level: 1, name: /^Lieferschein LS-\d{4}-001$/ });
  await expect(titel).toBeVisible({ timeout: 30_000 });
  await expect(titel).toBeFocused();
  const pdf = await page.request.get((await page.getByRole("link", { name: "PDF herunterladen" }).getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  const festgeschrieben = new URL(page.url()).pathname;

  // Mit dem festgeschriebenen Lieferschein bleibt die Annahme des Angebots
  await page.getByRole("link", { name: /^Auftragsbestätigung AB-/ }).click();
  await page.getByRole("link", { name: "Zum Angebot" }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const angebot = new URL(page.url()).pathname;
  await expect(page.getByRole("region", { name: "Lieferscheine" })).toContainText(/Lieferschein LS-\d{4}-001/);
  const antwort = page.getByRole("region", { name: /Antwort des Kunden/ });
  await expect(antwort).toContainText(/Bleibt angenommen: Lieferschein LS-\d{4}-001 ist festgeschrieben/);
  await expect(antwort.getByRole("button", { name: "Antwort zurücknehmen" })).toHaveCount(0);

  // Der nächste schlägt den Rest vor; mehr als offen ist ein Hinweis, keine Sperre
  await gehe(page, bestaetigung);
  await karte.getByRole("button", { name: "Lieferschein anlegen" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await expect(menge).toHaveValue("6");
  await menge.fill("7");
  await expect(page.getByRole("status").filter({ hasText: "Mehr als offen" })).toContainText("offen sind 6 ");
  await ohneAxeVerstoesse(page, [bestaetigung, festgeschrieben, new URL(page.url()).pathname]);
  await page.getByRole("button", { name: "Entwurf löschen" }).click();
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(new RegExp(`${bestaetigung}$`));
  await expect(karte.getByRole("link")).toHaveCount(1);

  // Korrigieren: Der neue verweist auf den alten und zählt statt seiner (#2711)
  await karte.getByRole("link", { name: /^Lieferschein LS-\d{4}-001$/ }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Korrigieren" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Lieferscheinkorrektur" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Korrektur zu" })).toContainText("Lieferschein LS-");
  await page.getByLabel("Diese Lieferung Position 1").fill("8");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("heading", { level: 1, name: /^Lieferschein LS-\d{4}-002$/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Korrektur zu")).toBeVisible();
  await page.getByRole("link", { name: /^Auftragsbestätigung AB-/ }).click();
  await expect(karte).toContainText(/ersetzt durch LS-\d{4}-002/);
  await expect(karte.getByText("Ersetzt", { exact: true })).toBeVisible();

  // Stornieren: Der Beleg bleibt, seine Mengen zählen wieder als offen (#2711)
  await karte.getByRole("link", { name: /^Lieferschein LS-\d{4}-002$/ }).click();
  await page.getByRole("button", { name: "Stornieren" }).click();
  await expect(page.getByRole("dialog")).toContainText(/LS-\d{4}-002/);
  await bestaetigen(page, "Stornieren");
  await expect(page.getByText(/Storniert am/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Korrigieren" })).toHaveCount(0);
  // Nach dem Storno hält kein wirksamer Lieferschein die Antwort mehr fest (#2711)
  await gehe(page, angebot);
  await expect(page.getByRole("region", { name: /Antwort des Kunden/ })).not.toContainText(/Bleibt angenommen/);
  await expect(page.getByRole("button", { name: "Antwort zurücknehmen" })).toBeVisible();
  await gehe(page, bestaetigung);
  await karte.getByRole("button", { name: "Lieferschein anlegen" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Diese Lieferung Position 1")).toHaveValue("16");
});

test("Alle Lieferscheine unter Verkauf: Menüpunkt, Status, Suche in der Adresse (#2927)", async () => {
  // Stand aus dem Test davor: LS-001 ersetzt, LS-002 storniert, ein Entwurf zu AB-001
  await go("/");
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await nav.getByRole("link", { name: "Lieferscheine", exact: true }).click();
  await page.waitForURL(/\/lieferscheine$/);
  await expect(nav.getByRole("link", { name: "Lieferscheine", exact: true })).toHaveAttribute("aria-current", "page");
  // Jede Zeile ist ein Link auf den Lieferschein, wie bei Rechnungen und Angeboten
  const liste = page.getByRole("region", { name: "Liste der Lieferscheine" });
  const zeilen = liste.getByRole("link");
  // Der Entwurf zuerst, dann absteigend nach Nummer
  await expect(zeilen).toHaveText([/^–.*AB-\d{4}-001.*Entwurf/, /^LS-\d{4}-002.*Storniert/, /^LS-\d{4}-001.*AB-\d{4}-001.*Ersetzt/]);

  const filter = page.getByRole("search", { name: "Lieferscheine filtern" });
  await filter.getByRole("searchbox", { name: "Lieferscheine durchsuchen" }).fill("002");
  await expect(filter.getByRole("status")).toHaveText("1 von 3 Lieferscheinen");
  await expect(page).toHaveURL(/[?&]suche=002/);
  // Neu geladen bleibt die Suche aus der Adresse
  await gehe(page, new URL(page.url()).pathname + new URL(page.url()).search);
  await expect(zeilen).toHaveText([/^LS-\d{4}-002/]);
  await zeilen.first().click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: /^Lieferschein LS-\d{4}-002$/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Lieferscheine", exact: true })).toHaveAttribute("aria-current", "page");

  // Ausgeblendet (Einstellungen › Bereiche) entfällt der Knopf an der Bestätigung; vorhandene Lieferscheine bleiben sichtbar
  await gehe(page, "/einstellungen?bereich=bereiche");
  const lieferscheine = page.getByRole("region", { name: "Bereiche im Menü" }).getByRole("checkbox", { name: "Lieferscheine", exact: true });
  await expect(lieferscheine).toHaveAccessibleDescription("Blendet auch den Knopf an der Auftragsbestätigung aus");
  await lieferscheine.uncheck();
  await expect(page.getByText("Lieferscheine ist ausgeblendet.")).toBeVisible();
  await go("/auftragsbestaetigungen");
  await page.getByRole("link", { name: /^AB-\d{4}-001(?!\d)/ }).click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  const karte = page.getByRole("region", { name: "Lieferscheine" });
  await expect(karte.getByRole("link", { name: /^Lieferschein LS-\d{4}-001$/ })).toBeVisible();
  await expect(karte.getByRole("button", { name: "Lieferschein anlegen" })).toHaveCount(0);
  // Ohne Lieferscheine fehlt die Karte ganz
  await go("/auftragsbestaetigungen");
  await page.getByRole("link", { name: /^AB-\d{4}-002(?!\d)/ }).click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: /^Auftragsbestätigung AB-\d{4}-002$/ })).toBeVisible();
  await expect(karte).toHaveCount(0);
  await gehe(page, "/einstellungen?bereich=bereiche");
  await lieferscheine.check();
  await expect(page.getByText("Lieferscheine steht wieder im Menü.")).toBeVisible();
});

test("Freier Lieferschein ohne Auftragsbestätigung: eingetippter Empfänger oder Kunde, Positionen frei (#390)", async () => {
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  await expect(page.getByText("Das PDF erscheint, sobald der Entwurf mit Empfänger gespeichert ist.")).toBeVisible();
  // Ohne Kunden kein Festschreiben; die Rückfrage öffnet sich nicht
  await bezeichnungUndMenge(entwurf, "Messgerät MX-200 (Leihgerät)", "1");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await expect(entwurf.getByText("Wähle den Kunden, an den geliefert wird.")).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();

  await entwurf.getByRole("radio", { name: "Empfänger eintippen" }).check();
  await entwurf.getByLabel("Empfänger", { exact: true }).fill("Messebau Nord GmbH");
  await entwurf.getByLabel("Straße und Hausnummer").fill("Messegelände, Halle 4");
  await entwurf.getByLabel("PLZ", { exact: true }).fill("30521");
  await entwurf.getByLabel("Ort", { exact: true }).fill("Hannover");
  await entwurf.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await entwurf.getByLabel("Beschreibung zu Position 1 (optional)").fill("Seriennummer 4711\nRückgabe bis Monatsende");
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await gehe(page, new URL(page.url()).pathname);
  await expect(entwurf.getByLabel("Ort", { exact: true })).toHaveValue("Hannover");
  await expect(entwurf.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("Seriennummer 4711\nRückgabe bis Monatsende");
  const pdf = await page.request.get(`${new URL(page.url()).pathname.replace("/lieferscheine/", "/api/dokument/lieferschein/")}`);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await ohneAxeVerstoesse(page, [new URL(page.url()).pathname]);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await expect(page.getByRole("dialog")).toContainText("Messebau Nord GmbH");
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("heading", { level: 1, name: /^Lieferschein LS-\d{4}-003$/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: "Lieferscheine", exact: true }).first()).toBeVisible();

  // Mit einem Kunden, im selben Schritt angelegt; „Z“, damit er in der Auswahl der folgenden Tests hinten steht
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await neuenKontaktOeffnen(page);
  const kontaktDialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await kontaktDialog.getByLabel("Name oder Firma").fill("Zeltverleih Süd GmbH");
  await kontaktDialog.getByLabel("Ort").fill("Passau");
  await kontaktDialog.getByRole("button", { name: "Kunden anlegen" }).click();
  await expect(kontaktDialog).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue("Zeltverleih Süd GmbH · Passau");
  await bezeichnungUndMenge(entwurf, "Vorführgerät", "2");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await expect(page.getByRole("dialog")).toContainText("Zeltverleih Süd GmbH");
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("heading", { level: 1, name: /^Lieferschein LS-\d{4}-004$/ })).toBeVisible({ timeout: 30_000 });
  await go("/lieferscheine");
  // Ohne Auftragsbestätigung steht in ihrer Spalte ein Strich
  const zeile = page
    .getByRole("region", { name: "Liste der Lieferscheine" })
    .getByRole("link")
    .filter({ hasText: /^LS-\d{4}-003/ });
  await expect(zeile).toHaveText(/^LS-\d{4}-003Messebau Nord GmbH.*–Festgeschrieben/);
});

test("Freier Lieferschein: beim Kundenwechsel folgt die Lieferanschrift dem neuen Kunden (#913, Review #2974)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`insert into contacts (name, ort, land, is_customer, is_supplier, lieferanschriften)
        values ('Wechselkunde Lager', 'Kiel', 'DE', true, false,
                ${sql.json([{ name: "Außenlager Kiel", strasse: "Kaiweg 3", plz: "24103", ort: "Kiel", land: "DE", vorgabe: true }])}),
               ('Wechselkunde Ohne', 'Ulm', 'DE', true, false, '[]'::jsonb)`;
    });
  } finally {
    await sql.end();
  }
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  // Die Vorgabe des Kunden gilt beim Wählen, die des vorigen fällt beim Wechsel weg
  await kundeWaehlen(page, "Wechselkunde Lager · Kiel");
  await expect(entwurf.getByText("Außenlager Kiel")).toBeVisible();
  await kundeWaehlen(page, "Wechselkunde Ohne · Ulm");
  await expect(entwurf.getByText("Außenlager Kiel")).toHaveCount(0);
  await bezeichnungUndMenge(entwurf, "Vorführgerät", "1");
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await gehe(page, new URL(page.url()).pathname);
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue("Wechselkunde Ohne · Ulm");
  await expect(entwurf.getByText("Außenlager Kiel")).toHaveCount(0);
  await page.getByRole("button", { name: "Entwurf löschen" }).click();
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/lieferscheine$/);
});

async function bezeichnungUndMenge(entwurf: Locator, bezeichnung: string, menge: string) {
  // Eine Position: ohne zweite fehlt ihr Mülleimer (DESIGN.md, Gesperrte Knöpfe)
  await expect(entwurf.getByRole("button", { name: "Position 1 entfernen" })).toHaveCount(0);
  await entwurf.getByRole("combobox", { name: "Bezeichnung Position 1" }).fill(bezeichnung);
  await entwurf.getByLabel("Menge Position 1", { exact: true }).fill(menge);
}

test("Angebot am Handy: Status bleibt beim Scrollen neben dem Titel sichtbar (#356)", async () => {
  const angebot = await firstLink(page, "/angebote", /^\/angebote\/[0-9a-f-]{36}$/);
  expect(angebot).not.toBeNull();
  await statusBleibtSichtbar(page, angebot as string);
});

test("Angebot mit Rabatt, Wahlpositionen und Zahlungsplan: Abschlag per Klick aus dem Plan", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Website Relaunch");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("10000");
  await page.getByLabel("Rabatt Position 1, Prozent oder Betrag").fill("10 %");
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 1" }).click();
  await bezeichnungFeld(page, "1a").fill("Website Relaunch mit Shop");
  await page.getByLabel("Einzelpreis netto Position 1a in Euro", { exact: true }).fill("12000");
  await optionalePositionHinzufuegen();
  await bezeichnungFeld(page, 2).fill("Schulung");
  await page.getByLabel("Einzelpreis netto Position 2 in Euro", { exact: true }).fill("1000");
  await gesamtrabattEintragen(page, "500");
  const vorschau = page.getByLabel("Vorschau des Angebots");
  // 10.000 € − 10 % = 9.000 €, Gesamtrabatt 500 € → 8.500 € netto, 10.115 € brutto; Alternative und Schulung zählen nicht
  // Alternative mit der Nummer ihrer Hauptposition, der Hinweis unter dem Betrag (#358)
  await expect(vorschau).toContainText("1a");
  await expect(vorschau).toContainText("Alternative zu Pos. 1");
  await expect(vorschau).toContainText("nicht in der Angebotssumme");
  await expect(vorschau).toContainText("abzüglich 10 % Rabatt (1.000,00 €)");
  await expect(vorschau).toContainText("10.115,00 €");

  const plan = await editorAbschnittOeffnen(page, "Zahlungsplan");
  await pickAndClear(plan.getByLabel("Vorlage übernehmen", { exact: true }), "30/40/30");
  await expect(plan.getByText("2.550,00 € netto · 3.034,50 € brutto").first()).toBeVisible();
  await expect(plan.getByText("3.400,00 € netto · 4.046,00 € brutto")).toBeVisible();
  await expect(vorschau.locator('[data-teil="hinweise"]')).toContainText("2. Abschlag");
  await plan.getByLabel("Zahlungsplan auch in der Auftragsbestätigung").check();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("region", { name: /Antwort des Kunden/ })).toContainText("Offen", { timeout: 30_000 });

  // Auswahl des Kunden: Variante mit Shop und die Schulung
  const auswahl = page.getByRole("region", { name: "Auswahl des Kunden" });
  await auswahl.getByLabel(/Pos\. 1a Website Relaunch mit Shop/).check();
  await auswahl.getByLabel(/Pos\. 2 Schulung/).check();

  const zahlungsplan = page.getByRole("region", { name: "Zahlungsplan" });
  await expect(zahlungsplan).toContainText("Abgerechnet 0,00 € von 10.115,00 €");
  await zahlungsplan.getByRole("button", { name: "Abschlagsrechnung erstellen: Zahlung 1" }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Rechnungsart", { exact: true })).toContainText("Abschlagsrechnung");
  // 30 % des Auftrags nach der Auswahl: 12.000 € + 1.000 € − 500 € = 12.500 € netto → 3.750 €
  await expect(bezeichnungFeld(page, 1)).toHaveValue(/^1\. Anzahlung 30 % gemäß Angebot AN-\d{4}-002 vom/);
  await expect(page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true })).toHaveValue("3.750,00");
  await page.goBack();
  await warteAufSeite(page);
  await expect(zahlungsplan).toContainText("Entwurf");
  await expect(zahlungsplan).toContainText("Abgerechnet 0,00 € von 14.875,00 €");
  const response = await page.request.get((await page.getByRole("link", { name: "Auftragsbestätigung (PDF)" }).getAttribute("href"))!);
  expect(response.status()).toBe(200);

  // Den Abschlag wieder verwerfen, damit Buchungen und Konten der übrigen Schritte unverändert bleiben
  await zahlungsplan.getByRole("link", { name: "Abschlagsrechnung (Entwurf)" }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);
});

test("Rechnung mit Positions- und Gesamtrabatt in der Vorschau", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("10");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("100");
  await page.getByLabel("Rabatt Position 1, Prozent oder Betrag").fill("50");
  await gesamtrabattEintragen(page, "10 %");
  const vorschau = page.getByLabel("Vorschau der Rechnung");
  // 1.000 € − 50 € = 950 €, abzüglich 10 % = 855 € netto, 1.017,45 € brutto
  await expect(vorschau).toContainText("abzüglich 50,00 € Rabatt");
  await expect(vorschau).toContainText("Gesamtrabatt 10 %");
  await expect(vorschau).toContainText("1.017,45 €");
  await gesamtrabattFeld(page).fill("2000");
  await expect(page.getByText("Der Gesamtrabatt ist höher als die Summe der Positionen")).toBeVisible();
  // „Speichern“ speichert nicht, sondern setzt den Fokus auf den Rabatt (DESIGN.md, Gesperrte Knöpfe)
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(gesamtrabattFeld(page)).toBeFocused();
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
});

/** Bezeichnungen der Positionen von oben nach unten */
async function reihenfolge(): Promise<string[]> {
  return page.getByLabel(alleBezeichnungsfelder).evaluateAll((felder) => felder.map((f) => (f as HTMLInputElement).value));
}

/** Griff am Knopf fassen und mit der Maus bis unter das Ziel ziehen (dnd-kit startet erst nach 4 px Weg) */
async function ziehen(griff: string, ziel: string): Promise<void> {
  // Die Maus erreicht nur, was im Fenster steht; ohne das hinge das Ziehen an der Höhe der Zeilen darüber
  await page.getByRole("button", { name: griff }).scrollIntoViewIfNeeded();
  const von = (await page.getByRole("button", { name: griff }).boundingBox())!;
  const nach = (await page.getByRole("button", { name: ziel }).boundingBox())!;
  await page.mouse.move(von.x + von.width / 2, von.y + von.height / 2);
  await page.mouse.down();
  await page.mouse.move(von.x + von.width / 2, von.y + von.height / 2 + 10, { steps: 3 });
  await page.mouse.move(nach.x + nach.width / 2, nach.y + nach.height / 2 + 40, { steps: 15 });
  await page.mouse.up();
}

/** Im Angebot: optionale Position über den Pfeil an „Position hinzufügen“ (#358) */
async function optionalePositionHinzufuegen() {
  await page.getByRole("button", { name: "Weitere Arten von Positionen" }).click();
  await page.getByRole("menuitem", { name: "Optionale Position", exact: true }).click();
}

const positionen = () => page.locator('section[aria-labelledby="lines-heading"]');
/** Die Karte der Positionen; ihr `data-breite` nennt die Breitenstufe (usePositionenBreite) */
const positionenKarte = () => positionen().locator(".positionen-beleg-rahmen");

test("Abschnitte am Handy: Auskunft bündig unter dem Titel, nichts steht bei 320 px über die Karte (#355)", async () => {
  await go("/rechnungen/neu");
  const bezug = await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await bezug.getByLabel("Bestellnummer (optional)").fill("BESTELLUNG-0000000000000000000000000001");
  await bezug.locator(":scope > details > summary").click();
  const vorher = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 720 });
  const karte = page.locator(".card.accordion");
  for (const name of ["Zahlung", "Bestellung und Lieferung", "Rechnungsart, E-Rechnung und Sprache"]) {
    const kopf = karte.getByRole("region", { name, exact: true }).locator(":scope > details > summary");
    const [titel, auskunft, rand] = await Promise.all([
      kopf.getByRole("heading").boundingBox(),
      kopf.locator(".form-section-kurz").boundingBox(),
      karte.boundingBox(),
    ]);
    expect(Math.round(auskunft!.x), name).toBe(Math.round(titel!.x));
    expect(titel!.x + titel!.width, name).toBeLessThanOrEqual(rand!.x + rand!.width);
    expect(auskunft!.x + auskunft!.width, name).toBeLessThanOrEqual(rand!.x + rand!.width);
  }
  await page.setViewportSize(vorher);
});

test("Fokus nach Entfernen und Hinzufügen bleibt in der Liste statt auf der Seite (#355, barrierefreiheit.md)", async () => {
  await go("/rechnungen/neu");
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Reise");
  // „Überschrift“ legt den Fokus ins neue Feld, „Zwischensumme“ auf den Mülleimer der neuen, weil der Knopf danach fehlt
  await page.getByRole("button", { name: "Position mit Überschrift hinzufügen" }).click();
  await expect(page.locator("input.line-heading").last()).toBeFocused();
  await page.getByRole("button", { name: "Zwischensumme nach der letzten Position hinzufügen" }).click();
  await expect(page.getByRole("button", { name: "Zwischensumme nach Position 3 entfernen" })).toBeFocused();
  await page.keyboard.press("Enter");
  // Den Fokus nimmt der nächste Knopf davor: der Mülleimer von Position 3 in ihrer Linie
  await expect(page.getByRole("button", { name: "Position 3 entfernen", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Position 2 entfernen", exact: true }).click();
  await expect(page.getByRole("button", { name: "Position 1 entfernen", exact: true })).toBeFocused();
});

test("Angebot: Alternative und optionale Position anlegen, umstellen und Hauptposition löschen (#358)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Website");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("4800");
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 1" }).click();
  await bezeichnungFeld(page, "1a").fill("Website mit Shop");
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 1" }).click();
  await bezeichnungFeld(page, "1b").fill("Website mit Blog");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Hosting");
  await page.getByLabel("Einzelpreis netto Position 2 in Euro", { exact: true }).fill("300");
  // Die zweite Alternative steht hinter der ersten, beide unter ihrer Hauptposition und mit deren Nummer
  await expect(positionen().getByText("Alternative zu Pos. 1")).toHaveCount(2);
  await expect(positionen().getByText("nicht in der Angebotssumme")).toHaveCount(2);

  // 1a in die Summe, hinter die Gruppe: 1b bleibt Alternative zu Pos. 1 und heißt jetzt 1a
  await page.getByRole("button", { name: "Mehr zu Position 1a", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Als feste Position anbieten, mit 1b als Alternative" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Als feste Position hinter Pos. 1 anbieten" }).click();
  await expect(bezeichnungFeld(page, "1a")).toHaveValue("Website mit Blog");
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Website mit Shop");
  // Die Zeile ist neu eingehängt, der Fokus steht wieder auf ihrem Menü
  await expect(page.getByRole("button", { name: "Mehr zu Position 2", exact: true })).toBeFocused();

  // 1a in die Summe, an ihrer Stelle: die folgende 1b gehört dann zu ihr
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 1" }).click();
  await bezeichnungFeld(page, "1b").fill("Website mit App");
  await page.getByRole("button", { name: "Mehr zu Position 1a", exact: true }).click();
  await page.getByRole("menuitem", { name: "Als feste Position anbieten, mit 1b als Alternative" }).click();
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Website mit Blog");
  await expect(bezeichnungFeld(page, "2a")).toHaveValue("Website mit App");
  await expect(positionen().getByText("Alternative zu Pos. 2")).toHaveCount(1);

  // Optional anbieten, bis nur Pos. 2 zählt: dort fehlt „Als optional anbieten“
  for (const nummer of ["1", "3", "4"]) {
    await page.getByRole("button", { name: `Mehr zu Position ${nummer}`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Als optional anbieten" }).click();
  }
  await expect(positionen().getByText("Optional, nicht in der Angebotssumme", { exact: true })).toHaveCount(3);
  await page.getByRole("button", { name: "Mehr zu Position 2", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Als optional anbieten" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Hauptposition löschen: ihre Alternative rückt nach; danach fehlt „Entfernen“ an der einzigen Position, die zählt
  await page.getByRole("button", { name: "Position 2 entfernen" }).click();
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Website mit App");
  await expect(positionen().getByText(/Alternative zu Pos/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Position 2 entfernen" })).toHaveCount(0);
  await expect(positionen().getByRole("alert")).toHaveCount(0);

  // axe am Editor mit Alternativen und optionalen Positionen, am Desktop und am Handy; die leere Seite prüft barrierefreiheit.spec.ts
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 2" }).click();
  const vorher = page.viewportSize()!;
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 320, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    // Ganz unten steht die Aktionsleiste am Handy an ihrem Platz und deckt kein Feld halb zu; sonst hinge target-size davon
    // ab, welche Zeile beim Fokus gerade an ihrer Kante steht
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await axeVerstoesse(page), `${viewport.width} px`).toEqual([]);
  }
  await page.setViewportSize(vorher);
});

test("Angebot: Beschreibung per Knopf, Rabatt immer da, Einzelpreis netto/brutto im Kopf, Angebotssumme mit Hinweis (#358)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  const titel = bezeichnungFeld(page, 1);
  await expect(titel).toHaveAttribute("placeholder", "Position 1");
  // Eine leere Beschreibung steht als Knopf da; der Knopf legt den Fokus in das neue Feld. Der Rabatt steht immer da
  const beschreibung = page.getByLabel("Beschreibung zu Position 1 (optional)");
  await expect(beschreibung).toHaveCount(0);
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await expect(beschreibung).toBeFocused();
  await expect(beschreibung).toHaveAttribute("placeholder", "Beschreibung zu Position 1");
  await expect(page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" })).toHaveCount(0);
  const rabatt = page.getByLabel("Rabatt Position 1, Prozent oder Betrag");
  await expect(page.getByRole("button", { name: /^Rabatt hinzufügen/ })).toHaveCount(0);
  await rabatt.fill("10 %");
  await titel.fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("10");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("100");

  // Summen wie auf dem Blatt nach dem Rabatt: netto, Umsatzsteuer, Angebotssumme; der Hinweis erst, wenn etwas nicht zählt
  const summe = positionen().locator("table.summen-tabelle.editor-summe");
  const zeile = (name: string | RegExp) => summe.getByRole("row", { name });
  await expect(zeile("Summe netto")).toContainText("900,00 €");
  await expect(zeile("Umsatzsteuer 19 %")).toContainText("171,00 €");
  await expect(zeile("Angebotssumme")).toContainText("1.071,00 €");
  await expect(summe).not.toContainText("zählen nicht mit");
  await optionalePositionHinzufuegen();
  await bezeichnungFeld(page, 2).fill("Wartung");
  await page.getByLabel("Einzelpreis netto Position 2 in Euro", { exact: true }).fill("500");
  await expect(zeile("Angebotssumme")).toContainText("1.071,00 €");
  await expect(summe).toContainText("Optionale Positionen und Alternativen zählen nicht mit");
  // Die Position mit Beschreibung zeigt das Feld, die neue den Knopf; den Rabatt haben beide
  await expect(page.getByRole("button", { name: "Beschreibung ergänzen zu Position 2" })).toBeVisible();
  await expect(page.getByLabel("Rabatt Position 2, Prozent oder Betrag")).toBeVisible();
  await expect(page.getByLabel("Rabatt Position 2, Prozent oder Betrag")).toHaveAttribute("placeholder", "5 % / 30 €");
  // Ein Rabatt lässt sich wieder leeren, das Feld bleibt
  await rabatt.fill("");
  await expect(zeile("Summe netto")).toContainText("1.000,00 €");
  await expect(zeile("Angebotssumme")).toContainText("1.190,00 €");
  await expect(rabatt).toBeVisible();
  await rabatt.fill("10 %");

  // Jedes Feld nennt seinen Namen darüber, einen Spaltenkopf gibt es nicht (#355)
  const feldnamen = positionen().locator(".line-row.with-discount").first().locator(".field-label");
  await expect(feldnamen.getByText("Einzelpreis netto", { exact: true })).toBeVisible();
  // Netto oder Brutto wählt der Schalter im Kopf der Positionen
  await preiseWaehlen(page, "Brutto");
  await expect(feldnamen.getByText("Einzelpreis brutto", { exact: true })).toBeVisible();
  // Der Name für Screenreader sagt dasselbe wie der Name über dem Feld
  await expect(positionen().locator('input[placeholder="0,00"]').first()).toHaveAccessibleName("Einzelpreis brutto Position 1 in Euro");
  // Brutto: 1.000 € − 10 % = 900 € inklusive Umsatzsteuer
  await expect(zeile("Angebotssumme")).toContainText("900,00 €");
  await preiseWaehlen(page, "Netto");
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Angebot: Zeile nach Breite der Karte, breit in einer Reihe, schmal mit dem Betrag darunter, Feldnamen immer darüber (#358, #355)", async () => {
  const vorher = page.viewportSize();
  const oben = async (label: string) => (await page.getByLabel(label, { exact: true }).boundingBox())!.y;
  try {
    // Breit, Vorschau ausgeblendet: Bezeichnung und Zahlen in einer Reihe, jedes Feld mit seinem Namen darüber. Die
    // Durchläufe heften die Vorschau beim Laden an (vorschauAnheften in daten.ts)
    await page.setViewportSize({ width: 1920, height: 1080 });
    await go("/angebote/neu");
    await page.getByRole("region", { name: "Vorschau", exact: true }).getByRole("button", { name: "Ausblenden" }).click();
    // Erst messen, wenn die Karte nach dem Ausblenden breit gemessen ist
    await expect(positionenKarte()).toHaveAttribute("data-breite", "breit");
    const zeile = positionen().locator(".line-row.with-discount").first();
    await expect(positionen().locator(".line-row.head")).toHaveCount(0);
    for (const name of ["Art.-Nr.", "Bezeichnung", "Menge", "USt", "Rabatt"]) {
      await expect(zeile.locator(".field-label").getByText(name, { exact: true })).toBeVisible();
    }
    expect(Math.abs((await oben("Menge Position 1")) - (await oben("Bezeichnung Position 1")))).toBeLessThanOrEqual(2);

    // Laptop mit angehefteter Vorschau: die Karte ist schmal, die Zahlen stehen beschriftet unter der Bezeichnung,
    // nichts ragt über die Position hinaus (#355: USt zeigte dort nur „1…“)
    await page.setViewportSize({ width: 1470, height: 900 });
    await go("/angebote/neu");
    // Angeheftet wird die Vorschau erst im Browser: Bis dahin misst die Karte die volle Breite und steht breit
    await expect(positionenKarte()).toHaveAttribute("data-breite", "schmal");
    await expect(zeile.locator(".field-label").getByText("Menge", { exact: true })).toBeVisible();
    expect(await oben("Menge Position 1")).toBeGreaterThan(await oben("Bezeichnung Position 1"));
    const ust = page.getByLabel("Steuersatz Position 1", { exact: true });
    expect(await ust.evaluate((feld) => feld.getBoundingClientRect().width)).toBeGreaterThanOrEqual(80);
    // Menge mit Einheit, Einzelpreis, USt und Rabatt in einer Reihe, darunter der Betrag rechtsbündig unter dem Rabatt
    // (#355: Griff, Nummer, ⋯ und Mülleimer stehen in der Linie über der Position, das gibt den Platz)
    const rechts = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.x + box.width;
    };
    const betrag = zeile.locator(".line-net-value");
    expect(Math.abs((await oben("Einzelpreis netto Position 1 in Euro")) - (await oben("Steuersatz Position 1")))).toBeLessThanOrEqual(2);
    const rabatt = page.getByLabel("Rabatt Position 1, Prozent oder Betrag", { exact: true });
    expect(Math.abs((await rechts(betrag)) - (await rechts(rabatt)))).toBeLessThanOrEqual(2);
    expect(Math.abs((await oben("Rabatt Position 1, Prozent oder Betrag")) - (await oben("Steuersatz Position 1")))).toBeLessThanOrEqual(2);
    expect(await oben("Mehr zu Position 1")).toBeLessThan(await oben("Artikelnummer Position 1 (optional)"));
    expect((await betrag.boundingBox())!.y).toBeGreaterThan(await oben("Rabatt Position 1, Prozent oder Betrag"));
    // Artikelnummer vor der Bezeichnung wie beim Tabben, nicht darunter
    expect(await oben("Artikelnummer Position 1 (optional)")).toBeLessThanOrEqual(await oben("Bezeichnung Position 1"));
    expect(await zeile.evaluate((z) => z.scrollWidth <= z.clientWidth)).toBe(true);
    expect(await axeVerstoesse(page)).toEqual([]);
  } finally {
    if (vorher) await page.setViewportSize(vorher);
  }
});

test("Angebot: „Alternative hinzufügen“ steht an der Kante der Position wie Art.-Nr., auch im schmalen Fenster (#358, #355)", async () => {
  const vorher = page.viewportSize();
  // Das „+“ des stillen Knopfs steht an der Kante (das Symbol hat 1 px Luft im Rahmen)
  const plus = async (name: string) => (await page.getByRole("button", { name }).locator("svg").boundingBox())!.x;
  const artNr = async () => (await page.getByLabel("Artikelnummer Position 1 (optional)").boundingBox())!.x;
  try {
    // 700 px: Fenster unter 720 px (weniger Innenabstand der Position), die Karte aber noch „schmal“, nicht „handy“
    for (const width of [1470, 700]) {
      await page.setViewportSize({ width, height: 900 });
      await go("/angebote/neu");
      await expect(positionenKarte()).toHaveAttribute("data-breite", "schmal");
      // Alternative und optionale Position gehören zur ganzen Position, nicht zur Bezeichnung
      expect(Math.abs((await plus("Alternative hinzufügen zu Position 1")) - (await artNr()))).toBeLessThanOrEqual(1);
    }
  } finally {
    if (vorher) await page.setViewportSize(vorher);
  }
});

test("Positionen verschieben: Menü am Griff und Ziehen, Alternative wandert mit, Reihenfolge bleibt beim Speichern (#358)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  // Eine Position allein lässt sich nicht verschieben: kein Griff
  await expect(page.getByRole("button", { name: /verschieben$/ })).toHaveCount(0);
  await bezeichnungFeld(page, 1).fill("Website-Betreuung");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("85");
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 1" }).click();
  await bezeichnungFeld(page, "1a").fill("Website-Betreuung Plus");
  await page.getByLabel("Einzelpreis netto Position 1a in Euro", { exact: true }).fill("110");
  await optionalePositionHinzufuegen();
  await bezeichnungFeld(page, 2).fill("Monatlicher Report");
  await page.getByLabel("Einzelpreis netto Position 2 in Euro", { exact: true }).fill("120");
  // Hauptposition und Alternative haben einen Griff zusammen
  await expect(page.getByRole("button", { name: /verschieben$/ })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Positionen 1 bis 1a verschieben" })).toBeVisible();

  // Ohne Ziehen: Menü am Griff, per Tastatur
  await page.getByRole("button", { name: "Positionen 1 bis 1a verschieben" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Nach oben" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Nach unten" }).click();
  expect(await reihenfolge()).toEqual(["Monatlicher Report", "Website-Betreuung", "Website-Betreuung Plus"]);
  await expect(page.getByRole("button", { name: "Positionen 2 bis 2a verschieben" })).toBeFocused();
  await expect(page.getByText("Verschoben, jetzt Position 2 bis 3 von 3")).toHaveAttribute("aria-live", "polite");
  await expect(positionen().locator(".line-row.line-alternative")).toContainText("Alternative zu Pos. 2");

  // Ziehen: der Report wieder ans Ende, unter die Alternative
  await ziehen("Position 1 verschieben", "Positionen 2 bis 2a verschieben");
  expect(await reihenfolge()).toEqual(["Website-Betreuung", "Website-Betreuung Plus", "Monatlicher Report"]);
  await expect(page.getByRole("menu")).toHaveCount(0);
  const vorschau = page.getByLabel("Vorschau des Angebots");
  await expect(vorschau).toContainText("Alternative zu Pos. 1");

  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await page.waitForURL(/\/angebote\/[0-9a-f-]{36}$/);
  await page.reload();
  await warteAufHydrierung(page);
  expect(await reihenfolge()).toEqual(["Website-Betreuung", "Website-Betreuung Plus", "Monatlicher Report"]);
  await ohneAxeVerstoesse(page, [new URL(page.url()).pathname]);

  // Im gespeicherten Entwurf ist Verschieben eine Änderung: „Speichern“ wird frei, sonst ginge die Reihenfolge verloren
  const speichern = page.getByRole("button", { name: "Speichern", exact: true }).first();
  await expect(speichern).toBeDisabled();
  await page.getByRole("button", { name: "Position 2 verschieben" }).click();
  await page.getByRole("menuitem", { name: "Nach oben" }).click();
  expect(await reihenfolge()).toEqual(["Monatlicher Report", "Website-Betreuung", "Website-Betreuung Plus"]);
  await expect(speichern).toBeEnabled();
});

test("Positionen verschieben in der Rechnung und der wiederkehrenden Rechnung (#358)", async () => {
  for (const pfad of ["/rechnungen/neu", "/rechnungen/wiederkehrend/neu"]) {
    await go(pfad);
    for (const [n, text] of ["Konzept", "Umsetzung", "Schulung"].entries()) {
      if (n > 0) await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
      await bezeichnungFeld(page, n + 1).fill(text);
    }
    await page.getByRole("button", { name: "Position 3 verschieben" }).click();
    await expect(page.getByRole("menuitem", { name: "Nach unten" })).toBeDisabled();
    await page.getByRole("menuitem", { name: "Nach oben" }).click();
    expect(await reihenfolge(), pfad).toEqual(["Konzept", "Schulung", "Umsetzung"]);
    await ziehen("Position 1 verschieben", "Position 3 verschieben");
    expect(await reihenfolge(), pfad).toEqual(["Schulung", "Umsetzung", "Konzept"]);
  }
});

test("Positionsgruppen: Gruppe am Griff der Überschrift verschieben, Zwischensumme als Ende, Nummern 2.1 (#2259)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  const positionen: [string, string, string?, boolean?][] = [
    ["Anfahrt", "80"],
    ["Konzept", "800", "Website"],
    ["Design", "1300", undefined, true],
    ["Reisekosten", "120"],
    ["Server", "300", "Hosting"],
  ];
  const schalter = page.getByLabel("Positionen nach Überschriften nummerieren (1, 2.1, 2.2)");
  for (const [i, [text, preis, ueberschrift, zwischensumme]] of positionen.entries()) {
    const n = i + 1;
    if (n > 1) await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
    await bezeichnungFeld(page, n).fill(text);
    await page.getByLabel(new RegExp(`Einzelpreis (?:netto |brutto )?Position ${n}`)).fill(preis);
    if (ueberschrift) {
      // Der Haken erscheint erst mit einer Überschrift
      if (n === 2) await expect(schalter).toHaveCount(0);
      await page.getByRole("button", { name: `Mehr zu Position ${n}` }).click();
      await page.getByRole("menuitem", { name: "Überschrift darüber einfügen" }).click();
      await page.getByLabel(`Überschrift über Position ${n}`, { exact: true }).fill(ueberschrift);
    }
    if (zwischensumme) {
      await page.getByRole("button", { name: `Mehr zu Position ${n}` }).click();
      await page.getByRole("menuitem", { name: "Zwischensumme darunter einfügen" }).click();
    }
  }
  // Vor der Nummer steht „Pos.“ (#355); verglichen wird die Nummer selbst
  const nummern = async () =>
    (await page.locator(".line-row.with-discount > .line-header .line-number").allTextContents()).map((text) => text.replace(/^Pos\. /, ""));
  await expect(page.locator(".line-row.with-discount > .line-header .line-number").first()).toHaveText("Pos. 1");
  // Ohne Haken durchgezählt wie die Spalte „Pos.“ auf dem Blatt
  expect(await nummern()).toEqual(["1", "2", "3", "4", "5"]);
  await schalter.check();
  expect(await nummern()).toEqual(["1", "2.1", "2.2", "3", "4.1"]);
  const vorschau = page.getByLabel("Vorschau der Rechnung");
  await expect(vorschau).toContainText("2. Website");
  // Die Zwischensumme zählt ab der Überschrift: 800 + 1.300
  await expect(vorschau).toContainText(/Zwischensumme:\s*2\.100,00\s€/);

  // Der Rahmen um eine Gruppe erscheint erst beim Zeigen auf ihre Überschrift oder mit Fokus darin (#355)
  const rahmen = page.locator(".sortable-block.gruppe");
  await expect(rahmen).toHaveCount(0);
  await page.getByLabel("Überschrift über Position 2.1", { exact: true }).hover();
  // Überschrift, Konzept, Design und Zwischensumme: je ein Block im Rahmen
  await expect(rahmen).toHaveCount(4);
  await expect(rahmen.last().locator(".line-subtotal")).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(rahmen).toHaveCount(0);
  await page.getByLabel("Überschrift über Position 4.1", { exact: true }).focus();
  await expect(rahmen).toHaveCount(2);
  await page.getByLabel("Überschrift über Position 4.1", { exact: true }).blur();

  // Die Gruppe Hosting springt am Griff ihrer Überschrift über Reisekosten, als Ganzes. Ohne Zwischensumme reicht sie
  // bis zur nächsten Überschrift: Reisekosten steht jetzt unter ihr und gehört dazu
  await page.getByRole("button", { name: "Gruppe „Hosting“ verschieben" }).click();
  await page.getByRole("menuitem", { name: "Gruppe nach oben" }).click();
  expect(await reihenfolge()).toEqual(["Anfahrt", "Konzept", "Design", "Server", "Reisekosten"]);
  expect(await nummern()).toEqual(["1", "2.1", "2.2", "3.1", "3.2"]);
  await expect(page.getByText("Gruppe verschoben, beginnt jetzt bei Position 4 von 5")).toHaveAttribute("aria-live", "polite");
  // Ein zweites Mal nach oben springt sie über die ganze Gruppe Website, nicht in sie hinein
  await page.getByRole("button", { name: "Gruppe „Hosting“ verschieben" }).click();
  await page.getByRole("menuitem", { name: "Gruppe nach oben" }).click();
  expect(await reihenfolge()).toEqual(["Anfahrt", "Server", "Reisekosten", "Konzept", "Design"]);
  expect(await nummern()).toEqual(["1", "2.1", "2.2", "3.1", "3.2"]);
  // Und zurück mit „Gruppe nach unten“: wieder über die ganze Gruppe Website; als letzte Gruppe geht es nicht weiter nach unten
  await page.getByRole("button", { name: "Gruppe „Hosting“ verschieben" }).click();
  await page.getByRole("menuitem", { name: "Gruppe nach unten" }).click();
  expect(await reihenfolge()).toEqual(["Anfahrt", "Konzept", "Design", "Server", "Reisekosten"]);
  await page.getByRole("button", { name: "Gruppe „Hosting“ verschieben" }).click();
  await expect(page.getByRole("menuitem", { name: "Gruppe nach unten" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Gruppe nach oben" }).click();
  expect(await reihenfolge()).toEqual(["Anfahrt", "Server", "Reisekosten", "Konzept", "Design"]);

  // Design hinter die Zwischensumme: steht wieder oben, die Zwischensumme bleibt am Ende der Gruppe Website. Der Griff
  // heißt nach der gegliederten Nummer
  await page.getByRole("button", { name: "Position 3.2 verschieben" }).click();
  await page.getByRole("menuitem", { name: "Nach unten" }).click();
  expect(await reihenfolge()).toEqual(["Anfahrt", "Server", "Reisekosten", "Konzept", "Design"]);
  expect(await nummern()).toEqual(["1", "2.1", "2.2", "3.1", "4"]);
  await expect(page.locator(".line-subtotal")).toContainText("800,00");

  // Ziehen am Griff der Überschrift: Schon beim Ziehen hängt die ganze Gruppe am Griff, mit Position und Zwischensumme
  // Die Maus erreicht nur, was im Fenster steht. Am Rand des Fensters scrollt dnd-kit beim Ziehen selbst, unter dem
  // festen Seitenkopf läge das Ziel sogar verdeckt: Beide Griffe kommen deshalb mit Abstand zu den Rändern ins Bild
  const fenster = page.viewportSize()!;
  await page.setViewportSize({ width: fenster.width, height: 1400 });
  const hosting = page.getByRole("button", { name: "Gruppe „Hosting“ verschieben" });
  await hosting.scrollIntoViewIfNeeded();
  await page.evaluate((y) => window.scrollBy(0, y - 400), (await hosting.boundingBox())!.y);
  const von = (await page.getByRole("button", { name: "Gruppe „Website“ verschieben" }).boundingBox())!;
  const nach = (await hosting.boundingBox())!;
  await page.mouse.move(von.x + von.width / 2, von.y + von.height / 2);
  await page.mouse.down();
  await page.mouse.move(von.x + von.width / 2, von.y + von.height / 2 - 10, { steps: 3 });
  const gezogen = page.locator(".sortable-block.dragging");
  await expect(bezeichnungFeld(gezogen, "3.1")).toHaveValue("Konzept");
  await expect(gezogen.locator(".line-subtotal")).toBeVisible();
  await page.mouse.move(nach.x + nach.width / 2, nach.y + nach.height / 2 - 20, { steps: 15 });
  await page.mouse.up();
  await page.setViewportSize(fenster);
  // Hosting hat keine Zwischensumme und reicht jetzt bis zum Ende: Design gehört dazu
  expect(await reihenfolge()).toEqual(["Anfahrt", "Konzept", "Server", "Reisekosten", "Design"]);
  expect(await nummern()).toEqual(["1", "2.1", "3.1", "3.2", "3.3"]);

  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(schalter).toBeChecked();
  expect(await nummern()).toEqual(["1", "2.1", "3.1", "3.2", "3.3"]);
  // Ganz unten steht die Aktionsleiste am Handy an ihrem Platz und deckt kein Feld halb zu (wie der Test mit Alternativen)
  await ohneAxeVerstoesse(page, [new URL(page.url()).pathname], { unten: true });
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
});

test("Positionsgruppen: Alternative bleibt bei ihrer Hauptposition, auch wenn diese eine Zwischensumme hat (#2259, #358)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Website");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("800");
  await page.getByRole("button", { name: "Mehr zu Position 1" }).click();
  await page.getByRole("menuitem", { name: "Zwischensumme darunter einfügen" }).click();
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 1" }).click();
  await bezeichnungFeld(page, "1a").fill("Website günstig");
  await page.getByLabel("Einzelpreis netto Position 1a in Euro", { exact: true }).fill("500");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Hosting");
  await page.getByLabel("Einzelpreis netto Position 2 in Euro", { exact: true }).fill("300");
  expect(await reihenfolge()).toEqual(["Website", "Website günstig", "Hosting"]);
  // Wie ohne Zwischensumme: Hauptposition und Alternative haben einen Griff zusammen
  await expect(page.getByRole("button", { name: "Position 1a verschieben" })).toHaveCount(0);
  // Hosting nach oben springt über Website samt Alternative, nicht zwischen beide
  await page.getByRole("button", { name: "Position 2 verschieben" }).click();
  await page.getByRole("menuitem", { name: "Nach oben" }).click();
  expect(await reihenfolge()).toEqual(["Hosting", "Website", "Website günstig"]);

  // Eine einzelne Alternative hat keinen eigenen Griff; ab zwei tauschen sie untereinander, ohne die Hauptposition (#355)
  await expect(page.getByRole("button", { name: /^Alternative .* verschieben$/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Alternative hinzufügen zu Position 2" }).click();
  await bezeichnungFeld(page, "2b").fill("Website mit Shop");
  await page.getByRole("button", { name: "Alternative 2a verschieben" }).click();
  await expect(page.getByRole("menuitem", { name: "Nach oben" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Nach unten" }).click();
  expect(await reihenfolge()).toEqual(["Hosting", "Website", "Website mit Shop", "Website günstig"]);
  await expect(page.getByRole("button", { name: "Alternative 2b verschieben" })).toBeFocused();
  await expect(page.getByText("Verschoben, jetzt Alternative 2 von 2")).toHaveAttribute("aria-live", "polite");
  // Das Symbol des Griffs steht bündig mit dem Feld wie bei der Hauptposition, „2a“ dahinter
  const nummer = (await positionen().locator(".line-alternative .line-number").first().boundingBox())!;
  const griff = (await page.getByRole("button", { name: "Alternative 2a verschieben" }).locator("svg").boundingBox())!;
  const feld = (await page.getByLabel("Artikelnummer Position 2a (optional)", { exact: true }).boundingBox())!;
  expect(Math.abs(griff.x - feld.x)).toBeLessThanOrEqual(1);
  expect(nummer.x).toBeGreaterThan(griff.x + griff.width - 1);
  // Zeigt man auf den Griff der Hauptposition, umrahmt ein Rahmen alles, was er mitnimmt, die Alternativen eingeschlossen
  const hauptGriff = page.getByRole("button", { name: "Positionen 2 bis 2b verschieben" });
  const block = positionen().locator(".sortable-block", { has: hauptGriff }).first();
  const rahmen = () => block.evaluate((el) => getComputedStyle(el, "::before").borderTopStyle);
  expect(await rahmen()).not.toBe("solid");
  await hauptGriff.hover();
  await expect.poll(rahmen).toBe("solid");
  await expect(block.locator(".line-alternative")).toHaveCount(2);
});

test("Fristen-Erinnerung: leeres Pflichtfeld meldet sich am Feld, der Fokus steht dort, keine Blase des Browsers", async () => {
  await go("/einstellungen?bereich=email");
  const zugang = page.getByRole("form", { name: "E-Mail-Versand" });
  await zugang.getByLabel("SMTP-Server", { exact: true }).fill("127.0.0.1");
  await zugang.getByLabel("Benutzername", { exact: true }).fill("max");
  await zugang.getByLabel("Passwort", { exact: true }).fill("geheim");
  await zugang.getByLabel("Absender", { exact: true }).fill("rechnung@mustermann.example");
  const erinnerung = zugang.getByLabel("Erinnerungen an", { exact: true });
  await zugang.getByRole("button", { name: "Speichern" }).click();
  await expect(erinnerung).toBeFocused();
  await expect(erinnerung).toHaveAttribute("aria-invalid", "true");
  await expect(erinnerung).toHaveAccessibleDescription("Erinnerungen an fehlt.");
  await expect(erinnerung).toHaveAttribute("required", "");
  expect(await zugang.evaluate((f: HTMLFormElement) => f.noValidate)).toBe(true);
  await expect(zugang.getByRole("status")).toHaveCount(0);
  // Die Meldung folgt der Eingabe: erst die Form, dann verschwindet sie
  await erinnerung.fill("max");
  await expect(erinnerung).toHaveAccessibleDescription("Erinnerungen an ist ungültig.");
  await erinnerung.fill("max@mustermann.example");
  await expect(erinnerung).not.toHaveAttribute("aria-invalid");
});

test("Rechnung per E-Mail: Zugang einrichten, Vorlagen mit Auswahl beim Versand (#2501), Fehler im Protokoll", async () => {
  await go("/einstellungen?bereich=email");
  const zugang = page.getByRole("form", { name: "E-Mail-Versand" });
  // Port 1 auf dem eigenen Rechner: kein Mailserver, der Versand scheitert sofort und sichtbar
  await zugang.getByLabel("SMTP-Server", { exact: true }).fill("127.0.0.1");
  await zugang.getByLabel("Port", { exact: true }).fill("1");
  await zugang.getByLabel("Benutzername", { exact: true }).fill("max");
  await zugang.getByLabel("Passwort", { exact: true }).fill("geheim");
  await zugang.getByLabel("Absender", { exact: true }).fill("rechnung@mustermann.example");
  // Leer gelassen gilt der Firmenname; die Vorgabe zeigt ihn an
  await expect(zugang.getByLabel("Absendername")).toHaveAttribute("placeholder", /Mustermann IT/);
  await zugang.getByLabel("Absendername").fill("Max Mustermann IT");
  // Optional: Antworten der Kunden an ein anderes Postfach als den Absender (#2045)
  await expect(zugang.getByLabel("Antworten an")).toHaveValue("");
  await zugang.getByLabel("Antworten an").fill("buchhaltung@mustermann.example");
  // Optional: gesendete Mails per IMAP im eigenen Postfach ablegen (#2326); der Versand hier scheitert vorher, abgelegt wird nichts
  await expect(zugang.getByLabel("Gesendete Mails ablegen in Ordner")).toHaveValue("");
  await zugang.getByLabel("Gesendete Mails ablegen in Ordner").fill("Gesendet");
  await zugang.getByLabel("Erinnerungen an", { exact: true }).fill("max@mustermann.example");
  // Die Tage vor einer Frist sind Kontrollkästchen in einer Gruppe mit Feldnamen, keine Chips (#2112)
  const tage = zugang.getByRole("group", { name: "Tage vorher" });
  await tage.getByRole("checkbox", { name: "3 Tage vorher" }).check();
  await zugang.getByRole("button", { name: "Speichern" }).click();
  await expect(zugang.getByRole("status")).toHaveText("E-Mail-Zugang gespeichert.");
  await expect(zugang.getByLabel("Absendername")).toHaveValue("Max Mustermann IT");
  await page.reload();
  await warteAufHydrierung(page);
  await expect(zugang.getByLabel("Antworten an")).toHaveValue("buchhaltung@mustermann.example");
  await expect(zugang.getByLabel("Gesendete Mails ablegen in Ordner")).toHaveValue("Gesendet");
  await expect(tage.getByRole("checkbox", { name: "3 Tage vorher" })).toBeChecked();
  // Die Vorlagen haben eine eigene Karte (#2501). Die Sprache ist ein Optionsfeld; Mahnungen gibt es nur auf Deutsch (#2112)
  const vorlagen = page.getByRole("form", { name: "E-Mail-Vorlagen" });
  const sprache = vorlagen.getByRole("group", { name: "Sprache der Vorlage" });
  await expect(sprache.getByRole("radio", { name: "Deutsch" })).toBeChecked();
  const art = vorlagen.getByRole("combobox", { name: "Vorlage für" });
  await art.click();
  await expect((await optionList(art)).getByRole("option", { name: /Mahnung/ })).not.toHaveCount(0);
  await page.keyboard.press("Escape");
  await sprache.getByRole("radio", { name: "Englisch" }).check();
  await art.click();
  await expect((await optionList(art)).getByRole("option", { name: /Mahnung/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Eine weitere Vorlage je Leistung, mit eigenem Hinweis; der leere Betreff nimmt den der Vorgabe
  await sprache.getByRole("radio", { name: "Deutsch" }).check();
  await vorlagen.getByRole("button", { name: "Vorlage hinzufügen" }).click();
  // Der Vorschlag ist markiert, Tippen ersetzt ihn
  await expect(vorlagen.getByLabel("Name")).toBeFocused();
  await expect(vorlagen.getByLabel("Name")).toHaveValue("Vorlage 1");
  // „Standard“ heißt schon die Vorgabe: der Fehler steht am Feld
  await vorlagen.getByLabel("Name").fill("Standard");
  await vorlagen.getByRole("button", { name: "Vorlagen speichern" }).click();
  await expect(vorlagen.getByLabel("Name")).toHaveAccessibleDescription(/heißt schon die Vorgabe/);
  await vorlagen.getByLabel("Name").fill("Wartung");
  await vorlagen.getByLabel("Text", { exact: true }).fill("Guten Tag,\n\nanbei {art} {nummer}. Die nächste Wartung ist im Januar.\n\n{absender}\n{firma}");
  await vorlagen.getByRole("button", { name: "Vorlagen speichern" }).click();
  await expect(vorlagen.getByRole("status")).toHaveText("Vorlagen gespeichert.");
  // Mit gewählter weiterer Vorlage: keine axe-Verstöße
  expect(await axeVerstoesse(page)).toEqual([]);
  // Das Speichern des Zugangs lässt die Vorlagen stehen
  await zugang.getByRole("button", { name: "Speichern" }).click();
  await expect(zugang.getByRole("status")).toHaveText("E-Mail-Zugang gespeichert.");
  await page.reload();
  await warteAufHydrierung(page);
  const gespeichert = vorlagen.getByRole("combobox", { name: "Vorlage", exact: true });
  await gespeichert.click();
  await expect((await optionList(gespeichert)).getByRole("option")).toHaveText(["Standard", "Wartung"]);
  await page.keyboard.press("Escape");

  const rechnung = await firstLink(page, "/rechnungen", /^\/rechnungen\/[0-9a-f-]{36}$/);
  await go(rechnung!);
  const bereich = page.getByRole("region", { name: "Per E-Mail" });
  await bereich.getByRole("button", { name: "Rechnung senden" }).click();
  const formular = bereich.getByRole("form", { name: "Rechnung per E-Mail senden" });
  await expect(formular.getByLabel("Betreff", { exact: true })).toHaveValue(/^Rechnung \d{4}-\d{3} von Mustermann IT/);
  await expect(formular.getByText(/Anhang: Rechnung-\d{4}-\d{3}\.pdf/)).toBeVisible();
  // Auswahl der Vorlage: setzt den Text mit eingesetzten Platzhaltern; nach eigenen Änderungen fragt Haben vorher
  const vorlage = formular.getByRole("combobox", { name: "Vorlage", exact: true });
  await expect(vorlage).toHaveText("Standard");
  await pickOption(vorlage, "Wartung");
  await expect(formular.getByLabel("Text", { exact: true })).toHaveValue(/anbei Rechnung \d{4}-\d{3}\. Die nächste Wartung ist im Januar\./);
  await expect(formular.getByLabel("Text", { exact: true })).toHaveValue(/Max Mustermann\nMustermann IT · Max Mustermann$/);
  await expect(formular.getByLabel("Betreff", { exact: true })).toHaveValue(/^Rechnung \d{4}-\d{3} von Mustermann IT/);
  await formular.getByLabel("Betreff", { exact: true }).fill("Wartung Januar");
  await vorlage.click();
  await (await optionList(vorlage)).getByRole("option", { name: "Standard", exact: true }).click();
  const ersetzen = page.getByRole("dialog", { name: "Betreff und Text ersetzen?" });
  expect(await axeVerstoesse(page)).toEqual([]);
  await ersetzen.getByRole("button", { name: "Abbrechen" }).click();
  await expect(formular.getByLabel("Betreff", { exact: true })).toHaveValue("Wartung Januar");
  await expect(vorlage).toHaveText("Wartung");
  await formular.getByLabel("An", { exact: true }).fill("buchhaltung@nordwerk.example");
  await formular.getByRole("button", { name: "Jetzt senden" }).click();
  await expect(formular.getByRole("alert")).toContainText("Nicht gesendet");
  await page.reload();
  await warteAufHydrierung(page);
  await expect(page.getByRole("region", { name: "Per E-Mail" })).toContainText("Fehlgeschlagen");
});

test("Empfänger nach Zweck: die Rechnung geht nur an das E-Rechnungs-Postfach (#912)", async () => {
  // Rheinpixel bekommt Buchhaltung und E-Rechnung; die spezifischere Adresse gewinnt
  await go("/kontakte");
  await page.getByRole("link", { name: "Rheinpixel GmbH" }).first().click();
  const kontakt = page.getByRole("form", { name: "Kontakt" });
  await kontakt.getByRole("button", { name: "E-Mail-Adresse hinzufügen" }).click();
  await kontakt.getByLabel("E-Mail-Adresse 1", { exact: true }).fill("buchhaltung@rheinpixel.example");
  await pickOption(kontakt.getByRole("combobox", { name: "Zweck für E-Mail-Adresse 1" }), "Buchhaltung");
  await kontakt.getByRole("button", { name: "E-Mail-Adresse hinzufügen" }).click();
  await kontakt.getByLabel("E-Mail-Adresse 2", { exact: true }).fill("e-rechnung@rheinpixel.example");
  await pickOption(kontakt.getByRole("combobox", { name: "Zweck für E-Mail-Adresse 2" }), "E-Rechnung");
  await kontakt.getByRole("button", { name: "Speichern" }).click();
  await expect(kontakt.getByText("Gespeichert. Die vorige Fassung bleibt als Version erhalten.")).toBeVisible();

  // Rechnung an den Kunden: der Dialog schlägt nur das E-Rechnungs-Postfach vor und nennt die Quelle
  await rechnungFestschreiben(page, { customer: "Rheinpixel GmbH · Köln", date: day(-1), lines: [["Beratung Kontaktwege", "1", "100,00"]], gross: "119,00" });
  const bereich = page.getByRole("region", { name: "Per E-Mail" });
  await bereich.getByRole("button", { name: "Rechnung senden" }).click();
  const formular = bereich.getByRole("form", { name: "Rechnung per E-Mail senden" });
  await expect(formular.getByLabel("An", { exact: true })).toHaveValue("e-rechnung@rheinpixel.example");
  await expect(formular.getByText("Empfänger aus dem Kontakt (E-Rechnung).")).toBeVisible();
});

/** Kleinste Datei, die Haben am Inhalt als PDF erkennt */
const attachmentPdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

test("Anhänge an der Rechnung: PDF hochladen, entfernen, festschreiben und beim Versand auswählen", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  await bezeichnungFeld(page, 1).fill("Beratung mit Stundennachweis");
  await page.getByLabel("Menge Position 1").fill("8");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("120,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);

  const anhaenge = await editorAbschnittOeffnen(page, "Anhänge");
  const auswahl = page.getByLabel("PDF-Anhänge auswählen");
  await auswahl.setInputFiles([
    { name: "stundenzettel.pdf", mimeType: "application/pdf", buffer: attachmentPdf("Stundenzettel") },
    { name: "abnahme.pdf", mimeType: "application/pdf", buffer: attachmentPdf("Abnahme") },
  ]);
  await expect(anhaenge.getByText("stundenzettel.pdf: angehängt.")).toBeVisible();
  await expect(anhaenge.getByRole("link", { name: "abnahme.pdf", exact: true })).toBeVisible();
  // Nur PDF, am Inhalt erkannt: ein Bild mit der Endung .pdf wird abgelehnt
  await auswahl.setInputFiles([{ name: "foto.pdf", mimeType: "application/pdf", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }]);
  await expect(anhaenge.getByText("foto.pdf: Als Anhang sind nur PDF-Dateien erlaubt.")).toBeVisible();
  // Die Datei ist danach aus Haben weg, und der Knopf steht am Handy eng neben „Herunterladen“: erst nachfragen
  await anhaenge.getByRole("button", { name: "abnahme.pdf entfernen" }).click();
  const anhangRueckfrage = page.getByRole("dialog", { name: "abnahme.pdf entfernen?" });
  await expect(anhangRueckfrage).toContainText("aus Haben gelöscht");
  await anhangRueckfrage.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(anhaenge.getByRole("link", { name: "abnahme.pdf", exact: true })).toBeVisible();
  await anhaenge.getByRole("button", { name: "abnahme.pdf entfernen" }).click();
  await bestaetigen(page, "Entfernen");
  await expect(anhaenge.getByText("abnahme.pdf: entfernt.")).toBeVisible();
  await expect(anhaenge.getByRole("link", { name: "abnahme.pdf", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const number = (await page.getByRole("heading", { level: 1 }).textContent())!.replace("Rechnung ", "").trim();
  await expect(anhaenge).toContainText("Mit der Rechnung festgeschrieben.");
  await expect(anhaenge.getByRole("button", { name: /entfernen/ })).toHaveCount(0);
  const download = await page.request.get((await anhaenge.getByRole("link", { name: "stundenzettel.pdf herunterladen" }).getAttribute("href"))!);
  expect(download.headers()["content-type"]).toBe("application/pdf");
  expect((await download.body()).toString()).toContain("Stundenzettel");

  // Der Zugang aus dem Test davor zeigt auf einen Port ohne Mailserver: der Versand scheitert, das Protokoll nennt die Dateien
  const bereich = page.getByRole("region", { name: "Per E-Mail" });
  await bereich.getByRole("button", { name: "Rechnung senden" }).click();
  const formular = bereich.getByRole("form", { name: "Rechnung per E-Mail senden" });
  const mitsenden = formular.getByRole("group", { name: "Zusätzliche Anhänge mitsenden" }).getByRole("checkbox", { name: "stundenzettel.pdf" });
  await expect(mitsenden).toBeChecked();
  await formular.getByLabel("An", { exact: true }).fill("buchhaltung@alpenblick.example");
  await formular.getByRole("button", { name: "Jetzt senden" }).click();
  await expect(formular.getByRole("alert")).toContainText("Nicht gesendet");
  await page.reload();
  await warteAufHydrierung(page);
  await expect(page.getByRole("region", { name: "Per E-Mail" })).toContainText(`Anhang: Rechnung-${number}.pdf, stundenzettel.pdf`);

  // Abgewählt geht nur die Rechnung mit
  // Kein Versand ging durch, der Knopf heißt also weiter „Rechnung senden“
  await page.getByRole("region", { name: "Per E-Mail" }).getByRole("button", { name: "Rechnung senden" }).click();
  const zweites = page.getByRole("form", { name: "Rechnung per E-Mail senden" });
  await zweites.getByRole("checkbox", { name: "stundenzettel.pdf" }).uncheck();
  await zweites.getByLabel("An", { exact: true }).fill("buchhaltung@alpenblick.example");
  await zweites.getByRole("button", { name: "Jetzt senden" }).click();
  await expect(zweites.getByRole("alert")).toContainText("Nicht gesendet");
  await page.reload();
  await warteAufHydrierung(page);
  await expect(page.getByRole("region", { name: "Per E-Mail" })).toContainText(new RegExp(`Anhang: Rechnung-${number}\\.pdf(?!, )`));
});

test("Anhänge in die E-Rechnung: im Entwurf einschalten, beim Festschreiben stehen sie im XML (#1279)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  await bezeichnungFeld(page, 1).fill("Prüfung der Anlage");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("500");
  // Steht mit dem E-Rechnungsformat unter „Rechnungsart, E-Rechnung und Sprache“ (#2457, #355)
  const dokument = await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  const schalter = dokument.getByRole("checkbox", { name: "Anhänge in die E-Rechnung" });
  await expect(schalter).not.toBeChecked();
  await expect(schalter).toHaveAccessibleDescription(/höchstens 10 MB/);
  await schalter.check();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  // Eingeschaltet steht es zugeklappt in der Überschrift
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Rechnung, ZUGFeRD, Anhänge in der E-Rechnung, Deutsch");
  await expect(
    (await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache")).getByRole("checkbox", { name: "Anhänge in die E-Rechnung" }),
  ).toBeChecked();

  const anhaenge = await editorAbschnittOeffnen(page, "Anhänge");
  await page
    .getByLabel("PDF-Anhänge auswählen")
    .setInputFiles([{ name: "pruefbericht.pdf", mimeType: "application/pdf", buffer: attachmentPdf("Prüfbericht") }]);
  await expect(anhaenge.getByText("pruefbericht.pdf: angehängt.")).toBeVisible();
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const id = new URL(page.url()).pathname.split("/").at(-1);
  const xml = (await (await page.request.get(`/api/rechnung/${id}/xml`)).body()).toString();
  expect(xml).toContain("<ram:TypeCode>916</ram:TypeCode>");
  expect(xml).toContain(`filename="pruefbericht.pdf">${attachmentPdf("Prüfbericht").toString("base64")}<`);
});

test("Anhänge am Angebot: PDF im Entwurf hochladen, festschreiben, beim Versand auswählen, beim Kopieren übernehmen (#415)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await bezeichnungFeld(page, 1).fill("Wartungsvertrag");
  await page.getByLabel("Menge Position 1").fill("12");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("150,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);

  const anhaenge = await editorAbschnittOeffnen(page, "Anhänge");
  const auswahl = page.getByLabel("PDF-Anhänge auswählen");
  await auswahl.setInputFiles([
    { name: "AGB.pdf", mimeType: "application/pdf", buffer: attachmentPdf("AGB") },
    { name: "intern.pdf", mimeType: "application/pdf", buffer: attachmentPdf("Intern") },
  ]);
  await expect(anhaenge.getByText("AGB.pdf: angehängt.")).toBeVisible();
  await expect(anhaenge.getByRole("link", { name: "intern.pdf", exact: true })).toBeVisible();
  // Dieselbe Datei ein zweites Mal hängt nicht doppelt
  await auswahl.setInputFiles([{ name: "AGB-Kopie.pdf", mimeType: "application/pdf", buffer: attachmentPdf("AGB") }]);
  await expect(anhaenge.getByText("AGB-Kopie.pdf: hängt schon an diesem Angebot.")).toBeVisible();
  await anhaenge.getByRole("button", { name: "intern.pdf entfernen" }).click();
  await bestaetigen(page, "Entfernen");
  await expect(anhaenge.getByText("intern.pdf: entfernt.")).toBeVisible();
  await expect(anhaenge.getByRole("link", { name: "intern.pdf", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("region", { name: /Antwort des Kunden/ })).toContainText("Offen", { timeout: 30_000 });
  const number = (await page.getByRole("heading", { level: 1 }).textContent())!.replace("Angebot ", "").trim();
  await expect(anhaenge).toContainText("Mit dem Angebot festgeschrieben.");
  await expect(anhaenge.getByRole("button", { name: /entfernen/ })).toHaveCount(0);
  const download = await page.request.get((await anhaenge.getByRole("link", { name: "AGB.pdf herunterladen" }).getAttribute("href"))!);
  expect(download.headers()["content-type"]).toBe("application/pdf");
  expect((await download.body()).toString()).toContain("AGB");

  // Der Zugang aus den Tests davor zeigt auf einen Port ohne Mailserver: der Versand scheitert, das Protokoll nennt die Dateien
  const bereich = page.getByRole("region", { name: "Per E-Mail" });
  await bereich.getByRole("button", { name: "Angebot senden" }).click();
  const formular = bereich.getByRole("form", { name: "Angebot per E-Mail senden" });
  await expect(formular.getByRole("group", { name: "Zusätzliche Anhänge mitsenden" }).getByRole("checkbox", { name: "AGB.pdf" })).toBeChecked();
  await formular.getByLabel("An", { exact: true }).fill("einkauf@rheinpixel.example");
  await formular.getByRole("button", { name: "Jetzt senden" }).click();
  await expect(formular.getByRole("alert")).toContainText("Nicht gesendet");
  await page.reload();
  await warteAufHydrierung(page);
  await expect(page.getByRole("region", { name: "Per E-Mail" })).toContainText(`Anhang: Angebot-${number}.pdf, AGB.pdf`);

  // Kopieren legt einen Entwurf mit denselben Anhängen an, die sich dort wieder ändern lassen
  const original = page.url();
  await page.getByRole("button", { name: "Kopieren" }).click();
  await page.waitForURL((url) => /angebote\/[0-9a-f-]{36}$/.test(url.pathname) && url.href !== original);
  await warteAufSeite(page);
  await expect((await editorAbschnittOeffnen(page, "Anhänge")).getByRole("button", { name: "AGB.pdf entfernen" })).toBeVisible();
});

test("Standardanhänge: AGB in den Einstellungen, jedes neue Angebot hat sie, im Entwurf abwählbar (#415)", async () => {
  await go("/einstellungen?bereich=rechnungen");
  const standard = page.getByRole("region", { name: "Standardanhänge für Angebote" });
  await standard.getByLabel("PDF-Anhänge auswählen").setInputFiles([
    { name: "AGB.pdf", mimeType: "application/pdf", buffer: attachmentPdf("AGB Stand 2026") },
    { name: "Widerrufsbelehrung.pdf", mimeType: "application/pdf", buffer: attachmentPdf("Widerruf") },
  ]);
  await expect(standard.getByText("AGB.pdf: angehängt.")).toBeVisible();
  await expect(standard.getByRole("link", { name: "Widerrufsbelehrung.pdf", exact: true })).toBeVisible();

  await go("/angebote/neu");
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  await bezeichnungFeld(page, 1).fill("Konzeption Website");
  await page.getByLabel("Menge Position 1").fill("10");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("120,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const anhaenge = await editorAbschnittOeffnen(page, "Anhänge");
  await expect(anhaenge.getByRole("link", { name: "AGB.pdf", exact: true })).toBeVisible();
  // Für dieses Angebot ohne Widerrufsbelehrung; die Einstellung bleibt
  await anhaenge.getByRole("button", { name: "Widerrufsbelehrung.pdf entfernen" }).click();
  await bestaetigen(page, "Entfernen");
  await expect(anhaenge.getByText("Widerrufsbelehrung.pdf: entfernt.")).toBeVisible();

  // Die Standardanhänge wieder herausnehmen, damit die folgenden Tests Angebote ohne sie anlegen
  await go("/einstellungen?bereich=rechnungen");
  for (const name of ["AGB.pdf", "Widerrufsbelehrung.pdf"]) {
    await standard.getByRole("button", { name: `${name} entfernen` }).click();
    // Die Datei hängt noch an Angeboten: Die Rückfrage darf nicht behaupten, sie sei dann weg
    await expect(page.getByRole("dialog", { name: `${name} entfernen?` })).toContainText("Neue Angebote");
    await expect(page.getByRole("dialog", { name: `${name} entfernen?` })).not.toContainText("gelöscht");
    await bestaetigen(page, "Entfernen");
    await expect(standard.getByText(`${name}: entfernt.`)).toBeVisible();
  }
  await expect(standard).toContainText("Keine Standardanhänge.");
});

test("Abschlagsrechnung festschreiben und Schlussrechnung vorbereiten", async () => {
  await go("/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByRole("combobox", { name: /^Rechnungsart/ }), "Abschlagsrechnung");
  await expect(page.getByRole("heading", { name: /^Abschlagsrechnung \d{4}-\d{3}$/, level: 1 })).toBeVisible();
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await bezeichnungFeld(page, 1).fill("1. Abschlag Relaunch Website");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("2000");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const number = (await page.getByRole("heading", { level: 1 }).textContent())!.replace("Abschlagsrechnung ", "").trim();
  const lieferschein = await page.request.get((await page.getByRole("link", { name: "Lieferschein", exact: true }).getAttribute("href"))!);
  expect(lieferschein.headers()["content-type"]).toBe("application/pdf");

  await page.getByRole("link", { name: "Schlussrechnung erstellen" }).click();
  await page.waitForURL(/rechnungen\/neu\?schluss=/);
  await expect(page.getByRole("heading", { name: /^Schlussrechnung /, level: 1 })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue("Rheinpixel GmbH · Köln");
  const abzug = page.getByRole("checkbox", { name: new RegExp(`Abschlagsrechnung ${number}`) });
  await expect(abzug).toBeChecked();
  await bezeichnungFeld(page, 1).fill("Relaunch Website gesamt");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("5000");
  const vorschau = page.getByLabel("Vorschau der Rechnung");
  await expect(vorschau).toContainText(`Abzüglich Abschlagsrechnung ${number}`);
  // 5.000 − 2.000 netto, zuzüglich 19 %
  await expect(vorschau).toContainText("3.570,00");
  await abzug.uncheck();
  await expect(vorschau).not.toContainText("Abzüglich Abschlagsrechnung");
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
  await expect(aendern.getByRole("alert")).toContainText("Die Dauer ist nicht lesbar");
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
  // der Test „Anhänge an der Rechnung“, den Nachweis darin stundennachweis.test.ts
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const nummer = (await page.getByRole("heading", { level: 1 }).textContent())!.replace("Rechnung ", "").trim();
  const datei = `Stundennachweis-${nummer.replace(/[\\/:*?"<>|\s]+/g, "-")}.pdf`;
  const anhaenge = page.getByRole("region", { name: "Anhänge" });
  await expect(anhaenge.getByRole("link", { name: datei, exact: true })).toBeVisible();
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
  // Der Test „Kontaktseite“ weiter unten erwartet Nordwerk ohne offene Einträge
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

test("Verrechnung: Korrektur gegen die Rechnung ausgleichen, Rest sinkt, Aufheben stellt ihn her", async () => {
  // Rechnung 100,00 EUR netto, also 119,00 EUR brutto; die Korrektur mindert um 20,00 EUR netto
  await rechnungFestschreiben(page, {
    customer: "Rheinpixel GmbH · Köln",
    date: day(-5),
    lines: [["Verrechnung Beratung", "1", "100,00"]],
    gross: "119,00",
  });
  const rechnungUrl = page.url();

  // Korrektur anlegen und auf 20,00 EUR netto kürzen, dann festschreiben
  await page.getByRole("button", { name: "Rechnungskorrektur anlegen" }).click();
  // Die Korrektur ist eine eigene Rechnung: auf ihre Adresse warten, nicht auf das Muster, das die offene schon erfüllt
  await page.waitForURL((url) => /\/rechnungen\/[0-9a-f-]{36}$/.test(url.pathname) && url.toString() !== rechnungUrl);
  const korrekturUrl = page.url();
  await page.getByLabel("Einzelpreis netto Position 1").fill("-20,00");
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Speichern", exact: true }).click());
  // Das Neuladen setzt den Editor mit den gespeicherten Werten neu auf; erst danach die Rückfrage öffnen.
  await expect(page.getByText("Entwurf gespeichert.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Einzelpreis netto Position 1")).toHaveValue("-20,00");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });

  // Zurück auf die Rechnung: der Rest steht bei 119,00 EUR, die Verrechnung fehlt noch
  await gehe(page, rechnungUrl);
  const karte = page.getByRole("region", { name: "Verrechnung" });
  await expect(karte).toContainText(/offen sind noch\s*119,00\s*€/);
  await karte.getByRole("button", { name: "Mit der Korrektur verrechnen" }).click();

  // Das Formular ist offen: Betrag und Tag sind vorbelegt, der Grund ist Pflicht
  const formular = karte.locator("form");
  await formular.getByLabel("Gegenbeleg").selectOption({ index: 1 });
  await expect(formular.getByLabel("Betrag")).toHaveValue("23,80");
  // Der Tag der Korrektur kommt vom Server: currentDay() statt day(0), das beim Laden der Datei feststeht und nach Mitternacht hinter ihm läge
  await formular.getByLabel("Tag der Aufrechnung").fill(currentDay());
  await formular.getByLabel("Grund").fill("Korrektur TE-1");
  await expect(await axeVerstoesse(page)).toEqual([]);
  await formular.getByRole("button", { name: "Verrechnen" }).click();

  // Der Belegbetrag bleibt, der offene Rest sinkt um die verrechneten 23,80 EUR
  await expect(karte).toContainText(/offen sind noch\s*95,20\s*€/);
  await expect(karte).toContainText("Korrektur TE-1");
  await expect(karte).toContainText(/23,80\s*€/);

  // Die Buchung der Verrechnung führt im Journal auf die Rechnung, nicht auf die Bank (#877)
  await go("/buchungen");
  const verrechnungslinks = page.locator("tr").filter({ hasText: "Verrechnung" }).getByRole("link", { name: "Verrechnung" });
  await expect(verrechnungslinks).toHaveCount(2);
  const journalziele = (await verrechnungslinks.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).sort();
  expect(journalziele).toEqual([new URL(rechnungUrl).pathname, new URL(korrekturUrl).pathname].sort());

  // Dieselbe Herkunft führt auch auf dem Kontenblatt der Forderungen auf Rechnung und Korrektur (#877)
  await go(`/konten/1400?jahr=${YEAR}&zeitraum=jahr`);
  const kontenlinks = page.locator("tr").filter({ hasText: "Verrechnung" }).getByRole("link", { name: "Verrechnung" });
  await expect(kontenlinks).toHaveCount(2);
  const kontenziele = (await kontenlinks.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).sort();
  expect(kontenziele).toEqual([new URL(rechnungUrl).pathname, new URL(korrekturUrl).pathname].sort());

  // Nach dem Neuladen steht die Verrechnung weiterhin
  await gehe(page, rechnungUrl);
  await expect(page.getByRole("region", { name: "Verrechnung" })).toContainText(/offen sind noch\s*95,20\s*€/);

  // Aufheben: der Rest ist wieder 119,00 EUR, die Zeile verschwindet
  await page.getByRole("region", { name: "Verrechnung" }).getByRole("button", { name: "aufheben" }).click();
  await page.getByLabel("Tag der Aufhebung").fill(currentDay());
  await page.getByRole("button", { name: "Aufheben", exact: true }).click();
  await expect(page.getByRole("region", { name: "Verrechnung" })).toContainText(/offen sind noch\s*119,00\s*€/);
  await expect(page.getByRole("region", { name: "Verrechnung" }).getByText("Korrektur TE-1")).toHaveCount(0);
});

test("Bereits bezahlt speichert Zahlungsdienst und Datum und lässt die Rechnung offen (#1056)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Marktplatzbestellung");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("49,99");
  await editorAbschnittOeffnen(page, "Zahlung");
  const zahlungsart = page.getByLabel("Zahlungsart", { exact: true });
  await pickOption(zahlungsart, "Bereits bezahlt");
  await expect(page.getByLabel("Zahlungsziel in Tagen")).toHaveCount(0);
  const vorschau = page.getByRole("button", { name: "Vorschau", exact: true });
  const vorschauDialog = page.getByRole("dialog", { name: "Vorschau" });
  await vorschau.click();
  await expect(vorschauDialog.getByText("Gib für die Vorschau an, wann und wie die Rechnung bezahlt wurde.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByLabel("Bezahlt über").fill("eBay");
  const paidOn = day(-1);
  await page.getByLabel("Bezahlt am").fill(paidOn);
  await vorschau.click();
  await expect(vorschauDialog.getByLabel("Vorschau der Rechnung")).toContainText("über eBay bezahlt");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await expect(editorAbschnittKopf(page, "Zahlung")).toContainText("Bereits bezahlt");
  await expect(zahlungsart).toHaveText("Bereits bezahlt");
  await expect(page.getByLabel("Bezahlt über")).toHaveValue("eBay");
  await expect(page.getByLabel("Bezahlt am")).toHaveValue(paidOn.split("-").reverse().join("."));
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("region", { name: "Angaben" }).getByText("eBay")).toBeVisible();
  await expect(page.getByRole("region", { name: "Angaben" }).getByText("Fällig", { exact: true })).toHaveCount(0);
});

test("Festschreiben direkt nach „Speichern“: erst nach dem Neuladen, der Dialog bleibt offen", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Gleich festschreiben");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  // Neu laden, damit sicher der gespeicherte Entwurf im Editor steht und nicht mehr das Formular von „/rechnungen/neu“
  await page.reload();
  await warteAufHydrierung(page);
  const id = new URL(page.url()).pathname.split("/").pop()!;

  // Nach dem Speichern lädt die Seite den Entwurf neu und baut den Editor mit dem neuen Stand neu auf. Kommt die Antwort
  // spät (langsamer Server, CI), darf „Festschreiben“ bis dahin nicht gehen: sonst verwirft der Neuaufbau den offenen Dialog
  let neuGeladen = false;
  const ladeEntwurf = (url: URL) => url.pathname.startsWith("/_serverFn/") && decodeURIComponent(url.search).includes(id);
  await page.route(ladeEntwurf, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await new Promise((fertig) => setTimeout(fertig, 1500));
    const antwort = await route.fetch();
    neuGeladen = true;
    await route.fulfill({ response: antwort });
  });
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("120,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.locator(".main > .page-head").getByRole("button", { name: "Festschreiben" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Festschreiben", exact: true })).toBeVisible();
  expect(neuGeladen).toBe(true);
  await page.unroute(ladeEntwurf);

  // Nicht festschreiben: die Nummern der übrigen Tests bleiben, wie sie sind
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);
});

test("Position zu 0,00 €: bleibt nach dem Neuladen mit 0,00 stehen, mit Hinweis, und sperrt das Festschreiben nicht (#2430)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Wartung Feuerlöscher");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("50,00");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Anfahrt");
  await page.getByLabel("Menge Position 2").fill("1");
  const preis = page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/);
  await preis.fill("0,00");
  const hinweis = "Position zu 0,00 €: So steht sie auf dem Beleg. Fehlt der Preis, trag ihn ein.";
  await expect(preis).toHaveAccessibleDescription(hinweis);
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).not.toHaveAccessibleDescription(hinweis);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);

  // Neu geladen steht der gespeicherte Preis da; bisher war das Feld leer, die Position unvollständig
  await page.reload();
  await warteAufHydrierung(page);
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Anfahrt");
  await expect(preis).toHaveValue("0,00");
  await expect(preis).not.toHaveAttribute("aria-invalid", "true");
  await expect(preis).toHaveAccessibleDescription(hinweis);
  await expect(page.locator(".banner", { hasText: "Vor dem Festschreiben" })).toHaveCount(0);
  await page.locator(".main > .page-head").getByRole("button", { name: "Festschreiben" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Festschreiben", exact: true })).toBeVisible();

  // Nicht festschreiben: die Nummern der übrigen Tests bleiben, wie sie sind
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);
});

/**
 * Nach „Speichern“ baut die Seite den Editor mit dem gespeicherten Stand neu auf: beim ersten Speichern auf der
 * Adresse des neuen Entwurfs, danach mit dem neuen `updatedAt` im `key`. Was man bis dahin tippt, ginge verloren (#1148):
 * Beim ersten Speichern steht bis dahin die Ladeansicht statt des Editors (Seitenwechsel, `routes/_app.tsx`), beim weiteren
 * sind die Felder gesperrt. Die Eingabe landet erst im neu aufgebauten Editor. Das Neuladen ist verzögert, damit die Lücke
 * sicher entsteht.
 */
async function eingabeNachDemSpeichern(bereich: "rechnungen" | "angebote") {
  await go(`/${bereich}/neu`);
  await kundeWaehlen(page);
  const beschreibung = bezeichnungFeld(page, 1);
  await beschreibung.fill("Erster Stand");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");

  // Die Adresse des Entwurfs steht vor dem Speichern noch nicht fest: alle Abfragen verzögern, nicht nur die des Entwurfs
  const abfrage = (url: URL) => url.pathname.startsWith("/_serverFn/");
  await page.route(abfrage, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await new Promise((fertig) => setTimeout(fertig, 1500));
    await route.fulfill({ response: await route.fetch() });
  });
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });

  // Erstes Speichern: Wechsel von „neu“ auf den Entwurf, dazwischen die Ladeansicht ohne Editor
  await speichern.click();
  await expect(page.locator("#inhalt").getByRole("status")).toContainText("Seite wird geladen");
  await beschreibung.fill("Gleich danach getippt");
  await expect(page).toHaveURL(new RegExp(`/${bereich}/[0-9a-f-]{36}$`));
  await expect(beschreibung).toHaveValue("Gleich danach getippt");

  // Weiteres Speichern: Neuaufbau mit dem neuen Stand
  await speichern.click();
  await expect(beschreibung).toBeDisabled();
  await beschreibung.fill("Beim zweiten Speichern getippt");
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await expect(beschreibung).toHaveValue("Beim zweiten Speichern getippt");
  await page.unroute(abfrage);

  // Nicht festschreiben: die Nummern der übrigen Tests bleiben, wie sie sind
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(new RegExp(`/${bereich}(?:\\?.*)?$`));
}

test("Neue Rechnung: Eingaben direkt nach dem Speichern bleiben erhalten (#1148)", async () => {
  await eingabeNachDemSpeichern("rechnungen");
});

test("Neues Angebot: Eingaben direkt nach dem Speichern bleiben erhalten (#1148)", async () => {
  await eingabeNachDemSpeichern("angebote");
});

/** Kurz nacheinander gespeichert, baut sich der Editor jedes Mal mit dem gespeicherten Stand neu auf (#1804) */
async function kurzNacheinanderImEntwurf(bereich: "rechnungen" | "angebote") {
  await go(`/${bereich}/neu`);
  await kundeWaehlen(page);
  const beschreibung = bezeichnungFeld(page, 1);
  await beschreibung.fill("Erster Stand");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  await speichern.click();
  // Ein gespeicherter Entwurf steht unter seiner Id als Adresse
  await expect(page).toHaveURL(new RegExp(`/${bereich}/[0-9a-f-]{36}$`));

  await kurzNacheinanderSpeichern({ feld: beschreibung, speichern, texte: ["Stand eins", "Stand zwei", "Stand drei"] });

  // Nicht festschreiben: die Nummern der übrigen Tests bleiben, wie sie sind
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(new RegExp(`/${bereich}(?:\\?.*)?$`));
}

test("Rechnungsentwurf: Kurz nacheinander gespeichert, baut sich der Editor jedes Mal neu auf (#1804)", async () => {
  await kurzNacheinanderImEntwurf("rechnungen");
});

test("Angebotsentwurf: Kurz nacheinander gespeichert, baut sich der Editor jedes Mal neu auf (#1804)", async () => {
  await kurzNacheinanderImEntwurf("angebote");
});

/**
 * Zwei Entwürfe für zwei neue Kunden; am zweiten bleibt „Entwurf gespeichert.“ nach dem Speichern stehen, nach dem Wechsel
 * ohne Neuladen über die Schnellsuche zum ersten nicht mehr (#1843). Danach beide Entwürfe wieder gelöscht.
 */
async function meldungBeimWechsel(bereich: "rechnungen" | "angebote") {
  const art = bereich === "rechnungen" ? "Rechnungsentwurf" : "Angebotsentwurf";
  const kunden = [`Meldekunde ${art} Ost · Rostock`, `Meldekunde ${art} West · Aachen`] as const;
  const name = (kunde: string) => kunde.split(" · ")[0]!;
  // Der Entwurf, nicht der Kontakt mit demselben Namen
  const treffer = (kunde: string) => new RegExp(`${art}\\s*${name(kunde)}`);
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  const gespeichert = page.getByRole("status").filter({ hasText: "Entwurf gespeichert." });
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`insert into contacts (name, ort, land, is_customer, is_supplier)
        values (${name(kunden[0])}, 'Rostock', 'DE', true, false), (${name(kunden[1])}, 'Aachen', 'DE', true, false)`;
    });
    for (const kunde of kunden) {
      await go(`/${bereich}/neu`);
      await kundeWaehlen(page, kunde);
      await bezeichnungFeld(page, 1).fill("Beratung");
      await page.getByLabel("Menge Position 1").fill("1");
      await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
      await speichern.click();
      // Ein gespeicherter Entwurf steht unter seiner Id als Adresse
      await expect(page).toHaveURL(new RegExp(`/${bereich}/[0-9a-f-]{36}$`));
    }
    // Derselbe Entwurf geändert und gespeichert: Die Meldung bleibt, auch über den Neuaufbau des Editors
    await bezeichnungFeld(page, 1).fill("Beratung, zweiter Stand");
    await speichern.click();
    await expect(gespeichert).toBeVisible();

    await ueberSchnellsuche(page, name(kunden[0]), treffer(kunden[0]));
    await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue(kunden[0]);
    await expect(gespeichert).toHaveCount(0);

    // Nicht festschreiben: die Nummern der übrigen Tests bleiben, wie sie sind
    await editorMenue(page, "Entwurf löschen");
    await bestaetigen(page, "Entwurf löschen");
    await expect(page).toHaveURL(new RegExp(`/${bereich}(?:\\?.*)?$`));
    await ueberSchnellsuche(page, name(kunden[1]), treffer(kunden[1]));
    await editorMenue(page, "Entwurf löschen");
    await bestaetigen(page, "Entwurf löschen");
    await expect(page).toHaveURL(new RegExp(`/${bereich}(?:\\?.*)?$`));
  } finally {
    // Nicht in den Zahlen der folgenden Tests
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`update contacts set archived_at = now() where name in ${sql([name(kunden[0]), name(kunden[1])])}`;
    });
    await sql.end();
  }
}

test("Rechnungsentwurf: Beim Wechsel ohne Neuladen bleibt die Meldung des vorigen Entwurfs nicht stehen (#1843)", async () => {
  await meldungBeimWechsel("rechnungen");
});

test("Angebotsentwurf: Beim Wechsel ohne Neuladen bleibt die Meldung des vorigen Entwurfs nicht stehen (#1843)", async () => {
  await meldungBeimWechsel("angebote");
});

test("Speichern schlägt fehl: der Fokus steht danach wieder im Feld, aus dem gespeichert wurde (#1148)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  const beschreibung = bezeichnungFeld(page, 1);
  await beschreibung.fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  // Nur die Anfrage zum Speichern scheitert, die Vorschau nicht
  const speichern = (url: URL) => url.pathname.startsWith("/_serverFn/");
  await page.route(speichern, (route) =>
    route.request().method() === "POST" && route.request().postData()?.includes('"draft"') ? route.abort() : route.fallback(),
  );
  // Enter im Feld speichert; während der Anfrage ist das Feld gesperrt und verliert den Fokus
  await beschreibung.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: /fetch|Netzwerk|network/i })).toBeVisible();
  await expect(beschreibung).toBeEnabled();
  await expect(beschreibung).toBeFocused();
  await expect(page).toHaveURL(/\/rechnungen\/neu/);
  await page.unroute(speichern);
});

test("Kopieren mit Fehler im Entwurf: der Fokus steht auf dem Feld mit Fehler, nicht auf dem Knopf (#1148)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await gesamtrabattEintragen(page, "2000");
  const rabatt = gesamtrabattFeld(page);
  // Kopieren prüft vorher die Angaben; während die Aktion läuft, sind die Felder gesperrt und nehmen keinen Fokus an
  await editorMenue(page, "Kopieren");
  await expect(page.getByText("Der Gesamtrabatt ist höher als die Summe der Positionen")).toBeVisible();
  await expect(rabatt).toBeFocused();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);
});

test("Wiederkehrende Rechnung: Eingaben direkt nach dem Speichern bleiben erhalten (#1793)", async () => {
  await go("/rechnungen/wiederkehrend/neu");
  const bezeichnung = page.getByLabel("Name der Vorlage", { exact: true });
  await bezeichnung.fill("Wartung Sperre");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Wartung");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await page.waitForURL(/\/rechnungen\/wiederkehrend\/[0-9a-f-]{36}$/);
  // Das Formular der neuen Seite, nicht mehr das von „neu“
  await expect(page.getByRole("heading", { name: "Wartung Sperre", level: 1 })).toBeVisible();

  await bezeichnung.fill("Wartung gespeichert");
  await eingabeNachAktion(page, {
    aktion: page.getByRole("button", { name: "Speichern", exact: true }),
    feld: bezeichnung,
    text: "Gleich danach getippt",
    neuGeladen: page.getByRole("heading", { name: "Wartung gespeichert", level: 1 }),
  });
});

test("Wiederkehrende Rechnung: Kurz nacheinander gespeichert, baut sich das Formular jedes Mal neu auf (#1804)", async () => {
  // Die Vorlage aus dem Test davor
  await kurzNacheinanderSpeichern({
    feld: page.getByLabel("Name der Vorlage", { exact: true }),
    speichern: page.getByRole("button", { name: "Speichern", exact: true }),
    texte: ["Wartung eins", "Wartung zwei", "Wartung drei"],
  });
});

test("Wiederkehrende Rechnung: Speichern schlägt fehl, der Fokus steht danach wieder im Feld (#1793)", async () => {
  // Die Vorlage aus den Tests davor
  await fokusNachFehlschlag(page, page.getByLabel("Name der Vorlage", { exact: true }));
  // Die Vorlage gehört nur diesen drei Tests; Löschen steht im Menü ⋯ des Kopfs (#355)
  await editorMenue(page, "Vorlage löschen");
  await bestaetigen(page, "Vorlage löschen");
  await expect(page).toHaveURL(/\/rechnungen\/wiederkehrend(?:\?.*)?$/);
});

test("Wiederkehrende Rechnung: Leistungszeitraum bis zum Rechnungsmonat, die Vorschau nennt das abgelaufene Quartal (#2516)", async () => {
  await go("/rechnungen/wiederkehrend/neu");
  await page.getByLabel("Nächste Rechnung am").fill("2026-12-31");
  await pickOption(page.getByLabel("Intervall", { exact: true }), "vierteljährlich");
  const zeitraum = page.getByLabel("Leistungszeitraum", { exact: true });
  await pickOption(zeitraum, "Bis zum Rechnungsmonat");
  await bezeichnungFeld(page, 1).fill("Wartung {quartal} {jahr}");
  const vorschau = page.getByRole("region", { name: "Vorschau" });
  await expect(vorschau).toContainText("Am 31.12.2026, Leistungszeitraum 01.10.2026 – 31.12.2026");
  await expect(vorschau.getByRole("listitem").first()).toHaveText("Wartung Q4 2026");
  // Bei Wochen heißt derselbe Modus nach dem Rechnungsdatum und endet an ihm
  await pickOption(page.getByLabel("Intervall", { exact: true }), "alle 2 Wochen");
  await expect(zeitraum).toHaveText("Bis zum Rechnungsdatum");
  await expect(vorschau).toContainText("Am 31.12.2026, Leistungszeitraum 18.12.2026 – 31.12.2026");
});

test("Artikel-API: Rechte, Anlegen, Suchen und Ändern im Katalog (#297)", async ({ request }) => {
  await go("/einstellungen?bereich=ki");
  const access = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  if (!(await access.isChecked())) {
    await access.click();
    await expect(access).toBeChecked();
  }
  const tokens = page.getByRole("region", { name: "API-Tokens" });
  const form = tokens.getByRole("form", { name: "Neues Token" });
  const scopes = form.getByRole("group", { name: "Rechte" });
  async function tokenHeaders(name: string, scope: "artikel:lesen" | "artikel:schreiben") {
    await form.getByLabel("Name").fill(name);
    await scopes.getByRole("checkbox", { name: /haben:lesen/ }).uncheck();
    await scopes.getByRole("checkbox", { name: new RegExp(`${scope}$`) }).check();
    await form.getByRole("button", { name: "Token anlegen" }).click();
    const token = await tokens.getByLabel(new RegExp(`Token für „${name}“`)).inputValue();
    expect(token).toMatch(/^hb_/);
    // Beim Neuladen der Tokenliste wird das Formular ersetzt.
    await expect(tokens.locator(".history-row", { hasText: name })).toBeVisible();
    return { Authorization: `Bearer ${token}` };
  }
  const reader = await tokenHeaders("Artikel lesen E2E", "artikel:lesen");
  const writer = await tokenHeaders("Artikel schreiben E2E", "artikel:schreiben");

  const path = "/api/v1/artikel";
  const article = {
    number: "KAT-E2E-297",
    description: "Netzwerksprechstunde",
    detail: "Fernwartung nach Termin",
    unit: "Std.",
    unitPrice: 6500,
    taxRate: 1900,
    priceIncludesTax: true,
    note: "Preis je Stunde",
  };
  expect((await page.request.get(path)).status()).toBe(401);
  expect((await request.post(path, { headers: reader, data: article })).status()).toBe(403);
  expect((await request.post(path, { headers: writer, data: { ...article, unitPrice: 65.5 } })).status()).toBe(400);
  const created = await request.post(path, { headers: writer, data: article });
  expect(created.status()).toBe(201);
  const result = (await created.json()) as { id: string };
  expect(result).toMatchObject({ ...article, id: expect.any(String), archived: false });
  const resource = `${path}/${result.id}`;
  expect(created.headers().location).toBe(resource);

  const byNumber = await request.get(path, { headers: reader, params: { q: article.number.toLowerCase(), limit: 1 } });
  expect(byNumber.status()).toBe(200);
  expect(await byNumber.json()).toMatchObject({ data: [result], total: 1, limit: 1, offset: 0 });
  const secondPage = await request.get(path, { headers: reader, params: { q: article.number, limit: 1, offset: 1 } });
  expect(await secondPage.json()).toMatchObject({ data: [], total: 1, offset: 1 });
  const single = await request.get(resource, { headers: reader });
  expect(single.status()).toBe(200);
  expect(await single.json()).toEqual(result);
  expect((await request.get(`${path}/00000000-0000-4000-8000-000000000000`, { headers: reader })).status()).toBe(404);

  const changes = { unitPrice: 7550, description: "Netzwerksprechstunde am Nachmittag" };
  expect((await request.patch(resource, { headers: reader, data: changes })).status()).toBe(403);
  const updated = await request.patch(resource, { headers: writer, data: changes });
  expect(updated.status()).toBe(200);
  expect(await updated.json()).toMatchObject({ ...article, ...changes, id: result.id, archived: false });

  await go("/artikel");
  const list = page.getByRole("region", { name: "Artikelliste" });
  const row = list.locator(".article-cols").filter({ hasText: changes.description });
  await expect(row).toContainText("75,50\u00a0€ brutto je Std.");
  await row.getByRole("button", { name: "Archivieren", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel archiviert." })).toBeVisible();
  const active = await request.get(path, { headers: writer, params: { q: changes.description } });
  expect(await active.json()).toMatchObject({ data: [], total: 0 });
  const archived = await request.get(path, { headers: writer, params: { q: changes.description, archived: true } });
  expect(await archived.json()).toMatchObject({ data: [{ id: result.id, archived: true }], total: 1 });
});

test("Kopieren: festgeschriebene Rechnung und daraus wieder der Entwurf als neuer Entwurf mit denselben Positionen, das Original bleibt", async () => {
  await rechnungFestschreiben(page, {
    customer: "Rheinpixel GmbH · Köln",
    date: day(-4),
    lines: [["Monatliche Betreuung Server", "3", "80,00"]],
    gross: "285,60",
  });
  const originalUrl = page.url();
  await page.getByRole("button", { name: "Kopieren", exact: true }).click();
  await page.waitForURL((url) => /\/rechnungen\/[0-9a-f-]{36}$/.test(url.pathname) && url.toString() !== originalUrl);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Monatliche Betreuung Server");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).toHaveValue("80,00");
  await expect(page.getByLabel("Rechnungsdatum")).not.toHaveValue(day(-4).split("-").reverse().join("."));

  // Aus dem gerade kopierten Entwurf entsteht mit „Kopieren“ wieder ein neuer Entwurf (#1465); Ungespeichertes wird vorher
  // gespeichert, die Kopie und der Entwurf selbst zeigen also die geänderte Position
  const draftUrl = page.url();
  await bezeichnungFeld(page, 1).fill("Betreuung Server, Dezember");
  await editorMenue(page, "Kopieren");
  await page.waitForURL((url) => /\/rechnungen\/[0-9a-f-]{36}$/.test(url.pathname) && url.toString() !== draftUrl);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Betreuung Server, Dezember");
  await expect(page.getByRole("button", { name: "Festschreiben", exact: true }).first()).toBeVisible();
  await page.goto(draftUrl);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Betreuung Server, Dezember");

  await page.goto(originalUrl);
  await expect(page.getByRole("button", { name: "Kopieren", exact: true })).toBeVisible();
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible();
});

test("Angebotsentwurf kopieren: die Kopie hat Positionen und Ungespeichertes, der Entwurf bleibt als Vorlage (#1881)", async () => {
  await go("/angebote/neu");
  // Kopieren prüft vorher die Angaben wie beim Rechnungsentwurf, auch den Kunden
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Wartungspaket");
  await page.getByLabel("Menge Position 1").fill("40");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("12,50");
  // Ein noch nie gespeichertes Angebot hat nichts zum Kopieren
  await page.getByRole("button", { name: "Weitere Aktionen", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Kopieren", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);

  const vorlage = page.url();
  await bezeichnungFeld(page, 1).fill("Wartungspaket für 50 Geräte");
  await editorMenue(page, "Kopieren");
  await page.waitForURL((url) => /\/angebote\/[0-9a-f-]{36}$/.test(url.pathname) && url.href !== vorlage);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Wartungspaket für 50 Geräte");
  await expect(page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/)).toHaveValue("12,50");
  await expect(page.getByRole("button", { name: "Festschreiben", exact: true }).first()).toBeVisible();
  await page.goto(vorlage);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Wartungspaket für 50 Geräte");
});

test("Kontaktseite: Zeiteinträge des Kunden erfassen und ansehen, Rechnung mit diesem Kunden schreiben (#1557)", async () => {
  await go("/kontakte");
  const kontakt = (await page.getByRole("link", { name: "Nordwerk Software GmbH" }).first().getAttribute("href"))!;
  await go(kontakt);
  // Im Seitenkopf: die Navigation hat ebenfalls einen Link „Zeiteinträge“
  const kopf = page.locator(".main > .page-head");
  // Ohne offene Einträge: nur „Zeiteinträge“, als Einstieg zum Erfassen
  await kopf.getByRole("link", { name: "Zeiteinträge", exact: true }).click();
  await page.waitForURL(/\/leistungen\?kunde=[0-9a-f-]{36}$/);
  await page.locator(".page-head").getByRole("button", { name: "Neuer Eintrag" }).click();
  const neu = page.getByRole("form", { name: "Neuer Eintrag" });
  await expect(neu.getByLabel("Kunde").locator("option:checked")).toHaveText("Nordwerk Software GmbH");
  await neu.getByLabel("Dauer", { exact: true }).fill("1:30");
  await neu.getByLabel(/Stundensatz/).fill("95");
  await neu.getByLabel(/Tätigkeit/).fill("Workshop Kontaktseite");
  await neu.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText("Eintrag angelegt.")).toBeVisible();

  // Mit offenen Einträgen nennt der Link die Dauer und führt zum Stand „offen“
  await go(kontakt);
  await kopf.getByRole("link", { name: "Zeiteinträge · 1:30 offen" }).click();
  await page.waitForURL(/\/leistungen\?kunde=[0-9a-f-]{36}&stand=offen$/);
  const liste = page.getByRole("region", { name: "Leistungsliste" });
  await expect(liste).toContainText("Workshop Kontaktseite");

  // Rechnung schreiben: der Entwurf hat den Kunden schon gewählt
  await go(kontakt);
  await kopf.getByRole("link", { name: "Rechnung schreiben" }).click();
  await page.waitForURL(/\/rechnungen\/neu\?kunde=[0-9a-f-]{36}$/);
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue(/^Nordwerk Software GmbH/);

  // Aufräumen: der Eintrag gehört nur zu diesem Test
  await go("/leistungen");
  await liste
    .locator(".table-row")
    .filter({ hasText: "Workshop Kontaktseite" })
    .getByRole("button", { name: /löschen/ })
    .click();
  await page.getByRole("dialog", { name: "Eintrag löschen?" }).getByRole("button", { name: "Löschen" }).click();
  await expect(page.getByText("Eintrag gelöscht.")).toBeVisible();
});

test("Stornierte Rechnung als Ersatz erneut ausstellen, Leistungszeitraum und Bezug bleiben erhalten (#1454)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await page.getByLabel("Rechnungsdatum").fill(currentDay());
  // Der Leistungszeitraum steht oben in den Rechnungsdaten, nicht eingeklappt (#355)
  await page.getByLabel("Leistung von").fill(day(-24));
  await page.getByLabel("Leistung bis").fill(day(-23));
  await bezeichnungFeld(page, 1).fill("Beratung zur Website");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const original = new URL(page.url()).pathname;
  const originalTitel = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
  const ersatzAktion = page.getByRole("button", { name: "Ersatzrechnung erstellen", exact: true });
  await expect(ersatzAktion).toHaveCount(0);
  await page.getByRole("button", { name: "Stornieren", exact: true }).click();
  await bestaetigen(page, "Stornieren");
  await expect(page.getByRole("heading", { level: 1, name: /^Stornorechnung/ })).toBeVisible();
  await go(original);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(ersatzAktion).toBeInViewport({ ratio: 1 });
  if (viewport) await page.setViewportSize(viewport);

  // Eine normale Kopie bleibt eine neue Rechnung ohne alten Leistungszeitraum und ohne Austauschbezug.
  await page.getByRole("button", { name: "Kopieren", exact: true }).click();
  await page.waitForURL((url) => url.pathname !== original && /^\/rechnungen\/[0-9a-f-]{36}$/.test(url.pathname));
  await expect(page.getByLabel("Leistung von")).toHaveValue("");
  const originalLink = page.getByRole("link", { name: originalTitel, exact: true });
  await expect(originalLink).toHaveCount(0);
  await go(original);

  await ersatzAktion.click();
  await page.waitForURL((url) => url.pathname !== original && /^\/rechnungen\/[0-9a-f-]{36}$/.test(url.pathname));
  const ersatz = new URL(page.url()).pathname;
  await expect(originalLink).toHaveAttribute("href", original);
  await expect(page.getByLabel("Leistung von")).toHaveValue(day(-24).split("-").reverse().join("."));
  await expect(page.getByLabel("Leistung bis")).toHaveValue(day(-23).split("-").reverse().join("."));
  await bezeichnungFeld(page, 1).fill("Beratung zur Website, ergänzte Beschreibung");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Entwurf gespeichert.", { exact: true })).toBeVisible();
  await expect(originalLink).toHaveAttribute("href", original);
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  await expect(originalLink).toHaveAttribute("href", original);
  const ersatzTitel = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
  await go(original);
  await expect(page.getByRole("link", { name: ersatzTitel, exact: true })).toHaveAttribute("href", ersatz);
  await expect(ersatzAktion).toHaveCount(0);
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/angebote", "/einstellungen?bereich=email", "/rechnungen"]);
});

test("Sondergebiete: Hinweis ohne stille Änderung in Kontakt, Rechnung und Angebot (#1046)", async () => {
  await sondergebietePruefen(page);
});

test("Sondergebiete: tatsächlichen Leistungsort in Rechnung, Angebot und Serie selbst bestätigen (#1046)", async () => {
  await sondergebietsLeistungsortPruefen(page);
});

test("PDF-Vorschau: ohne PDF-Anzeige im Browser eine Karte statt des leeren Rahmens, „PDF öffnen“ auch am Desktop (#2113)", async ({ browser }) => {
  // Rechnung und Angebot hat dieser Abschnitt schon festgeschrieben; dazu ein Beleg als PDF, der in der Seitenansicht steht (#2155)
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "vorschau-beleg.pdf", mimeType: "application/pdf", buffer: Buffer.from(textPdf(["Vorschau"])) }]);
  await expect(page.getByText("vorschau-beleg.pdf: abgelegt.")).toBeVisible();
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const seiten: [string, string][] = [];
  try {
    const [rechnung] = await sql`select id from invoices where status = 'final' and kind = 'rechnung' order by number limit 1`;
    const [angebot] = await sql`select id from quotes where status = 'final' order by number limit 1`;
    const [beleg] = await sql`select id from documents where filename = 'vorschau-beleg.pdf'`;
    seiten.push(
      [`/rechnungen/${rechnung!.id}`, `/api/rechnung/${rechnung!.id}/pdf`],
      [`/angebote/${angebot!.id}`, `/api/angebot/${angebot!.id}`],
      [`/belege/${beleg!.id}`, `/api/beleg/${beleg!.id}`],
    );
  } finally {
    await sql.end();
  }
  for (const anzeige of [false, true]) {
    const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 1280, height: 900 } });
    // Wie Chrome mit „PDFs herunterladen“ bzw. ein Browser mit eingebauter Anzeige (HTML, „PDF viewing support“)
    await context.addInitScript((wert) => Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { get: () => wert, configurable: true }), anzeige);
    const seite = await context.newPage();
    // Ohne Anzeige lädt die Seite das PDF gar nicht erst, sonst lädt der Browser es womöglich herunter
    const geladen: string[] = [];
    seite.on("request", (anfrage) => {
      if (/\/api\/(rechnung|angebot|beleg)\//.test(anfrage.url())) geladen.push(new URL(anfrage.url()).pathname);
    });
    for (const [url, pdf] of seiten) {
      await gehe(seite, url);
      const beleg = url.startsWith("/belege/");
      // Der Beleg zeigt seine Seiten selbst, mit und ohne PDF-Anzeige des Browsers gleich; „Öffnen“ steht in seiner Leiste
      const vorschau = beleg ? seite.getByRole("region", { name: "Beleg" }) : seite.getByRole("region", { name: "PDF" });
      const oeffnen = beleg ? vorschau.getByRole("link", { name: "Öffnen" }) : vorschau.getByRole("link", { name: "PDF öffnen" });
      await expect(oeffnen, url).toBeVisible();
      await expect(oeffnen).toHaveAttribute("href", pdf);
      await expect(oeffnen).toHaveAttribute("target", "_blank");
      // Herunterladen steht in beiden Fällen nur im Seitenkopf, bei Rechnung und Angebot als „PDF herunterladen“, beim Beleg als „Original herunterladen“
      await expect(vorschau.getByRole("link", { name: /herunterladen/ })).toHaveCount(0);
      // Beim Beleg im Menü `⋯` des Kopfs (#1975)
      if (beleg) await seite.locator(".page-head").getByRole("button", { name: "Weitere Aktionen" }).click();
      await expect(seite.locator(".page-head").locator(`a[href="${pdf}?download"]`)).toBeVisible();
      if (beleg) await seite.keyboard.press("Escape");
      if (beleg) {
        await expect(seite.locator("iframe")).toHaveCount(0);
        await expect(vorschau.getByRole("img", { name: "Seite 1" })).toBeVisible();
      } else if (anzeige) {
        await expect(vorschau.locator("iframe")).toHaveAttribute("src", `${pdf}#view=Fit`);
      } else {
        await expect(vorschau.locator("iframe")).toHaveCount(0);
        await expect(vorschau).toContainText("Dein Browser zeigt das PDF hier nicht an.");
      }
      if (beleg && anzeige) {
        // Die Leertaste lädt den Link im Menü wie Enter, das Menü schließt (#1975)
        await seite.locator(".page-head").getByRole("button", { name: "Weitere Aktionen" }).press("Enter");
        await expect(seite.getByRole("menuitem", { name: "Original herunterladen" })).toBeFocused();
        const download = seite.waitForEvent("download");
        await seite.keyboard.press(" ");
        await download;
        await expect(seite.getByRole("menu")).toHaveCount(0);
        // Am Handy öffnet „Beleg“ das Blatt von unten, auch bei einem PDF (#2155): ein Knopf, kein Link in einen eigenen Tab
        await seite.setViewportSize({ width: 375, height: 812 });
        await expect(seite.locator(".action-bar").getByRole("button", { name: "Beleg" })).toBeVisible();
        await expect(seite.locator(".action-bar").getByRole("link", { name: "Beleg" })).toHaveCount(0);
        await seite.setViewportSize({ width: 1280, height: 900 });
      }
    }
    if (!anzeige) expect(geladen).toEqual([]);
    await context.close();
  }
});

test("Vorschaufenster eines Stornos: keine Karte „Zahlungen“ mit dem Weg in den Bankabgleich, wie auf seiner Seite (#2253)", async () => {
  await rechnungFestschreiben(page, {
    customer: "Nordwerk Software GmbH · Hamburg",
    date: currentDay(),
    lines: [["Beratung für das Vorschaufenster", "1", "100,00"]],
    gross: "119,00",
  });
  await page.getByRole("button", { name: "Stornieren", exact: true }).click();
  await bestaetigen(page, "Stornieren");
  const titel = page.getByRole("heading", { level: 1, name: /^Stornorechnung/ });
  await expect(titel).toBeVisible();
  const nummer = (await titel.textContent())!.trim().split(" ")[1]!;
  await expect(page.getByRole("region", { name: "Zahlungen" })).toHaveCount(0);

  await go("/rechnungen");
  await page.getByRole("button", { name: `Vorschau von Nordwerk Software GmbH, ${nummer}` }).click();
  const fenster = page.getByRole("dialog");
  // Erst wenn der Steuersatz da ist, sind die Angaben geladen
  await expect(fenster.getByRole("region", { name: "Rechnungsdaten" })).toContainText("19 %");
  await expect(fenster.getByRole("region", { name: "Zahlungen" })).toHaveCount(0);
  await page.keyboard.press("Escape");
});

/** Der Abschnitt zum Aufklappen, nicht sein Inhalt */
const abschnittKopf = (name: string) => page.getByRole("region", { name, exact: true }).locator(":scope > details");
const abschnittOffen = (name: string, offen: boolean) => expect(abschnittKopf(name)).toHaveJSProperty("open", offen);
/** Zuklappen per Klick auf die Zeile, wie die Nutzerin es tut */
const zuklappen = async (name: string) => {
  await abschnittKopf(name).locator(":scope > summary").click();
  await abschnittOffen(name, false);
};

/** Die eingeklappten Abschnitte unter den Positionen (#355) */
const RECHNUNG_ABSCHNITTE = ["Zahlung", "Steuer und Währung", "Bestellung und Lieferung", "Rechnungsart, E-Rechnung und Sprache"];
const ANGEBOT_ABSCHNITTE = ["Steuer und Währung", "Bestellung und Lieferung", "Sprache"];

async function einePositionAusfuellen() {
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Beratung Editorabschnitte");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100,00");
}

async function entwurfLoeschen() {
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/(rechnungen|angebote)(?:\?.*)?$/);
}

test("Rechnungseditor: was eine Vorgabe hat, steht eingeklappt unter den Positionen, die Überschriften nennen das Gesetzte (#2457, #355)", async () => {
  await go("/rechnungen/neu");
  // Alle Abschnitte starten zu; die Überschrift nennt die Vorgaben, Teile mit Komma getrennt
  for (const name of RECHNUNG_ABSCHNITTE) await abschnittOffen(name, false);
  await expect(editorAbschnittKopf(page, "Zahlung")).toContainText(/Überweisung, \d+ Tage, fällig \d{2}\.\d{2}\.\d{4}/);
  await expect(editorAbschnittKopf(page, "Steuer und Währung")).toContainText("Inland: Regulär (19 %, 7 % oder 0 %)");
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Rechnung, ZUGFeRD, Deutsch");
  await expect(editorAbschnittKopf(page, "Bestellung und Lieferung").locator(".form-section-kurz")).toHaveCount(0);
  // Oben steht, was jeder Beleg braucht, auch der Leistungszeitraum; Netto oder Brutto im Kopf der Positionen
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toBeVisible();
  for (const feld of ["Rechnungsdatum", "Leistung von", "Leistung bis"]) {
    await expect(page.getByLabel(feld, { exact: true }), feld).toBeVisible();
  }
  await expect(page.getByRole("group", { name: "Preise der Positionen" })).toBeVisible();
  // Zu steht, was eine Vorgabe hat oder die wenigsten brauchen
  for (const feld of [
    "Zahlungsziel in Tagen",
    "Zahlungsart",
    "Umsatzsteuer",
    "Währung",
    "Bestellnummer (optional)",
    "Eigene Auftragsnummer (optional)",
    "Lieferscheinnummer (optional)",
    "Rechnungsart",
    "E-Rechnungsformat",
    "Sprache",
  ]) {
    await expect(page.getByLabel(feld, { exact: true }), feld).toBeHidden();
  }

  // Erst Kunde und Position: Die Wahl des Kunden setzt Sprache und Zahlungsziel aus dem Kontakt
  await einePositionAusfuellen();
  // Gesetztes steht in der Überschrift, auch zugeklappt
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await page.getByLabel("Bestellnummer (optional)", { exact: true }).fill("4500-2457");
  await expect(editorAbschnittKopf(page, "Bestellung und Lieferung")).toContainText("Bestellnr. 4500-2457");
  await zuklappen("Bestellung und Lieferung");
  await expect(editorAbschnittKopf(page, "Bestellung und Lieferung")).toContainText("Bestellnr. 4500-2457");
  await editorAbschnittOeffnen(page, "Zahlung");
  await page.getByLabel("Zahlungsziel in Tagen", { exact: true }).fill("30");
  await expect(editorAbschnittKopf(page, "Zahlung").locator(".form-section-kurz")).toHaveText(/^Überweisung, 30 Tage, fällig \d{2}\.\d{2}\.\d{4}$/);
  await zuklappen("Zahlung");
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Sprache", { exact: true }), "Englisch");
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Rechnung, ZUGFeRD, Englisch");
  await zuklappen("Rechnungsart, E-Rechnung und Sprache");

  // Zugeklappt Gesetztes geht beim Speichern mit; danach stehen die Abschnitte wieder zu, die Überschrift nennt es
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await go(page.url());
  for (const name of RECHNUNG_ABSCHNITTE) await abschnittOffen(name, false);
  await expect(editorAbschnittKopf(page, "Bestellung und Lieferung")).toContainText("Bestellnr. 4500-2457");
  await expect(editorAbschnittKopf(page, "Zahlung")).toContainText("Überweisung, 30 Tage");
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Rechnung, ZUGFeRD, Englisch");
  await expect((await editorAbschnittOeffnen(page, "Bestellung und Lieferung")).getByLabel("Bestellnummer (optional)", { exact: true })).toHaveValue(
    "4500-2457",
  );
  await expect((await editorAbschnittOeffnen(page, "Zahlung")).getByLabel("Zahlungsziel in Tagen", { exact: true })).toHaveValue("30");
  await entwurfLoeschen();
});

test("Aufgeklappte Abschnitte im Editor: unter den Positionen je eine Zeile über die Karte, auch Zahlungsplan und Anhänge (#2457, #355)", async () => {
  // Die Anhänge gibt es erst am gespeicherten Entwurf
  await go("/angebote/neu");
  const vorher = page.viewportSize()!;
  // Messwerte in px: Abstand zwischen der Unterkante der Überschriftenzeile und dem ersten Element des Inhalts, die Auskunft von
  // der Überschrift, die Breite der Zeile gegen die der Karte
  const messen = (name: string) =>
    abschnittKopf(name).evaluate((details) => {
      const links = (element: Element) => element.getBoundingClientRect().left;
      const mitte = (element: Element) => (element.getBoundingClientRect().top + element.getBoundingClientRect().bottom) / 2;
      const zeile = details.querySelector(":scope > summary")!;
      const karte = details.closest(".card")!;
      const ueberschrift = zeile.querySelector(":scope > :is(h2, h3)")!;
      const auskunft = zeile.querySelector(":scope > .form-section-kurz");
      const erstes = details.querySelector(".form-section-inhalt")!.firstElementChild!;
      return {
        abstand: erstes.getBoundingClientRect().top - zeile.getBoundingClientRect().bottom,
        auskunft: auskunft ? links(auskunft) + parseFloat(getComputedStyle(auskunft).paddingLeft) - links(ueberschrift) : null,
        auskunftVersatz: auskunft ? mitte(auskunft) - mitte(ueberschrift) : null,
        zeileBreite: zeile.getBoundingClientRect().width,
        karteInnen: karte.clientWidth,
      };
    });
  const pruefen = async (namen: string[]) => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 375, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      const spalten = new Set<number>();
      for (const name of namen) {
        await editorAbschnittOeffnen(page, name);
        const wo = `${name} bei ${viewport.width} px`;
        const m = await messen(name);
        expect(m.abstand, `${wo}: Inhalt unter der Zeile`).toBeGreaterThanOrEqual(0);
        // In der Karte unter den Positionen ist jeder Abschnitt eine Zeile über die ganze Karte, Zahlungsplan und Anhänge auch (#355);
        // breit steht die Auskunft in derselben Zeile hinter dem Titel fester Breite, bei allen Abschnitten an derselben Stelle (DESIGN.md)
        expect(Math.abs(m.zeileBreite - m.karteInnen), `${wo}: Zeile über die ganze Karte`).toBeLessThanOrEqual(1);
        if (viewport.width === 1440 && m.auskunft !== null) {
          expect(Math.abs(m.auskunftVersatz!), `${wo}: Auskunft in der Zeile des Titels`).toBeLessThanOrEqual(2);
          expect(m.auskunft, `${wo}: Auskunft hinter dem Titel`).toBeGreaterThanOrEqual(184);
          spalten.add(Math.round(m.auskunft));
        }
      }
      expect(spalten.size, `Auskunft bei ${viewport.width} px in einer Spalte`).toBeLessThanOrEqual(1);
    }
  };
  try {
    const plan = await editorAbschnittOeffnen(page, "Zahlungsplan");
    await pickAndClear(plan.getByLabel("Vorlage übernehmen", { exact: true }), "30/40/30");
    await pruefen([...ANGEBOT_ABSCHNITTE, "Zahlungsplan"]);
    await page.setViewportSize(vorher);
    await einePositionAusfuellen();
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
    await warteAufSeite(page);
    await pruefen([...ANGEBOT_ABSCHNITTE, "Zahlungsplan", "Anhänge"]);
    await page.setViewportSize(vorher);
    await entwurfLoeschen();
    // Die Rechnung hat dazu „Zahlung“ und „Rechnungsart, E-Rechnung und Sprache“
    await go("/rechnungen/neu");
    await pruefen(RECHNUNG_ABSCHNITTE);
  } finally {
    await page.setViewportSize(vorher);
  }
});

test("Rechnungseditor: Leistungszeitraum steht oben, auch als Pflicht bei einer Teilleistung, und klappt nichts auf (#2457, #355)", async () => {
  await go("/rechnungen/neu");
  const von = page.getByLabel("Leistung von", { exact: true });
  const bis = page.getByLabel("Leistung bis", { exact: true });
  await expect(von).toBeVisible();
  await expect(bis).toBeVisible();
  await expect(von).not.toHaveAttribute("required");

  // Abschlagsrechnung mit Teilleistung: „Leistung von“ wird Pflicht und steht schon oben
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Rechnungsart", { exact: true }), "Abschlagsrechnung");
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Abschlagsrechnung, ZUGFeRD, Deutsch");
  await page.getByRole("checkbox", { name: "Teilleistung bereits erbracht" }).check();
  await expect(von).toHaveAttribute("required");
  // Die Wahl der Nutzerin gilt: Zugeklappt bleibt zu, die Leistung bleibt sichtbar
  await zuklappen("Rechnungsart, E-Rechnung und Sprache");
  await expect(von).toBeVisible();
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Abschlagsrechnung");

  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Rechnungsart", { exact: true }), "Rechnung");
  await expect(von).not.toHaveAttribute("required");
  await zuklappen("Rechnungsart, E-Rechnung und Sprache");
  await von.fill(day(-5));
  await bis.fill(day(-2));
  await einePositionAusfuellen();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await go(page.url());
  // Ein gespeicherter Leistungszeitraum steht oben; kein Abschnitt klappt deswegen auf
  await expect(von).toBeVisible();
  await expect(von).toHaveValue(day(-5).split("-").reverse().join("."));
  await expect(bis).toHaveValue(day(-2).split("-").reverse().join("."));
  for (const name of RECHNUNG_ABSCHNITTE) await abschnittOffen(name, false);
  await entwurfLoeschen();
});

test("Rechnungseditor: Kunde und Datum stehen nebeneinander, im schmalen Fenster untereinander (#355, #2991)", async () => {
  const vorher = page.viewportSize()!;
  const kopf = page.getByRole("region", { name: "Rechnungsdaten", exact: true });
  const raster = kopf.locator(".editor-kopf-grid");
  const kunde = kopf.getByRole("combobox", { name: "Kunde", exact: true });
  const datum = kopf.getByLabel("Rechnungsdatum", { exact: true });
  // Abstand der Oberkanten: 0 in einer Reihe, sonst steht das Datum unter dem Kunden
  const versatz = async () => Math.round((await datum.boundingBox())!.y - (await kunde.boundingBox())!.y);
  try {
    // Auch mit angehefteter Vorschau ist die Karte über 520 px breit (vorschauAnheften in daten.ts)
    await go("/rechnungen/neu");
    await expect(raster).toHaveAttribute("data-breite", "breit");
    await expect.poll(versatz).toBe(0);
    await page.setViewportSize({ width: 375, height: 800 });
    await expect(raster).toHaveAttribute("data-breite", "schmal");
    await expect.poll(versatz).toBeGreaterThan(0);
  } finally {
    await page.setViewportSize(vorher);
  }
});

test("Rechnungseditor: Kunde und Datum stehen schon vor der Hydrierung richtig, am Handy untereinander (#2991)", async ({ browser }) => {
  // Ohne JavaScript zeigt die Seite das HTML vom Server, also den Stand vor der ersten Messung der Kopfkarte
  const storageState = await page.context().storageState();
  for (const [width, nebeneinander] of [
    [375, false],
    [1440, true],
  ] as const) {
    const context = await browser.newContext({ storageState, javaScriptEnabled: false, viewport: { width, height: 800 } });
    try {
      const seite = await context.newPage();
      await seite.goto("/rechnungen/neu");
      const kopf = seite.getByRole("region", { name: "Rechnungsdaten", exact: true });
      const kunde = kopf.getByRole("combobox", { name: "Kunde", exact: true });
      const datum = kopf.getByLabel("Rechnungsdatum", { exact: true });
      await expect(kunde).toBeVisible();
      const versatz = Math.round((await datum.boundingBox())!.y - (await kunde.boundingBox())!.y);
      expect(versatz === 0, `${width} px, Versatz ${versatz}`).toBe(nebeneinander);
    } finally {
      await context.close();
    }
  }
});

test("Angebotseditor: Abschnitte und Zahlungsplan stehen zu, der Gesamtrabatt in den Summen, die Überschrift nennt das Gesetzte (#2457, #355)", async () => {
  await go("/angebote/neu");
  for (const name of [...ANGEBOT_ABSCHNITTE, "Zahlungsplan"]) await abschnittOffen(name, false);
  await expect(editorAbschnittKopf(page, "Sprache")).toContainText("Deutsch");
  await expect(editorAbschnittKopf(page, "Steuer und Währung")).toContainText("Inland: Regulär (19 %, 7 % oder 0 %)");
  // Ein Angebot hat weder E-Rechnungsformat noch Rechnungsart; EUR als Vorgabe steht nicht in der Überschrift
  for (const name of ANGEBOT_ABSCHNITTE) await expect(editorAbschnittKopf(page, name)).not.toContainText(/EUR|ZUGFeRD|Rechnung/);
  await expect(page.getByRole("region", { name: "Rechnungsart, E-Rechnung und Sprache" })).toHaveCount(0);
  // Der Gesamtrabatt ist erst ein Knopf unter den Positionen
  await expect(gesamtrabattFeld(page)).toHaveCount(0);
  const rabattKnopf = page.getByRole("button", { name: "Gesamtrabatt hinzufügen", exact: true });
  await expect(rabattKnopf).toBeVisible();
  // Anhänge gibt es erst am gespeicherten Entwurf
  await expect(page.getByRole("region", { name: "Anhänge" })).toHaveCount(0);

  await einePositionAusfuellen();
  // „Gesamtrabatt hinzufügen“ legt die Zeile in den Summen an und setzt den Fokus hinein; der Knopf verschwindet
  await rabattKnopf.click();
  await expect(gesamtrabattFeld(page)).toBeFocused();
  await expect(rabattKnopf).toHaveCount(0);
  await gesamtrabattFeld(page).fill("5 %");
  const summe = page.locator("table.summen-tabelle.editor-summe");
  await expect(summe.getByRole("row", { name: "Summe netto" })).toContainText("95,00 €");
  const plan = await editorAbschnittOeffnen(page, "Zahlungsplan");
  await pickAndClear(plan.getByLabel("Vorlage übernehmen", { exact: true }), "30/40/30");
  await expect(plan.locator(":scope > details > summary")).toContainText("3 Teile");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);

  // Ein gespeicherter Plan steht offen, der gespeicherte Rabatt in den Summen; was nur Vorgaben hat, bleibt zu
  await abschnittOffen("Zahlungsplan", true);
  await expect(gesamtrabattFeld(page)).toHaveValue("5 %");
  for (const name of ANGEBOT_ABSCHNITTE) await abschnittOffen(name, false);
  await abschnittOffen("Anhänge", false);
  await expect(abschnittKopf("Anhänge").locator(":scope > summary")).not.toContainText("Datei");
  await editorAbschnittOeffnen(page, "Anhänge");
  await page.getByLabel("PDF-Anhänge auswählen").setInputFiles([
    { name: "agb.pdf", mimeType: "application/pdf", buffer: attachmentPdf("AGB") },
    { name: "leistung.pdf", mimeType: "application/pdf", buffer: attachmentPdf("Leistung") },
  ]);
  await expect(abschnittKopf("Anhänge").locator(":scope > summary")).toContainText("2 Dateien");

  // Der Mülleimer entfernt den Gesamtrabatt, der Knopf steht wieder da
  await page.getByRole("button", { name: "Gesamtrabatt entfernen", exact: true }).click();
  await expect(gesamtrabattFeld(page)).toHaveCount(0);
  await expect(rabattKnopf).toBeVisible();
  await expect(summe.getByRole("row", { name: "Summe netto" })).toContainText("100,00 €");
  await entwurfLoeschen();
});

test("Rechnungseditor: ein Fehler im zugeklappten Abschnitt klappt ihn auf und setzt den Fokus, im Browser und vom Server (#2457, #355)", async () => {
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  await go("/rechnungen/neu");
  await einePositionAusfuellen();

  // Prüfung im Browser: Die Lieferanschrift „Nur für diesen Beleg“ ist unvollständig
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await page.getByLabel("Nur für diesen Beleg", { exact: true }).check();
  await zuklappen("Bestellung und Lieferung");
  await speichern.click();
  await abschnittOffen("Bestellung und Lieferung", true);
  await expect(page.getByLabel("Empfänger", { exact: true })).toBeFocused();
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
  await page.getByLabel("Wie Rechnungsanschrift", { exact: true }).check();
  await zuklappen("Bestellung und Lieferung");

  // Ebenso das Zahlungsziel außerhalb von 0 bis 120 Tagen
  await editorAbschnittOeffnen(page, "Zahlung");
  const zahlungsziel = page.getByLabel("Zahlungsziel in Tagen", { exact: true });
  await zahlungsziel.fill("121");
  await zuklappen("Zahlung");
  await speichern.click();
  await abschnittOffen("Zahlung", true);
  await expect(zahlungsziel).toBeFocused();
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
  await zahlungsziel.fill("14");
  await zuklappen("Zahlung");

  // Fehler vom Server: Der Browser prüft die Währung nicht, das Schema des Servers lehnt „US“ ab
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  const waehrung = page.getByLabel("Währung", { exact: true });
  await waehrung.fill("US");
  await zuklappen("Steuer und Währung");
  await speichern.click();
  await expect(page.getByText(/Währung als dreistelliger Code/).first()).toBeVisible();
  await abschnittOffen("Steuer und Währung", true);
  await expect(waehrung).toBeFocused();
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
  await waehrung.fill("EUR");
  await zuklappen("Steuer und Währung");

  // Leistung bis vor Leistung von lehnt erst der Server ab; die Felder stehen oben, kein Abschnitt klappt dafür auf
  await page.getByLabel("Leistung von", { exact: true }).fill(day(-2));
  await page.getByLabel("Leistung bis", { exact: true }).fill(day(-9));
  await speichern.click();
  await expect(page.getByText("Leistungszeitraum endet vor seinem Beginn").first()).toBeVisible();
  await expect(page.getByLabel("Leistung bis", { exact: true })).toBeFocused();
  for (const name of RECHNUNG_ABSCHNITTE) await abschnittOffen(name, false);
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
});

test("Angebotseditor: ein Fehler im Gesamtrabatt, im Zahlungsplan oder in einem zugeklappten Abschnitt setzt den Fokus dorthin (#2457, #355)", async () => {
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  await go("/angebote/neu");
  await einePositionAusfuellen();

  // Der Gesamtrabatt steht in den Summen und lässt sich nicht zuklappen: Der Fokus springt vom Knopf zurück ins Feld
  await gesamtrabattEintragen(page, "2000");
  await page.getByLabel("Menge Position 1").focus();
  await speichern.click();
  await expect(page.getByText("Der Gesamtrabatt ist höher als die Summe der Positionen")).toBeVisible();
  await expect(gesamtrabattFeld(page)).toBeFocused();
  await gesamtrabattFeld(page).fill("");

  const plan = await editorAbschnittOeffnen(page, "Zahlungsplan");
  await pickAndClear(plan.getByLabel("Vorlage übernehmen", { exact: true }), "30/40/30");
  await plan.getByLabel("Anteil Zahlung 1 in Prozent").fill("");
  await zuklappen("Zahlungsplan");
  await speichern.click();
  await abschnittOffen("Zahlungsplan", true);
  await expect(plan.getByText("Je Zeile einen Anteil angeben")).toBeVisible();
  await plan.getByLabel("Anteil Zahlung 1 in Prozent").fill("30");

  // Die Lieferanschrift steht im Angebot ebenso eingeklappt
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await page.getByLabel("Nur für diesen Beleg", { exact: true }).check();
  await zuklappen("Bestellung und Lieferung");
  await speichern.click();
  await abschnittOffen("Bestellung und Lieferung", true);
  await expect(page.getByLabel("Empfänger", { exact: true })).toBeFocused();
  await page.getByLabel("Wie Rechnungsanschrift", { exact: true }).check();

  // Leistung bis vor Leistung von meldet der Server; die Felder stehen oben, kein Abschnitt klappt dafür auf
  await zuklappen("Bestellung und Lieferung");
  await page.getByLabel("Leistung von", { exact: true }).fill(day(-2));
  await page.getByLabel("Leistung bis", { exact: true }).fill(day(-9));
  await speichern.click();
  await expect(page.getByText("Leistungszeitraum endet vor seinem Beginn").first()).toBeVisible();
  await expect(page.getByLabel("Leistung bis", { exact: true })).toBeFocused();
  for (const name of ANGEBOT_ABSCHNITTE) await abschnittOffen(name, false);
  await expect(page).toHaveURL(/\/angebote\/neu$/);
});

test("Auftragsbestätigungen: lange Wörter in Kunde und externer Referenz brechen in ihrer Zelle um (#3002)", async ({ request }) => {
  await go("/einstellungen?bereich=ki");
  const access = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  if (!(await access.isChecked())) {
    await access.click();
    await expect(access).toBeChecked();
  }
  const tokens = page.getByRole("region", { name: "API-Tokens" });
  const form = tokens.getByRole("form", { name: "Neues Token" });
  const rechte = form.getByRole("group", { name: "Rechte" });
  await form.getByLabel("Name").fill("AB anlegen Review");
  await rechte.getByRole("checkbox", { name: /haben:lesen/ }).uncheck();
  await rechte.getByRole("checkbox", { name: /auftragsbestaetigungen:anlegen$/ }).check();
  await rechte.getByRole("checkbox", { name: /kontakte:schreiben$/ }).check();
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const headers = { Authorization: `Bearer ${await tokens.getByLabel(/Token für „AB anlegen Review“/).inputValue()}` };
  // Ein Wort ohne Trennstelle, breiter als die Spalte Kunde bei 1025 px mit ausgeklappter Navigation
  const neu = await request.post("/api/v1/kontakte", { headers, data: { name: "Feinmechanikwerkstättengenossenschaft Nord" } });
  expect(neu.status(), await neu.text()).toBe(201);
  const kontakt = (await neu.json()) as { id: string };
  // Shopify Admin API: die ID einer Bestellung als GID, ohne Leerzeichen und ohne Bindestrich
  const referenz = "gid://shopify/Order/5432109876543";
  const antwort = await request.post("/api/v1/auftragsbestaetigungen", {
    headers,
    data: {
      externalSource: "shopify",
      externalId: referenz,
      contactId: kontakt.id,
      lines: [{ description: "Bausatz Alpha", quantity: 2000, unit: "Stk.", unitPrice: 2500, taxRate: 1900 }],
    },
  });
  expect(antwort.status(), await antwort.text()).toBe(201);
  try {
    // 1025: schmalste Breite ohne die zusammengerückten Spalten des Tablets, Navigation ausgeklappt
    for (const width of [1440, 1025, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await go("/auftragsbestaetigungen");
      const zelle = page.getByText(`shopify · ${referenz}`, { exact: true });
      await expect(zelle).toBeVisible();
      // Jede Zelle der Zeile hält ihren Text, statt in die nächste Spalte oder über die Karte zu laufen
      const zeile = page.getByRole("link").filter({ has: zelle });
      const zuBreit = await zeile.evaluate((e) => [...e.children].filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.textContent));
      expect(zuBreit, `Breite ${width}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Seite rollt bei ${width}`).toBe(true);
    }
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
  }
});

test("Ausgeblendete Lieferscheine nehmen die leere Karte am Angebot mit (#3002)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Review Bausatz");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("40");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const angebotUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("region", { name: /Antwort des Kunden/ })).toContainText("Offen", { timeout: 30_000 });
  await page.getByRole("button", { name: "Angenommen", exact: true }).click();
  await page.getByRole("link", { name: "Bestätigung festschreiben" }).click();
  await expect(page.getByText(/^Aus Angebot AN-/)).toBeVisible();
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await page.waitForURL(/\/auftragsbestaetigungen(?:\?|$)/);
  await gehe(page, angebotUrl);
  const karte = page.getByRole("region", { name: "Lieferscheine" });
  await expect(karte).toContainText("Noch kein Lieferschein");

  await gehe(page, "/einstellungen?bereich=bereiche");
  const haken = page.getByRole("region", { name: "Bereiche im Menü" }).getByRole("checkbox", { name: "Lieferscheine", exact: true });
  await haken.uncheck();
  await expect(page.getByText("Lieferscheine ist ausgeblendet.")).toBeVisible();
  try {
    await gehe(page, angebotUrl);
    await expect(page.getByRole("region", { name: "Auftragsbestätigungen zu diesem Angebot" })).toBeVisible();
    await expect(karte).toHaveCount(0);
  } finally {
    await gehe(page, "/einstellungen?bereich=bereiche");
    await haken.check();
    await expect(page.getByText("Lieferscheine steht wieder im Menü.")).toBeVisible();
  }
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
