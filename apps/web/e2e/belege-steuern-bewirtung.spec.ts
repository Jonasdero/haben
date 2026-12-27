import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";
import postgres from "postgres";
import { abzugEinspielen } from "./abzug.ts";
import { receiptJpeg } from "./belegbild.ts";
import { blattFertig, bruttoFeld, gesamtLautBeleg, kategorieFeld, positionKnopf, positionOeffnen, positionsKarte } from "./beleg-positionen.ts";
import { day, USER } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, durchlaufSeite, enterFreeText } from "./einrichtung.ts";
import { waehleKategorie } from "./kategorie.ts";
import { HANDY } from "./kopfzeile.ts";
import { aufgeklappt, ganzNachUnten, gehe, warteAufHydrierung } from "./warten.ts";

/*
 * Abschnitt von belege-steuern: Angaben zur Bewirtung (#4055), der ganze Weg am Handy direkt nach dem Fotografieren: ausfüllen,
 * bestätigen, als PDF laden, buchen, nach dem Buchen ändern, stornieren und neu erfassen. Erfundene Gaststätte und Gäste.
 */

const DURCHLAUF = "belege-steuern-bewirtung" satisfies Durchlauf;
const GAST = "Erika Beispiel, Beispiel GmbH";

test.describe.configure({ mode: "serial" });

let handyKontext: BrowserContext;
let handy: Page;
let pageErrors: string[] = [];
let belegUrl = "";
const sql = postgres(databaseUrlFuer(DURCHLAUF), { max: 1 });

test.beforeAll(async ({ browser }) => {
  const { page, pageErrors: errors } = await durchlaufSeite(browser, await abzugEinspielen("belege-steuern", DURCHLAUF));
  pageErrors = errors;
  handyKontext = await browser.newContext({ storageState: await page.context().storageState(), viewport: HANDY, hasTouch: true, isMobile: true });
  await page.context().close();
  handy = await handyKontext.newPage();
  handy.on("pageerror", (error) => pageErrors.push(error.message));
});

test.afterAll(async () => {
  expect(pageErrors).toEqual([]);
  await handyKontext.close();
  await sql.end();
});

