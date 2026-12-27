import { expect, type Locator, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { day, firstLink } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { statusBleibtSichtbar } from "./kopfzeile.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, editorMenue, kundeWaehlen, neuenKontaktOeffnen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { editorAbschnittKopf, editorAbschnittOeffnen, gesamtrabattEintragen } from "./editor-abschnitte.ts";
import { abzugEinspielen } from "./abzug.ts";
import { pickAndClear } from "./pick-option.ts";
import { alleBezeichnungsfelder, bezeichnungFeld } from "./positionen.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";

/**
 * Abschnitt von rechnungen (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Angebote bis zur Auftragsbestätigung, Lieferscheine, Wahlpositionen und Zahlungsplan, Archivangebote, Revisionen
 * und Teilmengen.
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
  await page.getByLabel("Abweichende Lieferanschrift", { exact: true }).check();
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
  await expect(page.getByLabel("Abweichende Lieferanschrift", { exact: true })).toBeChecked();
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

  await expect(page.locator("a.table-row").filter({ hasText: /AN-\d{4}-001/ })).toContainText("Angenommen");

  // Zum angenommenen Angebot: Auftragsbestätigung als PDF; Lieferscheine entstehen an der festgeschriebenen Bestätigung (#2479)
  await page
    .locator("a.table-row")
    .filter({ hasText: /AN-\d{4}-001/ })
    .click();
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
  // Lieferstand je Position und für die ganze Bestätigung (#2712)
  const stand = page.locator(".title-with-status .status");
  const ersteZeile = page.getByRole("region", { name: "Lieferstand" }).getByRole("row").nth(1);
  await expect(stand).toHaveText("Nicht geliefert");
  await expect(ersteZeile.getByRole("cell")).toHaveText([/^16\s/, /^0\s/, /^16\s/]);
  await karte.getByRole("button", { name: "Lieferschein anlegen" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Lieferscheinentwurf" })).toBeVisible();
  // Vorgeschlagen ist die ganze offene Menge
  const menge = page.getByLabel("Diese Lieferung Position 1");
  await expect(menge).toHaveValue("16");
  // Ohne Änderung gibt es nichts zu speichern (DESIGN.md: Gesperrte Knöpfe), und Verlassen fragt nicht nach
  const speichern = page.getByRole("button", { name: "Entwurf speichern" });
  await expect(speichern).toBeDisabled();
  // Die Positionen bleiben in ihrer Karte, auch neben dem PDF am Desktop
  const tabelle = (await page.getByRole("list", { name: "Mengen je Position" }).boundingBox())!;
  const formular = (await page.getByRole("form", { name: "Lieferscheinentwurf" }).boundingBox())!;
  expect(tabelle.x + tabelle.width).toBeLessThanOrEqual(formular.x + formular.width);
  await menge.fill("10");
  // Beschreibung ergänzen wie in der Rechnung, wie über die REST-API (#2433): erst auf Klick, mehrzeilig, die Zeilen bleiben
  await page.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await page.getByLabel("Beschreibung zu Position 1 (optional)").fill("S/N 1001\nS/N 1002");
  // Abweichende Lieferanschrift; neben dem PDF bricht sie nach der Breite des Formulars um, der Ort bleibt bedienbar
  await page.getByLabel("Abweichende Lieferanschrift", { exact: true }).check();
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  await entwurf.getByLabel("Empfänger", { exact: true }).fill("Baustelle Nord");
  await entwurf.getByLabel("Straße und Hausnummer").fill("Feldweg 1");
  await entwurf.getByLabel("PLZ", { exact: true }).fill("24103");
  await entwurf.getByLabel("Ort", { exact: true }).fill("Kiel");
  expect((await entwurf.getByLabel("Ort", { exact: true }).boundingBox())!.width).toBeGreaterThan(120);
  // Mit ungespeicherten Änderungen fragt der Weg zur Bestätigung nach (#2550)
  await expect(speichern).toBeEnabled();
  await page.getByRole("link", { name: /^Auftragsbestätigung AB-/ }).click();
  const rueckfrage = page.getByRole("dialog", { name: "Ohne Speichern verlassen?" });
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(entwurf.getByLabel("Ort", { exact: true })).toHaveValue("Kiel");
  await speichern.click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await expect(speichern).toBeDisabled();
  // Der gesperrte Knopf kann den Fokus nicht zurücknehmen; er geht an den Titel
  await expect(page.getByRole("heading", { level: 1, name: "Lieferscheinentwurf" })).toBeFocused();
  // Eine geleerte Menge ist eine Änderung, auch wenn sie gespeichert wieder 0 wäre; zurückgetippt nicht mehr
  await menge.fill("");
  await expect(speichern).toBeEnabled();
  await menge.fill("10");
  await expect(speichern).toBeDisabled();
  // Gespeichert fragt der Weg zur Bestätigung nicht mehr
  const lieferschein = new URL(page.url()).pathname;
  await page.getByRole("link", { name: /^Auftragsbestätigung AB-/ }).click();
  await page.waitForURL(new RegExp(`${bestaetigung}$`));
  await expect(rueckfrage).toBeHidden();
  await gehe(page, lieferschein);
  await expect(page.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("S/N 1001\nS/N 1002");
  await expect(entwurf.getByLabel("Ort", { exact: true })).toHaveValue("Kiel");
  // Ein zweiter Tab speichert eine andere Menge: Festschreiben im ersten überschreibt sie nicht, der Entwurf bleibt
  const zweiter = await page.context().newPage();
  await gehe(zweiter, new URL(page.url()).pathname);
  await zweiter.getByLabel("Diese Lieferung Position 1").fill("9");
  await zweiter.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(zweiter.getByText("Entwurf gespeichert.")).toBeVisible();
  await zweiter.close();
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/zwischenzeitlich geändert/)).toBeVisible();
  await gehe(page, new URL(page.url()).pathname);
  await expect(menge).toHaveValue("9");
  // Auf dem aktuellen Stand speichert Festschreiben die ungespeicherte Menge mit
  await menge.fill("10");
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
  await expect(stand).toHaveText("Teilgeliefert");
  await expect(ersteZeile.getByRole("cell")).toHaveText([/^16\s/, /^10\s/, /^6\s/]);
  await go("/auftragsbestaetigungen");
  await expect(page.getByRole("link", { name: /^AB-\d{4}-001(?!\d)/ })).toContainText("Teilgeliefert");
  await gehe(page, bestaetigung);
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
  // Löschen verlässt den geänderten Entwurf ohne Rückfrage
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(new RegExp(`${bestaetigung}$`));
  await expect(rueckfrage).toBeHidden();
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
  // Storniert und ersetzt zählt nicht (#2712)
  await expect(stand).toHaveText("Nicht geliefert");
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
  const zeilen = liste.locator("a.table-row");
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
  await expect(lieferscheine).toHaveAccessibleDescription("Blendet auch Knopf und leere Karte an Angebot, Auftragsbestätigung und Rechnung aus");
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
  // In der Liste bleibt der Stand nur, wo schon geliefert ist (#2712)
  await expect(page.getByRole("link", { name: /^AB-\d{4}-002(?!\d)/ })).not.toContainText("geliefert");
  await page.getByRole("link", { name: /^AB-\d{4}-002(?!\d)/ }).click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: /^Auftragsbestätigung AB-\d{4}-002$/ })).toBeVisible();
  await expect(karte).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Lieferstand" })).toHaveCount(0);
  await gehe(page, "/einstellungen?bereich=bereiche");
  await lieferscheine.check();
  await expect(page.getByText("Lieferscheine steht wieder im Menü.")).toBeVisible();
});

test("Freier Lieferschein ohne Auftragsbestätigung: eingetippter Empfänger oder Kunde, Positionen frei (#390)", async () => {
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  // Die Vorschau setzt das Blatt erst mit Empfänger (#3119)
  await page.locator(".page-head").getByRole("button", { name: "Vorschau", exact: true }).click();
  await expect(page.getByText("Das Blatt erscheint, sobald ein Empfänger gewählt ist.").filter({ visible: true }).first()).toBeVisible();
  if (await page.getByRole("dialog").isVisible()) await page.keyboard.press("Escape");
  // Ohne Kunden kein Festschreiben; die Rückfrage öffnet sich nicht
  await expect(page.getByRole("button", { name: "Entwurf speichern" })).toBeDisabled();
  await bezeichnungUndMenge(entwurf, "Messgerät MX-200 (Leihgerät)", "1");
  await expect(page.getByRole("button", { name: "Entwurf speichern" })).toBeEnabled();
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await expect(entwurf.getByText("Wähle den Kunden, an den geliefert wird.")).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();

  await entwurf.getByRole("radio", { name: "Empfänger ohne Kontakt" }).check();
  await entwurf.getByLabel("Empfänger", { exact: true }).fill("Messebau Nord GmbH");
  await entwurf.getByLabel("Straße und Hausnummer").fill("Messegelände, Halle 4");
  await entwurf.getByLabel("PLZ", { exact: true }).fill("30521");
  await entwurf.getByLabel("Ort", { exact: true }).fill("Hannover");
  await entwurf.getByRole("button", { name: "Beschreibung ergänzen zu Position 1" }).click();
  await entwurf.getByLabel("Beschreibung zu Position 1 (optional)").fill("Seriennummer 4711\nRückgabe bis Monatsende");
  // Fußtext wie in Rechnung und Auftragsbestätigung (#3119); ohne Standard-Textbaustein erst hinter dem leisen Knopf
  const fusstext = entwurf.getByLabel("Fußtext unter den Positionen");
  if (!(await fusstext.isVisible())) await entwurf.getByRole("button", { name: "Fußtext hinzufügen" }).click();
  await fusstext.fill("Bitte nach dem Test zurücksenden.");
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await gehe(page, new URL(page.url()).pathname);
  await expect(entwurf.getByLabel("Ort", { exact: true })).toHaveValue("Hannover");
  await expect(entwurf.getByLabel("Beschreibung zu Position 1 (optional)")).toHaveValue("Seriennummer 4711\nRückgabe bis Monatsende");
  await expect(fusstext).toHaveValue("Bitte nach dem Test zurücksenden.");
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
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/lieferscheine$/);
});

test("Freier Lieferschein: gespeicherte Lieferanschrift bleibt, wenn der Kunde kein Kunde mehr oder archiviert ist; Fokus bei „Position hinzufügen“ (#390, #913)", async () => {
  /** Ändert den Kontakt von außen, wie es die Kontaktseite tut */
  const kontaktAendern = async (aenderung: "rolle" | "archiv") => {
    const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
    try {
      await sql.begin(async (tx) => {
        await tx`select set_config('haben.actor', 'e2e', true)`;
        if (aenderung === "rolle") await tx`update contacts set is_customer = false, is_supplier = true where name = 'Bodenseewerft Bregenz GmbH'`;
        else await tx`update contacts set archived_at = now() where name = 'Bodenseewerft Bregenz GmbH'`;
      });
    } finally {
      await sql.end();
    }
  };
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`insert into contacts (name, strasse, plz, ort, land, is_customer, is_supplier, lieferanschriften) values
        ('Bodenseewerft Bregenz GmbH', 'Seestraße 1', '6900', 'Bregenz', 'AT', true, false,
         ${sql.json([{ name: "Bodenseewerft Halle 2", strasse: "Hafenweg 4", plz: "6900", ort: "Bregenz", land: "AT", vorgabe: true }])})`;
    });
  } finally {
    await sql.end();
  }
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  await kundeWaehlen(page, "Bodenseewerft Bregenz GmbH · Bregenz");
  await bezeichnungUndMenge(entwurf, "Rettungsinsel (Leihe)", "1");
  // „Position hinzufügen“ behält den Fokus, die neue Position bekommt ihre Linie (docs/barrierefreiheit.md)
  await entwurf.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await expect(entwurf.getByRole("button", { name: "Position hinzufügen", exact: true })).toBeFocused();
  await entwurf.getByRole("combobox", { name: "Bezeichnung Position 2" }).fill("Schwimmwesten");
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();

  // Kunde und Lieferanschrift in Österreich: kein Hinweis auf ein anderes Land
  const anderesLand = entwurf.getByText(/der Kunde sitzt in/);
  await expect(anderesLand).toHaveCount(0);
  // Nimmt die Kontaktseite die Kundenrolle weg oder archiviert ihn, fehlt er in der Auswahl; Lieferanschrift und Land bleiben
  for (const aenderung of ["rolle", "archiv"] as const) {
    await kontaktAendern(aenderung);
    await gehe(page, new URL(page.url()).pathname);
    await expect(entwurf.getByLabel("Gespeicherte Anschrift", { exact: true })).toBeChecked();
    await expect(entwurf.getByRole("combobox", { name: "Gespeicherte Lieferanschrift" })).toHaveText(/Bodenseewerft Halle 2/);
    await expect(anderesLand).toHaveCount(0);
  }
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/lieferscheine$/);
});

