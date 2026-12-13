import { expect, type Locator, type Page, test } from "@playwright/test";
import { textPdf } from "../src/server/modules/belege/test-text-pdf.ts";
import { SESSION } from "./daten.ts";
import { axeVerstoesse, belegLoeschen } from "./einrichtung.ts";
import { HANDY, LAPTOP } from "./kopfzeile.ts";
import { bilder, gehe, warteAufSeite } from "./warten.ts";

/** Vorschau eines Belegs in Haben statt in der PDF-Anzeige des Browsers (#2155). Alle Daten sind erfunden. */

test.use({ storageState: SESSION, viewport: LAPTOP });
test.describe.configure({ mode: "serial" });

const RECHNUNG = "seiten-rechnung.pdf";
const LANG = "seiten-lang.pdf";
const KAPUTT = "seiten-kaputt.pdf";
const BON = "seiten-bon.png";
/** 40 × 100 Pixel, hochkant wie ein Kassenbon */
const BON_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAACgAAABkCAIAAAB7BuUtAAAAQklEQVR42u3NAQkAAAwDoPUv/ccYAy1gAsy7ErFYLBaLxWKxWCwWi8VisVgsFovFYrFYLBaLxWKxWCwWi8VisXgsfgpF91eMVij0AAAAAElFTkSuQmCC";

const DATEIEN: { name: string; mimeType: string; buffer: Buffer }[] = [
  { name: RECHNUNG, mimeType: "application/pdf", buffer: Buffer.from(textPdf(["Rechnung 4711\nSumme 119,00 EUR", "Zahlbar bis 14.12.2026"])) },
  // Mehr Seiten, als die Vorschau zeigt (SEITEN_HOECHSTENS)
  { name: LANG, mimeType: "application/pdf", buffer: Buffer.from(textPdf(Array.from({ length: 51 }, (_, i) => `Anlage ${i + 1}`))) },
  { name: KAPUTT, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 kaputt, seitenansicht") },
  { name: BON, mimeType: "image/png", buffer: Buffer.from(BON_PNG, "base64") },
];

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ storageState: SESSION });
  await gehe(page, "/belege");
  for (const datei of DATEIEN) {
    await page.locator("input[type=file][multiple]").setInputFiles([datei]);
    await expect(page.getByText(`${datei.name}: abgelegt.`)).toBeVisible();
  }
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Andere Tests zählen die Belege
  const page = await browser.newPage({ storageState: SESSION });
  for (const { name } of DATEIEN) {
    await oeffnen(page, name);
    const beleg = page.url();
    await belegLoeschen(page);
    await page.waitForURL((url) => url.href !== beleg);
  }
  await page.close();
});

/** Öffnet den Beleg aus der Liste und gibt die Adresse seiner Datei zurück */
async function oeffnen(page: Page, name: string): Promise<string> {
  await gehe(page, "/belege");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  return `/api/beleg/${page.url().split("/").at(-1)}`;
}

const leiste = (von: Page | Locator) => von.getByRole("group", { name: "Ansicht", exact: true });
const seiten = (page: Page) => page.getByRole("region", { name: "Seitenansicht" });
const geladen = (bild: Locator) => expect.poll(() => bild.evaluate((b: HTMLImageElement) => b.complete && b.naturalWidth)).toBeGreaterThan(0);
const groesse = async (element: Locator) => (await element.boundingBox())!;
/** Ob das Element den Fokus noch hat, nachdem der Browser neu gezeichnet hat: Erst dann nimmt er ihn einem gesperrten Knopf */
const hatFokus = (element: Locator) =>
  element.evaluate((el) => new Promise<boolean>((fertig) => requestAnimationFrame(() => requestAnimationFrame(() => fertig(document.activeElement === el)))));

