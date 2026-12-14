import { kategorieName, waehleKategorie } from "./kategorie.ts";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { protokollEintragen } from "../src/server/db/test-protokoll.ts";
import { currentDay, day, YEAR } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import {
  bestaetigen,
  kontoVerbinden,
  dkb,
  durchlaufSeite,
  lieferantWaehlen,
  neuenLieferantenOeffnen,
  ohneAxeVerstoesse,
  kontrasteInThemes,
  axeVerstoesse,
  zahlungsdienstleisterKonto,
  belegLoeschen,
  weitereAngabenOeffnen,
} from "./einrichtung.ts";
import { LAPTOP } from "./kopfzeile.ts";
import { abzugEinspielen } from "./abzug.ts";
import { receiptJpeg } from "./belegbild.ts";
import { eingabeNachAktion, fokusNachFehlschlag, kurzNacheinanderSpeichern } from "./felder-sperre.ts";
import { pickOption } from "./pick-option.ts";
import { pickTaxRate } from "./pick-tax-rate.ts";
import { pruefeDateiZumAbrufstichtag } from "./bank-datei-abruf.ts";
import { bezahlungFeld, bezahlungWaehlen, kategorieFeld, nettoEintragen, positionsKarte } from "./beleg-positionen.ts";
import { abgearbeitet, aufgeklappt, gehe, mitServerAufrufen, warteAufHydrierung, warteAufSeite } from "./warten.ts";

/**
 * Abschnitt von belege-steuern (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Fremdwährung, Anlagen, Bankabgleich mit Steuerzahlung, Darlehen, Direktbuchungen, gelernte Vorschläge, IBAN aus der
 * E-Rechnung, Sammelrechnung eines Zahlungsdienstleisters und unbekannte Bank-CSV. Beginnt mit dem Abzug nach
 * Einrichtung und Steuerdaten in belege-steuern.spec.ts (e2e/abzug.ts).
 */

const DURCHLAUF = "belege-steuern-bank" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("belege-steuern", DURCHLAUF)));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