test("Freier Lieferschein: mit {KUNDENNR} im Nummernformat nur an Kunden aus den Kontakten (#390)", async () => {
  /** Setzt das Nummernformat und gibt das bisherige zurück */
  const format = async (wert: string) => {
    const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
    try {
      return await sql.begin(async (tx) => {
        await tx`select set_config('haben.actor', 'e2e', true)`;
        const [alt] = await tx<{ format: string }[]>`select delivery_note_number_format as format from company where id = 1`;
        await tx`update company set delivery_note_number_format = ${wert} where id = 1`;
        return alt!.format;
      });
    } finally {
      await sql.end();
    }
  };
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  const ohneKontakt = entwurf.getByRole("radio", { name: "Empfänger ohne Kontakt" });
  const kunde = entwurf.getByRole("radio", { name: "Kunde aus den Kontakten" });
  const loeschen = async () => {
    await editorMenue(page, "Entwurf löschen");
    await bestaetigen(page, "Entwurf löschen");
    await page.waitForURL(/\/lieferscheine$/);
  };
  // Ein Entwurf an einen Empfänger ohne Kontakt, gespeichert, bevor {KUNDENNR} ins Nummernformat kam
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await ohneKontakt.check();
  await entwurf.getByLabel("Empfänger", { exact: true }).fill("Messebau Nord GmbH");
  await entwurf.getByLabel("Straße und Hausnummer").fill("Messegelände, Halle 4");
  await entwurf.getByLabel("PLZ", { exact: true }).fill("30521");
  await entwurf.getByLabel("Ort", { exact: true }).fill("Hannover");
  await bezeichnungUndMenge(entwurf, "Messestand", "1");
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  const alterEntwurf = new URL(page.url()).pathname;
  const bisher = await format("LS-{KUNDENNR}-{JJJJ}-{NNN}");
  try {
    // Gesperrt mit Grund daneben (DESIGN.md, Felder): Ohne Kundennummer ließe er sich nicht festschreiben
    const grund = "Das Nummernformat braucht eine Kundennummer. Leg den Empfänger als Kontakt an.";
    // Die gespeicherte Wahl bleibt sichtbar gewählt und nicht gesperrt; der Grund steht trotzdem da (DESIGN.md, Felder)
    await gehe(page, alterEntwurf);
    await expect(ohneKontakt).toBeChecked();
    await expect(ohneKontakt).toBeEnabled();
    await expect(entwurf.getByText(grund)).toBeVisible();
    // Festschreiben fragt nicht erst nach: Die Meldung steht an der Auswahl, der Fokus auf dem Kunden
    await page.getByRole("button", { name: "Festschreiben" }).click();
    await expect(entwurf.getByText("Wähle einen Kunden aus den Kontakten.")).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(kunde).toBeFocused();
    await loeschen();

    await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
    await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
    await expect(ohneKontakt).toBeDisabled();
    await expect(ohneKontakt).toHaveAccessibleDescription(grund);
    await expect(entwurf.getByText(grund)).toBeVisible();
    await expect(entwurf.getByRole("link", { name: "Nummernformat" })).toHaveAttribute("href", "/einstellungen?bereich=rechnungen");
    await expect(kunde).toBeChecked();
    await ohneAxeVerstoesse(page, [new URL(page.url()).pathname]);
    await loeschen();
  } finally {
    await format(bisher);
  }
});

