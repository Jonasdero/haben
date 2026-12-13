import { expect, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { warteAufSeite } from "./warten.ts";

/**
 * Karten am Handy (DESIGN.md, Karten): bis 640 px 8 px Rand zur Bildschirmkante und 16 px Innenabstand, Linie und Ecken
 * bleiben. Seitenkopf und Aktionsleiste fluchten mit den Karten, was in einer Karte selbst einrückt, mit deren Innenkante,
 * und bei 320 px rollt keine Seite seitlich. Als Touch-Gerät (`pointer: coarse`), damit Felder und Knöpfe 44 px hoch sind.
 * Mit den Daten und der Sitzung aus app.spec.ts (Projekt „mit-daten“); geschrieben wird nichts.
 */

test.use({ storageState: SESSION, hasTouch: true, isMobile: true });

async function oeffnen(page: Page, pfad: string) {
  await page.goto(pfad);
  await warteAufSeite(page);
  // Sonst misst der Test etwa die Anmeldeseite
  expect(new URL(page.url()).pathname).toBe(new URL(pfad, page.url()).pathname);
  await expect(page.locator(".main > .page-head h1")).toBeVisible();
}

for (const [breite, rand, innen] of [
  [375, 8, 16],
  [640, 8, 16],
  [641, 16, 20],
] as const) {
  test(`Rechnungseditor bei ${breite} px: Karten ${rand} px vom Rand, ${innen} px Innenabstand, Kopf und Leiste bündig`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: 812 });
    await oeffnen(page, "/rechnungen/neu");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "Touch-Gerät").toBe(true);
    const leiste = page.locator(".main > .action-bar").getByRole("button", { name: "Speichern", exact: true });
    await expect(leiste).toBeVisible();
    expect((await leiste.boundingBox())!.height, "Knopf der Leiste").toBeGreaterThanOrEqual(44);
    const m = await page.evaluate(() => {
      const karte = document.querySelector(".main .card")!;
      const box = karte.getBoundingClientRect();
      const stil = getComputedStyle(karte);
      return {
        links: box.left,
        // clientWidth ohne Scrollleiste, sonst stünde rechts deren Breite mit
        rechts: document.documentElement.clientWidth - box.right,
        innen: Number.parseFloat(stil.paddingLeft),
        linie: stil.borderLeftWidth,
        ecken: stil.borderTopLeftRadius,
        titel: document.querySelector(".main > .page-head h1")!.getBoundingClientRect().left,
      };
    });
    expect(m.links, "Abstand links").toBeCloseTo(rand, 0);
    expect(m.rechts, "Abstand rechts").toBeCloseTo(rand, 0);
    expect(m.innen, "Innenabstand").toBe(innen);
    // Die Karte wird nicht randlos: Linie und runde Ecken bleiben
    expect(m.linie).toBe("1px");
    expect(m.ecken).toBe("12px");
    expect(m.titel, "Titel bündig mit der Karte").toBeCloseTo(m.links, 0);
    expect(
      await page
        .locator(".main > .action-bar .btn")
        .first()
        .evaluate((el) => el.getBoundingClientRect().left),
      "erster Knopf der Aktionsleiste an der Kante der Karte",
    ).toBeCloseTo(m.links, 0);
  });
}

test("Am Handy rücken Umsätze, Verbindungen und Accordion des Editors um den Innenabstand der Karte ein", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await oeffnen(page, "/bank");
  const bank = await page.evaluate(() => {
    // Innenkante: linker Rand plus Innenabstand; die Karte hat 1 px Linie und 16 px Innenabstand
    const innenkante = (el: Element) => el.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(el).paddingLeft);
    const stand = document.querySelector(".tx-stand");
    const filter = document.querySelector(".tx-filter-zeile");
    const karte = stand?.closest(".card");
    if (!stand || !filter || !karte) return null;
    const kante = karte.getBoundingClientRect().left + 1 + 16;
    return { stand: Math.round(innenkante(stand) - kante), filter: Math.round(innenkante(filter) - kante) };
  });
  expect(bank, "Stand und Filter der Umsätze bündig mit der Innenkante der Karte").toEqual({ stand: 0, filter: 0 });

  // Unter Einstellungen › Bank stehen nur eingerichtete Gruppen; ihr Inhalt fluchtet mit dem Gruppentitel (#2910)
  await oeffnen(page, "/einstellungen?bereich=bank");
  const gruppen = page.locator(".verbindungen-gruppe");
  await expect(gruppen.first()).toBeVisible();
  const versatz = await gruppen.evaluateAll((karten) =>
    karten.map((karte) => {
      const titel = karte.querySelector(".verbindungen-kopf h2")!;
      const inhalt = karte.querySelector(".verbindungen-kopf + p, .verbindungen-tabelle tbody tr .spalte-konto")!;
      return Math.round(inhalt.getBoundingClientRect().left - titel.getBoundingClientRect().left);
    }),
  );
  expect(versatz, "Verbindungsgruppe: Inhalt bündig mit dem Titel").toEqual(versatz.map(() => 0));

  await oeffnen(page, "/rechnungen/neu");
  const zeile = page.locator(".card.accordion > .form-section-zu > details > summary").first();
  await expect(zeile).toBeVisible();
  // Der Pfeil steht an der Innenkante der Karte, Titel und Auskunft 24 px weiter (Pfeil 12 + Abstand 12)
  const pfeil = await zeile.evaluate((el) => {
    const karte = el.closest(".card")!.getBoundingClientRect().left + 1 + 16;
    const stil = getComputedStyle(el);
    return el.getBoundingClientRect().left + Number.parseFloat(stil.paddingLeft) - 24 - karte;
  });
  expect(pfeil, "Pfeil an der Innenkante der Karte").toBeCloseTo(0, 0);
});