/** Zieht mit der Maus von der linken Kante des ersten bis zur rechten Kante des zweiten Wortes */
async function markieren(page: Page, von: Locator, bis: Locator): Promise<string> {
  // Auf schon Markiertem zöge die Maus den Text, statt neu zu markieren
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
  const start = await groesse(von);
  const ende = await groesse(bis);
  await page.mouse.move(start.x + 1, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(ende.x + ende.width - 1, ende.y + ende.height / 2, { steps: 8 });
  await page.mouse.up();
  return page.evaluate(() => document.getSelection()?.toString() ?? "");
}

test("PDF-Beleg: Seiten in Haben auch ohne PDF-Anzeige des Browsers, Text markieren und kopieren", async ({ page }) => {
  // Wie Chrome mit „PDFs herunterladen“; ein Rahmen mit dem PDF bliebe dort leer
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { get: () => false, configurable: true }));
  const datei = await oeffnen(page, RECHNUNG);
  await expect(leiste(page)).toContainText("Seite 1 von 2");
  await expect(page.locator("iframe")).toHaveCount(0);
  await geladen(seiten(page).getByRole("img", { name: "Seite 1" }));
  // Die Datei selbst lädt die Seite nicht; „Öffnen“ führt im eigenen Tab zum Original
  const original = leiste(page).getByRole("link", { name: "Öffnen" });
  await expect(original).toHaveAttribute("href", datei);
  await expect(original).toHaveAttribute("target", "_blank");

  const wort = (text: string) => seiten(page).locator(".pdf-text-word").filter({ hasText: text }).first();
  await expect(wort("Rechnung")).toBeVisible();
  expect(await markieren(page, wort("Rechnung"), wort("4711"))).toBe("Rechnung 4711");
  // Strg+C kopiert, was markiert ist
  await page.evaluate(() => {
    document.addEventListener("copy", () => document.body.setAttribute("data-kopiert", document.getSelection()?.toString() ?? ""), { once: true });
  });
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.locator("body")).toHaveAttribute("data-kopiert", "Rechnung 4711");
  // Über zwei Zeilen: mit Zeilenumbruch wie auf der Seite
  expect((await markieren(page, wort("Rechnung"), wort("EUR"))).trim()).toBe("Rechnung 4711\nSumme 119,00 EUR");
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("PDF-Beleg: Zoom und Drehen ändern nur die Ansicht, die Leiste nennt die Seite", async ({ page }) => {
  const datei = await oeffnen(page, RECHNUNG);
  const blatt = seiten(page).locator(".seite").first();
  await geladen(blatt.getByRole("img"));
  const breite = (await groesse(blatt)).width;

  await leiste(page).getByRole("button", { name: "Heranzoomen" }).click();
  await expect(leiste(page).getByRole("button", { name: /^125 %/ })).toBeVisible();
  expect((await groesse(blatt)).width).toBeCloseTo(breite * 1.25, 0);
  // Die Wörter liegen weiter auf ihrem Platz im Bild: „Rechnung“ beginnt 50 von 595 Punkt vom linken Rand
  const wort = await groesse(seiten(page).locator(".pdf-text-word").filter({ hasText: "Rechnung" }).first());
  const seite = await groesse(blatt);
  expect((wort.x - seite.x) / seite.width).toBeCloseTo(50 / 595, 2);
  await leiste(page)
    .getByRole("button", { name: /auf Breite einpassen/ })
    .click();
  expect((await groesse(blatt)).width).toBeCloseTo(breite, 0);
  // Mit der Tastatur bis ans Ende der Stufen: Der Knopf sperrt sich und behält den Fokus, sonst gälten die Kürzel der Seite
  const heraus = leiste(page).getByRole("button", { name: "Herauszoomen" });
  await heraus.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Enter");
  await expect(leiste(page).getByRole("button", { name: /^50 %/ })).toBeVisible();
  await expect(heraus).toBeDisabled();
  expect(await hatFokus(heraus)).toBe(true);
  const einpassen = leiste(page).getByRole("button", { name: /auf Breite einpassen/ });
  await einpassen.focus();
  await page.keyboard.press("Enter");
  await expect(einpassen).toHaveAccessibleName(/^100 %/);
  await expect(einpassen).toBeDisabled();
  expect(await hatFokus(einpassen)).toBe(true);
  expect((await groesse(blatt)).width).toBeCloseTo(breite, 0);
  // Vom Anfang aus vergrößert bleibt der Kopf des Belegs stehen
  for (let i = 0; i < 3; i++) await leiste(page).getByRole("button", { name: "Heranzoomen" }).click();
  await expect(leiste(page).getByRole("button", { name: /^200 %/ })).toBeVisible();
  expect(await seiten(page).evaluate((bereich) => bereich.scrollTop)).toBe(0);
  await einpassen.click();

  // Hochkant wird quer, nach vier Vierteln steht die Seite wieder wie zuvor
  const hochkant = await groesse(blatt);
  expect(hochkant.height).toBeGreaterThan(hochkant.width);
  await leiste(page).getByRole("button", { name: "Drehen" }).click();
  const quer = await groesse(blatt);
  expect(quer.width / quer.height).toBeCloseTo(842 / 595, 1);
  for (let i = 0; i < 3; i++) await leiste(page).getByRole("button", { name: "Drehen" }).click();
  expect((await groesse(blatt)).height).toBeCloseTo(hochkant.height, 0);
  // Das Original bleibt, wie es hochgeladen wurde
  const original = await page.request.get(datei);
  expect(Buffer.compare(await original.body(), DATEIEN[0]!.buffer)).toBe(0);

  await seiten(page).evaluate((bereich) => bereich.scrollTo(0, bereich.scrollHeight));
  await expect(leiste(page)).toContainText("Seite 2 von 2");
});