test("Freier Lieferschein: eine leere Position gegen eine andere leere getauscht ist keine Änderung (#3119)", async () => {
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  const speichern = page.getByRole("button", { name: "Entwurf speichern" });
  await entwurf.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await expect(speichern).toBeEnabled();
  await entwurf.getByRole("button", { name: "Position 1 entfernen" }).click();
  await expect(speichern).toBeDisabled();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/lieferscheine$/);
});

test("Lieferschein: nach gescheitertem Festschreiben zeigt der Entwurf beim Wiederkommen den gespeicherten Stand (Review #3220)", async () => {
  await go("/auftragsbestaetigungen");
  await page.getByRole("link", { name: /^AB-\d{4}-002(?!\d)/ }).click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  await page.getByRole("region", { name: "Lieferscheine" }).getByRole("button", { name: "Lieferschein anlegen" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const pfad = new URL(page.url()).pathname;
  const mengen = page.getByLabel(/^Diese Lieferung Position/);
  await expect(mengen.first()).toBeVisible();
  for (const menge of await mengen.all()) await menge.fill("0");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText("Mindestens eine Position mit Menge eintragen.")).toBeVisible();
  await page.getByRole("link", { name: /^Auftragsbestätigung AB-/ }).click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.goBack();
  await page.waitForURL(new RegExp(`${pfad}$`));
  await expect(mengen.first()).toHaveValue("0");
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
});

test("Lieferschein: bricht die Verbindung nach dem Speichern ab, bleiben Formular und Meldung stehen (Review #3220)", async () => {
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  await entwurf.getByRole("radio", { name: "Empfänger ohne Kontakt" }).check();
  await entwurf.getByLabel("Empfänger", { exact: true }).fill("Werft");
  await entwurf.getByLabel("Straße und Hausnummer").fill("Kai 1");
  await entwurf.getByLabel("PLZ", { exact: true }).fill("24103");
  await entwurf.getByLabel("Ort", { exact: true }).fill("Kiel");
  await mitServerAufrufen(page, () => bezeichnungUndMenge(entwurf, "Boje", "2"));
  await expect(page.getByLabel("Vorschau des Lieferscheins").filter({ visible: true }).first()).toContainText("Boje");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  // Nur das Speichern kommt durch, danach ist die Verbindung weg
  let getrennt = false;
  await page.route("**/_serverFn/**", async (route) => {
    if (getrennt || !(route.request().postData() ?? "").includes("Boje")) return route.abort();
    const antwort = await route.fetch();
    getrennt = true;
    await route.fulfill({ response: antwort });
  });
  await bestaetigen(page, "Festschreiben");
  await expect(page.locator(".banner-danger")).toBeVisible();
  await expect(entwurf).toBeVisible();
  await page.unroute("**/_serverFn/**");
  await gehe(page, new URL(page.url()).pathname);
  await expect(entwurf.getByRole("combobox", { name: "Bezeichnung Position 1" })).toHaveValue("Boje");
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/lieferscheine$/);
});

