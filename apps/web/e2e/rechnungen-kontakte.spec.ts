import { expect, type Page, type Route, test } from "@playwright/test";
import type postgres from "postgres";
import { testClient } from "../src/server/test-db-client.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe, serverAufrufe, warteAufHydrierung } from "./warten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import {
  artikelInPosition,
  bestaetigen,
  durchlaufSeite,
  editorMenue,
  INVOICES,
  kundeWaehlen,
  neuenKontaktOeffnen,
  ohneAxeVerstoesse,
  rechnungFestschreiben,
  trefferliste,
  randImDialog,
  ueberSchnellsuche,
  weitereAngabenOeffnen,
} from "./einrichtung.ts";
import { editorAbschnittKopf, editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { abzugEinspielen } from "./abzug.ts";
import { eingabeNachAktion, fokusNachFehlschlag } from "./felder-sperre.ts";
import { TAX_TREATMENTS } from "@haben/core";
import { pickOption } from "./pick-option.ts";
import { bezeichnungFeld } from "./positionen.ts";

/**
 * Abschnitt von rechnungen (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Kontakte und Rechnungsentwurf (Grundstücksleistung, § 35a EStG, Abschlag, DATEV-Personenkonten, Kundennummern,
 * Weitere Angaben, Fehler am Feld). REST-API und CSV-Import prüft rechnungen-schnittstellen.spec.ts,
 * Lieferanschriften, Löschen und Rechnungsliste rechnungen-liste.spec.ts.
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-kontakte" satisfies Durchlauf;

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

/** Daten von außen in einer Transaktion, als Akteur „e2e“ für die Audit-Trigger */
const alsE2e = (sql: postgres.Sql, arbeit: (tx: postgres.TransactionSql) => Promise<unknown>) =>
  sql.begin(async (tx) => {
    await tx`select set_config('haben.actor', 'e2e', true)`;
    await arbeit(tx);
  });

test("Kontaktfilter behalten Suche und Sortierung im Link und beim Zurücksetzen (#2710)", async () => {
  await go("/kontakte?sort=ort&dir=ab");
  const filter = page.getByRole("search", { name: "Kontakte filtern" });
  await filter.getByRole("searchbox").fill("Nicht vorhandener Kontakt");
  await filter.getByRole("link", { name: "Kunden", exact: true }).click();
  await expect(page).toHaveURL(/rolle=kunde/);
  await page.reload();
  await expect(filter.getByRole("searchbox")).toHaveValue("Nicht vorhandener Kontakt");
  await expect(filter.getByRole("status")).toContainText("0 von");
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(page).toHaveURL(/\/kontakte\?sort=ort&dir=ab$/);
  await page.goBack();
  await expect(filter.getByRole("link", { name: "Kunden", exact: true })).toHaveAttribute("aria-current", "page");
});

test("Am Handy liegen Rollen- und Archivfilter der Kontakte in derselben Zeile", async () => {
  const groesse = page.viewportSize()!;
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await go("/kontakte");
    const filter = page.getByRole("search", { name: "Kontakte filtern" });
    const kunden = filter.getByRole("link", { name: "Kunden", exact: true });
    const archiv = filter.getByRole("link", { name: "Archivierte zeigen" });
    await expect(kunden).toBeVisible();
    await expect(archiv).toBeVisible();
    expect((await archiv.boundingBox())!.y).toBeCloseTo((await kunden.boundingBox())!.y, 0);
  } finally {
    await page.setViewportSize(groesse);
  }
});

test("Grundstücksleistung: fester Aufbewahrungshinweis, Speichern und erneut laden (#718)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Terrassenrenovierung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("1200");
  // Der Haken steht eingeklappt unter „Steuer und Währung“, eingeschaltet nennt ihn die Überschrift (#355)
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  const haken = page.getByRole("checkbox", { name: "Leistung an einem Grundstück für einen Privatkunden (§ 14 Abs. 4 Nr. 9 UStG)" });
  const vorschau = page.getByLabel("Vorschau der Rechnung");
  await expect(haken).not.toBeChecked();
  await expect(vorschau).not.toContainText("zwei Jahre aufzubewahren");
  await haken.focus();
  await page.keyboard.press("Space");
  await expect(haken).toBeChecked();
  await expect(vorschau).toContainText("zwei Jahre aufzubewahren");
  await expect(editorAbschnittKopf(page, "Steuer und Währung")).toContainText("Leistung am Grundstück");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(editorAbschnittKopf(page, "Steuer und Währung")).toContainText("Leistung am Grundstück");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await expect(haken).toBeChecked();
  await haken.uncheck();
  await expect(vorschau).not.toContainText("zwei Jahre aufzubewahren");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Entwurf gespeichert." })).toBeVisible();
  await page.reload();
  await warteAufHydrierung(page);
  await expect(editorAbschnittKopf(page, "Steuer und Währung")).not.toContainText("Grundstück");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await expect(haken).not.toBeChecked();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);

  await go("/rechnungen/wiederkehrend/neu");
  await editorAbschnittOeffnen(page, "Steuer");
  await expect(haken).not.toBeChecked();
  await haken.check();
  await expect(haken).toBeChecked();
  await expect(haken).toHaveAccessibleDescription(/zweijährigen Aufbewahrung/);
  await go("/angebote/neu");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await expect(haken).toHaveCount(0);
});

test("Steuerfrei mit Vorsteuerabzug: die Vorschrift aus der Liste setzt den Hinweis, auch nach dem Laden (#2883)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Bordmagazin, Druck");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("1200");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await pickOption(page.getByLabel("Umsatzsteuer", { exact: true }), TAX_TREATMENTS.steuerfrei_vorsteuer.label);
  const vorschrift = page.getByLabel("Befreiungsvorschrift", { exact: true });
  const hinweis = page.getByLabel("Hinweis zur Steuerbefreiung", { exact: true });
  await vorschrift.selectOption("luftfahrt");
  await expect(hinweis).toHaveValue("Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.");
  await expect(hinweis).toHaveAttribute("readonly", "");
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText("Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await page.reload();
  await warteAufHydrierung(page);
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await expect(vorschrift).toHaveValue("luftfahrt");
  await expect(hinweis).toHaveValue("Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.");
  // Eine andere Vorschrift (§ 4 Nr. 3 bis 7) trägt man selbst ein
  await vorschrift.selectOption("");
  await expect(hinweis).toHaveValue("");
  await expect(hinweis).not.toHaveAttribute("readonly", "");
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);
});

test("§ 35a EStG: Artikel mit Arbeitskosten setzt den Haken, die Vorschau nennt den Anteil, Ausschalten nimmt das Kennzeichen (#712)", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Montage Rauchwarnmelder");
  await form.getByLabel("Preis (€)").fill("8,00");
  await form.getByLabel("Kosten für § 35a EStG").selectOption("ja");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel angelegt." })).toBeVisible();

  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Rauchwarnmelder");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("31,00");
  // Der Haken steht eingeklappt unter „Steuer und Währung“ (#355)
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  const haken = page.getByRole("checkbox", { name: "Anteil der Arbeits-, Maschinen- und Fahrtkosten ausweisen (§ 35a EStG)" });
  const kosten = (position: number) => page.getByLabel(`Kosten der Position ${position} für § 35a EStG`, { exact: true });
  const vorschau = page.getByLabel("Vorschau der Rechnung");
  await expect(haken).not.toBeChecked();
  await expect(kosten(1)).toHaveCount(0);
  await expect(vorschau).not.toContainText("Fahrtkosten");

  // Der Artikel bringt das Kennzeichen mit; der Haken geht damit an, jede Position zeigt ihre Auswahl
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await artikelInPosition(page, 2, "Montage Rauchwarnmelder");
  await expect(haken).toBeChecked();
  await expect(kosten(1)).toHaveText("Material und Sonstiges");
  await expect(kosten(2)).toHaveText("Arbeit, Maschinen, Fahrt");
  await expect(vorschau).toContainText("Fahrtkosten");
  await expect(editorAbschnittKopf(page, "Steuer und Währung")).toContainText("Arbeitskosten ausgewiesen");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await page.reload();
  await warteAufHydrierung(page);
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await expect(haken).toBeChecked();
  await expect(kosten(2)).toHaveText("Arbeit, Maschinen, Fahrt");

  // „Teils Arbeit“ zählt nur den Anteil: 60 % von 31,00 €, dazu die Montage für 8,00 €, mit 19 % Umsatzsteuer (#3620)
  await pickOption(kosten(1), "Teils Arbeit");
  const anteil = page.getByLabel("Arbeitsanteil Position 1, Prozent oder Betrag je Einheit");
  await anteil.fill("60 %");
  await expect(vorschau).toContainText("Fahrtkosten von 31,65 €");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Entwurf gespeichert." })).toBeVisible();
  await page.reload();
  await warteAufHydrierung(page);
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await expect(kosten(1)).toHaveText("Teils Arbeit");
  await expect(anteil).toHaveValue("60 %");

  // Ausschalten nimmt allen Positionen das Kennzeichen
  await haken.uncheck();
  await expect(kosten(2)).toHaveCount(0);
  await expect(vorschau).not.toContainText("Fahrtkosten");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Entwurf gespeichert." })).toBeVisible();
  await page.reload();
  await warteAufHydrierung(page);
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await expect(haken).not.toBeChecked();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);
});

