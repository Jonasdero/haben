import { expect, type Locator, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { abzugEinspielen } from "./abzug.ts";
import { receiptJpeg } from "./belegbild.ts";
import { day } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, belegLoeschen, durchlaufSeite, weitereAngabenOeffnen } from "./einrichtung.ts";
import { waehleKategorie } from "./kategorie.ts";
import { HANDY } from "./kopfzeile.ts";
import { abgearbeitet, gehe } from "./warten.ts";
import { blattFertig, nettoEintragen, positionHinzufuegen, positionKnopf, positionOeffnen, positionsKarte } from "./beleg-positionen.ts";

/**
 * Abschnitt von belege-steuern mit eigenem Server und eigener Datenbank: der Steuersatz am Eingangsbeleg (#696), eine
 * Combobox mit den Vorgaben 19, 7 und 0 % und freiem Text für einen eigenen Satz wie 7,8 % eines Land- oder Forstwirts
 * (§ 24 UStG). Tippen, Pfeile, Enter und Tab, Verlassen mit nicht Eindeutigem, Bestätigung § 24, Buchung auf „Abziehbare
 * Vorsteuer“; axe mit offener Liste hell und dunkel, am Desktop und am Handy. Beginnt mit dem Abzug nach Einrichtung
 * und Steuerdaten in belege-steuern.spec.ts (e2e/abzug.ts).
 */

const DURCHLAUF = "belege-steuern-steuersatz" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("belege-steuern", DURCHLAUF)));
});

test.afterAll(async () => {
  expect(pageErrors).toEqual([]);
  await page.context().close();
});

/** Das Feld „Satz“ der n-ten Position (ab 0) */
const rateField = (n = 0) => positionsKarte(page).getByRole("combobox", { name: `Satz Position ${n + 1}`, exact: true });
/** Zeile der n-ten Position (ab 0) mit Merkmal und Meldung am Satz */
const positionsZeile = (n = 0) => positionsKarte(page).locator(".position-row[data-position]").nth(n);