test("Freier Lieferschein: Positionen mit Griff und Tastatur verschieben, Überschrift bleibt (#3119)", async () => {
  await go("/lieferscheine");
  await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
  await entwurf.getByRole("radio", { name: "Empfänger ohne Kontakt" }).check();
  await entwurf.getByLabel("Empfänger", { exact: true }).fill("Segelschule Kiel");
  await entwurf.getByLabel("Straße und Hausnummer").fill("Hafenweg 2");
  await entwurf.getByLabel("PLZ", { exact: true }).fill("24103");
  await entwurf.getByLabel("Ort", { exact: true }).fill("Kiel");
  await bezeichnungUndMenge(entwurf, "Rettungsinsel", "1");
  await entwurf.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await entwurf.getByRole("combobox", { name: "Bezeichnung Position 2" }).fill("Schwimmwesten");
  const reihenfolge = () =>
    entwurf.locator("[data-line-key] input[aria-label^='Bezeichnung Position']").evaluateAll((felder) => felder.map((f) => (f as HTMLInputElement).value));
  expect(await reihenfolge()).toEqual(["Rettungsinsel", "Schwimmwesten"]);

  // Vorschau wie in der Rechnung: das Blatt aus dem ungespeicherten Formular, angeheftet oder als Überblendung
  await page.locator(".page-head").getByRole("button", { name: "Vorschau", exact: true }).click();
  const blatt = page.getByLabel("Vorschau des Lieferscheins").filter({ visible: true }).first();
  await expect(blatt).toContainText("Segelschule Kiel", { timeout: 30_000 });
  await expect(blatt).toContainText("Schwimmwesten");
  if (await page.getByRole("dialog").isVisible()) await page.keyboard.press("Escape");

  // Ohne Maus: Enter am Griff öffnet „Nach oben“/„Nach unten“, der Fokus bleibt danach am Griff (DESIGN.md, Griff zum Verschieben)
  const griff = entwurf.getByRole("button", { name: "Position 2 verschieben" });
  await griff.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Nach oben" })).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await reihenfolge()).toEqual(["Schwimmwesten", "Rettungsinsel"]);
  await expect(entwurf.getByRole("button", { name: "Position 1 verschieben" })).toBeFocused();

  // Eine Überschrift über der ersten Position wandert mit ihr und bleibt nach dem Speichern
  await entwurf.getByRole("button", { name: "Mehr zu Position 1" }).click();
  await page.getByRole("menuitem", { name: "Überschrift darüber einfügen" }).click();
  await entwurf.getByRole("textbox", { name: /Überschrift/ }).fill("Ausrüstung");
  // Ebenso eine Textzeile darunter (#1210)
  await entwurf.getByRole("button", { name: "Mehr zu Position 1" }).click();
  await page.getByRole("menuitem", { name: "Textzeile darunter einfügen" }).click();
  const textzeile = entwurf.getByRole("textbox", { name: "Textzeile nach Position 1", exact: true });
  await textzeile.fill("Größen nach Absprache");
  await page.getByRole("button", { name: "Entwurf speichern" }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await gehe(page, new URL(page.url()).pathname);
  expect(await reihenfolge()).toEqual(["Schwimmwesten", "Rettungsinsel"]);
  await expect(entwurf.getByRole("textbox", { name: /Überschrift/ })).toHaveValue("Ausrüstung");
  await expect(textzeile).toHaveValue("Größen nach Absprache");
  await ohneAxeVerstoesse(page, [new URL(page.url()).pathname]);
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/lieferscheine$/);
});