test("Vergrößerter Beleg: Pfeiltaste und Wischen rollen ihn, statt den Beleg zu wechseln", async ({ page }) => {
  await oeffnen(page, RECHNUNG);
  const beleg = page.url();
  await geladen(seiten(page).getByRole("img", { name: "Seite 1" }));
  // In die Richtung, in der es einen Beleg gibt: Dorthin wechselten Taste und Wischen sonst
  const weiter = await page.getByRole("button", { name: /Nächster/ }).isEnabled();
  const taste = weiter ? "ArrowRight" : "ArrowLeft";
  const wischen = (dx: number) =>
    seiten(page)
      .locator(".seite")
      .first()
      .evaluate((el, dx) => {
        const punkt = (x: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 200 });
        el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [punkt(300)] }));
        el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, changedTouches: [punkt(300 + dx)] }));
      }, dx);

  for (let i = 0; i < 3; i++) await leiste(page).getByRole("button", { name: "Heranzoomen" }).click();
  await expect(leiste(page).getByRole("button", { name: /^200 %/ })).toBeVisible();
  const links = () => seiten(page).evaluate((bereich) => bereich.scrollLeft);
  const vorher = await links();
  await seiten(page).focus();
  await page.keyboard.press(taste);
  await expect.poll(links).not.toBe(vorher);
  await wischen(weiter ? -150 : 150);
  // Der Wechsel käme mit dem Wischen; danach steht derselbe Beleg mit seinem Zoom da
  await bilder(page);
  expect(page.url()).toBe(beleg);
  await expect(leiste(page).getByRole("button", { name: /^200 %/ })).toBeVisible();

  // Auf Breite eingepasst rollt nichts quer: Die Pfeiltaste wechselt wie überall auf der Seite den Beleg
  await leiste(page)
    .getByRole("button", { name: /auf Breite einpassen/ })
    .click();
  await seiten(page).focus();
  await page.keyboard.press(taste);
  await page.waitForURL((url) => url.href !== beleg);
});

