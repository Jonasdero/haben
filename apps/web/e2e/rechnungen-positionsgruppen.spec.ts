import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Durchlauf } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, editorMenue, kundeWaehlen, ohneAxeVerstoesse } from "./einrichtung.ts";
import { editorAbschnittOeffnen, gesamtrabattEintragen, gesamtrabattFeld, preiseWaehlen } from "./editor-abschnitte.ts";
import { abzugEinspielen } from "./abzug.ts";
import { alleBezeichnungsfelder, bezeichnungFeld } from "./positionen.ts";
import { ganzNachUnten, gehe, warteAufHydrierung } from "./warten.ts";

/**
 * Abschnitt von rechnungen mit eigenem Server und eigener Datenbank (e2e/durchlaeufe.ts), aus rechnungen-angebote
 * geteilt, damit beide unter 240 s bleiben (e2e/dauern.ts): Rabatte in der Vorschau, Abschnitte am Handy, Fokus und
 * Textzeilen in der Positionsliste, Alternativen und optionale Positionen, Positionen und Positionsgruppen verschieben.
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-positionsgruppen" satisfies Durchlauf;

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
  // „Textzeile“ (#1210) legt ihn wie „Überschrift“ ins neue Feld; der Knopf fehlt, solange die letzte Position eine hat
  const textzeile = page.getByRole("button", { name: "Textzeile nach der letzten Position hinzufügen" });
  await textzeile.click();
  await expect(page.getByRole("textbox", { name: "Textzeile nach Position 3", exact: true })).toBeFocused();
  await expect(textzeile).toHaveCount(0);
  await page.getByRole("button", { name: "Textzeile nach Position 3 entfernen" }).click();
  await expect(page.getByRole("button", { name: "Position 3 entfernen", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Zwischensumme nach der letzten Position hinzufügen" }).click();
  await expect(page.getByRole("button", { name: "Zwischensumme nach Position 3 entfernen" })).toBeFocused();
  await page.keyboard.press("Enter");
  // Den Fokus nimmt der nächste Knopf davor: der Mülleimer von Position 3 in ihrer Linie
  await expect(page.getByRole("button", { name: "Position 3 entfernen", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Position 2 entfernen", exact: true }).click();
  await expect(page.getByRole("button", { name: "Position 1 entfernen", exact: true })).toBeFocused();
});

test("Textzeile zwischen den Positionen bleibt nach dem Speichern in Rechnung und Angebot (#1210)", async () => {
  for (const pfad of ["rechnungen", "angebote"]) {
    await go(`/${pfad}/neu`);
    await kundeWaehlen(page);
    await bezeichnungFeld(page, 1).fill("Wartung");
    await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("80");
    await page.getByRole("button", { name: "Mehr zu Position 1" }).click();
    await page.getByRole("menuitem", { name: "Textzeile darunter einfügen" }).click();
    const textzeile = page.getByRole("textbox", { name: "Textzeile nach Position 1", exact: true });
    await expect(textzeile).toBeFocused();
    await textzeile.fill("Zugang über den Hausmeister\n- Keller\n- Dachboden");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await page.waitForURL(new RegExp(`/${pfad}/[0-9a-f-]{36}$`));
    await page.reload();
    await warteAufHydrierung(page);
    await expect(textzeile).toHaveValue("Zugang über den Hausmeister\n- Keller\n- Dachboden");
    await ohneAxeVerstoesse(page, [new URL(page.url()).pathname]);
    await editorMenue(page, "Entwurf löschen");
    await bestaetigen(page, "Entwurf löschen");
    await page.waitForURL(new RegExp(`/${pfad}(?:\\?.*)?$`));
  }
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
    await ganzNachUnten(page);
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

// Im Rechnungseditor prüfen Menü und Ziehen die Positionsgruppen
test("Positionen verschieben in der wiederkehrenden Rechnung (#358)", async () => {
  await go("/rechnungen/wiederkehrend/neu");
  for (const [n, text] of ["Konzept", "Umsetzung", "Schulung"].entries()) {
    if (n > 0) await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
    await bezeichnungFeld(page, n + 1).fill(text);
  }
  await page.getByRole("button", { name: "Position 3 verschieben" }).click();
  await expect(page.getByRole("menuitem", { name: "Nach unten" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Nach oben" }).click();
  expect(await reihenfolge()).toEqual(["Konzept", "Schulung", "Umsetzung"]);
  await ziehen("Position 1 verschieben", "Position 3 verschieben");
  expect(await reihenfolge()).toEqual(["Schulung", "Umsetzung", "Konzept"]);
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

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