async function bezeichnungUndMenge(entwurf: Locator, bezeichnung: string, menge: string) {
  // Eine Position: ohne zweite fehlt ihr Mülleimer (DESIGN.md, Gesperrte Knöpfe)
  await expect(entwurf.getByRole("button", { name: "Position 1 entfernen" })).toHaveCount(0);
  await entwurf.getByRole("combobox", { name: "Bezeichnung Position 1" }).fill(bezeichnung);
  await entwurf.getByLabel("Menge Position 1", { exact: true }).fill(menge);
}

test("Rechnung zur Auftragsbestätigung: übernimmt das noch nicht Berechnete, danach bleibt nichts offen (#2828)", async () => {
  await go("/auftragsbestaetigungen");
  await page.getByRole("link", { name: /^AB-\d{4}-002(?!\d)/ }).click();
  await page.waitForURL(/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  const bestaetigung = new URL(page.url()).pathname;
  const karte = page.getByRole("region", { name: "Rechnungen" });
  await expect(karte).toContainText("Noch keine Rechnung");
  await karte.getByRole("button", { name: "Rechnung erstellen" }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  const entwurf = new URL(page.url()).pathname;
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Bausatz Beta");
  await expect(page.getByLabel("Menge Position 1")).toHaveValue("1");
  // Speichern im Editor behält den Bezug zur Bestätigung; mehr als bestätigt ist ein Hinweis, keine Sperre
  const rahmen = page.getByText(/wären 2\s\S+ berechnet \(bestätigt: 1\s\S+\)\./);
  await expect(rahmen).toHaveCount(0);
  await page.getByLabel("Menge Position 1").fill("2");
  await expect(rahmen).toBeVisible();
  await expect(page.getByLabel("Menge Position 1")).toHaveAccessibleDescription(/bestätigt: 1\s\S+\)/);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await gehe(page, bestaetigung);
  await expect(karte.getByRole("link", { name: "Rechnungsentwurf" })).toHaveCount(1);
  await expect(karte).toContainText(/Bausatz Beta: 2 \S+ berechnet, bestätigt sind 1 /);
  await expect(karte).toContainText("Alle Positionen stehen schon auf Rechnungen.");
  await expect(karte.getByRole("button", { name: "Rechnung erstellen" })).toHaveCount(0);
  await ohneAxeVerstoesse(page, [bestaetigung]);
  // Aufräumen: Spätere Tests nehmen die erste Rechnung der Liste und erwarten eine festgeschriebene
  await gehe(page, entwurf);
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen(?:\?|$)/);
});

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
  // Ohne festgeschriebenen Abschlag ließe sich die Schlussrechnung nicht festschreiben (#4047)
  await expect(zahlungsplan).toContainText("nach einem festgeschriebenen Abschlag");
  await expect(page.getByRole("button", { name: /^Schlussrechnung erstellen/ })).toHaveCount(0);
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