const angaben = () => handy.getByRole("group", { name: "Angaben zur Bewirtung", exact: true });
/** Die Zeile unter den Angaben: was fehlt oder wer wann bestätigt hat */
const stand = () => angaben().locator("#bewirtung-stand");
const journal = async () =>
  (
    await sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_type = 'document' and e.source_id = ${belegUrl.split("/").at(-1)!} order by l.account, l.debit desc`
  ).map((zeile) => [zeile.account, Number(zeile.debit), Number(zeile.credit)]);

async function buchen(): Promise<void> {
  await handy.locator(".action-bar").getByRole("button", { name: "Buchen", exact: true }).click();
}

/** Fotografiert einen Beleg wie am Handy („Foto aufnehmen“), öffnet ihn und trägt den Kopf ein */
async function fotografieren(browser: Browser, datei: string): Promise<void> {
  await gehe(handy, "/belege");
  const foto = { name: datei, mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Gasthaus Zur Linde") };
  await handy.getByLabel("Foto aufnehmen").setInputFiles(foto);
  await expect(handy.getByText(`${datei}: abgelegt.`)).toBeVisible();
  await handy.goto(`/belege/${(await sql`select id from documents where filename = ${datei}`)[0]!.id}`);
  await warteAufHydrierung(handy);
  belegUrl = new URL(handy.url()).pathname;
  await enterFreeText(handy.getByLabel("Lieferant", { exact: true }), "Gasthaus Zur Linde");
  await handy.getByLabel("Belegdatum").fill(day(-1));
}

test("Handy: Der Abschnitt erscheint mit der Kategorie Bewirtung und sagt, was fehlt", async ({ browser }) => {
  await fotografieren(browser, "gasthaus.jpg");
  await expect(angaben()).toHaveCount(0);
  await positionOeffnen(handy);
  await waehleKategorie(kategorieFeld(handy), "bewirtung");
  await blattFertig(handy);
  await expect(stand()).toContainText("Zur Bewirtung fehlen noch Anlass und mindestens ein Gast.");
  // Ohne Betrag gingen die Angaben beim Speichern verloren; Haben fragt zuerst danach
  await angaben().getByLabel("Anlass").fill("Relaunch");
  await handy.locator(".action-bar").getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(positionKnopf(handy)).toHaveAccessibleDescription(/Trag zuerst den Betrag ein\./);
  await positionOeffnen(handy);
  await expect(bruttoFeld(handy)).toHaveAccessibleDescription(/Trag zuerst den Betrag ein\./);
  await bruttoFeld(handy).fill("119,00");
  await blattFertig(handy);
  await gesamtLautBeleg(handy).fill("119,00");
  await angaben().getByLabel("Anlass").fill("");

  // Vorbelegt: man selbst mit einer leeren Zeile für den Gast, Lieferant und Belegdatum
  await expect(angaben().getByLabel("Teilnehmer")).toHaveValue(`${USER.name}\n`);
  await expect(stand()).toContainText("Zur Bewirtung fehlen noch Anlass und mindestens ein Gast.");
  await expect(angaben().getByLabel("Ort")).toHaveValue("Gasthaus Zur Linde");
  await expect(angaben().getByLabel("Tag der Bewirtung")).not.toHaveValue("");
  await angaben().getByRole("button", { name: "Angaben bestätigen" }).click();
  await expect(angaben().getByLabel("Anlass")).toBeFocused();
  await expect(angaben().getByLabel("Anlass")).toHaveAccessibleDescription(/Trag den Anlass ein\./);
  await expect(angaben().getByLabel("Teilnehmer")).toHaveAccessibleDescription(/mindestens einen Gast\./);
});

test("Handy: Trinkgeld wird eine Position, bestätigt steht der Name mit Zeitpunkt da", async () => {
  await angaben().getByLabel("Anlass").fill("Abstimmung zum Relaunch der Website");
  await angaben().getByLabel("Teilnehmer").fill(`${USER.name}\n${GAST}`);
  // „6,“ ist noch kein Betrag; die Summen darüber bleiben trotzdem stehen
  await angaben().getByLabel("Trinkgeld").pressSequentially("6,");
  await expect(positionsKarte(handy).getByText(/dazu 6,00\s€ Trinkgeld/)).toBeVisible();
  await expect(angaben().getByLabel("Trinkgeld")).toHaveValue("6,");
  await angaben().getByLabel("Trinkgeld").fill("6,00");
  await expect(positionKnopf(handy, 2)).toHaveAccessibleName(/Bewirtung.*6,00\s€.*Trinkgeld/);
  await expect(positionsKarte(handy).getByText(/dazu 6,00\s€ Trinkgeld/)).toBeVisible();

  await angaben().getByRole("button", { name: "Angaben bestätigen" }).click();
  await expect(stand()).toContainText(new RegExp(`^Bestätigt am .* von ${USER.name}\\.`));
  await expect(stand()).toBeFocused();
  await expect(angaben().getByRole("button", { name: "Angaben bestätigen" })).toHaveCount(0);

  // Alles passt ins Bild, und das PDF lädt unter dem Namen des Belegs
  expect(await handy.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const laden = handy.waitForEvent("download");
  await angaben().getByRole("link", { name: "Bewirtungsbeleg (PDF)" }).click();
  expect((await laden).suggestedFilename()).toMatch(/Bewirtungsbeleg.*\.pdf$/);
});

test("Handy: Der Abschnitt ist hell und dunkel ohne Verstöße gegen die Barrierefreiheit", async () => {
  for (const modus of ["hell", "dunkel", "hell"] as const) {
    await handy.addInitScript((m) => localStorage.setItem("haben-modus", m), modus);
    await gehe(handy, belegUrl);
    await expect(angaben().getByLabel("Anlass")).toHaveValue("Abstimmung zum Relaunch der Website");
    await ganzNachUnten(handy);
    await handy.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    expect(await axeVerstoesse(handy), modus).toEqual([]);
  }
});

test("Handy: Ein geänderter Betrag hebt die Bestätigung auf, der Dialog warnt, Buchen geht trotzdem", async () => {
  await angaben().getByLabel("Trinkgeld").fill("7,00");
  await expect(stand()).toContainText("seit der Bestätigung geändert");
  // Auch nach dem Speichern und neuen Laden: Bestätigt sind die 6,00 €
  await handy.locator(".action-bar").getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(handy.locator(".action-bar").getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();
  await gehe(handy, belegUrl);
  await expect(stand()).toContainText("seit der Bestätigung geändert");
  await buchen();
  const dialog = handy.getByRole("dialog", { name: "Beleg buchen?" });
  await expect(dialog).toContainText("seit der Bestätigung geändert");
  await dialog.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(angaben().getByText("Abstimmung zum Relaunch der Website")).toBeVisible();
  await expect(angaben()).toContainText(/davon 7,00\s€ Trinkgeld/);
  await expect(stand()).toHaveText("Seit der letzten Bestätigung geändert, danach nicht bestätigt.");
  // Bewirtung je Satz: 100,00 netto zu 19 % und 7,00 Trinkgeld zu 0 %, Vorsteuer nur aus der Rechnung
  expect(await journal()).toEqual([
    ["1576", 1_900, 0],
    ["1600", 0, 12_600],
    ["4650", 10_000, 0],
    ["4650", 700, 0],
  ]);
});

test("Handy: Nach dem Buchen geändert steht der Zeitpunkt da, die frühere Fassung bleibt, die Buchung auch", async () => {
  const vorher = await journal();
  await angaben().getByRole("button", { name: "Angaben ändern" }).click();
  await expect(angaben().getByLabel("Anlass")).toBeFocused();
  await angaben().getByRole("button", { name: "Abbrechen" }).click();
  await expect(angaben().getByRole("button", { name: "Angaben ändern" })).toBeFocused();
  await angaben().getByRole("button", { name: "Angaben ändern" }).click();
  await expect(angaben().getByLabel("Trinkgeld")).toHaveCount(0);
  await angaben().getByLabel("Anlass").fill("Abnahme der neuen Website");
  await angaben().getByRole("button", { name: "Angaben bestätigen" }).click();
  await expect(angaben()).toContainText(new RegExp(`Bestätigt am .* von ${USER.name}, nach dem Buchen\\.`));
  await expect(angaben()).toContainText("Abnahme der neuen Website");
  await angaben().getByRole("heading", { name: "Frühere Fassungen" }).click();
  const fruehere = angaben().getByRole("region", { name: "Frühere Fassungen der Angaben zur Bewirtung" });
  await aufgeklappt(fruehere.locator(":scope > details"));
  await expect(fruehere).toContainText(/Abstimmung zum Relaunch der Website[\s\S]*davon 6,00\s€ Trinkgeld/);
  // Ganz unten steht die Aktionsleiste am Handy an ihrem Platz und deckt „Notiz“ darunter nicht halb zu (sonst target-size)
  await ganzNachUnten(handy);
  expect(await axeVerstoesse(handy)).toEqual([]);
  expect(await journal()).toEqual(vorher);
});

test("Handy: „Neu erfassen“ übernimmt die Angaben, bestätigt werden sie neu", async () => {
  await handy.getByRole("button", { name: "Beleg stornieren", exact: true }).click();
  await handy.getByRole("dialog").getByRole("button", { name: "Stornieren", exact: true }).click();
  await expect(handy.getByText(/Storniert mit einer Gegenbuchung/)).toBeVisible();
  await expect(angaben().getByRole("button", { name: /^Angaben (ändern|ergänzen)$/ })).toHaveCount(0);
  await handy.getByRole("button", { name: "Neu erfassen" }).click();
  await expect(handy).not.toHaveURL(new RegExp(belegUrl));
  await warteAufHydrierung(handy);
  await expect(angaben().getByLabel("Anlass")).toHaveValue("Abnahme der neuen Website");
  await expect(angaben().getByLabel("Teilnehmer")).toHaveValue(`${USER.name}\n${GAST}`);
  await expect(angaben().getByLabel("Trinkgeld")).toHaveValue("7,00");
  await expect(angaben().getByRole("button", { name: "Angaben bestätigen" })).toBeVisible();
});
