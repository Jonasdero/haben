import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { gehe } from "./warten.ts";

/**
 * Datumsfelder sind `DatumFeld`, kein `<input type="date">`: Das hielt in Chrome unter Android rechts Platz für einen Pfeil
 * frei, den `appearance: none` ausblendete, und schnitt im schmalen Feld das Datum ab. Mit der Sitzung aus app.spec.ts
 * (Projekt „mit-daten“).
 */

test.use({ storageState: SESSION });

test("Datumsfeld ist so hoch wie sein Nachbar und zeigt das Datum deutsch", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Zahlung");
  const nachbar = await page.getByLabel("Zahlungsziel in Tagen").boundingBox();
  const feld = page.getByLabel("Rechnungsdatum");
  await feld.fill("3.11.2026");
  await feld.blur();
  await expect(feld).toHaveValue("03.11.2026");
  expect((await feld.boundingBox())?.height).toBe(nachbar?.height);
});

test("Fälligkeit und Skontofrist folgen dem sichtbaren Rechnungsdatum", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Zahlung");
  const feld = page.getByLabel("Rechnungsdatum");
  const ziel = page.getByLabel("Zahlungsziel in Tagen");
  await feld.fill("08.12.2026");
  await ziel.fill("20");
  await expect(ziel).toHaveAccessibleDescription("fällig 28.12.2026");
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Einzelpreis netto Position 1 in Euro", { exact: true }).fill("100");
  await page.getByRole("button", { name: "Skontostufe hinzufügen" }).click();
  const skonto = page.getByRole("group", { name: "Skonto", exact: true });
  await skonto.getByLabel("Stufe 1: Skonto in %").fill("2");
  await skonto.getByLabel("Stufe 1: Frist in Tagen").fill("5");
  await expect(skonto.getByText(/^bis /)).toBeVisible();

  await feld.fill("31.04.2026");
  await expect(ziel).toHaveAccessibleDescription("Fälligkeit ergibt sich aus dem Rechnungsdatum.");
  await expect(skonto.getByText("Die Frist ergibt sich aus dem Rechnungsdatum.", { exact: true })).toBeVisible();
  await feld.fill("01.04.2026");
  await expect(ziel).toHaveAccessibleDescription("fällig 21.04.2026");
  await expect(skonto.getByText(/^bis 06.04.2026/)).toBeVisible();
});

test("der Angebotskalender öffnet im getippten Monat und übernimmt erst die Wahl", async ({ page }) => {
  await gehe(page, "/angebote/neu");
  const feld = page.getByLabel("Angebotsdatum", { exact: true });
  await feld.fill("08.12.2026");
  await feld.fill("31.04.2026");
  await feld.press("Alt+ArrowDown");
  const kalender = page.getByRole("dialog", { name: "Angebotsdatum wählen" });
  await expect(kalender.getByRole("button", { name: "April 2026, Monat und Jahr wählen" })).toBeVisible();
  await expect(feld).toHaveValue("31.04.2026");
  await kalender.getByRole("button", { name: "Donnerstag, 30. April 2026" }).click();
  await expect(feld).toHaveValue("30.04.2026");
});