test("§ 35a EStG: Artikel mit „Teils Arbeit“ bringt seinen Anteil ins Angebot, auch nach dem Laden (#3620)", async () => {
  await go("/artikel");
  await page.locator(".page-head").getByRole("button", { name: "Neuer Artikel" }).click();
  const form = page.getByRole("form", { name: "Neuer Artikel" });
  await form.getByLabel("Bezeichnung").fill("Funkmelder mit Montage");
  await form.getByLabel("Preis (€)").fill("40,00");
  await form.getByLabel("Kosten für § 35a EStG").selectOption("teils");
  await form.getByLabel("Arbeitsanteil").fill("24,00");
  await form.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Artikel angelegt." })).toBeVisible();

  await go("/angebote/neu");
  await kundeWaehlen(page);
  await artikelInPosition(page, 1, "Funkmelder mit Montage");
  const kosten = page.getByLabel("Kosten der Position 1 für § 35a EStG", { exact: true });
  const anteil = page.getByLabel("Arbeitsanteil Position 1, Prozent oder Betrag je Einheit");
  await expect(kosten).toHaveText("Teils Arbeit");
  await expect(anteil).toHaveValue("24,00");
  await expect(page.getByLabel("Vorschau des Angebots")).toContainText("Fahrtkosten von 28,56 €");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/angebote\/[0-9a-f-]{36}$/);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(kosten).toHaveText("Teils Arbeit");
  await expect(anteil).toHaveValue("24,00");
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/angebote(?:\?.*)?$/);
});

test("Gliederung: Überschrift, ausgeblendeter Preis und Zwischensumme über das Menü der Position, entfernen am Mülleimer, in Vorschau und nach dem Laden (#2084)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Konzept");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("800,00");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Schulung");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/).fill("90,00");
  const menue = async (position: number, punkt: string) => {
    await page.getByRole("button", { name: `Mehr zu Position ${position}` }).click();
    await page.getByRole("menuitem", { name: punkt }).click();
  };
  const ueberschrift = page.getByLabel("Überschrift über Position 1", { exact: true });
  const zwischensumme = page.locator(".line-subtotal");
  const vorschau = page.getByLabel("Vorschau der Rechnung");

  await menue(1, "Überschrift darüber einfügen");
  // Der Fokus springt ins neue Feld, nicht zurück auf ⋯ (#355)
  await expect(ueberschrift).toBeFocused();
  await ueberschrift.fill("Paket Website");
  // Unter „Preis ausblenden“ steht kurz, was die E-Rechnung dann nennt; beim Einblenden nichts (#355)
  await page.getByRole("button", { name: "Mehr zu Position 1" }).click();
  await expect(page.getByRole("menuitem", { name: /^Preis ausblenden/ })).toHaveText(
    "Preis ausblendenDie E-Rechnung (XML) fasst Positionen ohne Preis bis zur nächsten Überschrift oder Zwischensumme zusammen.",
  );
  await page.keyboard.press("Escape");
  await menue(1, "Preis ausblenden");
  await menue(1, "Zwischensumme darunter einfügen");
  // „Preis ausgeblendet“ steht in der Linie über der Position (#355)
  await expect(page.locator("[data-line-key] .line-header").first()).toContainText("Preis ausgeblendet");
  await page.getByRole("button", { name: "Mehr zu Position 1" }).click();
  await expect(page.getByRole("menuitem", { name: "Preis einblenden", exact: true })).toHaveText("Preis einblenden");
  await page.keyboard.press("Escape");
  // Das Menü ⋯ im klebenden Seitenkopf rollt die Seite beim Öffnen nicht: Solange es offen ist, gilt kein scroll-padding
  // an html, sonst rollte der Fokus auf seinem ersten Punkt die Seite um den Abstand unter dem Kopf (#355)
  const abstandOben = () => page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingTop);
  expect(await abstandOben()).not.toBe("0px");
  await page.locator(".main > .page-head").getByRole("button", { name: "Weitere Aktionen" }).click();
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  expect(await abstandOben()).toBe("0px");
  await page.keyboard.press("Escape");
  await expect(zwischensumme).toContainText("800,00");
  await expect(vorschau).toContainText("Paket Website");
  await expect(vorschau).toContainText(/Zwischensumme: 800,00\s€/);

  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(ueberschrift).toHaveValue("Paket Website");
  await expect(zwischensumme).toContainText("800,00");

  // Zurücknehmen geht über den Mülleimer an der Zeile selbst, das Menü bietet es nicht mehr an
  await page.getByRole("button", { name: "Mehr zu Position 1" }).click();
  await expect(page.getByRole("menuitem", { name: "Preis einblenden" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /^(Überschrift|Zwischensumme)/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Überschrift über Position 1 entfernen", exact: true }).click();
  await page.getByRole("button", { name: "Zwischensumme nach Position 1 entfernen", exact: true }).click();
  await expect(ueberschrift).toHaveCount(0);
  await expect(zwischensumme).toHaveCount(0);
  await expect(vorschau).not.toContainText("Zwischensumme");
  // Der Knopf unter der Liste setzt die Zwischensumme hinter die letzte Position; danach fehlt er, statt gesperrt dazustehen
  const zwischensummeKnopf = page.getByRole("button", { name: "Zwischensumme nach der letzten Position hinzufügen" });
  await zwischensummeKnopf.click();
  await expect(zwischensumme).toContainText("890,00");
  await expect(zwischensummeKnopf).toHaveCount(0);
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);
});

test("Rechnungskopf: Hinweise zu Leistungszeitraum, Format, Fremdwährung und Festschreiben (#1253)", async () => {
  await go("/rechnungen/neu");
  // Der Leistungszeitraum steht oben, Format und Währung eingeklappt unter den Positionen (#355)
  for (const feld of ["Leistung von", "Leistung bis"]) {
    // Playwright trennt den absolut positionierten Tab-Hinweis mit einem Leerzeichen vom folgenden Punkt.
    await expect(page.getByLabel(feld, { exact: true })).toHaveAccessibleDescription(
      /^Leer gilt das Rechnungsdatum \(\d{2}\.\d{2}\.\d{4}\)\. Erst mit Leistungstag erkennt Haben eine Vorauszahlung \(öffnet in neuem Tab\) \.$/,
    );
  }
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await expect(page.getByLabel("E-Rechnungsformat", { exact: true })).toHaveAccessibleDescription(
    /^ZUGFeRD passt für die meisten Kunden\. XRechnung nur, wenn der Kunde sie verlangt.*Leitweg-ID/,
  );
  const festschreiben = page.getByRole("button", { name: "Festschreiben", exact: true }).first();
  // Die Rückfrage sagt ausführlich, was folgt; am Knopf genügt die Kurzform (#355)
  await expect(festschreiben).toHaveAccessibleDescription("Danach nicht mehr änderbar, Haben vergibt die Nummer");
  await expect(festschreiben).toHaveAttribute("title", "Danach nicht mehr änderbar, Haben vergibt die Nummer");
  await expect(page.getByText("Gebucht wird in Euro")).toHaveCount(0);
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await page.getByLabel("Währung", { exact: true }).fill("USD");
  await expect(page.getByLabel("Währung", { exact: true })).toHaveAccessibleDescription(
    /^Beträge in USD, die Umsatzsteuer zusätzlich in Euro\. Gebucht wird in Euro; leerer Kurs = Umsatzsteuer-Umrechnungskurs des Leistungsmonats, sobald veröffentlicht\. Kein GiroCode, keine Mahnung; Abschläge nur ohne deutsche Steuer oder als Teilleistung\. Rechnungen in Fremdwährung \(öffnet in neuem Tab\)$/,
  );
  await expect(page.getByRole("link", { name: "Rechnungen in Fremdwährung" })).toHaveAttribute("href", /\/rechnungen\.html#rechnungen-in-fremdw/);
  // Das Vorauszahlungsverfahren gibt es nur für Euro; in Fremdwährung gilt der allgemeine Hinweis
  await expect(page.getByLabel("Leistung von", { exact: true })).toHaveAccessibleDescription(/^Leer gilt das Rechnungsdatum \(\d{2}\.\d{2}\.\d{4}\)\.$/);
  // Eingetragen nennt der Hinweis den Tag selbst (#355)
  await page.getByLabel("Leistung von", { exact: true }).fill("18.12.2026");
  await page.getByLabel("Leistung bis", { exact: true }).fill("19.08.2027");
  await page.getByLabel("Leistung bis", { exact: true }).blur();
  await expect(page.getByLabel("Leistung von", { exact: true })).toHaveAccessibleDescription("Leistungszeitraum 18.12.2026 bis 19.08.2027.");
});

test("Angebot: Hinweis zum Leistungszeitraum nennt kein Rechnungsdatum (#1253)", async () => {
  await go("/angebote/neu");
  const hinweis = await page.getByLabel("Leistung von", { exact: true }).evaluate((el) => el.getAttribute("aria-describedby"));
  expect(hinweis).not.toBeNull();
  await expect(page.getByLabel("Leistung von", { exact: true })).not.toHaveAccessibleDescription(/Rechnungsdatum/);
});

test("Teilleistung: nur „Leistung von“ ist Pflicht, „Leistung bis“ ist nicht als Pflicht beschrieben (#1253)", async () => {
  await go("/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Rechnungsart", { exact: true }), "Abschlagsrechnung");
  await page.getByRole("checkbox", { name: "Teilleistung bereits erbracht" }).check();
  const bis = page.getByLabel("Leistung bis", { exact: true });
  await expect(bis).not.toHaveAttribute("required");
  await expect(bis).not.toHaveAccessibleDescription(/Pflicht/);
  await expect(page.getByLabel("Leistung von", { exact: true })).toHaveAccessibleDescription("Tag der erbrachten Teilleistung, Pflicht.");
  await expect(bis).toHaveAccessibleDescription(/Nur bei einem Zeitraum/);
});