test("PDF-Beleg mit vielen Seiten: höchstens 50 in der Vorschau, geladen wird, was in die Nähe kommt", async ({ page }) => {
  const datei = await oeffnen(page, LANG);
  await expect(leiste(page)).toContainText("Seite 1 von 51");
  await expect(seiten(page).locator(".seite")).toHaveCount(50);
  await geladen(seiten(page).getByRole("img", { name: "Seite 1", exact: true }));
  expect(await seiten(page).getByRole("img").count()).toBeLessThan(8);
  await expect(seiten(page)).toContainText("Die Vorschau zeigt die ersten 50 von 51 Seiten.");
  await expect(seiten(page).getByRole("link", { name: "Ganze Datei öffnen" })).toHaveAttribute("href", datei);

  await seiten(page).evaluate((bereich) => bereich.scrollTo(0, bereich.scrollHeight));
  await geladen(seiten(page).getByRole("img", { name: "Seite 50" }));
  await expect(leiste(page)).toContainText("Seite 50 von 51");

  // Ein Zoomschritt lädt nur neu, was in der Nähe liegt: Seite 1 ist weit weg und behält ihre Bildbreite
  const bildbreite = (nr: number) =>
    seiten(page)
      .getByRole("img", { name: `Seite ${nr}`, exact: true })
      .getAttribute("sizes");
  const fern = await bildbreite(1);
  const nah = await bildbreite(50);
  await leiste(page).getByRole("button", { name: "Heranzoomen" }).click();
  await expect.poll(() => bildbreite(50)).not.toBe(nah);
  expect(await bildbreite(1)).toBe(fern);
});