test("bei 320px steht das ganze Datum im Zeitraum, der Kalender wählt per Tastatur", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await gehe(page, "/belege?von=2026-11-03&bis=2026-12-24");
  await page.getByRole("button", { name: /bis/ }).click();
  const von = page.getByLabel("Von", { exact: true });
  await expect(von).toHaveValue("03.11.2026");
  // Der Text endet vor dem Knopf: nichts rollt im Feld, nichts liegt darunter
  const passt = await von.evaluate((el: HTMLInputElement) => {
    const knopf = el.parentElement?.querySelector("button")?.getBoundingClientRect();
    const stil = getComputedStyle(el);
    const textEnde = el.getBoundingClientRect().right - Number.parseFloat(stil.paddingRight);
    return el.scrollWidth <= el.clientWidth && knopf !== undefined && textEnde <= knopf.left;
  });
  expect(passt).toBe(true);

  await page.getByRole("button", { name: "Kalender öffnen" }).first().click();
  const blatt = page.getByRole("dialog", { name: "Von wählen" });
  await expect(blatt.getByRole("button", { name: "Dienstag, 3. November 2026" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(blatt).toBeHidden();
  await expect(von).toHaveValue("04.11.2026");
  await expect(von).toBeFocused();
});

test("ein Text, der kein Datum ist, bleibt stehen, meldet sich am Feld und hält das Absenden auf", async ({ page }) => {
  await gehe(page, "/belege?von=2026-11-03&bis=2026-12-24");
  await page.getByRole("button", { name: /bis/ }).click();
  const von = page.getByLabel("Von", { exact: true });
  await von.fill("31.04.2026");
  await von.press("Tab");
  await expect(von).toHaveValue("31.04.2026");
  await expect(von).toHaveAttribute("aria-invalid", "true");
  await expect(von).toHaveAccessibleDescription(/^Den 31\.04\.2026 gibt es nicht, der April hat 30 Tage\.$/);
  await page.getByRole("button", { name: "Anzeigen" }).click();
  await expect(von).toBeFocused();
  expect(new URL(page.url()).searchParams.get("von")).toBe("2026-11-03");
  // Sobald der Text ein Tag ist, verschwindet die Meldung
  await von.fill("01.11.2026");
  await expect(von).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText(/gibt es nicht/)).toHaveCount(0);
});

test("Formular mit Prüfung beim Absenden speichert nicht mit dem alten Datum", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  const feld = page.getByLabel("Rechnungsdatum");
  await feld.fill("abc");
  await editorAbschnittOeffnen(page, "Zahlung");
  await page.getByLabel("Zahlungsziel in Tagen").fill("21");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  await expect(feld).toBeFocused();
  await expect(feld).toHaveValue("abc");
  await expect(feld).toHaveAccessibleDescription(/Trag ein gültiges Datum als TT\.MM\.JJJJ ein/);
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
});

test("ein getippter Tag außerhalb der Grenzen meldet sich beim Verlassen am Feld", async ({ page }) => {
  await gehe(page, "/buchungen/neu");
  const feld = page.getByLabel("Datum", { exact: true });
  await feld.fill("31.12.2099");
  await feld.press("Tab");
  await expect(feld).toHaveAttribute("aria-invalid", "true");
  await expect(feld).toHaveAccessibleDescription(/^Wähle einen Tag bis zum \d\d\.\d\d\.\d{4}\.$/);
});