test("Abschlag: Anzahlung ist Vorgabe, erbrachte Teilleistung braucht ein Leistungsdatum (#622)", async () => {
  await go("/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Rechnungsart", { exact: true }), "Abschlagsrechnung");
  const erbracht = page.getByRole("checkbox", { name: "Teilleistung bereits erbracht" });
  await expect(erbracht).not.toBeChecked();
  await expect(
    page.getByText("Umsatzsteuer entsteht bei Zahlungseingang; bei Soll-Versteuerung spätestens mit der Schlussleistung.", { exact: true }),
  ).toBeVisible();
  await erbracht.check();
  await expect(page.getByLabel("Leistung von", { exact: true })).toHaveAttribute("required", "");
  await expect(page.getByText("Bei Soll-Versteuerung entsteht die Umsatzsteuer mit der Teilleistung.", { exact: true })).toBeVisible();
  await erbracht.uncheck();
  await expect(page.getByLabel("Leistung von", { exact: true })).not.toHaveAttribute("required");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  for (const treatment of ["reverse_charge", "ig_lieferung", "drittland"] as const) {
    await pickOption(page.getByLabel("Umsatzsteuer", { exact: true }), TAX_TREATMENTS[treatment].label);
    await expect(erbracht).toHaveAccessibleDescription(
      "Für diese Steuerbehandlung gelten die bisherigen Meldezeitpunkte; die Zahlungsregel für inländische Anzahlungen gilt hier nicht.",
    );
  }
  for (const treatment of ["ausfuhr", "steuerfrei"] as const) {
    await pickOption(page.getByLabel("Umsatzsteuer", { exact: true }), TAX_TREATMENTS[treatment].label);
    await expect(erbracht).toHaveAccessibleDescription(
      "Steuerfreie Anzahlung ohne Umsatzsteuerausweis. Der Meldezeitpunkt richtet sich nach Zahlung und Schlussleistung.",
    );
  }
  await pickOption(page.getByLabel("Umsatzsteuer", { exact: true }), TAX_TREATMENTS.regulaer.label);
});

test("Kontaktseite: Rechnungen des Kunden mit Summe je Jahr (#587)", async () => {
  const jahr = INVOICES[0]!.date.slice(0, 4);
  await go("/kontakte");
  await go((await page.getByRole("link", { name: "Nordwerk Software GmbH" }).first().getAttribute("href"))!);
  const rechnungen = page.getByRole("region", { name: "Umsatz und Rechnungen", exact: true });
  const jahre = rechnungen.getByRole("group", { name: "Umsatz je Jahr", exact: true });
  // 96 Stunden zu 95,00 € netto
  await expect(jahre.getByRole("link", { name: new RegExp(`^${jahr}`) })).toContainText("9.120,00 €");
  await expect(jahre.getByRole("link", { name: new RegExp(`^${jahr}`) })).toContainText(`${INVOICES[0]!.gross} €`);
  await expect(jahre.getByRole("link", { name: new RegExp(`^${jahr}`) })).toHaveAttribute("aria-current", "page");
  const liste = rechnungen.getByRole("group", { name: `Rechnungen ${jahr}`, exact: true });
  await expect(liste.getByRole("link")).toHaveCount(1);
  await expect(liste.getByRole("link")).toContainText("Rechnung");
  // Kunde ohne Lieferantenrolle und ohne Belege: kein Abschnitt dafür
  await expect(page.getByRole("region", { name: "Ausgaben und Belege", exact: true })).toHaveCount(0);
  await liste.getByRole("link").click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
});

test("DATEV-Personenkonten: Schalter mit Bestätigung, fehlender Debitor wird vergeben, steht im Stapel und ist danach fest (#327)", async () => {
  const jahr = Number(INVOICES[0]!.date.slice(0, 4));
  await go("/einstellungen?bereich=export");
  const card = page.getByRole("form", { name: "DATEV-Export" });
  await card.getByLabel("Beraternummer").fill("29098");
  await card.getByLabel("Mandantennummer").fill("55003");
  await card.getByLabel("DATEV-Personenkonten").selectOption(String(jahr));
  // Das Jahr hat schon eine Rechnung: nur mit ausdrücklicher Bestätigung
  const bestaetigung = card.getByRole("checkbox", { name: /hat schon Buchungen/ });
  await expect(bestaetigung).toBeVisible();
  // Ohne Haken meldet sich das Kästchen selbst, der Fokus steht dort
  await card.getByRole("button", { name: "Speichern" }).click();
  await expect(bestaetigung).toBeFocused();
  await expect(bestaetigung).toHaveAttribute("aria-invalid", "true");
  await expect(bestaetigung).toHaveAccessibleDescription("Bestätigung fehlt.");
  await bestaetigung.check();
  await card.getByRole("button", { name: "Speichern" }).click();
  await expect(card.getByRole("status")).toHaveText("Gespeichert.");
  await expect(bestaetigung).toBeHidden();

  // Nordwerk hat noch keinen Debitor: Der Export vergibt den ersten freien
  await card.getByRole("combobox", { name: "Jahr", exact: true }).selectOption(String(jahr));
  const download = page.waitForEvent("download");
  await card.getByRole("link", { name: "Buchungsstapel herunterladen" }).click();
  const datei = await download;
  expect(datei.suggestedFilename()).toBe(`EXTF_Buchungsstapel_${jahr}.csv`);
  const { readFile } = await import("node:fs/promises");
  const stapel = new TextDecoder("latin1").decode(await readFile((await datei.path())!));
  expect(stapel).toContain(";10000;8400;");
  expect(stapel).not.toContain(";1400;");

  // Am Kontakt steht die Nummer und ist ab dem ersten Export fest
  await go("/kontakte");
  await go((await page.getByRole("link", { name: "Nordwerk Software GmbH" }).first().getAttribute("href"))!);
  await expect(page.locator("details.weitere-angaben > summary")).toContainText("DATEV-Debitor 10000");
  await weitereAngabenOeffnen(page);
  await expect(page.getByLabel("DATEV-Debitor")).toHaveValue("10000");
  await page.getByLabel("DATEV-Debitor").fill("10002");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("alert")).toContainText("Debitor 10000 steht schon in einem DATEV-Export und bleibt fest.");
});