/** Im Angebot: optionale Position über den Pfeil an „Position hinzufügen“ (#358) */
async function optionalePositionHinzufuegen() {
  await page.getByRole("button", { name: "Weitere Arten von Positionen" }).click();
  await page.getByRole("menuitem", { name: "Optionale Position", exact: true }).click();
}

// E-Mail-Einstellungen und Rechnungsliste ändert dieser Abschnitt nicht; sie prüfen rechnungen-abrechnung.spec.ts und barrierefreiheit.spec.ts
test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/angebote"]);
});

test("Archivangebot: angenommenes Angebot über Auftragsbestätigung abrechnen (#3273)", async () => {
  const number = "AN-ARCHIV-WEITER";
  const customer = "Nordwerk Software GmbH";
  const externalId = "e2e-archivangebot-angenommen";
  const positions = [
    { description: "Archivleistung", quantity: 1000, unit: "Stk.", unitPrice: 100_000, taxRate: 1900, kind: null },
    { description: "Beauftragte Option", quantity: 1000, unit: "Stk.", unitPrice: 20_000, taxRate: 1900, kind: "optional" },
    { description: "Ungewählte Option", quantity: 1000, unit: "Stk.", unitPrice: 10_000, taxRate: 1900, kind: "optional" },
  ];
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      const [run] = await tx`insert into lexoffice_imports (source, status, progress)
        values ('import', 'fertig', '{"phase":"fertig","contacts":0,"contactsLinked":0,"listed":1,"imported":1,"skipped":0,"files":0,"failed":[]}') returning id`;
      const [order] = await tx`insert into legacy_order_documents (external_id, source, import_id, kind, number, date, status, contact_id, contact_name,
          currency, net, tax, gross, raw)
        values (${externalId}, 'import', ${run!.id}, 'AN', ${number}, ${day(-1)}, 'accepted',
          (select id from contacts where name=${customer}), ${customer}, 'EUR', 100000, 19000, 119000, ${tx.json({ positions, relatedObjects: [] })})
        returning id`;
      await tx`insert into external_imports (source, external_id, kind, payload_hash, order_document_id, payload)
        values ('e2e-archivangebote', ${externalId}, 'quote', ${"0".repeat(64)}, ${order!.id}, '{}')`;
    });
  } finally {
    await sql.end();
  }

  await go("/angebote");
  const offer = page.getByRole("link").filter({ hasText: number });
  await expect(offer).toHaveCount(1);
  await expect(offer).toContainText("Angenommen");
  await offer.click();
  const work = page.getByRole("region", { name: "Angebot weiterbearbeiten" });
  await work.getByRole("button", { name: "Auftragsbestätigung erstellen" }).click();
  const dialog = page.getByRole("dialog", { name: "Auftragsbestätigung festschreiben?" });
  await dialog.getByRole("checkbox", { name: /Beauftragte Option/ }).check();
  const unselected = dialog.getByRole("checkbox", { name: /Ungewählte Option/ });
  await expect(unselected).toBeVisible();
  await expect(unselected).not.toBeChecked();
  await dialog.getByRole("button", { name: "Auftragsbestätigung festschreiben" }).click();
  await page.waitForURL(/\/auftragsbestaetigungen\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: /^Auftragsbestätigung AB-/, level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Rechnung erstellen", exact: true }).click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Archivleistung");
  await expect(bezeichnungFeld(page, 2)).toHaveValue("Beauftragte Option");
  await expect(page.getByLabel(alleBezeichnungsfelder)).toHaveCount(2);
});