test("Bei 320 px rollt keine Seite mit Karten seitlich", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const pfad of ["/", "/rechnungen/neu", "/belege", "/bank", "/einstellungen", "/kontakte"]) {
    await oeffnen(page, pfad);
    const breite = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(breite, `${pfad} rollt seitlich`).toBeLessThanOrEqual(0);
  }
});

/** Innenkante der Karte um `el`: linker Rand plus Linie und `--card-pad`, auch in Listenkarten ohne eigenen Innenabstand, deren
 * Zeilen selbst einrücken. Als Skript für page.evaluate */
const INNENKANTE = `window.innenkante = (el) => {
  const karte = el.closest(".card");
  const stil = getComputedStyle(karte);
  return karte.getBoundingClientRect().left + parseFloat(stil.borderLeftWidth) + parseFloat(stil.getPropertyValue("--card-pad"));
}`;
type MitKante = Window & { innenkante: (el: Element) => number };
test.beforeEach(async ({ page }) => {
  await page.addInitScript(INNENKANTE);
});

for (const breite of [375, 700]) {
  test(`Navigationsleiste bei ${breite} px: Marke und Menüknopf fluchten mit den Karten`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: 812 });
    await oeffnen(page, "/bank");
    const m = await page.evaluate(() => {
      const karte = document.querySelector(".main .card")!.getBoundingClientRect();
      const marke = document.querySelector(".nav .brand :is(.brand-mark, .brand-logo)")!.getBoundingClientRect();
      const menue = document.querySelector(".nav .nav-toggle")!.getBoundingClientRect();
      return { links: Math.round(marke.left - karte.left), rechts: Math.round(menue.right - karte.right) };
    });
    expect(m, "Marke links und Menüknopf rechts an der Kante der Karte").toEqual({ links: 0, rechts: 0 });
  });
}

for (const breite of [375, 1280]) {
  test(`Umsätze bei ${breite} px: Kästchen der Vorschläge und „alle markieren“ an der Innenkante, Kopf bündig mit den Zeilen`, async ({ page }) => {
    await page.setViewportSize({ width: breite, height: 812 });
    await oeffnen(page, "/bank");
    const kaestchen = page.locator(".tx-wrap > .tx-check input").first();
    await expect(kaestchen).toBeVisible();
    const m = await kaestchen.evaluate((input) => {
      const karte = input.closest(".card")!;
      const zeile = input.closest(".tx-wrap")!.querySelector(".tx-row > *")!;
      const kopf = karte.querySelector(".table-row.head.tx-cols > *")!;
      const box = input.getBoundingClientRect();
      const ziel = input.closest(".tx-wrap")!.querySelector(".tx-row")!.getBoundingClientRect();
      const alle = karte.querySelector(".tx-confirm-bar > .checkbox input")!.getBoundingClientRect();
      const alleText = karte.querySelector(".tx-confirm-bar > .checkbox span")!.getBoundingClientRect();
      return {
        kaestchen: Math.round(box.left - (window as unknown as MitKante).innenkante(input)),
        alle: Math.round(alle.left - box.left),
        // Der Text der Zeile beginnt wie der von „alle markieren“
        text: Math.round(ziel.left + Number.parseFloat(getComputedStyle(input.closest(".tx-wrap")!.querySelector(".tx-row")!).paddingLeft) - alleText.left),
        kopf: Math.round(kopf.getBoundingClientRect().left - zeile.getBoundingClientRect().left),
        // WCAG 2.2 (2.5.8): die Zeile beginnt mindestens 12 px rechts der Mitte des Kästchens
        abstand: ziel.left - (box.left + box.width / 2) >= 12,
      };
    });
    expect(m).toEqual({ kaestchen: 0, alle: 0, text: 0, kopf: 0, abstand: true });
  });
}