test("IAB erfassen, einer Anlage zuordnen und wieder freigeben (#1913)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`insert into assets (name, kind, method, account, acquisition_date, cost, useful_life_months)
      values ('IAB-Testmaschine', 'sonstiges', 'linear', '0490', ${`${YEAR}-01-01`}, 3000000, 120)`;
  } finally {
    await sql.end();
  }
  await go("/anlagen");
  const iab = page.getByRole("region", { name: "Investitionsabzugsbeträge" });
  const hilfe = iab.getByRole("button", { name: "Was ist ein Investitionsabzugsbetrag?" });
  await hilfe.focus();
  await expect(iab.getByRole("tooltip")).toBeVisible();
  await expect(hilfe).toHaveAccessibleDescription(/bis zu 50 %/);
  await hilfe.hover();
  await page.mouse.move(0, 0);
  await expect(hilfe).toBeFocused();
  await expect(iab.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(iab.getByRole("tooltip")).toBeHidden();
  await iab.locator("summary").first().focus();
  await hilfe.focus();
  await iab.getByRole("tooltip").hover();
  await page.keyboard.press("Tab");
  await expect(hilfe).not.toBeFocused();
  await expect(iab.getByRole("tooltip")).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(iab.getByRole("tooltip")).toBeHidden();
  await iab.locator("summary").first().focus();
  await hilfe.hover();
  await expect(iab.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(iab.getByRole("tooltip")).toBeHidden();
  await iab.getByRole("heading", { name: "IAB erfassen" }).click();
  // Der Knopf zum Speichern steht unten im Block, im Teil, den das Aufgleiten zuletzt freigibt (#3001)
  await aufgeklappt(iab.locator("details", { has: page.getByRole("heading", { name: "IAB erfassen" }) }));
  await iab.getByRole("button", { name: "IAB speichern" }).click();
  await expect(iab.getByLabel("Abzugsbetrag in Euro", { exact: true })).toBeFocused();
  await expect(iab.getByLabel("Abzugsbetrag in Euro", { exact: true })).toHaveAccessibleDescription("Trag den Betrag ein, etwa 1.234,56.");
  await iab.getByRole("radio", { name: "Bereits erklärter Altbestand" }).check();
  await iab.getByLabel("Abzugsjahr").fill(String(YEAR - 1));
  // Leer abgeschickt: Die Meldung steht am Feld, der Fokus dort
  await iab.getByRole("button", { name: "IAB speichern" }).click();
  await expect(iab.getByLabel("Offener Altbestand in Euro")).toBeFocused();
  await expect(iab.getByLabel("Offener Altbestand in Euro")).toHaveAccessibleDescription("Trag den Betrag ein, etwa 1.234,56.");
  await iab.getByLabel("Offener Altbestand in Euro").fill("20.000,00");
  await iab.getByRole("button", { name: "IAB speichern" }).click();
  await expect(iab.getByText("20.000,00 € · bis")).toBeVisible();

  await iab.getByRole("heading", { name: "IAB einer Anlage zuordnen" }).click();
  await aufgeklappt(iab.locator("details", { has: page.getByRole("heading", { name: "IAB einer Anlage zuordnen" }) }));
  await iab.getByRole("button", { name: "IAB zuordnen" }).click();
  await expect(iab.getByLabel("Investitionsabzugsbetrag", { exact: true })).toBeFocused();
  await expect(iab.getByLabel("Investitionsabzugsbetrag", { exact: true })).toHaveAccessibleDescription("Wähle den Investitionsabzugsbetrag.");
  await pickOption(iab.getByLabel("Investitionsabzugsbetrag", { exact: true }), `${YEAR - 1} · offen 20.000,00\u00a0€`);
  await pickOption(iab.getByLabel("Anlage", { exact: true }), "IAB-Testmaschine");
  await iab.getByLabel("Hinzurechnung in Euro").fill("15.000,00");
  await iab.getByLabel("Herabsetzung in Euro").fill("15.000,00");
  // Ohne Haken meldet sich das Kästchen selbst
  const nutzung = iab.getByRole("checkbox", { name: "Voraussetzungen für das Wirtschaftsgut erfüllt" });
  await iab.getByRole("button", { name: "IAB zuordnen" }).click();
  await expect(nutzung).toBeFocused();
  await expect(nutzung).toHaveAccessibleDescription(/^Bestätige die Voraussetzungen für das Wirtschaftsgut\./);
  await nutzung.check();
  await expect(nutzung).not.toHaveAttribute("aria-invalid");
  // Eine ausdrückliche Null ist wie das leere optionale Feld: zuordnen, ohne die AfA-Basis zu mindern.
  await iab.getByLabel("Herabsetzung in Euro").fill("0,00");
  await iab.getByRole("button", { name: "IAB zuordnen" }).click();
  await expect(iab.getByText("5.000,00 € · bis")).toBeVisible();
  const zuordnungen = iab.getByRole("table", { name: "Zugeordnete Anlagen" });
  await expect(zuordnungen.getByRole("cell", { name: "0,00 €", exact: true })).toBeVisible();
  await iab.getByRole("button", { name: "Zuordnung zurücknehmen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Zuordnung zurücknehmen" }).click();
  await expect(iab.getByText("20.000,00 € · bis")).toBeVisible();
  await pickOption(iab.getByLabel("Investitionsabzugsbetrag", { exact: true }), `${YEAR - 1} · offen 20.000,00\u00a0€`);
  await pickOption(iab.getByLabel("Anlage", { exact: true }), "IAB-Testmaschine");
  await iab.getByLabel("Hinzurechnung in Euro").fill("15.000,00");
  await iab.getByLabel("Herabsetzung in Euro").fill("15.000,00");
  await nutzung.check();
  await iab.getByRole("button", { name: "IAB zuordnen" }).click();
  await expect(iab.getByText("5.000,00 € · bis")).toBeVisible();
  await expect(page.getByRole("region", { name: "Anlagen", exact: true }).getByText("IAB-Testmaschine")).toBeVisible();

  await iab.getByRole("button", { name: "Zuordnung zurücknehmen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Zuordnung zurücknehmen" }).click();
  await expect(iab.getByText("20.000,00 € · bis")).toBeVisible();
  await iab.getByRole("button", { name: "Rest zurücknehmen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Rest zurücknehmen" }).click();
  await expect(iab.getByText("zurückgenommen 20.000,00 €")).toBeVisible();
  const aufraeumen = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await aufraeumen`delete from assets where name = 'IAB-Testmaschine'`;
  } finally {
    await aufraeumen.end();
  }
});

test("Fremdwährung: Kurs von Hand mit der Monatsauswahl, fehlende Angaben stehen am Feld (#928)", async () => {
  await go("/einstellungen?bereich=waehrung");
  const form = page.getByRole("form", { name: "Kurs von Hand" });
  const waehrung = form.getByLabel("Währung", { exact: true });
  const monat = form.getByLabel("Monat", { exact: true });
  await form.getByRole("button", { name: "Kurs speichern" }).click();
  await expect(waehrung).toBeFocused();
  await expect(waehrung).toHaveAccessibleDescription("Trag die Währung ein.");
  await expect(monat).toHaveAccessibleDescription("Wähle den Monat.");
  await waehrung.fill("ISK");
  await monat.click();
  await page
    .getByRole("dialog", { name: "Monat wählen" })
    .getByRole("button", { name: `Januar ${YEAR}` })
    .click();
  await expect(monat).not.toHaveAttribute("aria-invalid");
  await form.getByLabel("1 EUR = …", { exact: true }).fill("152,3");
  await form.getByRole("button", { name: "Kurs speichern" }).click();
  await expect(page.getByText("Kurs gespeichert.")).toBeVisible();
  await expect(monat).toContainText("Monat wählen");
  // Nach dem Speichern zeigt die Liste den Monat des Kurses (#1040); der Monat steht dann in der Auswahl, nicht in der Zeile
  const karte = page.getByRole("region", { name: "Umsatzsteuer-Umrechnungskurse" });
  await expect(karte.getByRole("combobox", { name: "Monat" })).toHaveValue(`${YEAR}-01`);
  const zeile = karte.getByRole("row").filter({ hasText: "ISK" });
  await expect(zeile).toContainText("von Hand");
  await zeile.getByRole("button", { name: "Löschen" }).click();
  await expect(zeile).toHaveCount(0);
});

test("Fremdwährung: Freigabe wartet auf den Kurs und wird nach Übernahme gebucht (#2653)", async ({ browser }) => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  let kursAufraeumen = false;
  try {
    // Der Abzug enthält für diesen Monat und diese Währung keinen Kurs; der Test ruft keinen Dienst des BMF auf.
    expect(await sql`select 1 from exchange_rates where currency = 'USD' and month = ${`${YEAR}-01`}`).toHaveLength(0);
    kursAufraeumen = true;
    await go("/belege");
    await page
      .locator("input[type=file][multiple]")
      .setInputFiles([{ name: "kurs-wartend.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Kurs Wartend GmbH") }]);
    await expect(page.getByText("kurs-wartend.jpg: abgelegt.")).toBeVisible();
    await page
      .getByRole("link", { name: /kurs-wartend\.jpg/ })
      .first()
      .click();
    await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
    const belegUrl = page.url();
    const id = belegUrl.split("/").pop()!;
    await page.getByLabel("Lieferant", { exact: true }).fill("Kurs Wartend GmbH");
    await page.getByLabel("Rechnungsnummer").fill("KURS-2653");
    await page.getByLabel("Belegdatum").fill(`${YEAR}-01-15`);
    await weitereAngabenOeffnen(page);
    await page.getByLabel("Währung", { exact: true }).fill("USD");
    await nettoEintragen(page, "108,00", 1, "USD");
    await waehleKategorie(page.getByLabel("Kategorie"), "telefon");
    await bezahlungWaehlen(page, "privat");
    await page.locator(".page-head").getByRole("button", { name: "Speichern" }).click();
    await page.waitForLoadState("networkidle");
    await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Beleg buchen?" })).toContainText("Der Beleg wartet");
    await bestaetigen(page, "Buchen");
    await expect(page.getByText(/Haben bucht ihn dann so, wie du ihn freigegeben hast/)).toBeVisible();
    await go("/belege");
    await expect(page.getByRole("link", { name: /Kurs Wartend GmbH/ })).toContainText("Wartend");
    expect(await sql`select id from journal_entries where source_type = 'document' and source_id = ${id}`).toHaveLength(0);
    const [freigabe] = await sql`select wartend_von from documents where id = ${id}`;
    expect(freigabe!.wartend_von).toBeTruthy();

    // Die Vorprüfung nennt die Sendesperre nur im betroffenen Zeitraum; es wird nichts an ELSTER gesendet.
    await go(`/umsatzsteuer/${YEAR}-01`);
    await expect(page.getByText(/1 Beleg wartet auf den Umrechnungskurs/)).toContainText("Gesendet wird erst danach");
    await go(`/umsatzsteuer/${YEAR}-02`);
    await expect(page.getByText(/1 Beleg wartet auf den Umrechnungskurs/)).toHaveCount(0);

    await go("/einstellungen?bereich=waehrung");
    await expect(page.getByText(`USD 01/${YEAR} (1 Beleg)`, { exact: false })).toBeVisible();
    const form = page.getByRole("form", { name: "Kurs von Hand" });
    await form.getByLabel("Währung", { exact: true }).fill("USD");
    await form.getByLabel("Monat", { exact: true }).click();
    await page
      .getByRole("dialog", { name: "Monat wählen" })
      .getByRole("button", { name: `Januar ${YEAR}` })
      .click();
    await form.getByLabel("1 EUR = …", { exact: true }).fill("1,08");
    await form.getByRole("button", { name: "Kurs speichern" }).click();
    await expect(page.getByText(/Kurs gespeichert\. 1 Beleg oder Entwurf in Euro umgerechnet\./)).toBeVisible();
    const [vorlaeufig] = await sql`select status, exchange_rate_source, locked_at from documents where id = ${id}`;
    expect(vorlaeufig).toMatchObject({ status: "wartend", exchange_rate_source: "ust_vorlaeufig", locked_at: null });
    expect(await sql`select id from journal_entries where source_type = 'document' and source_id = ${id}`).toHaveLength(0);

    // Die hochgeladene BMF-Datei nimmt denselben Serverweg wie ein amtlicher Abruf, ohne externes Netz.
    await page.getByLabel("Jahr der Datei").fill(String(YEAR));
    await page.getByLabel("Datei", { exact: true }).setInputFiles({
      name: "bmf.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Land;ISO-Code;Januar\nUSA;USD;1,08\n"),
    });
    await expect(page.getByText(/1 Kurs gelesen:/)).toBeVisible();
    await go(belegUrl);
    await expect(page.getByText(/Der Beleg ist festgeschrieben/)).toBeVisible();
    await expect.poll(async () => (await sql`select status from documents where id = ${id}`)[0]?.status).toBe("gebucht");
    const [gebucht] = await sql`select exchange_rate, exchange_rate_source, net, tax, gross, locked_at from documents where id = ${id}`;
    expect(gebucht).toMatchObject({ exchange_rate: "1.080000", exchange_rate_source: "ust", net: 10_000, tax: 1_900, gross: 11_900 });
    expect(gebucht!.locked_at).not.toBeNull();
    expect(await sql`select id from journal_entries where source_type = 'document' and source_id = ${id}`).toHaveLength(1);
    const akteure = await sql`select distinct actor from audit_log where table_name = 'journal_entries'
      and row_id in (select id::text from journal_entries where source_type = 'document' and source_id = ${id})`;
    expect(akteure.map((a) => a.actor)).toEqual([freigabe!.wartend_von]);
  } finally {
    if (kursAufraeumen) await sql`delete from exchange_rates where currency = 'USD' and month = ${`${YEAR}-01`}`;
    await sql.end();
  }
});

test("Fremdwährung: Abruf aktualisiert den Hinweis vor der Erfolgsmeldung (#2653)", async ({ browser }) => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const heute = currentDay();
  const januar = heute.slice(5, 7) === "01";
  const jahr = Number(heute.slice(0, 4)) - (januar ? 1 : 0);
  const monat = januar ? "12" : "01";
  const kursmonat = `${jahr}-${monat}`;
  let kursAufraeumen = false;
  try {
    expect(await sql`select 1 from exchange_rates where currency = 'XTS'`).toHaveLength(0);
    kursAufraeumen = true;
    await go("/belege");
    await page
      .locator("input[type=file][multiple]")
      .setInputFiles([{ name: "abruf-wartend.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Abruf Wartend GmbH") }]);
    await expect(page.getByText("abruf-wartend.jpg: abgelegt.")).toBeVisible();
    await page
      .getByRole("link", { name: /abruf-wartend\.jpg/ })
      .first()
      .click();
    await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
    const id = page.url().split("/").pop()!;
    await page.getByLabel("Lieferant", { exact: true }).fill("Abruf Wartend GmbH");
    await page.getByLabel("Rechnungsnummer").fill("ABRUF-2653");
    await page.getByLabel("Belegdatum").fill(`${kursmonat}-15`);
    await weitereAngabenOeffnen(page);
    await page.getByLabel("Währung", { exact: true }).fill("XTS");
    await nettoEintragen(page, "108,00", 1, "XTS");
    await waehleKategorie(page.getByLabel("Kategorie"), "telefon");
    await bezahlungWaehlen(page, "privat");
    await page.locator(".page-head").getByRole("button", { name: "Speichern" }).click();
    await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
    await bestaetigen(page, "Buchen");
    await expect(page.getByText(/Haben bucht ihn dann so, wie du ihn freigegeben hast/)).toBeVisible();
    expect((await sql`select status from documents where id = ${id}`)[0]?.status).toBe("wartend");
    expect(await sql`select id from journal_entries where source_type = 'document' and source_id = ${id}`).toHaveLength(0);

    await go("/einstellungen?bereich=waehrung");
    const warnung = page.getByText(`XTS ${monat}/${jahr} (1 Beleg)`, { exact: false });
    await expect(warnung).toBeVisible();

    // Die Ladeantworten bleiben zurückgehalten, bis der Abruf fertig ist. Der Observer merkt sich auch eine nur kurz
    // gleichzeitig mit der Erfolgsmeldung sichtbare Warnung; der Test hängt nicht von einem Screenshot-Zeitpunkt ab.
    await page.evaluate(() => {
      const state = window as typeof window & { alterHinweisBeiErfolg?: boolean };
      state.alterHinweisBeiErfolg = false;
      new MutationObserver(() => {
        const text = document.body.textContent ?? "";
        if (text.includes("Abgerufen bis") && /Belege warten auf (Kurse|den Kurs):?[^.]*XTS/.test(text)) state.alterHinweisBeiErfolg = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    let freigeben!: () => void;
    const sperre = new Promise<void>((resolve) => {
      freigeben = resolve;
    });
    let geladen!: () => void;
    const ladeanfrage = new Promise<void>((resolve) => {
      geladen = resolve;
    });
    await page.route("**/_serverFn/**", async (route) => {
      if (route.request().method() === "GET") {
        geladen();
        await sperre;
      }
      await route.continue();
    });
    try {
      await page.getByRole("button", { name: "Kurse jetzt abrufen" }).click();
      await ladeanfrage;
      expect((await sql`select status from documents where id = ${id}`)[0]?.status).toBe("gebucht");
      // Der Router kann ohne sync die Erfolgsmeldung zeigen, obwohl die Ladeanfragen noch blockiert sind.
      await abgearbeitet(page);
      await expect(page.getByText(/Abgerufen bis/)).toBeHidden();
    } finally {
      freigeben();
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(page.getByText(/Abgerufen bis/)).toBeVisible();
    await expect(warnung).toBeHidden();
    expect(await page.evaluate(() => (window as typeof window & { alterHinweisBeiErfolg?: boolean }).alterHinweisBeiErfolg)).toBe(false);
    expect(await sql`select id from journal_entries where source_type = 'document' and source_id = ${id}`).toHaveLength(1);
  } finally {
    if (kursAufraeumen) await sql`delete from exchange_rates where currency = 'XTS'`;
    await sql.end();
  }
});

test("Fremdwährung: fachlich abgelehnte Endbuchung bleibt nach Reload am Beleg sichtbar (#2653)", async ({ browser }) => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  let kursAufraeumen = false;
  try {
    expect(await sql`select 1 from exchange_rates where currency = 'CHF' and month = ${`${YEAR}-02`}`).toHaveLength(0);
    kursAufraeumen = true;
    await go("/belege");
    await page.locator("input[type=file][multiple]").setInputFiles({
      name: "kurs-fehler.jpg",
      mimeType: "image/jpeg",
      buffer: await receiptJpeg(browser, "Kurs Fehler GmbH"),
    });
    await expect(page.getByText("kurs-fehler.jpg: abgelegt.")).toBeVisible();
    await page
      .getByRole("link", { name: /kurs-fehler\.jpg/ })
      .first()
      .click();
    await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
    const belegUrl = page.url();
    const id = belegUrl.split("/").pop()!;
    await page.getByLabel("Lieferant", { exact: true }).fill("Kurs Fehler GmbH");
    await page.getByLabel("Rechnungsnummer").fill("KURS-FEHLER-2653");
    await page.getByLabel("Belegdatum").fill(`${YEAR}-02-15`);
    await weitereAngabenOeffnen(page);
    await page.getByLabel("Währung", { exact: true }).fill("CHF");
    await nettoEintragen(page, "1000000,00", 1, "CHF");
    await waehleKategorie(page.getByLabel("Kategorie"), "telefon");
    await bezahlungWaehlen(page, "kasse");
    await page.locator(".page-head").getByRole("button", { name: "Speichern" }).click();
    await page.waitForLoadState("networkidle");
    await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
    await bestaetigen(page, "Buchen");
    await expect.poll(async () => (await sql`select status from documents where id = ${id}`)[0]?.status).toBe("wartend");

    // Erst mit Kurs kann Haben erkennen, dass die Kasse für die Barzahlung nicht ausreicht.
    await go("/einstellungen?bereich=waehrung");
    await page.getByLabel("Jahr der Datei").fill(String(YEAR));
    await page.getByLabel("Datei", { exact: true }).setInputFiles({
      name: "bmf-fehler.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Land;ISO-Code;Februar\nSchweiz;CHF;0,95\n"),
    });
    await expect(page.getByText(/1 Kurs gelesen:/)).toBeVisible();
    const [stand] = await sql`select status, locked_at, wartend_fehler from documents where id = ${id}`;
    expect(stand).toMatchObject({ status: "neu", locked_at: null, wartend_fehler: expect.stringMatching(/Kassenbestand.*negativ/) });
    expect(await sql`select id from journal_entries where source_type = 'document' and source_id = ${id}`).toHaveLength(0);
    await go(belegUrl);
    await expect(page.getByText(/Die Freigabe ist verfallen/)).toContainText(stand!.wartend_fehler);
    await page.reload();
    await expect(page.getByText(/Die Freigabe ist verfallen/)).toContainText(stand!.wartend_fehler);
    // Offen liegen gelassen, führte das Löschen eines späteren Belegs hierher statt zur Liste
    await belegLoeschen(page);
    await page.waitForURL(/\/belege$/);
  } finally {
    if (kursAufraeumen) await sql`delete from exchange_rates where currency = 'CHF' and month = ${`${YEAR}-02`}`;
    await sql.end();
  }
});

/** Kurse in Monaten weit vor dem Testjahr, damit kein Beleg des Durchlaufs sie nutzt; die Tests räumen sie wieder ab */
const KURS_JAHR = YEAR - 3;

async function kurseAnlegen(): Promise<void> {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`insert into exchange_rates (currency, month, rate, source) values
      ('CHF', ${`${KURS_JAHR}-01`}, '0.94', 'bmf'), ('USD', ${`${KURS_JAHR}-01`}, '1.08', 'bmf'),
      ('CHF', ${`${KURS_JAHR}-02`}, '0.95', 'bmf'), ('GBP', ${`${KURS_JAHR}-02`}, '0.85', 'bmf'),
      ('USD', ${`${KURS_JAHR}-02`}, '1.09', 'bmf'), ('JPY', ${`${KURS_JAHR}-02`}, '160.5', 'manuell')
      on conflict do nothing`;
  } finally {
    await sql.end();
  }
}

async function kurseEntfernen(): Promise<void> {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`delete from exchange_rates where month like ${`${KURS_JAHR}-%`}`;
  } finally {
    await sql.end();
  }
}

test("Fremdwährung: Kurse nach Monat, nach Währung und nur eigene (#1040)", async () => {
  await kurseAnlegen();
  try {
    await go("/einstellungen?bereich=waehrung");
    const karte = page.getByRole("region", { name: "Umsatzsteuer-Umrechnungskurse" });
    const zeilen = karte.locator("tbody tr");
    // Ohne Wahl der neueste Monat, ohne Spalte für den Monat
    await expect(karte.getByRole("combobox", { name: "Monat" })).toHaveValue(`${KURS_JAHR}-02`);
    await expect(zeilen).toHaveCount(4);
    await expect(karte.getByRole("columnheader", { name: "Monat" })).toHaveCount(0);
    await karte.getByRole("searchbox", { name: "Währung filtern" }).fill("us");
    await expect(zeilen).toHaveCount(1);
    await expect(zeilen).toContainText("USD");
    await karte.getByRole("combobox", { name: "Monat" }).selectOption(`${KURS_JAHR}-01`);
    await expect(zeilen).toHaveCount(1);
    await expect(zeilen).toContainText("1,08");
    await karte.getByRole("searchbox", { name: "Währung filtern" }).fill("");

    await karte.getByRole("button", { name: "Nach Währung" }).click();
    await expect(karte.getByRole("button", { name: "Nach Währung" })).toHaveAttribute("aria-pressed", "true");
    await expect(karte.getByRole("combobox", { name: "Währung" })).toHaveValue("USD");
    await expect(zeilen).toHaveCount(2);
    await expect(zeilen.first()).toContainText(`02/${KURS_JAHR}`);
    await karte.getByRole("combobox", { name: "Währung" }).selectOption("GBP");
    await expect(zeilen).toHaveCount(1);

    await karte.getByRole("button", { name: "Nur eigene (1)" }).click();
    await expect(zeilen).toHaveCount(1);
    await expect(zeilen).toContainText("JPY");
    await zeilen.getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByText("Kurs gelöscht.")).toBeVisible();
    // Ohne eigene Kurse fällt die Ansicht auf den Monat zurück
    await expect(karte.getByRole("button", { name: /^Nur eigene/ })).toHaveCount(0);
    await expect(karte.getByRole("button", { name: "Nach Monat" })).toHaveAttribute("aria-pressed", "true");
  } finally {
    await kurseEntfernen();
  }
});

test("Fremdwährung: Kursliste am Handy ohne seitliches Scrollen und ohne axe-Verstöße, hell und dunkel (#1040)", async () => {
  await kurseAnlegen();
  const vorher = page.viewportSize();
  try {
    for (const modus of ["hell", "dunkel"]) {
      for (const viewport of [LAPTOP, { width: 375, height: 812 }]) {
        await page.setViewportSize(viewport);
        await page.evaluate((m) => localStorage.setItem("haben-modus", m), modus);
        await go("/einstellungen?bereich=waehrung");
        const karte = page.getByRole("region", { name: "Umsatzsteuer-Umrechnungskurse" });
        await expect(karte.getByRole("button", { name: "Nur eigene (1)" })).toBeVisible();
        const ueberstand = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(ueberstand, `${modus}, ${viewport.width} px: seitliches Scrollen`).toBeLessThanOrEqual(1);
        const kante = await karte.evaluate((el) => el.getBoundingClientRect().right);
        const gruppe = await karte.getByRole("group", { name: "Darstellung der Kurse" }).evaluate((el) => el.getBoundingClientRect().right);
        expect(gruppe, `${modus}, ${viewport.width} px: Umschalter ragt aus der Karte`).toBeLessThanOrEqual(kante);
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
        expect(
          violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
          `${modus}, ${viewport.width} px`,
        ).toEqual([]);
      }
    }
  } finally {
    await page.evaluate(() => localStorage.setItem("haben-modus", "hell"));
    if (vorher) await page.setViewportSize(vorher);
    await kurseEntfernen();
  }
});

test("Kennzahlen am Handy: Bei ungerader Zahl füllt die letzte Karte die Zeile", async () => {
  // Zwei Spalten am Handy (DESIGN.md, Karten): Die fünfte Karte der Pauschalen und die dritte der Kasse standen allein in halber Breite
  const vorher = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  // Seit #2391 hat /pauschalen fünf Arten und die Summe, also sechs Karten und eine gerade Zahl: Dort bleibt die
  // letzte Karte in halber Breite. Bei ungerader Zahl füllt sie die Zeile.
  for (const [pfad, anzahl, voll] of [
    ["/pauschalen", 6, false],
    ["/kasse", 3, true],
  ] as const) {
    await go(pfad);
    const raster = page.locator(".grid-3, .grid-4, .grid-5").first();
    await expect(raster.locator(":scope > .card")).toHaveCount(anzahl);
    const breiten = await raster.evaluate((r) => ({
      raster: r.getBoundingClientRect().width,
      erste: (r.firstElementChild as HTMLElement).getBoundingClientRect().width,
      letzte: (r.lastElementChild as HTMLElement).getBoundingClientRect().width,
    }));
    expect(breiten.erste, `${pfad}: zwei Spalten`).toBeLessThan(breiten.raster / 2);
    if (voll) expect(breiten.letzte, `${pfad}: letzte Karte über die ganze Breite`).toBeCloseTo(breiten.raster, 0);
    else expect(breiten.letzte, `${pfad}: letzte Karte in halber Breite`).toBeLessThan(breiten.raster / 2);
  }
  if (vorher) await page.setViewportSize(vorher);
});

test("Anlage: ein Satz über dem Höchstsatz ist ein Fehler am Satz, der Fokus geht zum ersten Fehler (Review #971)", async () => {
  await go("/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  await form.getByLabel("Bezeichnung").fill("Fräse");
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Betriebs- und Geschäftsausstattung" });
  await form.getByLabel("Anschaffungsdatum").fill("2024-04-10");
  await form.getByLabel("Anschaffungskosten netto (€)").fill("50.000,00");
  await form.getByRole("combobox", { name: "Abschreibung", exact: true }).selectOption("degressiv");
  // Bei degressiv gibt es keinen Hinweis unter der Auswahl, also zeigt auch aria-describedby nicht darauf
  await expect(form.getByRole("combobox", { name: "Abschreibung", exact: true })).not.toHaveAttribute("aria-describedby", /method-hint/);
  await form.getByLabel("Nutzungsdauer in Jahren").fill("10");
  await form.getByLabel("Abschreibungssatz in % (degressiv)").fill("30");
  await form.getByLabel("Erster Tag in Haben").fill("2026-01-01");
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  // Erstes Feld mit Fehler ist der Satz, und er sagt warum; der Restbuchwert darunter trägt seinen eigenen Fehler
  await expect(form.getByLabel("Abschreibungssatz in % (degressiv)")).toBeFocused();
  await expect(form.getByLabel("Abschreibungssatz in % (degressiv)")).toHaveAccessibleDescription(/Höchstens 20 %/);
  await expect(form.getByLabel("Restbuchwert zum Vortag (€)")).toHaveAccessibleDescription(/Trag den Restbuchwert ein/);
});

test("Anlage übernehmen: degressive AfA mit Höchstsatz, Restbuchwert geprüft, Wechsel zur linearen", async () => {
  await go("/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  // Leer abgeschickt: die Fehler stehen an den Feldern, der Fokus in der Bezeichnung (DESIGN.md, Gesperrte Knöpfe)
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await expect(form.getByLabel("Bezeichnung")).toBeFocused();
  await expect(form.getByLabel("Bezeichnung")).toHaveAccessibleDescription("Trag eine Bezeichnung ein.");
  await expect(form.getByLabel("Anschaffungskosten netto (€)")).toHaveAccessibleDescription("Trag die Anschaffungskosten netto ein, etwa 1.200,00.");
  await form.getByLabel("Bezeichnung").fill("Drehbank degressiv");
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Betriebs- und Geschäftsausstattung" });
  await form.getByLabel("Anschaffungsdatum").fill("2024-04-10");
  await form.getByLabel("Anschaffungskosten netto (€)").fill("50.000,00");
  await form.getByRole("combobox", { name: "Abschreibung", exact: true }).selectOption("degressiv");
  await form.getByLabel("Nutzungsdauer in Jahren").fill("10");
  // Wachstumschancengesetz: April bis Dezember 2024 höchstens das Doppelte des linearen Satzes und 20 %
  await expect(form.getByText("Höchstens 20 %; leer lassen für den Höchstsatz.")).toBeVisible();
  await form.getByLabel("Erster Tag in Haben").fill("2026-01-01");
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("30.000,00");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await expect(page.getByRole("alert")).toContainText("Restbuchwert passt nicht zur degressiven AfA (rechnerisch 34.000,00 €)");
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("34.000,00");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await page.waitForURL(/\/anlagen\/[0-9a-f-]{36}$/);
  const plan = page.getByRole("region", { name: "Abschreibungsplan", exact: true });
  await expect(plan).toContainText("Degressiv mit Wechsel zur linearen (§ 7 Abs. 2 EStG), 10 Jahre, 20 %");
  await expect(plan.locator(".table-row", { hasText: /^2026/ })).toContainText("6.800,00");

  // Wechsel zur linearen AfA ab 2027: 27.200 € über die Restnutzungsdauer von 87 Monaten
  const angaben = page.getByRole("region", { name: "Angaben" });
  await angaben.getByLabel("Linear ab Jahr (optional)").fill("2027");
  await angaben.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Gespeichert." })).toBeVisible();
  await expect(plan).toContainText("linear ab 2027");
  await expect(plan.locator(".table-row", { hasText: /^2027/ })).toContainText("3.751,72");
  await expect(angaben.getByLabel("Erinnerungswert 1 € bis zum Abgang stehen lassen")).not.toBeChecked();

  const sonderAfA = angaben.getByRole("button", { name: "Sonder-AfA speichern" });
  await expect(sonderAfA).toHaveCount(1);
  const betrag = angaben.getByRole("textbox", { name: "2026 (€)", exact: true });
  await betrag.fill("5000");
  const bestaetigung = angaben.getByRole("checkbox", { name: /maßgebliche Vorjahresgewinn/ });
  await sonderAfA.click();
  await expect(bestaetigung).toBeFocused();
  await expect(bestaetigung).toHaveAccessibleDescription("Bestätige die Voraussetzungen für die Sonder-AfA.");
  await bestaetigung.check();
  await sonderAfA.click();
  await expect(page.getByRole("status").filter({ hasText: "Sonder-AfA gespeichert." })).toBeVisible();
  await expect(plan.locator(".table-row", { hasText: /^2026/ })).toContainText("5.000,00 Sonder-AfA");
  await page.reload();
  await expect(betrag).toHaveValue("5.000,00");
  await expect(plan.locator(".table-row", { hasText: /^2026/ })).toContainText("5.000,00 Sonder-AfA");
  await betrag.fill("0");
  await sonderAfA.click();
  await expect(betrag).toHaveValue("0,00");
  await expect(plan.locator(".table-row", { hasText: /^2026/ })).not.toContainText("Sonder-AfA");
});

test("Anlage übernehmen: der erste Tag in Haben ist ein Monatserster, der 31.12. fragt nach dem 01.01. (#2714)", async () => {
  await go("/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  await form.getByLabel("Bezeichnung").fill("Drehbank Stichtag");
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Betriebs- und Geschäftsausstattung" });
  await form.getByLabel("Anschaffungsdatum").fill("2025-10-01");
  await form.getByLabel("Anschaffungskosten netto (€)").fill("1.200,00");
  await form.getByLabel("Nutzungsdauer in Jahren").fill("5");
  const tag = form.getByLabel("Erster Tag in Haben");
  await tag.fill("2025-12-31");
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("1.140,00");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  // Der Restbuchwert zum 31.12. gehört zum 01.01.; sonst zählte der Dezember doppelt
  await expect(tag).toBeFocused();
  await expect(tag).toHaveAccessibleDescription(/Der 31\.12\.2025 ist der letzte Tag des Jahres: Nimm den 01\.01\.2026/);
  await tag.fill("2026-01-01");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await page.waitForURL(/\/anlagen\/[0-9a-f-]{36}$/);
  const plan = page.getByRole("region", { name: "Abschreibungsplan", exact: true });
  await expect(plan.locator(".table-row", { hasText: /^2025/ })).toHaveCount(0);
  await expect(plan.locator(".table-row", { hasText: /^2026/ })).toContainText("240,00");
});

test("Beleg als Anlagegut: Wechsel von Fahrzeug zu Sonstige Transportmittel lässt die sechs Jahre für Pkw nicht stehen (#312)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "anhaenger.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Anhänger Center") }]);
  await expect(page.getByText("anhaenger.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /anhaenger\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await waehleKategorie(page.getByLabel("Kategorie"), "anlage");
  await page.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Fahrzeug" });
  await expect(page.getByLabel("Nutzungsdauer in Jahren")).toHaveValue("6");
  await page.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Transportmittel (z. B. Anhänger, Lastenrad, Boot)" });
  await expect(page.getByLabel("Nutzungsdauer in Jahren")).toHaveValue("");
  // Nicht buchen: der Beleg würde die folgenden Auswertungen verändern
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Anlage anlegen: Erinnerungswert angehakt, dann zu Computer gewechselt, wird ohne Erinnerungswert gespeichert", async () => {
  await go("/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  await form.getByLabel("Bezeichnung").fill("Notebook mit Haken");
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Betriebs- und Geschäftsausstattung" });
  await form.getByLabel("Nutzungsdauer in Jahren").fill("5");
  await form.getByLabel("Erinnerungswert 1 € bis zum Abgang stehen lassen").check();
  // Computer: Nutzungsdauer ein Jahr, ohne Erinnerungswert; das ausgeblendete Häkchen darf nicht mitgehen
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Computer, Hardware und Software" });
  await expect(form.getByLabel("Erinnerungswert 1 € bis zum Abgang stehen lassen")).toHaveCount(0);
  await form.getByLabel("Anschaffungsdatum").fill("2025-03-01");
  await form.getByLabel("Anschaffungskosten netto (€)").fill("1.500,00");
  await form.getByLabel("Erster Tag in Haben").fill("2026-01-01");
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("0,00");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await page.waitForURL(/\/anlagen\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("region", { name: "Abschreibungsplan", exact: true })).not.toContainText("Erinnerungswert");
});

test("Anlage: Eingaben direkt nach dem Speichern bleiben erhalten (#1793)", async () => {
  await go("/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  const bezeichnung = form.getByLabel("Bezeichnung");
  await bezeichnung.fill("Werkbank Sperre");
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Betriebs- und Geschäftsausstattung" });
  await form.getByLabel("Nutzungsdauer in Jahren").fill("10");
  await form.getByLabel("Anschaffungsdatum").fill("2025-03-01");
  await form.getByLabel("Anschaffungskosten netto (€)").fill("2.400,00");
  await form.getByLabel("Erster Tag in Haben").fill("2026-01-01");
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("2.200,00");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await page.waitForURL(/\/anlagen\/[0-9a-f-]{36}$/);
  // Das Formular der neuen Seite, nicht mehr das von „neu“
  await expect(page.getByRole("heading", { name: "Werkbank Sperre", level: 1 })).toBeVisible();

  await bezeichnung.fill("Werkbank gespeichert");
  await eingabeNachAktion(page, {
    aktion: form.getByRole("button", { name: "Speichern", exact: true }),
    feld: bezeichnung,
    text: "Gleich danach getippt",
    neuGeladen: page.getByRole("heading", { name: "Werkbank gespeichert", level: 1 }),
  });
});

test("Anlage: Kurz nacheinander gespeichert, baut sich das Formular jedes Mal neu auf (#1804)", async () => {
  // Die Anlage aus dem Test davor
  const form = page.getByRole("region", { name: "Angaben" });
  await kurzNacheinanderSpeichern({
    feld: form.getByLabel("Bezeichnung"),
    speichern: form.getByRole("button", { name: "Speichern", exact: true }),
    texte: ["Werkbank eins", "Werkbank zwei", "Werkbank drei"],
  });
});

test("Anlage: Speichern schlägt fehl, der Fokus steht danach wieder im Feld (#1793)", async () => {
  // Die Anlage aus den Tests davor
  await fokusNachFehlschlag(page, page.getByRole("region", { name: "Angaben" }).getByLabel("Bezeichnung"));
  // Die Anlage gehört nur diesen drei Tests: die folgenden rechnen ohne sie
  await page.locator(".page-head").getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Anlage löschen");
  await expect(page).toHaveURL(/\/anlagen(?:\?.*)?$/);
});

test("Anlage: Abgang als Entnahme ins Privatvermögen mit Entnahmewert und Vorsteuer beim Kauf (#1970)", async () => {
  await go("/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  await form.getByLabel("Bezeichnung").fill("Kamera Entnahme");
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Betriebs- und Geschäftsausstattung" });
  await form.getByLabel("Anschaffungsdatum").fill(`${YEAR - 2}-01-10`);
  await form.getByLabel("Anschaffungskosten netto (€)").fill("2.400,00");
  await form.getByLabel("Nutzungsdauer in Jahren").fill("4");
  await form.getByLabel("Erster Tag in Haben").fill(`${YEAR}-01-01`);
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("1.200,00");
  // Die Art des Abgangs gibt es erst mit Abgangsdatum; vorgewählt ist der Verkauf wie bisher
  const entnahme = form.getByRole("radio", { name: "Entnahme ins Privatvermögen" });
  await expect(entnahme).toHaveCount(0);
  await form.getByRole("textbox", { name: /^Abgang/ }).fill(`${YEAR}-10-15`);
  await expect(form.getByRole("radio", { name: "Verkauf oder Verschrottung" })).toBeChecked();
  await entnahme.check();
  // Ohne Entnahmewert: Fehler am Feld, der Fokus steht dort
  const wert = form.getByLabel("Entnahmewert netto (€)");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await expect(wert).toBeFocused();
  await expect(wert).toHaveAccessibleDescription(/Trag den Entnahmewert netto ein/);
  await wert.fill("800,00");
  const vorsteuer = form.getByRole("checkbox", { name: "Beim Kauf Vorsteuer gezogen" });
  await expect(vorsteuer).not.toBeChecked();
  await expect(vorsteuer).toHaveAccessibleDescription(/Umsatzsteuer an, 19\s%/);
  await vorsteuer.check();
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await page.waitForURL(/\/anlagen\/[0-9a-f-]{36}$/);

  const angaben = page.getByRole("region", { name: "Angaben" });
  await expect(angaben.getByRole("radio", { name: "Entnahme ins Privatvermögen" })).toBeChecked();
  await expect(angaben.getByLabel("Entnahmewert netto (€)")).toHaveValue("800,00");
  await expect(angaben.getByRole("checkbox", { name: "Beim Kauf Vorsteuer gezogen" })).toBeChecked();
  // Zurück zum Verkauf: die Entnahme fällt weg
  await angaben.getByRole("radio", { name: "Verkauf oder Verschrottung" }).check();
  await expect(angaben.getByLabel("Entnahmewert netto (€)")).toHaveCount(0);
  await angaben.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Gespeichert." })).toBeVisible();
  // Das Formular baut sich nach dem Speichern aus den gespeicherten Werten neu auf
  await expect(angaben.getByRole("radio", { name: "Verkauf oder Verschrottung" })).toBeChecked();
  await angaben.getByRole("radio", { name: "Entnahme ins Privatvermögen" }).check();
  await expect(angaben.getByLabel("Entnahmewert netto (€)")).toHaveValue("");
  // Die Anlage gehört nur diesem Test
  await page.locator(".page-head").getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Anlage löschen");
  await expect(page).toHaveURL(/\/anlagen(?:\?.*)?$/);
});

test("BWA: Abschreibungen anteilig aus dem Anlagenverzeichnis, mit Hinweis und Link zur Anlage, ohne axe-Verstöße (#1635)", async () => {
  // Zum 01.01. übernommen, 1.200 € auf 24 Restmonate: 50 € im Monat, im Vorjahr noch nichts
  await go("/anlagen/neu");
  const form = page.getByRole("region", { name: "Angaben" });
  await form.getByLabel("Bezeichnung").fill("Kamera BWA");
  await form.getByRole("combobox", { name: "Art", exact: true }).selectOption({ label: "Sonstige Betriebs- und Geschäftsausstattung" });
  await form.getByLabel("Anschaffungsdatum").fill(`${YEAR - 2}-01-10`);
  await form.getByLabel("Anschaffungskosten netto (€)").fill("2.400,00");
  await form.getByLabel("Nutzungsdauer in Jahren").fill("4");
  await form.getByLabel("Erster Tag in Haben").fill(`${YEAR}-01-01`);
  await form.getByLabel("Restbuchwert zum Vortag (€)").fill("1.200,00");
  await form.getByRole("button", { name: "Anlage übernehmen" }).click();
  await page.waitForURL(/\/anlagen\/[0-9a-f-]{36}$/);
  const anlage = new URL(page.url()).pathname;

  const bwa = `/auswertungen/bwa?jahr=${YEAR}&zeitraum=m3&vergleich=vorjahr&zeile=abschreibungen`;
  await go(bwa);
  const hinweis = page.getByRole("note").filter({ hasText: "Abschreibungen anteilig aus dem Anlagenverzeichnis; gebucht wird zum Jahresende." });
  await expect(hinweis).toBeVisible();
  await expect(hinweis.getByRole("link", { name: "Anlagenverzeichnis" })).toHaveAttribute("href", "/anlagen");
  // Drilldown: der Monatsanteil führt zur Anlage
  const details = page.getByRole("region", { name: /^Abschreibungen · / });
  const anteil = page.getByRole("link", { name: "Anlage Kamera BWA · anteilig" });
  await expect(details.getByRole("row").filter({ has: anteil })).toContainText("50,00");
  await expect(details.locator(anteil)).toHaveAttribute("href", anlage);
  // „Warum?“: je Anlage, im Vorjahr ohne Anteil
  const warum = details.getByRole("region", { name: "Warum?" });
  await expect(warum.getByRole("columnheader", { name: "Kontakt oder Anlage" })).toBeVisible();
  const zeile = warum.getByRole("row").filter({ has: page.getByRole("link", { name: "Kamera BWA", exact: true }) });
  await expect(zeile.getByRole("link")).toHaveAttribute("href", anlage);
  await expect(zeile).toContainText("neu");

  // Ohne Vergleich nur der Hinweis; Desktop und Handy, alle Themes
  const vorher = page.viewportSize();
  await ohneAxeVerstoesse(page, [bwa, `/auswertungen/bwa?jahr=${YEAR}&zeitraum=m3`]);
  await kontrasteInThemes(page, [bwa]);
  if (vorher) await page.setViewportSize(vorher);

  // Die Anlage gehört nur diesem Test
  await go(anlage);
  await page.locator(".page-head").getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Anlage löschen");
  await expect(page).toHaveURL(/\/anlagen(?:\?.*)?$/);
});

test("Aufteilen mit zu viel verteilt: der Fehler am Betrag sagt, wie viel zu viel ist (Review #970)", async () => {
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    [
      dkb(day(0)),
      dkb(day(0)),
      "Gebucht",
      "Max Mustermann",
      "Kasse Überschuss",
      "Zahlung Ueberschuss",
      "Ausgang",
      "DE91750500000000123456",
      "-43,00",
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
    .setInputFiles([{ name: "ueberschuss.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/1 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  await page
    .getByRole("link", { name: /Kasse Überschuss/ })
    .first()
    .click();
  await warteAufSeite(page);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await panel.getByRole("button", { name: "Aufteilen" }).click();
  const form = panel.getByRole("form", { name: "Umsatz aufteilen" });
  const rows = form.locator(".split-row");
  // Aufgeteilt wird in mindestens zwei Teile: „Entfernen“ fehlt an beiden und erscheint mit dem dritten (#2199)
  const teilEntfernen = form.getByRole("button", { name: /^Teil \d+ entfernen$/ });
  await expect(rows).toHaveCount(2);
  await expect(teilEntfernen).toHaveCount(0);
  await form.getByRole("button", { name: "Teil hinzufügen" }).click();
  await expect(teilEntfernen).toHaveCount(3);
  await form.getByRole("button", { name: "Teil 3 entfernen" }).click();
  await expect(rows).toHaveCount(2);
  await expect(teilEntfernen).toHaveCount(0);
  // Bei 20 Teilen fehlt „Teil hinzufügen“, an seiner Stelle steht die Grenze; nach dem Entfernen eines Teils ist er wieder da (#2233)
  const teil = form.getByRole("button", { name: "Teil hinzufügen" });
  const grund = form.getByText("Höchstens 20 Teile.");
  await expect(grund).toHaveCount(0);
  for (let n = 2; n < 20; n++) await teil.click();
  await expect(rows).toHaveCount(20);
  await expect(teil).toHaveCount(0);
  await expect(grund).toBeVisible();
  await form.getByRole("button", { name: "Teil 20 entfernen" }).click();
  await expect(teil).toBeVisible();
  await expect(grund).toHaveCount(0);
  for (let n = 19; n > 2; n--) await form.getByRole("button", { name: `Teil ${n} entfernen` }).click();
  await expect(rows).toHaveCount(2);
  await rows.nth(0).locator("select").first().selectOption("privat");
  await rows.nth(0).getByLabel("Betrag").fill("-40,00");
  await rows.nth(1).locator("select").first().selectOption("privat");
  // Zusammen -46,00 € bei einem Umsatz von -43,00 €: 3,00 € zu viel verteilt
  await rows.nth(1).getByLabel("Betrag").fill("-6,00");
  await form.getByRole("button", { name: "Aufteilen und buchen" }).click();
  await expect(rows.nth(1).getByLabel("Betrag")).toBeFocused();
  await expect(rows.nth(1).getByLabel("Betrag")).toHaveAccessibleDescription("Zusammen sind 3,00 € zu viel verteilt.");
  // Richtig verteilt und gebucht, damit kein offener Umsatz für die folgenden Tests stehen bleibt
  await rows.nth(1).getByLabel("Betrag").fill("-3,00");
  await form.getByRole("button", { name: "Aufteilen und buchen" }).click();
  await expect(panel.getByText("Zugeordnet")).toBeVisible();
});

test("Steuerzahlung im Bankabgleich: Gewerbesteuerbescheid auf Steuer und Verspätungszuschlag aufteilen, in der EÜR nur nachrichtlich", async () => {
  const bezugsjahr = String(YEAR - 2);
  const csv =
    "﻿" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    [
      dkb(day(0)),
      dkb(day(0)),
      "Gebucht",
      "Max Mustermann",
      "Stadtkasse Regensburg",
      `GewSt ${bezugsjahr} Bescheid`,
      "Ausgang",
      "DE91750500000000123456",
      "-543,00",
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
    .setInputFiles([{ name: "gewerbesteuer.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/1 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  await page
    .getByRole("link", { name: /Stadtkasse Regensburg/ })
    .first()
    .click();
  await warteAufSeite(page);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await expect(panel.getByRole("heading", { name: "Stadtkasse Regensburg" })).toBeVisible();

  // „Buchen“ bleibt bedienbar; ohne Bezugsjahr steht der Fehler am Feld, der Fokus dort, gebucht wird nichts (DESIGN.md, Gesperrte Knöpfe)
  await panel.getByRole("button", { name: "Direkt buchen", exact: true }).click();
  await panel.getByLabel("Buchen als").selectOption("steuer");
  await panel.getByLabel("Bezugsjahr").fill("");
  await panel.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(panel.getByLabel("Bezugsjahr")).toBeFocused();
  await expect(panel.getByLabel("Bezugsjahr")).toHaveAccessibleDescription("Trag das Bezugsjahr vierstellig ein, etwa 2025.");
  await expect(panel.getByText("Zugeordnet")).toHaveCount(0);

  // Eine Zahlung, zwei Teile: die Steuer für ein Vorjahr und der Verspätungszuschlag, beide zur Gewerbesteuer
  await panel.getByRole("button", { name: "Aufteilen" }).click();
  const form = panel.getByRole("form", { name: "Umsatz aufteilen" });
  const rows = form.locator(".split-row");
  for (const [index, posten, betrag] of [
    [0, "steuer", "-500,00"],
    [1, "verspaetung", "-43,00"],
  ] as const) {
    const row = rows.nth(index);
    // Ziel des Teils: die erste Auswahl der Zeile („Teil 1“, „Teil 2“)
    await row.locator("select").first().selectOption("steuer");
    await row.getByLabel("Steuerart").selectOption("gewst");
    await row.getByLabel("Bezugsjahr").fill(bezugsjahr);
    await row.getByLabel("Teil der Zahlung").selectOption(posten);
    await row.getByLabel("Betrag").fill(betrag);
  }
  await expect(form.getByText("Keine Betriebsausgabe, auch nicht Zinsen und Zuschläge darauf (§ 4 Abs. 5b EStG)").first()).toBeVisible();

  // Ergeben die Teile nicht den Umsatz, steht der fehlende Rest am Betrag des letzten Teils
  await rows.nth(1).getByLabel("Betrag").fill("-40,00");
  await form.getByRole("button", { name: "Aufteilen und buchen" }).click();
  await expect(rows.nth(1).getByLabel("Betrag")).toBeFocused();
  await expect(rows.nth(1).getByLabel("Betrag")).toHaveAccessibleDescription("Zusammen fehlen noch -3,00 €.");
  await rows.nth(1).getByLabel("Betrag").fill("-43,00");
  await expect(rows.nth(1).getByLabel("Betrag")).not.toHaveAttribute("aria-invalid");
  await mitServerAufrufen(page, () => form.getByRole("button", { name: "Aufteilen und buchen" }).click());
  await expect(panel.getByText(`Steuer: Gewerbesteuer ${bezugsjahr} · Zahlung`)).toBeVisible();
  await expect(panel.getByText(`Steuer: Gewerbesteuer ${bezugsjahr} · Verspätungszuschlag (§ 152 AO) oder Zwangsgeld (§ 329 AO)`)).toBeVisible();

  // Keine Betriebsausgabe: die EÜR nennt die Gewerbesteuer nur nachrichtlich
  await go("/auswertungen");
  const nachrichtlich = page.getByRole("row", { name: /Nachrichtlich: Gewerbesteuer/ });
  await expect(nachrichtlich).toContainText("543,00");
});

test("Darlehen: anlegen, Auszahlung zuordnen, Rate in Tilgung und Zinsen aufteilen, Bestand sinkt um die Tilgung", async () => {
  await go("/darlehen");
  const neu = page.getByRole("form", { name: "Darlehen anlegen" });
  await neu.getByLabel("Name").fill("Hausbank Investitionskredit");
  // Nicht lesbare Restschuld: Meldung am Feld, Fokus dort, nichts angelegt (#1270)
  const restschuld = neu.getByLabel(/Restschuld bei Übernahme/);
  await restschuld.fill("12€50");
  await neu.getByRole("button", { name: "Darlehen anlegen" }).click();
  await expect(neu.getByText("Trag die Restschuld ein, etwa 25.000,00, oder lass das Feld leer.")).toBeVisible();
  await expect(restschuld).toBeFocused();
  await expect(page.getByRole("row", { name: /Hausbank Investitionskredit/ })).toHaveCount(0);
  // Restschuld ohne Stichtag: Meldung am Stichtag statt der Ablehnung durch den Server
  await restschuld.fill("25.000,00");
  await neu.getByRole("button", { name: "Darlehen anlegen" }).click();
  await expect(neu.getByText("Wähle den Stichtag der Restschuld.")).toBeVisible();
  await expect(neu.getByLabel("Stichtag der Restschuld")).toBeFocused();
  await restschuld.fill("");
  await neu.getByRole("button", { name: "Darlehen anlegen" }).click();
  await expect(page.getByRole("row", { name: /Hausbank Investitionskredit/ })).toContainText("0630");

  const csv =
    "﻿" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    [
      [dkb(day(-1)), "Hausbank Regensburg", "Max Mustermann", "Auszahlung Darlehen 4711", "Eingang", "10.000,00"],
      [dkb(day(0)), "Max Mustermann", "Hausbank Regensburg", "Rate Darlehen 4711", "Ausgang", "-1.000,00"],
    ]
      .map(([date, from, to, purpose, type, amount]) =>
        [date, date, "Gebucht", from, to, purpose, type, "DE27750500000000654321", amount, "", "", ""].map((v) => `"${v}"`).join(";"),
      )
      .join("\n") +
    "\n";
  await go("/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "darlehen.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/2 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Zuordnung" });

  // Auszahlung: ohne Rechnung als Darlehen, erfolgsneutral
  await page
    .getByRole("link", { name: /Auszahlung Darlehen 4711/ })
    .first()
    .click();
  await warteAufSeite(page);
  // Erst weiter, wenn rechts der gewählte Umsatz steht; sonst gehört das Formular noch zum vorigen
  await expect(panel.getByText("Auszahlung Darlehen 4711")).toBeVisible();
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("darlehen");
  await expect(panel.getByLabel("Teil der Rate")).toHaveValue("auszahlung");
  await panel.getByRole("button", { name: "Buchen", exact: true }).click();
  // Erst gebucht, dann weiter: waitForLoadState wartet nicht auf die Buchung, ohne sie fehlt der Vorschau der Bestand (#2192).
  // Das Panel springt danach zum nächsten offenen Umsatz; offen bleibt nur die Rate
  await expect(page.getByRole("group", { name: "Filter" }).getByRole("link", { name: "Offen · 1", exact: true })).toBeVisible();

  // Liquiditätsvorschau (#1381): Bestand, aber noch keine Rate zugeordnet
  await go("/auswertungen/liquiditaet");
  await expect(page.getByRole("note").filter({ hasText: "Für das Darlehen „Hausbank Investitionskredit“ ist noch keine Rate zugeordnet" })).toBeVisible();
  await go("/bank");

  // Rate: 800 € Tilgung und 200 € Zinsen
  await page
    .getByRole("link", { name: /Rate Darlehen 4711/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByText("Rate Darlehen 4711")).toBeVisible();
  await panel.getByRole("button", { name: "Aufteilen" }).click();
  const form = panel.getByRole("form", { name: "Umsatz aufteilen" });
  const rows = form.locator(".split-row");
  for (const [index, teil, betrag] of [
    [0, "tilgung", "-800,00"],
    [1, "zins", "-200,00"],
  ] as const) {
    const row = rows.nth(index);
    await row.locator("select").first().selectOption("darlehen");
    await row.getByLabel("Teil der Rate").selectOption(teil);
    await row.getByLabel("Betrag").fill(betrag);
  }
  await mitServerAufrufen(page, () => form.getByRole("button", { name: "Aufteilen und buchen" }).click());
  await expect(panel.getByText("Darlehen: Darlehen Hausbank Investitionskredit · Tilgung")).toBeVisible();
  await expect(panel.getByText("Darlehen: Darlehen Hausbank Investitionskredit · Zinsen")).toBeVisible();

  await go("/darlehen");
  await expect(page.getByRole("row", { name: /Hausbank Investitionskredit/ })).toContainText("9.200,00");

  // Die Liquiditätsvorschau schreibt die eine Rate monatlich fort, mit Link zu den Darlehen. Sie steht im nächsten Monat oder,
  // wenn der Termin auf ein Wochenende oder einen Feiertag fällt, im übernächsten (Rate am 31.12.2026, Termin 31.01.2027 ist
  // ein Sonntag, abgebucht am 01.02.): deshalb die ersten drei Zeiträume
  await go("/auswertungen/liquiditaet?horizont=12m");
  await expect(page.getByText(/noch keine Rate zugeordnet/)).toHaveCount(0);
  const tabelle = page.getByRole("table", { name: "Liquiditätsvorschau 12 Monate" });
  const rate = page.locator(".liq-posten").getByRole("link", { name: "Hausbank Investitionskredit, Rate wie zuletzt gezahlt, monatlich angenommen" });
  for (const umschalter of (await tabelle.locator("a[aria-expanded]").all()).slice(0, 3)) {
    await umschalter.click();
    if (await rate.isVisible()) break;
  }
  await expect(rate).toBeVisible();
  await rate.click();
  await expect(page).toHaveURL(/\/darlehen$/);
});

test("Beleg: Kategorie und Bezahlung aus früheren Belegen des Lieferanten, mit Begründung, übernehmen auf Klick (#295)", async ({ browser }) => {
  const beleg = async (n: number) => {
    await go("/belege");
    await page
      .locator("input[type=file][multiple]")
      .setInputFiles([{ name: `kiosk-${n}.jpg`, mimeType: "image/jpeg", buffer: await receiptJpeg(browser, `Kiosk am Markt ${n}`) }]);
    await expect(page.getByText(`kiosk-${n}.jpg: abgelegt.`)).toBeVisible();
    await page
      .getByRole("link", { name: new RegExp(`kiosk-${n}\\.jpg`) })
      .first()
      .click();
    await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
    await warteAufSeite(page);
    await page.getByLabel("Lieferant", { exact: true }).fill("Kiosk am Markt");
    await page.getByLabel("Rechnungsnummer").fill(`Q-${n}`);
    await page.getByLabel("Belegdatum").fill(day(-3));
    await nettoEintragen(page, "10,00");
  };
  // Zwei Belege als Telefon, privat bezahlt
  for (const n of [1, 2]) {
    await beleg(n);
    await waehleKategorie(page.getByLabel("Kategorie"), "telefon");
    await bezahlungWaehlen(page, "privat");
    await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
    await mitServerAufrufen(page, () => bestaetigen(page, "Buchen"));
    await expect(page.getByText(/Der Beleg ist festgeschrieben/)).toBeVisible();
  }
  // Der dritte: Hinweise mit Anzahl und Tag der letzten Buchung, gewählt wird erst mit „übernehmen“
  await beleg(3);
  await mitServerAufrufen(page, () => page.locator(".page-head").getByRole("button", { name: "Speichern" }).click());
  const heute = new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });
  const kategorie = positionsKarte(page);
  await expect(kategorie).toContainText(new RegExp(`Bisher 2× als Telefon \\([0-9]{4}\\) gebucht, zuletzt am ${heute.replaceAll(".", "[.]")}`));
  const bezahlung = page.locator(".beleg-bezahlung");
  await expect(bezahlung).toContainText(`Bisher 2× privat bezahlt, zuletzt am ${heute}`);
  await expect(bezahlungFeld(page)).toHaveText("Über das Geschäftskonto");
  await bezahlung.getByRole("button", { name: "übernehmen" }).click();
  await expect(bezahlungFeld(page)).toHaveText("Privat bezahlt (Privateinlage)");
  await expect(bezahlung.getByRole("button", { name: "übernehmen" })).toBeHidden();
  await kategorie.getByRole("button", { name: "für Positionen ohne Kategorie übernehmen" }).click();
  await expect(kategorieFeld(page)).toHaveValue(kategorieName("telefon"));
  // Nichts ist gebucht, bis bestätigt wird
  await expect(page.getByText(/Der Beleg ist festgeschrieben/)).toBeHidden();
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await mitServerAufrufen(page, () => bestaetigen(page, "Buchen"));
  await expect(page.getByText(/Der Beleg ist festgeschrieben/)).toBeVisible();
});

test("Direkt buchen auf eine Kategorie: Zahlung eines Privatkunden mit 19 %, Ausgabe ohne Vorsteuer (#324)", async () => {
  const zeile = (name: string, zweck: string, betrag: string) =>
    [dkb(day(0)), dkb(day(0)), "Gebucht", betrag.startsWith("-") ? "Max Mustermann" : name, betrag.startsWith("-") ? name : "Max Mustermann", zweck]
      .concat([betrag.startsWith("-") ? "Ausgang" : "Eingang", "", betrag, "", "", ""])
      .map((v) => `"${v}"`)
      .join(";");
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `${zeile("Erika Beispiel", "Reparatur Notebook", "119,00")}\n${zeile("Kiosk am Markt", "Prepaid-Aufladung", "-35,70")}\n`;
  await go("/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "direkt.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/2 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Zuordnung" });

  // Eingang: Erlöse mit 19 %, Netto und Steuer werden angezeigt
  await page
    .getByRole("link", { name: /Erika Beispiel/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByRole("heading", { name: "Erika Beispiel" })).toBeVisible();
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await expect(panel.getByRole("combobox", { name: "Kategorie", exact: true })).toHaveValue(kategorieName("erloese"));
  await expect(panel.getByRole("combobox", { name: "Steuersatz", exact: true })).toHaveValue("1900");
  await expect(panel.getByText("100,00 € netto, 19,00 € Umsatzsteuer")).toBeVisible();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());

  // Ausgang: Telefon, brutto ohne Vorsteuer; einen Steuersatz gibt es dort nicht
  await page
    .getByRole("link", { name: /Kiosk am Markt/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByRole("heading", { name: "Kiosk am Markt" })).toBeVisible();
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "telefon");
  await expect(panel.getByRole("combobox", { name: "Steuersatz", exact: true })).toBeHidden();
  await expect(panel.getByText(/ohne Vorsteuer/)).toBeVisible();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
  await expect(panel.getByText(/Direkt: Telefon \([0-9]{4}\)/)).toBeVisible();

  // In der Voranmeldung des Monats als Direktbuchung unter Kz 81, verlinkt auf den Bankumsatz mit seiner Zuordnung
  await go(`/umsatzsteuer/${day(0).slice(0, 7)}`);
  await page
    .getByRole("button", { name: /Direktbuchung/ })
    .first()
    .click();
  await page.getByRole("link", { name: "Direkt gebucht · Erika Beispiel" }).click();
  await page.waitForURL(/\/bank\?/);
  await warteAufSeite(page);
  await expect(panel.getByText("Direkt: Erlöse 19 %")).toBeVisible();
});

test("Von der Zuordnung zur Buchung im Journal und über die Herkunft „Bank“ zurück zum Umsatz (#1855)", async () => {
  // Gewählt ist noch die Zahlung von Erika Beispiel aus dem Test davor
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await expect(panel.getByText("Direkt: Erlöse 19 %")).toBeVisible();
  await panel.getByRole("link", { name: /^Buchung vom / }).click();
  await page.waitForURL(/\/buchungen\?.*#buchung-/);
  const zeile = page.locator('tr[aria-current="true"]');
  await expect(zeile).toContainText("Erika Beispiel");
  await expect(zeile).toBeFocused();
  // Bisher führte die Herkunft nur auf die Seite Bank; jetzt öffnet sie genau diesen Umsatz
  await zeile.getByRole("link", { name: "Bank", exact: true }).click();
  await page.waitForURL(/\/bank\?.*umsatz=/);
  await warteAufSeite(page);
  await expect(panel.getByRole("heading", { name: "Erika Beispiel" })).toBeVisible();
  await expect(panel.getByText("Direkt: Erlöse 19 %")).toBeVisible();
});

test("Direkt buchen als nicht steuerbare Einnahme: ohne Steuersatz, auch nach Wechsel von Erlöse 19 % (#1131)", async () => {
  const zeile = (name: string, zweck: string, betrag: string) =>
    [dkb(day(0)), dkb(day(0)), "Gebucht", betrag.startsWith("-") ? "Max Mustermann" : name, betrag.startsWith("-") ? name : "Max Mustermann", zweck]
      .concat([betrag.startsWith("-") ? "Ausgang" : "Eingang", "", betrag, "", "", ""])
      .map((v) => `"${v}"`)
      .join(";");
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `${zeile("Versandlager GmbH", "Erstattung verlorene Ware", "12,50")}\n${zeile("Versandlager GmbH", "Rückforderung Erstattung", "-4,20")}\n`;
  await go("/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "schadenersatz.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/2 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Zuordnung" });

  await page
    .getByRole("link", { name: /Erstattung verlorene Ware/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByText("Erstattung verlorene Ware")).toBeVisible();
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  // Vorbelegt bleibt Erlöse 19 %; der Wechsel setzt den Satz zurück, ein Steuersatz-Feld gibt es dann nicht
  await expect(panel.getByRole("combobox", { name: "Kategorie", exact: true })).toHaveValue(kategorieName("erloese"));
  await expect(panel.getByRole("combobox", { name: "Steuersatz", exact: true })).toHaveValue("1900");
  await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "nichtSteuerbar");
  await expect(panel.getByRole("combobox", { name: "Steuersatz", exact: true })).toBeHidden();
  await expect(panel.getByText("Gebucht als Einnahme ohne Umsatzsteuer, nicht in der Voranmeldung.", { exact: false })).toBeVisible();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());

  // Danach steht die Rückforderung im Panel: Ausgang, vorbelegt als Ausgabe; ebenfalls nicht steuerbar, mindert die Einnahme
  await expect(panel.getByText("Rückforderung Erstattung")).toBeVisible();
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "nichtSteuerbar");
  await expect(panel.getByRole("combobox", { name: "Steuersatz", exact: true })).toBeHidden();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
  await expect(panel.getByText("Direkt: Nicht steuerbare Einnahme")).toBeVisible();
});

test("Steuerfreie Erlöse mit Befreiungsvorschrift und Leistungsdatum direkt buchen (#1216)", async () => {
  const zahlungstag = day(0);
  const leistungstag = day(-1);
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `"${dkb(zahlungstag)}";"${dkb(zahlungstag)}";"Gebucht";"Erika Beispiel";"Max Mustermann";"Heilbehandlung Praxis 1216";"Eingang";"";"150,00";"";"";""\n`;
  await go("/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "heilbehandlung.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  const umsatz = page.getByRole("region", { name: "Umsätze", exact: true }).getByRole("link", { name: /Heilbehandlung Praxis 1216/ });
  await umsatz.click();
  await expect(page).toHaveURL(/[?&]umsatz=[0-9a-f-]{36}/);
  await gehe(page, page.url());

  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "steuerfrei");
  await expect(panel.getByRole("combobox", { name: "Steuersatz" })).toHaveCount(0);

  const befreien = panel.getByLabel("Befreiungsvorschrift (§ 4 Nr.)", { exact: true });
  const buchstabe = panel.getByLabel("Buchstabe (falls vorhanden)");
  const leistungsdatum = panel.getByLabel("Leistungsdatum", { exact: true });
  const buchen = panel.getByRole("button", { name: "Buchen", exact: true });
  await buchen.click();
  await expect(befreien).toBeFocused();
  await befreien.fill("8");
  await buchstabe.fill("a");
  await buchen.click();
  await expect(leistungsdatum).toBeFocused();
  await leistungsdatum.fill(leistungstag);
  await buchen.click();
  const hilfsumsatz = panel.getByLabel("Hilfsumsatz (§ 19 Abs. 2 UStG)", { exact: true });
  await expect(hilfsumsatz).toBeFocused();
  await expect(hilfsumsatz).toHaveAttribute("aria-invalid", "true");
  await hilfsumsatz.click();
  await panel.getByRole("option", { name: "Nein", exact: true }).click();
  await befreien.fill("14");
  const vorschlag = panel.getByRole("table", { name: "Buchungsvorschlag" });
  await expect(vorschlag.getByRole("row")).toHaveCount(2);
  await expect(vorschlag).toContainText(/8100|4100/);
  await expect(vorschlag).toContainText("150,00");
  const vollzahlung = panel.getByRole("checkbox", { name: "Mit diesem Betrag vollständig bezahlt" });
  await buchen.click();
  await expect(vollzahlung).toBeFocused();
  await vollzahlung.check();
  const betrag = panel.getByLabel("Betrag", { exact: true });
  await betrag.fill("75,00");
  await expect(vollzahlung).not.toBeChecked();
  await buchen.click();
  await expect(vollzahlung).toBeFocused();
  await betrag.fill("150,00");
  await vollzahlung.check();
  await buchen.click();
  await gehe(page, "/bank?filter=alle");
  await umsatz.click();
  await expect(panel.getByText(/Steuerfreie Erlöse \(§ 4 Nr\. 14 a\).*Leistung am/)).toBeVisible();
});

/** Beleg mit abweichender IBAN aus dem Test unten, für die Prüfung mit axe */
let ibanBeleg = "";

test("Abweichende IBAN der E-Rechnung: Warnung am Beleg, gesperrt unter Überweisungen bis zur Entscheidung (#410)", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Netzwerk Hosting GmbH");
  await page.getByLabel("Kunde", { exact: true }).uncheck();
  await page.getByLabel("Lieferant", { exact: true }).check();
  await page.getByLabel("IBAN").fill("DE75 5121 0800 1245 1261 99");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  // Auftraggeberkonto für Überweisungen: das Girokonto aus dem Bankabgleich weiter oben

  // E-Rechnung mit IBAN DE02 1203 … (BT-84), anders als im Kontakt
  await go("/belege");
  const xml = readFileSync(new URL("../src/test-fixtures/erechnung/cii-prefixes.xml", import.meta.url));
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: "RE-2026-0815.xml", mimeType: "application/xml", buffer: xml }]);
  await expect(page.getByText("RE-2026-0815.xml: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /Netzwerk Hosting GmbH RE-2026\/0815/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  // Der Abgleich läuft, sobald der Kontakt am Beleg hängt
  await expect(page.getByRole("region", { name: "Bankverbindung prüfen" })).toHaveCount(0);
  await lieferantWaehlen(page, "Netzwerk Hosting GmbH");
  // Die E-Rechnung bringt zwei Zeilen mit, also je Zeile eine Kategorie (#1975); eine Kategorie am ganzen Beleg
  // gibt es dann nicht mehr
  await waehleKategorie(page.getByRole("combobox", { name: "Kategorie Position 1", exact: true }), "software");
  await waehleKategorie(page.getByRole("combobox", { name: "Kategorie Position 2", exact: true }), "software");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await bestaetigen(page, "Buchen");
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();
  ibanBeleg = new URL(page.url()).pathname;
  const pruefen = page.getByRole("region", { name: "Bankverbindung prüfen" });
  await expect(pruefen).toContainText("DE75 5121 0800 1245 1261 99");
  await expect(pruefen).toContainText("DE02 1203 0000 0000 2020 51");
  // Zum Überweisen: ohne Entscheidung kein GiroCode, sondern der Grund (#1967)
  const ueberweisen = page.getByRole("region", { name: "Zum Überweisen" });
  await ueberweisen.locator("summary").click();
  await expect(ueberweisen).toContainText("Die E-Rechnung nennt eine andere IBAN als der Kontakt: am Beleg entscheiden, welche gilt.");
  await expect(ueberweisen.getByRole("img")).toHaveCount(0);
  // Entschieden wird am Beleg, nicht im Kontakt
  await expect(ueberweisen.getByRole("link", { name: "Zum Kontakt" })).toHaveCount(0);

  // Ohne Entscheidung nicht auswählbar, auch nicht über „Alle auswählen“
  await go("/ueberweisungen");
  const zeile = page.locator(".table-row").filter({ hasText: "Netzwerk Hosting GmbH" });
  await expect(zeile.getByRole("checkbox")).toBeDisabled();
  await expect(zeile).toContainText("am Beleg entscheiden");
  // „Alle auswählen“ nimmt nur wählbare Zeilen; ist keine andere offen, ist der Knopf selbst gesperrt
  const alle = page.getByRole("button", { name: "Alle auswählen" });
  if (await alle.isEnabled()) await alle.click();
  await expect(zeile.getByRole("checkbox")).not.toBeChecked();
  await zeile.getByRole("link", { name: /am Beleg entscheiden/ }).click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);

  // Am gebuchten Beleg entscheiden: die IBAN der E-Rechnung nur für diesen Beleg
  await pruefen.getByRole("button", { name: "IBAN der E-Rechnung nur für diesen Beleg" }).click();
  await expect(pruefen).toContainText("Es gilt die IBAN der E-Rechnung, nur für diesen Beleg. Entschieden von");
  // Danach der GiroCode an die entschiedene IBAN über den offenen Betrag, mit den Angaben zum Gegenlesen (#1967)
  await page.reload();
  // Erst nach dem Laden klicken: Ein Klick vor der Hydrierung klappt den Bereich nicht auf
  await warteAufHydrierung(page);
  await ueberweisen.locator("summary").click();
  await expect(ueberweisen.getByRole("img", { name: /^GiroCode: 215,63\s€ an Netzwerk Hosting GmbH$/ })).toBeVisible();
  await expect(ueberweisen).toContainText("DE02 1203 0000 0000 2020 51");
  await expect(ueberweisen).toContainText("RE-2026/0815");
  await go("/ueberweisungen");
  await expect(zeile.getByRole("checkbox")).toBeEnabled();
  await expect(zeile).toContainText("DE02 1203 0000 0000 2020 51");
  await expect(zeile).toContainText("Am Beleg entschieden: IBAN der E-Rechnung nur für diesen Beleg");
  // Der Kontakt bleibt, wie er war
  await go("/kontakte");
  await page
    .getByRole("link", { name: /Netzwerk Hosting GmbH/ })
    .first()
    .click();
  await expect(page.getByLabel("IBAN")).toHaveValue(/DE75\s?5121/);
});

test("Vorschlag aus früheren Direktbuchungen: Kategorie vorbelegt, mit Begründung, gebucht erst auf Klick (#295)", async () => {
  // „Kiosk am Markt“ ist aus dem Test davor einmal als Telefon gebucht; zwei weitere Aufladungen kommen dazu
  const zeile = (datum: string, zweck: string, betrag: string) =>
    [datum, datum, "Gebucht", "Max Mustermann", "Kiosk am Markt", zweck, "Ausgang", "", betrag, "", "", ""].map((v) => `"${v}"`).join(";");
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `${zeile(dkb(day(0)), "Prepaid-Aufladung Mai", "-15,00")}\n${zeile(dkb(day(1)), "Prepaid-Aufladung Juli", "-20,00")}\n`;
  await go("/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "kiosk.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/2 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Zuordnung" });

  // Erst ein Telefon-Umsatz: noch kein Vorschlag (nur eine frühere Zuordnung), also von Hand
  await page
    .getByRole("link", { name: /Prepaid-Aufladung Mai/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByText("Prepaid-Aufladung Mai")).toBeVisible();
  await expect(panel.getByText("Vorschlag ohne Rechnung")).toBeHidden();
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "telefon");
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());

  // Danach: zweimal so gebucht, die Liste zeigt „Vorschlag“, rechts Begründung und vorbelegte Felder
  await expect(page.getByRole("link", { name: /Prepaid-Aufladung Juli/ }).first()).toContainText("Vorschlag");
  await page
    .getByRole("link", { name: /Prepaid-Aufladung Juli/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByText("Prepaid-Aufladung Juli")).toBeVisible();
  await expect(panel.getByLabel("Rechnung, Beleg oder Voranmeldung")).toBeVisible();
  await expect(panel.getByLabel("Buchen als")).toHaveCount(0);
  await panel.getByRole("button", { name: "Direkt buchen", exact: true }).click();
  await expect(panel.getByText("Vorschlag ohne Rechnung")).toBeVisible();
  await expect(panel.getByText(/Ausgabe: Telefon \([0-9]{4}\)/)).toBeVisible();
  await expect(panel.getByText(`2 von 2 Umsätzen von dieser Gegenpartei so gebucht, zuletzt am ${day(0).split("-").reverse().join(".")}`)).toBeVisible();
  await expect(panel.getByLabel("Buchen als")).toHaveValue("kategorie");
  await expect(panel.getByRole("combobox", { name: "Kategorie", exact: true })).toHaveValue(kategorieName("telefon"));
  // Nichts ist gebucht, bis bestätigt wird
  await expect(panel.getByText(/Direkt: Telefon \([0-9]{4}\)/)).toBeHidden();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
  // Danach springt die Auswahl zum nächsten offenen Umsatz; unter „Alle“ steht der gebuchte mit seiner Zuordnung
  await go("/bank?filter=alle");
  await page
    .getByRole("link", { name: /Prepaid-Aufladung Juli/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByText("Prepaid-Aufladung Juli")).toBeVisible();
  await expect(panel.getByText(/Direkt: Telefon \([0-9]{4}\)/)).toBeVisible();
});

test("Gelernte Erlöse als Kleinunternehmer, § 19 inzwischen aufgegeben: das Formular zeigt, was gebucht wird (#295)", async () => {
  // Drei Zahlungen eines Privatkunden im Vormonat, als noch die Kleinunternehmerregelung galt
  const datum = day(-40);
  const zeile = (zweck: string, betrag: string) =>
    [dkb(datum), dkb(datum), "Gebucht", "Paula Privat", "Max Mustermann", zweck, "Eingang", "DE02100100100006820199", betrag, "", "", ""]
      .map((v) => `"${v}"`)
      .join(";");
  const csv =
    "\ufeff" +
    `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `${zeile("Fenster putzen 1", "100,00")}\n${zeile("Fenster putzen 2", "200,00")}\n${zeile("Fenster putzen 3", "300,00")}\n`;
  await go("/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "paula.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText(/3 neue Umsätze/)).toBeVisible({ timeout: 30_000 });

  // Stand im Änderungsprotokoll: im Vormonat Kleinunternehmer, heute nicht mehr (Ausschalten geht jederzeit).
  // Zwei Zahlungen von damals als Erlöse ohne Steuer zugeordnet.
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
    for (const zweck of ["Fenster putzen 1", "Fenster putzen 2"]) {
      await sql`insert into allocations (transaction_id, kind, amount, category, tax_rate)
        select id, 'kategorie', amount, 'erloese', 0 from bank_transactions where purpose = ${zweck}`;
    }
  } finally {
    await sql.end();
  }

  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await go("/bank");
  await page
    .getByRole("link", { name: /Fenster putzen 3/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByText("Fenster putzen 3")).toBeVisible();
  await panel.getByRole("button", { name: "Direkt buchen", exact: true }).click();
  // Vorgeschlagen und vorbelegt sind Erlöse ohne Steuer; das Formular darf nicht „19 %“ zeigen
  await expect(panel.getByText("Einnahme: Erlöse (Kleinunternehmer)")).toBeVisible();
  await expect(panel.getByLabel("Buchen als")).toHaveValue("kategorie");
  await expect(panel.getByRole("combobox", { name: "Steuersatz", exact: true })).not.toHaveValue("1900");
  await expect(panel.getByText("Als Kleinunternehmer ohne Umsatzsteuer (§ 19 UStG).")).toBeVisible();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
  // Gebucht wie angezeigt: ohne Steuer, wie am Tag der Zahlung
  await go("/bank?filter=alle");
  await page
    .getByRole("link", { name: /Fenster putzen 3/ })
    .first()
    .click();
  await warteAufSeite(page);
  await expect(panel.getByText("Fenster putzen 3")).toBeVisible();
  await expect(panel.getByText("Direkt: Erlöse (Kleinunternehmer)")).toBeVisible();
});