test("der Monatstitel springt über das Monatsraster zu Jahr und Monat", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  const feld = page.getByLabel("Rechnungsdatum");
  await feld.fill("15.06.2026");
  await page.locator(".datumfeld", { has: feld }).getByRole("button", { name: "Kalender öffnen" }).click();
  const kalender = page.getByRole("dialog", { name: "Rechnungsdatum wählen" });
  await expect(kalender.getByRole("button", { name: "Montag, 15. Juni 2026" })).toBeFocused();
  const titel = kalender.getByRole("button", { name: "Juni 2026, Monat und Jahr wählen" });
  await titel.focus();
  await page.keyboard.press("Enter");
  // Das Raster der Monatsauswahl: der gezeigte Monat gewählt und im Fokus, das Jahr mit Pfeilen
  const monate = kalender.getByRole("group", { name: "Monat und Jahr wählen" });
  await expect(monate.getByRole("button", { name: "Juni 2026", exact: true })).toBeFocused();
  await expect(monate.getByRole("button", { name: "Juni 2026", exact: true })).toHaveAttribute("aria-pressed", "true");
  // Esc führt zurück zu den Tagen, nicht aus dem Kalender
  await page.keyboard.press("Escape");
  await expect(kalender).toBeVisible();
  await expect(titel).toBeFocused();
  await page.keyboard.press("Enter");
  await monate.getByRole("button", { name: "Vorheriges Jahr" }).click();
  await monate.getByRole("button", { name: "März 2025", exact: true }).click();
  await expect(kalender.getByRole("button", { name: "Samstag, 15. März 2025" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(kalender).toBeHidden();
  await expect(feld).toHaveValue("15.03.2025");

  // Am Handy im Blatt, mit derselben Bedienung
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator(".datumfeld", { has: feld }).getByRole("button", { name: "Kalender öffnen" }).click();
  const blatt = page.getByRole("dialog", { name: "Rechnungsdatum wählen" });
  await blatt.getByRole("button", { name: "März 2025, Monat und Jahr wählen" }).click();
  await blatt.getByRole("button", { name: "Nächstes Jahr" }).click();
  await blatt.getByRole("button", { name: "Januar 2026", exact: true }).click();
  await blatt.getByRole("button", { name: "Donnerstag, 15. Januar 2026" }).click();
  await expect(blatt).toBeHidden();
  await expect(feld).toHaveValue("15.01.2026");
});

test("Enter im Feld mit einem Text, der kein Datum ist, übernimmt nicht das Datum davor", async ({ page }) => {
  await gehe(page, "/belege?von=2026-11-03&bis=2026-12-24");
  await page.getByRole("button", { name: /bis/ }).click();
  const von = page.getByLabel("Von", { exact: true });
  await von.fill("31.04.2026");
  // Ohne das Feld zu verlassen: Enter schickt das Formular ab
  await von.press("Enter");
  await expect(page.getByRole("dialog", { name: "Zeitraum wählen" })).toBeVisible();
  await expect(von).toBeFocused();
  await expect(von).toHaveValue("31.04.2026");
  await expect(von).toHaveAttribute("aria-invalid", "true");
  await expect(von).toHaveAccessibleDescription(/^Den 31\.04\.2026 gibt es nicht, der April hat 30 Tage\.$/);
});

test("Enter im Feld eines Formulars mit Prüfung beim Absenden zeigt den Fehler am Datum", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  const feld = page.getByLabel("Rechnungsdatum");
  await feld.fill("31.04.2026");
  await feld.press("Enter");
  // Das Datum steht vor den Positionen: Es ist das erste Feld mit Fehler und bekommt den Fokus
  await expect(feld).toBeFocused();
  await expect(feld).toHaveAttribute("aria-invalid", "true");
  await expect(feld).toHaveAccessibleDescription(/^Den 31\.04\.2026 gibt es nicht, der April hat 30 Tage\.$/);
  await expect(page).toHaveURL(/\/rechnungen\/neu$/);
});

test("Weiter in den Fragen zur Einrichtung hält bei einem Text an, der kein Datum ist", async ({ page }) => {
  await gehe(page, "/einrichtung");
  const kleinunternehmer = page.getByRole("group", { name: "Bist du Kleinunternehmer?" });
  await kleinunternehmer.getByRole("radio", { name: "Nein" }).check();
  const ab = page.getByLabel(/Warst du vorher Kleinunternehmer\? Regelbesteuerung ab/);
  await ab.fill("31.04.2026");
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByText("Schritt 1 von", { exact: false })).toBeVisible();
  await expect(ab).toBeFocused();
  await expect(ab).toHaveAttribute("aria-invalid", "true");
});

test("der Kalender behält den Fokus, wenn der Pfeil zum Monat an der Grenze gesperrt wird", async ({ page }) => {
  await gehe(page, "/buchungen/neu");
  const feld = page.getByLabel("Datum", { exact: true });
  await page.locator(".datumfeld", { has: feld }).getByRole("button", { name: "Kalender öffnen" }).click();
  const kalender = page.getByRole("dialog", { name: "Datum wählen" });
  await kalender.getByRole("button", { name: "Vorheriger Monat" }).press("Enter");
  // Zurück in den Monat von heute: Weiter geht es nicht (max heute), der Pfeil sperrt sich
  await kalender.getByRole("button", { name: "Nächster Monat" }).press("Enter");
  await expect(kalender.getByRole("button", { name: "Nächster Monat" })).toBeDisabled();
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(kalender).toBeHidden();
  await expect(feld).toBeFocused();
});