test("Am Handy: Referenz der Überweisung in Monospace auf einer Zeile, Punkte in „Zu erledigen“ und Ablage an der Innenkante", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await oeffnen(page, "/belege");
  const ablage = await page.locator(".dropzone").evaluate((zone) => {
    const wort = [...zone.querySelectorAll(".nowrap")].find((el) => el.textContent === "E-Rechnungen")!;
    return {
      links: Math.round(zone.getBoundingClientRect().left - (window as unknown as MitKante).innenkante(zone)),
      linie: getComputedStyle(zone).borderTopStyle,
      zeilen: wort.getClientRects().length,
    };
  });
  expect(ablage, "ohne gestrichelte Fläche, „E-Rechnungen“ ungetrennt").toEqual({ links: 0, linie: "none", zeilen: 1 });

  await page
    .getByRole("link", { name: /Funknetz Mobil/ })
    .first()
    .click();
  const referenz = page.locator(".banner").filter({ hasText: "Überweisung erzeugt" }).locator(".mono");
  await expect(referenz).toHaveText(/^HABEN-/);
  const r = await referenz.evaluate((el) => ({
    zeilen: el.getClientRects().length,
    schrift: getComputedStyle(el).fontFamily === getComputedStyle(document.documentElement).getPropertyValue("--mono").trim(),
  }));
  expect(r, "Referenz ohne Umbruch in --mono").toEqual({ zeilen: 1, schrift: true });

  // Die Nummer im Vorschlag einer Umsatzzeile bricht nicht am Bindestrich um („Rechnung 2026-“ / „003“)
  await oeffnen(page, "/bank");
  const vorschlag = page.locator(".tx-row").filter({ hasText: "Vorschlag: Rechnung" }).first();
  await expect(vorschlag).toBeVisible();
  const nummerZeilen = await vorschlag.evaluate((zeile) => {
    const text = zeile.textContent ?? "";
    const nummer = /Rechnung (\d{4}-\d+)/.exec(text)?.[1];
    if (!nummer) return -1;
    const lauf = document.createTreeWalker(zeile, NodeFilter.SHOW_TEXT);
    for (let knoten = lauf.nextNode(); knoten; knoten = lauf.nextNode()) {
      const stelle = knoten.textContent!.indexOf(nummer);
      if (stelle < 0) continue;
      const bereich = document.createRange();
      bereich.setStart(knoten, stelle);
      bereich.setEnd(knoten, stelle + nummer.length);
      return new Set([...bereich.getClientRects()].map((r) => Math.round(r.top))).size;
    }
    return -1;
  });
  expect(nummerZeilen, "Nummer im Vorschlag auf einer Zeile").toBe(1);

  await oeffnen(page, "/");
  const punkte = await page
    .locator('section[aria-labelledby="todo-heading"] .todo-dot')
    .evaluateAll((dots) => dots.map((dot) => Math.round(dot.getBoundingClientRect().left - (window as unknown as MitKante).innenkante(dot))));
  expect(punkte.length).toBeGreaterThan(0);
  expect(punkte, "Punkte an der Innenkante").toEqual(punkte.map(() => 0));
});

/** Der Fokusring (Rahmen plus Abstand und Breite der Kontur) liegt ganz in dem Vorfahren, der seitlich abschneidet */
async function ringSichtbar(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement!;
    const stil = getComputedStyle(el);
    const aussen = Number.parseFloat(stil.outlineOffset) + Number.parseFloat(stil.outlineWidth);
    const ring = el.getBoundingClientRect();
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowX === "visible") continue;
      const r = p.getBoundingClientRect();
      return (
        ring.left - aussen >= r.left - 0.5 && ring.right + aussen <= r.right + 0.5 && ring.top - aussen >= r.top - 0.5 && ring.bottom + aussen <= r.bottom + 0.5
      );
    }
    return true;
  });
}

test("Am Handy schneidet nichts den Fokusring der Chips und der Zeilen im Accordion ab", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const pfad of ["/belege", "/bank"]) {
    await oeffnen(page, pfad);
    const chip = page.locator(".filter-leiste .chip-row .chip").first();
    await chip.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(chip).toBeFocused();
    expect(await ringSichtbar(page), `${pfad}: Ring des ersten Chips`).toBe(true);
  }
  await oeffnen(page, "/rechnungen/neu");
  const zeile = page.locator(".card.accordion > .form-section-zu > details > summary").first();
  await zeile.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(zeile).toBeFocused();
  expect(await ringSichtbar(page), "Ring der Zeile im Accordion").toBe(true);
  // Die erste Zeile rundet oben wie die Karte innen, damit der Ring nach innen nicht eckig in ihrer Ecke steht
  const ecken = await zeile.evaluate((el) => {
    const karte = getComputedStyle(el.closest(".card")!);
    const innen = Number.parseFloat(karte.borderTopLeftRadius) - Number.parseFloat(karte.borderTopWidth);
    const stil = getComputedStyle(el);
    return [stil.borderTopLeftRadius, stil.borderTopRightRadius].map((r) => Number.parseFloat(r) - innen);
  });
  expect(ecken, "Ecken der ersten Zeile wie die Karte innen").toEqual([0, 0]);
});