test("Neuer Lieferant aus der E-Rechnung: Anschrift vorbelegt, IBAN nur als Vorschlag zum Übernehmen (#329)", async () => {
  await go("/belege");
  // Eigene Rechnungsnummer, damit die Datei keine Dublette eines anderen Tests ist
  const xml = readFileSync(new URL("../src/test-fixtures/erechnung/cii-prefixes.xml", import.meta.url), "utf8").replaceAll("RE-2026/0815", "RE-2026/0816");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: "RE-2026-0816.xml", mimeType: "application/xml", buffer: Buffer.from(xml) }]);
  await expect(page.getByText("RE-2026-0816.xml: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /Netzwerk Hosting GmbH RE-2026\/0816/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await neuenLieferantenOeffnen(page);
  const dialog = page.getByRole("dialog", { name: "Neuen Lieferanten anlegen" });
  await expect(dialog.getByLabel("Name oder Firma")).toHaveValue("Netzwerk Hosting GmbH");
  await expect(dialog.getByLabel("Straße und Hausnummer")).not.toHaveValue("");
  await expect(dialog.getByLabel("PLZ")).not.toHaveValue("");
  await expect(dialog.getByLabel("Ort")).not.toHaveValue("");
  // Die IBAN steht nicht von selbst im Feld, nur als Vorschlag mit Herkunft und Prüfziffer
  const iban = dialog.getByLabel("IBAN");
  await expect(iban).toHaveValue("");
  await expect(dialog.getByText(/Vorschlag vom Beleg: DE02 1203 0000 0000 2020 51, aus der E-Rechnung \(BT-84\)\. Prüfziffer stimmt\./)).toBeVisible();
  await dialog.getByRole("button", { name: "IBAN übernehmen" }).click();
  await expect(iban).toHaveValue("DE02 1203 0000 0000 2020 51");
  await expect(iban).toBeFocused();
  // Rücktaste und Entf auf dem Leerzeichen einer Gruppe nähmen nur es weg, und die Umformung stellte es sofort
  // wieder her: Stattdessen fällt die Ziffer davor (Rücktaste) beziehungsweise dahinter (Entf). Getippt bleibt
  // die Schreibmarke hinter der neuen Ziffer, obwohl ein Leerzeichen in die Gruppe rückt.
  await iban.evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 5));
  await iban.press("Backspace");
  await expect(iban).toHaveValue("DE01 2030 0000 0002 0205 1");
  await expect(iban).toHaveJSProperty("selectionStart", 3);
  await iban.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
  await iban.press("Delete");
  await expect(iban).toHaveValue("DE01 0300 0000 0020 2051");
  await expect(iban).toHaveJSProperty("selectionStart", 5);
  await iban.evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 5));
  await iban.press("5");
  await expect(iban).toHaveValue("DE01 5030 0000 0002 0205 1");
  await expect(iban).toHaveJSProperty("selectionStart", 6);
  // Wieder die vollständige IBAN, damit der Lieferant darunter wie geplant angelegt wird
  await iban.fill("DE02120300000000202051");
  await expect(iban).toHaveValue("DE02 1203 0000 0000 2020 51");
  await dialog.getByRole("button", { name: "Lieferanten anlegen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Netzwerk Hosting GmbH");
});