test("DATEV-Export: Sammelkreditor für Belege ohne Lieferant nur aus dem Kreditorenbereich, danach an keinem Kontakt (#1439)", async () => {
  await go("/einstellungen?bereich=export");
  const card = page.getByRole("form", { name: "DATEV-Export" });
  const sammelkreditor = card.getByLabel("Sammelkreditor für Belege ohne Lieferant");
  // Leer wie bisher: Der Export lehnt einen Beleg ohne Lieferanten ab
  await expect(sammelkreditor).toHaveValue("");
  await sammelkreditor.fill("12345");
  await card.getByRole("button", { name: "Speichern" }).click();
  await expect(sammelkreditor).toBeFocused();
  await expect(sammelkreditor).toHaveAttribute("aria-invalid", "true");
  await expect(sammelkreditor).toHaveAccessibleDescription(/^Kreditor: 70000 bis 99999/);
  await sammelkreditor.fill("99990");
  await card.getByRole("button", { name: "Speichern" }).click();
  await expect(card.getByRole("status")).toHaveText("Gespeichert.");
  await page.reload();
  await expect(sammelkreditor).toHaveValue("99990");

  // Haben hält die Nummer frei: Kein Kontakt bekommt sie
  await go("/kontakte");
  await go((await page.getByRole("link", { name: "Nordwerk Software GmbH" }).first().getAttribute("href"))!);
  // Den Kreditor gibt es nur beim Lieferanten
  await page.getByLabel("Lieferant", { exact: true }).check();
  await weitereAngabenOeffnen(page);
  const kreditor = page.getByLabel("DATEV-Kreditor", { exact: true });
  await kreditor.fill("99990");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(kreditor).toBeFocused();
  await expect(kreditor).toHaveAccessibleDescription(/^Kreditor 99990 ist freigehalten: Sie ist oder war der Sammelkreditor des DATEV-Exports\./);
});