test("Beschädigtes PDF: Meldung am Beleg statt eines leeren Rahmens", async ({ page }) => {
  const datei = await oeffnen(page, KAPUTT);
  const beleg = page.getByRole("region", { name: "Beleg" });
  await expect(beleg).toContainText("Die Datei lässt sich nicht als PDF lesen. Sie ist beschädigt oder kein PDF.");
  await expect(beleg.getByRole("link", { name: "Datei öffnen" })).toHaveAttribute("href", datei);
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(leiste(page)).toHaveCount(0);
  // Die Spalte ist schon die Karte: Die Meldung steht darin ohne eigenen Rahmen (DESIGN.md, Karten)
  const karte = beleg.locator(".seiten-ersatz");
  expect(await karte.evaluate((el) => [getComputedStyle(el).borderTopWidth, getComputedStyle(el).boxShadow])).toEqual(["0px", "none"]);
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("Eine abgelehnte PDF-Seite lässt sich im offenen Beleg erneut laden", async ({ page }) => {
  const ersteSeite = /\/api\/belegseite\/[^/]+\/1\?/;
  await page.route(ersteSeite, (route) => route.fulfill({ status: 429, headers: { "Cache-Control": "no-store" } }));
  let textAbgelehnt = false;
  await page.route(/_serverFn/, async (route) => {
    const antwort = await route.fetch();
    const inhalt = await antwort.text();
    if (!textAbgelehnt && inhalt.includes('"lines"') && inhalt.includes("Rechnung")) {
      textAbgelehnt = true;
      return route.fulfill({ json: { result: "ausgelastet" } });
    }
    return route.fulfill({ response: antwort });
  });
  await oeffnen(page, RECHNUNG);
  const blatt = seiten(page).locator('[data-seite="1"]');
  await expect(blatt).toContainText("Seite 1 lässt sich nicht darstellen.");
  await page.unroute(ersteSeite);
  await blatt.getByRole("button", { name: "Erneut versuchen" }).click();
  await geladen(blatt.getByRole("img", { name: "Seite 1" }));
  await expect(blatt.locator(".pdf-text-word").filter({ hasText: "Rechnung" })).toBeVisible();
  expect(textAbgelehnt).toBe(true);
});

test("Ausgelastete Vorschau: Der Text der Seite kommt ohne Klick nach", async ({ page }) => {
  // Die ersten beiden Antworten mit dem Text der Seite melden Auslastung, das Bild kommt gleich
  let abgelehnt = 0;
  await page.route(/_serverFn/, async (route) => {
    const antwort = await route.fetch();
    const inhalt = await antwort.text();
    if (abgelehnt >= 2 || !inhalt.includes('"lines"') || !inhalt.includes("Rechnung")) return route.fulfill({ response: antwort });
    abgelehnt += 1;
    return route.fulfill({ json: { result: "ausgelastet" } });
  });
  await oeffnen(page, RECHNUNG);
  const blatt = seiten(page).locator('[data-seite="1"]');
  await geladen(blatt.getByRole("img", { name: "Seite 1" }));
  await expect(blatt.locator(".pdf-text-word").filter({ hasText: "Rechnung" })).toBeVisible();
  expect(abgelehnt).toBe(2);
});

test("Störung beim Laden: „Erneut versuchen“ zeigt die Seiten, und die Bildbreite folgt danach weiter dem Fenster", async ({ page }) => {
  // Die erste Antwort mit den Seitenangaben scheitert, wie bei einem abgebrochenen Prozess
  let gestoert = false;
  await page.route(/_serverFn/, async (route) => {
    const antwort = await route.fetch();
    if (gestoert || !(await antwort.text()).includes("groessen")) return route.fulfill({ response: antwort });
    gestoert = true;
    return route.fulfill({ status: 500, body: "" });
  });
  const datei = await oeffnen(page, RECHNUNG);
  const beleg = page.getByRole("region", { name: "Beleg" });
  await expect(beleg).toContainText("Die Vorschau ließ sich nicht erzeugen.");
  await expect(beleg.getByRole("link", { name: "Datei öffnen" })).toHaveAttribute("href", datei);
  await beleg.getByRole("button", { name: "Erneut versuchen" }).click();
  const bild = seiten(page).getByRole("img", { name: "Seite 1" });
  await geladen(bild);
  // Der Knopf ist weg; der Fokus steht in der Ansicht und nicht auf der Seite, wo Esc zur Liste führte
  await expect(seiten(page)).toBeFocused();
  // Nach der Karte steht ein neuer Rollbereich im Dokument; gemessen wird er, nicht der alte
  const breite = async () => Number.parseInt((await bild.getAttribute("sizes")) ?? "", 10);
  const vorher = await breite();
  expect(vorher).toBeGreaterThan(0);
  await page.setViewportSize({ width: LAPTOP.width + 300, height: LAPTOP.height });
  await expect.poll(breite).toBeGreaterThan(vorher);
});

test("Störung auch beim zweiten Versuch: Der Fokus steht wieder auf „Erneut versuchen“, nicht auf der Seite", async ({ page }) => {
  // Die ersten beiden Antworten mit den Seitenangaben scheitern, wie bei einem Prozess, der nicht startet
  let gestoert = 0;
  await page.route(/_serverFn/, async (route) => {
    const antwort = await route.fetch();
    if (gestoert >= 2 || !(await antwort.text()).includes("groessen")) return route.fulfill({ response: antwort });
    gestoert += 1;
    return route.fulfill({ status: 500, body: "" });
  });
  await oeffnen(page, RECHNUNG);
  const erneut = page.getByRole("region", { name: "Beleg" }).getByRole("button", { name: "Erneut versuchen" });
  await erneut.focus();
  await page.keyboard.press("Enter");
  // Während des Versuchs steht die Ansicht da und hat den Fokus; mit der zweiten Störung verschwindet sie unter ihm
  await expect.poll(() => gestoert).toBe(2);
  await expect(erneut).toBeFocused();
  // Mit der Tastatur weiter: Der dritte Versuch gelingt, der Fokus steht in der Ansicht
  await page.keyboard.press("Enter");
  await geladen(seiten(page).getByRole("img", { name: "Seite 1" }));
  await expect(seiten(page)).toBeFocused();
});

test("Bildbeleg: dasselbe Blatt mit Zoom und Drehen, ohne Seitenzahl", async ({ page }) => {
  const datei = await oeffnen(page, BON);
  const bild = seiten(page).getByRole("img", { name: `Beleg ${BON}` });
  await geladen(bild);
  await expect(bild).toHaveAttribute("src", datei);
  await expect(leiste(page)).not.toContainText("Seite");
  await expect(leiste(page).getByRole("link", { name: "Öffnen" })).toHaveAttribute("href", datei);

  const blatt = seiten(page).locator(".seite");
  const hochkant = await groesse(blatt);
  expect(hochkant.width / hochkant.height).toBeCloseTo(40 / 100, 1);
  await leiste(page).getByRole("button", { name: "Drehen" }).click();
  const quer = await groesse(blatt);
  expect(quer.width / quer.height).toBeCloseTo(100 / 40, 1);
  await leiste(page).getByRole("button", { name: "Heranzoomen" }).click();
  expect((await groesse(blatt)).width).toBeCloseTo(quer.width * 1.25, 0);
});

test("Handy: Der Beleg öffnet als Blatt von unten, auch ein PDF", async ({ page }) => {
  await page.setViewportSize(HANDY);
  const datei = await oeffnen(page, RECHNUNG);
  await page.locator(".action-bar").getByRole("button", { name: "Beleg" }).click();
  const blatt = page.getByRole("dialog", { name: "Beleg" });
  await expect(blatt).toBeVisible();
  await geladen(blatt.getByRole("img", { name: "Seite 1" }));
  // In der schmalen Leiste stehen nur die Zahlen, vorgelesen wird der ganze Satz
  await expect(leiste(blatt)).toContainText("Seite 1 von 2");
  await expect(leiste(blatt).getByRole("link", { name: "Öffnen" })).toHaveAttribute("href", datei);
  // Hereingefahren steht das Blatt unten am Rand und füllt die Breite
  await expect.poll(async () => Math.round((await groesse(blatt)).y + (await groesse(blatt)).height)).toBe(HANDY.height);
  expect(Math.round((await groesse(blatt)).width)).toBe(HANDY.width);
  expect(await axeVerstoesse(page)).toEqual([]);
});

/** Ob ein Text zu sehen ist; ausgeblendet bleibt er nur als Name stehen (1 × 1 px) */
const zuSehen = (text: Locator) => text.evaluate((el) => el.getBoundingClientRect().width > 1);

test("Beleg neben dem Formular: Kopf und Leiste kürzen ihre Texte nach ihrer eigenen Breite (#3008)", async ({ page }) => {
  try {
    await page.setViewportSize({ width: 1920, height: 900 });
    await oeffnen(page, RECHNUNG);
    const spalte = page.getByRole("region", { name: "Beleg", exact: true });
    const vergroessern = spalte.getByRole("button", { name: "Vergrößern" });
    const original = leiste(page).getByRole("link", { name: "Öffnen" });
    const stand = leiste(page).locator(".seiten-stand-lang");
    await expect(leiste(page)).toContainText("Seite 1 von 2");
    // Breite Spalte (rund 610 px): alle Texte
    await expect.poll(() => zuSehen(vergroessern.locator(".preview-pane-label"))).toBe(true);
    await expect.poll(() => zuSehen(stand)).toBe(true);
    // Spalte schmaler als 480 px: im Kopf nur die Symbole, die Leiste der Seitenansicht darin bleibt lang
    await page.setViewportSize(LAPTOP);
    await expect.poll(() => zuSehen(vergroessern.locator(".preview-pane-label"))).toBe(false);
    await expect(vergroessern).toBeVisible();
    await expect.poll(() => zuSehen(stand)).toBe(true);
    // Spalte 300 px: auch die Leiste kurz mit „1 / 2“ und Symbolen; vorgelesen wird weiter der ganze Text
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(() => zuSehen(stand)).toBe(false);
    await expect(leiste(page).locator(".seiten-stand-kurz")).toHaveText("1 / 2");
    await expect.poll(() => zuSehen(original.locator(".seiten-knopftext"))).toBe(false);
    await expect(original).toBeVisible();
  } finally {
    await page.setViewportSize(LAPTOP);
  }
});

test("Belegdaten: Lieferant und Nummer nebeneinander, neben dem Beleg in schmaler Karte und am Handy untereinander (#3008)", async ({ page, browser }) => {
  const versatz = async (von: Page) => {
    const [lieferant, nummer] = await Promise.all([groesse(von.locator(".bd-lieferant")), groesse(von.locator(".bd-nummer"))]);
    return Math.round(nummer.y - lieferant.y);
  };
  await oeffnen(page, RECHNUNG);
  try {
    // Beleg angeheftet, die Karte ist breiter als 520 px
    await expect(page.locator(".belegdaten-grid")).toHaveAttribute("data-breite", "breit");
    await expect.poll(() => versatz(page)).toBe(0);
    // Breites Fenster, aber neben dem Beleg (300 px) ist die Karte schmaler als 520 px
    await page.setViewportSize({ width: 1180, height: 800 });
    await expect.poll(() => versatz(page)).toBeGreaterThan(0);
    // Ausgeblendet hat sie wieder Platz
    await page.getByRole("region", { name: "Beleg", exact: true }).getByRole("button", { name: "Ausblenden" }).click();
    await expect.poll(() => versatz(page)).toBe(0);
    await page.setViewportSize(HANDY);
    await expect.poll(() => versatz(page)).toBeGreaterThan(0);
  } finally {
    await page.setViewportSize(LAPTOP);
  }
  // Vom Server, vor der Hydrierung, richtet sich das Raster nach dem Fenster: am Handy gleich untereinander
  const storageState = await page.context().storageState();
  for (const [viewport, nebeneinander] of [
    [HANDY, false],
    [LAPTOP, true],
  ] as const) {
    const ohneSkript = await browser.newContext({ storageState, javaScriptEnabled: false, viewport });
    try {
      const seite = await ohneSkript.newPage();
      await seite.goto(page.url());
      await expect(seite.locator(".belegdaten-grid")).not.toHaveAttribute("data-breite");
      expect((await versatz(seite)) === 0).toBe(nebeneinander);
    } finally {
      await ohneSkript.close();
    }
  }
});

/**
 * Breite von „Öffnen“ in den ersten sechs Bildern, sobald `selektor` im Dokument steht: Im noch geschlossenen Dialog mäße die
 * Seitenansicht 0, und bis zur nächsten Messung stünde der lange Text da (#3008)
 */
async function breitenBeimOeffnen(page: Page, selektor: string, aufmachen: () => Promise<void>): Promise<number[]> {
  await page.evaluate((selektor) => {
    const proben: number[] = [];
    Object.assign(window, { proben });
    const messen = () => {
      const text = document.querySelector(selektor);
      if (text) proben.push(Math.round(text.getBoundingClientRect().width));
      if (proben.length < 6) requestAnimationFrame(messen);
    };
    requestAnimationFrame(messen);
  }, selektor);
  await aufmachen();
  const proben = () => page.evaluate(() => (window as unknown as { proben: number[] }).proben);
  await expect.poll(async () => (await proben()).length).toBe(6);
  return proben();
}

test("Handy: Die Leiste im Blatt ist ab dem ersten Bild kurz (#3008)", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await oeffnen(page, RECHNUNG);
  const blatt = page.locator(".action-bar").getByRole("button", { name: "Beleg" });
  const breiten = await breitenBeimOeffnen(page, "dialog .seiten-knopftext", () => blatt.click());
  expect(breiten.filter((breite) => breite > 1)).toEqual([]);
});

test("Fenster der Belegliste: Die Leiste ist ab dem ersten Bild kurz, wo der Beleg schmaler als 400 px steht (#3008)", async ({ page }) => {
  // Im Fenster steht der Beleg links in einer Spalte von rund 370 px
  await page.setViewportSize({ width: 800, height: 900 });
  await gehe(page, "/belege");
  const vorschau = page.getByRole("button", { name: `Vorschau von ${RECHNUNG}, ${RECHNUNG}` });
  const breiten = await breitenBeimOeffnen(page, "dialog .dokument-fenster .seiten-knopftext", () => vorschau.click());
  expect(breiten.filter((breite) => breite > 1)).toEqual([]);
});