/** Text einer Zeile: Satz und Zeile darunter, getrennt durch ein Leerzeichen („7 % Ermäßigt“) */
const rowText = (row: Element) =>
  [...row.children]
    .map((part) => part.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** Die Namen der Zeilen in der offenen Liste des Felds, über aria-controls */
async function optionTexts(field: Locator): Promise<string[]> {
  await expect(field).toHaveAttribute("aria-expanded", "true");
  const list = page.locator(`[id="${await field.getAttribute("aria-controls")}"]`);
  // Im Browser ausgewertet: zeilenText selbst käme nicht mit
  const texts = await list
    .getByRole("option")
    .evaluateAll((options) => options.map((row) => [...row.children].map((part) => part.textContent ?? "").join(" ")));
  return texts.map((text) => text.replace(/\s+/g, " ").trim());
}

/** Die Zeile, auf die aria-activedescendant zeigt */
async function activeRow(field: Locator): Promise<string> {
  const id = await field.getAttribute("aria-activedescendant");
  expect(id).toBeTruthy();
  return page.locator(`[id="${id}"]`).evaluate(rowText);
}

async function newDocument(browser: import("@playwright/test").Browser, name: string) {
  await gehe(page, "/belege");
  // Je Beleg ein eigenes Bild, sonst legt Haben die gleiche Datei nicht noch einmal ab
  const image = await receiptJpeg(browser, `Hofladen Kramer ${name}`);
  await page.locator("input[type=file][multiple]").setInputFiles([{ name, mimeType: "image/jpeg", buffer: image }]);
  await expect(page.getByText(`${name}: abgelegt.`)).toBeVisible();
  // Über die Adresse des Links statt per Klick: Der erste Aufruf der Seite kompiliert im Entwicklungsserver lange
  const href = await page
    .getByRole("link", { name: new RegExp(name.replace(".", "\\.")) })
    .first()
    .getAttribute("href");
  await gehe(page, href!);
  await expect(page).toHaveURL(/belege\/[0-9a-f-]{36}$/);
}

test("Steuersatz: Tippen, Pfeile, Esc, Enter und Tab; Verlassen nur mit Eindeutigem", async ({ browser }) => {
  await newDocument(browser, "hofladen-1.jpg");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hofladen Kramer");
  await page.getByLabel("Rechnungsnummer").fill("2026/118");
  await page.getByLabel("Belegdatum").fill(day(-5));
  await waehleKategorie(page.getByLabel("Kategorie"), "wareneinkauf");
  await nettoEintragen(page, "250,00");

  // Offen ohne Eingabe: alle Vorgaben, aktiv der gewählte Satz; der Pfeil steht im Feld
  const field = rateField();
  await expect(field).toHaveValue("19 %");
  await field.click();
  expect(await optionTexts(field)).toEqual(["19 % Regelsatz", "7 % Ermäßigt", "0 % Ohne Umsatzsteuer"]);
  expect(await activeRow(field)).toBe("19 % Regelsatz");

  // „1“: zuerst die passende Vorgabe, der eigene Satz zuletzt; Pfeile bewegen, Esc stellt den Wert wieder her
  await field.fill("1");
  expect(await optionTexts(field)).toEqual(["19 % Regelsatz", "1 % als eigenen Satz verwenden"]);
  expect(await activeRow(field)).toBe("19 % Regelsatz");
  await field.press("ArrowDown");
  expect(await activeRow(field)).toBe("1 % als eigenen Satz verwenden");
  await field.press("ArrowUp");
  expect(await activeRow(field)).toBe("19 % Regelsatz");
  await field.press("Escape");
  await expect(field).toHaveValue("19 %");
  await expect(field).toHaveAttribute("aria-expanded", "false");

  // Verlassen ohne Wahl mit nicht Eindeutigem („1“: 19 % oder 1 %): zurück auf den vorigen Satz, ohne Fehlertext
  await field.fill("1");
  await page.getByLabel("Rechnungsnummer").click();
  await expect(field).toHaveValue("19\u00a0%");
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
  await expect(positionsZeile().locator(".field-error")).toHaveCount(0);

  // Enter bei geschlossener Liste schickt nicht mit dem Getippten ab, sondern stellt ebenso zurück
  await field.fill("1");
  await field.press("Alt+ArrowUp");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await field.press("Enter");
  await expect(field).toHaveValue("19\u00a0%");
  await expect(field).toBeFocused();

  // Über 25 % bleibt stehen, rot, ohne Merkmal; Speichern hält am Feld
  await field.fill("26");
  await page.getByLabel("Rechnungsnummer").click();
  await expect(field).toHaveValue("26\u00a0%");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(positionsZeile().locator(".field-error")).toHaveText("Höchstens 25 %.");
  await expect(positionsZeile().locator(".tag")).toHaveCount(0);
  await page.locator(".page-head").getByRole("button", { name: "Speichern" }).click();
  await expect(field).toBeFocused();

  // Am Handy steht der Fokus zum Korrigieren im Suchfeld des Blatts: Es sagt, dass der Satz ungültig ist und warum. Die
  // Position ist dort ein Knopf, ungültig wie ihr Satz; ihre Felder stehen im Blatt der Position
  const desktop = page.viewportSize()!;
  await page.setViewportSize(HANDY);
  await expect(positionKnopf(page)).toHaveAttribute("aria-invalid", "true");
  await expect(positionKnopf(page)).toHaveAccessibleDescription("Höchstens 25 %.");
  await positionOeffnen(page);
  await field.click();
  const search = page.getByRole("dialog", { name: "Satz Position 1 wählen" }).getByRole("combobox", { name: "Satz Position 1 suchen" });
  await expect(search).toBeFocused();
  await expect(search).toHaveAttribute("aria-invalid", "true");
  await expect(search).toHaveAccessibleDescription(/Höchstens 25 %\./);
  await search.press("Escape");
  await expect(field).toHaveValue("26 %");
  await blattFertig(page);
  await page.setViewportSize(desktop);

  // Eindeutig ohne Wahl: „16“ beginnt keine Vorgabe und gilt beim Verlassen als eigener Satz; danach wieder 19 %
  await field.fill("16");
  await page.getByLabel("Rechnungsnummer").click();
  await expect(field).toHaveValue("16\u00a0%");
  await field.fill("19");
  await page.getByLabel("Rechnungsnummer").click();
  await expect(field).toHaveValue("19\u00a0%");

  // Eigener Satz, Enter übernimmt die aktive Zeile; die Vorsteuer folgt dem Satz, das Merkmal bleibt sichtbar
  await field.fill("7,8");
  expect(await optionTexts(field)).toEqual(["7,8 % als eigenen Satz verwenden"]);
  await field.press("Enter");
  await expect(field).toHaveValue("7,8 %");
  await expect(positionsZeile().locator(".tag")).toHaveText("Eigener Satz, § 24 UStG");
  await expect(positionsKarte(page).locator(".summen-tabelle")).toContainText("19,50");

  // Tab übernimmt die aktive Zeile und geht weiter: „0“ in einer zweiten Position ist 0 %. Mülleimer und ⋯ stehen in der Linie
  // über der Position wie in der Rechnung (#355), nach dem Satz der letzten Position kommt „Position hinzufügen“
  await positionHinzufuegen(page);
  const second = rateField(1);
  // Die neue Position übernimmt den Satz der vorigen
  await expect(second).toHaveValue("7,8\u00a0%");
  await second.fill("0");
  await second.press("Tab");
  await expect(second).toHaveValue("0 %");
  await expect(positionsKarte(page).getByRole("button", { name: "Position hinzufügen", exact: true })).toBeFocused();
  await positionsKarte(page).getByRole("button", { name: "Position 2 entfernen" }).click();
  // Den Fokus nimmt der nächste Knopf davor in der Linie: ⋯ von Position 1, ihr Mülleimer fällt mit der letzten Position weg
  await expect(positionsKarte(page).getByRole("button", { name: "Mehr zu Position 1", exact: true })).toBeFocused();
});

test("Steuersatz: Bestätigung § 24, sonst bucht Haben nicht; gebucht auf „Abziehbare Vorsteuer“ (Kz 66)", async () => {
  const confirmation = page.getByRole("checkbox", { name: "7,8 % ist der Durchschnittssatz eines Land- oder Forstwirts (§ 24 UStG)" });
  await expect(confirmation).not.toBeChecked();
  await expect(confirmation).toHaveAccessibleDescription(/Ausländische Umsatzsteuer, etwa 20 % aus Österreich, ist keine Vorsteuer/);

  // Erst die Rückfrage, dann lehnt der Server ab und nennt den Grund
  const book = async () => {
    await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
    await page.getByRole("dialog", { name: "Beleg buchen?" }).getByRole("button", { name: "Buchen", exact: true }).click();
  };
  await book();
  await expect(page.locator("#beleg-form")).toContainText("Bestätige den Durchschnittssatz nach § 24 UStG");

  await confirmation.check();
  await book();
  await expect(page.locator(".page-head")).toContainText("Gebucht");

  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const lines = await sql`select l.account, l.debit, l.tax_code from journal_lines l join journal_entries e on e.id = l.entry_id
      join documents d on d.id = e.source_id where e.source_type = 'document' and d.invoice_number = '2026/118' and l.tax_code = 'VStAndere'
      order by l.account`;
    // Aufwand zu 7,8 % und die Vorsteuer auf SKR03 1570 bzw. SKR04 1400
    expect(lines.map((line) => [line.debit, line.tax_code])).toEqual(expect.arrayContaining([[1_950, "VStAndere"]]));
    expect(lines.some((line) => ["1570", "1400"].includes(line.account as string))).toBe(true);
  } finally {
    await sql.end();
  }
});