test("IBAN aus der E-Rechnung ohne Kontakt-IBAN: gesperrt bis zur Bestätigung, auf Wunsch auch in den Kontakt (#410)", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Hosting Süd GmbH");
  await page.getByLabel("Kunde", { exact: true }).uncheck();
  await page.getByLabel("Lieferant", { exact: true }).check();
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  const kontaktUrl = page.url();

  await go("/belege");
  const xml = readFileSync(new URL("../src/test-fixtures/erechnung/cii-prefixes.xml", import.meta.url), "utf8").replaceAll("RE-2026/0815", "RE-2026/0817");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: "RE-2026-0817.xml", mimeType: "application/xml", buffer: Buffer.from(xml) }]);
  await expect(page.getByText("RE-2026-0817.xml: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /RE-2026\/0817/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await lieferantWaehlen(page, "Hosting Süd GmbH");
  // Die E-Rechnung bringt zwei Zeilen mit, je Zeile eine Kategorie (#1975)
  await waehleKategorie(page.getByRole("combobox", { name: "Kategorie Position 1", exact: true }), "software");
  await waehleKategorie(page.getByRole("combobox", { name: "Kategorie Position 2", exact: true }), "software");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await bestaetigen(page, "Buchen");
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();
  const belegUrl = page.url();
  const offen = page.getByRole("region", { name: "IBAN aus der E-Rechnung, noch nicht bestätigt" });
  await expect(offen).toContainText("DE02 1203 0000 0000 2020 51");

  // Bis zur Bestätigung gesperrt, auch für „Alle auswählen“
  await go("/ueberweisungen");
  const zeile = page.locator(".table-row").filter({ hasText: "RE-2026/0817" });
  await expect(zeile.getByRole("checkbox")).toBeDisabled();
  await expect(zeile).toContainText("noch nicht bestätigt");
  const alle = page.getByRole("button", { name: "Alle auswählen" });
  if (await alle.isEnabled()) await alle.click();
  await expect(zeile.getByRole("checkbox")).not.toBeChecked();

  // Übernehmen und zusätzlich in den Kontakt: danach gilt die IBAN des Kontakts, der Hinweis entfällt
  await go(new URL(belegUrl).pathname);
  await offen.getByLabel("Auch im Kontakt des Lieferanten eintragen").check();
  await offen.getByRole("button", { name: "Übernehmen" }).click();
  await expect(offen).toHaveCount(0);
  await go("/ueberweisungen");
  await expect(zeile.getByRole("checkbox")).toBeEnabled();
  await expect(zeile).toContainText("DE02 1203 0000 0000 2020 51");
  await go(new URL(kontaktUrl).pathname);
  await expect(page.getByLabel("IBAN")).toHaveValue(/DE02\s?1203/);
});

