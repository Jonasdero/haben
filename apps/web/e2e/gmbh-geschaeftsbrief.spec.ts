import { waehleKategorie } from "./kategorie.ts";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { bestaetigen, faktenZeigen, kundeWaehlen, durchlaufSeite } from "./einrichtung.ts";
import { currentDay } from "./daten.ts";
import { aufNetto, nettoEintragen, nettoFeld } from "./beleg-positionen.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";
import { abzugEinspielen } from "./abzug.ts";
import type { Durchlauf } from "./durchlaeufe.ts";
/**
 * Abschnitt von gmbh mit eigenem Server und eigener Datenbank, parallel zu gmbh-abschluss: Beleg stornieren und neu erfassen, Geschäftsbrief nach § 35a GmbHG,
 * Fußzeile der GmbH, freie Buchung mit Steuerschlüssel und Handelsregister.
 * Beginnt mit dem Abzug „buchhaltung“ am Ende von gmbh.spec.ts, nach Jahresabschluss, Hinterlegung und Archiv (e2e/abzug.ts).
 */

const DURCHLAUF = "gmbh-geschaeftsbrief" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("gmbh", DURCHLAUF, "buchhaltung")));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

async function axe() {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${v.help} → ${n.target.join(" ")}`));
}

test("Beleg stornieren und neu erfassen: Gegenbuchung, Hinweis am Beleg, Entwurf mit derselben Datei", async ({ browser }) => {
  const shot = await browser.newPage({ viewport: { width: 620, height: 400 } });
  await shot.setContent(`<body style="font: 14px sans-serif; padding: 40px"><h2>Codewerk Lizenzen GmbH</h2>
    <p>Rechnung L-4711</p><p>Lizenz 100,00 € · USt 19 % 19,00 € · Gesamt 119,00 €</p></body>`);
  const jpeg = await shot.screenshot({ type: "jpeg", quality: 80 });
  await shot.close();

  await go("/belege");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: "lizenz.jpg", mimeType: "image/jpeg", buffer: jpeg }]);
  await expect(page.getByText("lizenz.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /lizenz\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const original = page.url();
  await page.getByLabel("Lieferant", { exact: true }).fill("Codewerk Lizenzen GmbH");
  await page.getByLabel("Rechnungsnummer").fill("L-4711");
  await page.getByLabel("Belegdatum").fill(currentDay());
  await waehleKategorie(page.getByLabel("Kategorie"), "software");
  // Wie im Anlass (#237): der Bruttobetrag im Feld „Netto“
  await nettoEintragen(page, "119,00");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await bestaetigen(page, "Buchen");
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();

  await page.getByRole("button", { name: "Beleg stornieren" }).click();
  await expect(page.getByRole("dialog")).toContainText(/bucht den Beleg zum \d{2}\.\d{2}\.\d{4} zurück/);
  await page.getByLabel("Grund (optional)").fill("Brutto als Netto erfasst");
  await faktenZeigen(page, "Betrag");
  await bestaetigen(page, "Stornieren");
  await expect(page.getByText(/Storniert mit einer Gegenbuchung zum .* Grund: Brutto als Netto erfasst/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Gegenbuchung", exact: true })).toBeVisible();
  await expect(page.locator(".page-head").getByText("Storniert", { exact: true })).toBeVisible();
  expect(await axe(), "/belege/… storniert").toEqual([]);

  await page.getByRole("button", { name: "Neu erfassen" }).click();
  await page.waitForURL((url) => url.href !== original && /belege\/[0-9a-f-]{36}$/.test(url.pathname));
  await warteAufSeite(page);
  await expect(page.getByText("Neu erfasst aus einem")).toBeVisible();
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Codewerk Lizenzen GmbH");
  await aufNetto(page);
  await expect(nettoFeld(page)).toHaveValue("119,00");
  await nettoEintragen(page, "100,00");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await bestaetigen(page, "Buchen");
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();

  // Der stornierte Beleg führt jetzt zur Neuerfassung
  await go(new URL(original).pathname);
  await expect(page.getByRole("link", { name: "Zur Neuerfassung" })).toBeVisible();
  await page.getByRole("link", { name: "Gegenbuchung", exact: true }).click();
  await page.waitForURL(/\/buchungen/);
  await expect(page.getByText(/Storno: Beleg L-4711/)).toBeVisible();
});

test("Geschäftsbrief (§ 35a GmbHG): Geschäftsführer in den Firmendaten, Pflichtangaben im Fuß der Rechnung und im XML", async () => {
  // Registergericht und -nummer stehen seit der Hinterlegung in den Firmendaten, die Geschäftsführung fehlt noch
  await go("/einstellungen");
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await expect(firma.locator("#letter-issues")).toContainText("Für Rechnungen und Geschäftsbriefe fehlt noch (§ 35a GmbHG): Geschäftsführer fehlt.");

  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Hafenkontor Logistik GmbH");
  await page.getByLabel("Straße und Hausnummer").fill("Kaiserkai 7");
  await page.getByLabel("PLZ").fill("20457");
  await page.getByLabel("Ort").fill("Hamburg");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  // Fehlende Angaben sind ein Hinweis, keine Sperre (eine Vor-GmbH hat noch keine Registernummer)
  await go("/rechnungen/neu");
  await expect(page.locator("#letter-issues")).toContainText("Pflichtangaben für Geschäftsbriefe unvollständig (§ 35a GmbHG): Geschäftsführer fehlt.");
  await expect(page.locator("#letter-issues").getByRole("link", { name: "Firmendaten ergänzen" })).toHaveAttribute(
    "href",
    "/einstellungen?bereich=firma#company-register",
  );
  await kundeWaehlen(page, "Hafenkontor Logistik GmbH · Hamburg");
  await bezeichnungFeld(page, 1).fill("Softwarewartung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("500");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  const entwurf = new URL(page.url()).pathname;

  await go("/einstellungen");
  await firma.getByRole("textbox", { name: /^Geschäftsführer/ }).fill("E. Gesellschafter");
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  await expect(firma.locator("#letter-issues")).toContainText("„E. Gesellschafter“: Familienname und ausgeschriebener Vorname");
  await firma.getByRole("textbox", { name: /^Geschäftsführer/ }).fill("Erika Gesellschafter");
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(firma.locator("#letter-issues")).toHaveCount(0);
  expect(await axe(), "/einstellungen Geschäftsführer").toEqual([]);

  const fuss = "Sitz der Gesellschaft: Bremen · Registergericht: Amtsgericht Bremen, HRB 12345 HB · Geschäftsführung: Erika Gesellschafter";
  await go(entwurf);
  await expect(page.locator("#letter-issues")).toHaveCount(0);
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText(fuss);
  expect(await axe(), "/rechnungen/… Entwurf der GmbH").toEqual([]);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });

  const id = entwurf.split("/").pop();
  // EN 16931: Registernummer als BT-30, Pflichtangaben als BT-33 (in CII die Description des Verkäufers)
  const xml = await (await page.request.get(`/api/rechnung/${id}/xml`)).text();
  expect(xml).toContain(`<ram:Description>${fuss}</ram:Description>`);
  expect(xml).toMatch(/<ram:SpecifiedLegalOrganization>\s*<ram:ID>HRB 12345 HB<\/ram:ID>/);
  const pdf = await (await page.request.get(`/api/rechnung/${id}/pdf`)).body();
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
});

test("Fußzeile der GmbH (#1651): Pflichtangaben in der Vorschau, Platzhalter alle oder keiner, Stelle wählbar, eigene Spalten bleiben", async () => {
  await go("/einstellungen?bereich=gestaltung");
  const karte = page.getByRole("region", { name: "Fußzeile" });
  const vorschau = karte.locator(".footer-preview");
  const stelle = karte.getByRole("group", { name: "Stelle der Registerangaben" });
  const speichern = karte.getByRole("button", { name: "Fußzeile speichern" });
  // Auch ohne eigene Fußzeile: Klar setzt die Angaben als vierte Spalte
  await expect(vorschau).toContainText("Registergericht: Amtsgericht Bremen, HRB 12345 HB");
  await expect(vorschau.locator(".footer-columns > div")).toHaveCount(4);

  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByRole("button", { name: "4", exact: true }).click();
  await karte.getByLabel("Spalte 4", { exact: true }).fill("{telefon}");
  await expect(karte.getByRole("alert")).toContainText("Kürze auf 3 Spalten");
  await expect(speichern).toBeDisabled();
  await stelle.getByRole("button", { name: "Als Zeile darunter" }).click();
  await expect(karte.getByRole("alert")).toHaveCount(0);
  await expect(vorschau.locator(".footer-columns > div")).toHaveCount(4);
  await expect(vorschau.locator(".footer-preview-legal")).toContainText("Geschäftsführung: Erika Gesellschafter");

  await karte.getByLabel("Spalte 4", { exact: true }).fill("Sitz {sitz}");
  await expect(karte.getByRole("alert")).toContainText(
    "es fehlen {rechtsform}, {registergericht}, {registernummer}, {geschaeftsfuehrung} und {aufsichtsratsvorsitz}",
  );
  await expect(speichern).toBeDisabled();
  await karte
    .getByLabel("Spalte 4", { exact: true })
    .fill("{rechtsform} Sitz {sitz}\n{registergericht} {registernummer}\nGF {geschaeftsfuehrung}\n{aufsichtsratsvorsitz}");
  await expect(karte.getByRole("alert")).toHaveCount(0);
  await expect(stelle.getByRole("button", { name: "Als Spalte" })).toBeDisabled();
  // Das Feld wächst mit, keine umbrochene Zeile ist weggescrollt
  await expect
    .poll(() => karte.getByLabel("Spalte 4", { exact: true }).evaluate((feld: HTMLTextAreaElement) => feld.scrollHeight - feld.clientHeight))
    .toBeLessThanOrEqual(1);
  await expect(karte.getByText("Steht in deiner Fußzeile")).toBeVisible();
  await expect(vorschau).toContainText("GF Erika Gesellschafter");
  await expect(vorschau).not.toContainText("Registergericht:");
  expect(await axe(), "/einstellungen Fußzeile der GmbH").toEqual([]);
  await speichern.click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");

  // Aus und wieder an: Der Text ist noch da. Erst neu laden, sonst überholt der neue Stand vom Server den Klick
  await go("/einstellungen?bereich=gestaltung");
  await karte.getByLabel("Eigene Fußzeile").uncheck();
  await mitServerAufrufen(page, () => speichern.click());
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  await go("/einstellungen?bereich=gestaltung");
  await expect(vorschau).toContainText("Registergericht: Amtsgericht Bremen");
  await karte.getByLabel("Eigene Fußzeile").check();
  await expect(karte.getByLabel("Spalte 4", { exact: true })).toHaveValue(/GF \{geschaeftsfuehrung\}/);

  await karte.getByLabel("Eigene Fußzeile").uncheck();
  await stelle.getByRole("button", { name: "Wie im Layout" }).click();
  await speichern.click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
});

test("Freie Buchung mit Steuerschlüssel: Leistung an den Gesellschafter, brutto geteilt, im Journal mit Umsatzsteuer", async () => {
  await go("/buchungen/neu");
  const form = page.getByRole("form", { name: "Manuelle Buchung" });
  await form.getByLabel("Buchungstext").fill("Software für den Gesellschafter privat");
  await form.getByLabel("Konto Zeile 1").fill("3510");
  await form.getByLabel("Soll Zeile 1").fill("119,00");
  // Der Schlüssel füllt das Erlöskonto seines Satzes vor; auf einem anderen Konto ist er nicht buchbar
  await form.getByLabel("Steuerschlüssel Zeile 2").selectOption("USt19");
  await expect(form.getByLabel("Konto Zeile 2")).toHaveValue("4400");
  await form.getByLabel("Haben Zeile 2").fill("119,00");
  const gebucht = form.getByRole("status", { name: "Gebucht wird" });
  await expect(gebucht).toContainText("4400");
  await expect(gebucht).toContainText("Haben 100,00");
  await expect(gebucht).toContainText("3806");
  await expect(gebucht).toContainText("Haben 19,00");
  await form.getByLabel("Konto Zeile 2").fill("4300");
  await expect(form.getByRole("status", { name: "Noch nicht buchbar" })).toContainText("Mit USt19 bucht die Zeile auf 4400");
  await form.getByLabel("Konto Zeile 2").fill("4400");
  expect(await axe(), "/buchungen/neu mit Steuerschlüssel").toEqual([]);
  await form.getByRole("button", { name: "Buchen" }).click();

  await page.waitForURL(/\/buchungen\?/);
  const row = page.getByRole("region", { name: "Buchungen" }).getByRole("row").filter({ hasText: "Software für den Gesellschafter privat" });
  await expect(row).toContainText("Manuell");
  await expect(row).toContainText("119,00");
  await row.getByRole("button", { name: "Buchungszeilen anzeigen" }).click();
  await expect(page.getByRole("region", { name: "Buchungen" })).toContainText("3806");
});

test("Handelsregister (#1253): bei vollständigen Angaben zu, zeigt die Nummer und öffnet per Anker", async () => {
  await go("/einstellungen?bereich=firma");
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await expect(firma.getByLabel("Registergericht")).toBeHidden();
  await expect(firma.locator("details", { has: page.getByRole("heading", { name: "Handelsregister und Geschäftsführung" }) }).locator("summary")).toContainText(
    "HRB 12345 HB",
  );
  await go("/einstellungen?bereich=firma#company-register");
  await expect(firma.getByLabel("Registergericht")).toBeVisible();
  await expect(firma.getByLabel("Registergericht")).toHaveValue("Amtsgericht Bremen");
  // Zuklappen und Speichern: Sitz, Gericht, Nummer, Geschäftsführung bleiben erhalten
  await firma.locator("summary", { hasText: "Handelsregister und Geschäftsführung" }).click();
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  await go("/einstellungen?bereich=firma#company-register");
  await expect(firma.getByLabel("Registernummer")).toHaveValue("HRB 12345 HB");
  await expect(firma.locator("textarea[name=geschaeftsfuehrer]")).toHaveValue("Erika Gesellschafter");
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
