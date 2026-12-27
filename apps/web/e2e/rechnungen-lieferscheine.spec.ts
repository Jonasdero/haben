import { expect, type Page, test } from "@playwright/test";
import { currentDay, day, YEAR } from "./daten.ts";
import type { Durchlauf } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, kundeWaehlen, ohneAxeVerstoesse, rechnungFestschreiben } from "./einrichtung.ts";
import { editorAbschnittKopf, editorAbschnittOeffnen, editorAbschnittOffen } from "./editor-abschnitte.ts";
import { abzugEinspielen } from "./abzug.ts";
import { optionList, pickOption } from "./pick-option.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";

/**
 * Abschnitt von rechnungen mit eigenem Server und eigener Datenbank (e2e/durchlaeufe.ts), aus rechnungen-abrechnung geteilt,
 * damit beide unter 240 s bleiben (e2e/dauern.ts): Abschlags- und Schlussrechnung, Lieferscheine und Verrechnung. Beginnt mit
 * dem Abzug nach der Einrichtung mit drei Kunden (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-lieferscheine" satisfies Durchlauf;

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
  // Lieferschein aus der Rechnung (#390): Entwurf mit ihren Positionen ohne Preise, festgeschrieben mit eigener Nummer
  const rechnungUrl = page.url();
  // Der Abschnitt „Lieferscheine“ an der Rechnung (#2995): noch keiner, also zu; der Knopf steht darin statt im Kopf
  await editorAbschnittOffen(page, "Lieferscheine", false);
  await editorAbschnittOffen(page, "Anhänge", false);
  const lieferscheine = await editorAbschnittOeffnen(page, "Lieferscheine");
  await expect(lieferscheine).toContainText("Noch kein Lieferschein. Ein neuer übernimmt die Positionen der Rechnung ohne Preise.");
  await expect(page.locator(".page-head").getByRole("button", { name: "Lieferschein anlegen" })).toHaveCount(0);
  await lieferscheine.getByRole("button", { name: "Lieferschein anlegen" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Lieferscheinentwurf" })).toBeVisible();
  await expect(page.getByRole("link", { name: `Rechnung ${number}` })).toBeVisible();
  // Zurück im Verlauf zeigt der Router zuerst die alten Daten: Der Abschnitt geht auf, sobald der Lieferschein geladen ist
  await page.goBack();
  await expect(editorAbschnittKopf(page, "Lieferscheine")).toContainText("1 erfasst");
  await editorAbschnittOffen(page, "Lieferscheine", true);
  await lieferscheine.getByRole("link", { name: "Lieferschein ohne Nummer" }).click();
  await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
  const ausRechnung = page.getByRole("form", { name: "Lieferscheinentwurf" });
  await expect(ausRechnung.getByRole("combobox", { name: "Bezeichnung Position 1" })).toHaveValue("1. Abschlag Relaunch Website");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByRole("heading", { level: 1, name: /^Lieferschein LS-\d{4}-\d{3}$/ })).toBeVisible({ timeout: 30_000 });
  const lieferschein = (await page.getByRole("heading", { level: 1 }).textContent())!.replace("Lieferschein ", "").trim();
  await go("/lieferscheine");
  // Die Spalte Bezug nennt die Rechnung
  await expect(page.getByRole("region", { name: "Liste der Lieferscheine" }).getByRole("link").filter({ hasText: number })).toHaveText(
    /^LS-\d{4}-\d{3}Rheinpixel GmbH/,
  );
  await go(new URL(rechnungUrl).pathname);
  // Zurück an der Rechnung steht er in ihrer Karte, mit Link
  await expect(lieferscheine.getByRole("link", { name: `Lieferschein ${lieferschein}` })).toBeVisible();
  await expect(lieferscheine).toContainText("Festgeschrieben");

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

test("Lieferschein anhängen: festgeschriebenen Lieferschein des Kunden wählen, Nummer als Lieferscheinnummer, PDF im XML", async () => {
  // Rheinpixel hat aus dem Test davor einen festgeschriebenen Lieferschein zur Abschlagsrechnung
  // Erst für einen anderen Kunden gespeichert: Nach dem Wechsel zu Rheinpixel prüft der Server noch gegen den alten
  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Alpenblick Media AG · München");
  await bezeichnungFeld(page, 1).fill("Restlieferung Relaunch");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("300");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");

  const dialog = page.getByRole("dialog", { name: "Lieferschein anhängen" });
  await (await editorAbschnittOeffnen(page, "Anhänge")).getByRole("button", { name: "Lieferschein anhängen" }).click();
  await expect(dialog.getByText("Du hast den Kunden gewechselt. Speichere den Entwurf, dann zeigt Haben die Lieferscheine des neuen Kunden.")).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Lieferschein" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await warteAufSeite(page);

  // Nach dem Speichern baut die Seite den Editor neu auf und klappt die Abschnitte dabei zu; bis dahin erneut öffnen
  const anhaenge = page.getByRole("region", { name: "Anhänge", exact: true });
  await expect(async () => {
    await editorAbschnittOeffnen(page, "Anhänge");
    await anhaenge.getByRole("button", { name: "Lieferschein anhängen" }).click({ timeout: 2_000 });
  }).toPass();
  const auswahl = dialog.getByRole("combobox", { name: "Lieferschein" });
  await auswahl.click();
  const treffer = (await optionList(auswahl)).getByRole("option", { name: /^LS-\d{4}-\d{3}/ });
  await expect(treffer).toHaveCount(1);
  await expect(treffer).toHaveAccessibleDescription(/^Lieferdatum \d{2}\.\d{2}\.\d{4} · zu \d{4}-\d{3}$/);
  const nummer = (await treffer.textContent())!.match(/LS-\d{4}-\d{3}/)![0];
  await treffer.click();
  await expect(dialog).toHaveCount(0);
  await expect(anhaenge.getByText(`Lieferschein-${nummer}.pdf: angehängt.`)).toBeVisible();
  await expect(anhaenge.getByRole("link", { name: `Lieferschein-${nummer}.pdf (öffnet in neuem Tab)` })).toBeVisible();

  // Das leere Feld Lieferscheinnummer übernimmt die Nummer; gespeichert wird sie mit dem Entwurf
  const bezug = await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await expect(bezug.getByLabel("Lieferscheinnummer (optional)")).toHaveValue(nummer);
  await (await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache")).getByRole("checkbox", { name: "Anhänge in die E-Rechnung" }).check();
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const id = new URL(page.url()).pathname.split("/").at(-1);
  const xml = (await (await page.request.get(`/api/rechnung/${id}/xml`)).body()).toString();
  expect(xml).toMatch(new RegExp(`<ram:DespatchAdviceReferencedDocument>\\s*<ram:IssuerAssignedID>${nummer}</ram:IssuerAssignedID>`));
  expect(xml).toContain(`filename="Lieferschein-${nummer}.pdf"`);
});

test("Rechnung aus Lieferscheinen: zwei Lieferscheine eines Kunden, jede Position nennt ihren, danach sind beide abgerechnet (#3546)", async () => {
  const nummern: string[] = [];
  for (const [bezeichnung, menge] of [
    ["Messgerät", "1"],
    ["Prüfkoffer", "2"],
  ] as const) {
    await go("/lieferscheine");
    await page.getByRole("button", { name: "Neuer Lieferschein" }).first().click();
    await page.waitForURL(/lieferscheine\/[0-9a-f-]{36}$/);
    await warteAufSeite(page);
    await kundeWaehlen(page, "Alpenblick Media AG · München");
    const entwurf = page.getByRole("form", { name: "Lieferscheinentwurf" });
    await entwurf.getByRole("combobox", { name: "Bezeichnung Position 1" }).fill(bezeichnung);
    await entwurf.getByLabel("Menge Position 1").fill(menge);
    await page.getByRole("button", { name: "Festschreiben" }).click();
    await bestaetigen(page, "Festschreiben");
    const titel = page.getByRole("heading", { level: 1, name: /^Lieferschein LS-\d{4}-\d{3}$/ });
    await expect(titel).toBeVisible({ timeout: 30_000 });
    nummern.push((await titel.textContent())!.replace("Lieferschein ", "").trim());
  }

  // Am Lieferschein ist er selbst schon angehakt
  await page.getByRole("button", { name: "Rechnung erstellen" }).click();
  const dialog = page.getByRole("dialog", { name: "Rechnung aus Lieferscheinen" });
  await expect(dialog.getByRole("checkbox", { name: nummern[1]! })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: nummern[0]! })).not.toBeChecked();
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();

  await go("/lieferscheine");
  await page.getByRole("button", { name: "Rechnung aus Lieferscheinen" }).click();
  if (!(await dialog.getByRole("checkbox", { name: nummern[0]! }).isVisible())) {
    await dialog.getByRole("combobox", { name: "Kunde" }).click();
    await page.getByRole("option", { name: /^Alpenblick Media AG/ }).click();
  }
  const anlegen = dialog.getByRole("button", { name: "Rechnungsentwurf anlegen" });
  await anlegen.click();
  await expect(dialog.getByRole("alert")).toHaveText("Wähle mindestens einen Lieferschein.");
  for (const nummer of nummern) await dialog.getByRole("checkbox", { name: nummer }).check();
  await anlegen.click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  for (const nummer of nummern) await expect(page.getByRole("link", { name: `Lieferschein ${nummer}` })).toBeVisible();
  // Ohne Auftragsbestätigung und Artikel fehlt der Preis; Speichern hält den Lieferschein an der Position
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("250");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/).fill("80");
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  const pfad = new URL(page.url()).pathname;
  const xml = (await (await page.request.get(`/api/rechnung/${pfad.split("/").at(-1)}/xml`)).body()).toString();
  for (const nummer of nummern) expect(xml).toContain(`Lieferschein ${nummer}, geliefert am`);
  expect(xml).not.toContain("DespatchAdviceReferencedDocument");

  // Von der Karte an der Rechnung zum Lieferschein: Er nennt sie und lässt sich weder erneut abrechnen noch stornieren
  await page
    .getByRole("region", { name: "Lieferscheine" })
    .getByRole("link", { name: `Lieferschein ${nummern[0]}` })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: `Lieferschein ${nummern[0]}` })).toBeVisible();
  await expect(page.locator(`a[href="${pfad}"]`).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Rechnung erstellen" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stornieren" })).toHaveCount(0);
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

  // Bar kassiert bei offener Korrektur: Die Kasse bucht den Rest nicht als Skonto aus, ihr Hinweis schickt zuerst zur Verrechnung
  await go(`/kasse?rechnung=${new URL(rechnungUrl).pathname.split("/").pop()}`);
  const bar = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await expect(bar.getByLabel("Betrag (€)")).toHaveValue("119,00");
  await bar.getByLabel("Betrag (€)").fill("90,00");
  const hinweis = "Verrechne sie zuerst an der Rechnung und trage danach hier die Bareinnahme ein.";
  await expect(bar).toContainText(hinweis);
  await expect(bar.getByRole("checkbox", { name: /als Skonto ausbuchen/ })).toHaveCount(0);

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

  // Verrechnet: In der Kasse ist das Häkchen für Skonto wieder da, der Hinweis ist weg
  await go(`/kasse?rechnung=${new URL(rechnungUrl).pathname.split("/").pop()}`);
  await expect(bar.getByLabel("Betrag (€)")).toHaveValue("95,20");
  await bar.getByLabel("Betrag (€)").fill("90,00");
  await expect(bar.getByRole("checkbox", { name: /Rest von\s*5,20\s*€ als Skonto ausbuchen/ })).toBeVisible();
  await expect(bar).not.toContainText(hinweis);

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

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/lieferscheine", "/rechnungen"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