test("Neue Revision: gleiche Nummer mit Zusatz, die bisherige Fassung ist ersetzt und lässt sich nicht mehr annehmen (#1570)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Revision Beratung");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("500");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  const titel = page.getByRole("heading", { level: 1 });
  await expect(titel).toHaveText(/^Angebot AN-\d{4}-\d{3}$/, { timeout: 30_000 });
  const nummer = (await titel.textContent())!.replace("Angebot ", "");
  const ersteUrl = page.url();

  await page.getByRole("button", { name: "Neue Revision" }).click();
  await page.waitForURL((url) => url.href !== ersteUrl);
  await warteAufSeite(page);
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Revision Beratung");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("450");
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Speichern", exact: true }).click());
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(titel).toHaveText(`Angebot ${nummer} Rev. 2`, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Neue Revision" })).toBeVisible();
  const revisionPfad = new URL(page.url()).pathname;
  // Nach der Annahme fehlt der Knopf, und der Grund steht unter dem Kopf
  await page.getByRole("button", { name: "Angenommen", exact: true }).click();
  await expect(page.getByText("Das Angebot ist angenommen; eine neue Revision ist nicht mehr möglich.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Neue Revision" })).toHaveCount(0);

  await page.getByRole("link", { name: nummer, exact: true }).click();
  await page.waitForURL(ersteUrl);
  await expect(titel).toHaveText(`Angebot ${nummer}`);
  const antwort = page.getByRole("region", { name: /Antwort des Kunden/ });
  await expect(antwort).toContainText(`Ersetzt durch ${nummer} Rev. 2`);
  await expect(antwort.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Neue Revision" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: `${nummer} Rev. 2` })).toBeVisible();
  const mailKarte = page.getByRole("region", { name: "Per E-Mail" });
  await expect(mailKarte).toContainText("gesendet wird die jüngste Revision");
  await expect(mailKarte.getByRole("button")).toHaveCount(0);
  expect(await axeVerstoesse(page)).toEqual([]);

  await go("/angebote");
  // Zeilen sind Links, deren Text die Zellen ohne Leerzeichen aneinanderhängt; ersetzt ist nur die erste Fassung
  const ersetzt = page.getByRole("link").filter({ hasText: nummer }).filter({ hasText: "Ersetzt" });
  await expect(ersetzt).toHaveCount(1);
  await expect(ersetzt).toContainText(`durch ${nummer} Rev. 2`);

  // Am Handy steht die längere Nummer neben dem Status, nicht darunter (Design-Review #3494)
  await page.setViewportSize({ width: 375, height: 812 });
  const revisionZeile = page
    .getByRole("link")
    .filter({ hasText: `${nummer} Rev. 2` })
    .filter({ hasNotText: "Ersetzt" });
  const [nr, st] = await Promise.all([1, 5].map((n) => revisionZeile.locator(`:scope > :nth-child(${n})`).evaluate((e) => e.getBoundingClientRect().toJSON())));
  const nebeneinander = nr.right <= st.left + 1 || st.right <= nr.left + 1;
  const untereinander = nr.bottom <= st.top + 1 || st.bottom <= nr.top + 1;
  expect(nebeneinander || untereinander, "Nummer und Status überlappen nicht").toBe(true);
  await ohneAxeVerstoesse(page, ["/angebote", revisionPfad]);
});