test("Steuersatz nach dem Tag der Leistung: 16 % im 2. Halbjahr 2020, danach markiert; Vorsteuer wartet auf § 24", async ({ browser }) => {
  await newDocument(browser, "hofladen-2020.jpg");
  await page.getByLabel("Belegdatum").fill("2020-11-10");
  await nettoEintragen(page, "100,00");
  const field = rateField();
  await field.click();
  // Der bisher gewählte Satz 19 % galt am 10.11.2020 nicht: Er steht als eigener Satz zuletzt
  expect(await optionTexts(field)).toEqual([
    "16 % Regelsatz 01.07.–31.12.2020",
    "5 % Ermäßigt 01.07.–31.12.2020",
    "0 % Ohne Umsatzsteuer",
    "19 % Eigener Satz, § 24 UStG",
  ]);
  await field.fill("16");
  await field.press("Enter");
  await expect(field).toHaveValue("16\u00a0%");
  // Im Zeitraum eine Vorgabe: kein Merkmal, keine Bestätigung
  await expect(positionsZeile().locator(".tag")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /Durchschnittssatz/ })).toHaveCount(0);

  // Ein anderes Datum ändert den Satz nicht still: er bleibt, ist als eigener Satz markiert, und die Vorsteuer wartet
  await page.getByLabel("Belegdatum").fill("2026-09-15");
  await expect(field).toHaveValue("16\u00a0%");
  await expect(positionsZeile().locator(".field-hint")).toContainText("Eigener Satz, §\u00a024 UStG Gilt nicht am Tag der Leistung.");
  await expect(page.getByRole("checkbox", { name: /Durchschnittssatz/ })).not.toBeChecked();
  // Die Vorschau der Vorsteuer steht unter „Steuer und Währung“ (#1975)
  await weitereAngabenOeffnen(page);
  await expect(page.getByRole("status", { name: "Vorsteuervorschau" })).toContainText("Abziehbare Vorsteuer 0,00");
  await expect(page.getByText("Noch nicht abziehbar: 16,00\u00a0€ zu 16\u00a0%, erst mit Bestätigung nach § 24 UStG.")).toBeVisible();
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Steuersatz: höchstens ein eigener Satz je Beleg, ein zweiter springt zurück (#696)", async ({ browser }) => {
  await newDocument(browser, "hofladen-zwei-saetze.jpg");
  await page.getByLabel("Belegdatum").fill("2026-11-20");
  await rateField(0).fill("7,8");
  await rateField(0).press("Enter");
  await expect(rateField(0)).toHaveValue("7,8\u00a0%");
  await positionHinzufuegen(page);
  // Eine weitere Position darf denselben eigenen Satz tragen, ein anderer eigener Satz geht nicht
  await expect(rateField(1)).toHaveValue("7,8\u00a0%");
  await rateField(1).fill("5,5");
  await page.getByLabel("Rechnungsnummer").click();
  await expect(rateField(1)).toHaveValue("7,8\u00a0%");
  await expect(positionsZeile(1).locator(".tag")).toHaveText("Eigener Satz, §\u00a024 UStG");
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

for (const mode of ["hell", "dunkel"] as const) {
  for (const [device, viewport] of [
    ["Desktop", { width: 1280, height: 900 }],
    ["Handy", HANDY],
  ] as const) {
    test(`Steuersatz mit offener Liste ohne axe-Verstöße, ${mode}, ${device}`, async ({ browser }) => {
      await page.setViewportSize(viewport);
      await page.evaluate((m) => localStorage.setItem("haben-modus", m), mode);
      await newDocument(browser, `hofladen-${mode}-${device}.jpg`);
      const field = rateField();
      if (device === "Handy") {
        // Am Handy ein Blatt von unten mit dem Suchfeld oben, über dem Blatt der Position; es bringt die Zifferntastatur des
        // Felds mit
        await positionOeffnen(page);
        await field.click();
        const sheet = page.getByRole("dialog", { name: "Satz Position 1 wählen" });
        const search = sheet.getByRole("combobox", { name: "Satz Position 1 suchen" });
        await expect(search).toHaveAttribute("inputmode", "decimal");
        // Drei Sätze: Das Blatt ist so hoch wie sein Inhalt, darüber bleibt die Seite zu sehen
        const opened = (await sheet.boundingBox())!;
        expect(opened.y).toBeGreaterThan(viewport.height / 3);
        await search.fill("7,8");
        expect(await optionTexts(search)).toEqual(["7,8 % als eigenen Satz verwenden"]);
        // Weniger Treffer beim Tippen: Das Blatt schrumpft nicht, Oberkante und Suchfeld bleiben stehen
        const box = (await sheet.boundingBox())!;
        expect(Math.round(box.y)).toBe(Math.round(opened.y));
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect.soft(await axeVerstoesse(page)).toEqual([]);
        await search.press("Escape");
        await expect(sheet).toBeHidden();
        await blattFertig(page);
      } else {
        await field.fill("7,8");
        expect(await optionTexts(field)).toEqual(["7,8 % als eigenen Satz verwenden"]);
        // Die Liste bleibt im Bild: rechts nicht über den Rand, sonst rechtsbündig am Feld
        const list = page.locator(`[id="${await field.getAttribute("aria-controls")}"]`).locator("xpath=..");
        const box = (await list.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect.soft(await axeVerstoesse(page)).toEqual([]);
        await field.press("Escape");
      }
      await belegLoeschen(page);
      await page.waitForURL(/\/belege$/);
    });
  }
}

// Seitenkopf und Herkunft der Belegdaten (#1975), Tests aus dem Review von Speicherstadt/haben#2354
test("Belegkopf: Pfeil links/rechts im offenen Menü ⋯ wechselt nicht den Beleg (#1975)", async ({ browser }) => {
  // Die Tests davor enden am Handy; das Menü steht hier im Seitenkopf
  await page.setViewportSize({ width: 1280, height: 900 });
  await newDocument(browser, "review-pfeil-1.jpg");
  await newDocument(browser, "review-pfeil-2.jpg");
  const blaettern = page.getByRole("group", { name: "Zwischen Belegen wechseln" });
  await expect(blaettern).toBeVisible();
  const taste = (await blaettern.getByRole("button", { name: "Nächster" }).isEnabled()) ? "ArrowRight" : "ArrowLeft";
  const url = page.url();
  await page.locator(".page-head").getByRole("button", { name: "Weitere Aktionen" }).press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Original herunterladen" })).toBeFocused();
  // Ein Wechsel lüde den anderen Beleg über eine Server-Function; die Anfrage ginge noch beim Abarbeiten der Taste hinaus
  const anfragen: string[] = [];
  const mitschreiben = (anfrage: import("@playwright/test").Request) => {
    if (new URL(anfrage.url()).pathname.startsWith("/_serverFn/")) anfragen.push(anfrage.url());
  };
  page.on("request", mitschreiben);
  await page.keyboard.press(taste);
  await abgearbeitet(page);
  page.off("request", mitschreiben);
  expect(anfragen).toEqual([]);
  expect(page.url()).toBe(url);
  await expect(page.getByRole("menu", { name: "Weitere Aktionen" })).toBeVisible();
  await page.keyboard.press("Escape");
  await belegLoeschen(page);
});

test("Belegkopf: „Nächster“ bleibt oben rechts, auch mit „Vorschau“ im Kopf; schmal nur Pfeile (#1975)", async ({ browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await newDocument(browser, "kopf-blaettern-1.jpg");
  await newDocument(browser, "kopf-blaettern-2.jpg");
  const kopf = page.locator(".page-head");
  const naechster = kopf.getByRole("group", { name: "Zwischen Belegen wechseln" }).getByRole("button", { name: "Nächster" });
  const angeheftet = await naechster.boundingBox();
  // Ausgeblendet kommt „Vorschau“ zu den Aktionen; das Blättern darüber rückt nicht
  await page.getByRole("region", { name: "Beleg" }).getByRole("button", { name: "Ausblenden" }).click();
  await expect(kopf.getByRole("button", { name: "Vorschau" }).first()).toBeVisible();
  const ausgeblendet = await naechster.boundingBox();
  expect(Math.abs(ausgeblendet!.x - angeheftet!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(ausgeblendet!.y - angeheftet!.y)).toBeLessThanOrEqual(1);
  // Schmal: über den Aktionen, nur der Pfeil sichtbar, der Name bleibt
  await page.setViewportSize({ width: 1024, height: 900 });
  const schmal = await naechster.boundingBox();
  const speichern = await kopf.getByRole("button", { name: "Speichern" }).boundingBox();
  expect(schmal!.y + schmal!.height).toBeLessThanOrEqual(speichern!.y);
  expect(schmal!.width).toBeLessThan(60);
  await expect(naechster).toHaveAttribute("title", "Nächster Beleg (J)");
  // „…“ sitzt am Dateinamen; die Zeile darüber schneidet den Fokusring des Links „Belege“ nicht ab
  await expect(kopf.locator(".eyebrow")).toHaveCSS("overflow", "visible");
  // 721 bis 860 px: Bricht das Blättern unter einen langen Titel, steht es mittig
  await page.setViewportSize({ width: 800, height: 900 });
  await kopf.locator("h1").evaluate((h) => {
    h.textContent = "Hetzner Online GmbH Rechenzentrum Falkenstein";
  });
  const gruppe = (await kopf.getByRole("group", { name: "Zwischen Belegen wechseln" }).boundingBox())!;
  const breit = (await kopf.boundingBox())!;
  expect(Math.abs(gruppe.x - breit.x - (breit.x + breit.width - gruppe.x - gruppe.width))).toBeLessThanOrEqual(2);
  await belegLoeschen(page);
  await gehe(page, "/belege");
  const erster = await page
    .getByRole("link", { name: /kopf-blaettern-1\.jpg/ })
    .first()
    .getAttribute("href");
  await gehe(page, erster!);
  await belegLoeschen(page);
});

test("Buchen fragt nach: „Buchen und weiter“ als Hauptaktion, „Buchen“ bleibt auf dem Beleg (#1975)", async ({ browser }) => {
  // Zwei offene Belege, damit es einen nächsten gibt; gebucht wird nicht, die folgenden Tests zählen die Buchungen.
  // Am Desktop: Der Test davor endet schmal, dort stünde „Buchen“ in der Leiste unten
  await page.setViewportSize({ width: 1440, height: 900 });
  await newDocument(browser, "weiter-zweiter.jpg");
  await newDocument(browser, "weiter-erster.jpg");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hofladen Kramer");
  await page.getByLabel("Belegdatum").fill(day(-2));
  await waehleKategorie(page.getByLabel("Kategorie Position 1"), "buero");
  await nettoEintragen(page, "10,00");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Beleg buchen?" });
  await expect(dialog.getByRole("button")).toHaveText(["Abbrechen", "Buchen", "Buchen und weiter"]);
  await expect(dialog.getByRole("button", { name: "Buchen und weiter" })).toHaveClass(/btn-primary/);
  // Das Häkchen unter dem Formular gibt es nicht mehr, ebenso die Zeile mit den Tastenkürzeln
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByLabel("Nach dem Buchen zum nächsten offenen Beleg")).toHaveCount(0);
  await expect(page.getByText(/^Tastatur:/)).toHaveCount(0);
  await belegLoeschen(page);
  await gehe(page, "/belege");
  const zweiter = await page
    .getByRole("link", { name: /weiter-zweiter\.jpg/ })
    .first()
    .getAttribute("href");
  await gehe(page, zweiter!);
  await belegLoeschen(page);
});

test("Belegdaten: daneben steht, woher und wann ausgelesen wurde (#1975)", async ({ browser }) => {
  await newDocument(browser, "review-ki.jpg");
  const id = page.url().split("/").at(-1)!;
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    // 23:30 UTC ist in Berlin schon der 06.11.
    await sql`update documents set extracted_by = 'ki', extraction = ${sql.json({ extractedAt: "2026-11-05T23:30:00.000Z" })} where id = ${id}`;
  } finally {
    await sql.end();
  }
  await gehe(page, `/belege/${id}`);
  await expect(page.locator("legend").filter({ hasText: "Belegdaten" })).toContainText("mit KI ausgelesen am 06.11.");
  await belegLoeschen(page);
});