test("im Raster der Monate führt das Jahr zum Raster der Jahre", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  const feld = page.getByLabel("Rechnungsdatum");
  await feld.fill("15.06.2026");
  await page.locator(".datumfeld", { has: feld }).getByRole("button", { name: "Kalender öffnen" }).click();
  const kalender = page.getByRole("dialog", { name: "Rechnungsdatum wählen" });
  await kalender.getByRole("button", { name: "Juni 2026, Monat und Jahr wählen" }).click();
  const jahr = kalender.getByRole("button", { name: "2026, Jahr wählen" });
  await jahr.focus();
  await page.keyboard.press("Enter");
  // Zwölf Jahre, das gezeigte gewählt und im Fokus; Esc führt zurück zum Jahr in den Monaten
  const jahre = kalender.getByRole("group", { name: "Jahr wählen" });
  await expect(jahre.getByRole("button", { name: "2026", exact: true })).toBeFocused();
  await expect(jahre.getByRole("button", { name: "2026", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(jahre.getByRole("button", { name: /^\d{4}$/ })).toHaveCount(12);
  await page.keyboard.press("Escape");
  await expect(kalender).toBeVisible();
  await expect(jahr).toBeFocused();

  // Zum Geburtsjahr mit wenigen Klicks: zwölf Jahre je Pfeil
  await jahr.click();
  await jahre.getByRole("button", { name: "Vorherige Jahre" }).click();
  await jahre.getByRole("button", { name: "Vorherige Jahre" }).click();
  await jahre.getByRole("button", { name: "1995", exact: true }).click();
  await expect(kalender.getByRole("button", { name: "1995, Jahr wählen" })).toBeFocused();
  await kalender.getByRole("button", { name: "März 1995", exact: true }).click();
  await expect(kalender.getByRole("button", { name: "Mittwoch, 15. März 1995" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(feld).toHaveValue("15.03.1995");
});

test("mit Touch sind Tage und Pfeile im Kalender 44px groß, auch über 640px Breite", async ({ browser }) => {
  const context = await browser.newContext({ storageState: SESSION, hasTouch: true, viewport: { width: 820, height: 1180 } });
  const page = await context.newPage();
  await gehe(page, "/rechnungen/neu");
  const feld = page.getByLabel("Rechnungsdatum");
  await feld.fill("15.06.2026");
  await page.locator(".datumfeld", { has: feld }).getByRole("button", { name: "Kalender öffnen" }).click();
  // Über 640px ein Popover, kein Blatt
  const kalender = page.locator(".datumfeld-popup");
  const kleinste = async (namen: RegExp) => {
    const boxen = await Promise.all((await kalender.getByRole("button", { name: namen }).all()).map((knopf) => knopf.boundingBox()));
    return Math.min(...boxen.map((box) => Math.min(box?.width ?? 0, box?.height ?? 0)));
  };
  expect(await kleinste(/^(Vorheriger|Nächster) Monat$/)).toBeGreaterThanOrEqual(44);
  expect(await kleinste(/Juni 2026, Monat und Jahr wählen/)).toBeGreaterThanOrEqual(44);
  expect(await kleinste(/^\w+, \d+\. Juni 2026$/)).toBeGreaterThanOrEqual(44);
  await kalender.getByRole("button", { name: /Monat und Jahr wählen/ }).click();
  expect(await kleinste(/^(Vorheriges|Nächstes) Jahr$|^2026, Jahr wählen$/)).toBeGreaterThanOrEqual(44);
  await kalender.getByRole("button", { name: "2026, Jahr wählen" }).click();
  expect(await kleinste(/^(Vorherige|Nächste) Jahre$|^\d{4}$/)).toBeGreaterThanOrEqual(44);
  await context.close();
});

test("ein Tag, den es nicht gibt, nennt den Grund, und das Feld trägt einen roten Rahmen", async ({ page }) => {
  await gehe(page, "/rechnungen/neu");
  const feld = page.getByLabel("Rechnungsdatum");
  const rahmen = () => feld.evaluate((el) => getComputedStyle(el).borderTopColor);
  const rot = await feld.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--danger-ink)";
    el.parentElement?.append(probe);
    const farbe = getComputedStyle(probe).color;
    probe.remove();
    return farbe;
  });
  expect(await rahmen()).not.toBe(rot);
  await feld.fill("29.02.2026");
  await feld.press("Tab");
  await expect(feld).toHaveAccessibleDescription("Den 29.02.2026 gibt es nicht, der Februar 2026 hat 28 Tage.");
  // Der Rahmen wechselt mit einem Übergang (--fade): warten, bis er steht
  await expect.poll(rahmen).toBe(rot);
  await feld.fill("28.02.2026");
  await expect(feld).not.toHaveAttribute("aria-invalid", "true");
  await expect.poll(rahmen).not.toBe(rot);
});