test("DATEV-Personenkonten: die Steuerberatung liest auf ihrer Startseite, warum ein neuer Debitor den Stapel ablehnt (#452)", async ({ browser }) => {
  const jahr = Number(INVOICES[1]!.date.slice(0, 4));
  await go("/kontakte");
  await go((await page.getByRole("link", { name: "Alpenblick Media AG" }).first().getAttribute("href"))!);
  await weitereAngabenOeffnen(page);
  await page.getByLabel("DATEV-Debitor").fill("10002");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await rechnungFestschreiben(page, INVOICES[1]!);

  // Zugang für die Steuerberatung wie in steuerberatung.spec.ts
  await go("/einstellungen?bereich=sicherheit");
  await page.getByLabel("Bezeichnung").fill("Kanzlei Personenkonten");
  await sitzungAuffrischen(DURCHLAUF);
  await page.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  const link = page.getByRole("textbox", { name: /Einladungslink für/ });
  await expect(link).toHaveValue(/\/einladung\//);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const stb = await context.newPage();
  await gehe(stb, await link.inputValue());
  await stb.getByLabel("Name").fill("Kanzlei Personenkonten");
  await stb.getByLabel("E-Mail").fill("personenkonten@example.com");
  await stb.getByLabel("Passwort").fill("kanzlei-passwort-e2e");
  await stb.getByRole("button", { name: "Zugang anlegen" }).click();
  await stb.getByRole("link", { name: "Später" }).click();
  await stb.waitForURL(/\/steuerberatung$/);

  // Debitor 10002 ist noch nicht festgeschrieben: Der Export lehnt ab, und die Steuerberatung liest den Grund
  await stb.getByLabel("Jahr").selectOption(String(jahr));
  await stb.getByRole("link", { name: "DATEV-Buchungsstapel" }).click();
  await expect(stb.getByRole("alert")).toContainText("Der erste Export mit neuen Personenkonten muss vom Inhaber kommen");
  await expect(stb.getByRole("alert")).toContainText("Debitor 10002 (Alpenblick Media AG)");
  await context.close();
});

test("Kundennummer automatisch vergeben", async () => {
  await go("/einstellungen?bereich=rechnungen");
  const karte = page.getByRole("form", { name: "Kundennummern" });
  // Die Nummern der Belege können die Kundennummer enthalten, deshalb steht sie davor, auch mit der Tabulatortaste (#4169)
  const inhalt = page.locator(".settings-content");
  await expect(inhalt.getByRole("heading", { level: 2 }).first()).toHaveText("Kundennummern");
  await expect(inhalt.getByRole("heading", { level: 2 }).nth(1)).toHaveText(/^Rechnungsnummern/);
  await karte.getByRole("button", { name: "Kundennummern speichern" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("form", { name: /^Rechnungsnummern/ }).getByLabel("Nächste laufende Nummer")).toBeFocused();
  await karte.getByLabel("Format").fill("K {NNNN}");
  await expect(karte.getByText(/Buchstaben, Ziffern/)).toBeVisible();
  await karte.getByLabel("Format").fill("K-{NNNN}");
  await expect(karte).toContainText("Nächste: K-0001");
  await karte.getByRole("button", { name: "Kundennummern speichern" }).click();
  await expect(karte.getByRole("status")).toContainText("automatisch vergeben");

  await go("/kontakte/neu");
  await expect(page.getByText("voraussichtlich K-0001")).toBeVisible();
  await page.getByLabel("Name oder Firma").fill("Nummernkreis Testkunde");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await expect(page.getByLabel("Kundennummer")).toHaveValue("K-0001");
  // Archivieren und abschalten: Die folgenden Tests rechnen mit den Kontakten und Nummern von Hand
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
  await go("/einstellungen?bereich=rechnungen");
  await karte.getByLabel("Format").fill("");
  await karte.getByRole("button", { name: "Kundennummern speichern" }).click();
  await expect(karte.getByRole("status")).toContainText("von Hand");
});

test("Kunde mit Rechnungen auf Englisch", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Harbour Labs Ltd");
  await page.getByLabel("Ort").fill("London");
  await page.getByRole("combobox", { name: /^Sprache von Rechnungen/ }).selectOption("en");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  await go("/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  const sprache = page.getByRole("combobox", { name: /^Sprache/ });
  await expect(sprache).toHaveText("Deutsch");
  await kundeWaehlen(page, "Harbour Labs Ltd · London");
  await expect(sprache).toHaveText("Englisch");
  await expect(editorAbschnittKopf(page, "Rechnungsart, E-Rechnung und Sprache")).toContainText("Rechnung, ZUGFeRD, Englisch");
  // Die Vorschau zeigt das englische Blatt, nicht mehr nur den Aufbau
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText("Invoice");
});

test("Unsere Lieferantennummer beim Kunden steht im Kopf der Rechnung (#711)", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Wohnbau Nord eG");
  await page.getByLabel("Ort").fill("Lübeck");
  // Die Nummer steht in „Weitere Angaben“ (#1253): zugeklappt geht sie mit dem Speichern und steht in der Überschrift
  const bereich = page.locator("details.weitere-angaben");
  await weitereAngabenOeffnen(page);
  await page.getByLabel("Unsere Lieferantennummer bei diesem Kunden").fill("70815");
  await bereich.locator("summary").click();
  await expect(bereich).toHaveJSProperty("open", false);
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await expect(bereich.locator("summary")).toContainText("Unsere Lieferantennummer 70815");
  await weitereAngabenOeffnen(page);
  await expect(page.getByLabel("Unsere Lieferantennummer bei diesem Kunden")).toHaveValue("70815");
  // Die eigene Lieferantennummer (Gegenrichtung) bleibt leer
  await expect(page.getByLabel("Lieferantennummer", { exact: true })).toHaveValue("");
  const kontakt = page.url();

  await go("/rechnungen/neu");
  await kundeWaehlen(page, "Wohnbau Nord eG · Lübeck");
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText("Lieferantennummer: 70815");
  // Archivieren: Die folgenden Tests rechnen nicht mit diesem Kunden
  await go(kontakt);
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt bearbeiten: Die Meldung „Gespeichert.“ bleibt nach dem Speichern stehen", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Speicher Testkunde GmbH");
  await page.getByLabel("Ort").fill("Bremen");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  await page.getByLabel("Ort").fill("Hamburg");
  const speichern = serverAufrufe(page);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  // Nach dem Speichern lädt die Seite die neue Version und baut das Formular neu auf; die Meldung darf dabei nicht verschwinden
  await expect(page.getByText("Version 2")).toBeVisible();
  const meldung = page.getByRole("form", { name: "Kontakt" }).getByText("Gespeichert. Die vorige Fassung bleibt als Version erhalten.");
  await expect(meldung).toBeVisible();
  await expect(page.getByLabel("Ort")).toHaveValue("Hamburg");
  // Auch wenn Speichern und Neuladen ganz durch sind, nicht nur für einen Augenblick
  await speichern.fertig();
  await expect(meldung).toBeVisible();
  // Archivieren: Die folgenden Tests rechnen nicht mit diesem Kunden
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt bearbeiten: Eingaben direkt nach dem Speichern bleiben erhalten (#1824)", async () => {
  await go("/kontakte/neu");
  const name = page.getByLabel("Name oder Firma");
  await name.fill("Sperre Testkunde GmbH");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  await name.fill("Sperre Testkunde gespeichert");
  await eingabeNachAktion(page, {
    aktion: page.getByRole("button", { name: "Speichern", exact: true }),
    feld: page.getByLabel("Ort"),
    text: "Gleich danach getippt",
    neuGeladen: page.getByRole("heading", { name: "Sperre Testkunde gespeichert", level: 1 }),
  });
});

test("Kontakt bearbeiten: Speichern schlägt fehl, der Fokus steht danach wieder im Feld (#1824)", async () => {
  // Der Kontakt aus dem Test davor
  await fokusNachFehlschlag(page, page.getByLabel("Ort"));
  // Archivieren: Die folgenden Tests rechnen nicht mit diesem Kunden
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt: Land aus der Liste, Adresszusatz und PLZ je Land (#914)", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Grachtenwerk BV");
  await page.getByLabel("Adresszusatz").fill("Afdeling Inkoop");
  await page.getByLabel("Straße und Hausnummer").fill("Keizersgracht 123");
  const plz = page.getByLabel("PLZ", { exact: true });
  await plz.fill("1015 CJ");
  await page.getByLabel("Ort", { exact: true }).fill("Amsterdam");

  // In Deutschland, der Vorgabe, hat die PLZ fünf Ziffern: Der Fehler steht am Feld, der Fokus geht hinein
  await expect(plz).toHaveAttribute("inputmode", "numeric");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(plz).toBeFocused();
  await expect(plz).toHaveAccessibleDescription("Eine deutsche PLZ hat fünf Ziffern, etwa 93047.");

  // Nach Name gesucht; mit den Niederlanden ist die PLZ frei und der Fehler verschwindet
  const land = page.getByRole("combobox", { name: "Land", exact: true });
  await land.fill("Nieder");
  await trefferliste(page)
    .getByRole("option", { name: /^Niederlande/ })
    .click();
  await expect(land).toHaveValue("Niederlande");
  await expect(plz).toHaveAttribute("inputmode", "text");
  await expect(plz).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  // Gespeichert ist der Code; nach dem Neuladen steht wieder der Name im Feld
  await go(new URL(page.url()).pathname);
  await expect(page.getByRole("combobox", { name: "Land", exact: true })).toHaveValue("Niederlande");
  await expect(page.locator('input[name="land"]')).toHaveValue("NL");
  await expect(page.getByLabel("Adresszusatz")).toHaveValue("Afdeling Inkoop");
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt mit beiden Rollen trägt DATEV-Debitor und -Kreditor, eine vergebene Nummer meldet das Formular (#327)", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Musterpartner GmbH");
  await page.getByLabel("Lieferant", { exact: true }).check();
  await page.getByLabel("Kundennummer").fill("K-42");
  await weitereAngabenOeffnen(page);
  await page.getByLabel("DATEV-Debitor").fill("10042");
  await page.getByLabel("DATEV-Kreditor").fill("70087");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await expect(page.getByLabel("Kundennummer")).toHaveValue("K-42");
  await expect(page.locator("details.weitere-angaben > summary")).toContainText("DATEV-Debitor 10042 · DATEV-Kreditor 70087");
  await weitereAngabenOeffnen(page);
  await expect(page.getByLabel("DATEV-Debitor")).toHaveValue("10042");
  await expect(page.getByLabel("DATEV-Kreditor")).toHaveValue("70087");
  // Archivieren: Die folgenden Tests rechnen nicht mit einem Lieferanten
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();

  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Zweiter Partner");
  await weitereAngabenOeffnen(page);
  await page.getByLabel("DATEV-Debitor").fill("70087");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByText("Debitor: 10000 bis 69999 (fünfstellig, nach DATEV-Kontenrahmen)")).toBeVisible();
  await page.getByLabel("DATEV-Debitor").fill("10042");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  // Die Meldung steht am Feld, mit Link zum Kontakt, der die Nummer hat; der Fokus steht im Feld
  const debitor = page.getByLabel("DATEV-Debitor", { exact: true });
  await expect(debitor).toBeFocused();
  await expect(debitor).toHaveAttribute("aria-invalid", "true");
  await expect(debitor).toHaveAccessibleDescription(/^Debitor 10042 hat schon „Musterpartner GmbH“\./);
  const link = page.getByRole("link", { name: "Kontakt öffnen" });
  const andererTab = page.waitForEvent("popup");
  await link.click();
  const anderer = await andererTab;
  await expect(anderer.getByRole("heading", { level: 1, name: "Musterpartner GmbH" })).toBeVisible();
  await anderer.close();
  // Tippen nimmt die Meldung weg
  await debitor.fill("10043");
  await expect(debitor).not.toHaveAttribute("aria-invalid", "true");
  await expect(link).toHaveCount(0);
});

test("Kontakt: Personenkonten folgen der Rolle, „Nummer vergeben“ nimmt die nächste freie beim Speichern (#1439)", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Vergabe Lieferant GmbH");
  await weitereAngabenOeffnen(page);
  const debitor = page.getByLabel("DATEV-Debitor", { exact: true });
  const kreditor = page.getByLabel("DATEV-Kreditor", { exact: true });
  const vergeben = page.getByRole("button", { name: "Nummer vergeben: Kreditor" });
  await expect(debitor).toBeVisible();
  await expect(kreditor).toBeHidden();
  await page.getByLabel("Lieferant", { exact: true }).check();
  await page.getByLabel("Kunde", { exact: true }).uncheck();
  await expect(debitor).toBeHidden();
  await expect(kreditor).toHaveAttribute("placeholder", /^nächste freie: 7\d{4}$/);
  const vorschlag = (await kreditor.getAttribute("placeholder"))!.replace(/\D/g, "");

  // Der Knopf trägt den Vorschlag ein und gibt den Fokus ans Feld; wer weitertippt, trägt selbst eine Nummer ein
  await vergeben.click();
  await expect(kreditor).toHaveValue(vorschlag);
  await expect(kreditor).toBeFocused();
  await expect(kreditor).toHaveAccessibleDescription(/Haben vergibt die Nummer beim Speichern\./);
  await expect(vergeben).toHaveCount(0);
  // Neben einer getippten Nummer fehlt er: Der Klick ersetzte sie
  await kreditor.fill("71234");
  await expect(vergeben).toHaveCount(0);
  await kreditor.fill("");
  await vergeben.click();

  // Inzwischen nimmt ein anderer Kontakt die vorgeschlagene Nummer: Vergeben wird beim Speichern die nächste freie
  const zweite = await page.context().newPage();
  await gehe(zweite, "/kontakte/neu");
  await zweite.getByLabel("Name oder Firma").fill("Schneller Lieferant GmbH");
  await zweite.getByLabel("Lieferant", { exact: true }).check();
  await weitereAngabenOeffnen(zweite);
  await zweite.getByLabel("DATEV-Kreditor", { exact: true }).fill(vorschlag);
  await zweite.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(zweite.getByRole("heading", { name: "Versionen" })).toBeVisible();
  // Archivieren wie oben; die Nummer behält auch ein archivierter Kontakt
  await zweite.getByRole("button", { name: "Archivieren" }).click();
  await expect(zweite.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
  await zweite.close();
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await expect(page.locator("details.weitere-angaben > summary")).toContainText(`DATEV-Kreditor ${Number(vorschlag) + 1}`);

  // Rolle gewechselt: Das Feld verschwindet, die Nummer bleibt am Kontakt
  await page.getByLabel("Kunde", { exact: true }).check();
  await page.getByLabel("Lieferant", { exact: true }).uncheck();
  await weitereAngabenOeffnen(page);
  await expect(kreditor).toBeHidden();
  await expect(page.getByText(`DATEV-Kreditor ${Number(vorschlag) + 1} bleibt gespeichert;`)).toBeVisible();
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await page.getByLabel("Lieferant", { exact: true }).check();
  await weitereAngabenOeffnen(page);
  await expect(kreditor).toHaveValue(String(Number(vorschlag) + 1));
  // Scheitert das nächste Speichern an der Nummer, steht nur die Meldung am Feld da, nicht mehr „Gespeichert“
  const gespeichert = page.getByText("Gespeichert. Die vorige Fassung bleibt als Version erhalten.");
  await expect(gespeichert).toBeVisible();
  await kreditor.fill(vorschlag);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(kreditor).toHaveAccessibleDescription(new RegExp(`^Kreditor ${vorschlag} hat schon „Schneller Lieferant GmbH“`));
  await expect(gespeichert).toHaveCount(0);
  await page.getByLabel("Lieferant", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt: Nach einem gescheiterten Speichern meldet das Korrigieren der Nummer nicht wieder „Gespeichert“ (#1439)", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Korrektur Kunde GmbH");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await page.getByRole("button", { name: "Speichern" }).click();
  const gespeichert = page.getByText("Gespeichert. Die vorige Fassung bleibt als Version erhalten.");
  await expect(gespeichert).toBeVisible();
  await weitereAngabenOeffnen(page);
  const debitor = page.getByLabel("DATEV-Debitor", { exact: true });
  // 10042 trägt die Musterpartner GmbH
  await debitor.fill("10042");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(debitor).toHaveAccessibleDescription(/^Debitor 10042 hat schon/);
  await expect(gespeichert).toHaveCount(0);
  await debitor.fill("10044");
  await expect(debitor).not.toHaveAttribute("aria-invalid", "true");
  // Die neue Nummer ist noch nicht gespeichert, der letzte Versuch ist gescheitert
  await expect(gespeichert).toHaveCount(0);
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt: Mit dem Schalter beim DATEV-Export kommt der Debitor aus der Kundennummer und folgt ihr bis zum Speichern (#4174)", async () => {
  const card = page.getByRole("form", { name: "DATEV-Export" });
  const schalter = card.getByRole("checkbox", { name: "Debitor und Kreditor aus Kunden- und Lieferantennummer" });
  const schalten = async (an: boolean) => {
    await go("/einstellungen?bereich=export");
    await card.getByLabel("Beraternummer").fill("29098");
    await card.getByLabel("Mandantennummer").fill("55003");
    await schalter.setChecked(an);
    await card.getByRole("button", { name: "Speichern" }).click();
    await expect(card.getByRole("status")).toHaveText("Gespeichert.");
  };
  await schalten(true);

  // Unter den schon vergebenen Debitoren, damit die fortlaufende Vergabe der folgenden Tests gleich weiterzählt
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Nummerngleich GmbH");
  await page.getByLabel("Kundennummer", { exact: true }).fill("10023");
  await weitereAngabenOeffnen(page);
  const debitor = page.getByLabel("DATEV-Debitor", { exact: true });
  await expect(debitor).toHaveAttribute("placeholder", "wie Kundennr.: 10023");
  await page.getByRole("button", { name: "Nummer vergeben: Debitor" }).click();
  await expect(debitor).toHaveValue("10023");
  await page.getByLabel("Kundennummer", { exact: true }).fill("10024");
  await expect(debitor).toHaveValue("10024");
  // Zugeklappt folgt auch die Überschrift
  const summary = page.locator("details.weitere-angaben > summary");
  await summary.click();
  await page.getByLabel("Kundennummer", { exact: true }).fill("10026");
  await expect(summary).toContainText("DATEV-Debitor 10026");
  await page.getByLabel("Kundennummer", { exact: true }).fill("10024");
  await expect(summary).toContainText("DATEV-Debitor 10024");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await go(new URL(page.url()).pathname);
  await expect(page.locator("details.weitere-angaben > summary")).toContainText("DATEV-Debitor 10024");
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();

  await schalten(false);
});

test("Kontakt: Auch der Dialog im Rechnungsentwurf schlägt die Kundennummer vor, die Haben beim Anlegen vergibt (#4174)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const [vorher] = await sql<{ format: string; next: number }[]>`select customer_number_format as format, customer_number_next as next from company`;
  try {
    await sql`update company set datev_personenkonto_aus_nummer = true, customer_number_format = '{NNNNN}', customer_number_next = 10050`;
    await go("/rechnungen/neu");
    await neuenKontaktOeffnen(page);
    const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
    await dialog.locator("details.weitere-angaben > summary").click();
    const debitor = dialog.getByLabel("DATEV-Debitor", { exact: true });
    await expect(debitor).toHaveAttribute("placeholder", "nächste freie: 10050");
    await dialog.getByLabel("Kundennummer", { exact: true }).fill("10024x");
    await expect(debitor).not.toHaveAttribute("placeholder", "nächste freie: 10050");
    await dialog.getByLabel("Kundennummer", { exact: true }).fill("");
    await expect(debitor).toHaveAttribute("placeholder", "nächste freie: 10050");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
  } finally {
    await sql`update company set datev_personenkonto_aus_nummer = false, customer_number_format = ${vorher!.format}, customer_number_next = ${vorher!.next}`;
    await sql.end();
  }
});

test("Kontakt: Weitere Angaben sind zu und zeigen Gesetztes, ein Fehler darin klappt sie auf, zugeklappt geht nichts verloren (#1253)", async () => {
  await go("/kontakte/neu");
  const bereich = page.locator("details.weitere-angaben");
  await expect(bereich).toHaveJSProperty("open", false);
  await expect(bereich.locator("summary")).toContainText("DATEV-Konten, Zahlungsziel, Skonto");
  await page.getByLabel("Name oder Firma").fill("Landesamt Nord");
  await weitereAngabenOeffnen(page);
  await page.getByLabel("Leitweg-ID").fill("991-01234-44");
  await page.getByLabel("DATEV-Debitor").fill("123");
  await bereich.locator("summary").click();
  await expect(bereich).toHaveJSProperty("open", false);
  await expect(bereich.locator("summary")).toContainText("Leitweg-ID gesetzt");

  // Der Fehler steht im zugeklappten Bereich: Er klappt auf
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByText("Debitor: 10000 bis 69999 (fünfstellig, nach DATEV-Kontenrahmen)")).toBeVisible();
  await expect(bereich).toHaveJSProperty("open", true);

  // Zugeklappt gespeichert, sind die Werte da
  await page.getByLabel("DATEV-Debitor").fill("");
  await bereich.locator("summary").click();
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  await expect(bereich.locator("summary")).toContainText("Leitweg-ID gesetzt");
  await weitereAngabenOeffnen(page);
  await expect(page.getByLabel("Leitweg-ID")).toHaveValue("991-01234-44");
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt: Meldung des Servers zu Leitweg-ID und Stundensatz klappt Weitere Angaben auf und setzt den Fokus (#1253)", async () => {
  for (const [feld, wert] of [
    ["Leitweg-ID", "9".repeat(47)],
    ["Stundensatz (€, optional)", "100000,01"],
  ] as const) {
    await go("/kontakte/neu");
    const bereich = page.locator("details.weitere-angaben");
    await page.getByLabel("Name oder Firma").fill("Review Amt");
    await weitereAngabenOeffnen(page);
    await page.getByLabel(feld).fill(wert);
    await bereich.locator("summary").click();
    await expect(bereich).toHaveJSProperty("open", false);
    await page.getByRole("button", { name: "Kontakt anlegen" }).click();
    await expect(page.getByText(/höchstens/)).toBeVisible();
    await expect(bereich, `${feld}: Bereich klappt bei Serverfehler auf`).toHaveJSProperty("open", true);
    await expect(page.getByLabel(feld)).toBeFocused();
  }
});

test("Kunden im Rechnungsentwurf anlegen, ohne die Eingaben zu verlieren (#330)", async () => {
  await go("/rechnungen/neu");
  await bezeichnungFeld(page, 1).fill("Workshop Barrierefreiheit");
  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await neuenKontaktOeffnen(page);
  await expect(dialog).toBeVisible();
  await randImDialog(dialog, [dialog.getByLabel("Name oder Firma"), dialog.getByRole("button", { name: "Kunden anlegen" })]);
  await expect(dialog.getByLabel("Kunde", { exact: true })).toBeChecked();
  await expect(dialog.getByLabel("Lieferant", { exact: true })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Workshop Barrierefreiheit");

  await neuenKontaktOeffnen(page);
  await dialog.getByLabel("Name oder Firma").fill("Dialogkunde GmbH");
  await dialog.getByLabel("Ort").fill("Bremen");
  await dialog.getByRole("button", { name: "Kunden anlegen" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue("Dialogkunde GmbH · Bremen");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Workshop Barrierefreiheit");

  // Nicht speichern; den Kunden archivieren, damit die folgenden Tests mit den bisherigen Kunden rechnen
  await go("/kontakte");
  await page.getByRole("link", { name: /Dialogkunde GmbH/ }).click();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Rechnungsentwurf: Kunden im Dialog anlegen speichert den Entwurf nicht mit (#1835)", async () => {
  // Gespeichert, danach eine Änderung: Ein Absenden des Entwurfs würde wirklich speichern
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("500");
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  await speichern.click();
  await page.waitForURL(/\/rechnungen\/[0-9a-f-]{36}$/);
  await expect(speichern).toBeDisabled();
  const id = page.url().split("/").pop()!;
  await bezeichnungFeld(page, 1).fill("Beratung geändert");
  await expect(speichern).toBeEnabled();

  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const stand = async () => (await sql`select contact_id, updated_at from invoices where id = ${id}`)[0];
    const vorher = await stand();
    const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
    await neuenKontaktOeffnen(page);
    await dialog.getByLabel("Name oder Firma").fill("Dialogkunde Süd GmbH");
    await dialog.getByLabel("Ort").fill("Passau");
    const aufrufe = serverAufrufe(page);
    await dialog.getByRole("button", { name: "Kunden anlegen" }).click();
    await expect(dialog).toBeHidden();
    await aufrufe.fertig();
    // Der neue Kunde steht im Feld, die Änderung bleibt ungespeichert
    await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveValue("Dialogkunde Süd GmbH · Passau");
    await expect(bezeichnungFeld(page, 1)).toHaveValue("Beratung geändert");
    await expect(speichern).toBeEnabled();
    expect(await stand()).toEqual(vorher);
  } finally {
    await sql.end();
  }

  // Den Entwurf löschen und den Kunden archivieren, damit die folgenden Tests mit den bisherigen Kunden rechnen
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await expect(page).toHaveURL(/\/rechnungen(?:\?.*)?$/);
  await go("/kontakte");
  await page.getByRole("link", { name: /Dialogkunde Süd GmbH/ }).click();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt: Schnellanlage und Bearbeiten speichern auch zugeklappte Weitere Angaben, ungeänderte bleiben (#1253)", async () => {
  await go("/rechnungen/neu");
  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await neuenKontaktOeffnen(page);
  await dialog.getByLabel("Name oder Firma").fill("Dialog Amt");
  await dialog.getByText("Weitere Angaben").click();
  await dialog.getByLabel("DATEV-Debitor").fill("10077");
  await dialog.getByLabel("Stundensatz (€, optional)").fill("95,50");
  await dialog.getByLabel("Leitweg-ID").fill("991-01234-44");
  await dialog.getByLabel("Standardformat für Rechnungen").selectOption("xrechnung-ubl");
  await dialog.getByRole("combobox", { name: /^Skonto/ }).selectOption("eigen");
  await dialog.getByRole("button", { name: "Skontostufe hinzufügen" }).click();
  await dialog.getByLabel("Stufe 1: Skonto in %").fill("2,5");
  await dialog.getByLabel("Stufe 1: Frist in Tagen").fill("10");
  await dialog.getByText("Weitere Angaben").click();
  await expect(dialog.locator("details.weitere-angaben")).toHaveJSProperty("open", false);
  await dialog.getByRole("button", { name: "Kunden anlegen" }).click();
  await expect(dialog).toBeHidden();

  await go("/kontakte");
  await page.getByRole("link", { name: /Dialog Amt/ }).click();
  const bereich = page.locator("details.weitere-angaben");
  await expect(bereich.locator("summary")).toContainText("DATEV-Debitor 10077 · Stundensatz 95,50 € · Leitweg-ID gesetzt");
  await expect(bereich.locator("summary")).toContainText("Skonto 2,50 % in 10 Tagen");
  // Nur den Namen ändern, Bereich bleibt zu
  await page.getByLabel("Name oder Firma").fill("Dialog Amt Nord");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await weitereAngabenOeffnen(page);
  await expect(page.getByLabel("DATEV-Debitor")).toHaveValue("10077");
  await expect(page.getByLabel("Stundensatz (€, optional)")).toHaveValue("95,50");
  await expect(page.getByLabel("Leitweg-ID")).toHaveValue("991-01234-44");
  await expect(page.getByLabel("Standardformat für Rechnungen")).toHaveValue("xrechnung-ubl");
  await expect(page.getByLabel("Stufe 1: Skonto in %")).toHaveValue("2,50");
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Kontakt: Wechsel ohne Neuladen zu einem Kontakt mit gleicher Version zeigt dessen Angaben, offene Formulare der Karten gehen zu (#1834)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const format = (await sql<{ format: string }[]>`select quote_number_format as format from company where id = 1`)[0]!.format;
  try {
    // Zwei Kunden in Version 1, mit eigenem Angebotskreis, damit auch dessen Karte am Rand steht (#1426)
    await alsE2e(sql, async (tx) => {
      await tx`update company set quote_counter_per_customer = true, quote_number_format = 'AN-{JJJJ}-{KUNDENNR}-{NNN}' where id = 1`;
      await tx`insert into contacts (name, ort, land, kundennummer, hourly_rate_cents, is_customer, is_supplier)
        values ('Wechselkunde Nord', 'Kiel', 'DE', 'WN-1834', 9550, true, false), ('Wechselkunde Süd', 'München', 'DE', 'WS-1834', 12000, true, false)`;
    });
    await go("/kontakte");
    await page.getByRole("link", { name: /Wechselkunde Nord/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Wechselkunde Nord" })).toBeVisible();
    await expect(page.getByLabel("Ort")).toHaveValue("Kiel");
    // Angefangenes in den Karten: Ansprechpartner, Mandat und nächste Angebotsnummer
    await page.getByRole("button", { name: "Ansprechpartner hinzufügen" }).click();
    await page.getByRole("form", { name: "Neuer Ansprechpartner" }).getByLabel("Name").fill("Frau Nord");
    await page.getByRole("button", { name: "Mandat anlegen" }).click();
    await expect(page.getByRole("form", { name: "Neues Mandat" }).getByLabel("Kontoinhaber")).toHaveValue("Wechselkunde Nord");
    const kreis = page.getByRole("form", { name: /^Angebotsnummern dieses Kunden/ });
    await kreis.getByLabel("Nächste laufende Nummer").fill("7");
    await kreis.getByRole("button", { name: "Übernehmen" }).click();
    await expect(kreis.getByRole("status")).toContainText("Nummernkreis gespeichert.");

    // Über die Schnellsuche zum anderen Kunden, ohne Neuladen: Formular und Karten gehören jetzt ihm
    await ueberSchnellsuche(page, "Wechselkunde Süd", /Wechselkunde Süd/);
    await expect(page.getByRole("heading", { level: 1, name: "Wechselkunde Süd" })).toBeVisible();
    const formular = page.getByRole("form", { name: "Kontakt" });
    await expect(formular.getByLabel("Name oder Firma")).toHaveValue("Wechselkunde Süd");
    await expect(formular.getByLabel("Ort")).toHaveValue("München");
    await expect(formular.getByLabel("Kundennummer")).toHaveValue("WS-1834");
    await weitereAngabenOeffnen(page);
    await expect(formular.getByLabel("Stundensatz (€, optional)")).toHaveValue("120,00");
    await expect(page.getByRole("form", { name: "Neuer Ansprechpartner" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ansprechpartner hinzufügen" })).toBeVisible();
    await expect(page.getByRole("form", { name: "Neues Mandat" })).toHaveCount(0);
    await expect(kreis.getByLabel("Nächste laufende Nummer")).toHaveValue("1");
    await expect(kreis.getByRole("status")).toHaveCount(0);
  } finally {
    // Nicht in den Zahlen der folgenden Tests, Angebotsnummern wieder ohne Kreis je Kunde
    await alsE2e(sql, async (tx) => {
      await tx`update contacts set archived_at = now() where kundennummer in ('WN-1834', 'WS-1834')`;
      await tx`update company set quote_counter_per_customer = false, quote_number_format = ${format} where id = 1`;
    });
    await sql.end();
  }
});

test("Kontakt: Beim Wechsel ohne Neuladen bleiben „Gespeichert.“ und ein Fehler des vorigen Kontakts nicht stehen (#1839)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const ost = page.getByRole("heading", { level: 1, name: "Meldekunde Ost" });
  const gespeichert = page.getByRole("form", { name: "Kontakt" }).getByRole("status").filter({ hasText: "Gespeichert." });
  const fehler = page.getByRole("alert");
  try {
    await alsE2e(
      sql,
      (tx) => tx`insert into contacts (name, ort, land, kundennummer, is_customer, is_supplier)
        values ('Meldekunde Ost', 'Rostock', 'DE', 'MO-1839', true, false), ('Meldekunde West', 'Aachen', 'DE', 'MW-1839', true, false)`,
    );
    await go("/kontakte");
    await ueberSchnellsuche(page, "Meldekunde Ost", /Meldekunde Ost/);
    await expect(ost).toBeVisible();
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(gespeichert).toBeVisible();

    // Beim anderen Kontakt scheitert das Archivieren: Die Meldung steht über der Seite
    await ueberSchnellsuche(page, "Meldekunde West", /Meldekunde West/);
    await expect(page.getByRole("heading", { level: 1, name: "Meldekunde West" })).toBeVisible();
    await expect(gespeichert).toHaveCount(0);
    const abbrechen = (route: Route) => (route.request().method() === "POST" ? route.abort() : route.continue());
    await page.route(/_serverFn/, abbrechen);
    await page.getByRole("button", { name: "Archivieren" }).click();
    await expect(fehler).toBeVisible();
    await page.unroute(/_serverFn/, abbrechen);

    // Zurück zum ersten: weder dessen „Gespeichert.“ von vorhin noch der Fehler des anderen
    await ueberSchnellsuche(page, "Meldekunde Ost", /Meldekunde Ost/);
    await expect(ost).toBeVisible();
    await expect(fehler).toHaveCount(0);
    await expect(gespeichert).toHaveCount(0);
  } finally {
    // Nicht in den Zahlen der folgenden Tests
    await alsE2e(sql, (tx) => tx`update contacts set archived_at = now() where kundennummer in ('MO-1839', 'MW-1839')`);
    await sql.end();
  }
});

test("Abweichender Zahlungsempfänger: prüfen, im Entwurf behalten und wieder entfernen (#1966)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Beratungsleistung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  const section = await editorAbschnittOeffnen(page, "Zahlung");
  const toggle = section.getByRole("checkbox", { name: "Abweichender Zahlungsempfänger" });
  const name = section.getByLabel("Name des Zahlungsempfängers");
  const iban = section.getByLabel("IBAN des Zahlungsempfängers");
  const kontoinhaber = section.getByLabel("Kontoinhaber des Zahlungskontos (optional)");
  const vermerk = section.getByLabel("Abtretungsvermerk");
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  const text = "Die Forderung ist an Muster Factoring abgetreten.";
  const vorschau = page.getByLabel("Vorschau der Rechnung");

  await expect(toggle).not.toBeChecked();
  await toggle.focus();
  await page.keyboard.press("Space");
  await erwartenValidierung();
  await name.fill("Muster Factoring GmbH");
  await iban.fill("DE88370400440532013000");
  await kontoinhaber.fill("Muster Factoring Zahlstelle");
  await vermerk.fill(text);
  await speichern.click();
  await expect(iban).toBeFocused();
  await expect(iban).toHaveAccessibleDescription(/gültige IBAN/);
  await iban.fill("DE89370400440532013000");
  await expect(vorschau).toContainText(text);
  await speichern.click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);

  await go(new URL(page.url()).pathname);
  await editorAbschnittOeffnen(page, "Zahlung");
  await expect(toggle).toBeChecked();
  await expect(name).toHaveValue("Muster Factoring GmbH");
  await expect(iban).toHaveValue("DE89 3704 0044 0532 0130 00");
  await expect(kontoinhaber).toHaveValue("Muster Factoring Zahlstelle");
  await expect(vermerk).toHaveValue(text);

  await toggle.uncheck();
  await expect(vorschau).not.toContainText(text);
  await speichern.click();
  await expect(page.getByText("Entwurf gespeichert.")).toBeVisible();
  await go(new URL(page.url()).pathname);
  await editorAbschnittOeffnen(page, "Zahlung");
  await expect(toggle).not.toBeChecked();
  await expect(name).toHaveCount(0);

  async function erwartenValidierung() {
    await editorAbschnittKopf(page, "Zahlung").click();
    await speichern.click();
    await expect(name).toBeFocused();
    await expect(name).toHaveAccessibleDescription(/Namen des Zahlungsempfängers/);
    await expect(page).toHaveURL(/\/rechnungen\/neu$/);
  }
});

test("Teilleistung ohne Leistungsdatum: Entwurf speichern nennt das Feld (Review #974)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await editorAbschnittOeffnen(page, "Rechnungsart, E-Rechnung und Sprache");
  await pickOption(page.getByLabel("Rechnungsart", { exact: true }), "Abschlagsrechnung");
  await page.getByRole("checkbox", { name: "Teilleistung bereits erbracht" }).check();
  await bezeichnungFeld(page, 1).fill("1. Abschlag");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("1000");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  // Bisher hielt der Browser über required an; mit noValidate nennt useSubmitCheck das Feld
  await expect(page.getByLabel("Leistung von", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Leistung von", { exact: true })).toHaveAccessibleDescription(/Teilleistung/);
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
});

test("Festschreiben ohne Kunden nennt den Kunden am Feld statt der Rückfrage (Review #974)", async () => {
  await go("/rechnungen/neu");
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  await page.locator(".main > .page-head").getByRole("button", { name: "Festschreiben" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toBeFocused();
  await expect(page.getByRole("combobox", { name: "Kunde", exact: true })).toHaveAccessibleDescription("Wähle den Kunden.");
});

test("Entwurf speichern nennt bei einem anderen Fehler nicht den fehlenden Kunden, Festschreiben schon", async () => {
  await go("/rechnungen/neu");
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  await editorAbschnittOeffnen(page, "Zahlung");
  const ziel = page.getByLabel("Zahlungsziel in Tagen", { exact: true });
  await page.getByLabel("Rechnungsdatum", { exact: true }).fill("2026-12-10");
  await expect(ziel).toHaveAttribute("type", "number");
  await expect(ziel).toHaveAttribute("min", "0");
  await expect(ziel).toHaveAttribute("max", "120");
  await expect(ziel).toHaveAttribute("step", "1");
  const vorschau = page.getByLabel("Vorschau der Rechnung");
  await ziel.fill("0");
  await expect(ziel).toHaveAccessibleDescription("fällig 10.12.2026");
  await expect(vorschau).toContainText("bis zum 10.12.2026");
  await ziel.fill("120");
  await expect(ziel).toHaveAccessibleDescription("fällig 09.04.2027");
  await expect(vorschau).toContainText("bis zum 09.04.2027");
  for (const wert of ["121", "-5", "1.5"]) {
    await ziel.fill(wert);
    await expect(ziel).toHaveAttribute("aria-invalid", "true");
    await expect(ziel).not.toHaveAccessibleDescription(/fällig/);
    await expect(ziel).toHaveAccessibleDescription("Ganze Tage von 0 bis 120.");
    await expect(vorschau).not.toContainText("Bitte überweisen");
  }
  await ziel.fill("14");
  await expect(ziel).toHaveAccessibleDescription("fällig 24.12.2026");
  await expect(vorschau).toContainText("bis zum 24.12.2026");
  // Die Überschrift des Abschnitts nennt Zahlungsart, Ziel und Fälligkeit, mit Komma getrennt (#355)
  await expect(editorAbschnittKopf(page, "Zahlung")).toContainText("Überweisung, 14 Tage, fällig 24.12.2026");
  await ziel.fill("200");
  // Über 120 Tage bleibt die Fälligkeit leer, statt auf das Rechnungsdatum zu springen (#2849)
  await expect(ziel).not.toHaveAccessibleDescription(/fällig/);
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  // Ein Entwurf darf ohne Kunden gespeichert werden: der Kunde ist dabei kein Fehler, nur das Zahlungsziel
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(ziel).toBeFocused();
  await expect(ziel).toHaveAccessibleDescription(/ganzen Tagen von 0 bis 120/);
  await expect(kunde).not.toHaveAttribute("aria-invalid", "true");
  await expect(kunde).not.toHaveAccessibleDescription(/Wähle den Kunden/);
  // Festschreiben braucht den Kunden: jetzt steht er am Feld
  await page.locator(".main > .page-head").getByRole("button", { name: "Festschreiben" }).click();
  await expect(kunde).toHaveAccessibleDescription("Wähle den Kunden.");
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
});

test("Zahlungsziel mit unvollständiger negativer Zahl bleibt ungültig", async () => {
  await go("/rechnungen/neu");
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  await editorAbschnittOeffnen(page, "Zahlung");
  const ziel = page.getByLabel("Zahlungsziel in Tagen", { exact: true });
  await ziel.fill("");
  await ziel.pressSequentially("-");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
  await expect(ziel).toBeFocused();
  await expect(ziel).toHaveAccessibleDescription(/ganzen Tagen von 0 bis 120/);
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/kontakte", "/rechnungen"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