test("Angebot ohne eigene Steuernummer und USt-IdNr.: Hinweis statt Sperre, die Rechnung bleibt gesperrt (#3831)", async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const nummern = (steuernummer: string, ustId: string) =>
    sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`update company set steuernummer = ${steuernummer}, ust_id = ${ustId} where id = 1`;
    });
  const [vorher] = await sql<{ steuernummer: string; ust_id: string }[]>`select steuernummer, ust_id from company where id = 1`;
  const hinweis = page.locator("#quote-tax-number-hint");
  try {
    await nummern("", "");
    await go("/rechnungen/neu");
    await expect(page.getByText("Vor dem Festschreiben: Firmendaten: Steuernummer oder USt-IdNr. fehlt")).toBeVisible();
    await expect(hinweis).toHaveCount(0);

    await go("/angebote/neu");
    await expect(hinweis).toContainText("In den Firmendaten fehlt Steuernummer oder USt-IdNr. Ein Angebot geht auch ohne");
    await expect(hinweis.getByRole("link", { name: "Firmendaten ergänzen" })).toHaveAttribute("href", "/einstellungen?bereich=firma");
    await expect(page.getByText("Vor dem Festschreiben: Firmendaten")).toHaveCount(0);
    await kundeWaehlen(page);
    await bezeichnungFeld(page, 1).fill("Gründungsberatung");
    await page.getByLabel("Menge Position 1").fill("1");
    await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("500");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
    await warteAufSeite(page);
    await expect(hinweis).toBeVisible();
    expect(await axeVerstoesse(page)).toEqual([]);
    await page.getByRole("button", { name: "Festschreiben" }).click();
    await bestaetigen(page, "Festschreiben");
    await expect(page.getByRole("button", { name: "Neue Revision" })).toBeVisible({ timeout: 30_000 });
  } finally {
    await nummern(vorher!.steuernummer, vorher!.ust_id);
    await sql.end();
  }
  await go("/angebote/neu");
  await expect(hinweis).toHaveCount(0);
});

test("Auftragsbestätigung mit Teilmengen: 5 und dann 15 von 20 (#3182)", async () => {
  await go("/angebote/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Softwarelizenz");
  await page.getByLabel("Menge Position 1").fill("20");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("120");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/angebote\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await page.getByRole("button", { name: "Angenommen", exact: true }).click();
  const link = page.getByRole("link", { name: "Bestätigung festschreiben" });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const angebotUrl = page.url();

  const menge = page.getByLabel(/^Diese Bestätigung Position 1 /);
  const festschreiben = page.getByRole("button", { name: "Festschreiben" });
  await link.click();
  await expect(menge).toHaveValue("20");
  await menge.fill("0");
  await festschreiben.click();
  await expect(page.getByText("Mindestens eine Position mit Menge über 0 eintragen.")).toBeVisible();
  await menge.fill("5");
  await editorAbschnittOeffnen(page, "Bestellung");
  await page.getByLabel("Bestellnummer (optional)").fill("TEIL-1");
  await festschreiben.click();
  // 5 × 120 € netto, 19 % USt
  await expect(page.getByRole("dialog")).toContainText("714,00\u00a0€");
  await bestaetigen(page, "Festschreiben");
  await page.waitForURL(/\/auftragsbestaetigungen(?:\?|$)/);

  await gehe(page, angebotUrl);
  await link.click();
  await expect(menge).toHaveValue("15");
  const positionen = page.getByRole("list", { name: "Mengen je Position" });
  await expect(positionen).toContainText("Bestätigt5 Std.");
  await menge.fill("16");
  await expect(page.getByRole("status").filter({ hasText: "Mehr als im Angebot offen" })).toContainText(
    "Position 1: 16\u00a0Std. eingetragen, offen sind 15\u00a0Std.",
  );
  expect(await axeVerstoesse(page)).toEqual([]);
  await menge.fill("15");
  await festschreiben.click();
  await bestaetigen(page, "Festschreiben");
  await page.waitForURL(/\/auftragsbestaetigungen(?:\?|$)/);
  await gehe(page, angebotUrl);
  await expect(page.getByRole("region", { name: "Auftragsbestätigungen zu diesem Angebot" }).getByRole("link")).toHaveCount(2);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
