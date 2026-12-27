import { expect, type Page, test } from "@playwright/test";
import type postgres from "postgres";
import { testClient } from "../src/server/test-db-client.ts";
import { gehe, warteAufHydrierung, warteAufSeite } from "./warten.ts";
import { YEAR } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, editorMenue, INVOICES, kundeWaehlen, ohneAxeVerstoesse, rechnungFestschreiben } from "./einrichtung.ts";
import { editorAbschnittKopf, editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { abzugEinspielen } from "./abzug.ts";
import { bezeichnungFeld } from "./positionen.ts";

/**
 * Abschnitt von rechnungen (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Lieferanschriften, Löschen von Kontakten und Ansprechpartnern, Sammelkontakt, Zahlungsempfänger und Rechnungsliste.
 * Kontakte und Rechnungsentwurf prüft rechnungen-kontakte.spec.ts.
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-liste" satisfies Durchlauf;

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

test("Lieferanschriften am Kontakt: anlegen mit Vorgabe, im Entwurf wählen, als Kopie gespeichert, am Handy ändern und löschen (#913)", async () => {
  await go("/kontakte");
  const kontakt = (await page.getByRole("link", { name: "Rheinpixel GmbH" }).first().getAttribute("href"))!;
  await go(kontakt);
  const karte = page.getByRole("region", { name: "Lieferanschriften" });
  await expect(karte).toContainText("Noch keine Lieferanschrift.");

  // Ungespeicherte Eingaben im Kontaktformular bleiben stehen, wenn die Karte daneben speichert
  await page.getByRole("button", { name: "Telefonnummer hinzufügen" }).click();
  const telefon = page.getByLabel("Telefonnummer 1", { exact: true });
  await telefon.fill("+49 221 987654");
  // Abbrechen gibt den Fokus an den Knopf zurück, Öffnen setzt ihn ins erste Feld
  const hinzufuegen = karte.getByRole("button", { name: "Lieferanschrift hinzufügen" });
  await hinzufuegen.click();
  await expect(karte.getByLabel("Empfänger")).toBeFocused();
  await karte.getByRole("button", { name: "Abbrechen" }).click();
  await expect(hinzufuegen).toBeFocused();
  // Ohne Angaben nennt das Formular die fehlenden Felder und setzt den Fokus auf das erste
  await hinzufuegen.click();
  await karte.getByRole("button", { name: "Lieferanschrift anlegen" }).click();
  await expect(karte.getByLabel("Empfänger")).toBeFocused();
  await expect(karte.getByText("Trag den Ort der Lieferanschrift ein.")).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
  // Die erste ist gleich die Vorgabe
  await expect(karte.getByLabel("Vorgabe für neue Belege")).toBeChecked();
  await karte.getByLabel("Empfänger").fill("Rheinpixel GmbH, Lager Deutz");
  await karte.getByLabel("Adresszusatz (optional)").fill("Tor 3");
  await karte.getByLabel("Straße und Hausnummer").fill("Deutz-Mülheimer Str. 9");
  await karte.getByLabel("PLZ").fill("51063");
  await karte.getByLabel("Ort").fill("Köln");
  await karte.getByRole("button", { name: "Lieferanschrift anlegen" }).click();
  await expect(karte.getByText("Lieferanschrift „Rheinpixel GmbH, Lager Deutz“ angelegt.")).toBeVisible();
  await expect(hinzufuegen).toBeFocused();
  await expect(telefon).toHaveValue("+49 221 987654");
  await telefon.fill("");
  await hinzufuegen.click();
  await expect(karte.getByLabel("Vorgabe für neue Belege")).not.toBeChecked();
  await karte.getByLabel("Empfänger").fill("Baustelle Rheinauhafen");
  await karte.getByLabel("Straße und Hausnummer").fill("Harry-Blum-Platz 2");
  await karte.getByLabel("PLZ").fill("50678");
  await karte.getByLabel("Ort").fill("Köln");
  await karte.getByRole("button", { name: "Lieferanschrift anlegen" }).click();
  await expect(karte.getByText("Lieferanschrift „Baustelle Rheinauhafen“ angelegt.")).toBeVisible();
  await expect(karte.getByText("Vorgabe", { exact: true })).toHaveCount(1);

  // Rechnung schreiben: die Vorgabe steht drin, die andere gespeicherte ist wählbar und geht in die Vorschau
  await page.locator(".main > .page-head").getByRole("link", { name: "Rechnung schreiben" }).click();
  await page.waitForURL(/\/rechnungen\/neu\?kunde=[0-9a-f-]{36}$/);
  // Zugeklappt nennt die Überschrift die gewählte Lieferanschrift (#355)
  await expect(editorAbschnittKopf(page, "Bestellung und Lieferung")).toContainText("Lieferanschrift");
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await expect(page.getByLabel("Gespeicherte Anschrift", { exact: true })).toBeChecked();
  const auswahl = page.getByRole("combobox", { name: "Gespeicherte Lieferanschrift" });
  await expect(auswahl).toHaveText(/Rheinpixel GmbH, Lager Deutz/);
  // Kundenwechsel im Entwurf: ein Kunde ohne Lieferanschriften setzt zurück auf „Wie Rechnungsanschrift“, zurück kommt die Vorgabe
  await kundeWaehlen(page, "Nordwerk Software GmbH · Hamburg");
  await expect(page.getByLabel("Wie Rechnungsanschrift", { exact: true })).toBeChecked();
  await expect(page.getByLabel("Gespeicherte Anschrift", { exact: true })).toHaveCount(0);
  await kundeWaehlen(page, "Rheinpixel GmbH · Köln");
  await expect(page.getByLabel("Gespeicherte Anschrift", { exact: true })).toBeChecked();
  await expect(auswahl).toHaveText(/Rheinpixel GmbH, Lager Deutz/);
  await auswahl.click();
  await page.getByRole("option", { name: /Baustelle Rheinauhafen/ }).click();
  await expect(page.getByText("Harry-Blum-Platz 2, 50678 Köln")).toBeVisible();
  expect(await axeVerstoesse(page)).toEqual([]);
  await bezeichnungFeld(page, 1).fill("Montage vor Ort");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("500");
  await expect(page.getByLabel("Vorschau der Rechnung")).toContainText("Harry-Blum-Platz 2");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  const entwurf = page.url();
  await warteAufSeite(page);
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await expect(auswahl).toHaveText(/Baustelle Rheinauhafen/);

  // Am Handy: die gespeicherte am Kontakt ändern; der Entwurf behält seine Kopie, jetzt als „Abweichende Lieferanschrift“
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 812 });
  // Am Handy ohne axe-Verstöße, dunkel; neu geladen wie kontrasteInThemes, ohne Übergang der Farben
  await page.evaluate(() => localStorage.setItem("haben-modus", "dunkel"));
  await go(kontakt);
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.evaluate(() => localStorage.removeItem("haben-modus"));
  await go(kontakt);
  const aendern = karte.getByRole("button", { name: "Baustelle Rheinauhafen ändern" });
  await aendern.click();
  const strasse = karte.getByLabel("Straße und Hausnummer");
  await strasse.scrollIntoViewIfNeeded();
  await expect(strasse).toBeInViewport();
  await strasse.fill("Harry-Blum-Platz 4");
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByText("Lieferanschrift „Baustelle Rheinauhafen“ gespeichert.")).toBeVisible();
  await expect(aendern).toBeFocused();
  await go(entwurf);
  await editorAbschnittOeffnen(page, "Bestellung und Lieferung");
  await expect(page.getByLabel("Abweichende Lieferanschrift", { exact: true })).toBeChecked();
  await expect(page.getByLabel("Straße und Hausnummer")).toHaveValue("Harry-Blum-Platz 2");
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);

  // Löschen fragt nach; danach steht wieder „Noch keine Lieferanschrift.“
  await go(kontakt);
  for (const name of ["Rheinpixel GmbH, Lager Deutz", "Baustelle Rheinauhafen"]) {
    await karte.getByRole("button", { name: `${name} löschen` }).click();
    await bestaetigen(page, "Löschen");
    await expect(karte.getByText(`Lieferanschrift „${name}“ gelöscht.`)).toBeVisible();
    await expect(hinzufuegen).toBeFocused();
  }
  await expect(karte).toContainText("Noch keine Lieferanschrift.");
  await page.setViewportSize(desktop);
});

test("Ansprechpartner löschen: mit Rückfrage und nur ohne Angebot und Rechnung, sonst bleibt Deaktivieren (#3832)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  let kontakt = "";
  let max = "";
  const rechnungFuer = (tx: postgres.TransactionSql, person: string) =>
    tx`insert into invoices (contact_id, contact_person_id, issue_date, due_date) values (${kontakt}, ${person}, ${`${YEAR}-01-10`}, ${`${YEAR}-01-24`})`;
  try {
    await alsE2e(sql, async (tx) => {
      kontakt = (await tx`insert into contacts (name, is_customer) values ('Löschkunde GmbH', true) returning id`)[0]!.id;
      const personen = await tx`insert into contact_persons (contact_id, name, created_by)
        values (${kontakt}, 'Erika Muster', 'e2e'), (${kontakt}, 'Max Beispiel', 'e2e'), (${kontakt}, 'Tippfehler', 'e2e') returning id`;
      max = personen[1]!.id;
      await rechnungFuer(tx, personen[0]!.id);
    });
    await go(`/kontakte/${kontakt}`);
    const karte = page.getByRole("region", { name: "Ansprechpartner" });
    // Erika steht auf einem Entwurf: nur deaktivieren
    await expect(karte.getByRole("button", { name: "Erika Muster deaktivieren" })).toBeVisible();
    await expect(karte.getByRole("button", { name: "Erika Muster löschen" })).toHaveCount(0);

    await karte.getByRole("button", { name: "Tippfehler löschen" }).click();
    const dialog = page.getByRole("dialog", { name: "Ansprechpartner „Tippfehler“ löschen?" });
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(karte.getByText("Tippfehler", { exact: true })).toBeVisible();
    await karte.getByRole("button", { name: "Tippfehler löschen" }).click();
    await bestaetigen(page, "Löschen");
    await expect(karte.getByRole("status")).toContainText("Ansprechpartner „Tippfehler“ gelöscht.");
    await expect(karte.getByText("Tippfehler", { exact: true })).toHaveCount(0);
    await expect(karte.getByRole("button", { name: "Ansprechpartner hinzufügen" })).toBeFocused();

    // Kommt Max auf einen Beleg, während die Seite offen ist, sagt die Meldung, warum es nicht geht
    await alsE2e(sql, (tx) => rechnungFuer(tx, max));
    await karte.getByRole("button", { name: "Max Beispiel löschen" }).click();
    await bestaetigen(page, "Löschen");
    await expect(karte).toContainText(
      "Max Beispiel steht auf einem Angebot, einer Rechnung oder in der Vorlage einer wiederkehrenden Rechnung und lässt sich nur deaktivieren.",
    );
    await expect(karte.getByText("Max Beispiel", { exact: true })).toBeVisible();
    await expect(karte.getByRole("button", { name: "Max Beispiel löschen" })).toHaveCount(0);
    await expect(karte.getByRole("button", { name: "Ansprechpartner hinzufügen" })).toBeFocused();
  } finally {
    await alsE2e(sql, async (tx) => {
      await tx`delete from invoices where contact_id = ${kontakt}`;
      await tx`update contacts set archived_at = now() where id = ${kontakt}`;
    });
    await sql.end();
  }
});

test("Kontakt löschen: mit Rückfrage und nur, solange nichts darauf verweist, sonst bleibt Archivieren (#3830)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  let doppelt = "";
  let benutzt = "";
  const kopf = page.locator(".page-head");
  const loeschen = kopf.getByRole("button", { name: "Löschen", exact: true });
  const entwurfFuer = (tx: postgres.TransactionSql, id: string) =>
    tx`insert into invoices (contact_id, issue_date, due_date) values (${id}, ${`${YEAR}-01-10`}, ${`${YEAR}-01-24`})`;
  try {
    await alsE2e(sql, async (tx) => {
      const rows = await tx`insert into contacts (name, is_customer) values ('Doppelwerk GmbH', true), ('Doppelwerk Nord GmbH', true) returning id`;
      [doppelt, benutzt] = rows.map((row) => row.id as string) as [string, string];
      await tx`insert into contact_persons (contact_id, name, created_by) values (${doppelt}, 'Erika Muster', 'e2e')`;
    });
    await go(`/kontakte/${doppelt}`);
    await loeschen.click();
    const dialog = page.getByRole("dialog", { name: "Kontakt „Doppelwerk GmbH“ löschen?" });
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(loeschen).toBeFocused();
    // Ungespeichertes im Formular hält das Löschen nicht auf
    await page.getByLabel("Name oder Firma").fill("Doppelwerk Süd GmbH");
    await loeschen.click();
    await bestaetigen(page, "Löschen");
    await page.waitForURL(/\/kontakte$/);
    await expect(page.getByRole("link", { name: "Doppelwerk Nord GmbH" })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Doppelwerk GmbH/ })).toHaveCount(0);

    // Kommt ein Entwurf dazu, während die Seite offen ist, sagt die Meldung, was am Kontakt hängt
    await go(`/kontakte/${benutzt}`);
    await expect(loeschen).toBeVisible();
    await alsE2e(sql, (tx) => entwurfFuer(tx, benutzt));
    await loeschen.click();
    await bestaetigen(page, "Löschen");
    const meldung = page.getByText("„Doppelwerk Nord GmbH“ lässt sich nur archivieren, denn darauf verweisen: Rechnungen.");
    await expect(meldung).toBeVisible();
    await expect(loeschen).toHaveCount(0);
    await expect(page.locator(":focus")).toContainText("lässt sich nur archivieren");
    await expect(kopf.getByRole("button", { name: "Archivieren" })).toBeVisible();
  } finally {
    await alsE2e(sql, async (tx) => {
      await tx`delete from invoices where contact_id = ${benutzt || null}`;
      await tx`delete from contact_persons where contact_id in (select id from contacts where name like 'Doppelwerk%')`;
      await tx`delete from contacts where name like 'Doppelwerk%'`;
    });
    await sql.end();
  }
});

test("Sammelkontakt: im Kontaktformular setzen, bleibt nach dem Speichern, gilt nur für Kunden (#3442)", async () => {
  await gehe(page, "/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Webshop-Kunden Beispiel");
  const sammel = page.getByLabel("Sammelkontakt", { exact: true });
  await expect(sammel).not.toBeChecked();

  // Ohne die Rolle Kunde gibt es kein Kennzeichen: Das Feld ist gesperrt und geht nicht mit
  await sammel.check();
  await page.getByLabel("Kunde", { exact: true }).uncheck();
  await expect(sammel).toBeDisabled();
  await page.getByLabel("Kunde", { exact: true }).check();
  await expect(sammel).toBeEnabled();
  await expect(sammel).toBeChecked();

  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await page.waitForURL(/\/kontakte\/[0-9a-f-]{36}/);
  await expect(page.getByLabel("Sammelkontakt", { exact: true })).toBeChecked();

  // Wieder abschalten und speichern: Das Kennzeichen steht danach nicht mehr da
  await page.getByLabel("Sammelkontakt", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Gespeichert.")).toBeVisible();
  await expect(page.getByLabel("Sammelkontakt", { exact: true })).not.toBeChecked();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Festgeschriebene Rechnung zeigt den gespeicherten abweichenden Zahlungsempfänger in den Angaben (#1966)", async () => {
  const angaben = page.getByRole("region", { name: "Angaben", exact: true });
  const bezeichnungen = angaben.locator("dt");
  await rechnungFestschreiben(page, { customer: INVOICES[0]!.customer, date: INVOICES[2]!.date, lines: [["Beratung", "1", "100"]], gross: "119,00" });
  await expect(angaben).toBeVisible();
  await expect(bezeichnungen.filter({ hasText: /^(Abweichender Zahlungsempfänger|IBAN|Kontoinhaber)$/ })).toHaveCount(0);

  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await page.getByLabel("Rechnungsdatum").fill(INVOICES[2]!.date);
  await bezeichnungFeld(page, 1).fill("Abgetretene Beratungsleistung");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
  const zahlung = await editorAbschnittOeffnen(page, "Zahlung");
  await zahlung.getByRole("checkbox", { name: "Abweichender Zahlungsempfänger" }).check();
  await zahlung.getByLabel("Name des Zahlungsempfängers").fill("Muster Factoring GmbH");
  await zahlung.getByLabel("IBAN des Zahlungsempfängers").fill("DE06000000000000987321");
  await zahlung.getByLabel("Kontoinhaber des Zahlungskontos (optional)").fill("Muster Zahlstelle");
  await zahlung.getByLabel("Abtretungsvermerk").fill("Diese Forderung wurde abgetreten.");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);

  await go(new URL(page.url()).pathname);
  await page.getByRole("button", { name: "Festschreiben", exact: true }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(angaben).toBeVisible();
  await page.reload();
  await expect(angaben.getByText("Abweichender Zahlungsempfänger", { exact: true })).toBeVisible();
  await expect(angaben.getByText("Muster Factoring GmbH", { exact: true })).toBeVisible();
  await expect(angaben.getByText("DE06 0000 0000 0000 9873 21", { exact: true })).toBeVisible();
  await expect(angaben.getByText("Muster Zahlstelle", { exact: true })).toBeVisible();
  await expect(angaben.getByText("Diese Forderung wurde abgetreten.", { exact: true })).toHaveCount(0);
});

test("Rechnungsliste findet eine Rechnung in Fremdwährung über beide Beträge (#2950)", async () => {
  await go("/rechnungen/neu");
  await kundeWaehlen(page);
  await bezeichnungFeld(page, 1).fill("Beratung in Franken");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("4800");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  await page.getByLabel("Währung", { exact: true }).fill("CHF");
  await page.getByLabel(/^Kurs: 1 EUR =/).fill("1,25");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);

  // 4.800,00 CHF zuzüglich 19 % sind 5.712,00 CHF, beim Kurs 1,25 also 4.569,60 €
  await go("/rechnungen");
  const suche = page.getByRole("searchbox").first();
  const zeilen = page.getByRole("region", { name: "Rechnungsliste" }).locator("a.table-row");
  for (const betrag of ["5.712,00", "4.569,60"]) {
    await suche.fill(betrag);
    await expect(zeilen, betrag).toHaveCount(1);
    await expect(zeilen, betrag).toContainText("4.569,60");
  }
  await suche.fill("5.712,01");
  await expect(zeilen).toHaveCount(0);
});

/** Abrufe der Rechnungsliste: die einzige Server-Funktion der Seite, die den Stand der Adresse mitschickt */
const listenAbruf = (url: URL) => url.pathname.startsWith("/_serverFn/") && Boolean(url.searchParams.get("payload")?.includes('"status"'));

test("Rechnungsliste unter 500 Rechnungen: Filter wechseln und suchen fragt den Server nicht nach der Liste (#4128)", async () => {
  await go("/rechnungen");
  const filter = page.getByRole("search", { name: "Rechnungen filtern" });
  const zeilen = page.getByRole("region", { name: "Rechnungsliste" }).locator("a.table-row");
  const alle = await zeilen.count();
  const abrufe: string[] = [];
  await page.route(listenAbruf, (route) => {
    abrufe.push(route.request().url());
    return route.abort();
  });
  await filter.getByRole("link", { name: "Entwürfe", exact: true }).click();
  await expect(page).toHaveURL(/status=entwurf/);
  await expect(zeilen.filter({ hasNotText: "Entwurf" })).toHaveCount(0);
  await filter.getByRole("searchbox").fill("gibt es nicht");
  await expect(page).toHaveURL(/suche=/);
  await expect(zeilen).toHaveCount(0);
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(zeilen).toHaveCount(alle);
  await page.unroute(listenAbruf);
  expect(abrufe).toEqual([]);
});

test("Rechnungsliste: höchstens 500 Zeilen, Filter, Suche und Zähler gelten für alle (#4128)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF));
  // Ältere Entwürfe als alle bisherigen Rechnungen, also unten in der Liste; der älteste mit eigenem Kunden
  await alsE2e(
    sql,
    (tx) => tx`insert into invoices (issue_date, due_date, net, tax, gross, buyer, intro)
      select date '2020-01-01' - g, date '2020-01-15' - g, 1000, 0, 1000,
        jsonb_build_object('name', case when g = 510 then 'Grenzwerk Uralt' else 'Grenzkunde' end), 'grenze-4128'
      from generate_series(1, 510) g`,
  );
  try {
    const [{ alle, entwuerfe } = { alle: 0, entwuerfe: 0 }] = await sql<{ alle: number; entwuerfe: number }[]>`
      select count(*)::int as alle, (count(*) filter (where status = 'draft'))::int as entwuerfe from invoices`;
    const liste = page.getByRole("region", { name: "Rechnungsliste" });
    const zeilen = liste.locator("a.table-row");
    const filter = page.getByRole("search", { name: "Rechnungen filtern" });
    const zaehler = filter.getByRole("status");
    await go("/rechnungen");
    await expect(zeilen).toHaveCount(500);
    await expect(liste).toContainText(`Angezeigt sind die ersten 500 von ${alle} Rechnungen.`);
    await expect(zaehler).toHaveText(`${alle} Rechnungen`);
    // Die Symbole der Zeilen verweisen auf den einen Vorrat der Liste und sind zu sehen
    const verweis = await zeilen.first().locator("xpath=..").locator("svg[data-icon='more'] use").first().getAttribute("href");
    await expect(page.locator(`symbol[id="${verweis!.slice(1)}"] circle`)).toHaveCount(3);

    await filter.getByRole("link", { name: "Entwürfe", exact: true }).click();
    await expect(zaehler).toHaveText(`${entwuerfe} von ${alle} Rechnungen`);
    await expect(liste).toContainText(`Angezeigt sind die ersten 500 von ${entwuerfe} Rechnungen.`);

    // Bis die Antwort da ist, stehen die alten Zeilen und ihre Zahl blass da, ohne den Satz darunter
    await page.route(listenAbruf, async (route) => {
      await new Promise((weiter) => setTimeout(weiter, 1500));
      await route.continue().catch(() => {});
    });
    await filter.getByRole("searchbox").fill("grenzwerk");
    await expect(liste.locator(".table")).toHaveAttribute("aria-busy", "true");
    await expect(zaehler).toHaveText(`${entwuerfe} von ${alle} Rechnungen`);
    await expect(filter.locator(".filter-ende")).toHaveClass(/veraltet/);
    await expect(liste).not.toContainText("Angezeigt sind");
    await expect(zeilen).toHaveCount(1);
    await page.unroute(listenAbruf);
    await expect(zeilen.first()).toContainText("Grenzwerk Uralt");
    await expect(zaehler).toHaveText(`1 von ${alle} Rechnungen`);
    await expect(liste.locator(".table")).not.toHaveAttribute("aria-busy", "true");

    // Zurück von der Rechnung und neu geladen: dieselbe Auswahl
    await zeilen.first().click();
    await expect(page).toHaveURL(/\/rechnungen\/[0-9a-f-]{36}$/);
    await page.goBack();
    await expect(filter.getByRole("searchbox")).toHaveValue("grenzwerk");
    await expect(zeilen).toHaveCount(1);
    await page.reload();
    await warteAufHydrierung(page);
    await expect(zeilen).toHaveCount(1);
    await expect(filter.getByRole("link", { name: "Entwürfe", exact: true })).toHaveAttribute("aria-current", "page");

    // Ohne Treffer nennt die Liste die Suche des Servers, „Filter zurücksetzen“ zeigt wieder alle
    await filter.getByRole("searchbox").fill("gibt es nicht");
    await expect(liste).toContainText("Keine Rechnung passt zu „gibt es nicht“ unter „Entwürfe“.");
    await liste.getByRole("link", { name: "Filter zurücksetzen" }).click();
    await expect(zeilen).toHaveCount(500);
    await expect(page).toHaveURL(/\/rechnungen$/);

    // Die ZIP gehört zur Auswahl des Servers; solange er neu auswählt, ist sie nicht zu haben
    const zip = filter.getByRole("link", { name: /^Als ZIP herunterladen/ });
    const [{ nummer } = { nummer: "" }] = await sql<{ nummer: string }[]>`select min(number) as nummer from invoices where status = 'final'`;
    await expect(zip).toHaveAttribute("href", "/api/rechnungen-zip");

    // Wechselt die Auswahl, während die Seite lädt, gilt am Ende die letzte
    await page.route(listenAbruf, async (route) => {
      await new Promise((weiter) => setTimeout(weiter, 800));
      await route.continue().catch(() => {});
    });
    const tabelle = liste.locator(".table");
    await filter.getByRole("link", { name: "Erledigt", exact: true }).click();
    await expect(tabelle).toHaveAttribute("aria-busy", "true");
    await expect(zip).toHaveCount(0);
    await filter.getByRole("link", { name: "Offen", exact: true }).click();
    await expect(page).toHaveURL(/status=offen/);
    await filter.getByRole("link", { name: "Entwürfe", exact: true }).click();
    await expect(zaehler).toHaveText(`${entwuerfe} von ${alle} Rechnungen`);
    await expect(tabelle).not.toHaveAttribute("aria-busy", "true");
    await page.unroute(listenAbruf);
    await filter.getByRole("link", { name: "Alle", exact: true }).click();
    await filter.getByRole("searchbox").fill(nummer);
    await expect(zip).toHaveAttribute("href", `/api/rechnungen-zip?suche=${encodeURIComponent(nummer)}`);

    // Eine Adresse mit Zeitraum jenseits der ersten 500
    await go("/rechnungen?bis=2018-08-31");
    await expect(zaehler).toHaveText(new RegExp(`^\\d+ von ${alle} Rechnungen$`));
    await expect(zeilen.last()).toContainText("Grenzwerk Uralt");
  } finally {
    await page.unroute(listenAbruf);
    await alsE2e(sql, (tx) => tx`delete from invoices where intro = 'grenze-4128' and status = 'draft'`);
    await sql.end();
  }
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/kontakte", "/rechnungen"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