test("Sammelrechnung des Dienstleisters: an der Gebührenzeile als bester Treffer, ein Klick ordnet alle Gebühren und Gutschriften des Monats zu (#680)", async ({
  browser,
}) => {
  // Oktober vor dem Vorjahr: ohne Buchungen, damit die übrigen Auswertungen dieses Durchlaufs unverändert bleiben
  const year = YEAR - 2;
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "etsy-gebuehren.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Etsy Ireland UC") }]);
  await expect(page.getByText("etsy-gebuehren.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /etsy-gebuehren\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  const beleg = new URL(page.url()).pathname;
  await warteAufSeite(page);
  await page.getByLabel("Lieferant", { exact: true }).fill("Etsy Ireland UC");
  await page.getByLabel("Rechnungsnummer").fill(`ETSY-${year}-10`);
  await page.getByLabel("Belegdatum").fill(`${year}-10-31`);
  await waehleKategorie(page.getByLabel("Kategorie"), "geldverkehr");
  await pickTaxRate(page.getByRole("combobox", { name: /^Satz/ }), "0");
  // Gebühren minus Gutschriften unten: 7,44 + 9,89 + 8,19 + 93,77 − 1,50 − 1,22
  await nettoEintragen(page, "116,57");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await bestaetigen(page, "Buchen");
  await expect(page.locator(".page-head").getByText("Gebucht", { exact: true })).toBeVisible();

  await go("/bank");
  await zahlungsdienstleisterKonto(page, { anbieter: "Etsy Payments", name: "Etsy Shop" });
  const csv = [
    `Date,Type,Title,Info,Currency,Amount,"Fees & Taxes",Net,"Tax Details"`,
    `"October 1, ${year}",Fee,"Einstellgebühr","",EUR,--,-€7.44,-€7.44,--`,
    `"October 2, ${year}",Fee,"Transaktionsgebühr","",EUR,--,-€9.89,-€9.89,--`,
    `"October 3, ${year}",Fee,"Zahlungsabwicklung","",EUR,--,-€8.19,-€8.19,--`,
    `"October 4, ${year}",Fee,"Werbung","",EUR,--,-€93.77,-€93.77,--`,
    `"October 5, ${year}",Fee,"Credit for transaction fee","",EUR,--,€1.50,€1.50,--`,
    `"October 6, ${year}",Fee,"Gutschrift für Einstellgebühr","",EUR,--,€1.22,€1.22,--`,
  ].join("\n");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "etsy.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  // Der Export nennt kein Konto: die Meldung fragt danach, vorgewählt ist das eben angelegte (#1951)
  const nachfrage = page.getByRole("form", { name: "Konto für etsy.csv" });
  await expect(nachfrage.getByLabel("Konto").locator("option:checked")).toHaveText("Etsy Shop", { timeout: 30_000 });
  await nachfrage.getByRole("button", { name: "Importieren" }).click();
  await expect(page.getByText(/6 neue Umsätze für Etsy Shop/)).toBeVisible({ timeout: 30_000 });

  await go("/bank?filter=alle&suche=Etsy");
  const gebuehren = page.locator(".tx-row", { hasText: "Etsy" });
  await expect(gebuehren).toHaveCount(6);
  await gebuehren.filter({ hasText: "7,44" }).click();
  await warteAufSeite(page);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  // Die einzelne Gebühr passt nie auf die Rechnung; Gebühren und Gutschriften des Monats zusammen schon
  await expect(panel.getByText("Beleg Etsy Ireland UC", { exact: true })).toBeVisible();
  await expect(panel.getByText("Betrag stimmt exakt")).toBeVisible();
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: `Alle offenen Gebühren aus 10.${year} diesem Beleg zuordnen` }).click());
  for (const zeile of await gebuehren.all()) await expect(zeile).toContainText("Zugeordnet");

  // Am Beleg steht jede der sechs Zahlungen einzeln, Gutschriften mit Minus; „Bank“ öffnet ihren Umsatz (#2187)
  await go(beleg);
  const zahlungen = page.getByRole("region", { name: "Zahlungen" });
  await expect(zahlungen.locator(".history-row")).toHaveCount(6);
  const werbung = zahlungen.locator(".history-row").filter({ hasText: "93,77" });
  await expect(werbung).toContainText(`Bank am 04.10.${year}`);
  await expect(zahlungen.locator(".history-row").filter({ hasText: "1,50" })).toContainText("-1,50 €");
  await werbung.getByRole("link", { name: "Bank", exact: true }).click();
  await page.waitForURL(/\/bank\?.*umsatz=/);
  await warteAufSeite(page);
  await expect(panel.getByText(/93,77/).first()).toBeVisible();
  await expect(panel.getByText("Beleg Etsy Ireland UC").first()).toBeVisible();
  // Vorschau des Belegs auf der Bankseite: Escape schließt sie, der Umsatz bleibt gewählt (#2187, Schritt 3)
  const vorschauKnopf = panel.getByRole("button", { name: `Vorschau: Beleg Etsy Ireland UC (ETSY-${year}-10)` });
  await vorschauKnopf.click();
  const vorschau = page.getByRole("dialog", { name: `Beleg Etsy Ireland UC (ETSY-${year}-10)` });
  await expect(vorschau.getByRole("img", { name: "Beleg etsy-gebuehren.jpg" })).toBeVisible();
  // Gleich wieder geöffnet, während sie noch hinausfährt: Enter direkt nach Escape öffnet sie wieder (Befund der Selbstprüfung)
  await page.keyboard.press("Escape");
  await expect(vorschauKnopf).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(vorschau).toHaveJSProperty("open", true);
  await expect(vorschau.getByRole("img", { name: "Beleg etsy-gebuehren.jpg" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(vorschau).toBeHidden();
  await expect(page).toHaveURL(/umsatz=/);
  await expect(panel.getByText(/93,77/).first()).toBeVisible();
  await expect(vorschauKnopf).toBeFocused();
  // Unter „Zugeordnet“ führt die Zuordnung zurück zum Beleg (#2187, Schritt 2)
  await panel.getByRole("link", { name: `Beleg Etsy Ireland UC (ETSY-${year}-10)` }).click();
  await page.waitForURL((url) => url.pathname === beleg);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Etsy Ireland UC");
  // In der Belegliste zeigt die Zeile den Zahlungsstand wie die Rechnungsliste (#2187)
  await go("/belege");
  const zeile = page.locator("a.table-row.document-cols", { hasText: `ETSY-${year}-10` });
  await expect(zeile.locator(".status-label")).toHaveText("Bezahlt");
});

test("Datei zum Abrufstichtag: Ausnahme gilt nur für die gewählte Datei und das gewählte Konto (#1988)", async () => {
  await pruefeDateiZumAbrufstichtag(page, databaseUrlFuer(DURCHLAUF));
});

test("Unbekannte Bank-CSV: Spalten zuordnen, importieren, der nächste Export geht ohne Rückfrage durch (#1275)", async () => {
  // Erfundene Bank mit Kopfblock, Soll und Haben in eigenen Spalten und dem Kontostand in der letzten Zeile
  const datei = readFileSync(new URL("../../../packages/import/test-fixtures/unbekannte-bank-soll-haben.csv", import.meta.url));
  await go("/bank");
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  const neuesKonto = page.locator("form", { has: page.getByRole("button", { name: "Konto anlegen" }) });
  await neuesKonto.getByLabel("Name", { exact: true }).fill("Konto ohne Format");
  await neuesKonto.getByLabel("IBAN", { exact: true }).fill("DE75 5121 0800 1245 1261 99");
  await neuesKonto.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByRole("navigation", { name: "Konten" }).locator('[aria-current="page"]')).toContainText("Konto ohne Format");
  // Der Import gehört zum neu angelegten Konto; die Datei nennt keine IBAN.
  const upload = page.locator('input[type=file][aria-label="Kontoauszugsdateien"]');
  await upload.setInputFiles([{ name: "umsaetze.csv", mimeType: "text/csv", buffer: datei }]);
  await expect(page.getByText("umsaetze.csv: Haben kennt diese Bank nicht. Ordne die Spalten einmal selbst zu.")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Spalten zuordnen" }).click();

  const dialog = page.getByRole("dialog", { name: "Spalten zuordnen" });
  // Die Vorschau steht oben; Spalten mit einem Wert aus der Datei, Kopfzeile und Zahlenformat eingeklappt
  await expect(dialog.getByRole("status")).toContainText("4 Umsätze, 1 Zeile mit Fehlern, die Haben nicht übernimmt");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Kontostand" })).toContainText("Zeile 9: Buchungstag „Kontostand“ ist kein Datum");
  await expect(dialog.getByLabel("Soll (Ausgänge)")).toHaveValue("15");
  await expect(dialog.getByLabel("Soll (Ausgänge)").locator("option:checked")).toHaveText("Soll – -1.190,00");
  await expect(dialog.getByLabel("Haben (Eingänge)")).toHaveValue("16");
  await expect(dialog.getByLabel("Kopfzeile")).toBeHidden();
  await dialog.getByText("Weitere Spalten, Kopfzeile und Zahlenformat").click();
  // Die leere dritte Zeile zählt nicht mit: Index 2 ist Zeile 4
  await expect(dialog.getByLabel("Kopfzeile")).toHaveValue("2");
  expect(await axeVerstoesse(page)).toEqual([]);

  // Vorgewählt ist das eben angelegte, gewählte Konto (#1951); ohne Konto meldet das Feld den Fehler und bekommt den Fokus
  await expect(dialog.getByLabel("Konto", { exact: true }).locator("option:checked")).toHaveText("Konto ohne Format");
  await dialog.getByLabel("Konto", { exact: true }).selectOption("");
  await dialog.getByRole("button", { name: "4 Umsätze importieren" }).click();
  await expect(dialog.getByLabel("Konto", { exact: true })).toBeFocused();
  await expect(dialog.getByText("Wähle das Konto, zu dem die Datei gehört.")).toBeVisible();
  await dialog.getByLabel("Konto", { exact: true }).selectOption({ label: "Konto ohne Format" });
  // Betrag statt Soll und Haben: die Spalte „Betrag“ ist leer, die Vorschau sagt es
  await dialog.getByLabel("Soll (Ausgänge)").selectOption("");
  await expect(dialog.getByRole("alert")).toHaveText("Ordne den Betrag zu oder Soll und Haben.");
  await dialog.getByLabel("Soll (Ausgänge)").selectOption("15");
  await expect(dialog.getByRole("status")).toContainText("4 Umsätze");
  await dialog.getByRole("button", { name: "4 Umsätze importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("umsaetze.csv: 4 neue Umsätze für Konto ohne Format. Spaltenzuordnung für Konto ohne Format gespeichert.")).toBeVisible();
  await expect(page.getByText(/Zeile 9 nicht übernommen: Buchungstag „Kontostand“ ist kein Datum/)).toBeVisible();

  // Der nächste Export mit derselben Kopfzeile, über „Datei importieren“ des gewählten Kontos: ohne Dialog, ohne Dubletten.
  // Die Datei nennt keine IBAN; erst das Konto bringt die gespeicherte Zuordnung mit (#1951)
  const [auswahl] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("region", { name: "Umsätze" }).getByRole("button", { name: "Datei importieren" }).click(),
  ]);
  await auswahl.setFiles([{ name: "umsaetze-november.csv", mimeType: "text/csv", buffer: datei }]);
  await expect(page.getByText("umsaetze-november.csv: 0 neue Umsätze für Konto ohne Format, 4 schon vorhanden.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Spalten zuordnen" })).toHaveCount(0);

  // Zuordnung ändern: der Dialog beginnt mit der gespeicherten und warnt, wenn eine Änderung die Dubletten berührt
  await page.getByRole("button", { name: "Zuordnung ändern" }).click();
  await expect(dialog.getByText("Zuordnung vom letzten Import in dieses Konto.")).toBeVisible();
  await expect(dialog.getByLabel("Konto", { exact: true })).toHaveValue(/.+/);
  await dialog.getByLabel("Verwendungszweck").selectOption("");
  await expect(dialog.getByText(/Umsätze, die schon importiert sind, erkennt Haben dann nicht mehr als Dubletten/)).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();

  await go("/bank?filter=alle");
  await page.getByRole("link", { name: /^Konto ohne Format/ }).click();
  await page.getByLabel("Umsätze durchsuchen").fill("Hafen Immobilien");
  // Die Umsatzliste schreibt das Minus typografisch (U+2212)
  await expect(page.locator(".tx-row", { hasText: "Miete Büro Oktober" })).toContainText("\u22121.190,00 €");
});

test("ING Business für DATEV: Zuordnung vorbelegt, Zweck aus den Feldern 1 bis 14 ohne Trenner (#2442)", async () => {
  const datei = readFileSync(new URL("../../../packages/import/test-fixtures/ing-business/datev.csv", import.meta.url));
  await go("/bank");
  await page.locator('input[type=file][aria-label="Kontoauszugsdateien"]').setInputFiles([{ name: "datev.csv", mimeType: "text/csv", buffer: datei }]);
  await page.getByRole("button", { name: "Spalten zuordnen" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Spalten zuordnen" });
  // Vorbelegt aus der Vorlage für diese Kopfzeile
  await expect(dialog.getByLabel("Betrag", { exact: true }).locator("option:checked")).toHaveText("Umsatz – -67,16");
  await expect(dialog.getByLabel("Name der Gegenseite", { exact: true })).toHaveValue("");
  await expect(dialog.getByLabel("Verwendungszweck", { exact: true }).locator("option:checked")).toHaveText(/^Verwendungszweck 1/);
  // Die Bank bricht nach fester Länge um („Wuerzb“ und „urg“); die Vorschau zeigt den Zweck am Stück
  await expect(dialog.getByRole("status")).toContainText("1 Umsatz.");
  await expect(dialog.getByRole("listitem").first()).toContainText("NR XXXX 4453 KAUFUMSATZ 27.11. Wuerzburg DEEUR 67,16 ARN74830726331314317112916");
  expect(await axeVerstoesse(page)).toEqual([]);

  await dialog.getByLabel("Konto", { exact: true }).selectOption({ label: "Konto ohne Format" });
  await dialog.getByRole("button", { name: "1 Umsatz importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^datev\.csv: 1 .* für Konto ohne Format\. Spaltenzuordnung für Konto ohne Format gespeichert\./)).toBeVisible();
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/anlagen", "/darlehen", "/bank", "/ueberweisungen", ibanBeleg]);
});

test("Wiederzuordnung: je Teil die aufgehobene Zuordnung wählen (#1454)", async () => {
  const buchungstag = dkb(day(-18));
  const aufhebungen = [day(-8), day(-5)];
  const zweck = "Zahlung mit zwei aufgehobenen Teilzuordnungen";
  const csv = [
    '"Girokonto";"DE45 1203 0000 1234 5678 90"',
    '""',
    '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
    [buchungstag, buchungstag, "Gebucht", "Firma Musterkonto", "Mustermann IT", zweck, "Eingang", "", "238,00", "", "", ""]
      .map((wert) => `"${wert}"`)
      .join(";"),
  ].join("\n");
  await go("/bank");
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({ name: "wiederzuordnung.csv", mimeType: "text/csv", buffer: Buffer.from(`\ufeff${csv}`) });
  await expect(page.getByText(/wiederzuordnung\.csv: 1 neue Umsätze/)).toBeVisible();
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const umsaetze = await sql<{ id: string; bank_account_id: string }[]>`
      select id, bank_account_id from bank_transactions where purpose = ${zweck}`;
    expect(umsaetze).toHaveLength(1);
    const { id, bank_account_id } = umsaetze[0]!;
    await go(`/bank?${new URLSearchParams({ filter: "alle", konto: bank_account_id, umsatz: id, suche: zweck })}`);
    const panel = page.getByRole("complementary", { name: "Zuordnung" });
    for (const anzahl of [1, 2]) {
      const direkt = panel.getByRole("button", { name: "Direkt buchen", exact: true });
      if (await direkt.isVisible()) await direkt.click();
      await panel.getByLabel("Buchen als").selectOption("zinsertrag");
      await panel.getByLabel("Betrag", { exact: true }).fill("119,00");
      await panel.getByRole("button", { name: "Buchen", exact: true }).click();
      await expect(panel.getByRole("button", { name: "Aufheben", exact: true })).toHaveCount(anzahl);
    }
    for (const [i, datum] of aufhebungen.entries()) {
      await panel.getByRole("button", { name: "Aufheben", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: "Zuordnung aufheben?" });
      await dialog.getByLabel("Tag der Aufhebung").fill(datum);
      await dialog.getByRole("button", { name: "Zuordnung aufheben" }).click();
      await expect(panel.getByText("aufgehoben", { exact: true })).toHaveCount(i + 1);
    }

    await panel.getByRole("button", { name: "Aufteilen", exact: true }).click();
    const form = panel.getByRole("form", { name: "Umsatz aufteilen" });
    for (const teil of [1, 2]) {
      const zeile = form.locator(".split-row").nth(teil - 1);
      await zeile.getByLabel(`Teil ${teil}`, { exact: true }).selectOption("zinsertrag");
      await zeile.getByLabel("Betrag", { exact: true }).fill("119,00");
    }
    const bezuege = form.getByRole("combobox", { name: "Aufgehobene Zuordnung" });
    await expect(bezuege).toHaveCount(2);
    await form.getByRole("button", { name: "Aufteilen und buchen" }).click();
    await expect(bezuege.first()).toBeFocused();
    await expect(bezuege.first()).toHaveAccessibleDescription("Wähle die aufgehobene Zuordnung, zu der der Betrag gehört.");
    for (const [i, datum] of aufhebungen.entries()) {
      const aufgehobenAm = datum.split("-").reverse().join(".");
      const auswahl = bezuege.nth(i);
      const option = auswahl.getByRole("option", { name: new RegExp(aufgehobenAm.replaceAll(".", "\\.")) });
      await expect(option).toHaveText(`Zinserträge · ${aufgehobenAm} · 119,00 €`);
      await auswahl.selectOption((await option.getAttribute("value")) ?? "");
    }
    await form.getByRole("button", { name: "Aufteilen und buchen" }).click();
    await expect(panel.getByRole("button", { name: "Aufteilung aufheben", exact: true })).toBeVisible();
    const zeilen = await sql`select a.date::text as wirksam, r.date::text as aufhebung, j.date::text as journal
      from allocations a join allocations r on r.reverses_id = a.reassigns_id
      join journal_entries j on j.source_id = a.id and j.source_type = 'allocation'
      where a.transaction_id = ${id} order by a.date`;
    expect(zeilen).toEqual(aufhebungen.map((datum) => ({ wirksam: datum, aufhebung: datum, journal: datum })));
  } finally {
    await sql.end();
  }
});

test("Direkt buchen: Mahngebühren an Lieferanten (gezahlt) sind Aufwand ohne Vorsteuer (#610)", async () => {
  const buchungstag = dkb(day(-20));
  const zweck = "Mahngebühr zur Rechnung des Lieferanten";
  const csv = [
    '"Girokonto";"DE45 1203 0000 1234 5678 90"',
    '""',
    '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
    [buchungstag, buchungstag, "Gebucht", "Mustermann IT", "Codewerk Lizenzen GmbH", zweck, "Ausgang", "", "-3,00", "", "", ""]
      .map((wert) => `"${wert}"`)
      .join(";"),
  ].join("\n");
  await go("/bank");
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({ name: "mahngebuehr-lieferant.csv", mimeType: "text/csv", buffer: Buffer.from(`\ufeff${csv}`) });
  await expect(page.getByText(/mahngebuehr-lieferant\.csv: 1 neue Umsätze/)).toBeVisible();
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const [umsatz] = await sql<{ id: string; bank_account_id: string }[]>`select id, bank_account_id from bank_transactions where purpose = ${zweck}`;
    await go(`/bank?${new URLSearchParams({ filter: "alle", konto: umsatz!.bank_account_id, umsatz: umsatz!.id, suche: zweck })}`);
    const panel = page.getByRole("complementary", { name: "Zuordnung" });
    const direkt = panel.getByRole("button", { name: "Direkt buchen", exact: true });
    if (await direkt.isVisible()) await direkt.click();
    await panel.getByLabel("Buchen als").selectOption("mahngebuehrGezahlt");
    await panel.getByRole("button", { name: "Buchen", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Aufheben", exact: true })).toHaveCount(1);
    const zeilen = await sql<{ debit: number; credit: number; beschreibung: string }[]>`
      select l.debit, l.credit, e.description as beschreibung from journal_lines l
      join journal_entries e on e.id = l.entry_id join allocations a on a.id = e.source_id
      where e.source_type = 'allocation' and a.transaction_id = ${umsatz!.id} and a.kind = 'mahngebuehrGezahlt' and l.account in ('4900', '6300')`;
    expect(zeilen).toEqual([{ debit: 300, credit: 0, beschreibung: "Codewerk Lizenzen GmbH · Mahngebühren (gezahlt)" }]);
  } finally {
    await sql.end();
  }
});

test("Direkt buchen auf ein eigenes Aufwandskonto: die Auswahl nennt Nummer und Name, gebucht wird darauf (#270)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const { kontenrahmen } = (await sql<{ kontenrahmen: string }[]>`select kontenrahmen from company`)[0]!;
    // 4950 ist im SKR03 das Systemkonto für Rechts- und Beratungskosten; 4985 ist frei
    const nummer = kontenrahmen === "SKR03" ? "4985" : "6985";
    // Das Anlegen eigener Konten ist in belege-steuern-belege.spec.ts im Browser geprüft; hier zählt der Bankdialog
    await sql`delete from own_accounts where account = ${nummer}`;
    await sql`insert into own_accounts (kontenrahmen, account, name, parent_category, created_by)
      values (${kontenrahmen}, ${nummer}, 'Werkstattbedarf', 'telefon', 'e2e')`;

    const zeile = (empfaenger: string, zweck: string, betrag: string) =>
      [dkb(day(0)), dkb(day(0)), "Gebucht", empfaenger, empfaenger, zweck]
        .concat(["Ausgang", "", betrag, "", "", ""])
        .map((v) => `"${v}"`)
        .join(";");
    const csv =
      "\ufeff" +
      `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `${zeile("Werkzeug Weber", "Ersatzteil Werkstatt", "-12,40")}\n`;
    await go("/bank");
    await page
      .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
      .setInputFiles([{ name: "eigenes-konto.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
    // Im CI-Durchlauf steht die Liste auf einem anderen Konto als dem, in das der Import ging;
    // die Meldung nennt das Girokonto, also dort nachsehen.
    await page
      .getByRole("link", { name: /^Girokonto/ })
      .first()
      .click();
    await warteAufSeite(page);
    const umsatz = page.getByRole("link", { name: /Werkzeug Weber/ }).first();
    await expect(umsatz).toBeVisible({ timeout: 30_000 });
    await umsatz.click();
    await warteAufSeite(page);

    const panel = page.getByRole("complementary", { name: "Zuordnung" });
    await expect(panel.getByRole("heading", { name: "Werkzeug Weber" })).toBeVisible();
    if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
    await panel.getByLabel("Buchen als").selectOption("kategorie");
    await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "telefon");
    // Leer heißt das Konto der Kategorie; gewählt trägt die Aufwandszeile die eigene Nummer
    await expect(panel.getByLabel("Eigenes Konto")).toHaveValue("");
    await panel.getByLabel("Eigenes Konto").selectOption({ label: `${nummer} Werkstattbedarf` });
    await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
    // Die Zuordnung nennt das gebuchte Konto, nicht nur die Kategorie
    await expect(panel.getByText(new RegExp(`Direkt: Werkstattbedarf \\(${nummer}\\)`))).toBeVisible();
  } finally {
    await sql.end();
  }
});

test("Eigenes Sachkonto je Bankkonto: anlegen auf 1201 bzw. 1801, die Zahlung steht im Kontenblatt, danach ist es fest (#1853)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const { kontenrahmen } = (await sql<{ kontenrahmen: string }[]>`select kontenrahmen from company`.finally(() => sql.end()))[0]!;
  const sachkonto = kontenrahmen === "SKR03" ? "1201" : "1801";
  await go("/bank");
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  const neuesKonto = page.locator("form", { has: page.getByRole("button", { name: "Konto anlegen" }) });
  await neuesKonto.getByLabel("Name", { exact: true }).fill("Rücklagenkonto");
  await neuesKonto.getByLabel("IBAN", { exact: true }).fill("DE02 1203 0000 0000 2020 51");
  await expect(neuesKonto.getByLabel("Sachkonto")).toHaveValue("");
  await neuesKonto.getByLabel("Sachkonto").selectOption({ label: `${sachkonto} Bank` });
  await neuesKonto.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByRole("navigation", { name: "Konten" }).locator('[aria-current="page"]')).toContainText("Rücklagenkonto");

  const zeile = ["Buchungsdatum", "Wertstellung"]
    .map(() => dkb(day(0)))
    .concat(["Gebucht", "Max Mustermann", "Kontoführung Rücklage", "Kontoführung", "Ausgang", "", "-4,50", "", "", ""])
    .map((v) => `"${v}"`)
    .join(";");
  const csv =
    "\ufeff" +
    `"Girokonto";"DE02 1203 0000 0000 2020 51"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `${zeile}\n`;
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "ruecklage.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText("ruecklage.csv: 1 neue Umsätze für Rücklagenkonto")).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await page
    .getByRole("link", { name: /Kontoführung Rücklage/ })
    .first()
    .click();
  await warteAufSeite(page);
  if (await panel.getByRole("button", { name: "Direkt buchen" }).isVisible()) await panel.getByRole("button", { name: "Direkt buchen" }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "telefon");
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
  await expect(panel.getByText(/Direkt: Telefon \([0-9]{4}\)/)).toBeVisible();

  // Gebucht auf das Sachkonto des Kontos, nicht auf die Bank
  await go(`/konten/${sachkonto}`);
  await expect(page.getByRole("main")).toContainText("Kontoführung Rücklage");
  await expect(page.getByRole("main")).toContainText("4,50");

  // Nach der ersten Buchung ist das Sachkonto fest; Name und Zweck bleiben änderbar
  await go("/bank");
  await page.getByRole("button", { name: "Aktionen für Rücklagenkonto" }).first().click();
  await page.getByRole("menuitem", { name: "Name und Zweck …" }).click();
  const dialog = page.getByRole("dialog", { name: "Name und Zweck" });
  await expect(dialog.getByLabel("Sachkonto")).toBeDisabled();
  await expect(dialog.getByLabel("Sachkonto").locator("option:checked")).toHaveText(`${sachkonto} Bank`);
  await expect(dialog.getByText(/^Fest, weil ein Umsatz des Kontos gebucht ist/)).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
