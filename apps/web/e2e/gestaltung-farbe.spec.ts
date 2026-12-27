import { testStylesheet } from "./test-stylesheet.ts";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { pickOption } from "./pick-option.ts";
import { HANDY, ziehen } from "./kopfzeile.ts";
import { serverAnhalten } from "./bank-panel.ts";
import { fokusAuf, warteAufHydrierung, weiterIn } from "./warten.ts";
import { bezeichnungFeld } from "./positionen.ts";
import {
  WCAG,
  SCHMAL,
  BREIT,
  editor,
  einstellungen,
  vorschauKnopf,
  seitenansicht,
  dialog,
  panel,
  blatt,
  svg,
  brand,
  gesetzt,
  ruhigesBlatt,
  gestaltungOeffnen,
  einstellungenNav,
  bereichHinUndZurueck,
  gestaltungEinrichten,
  aktionenEinzeln,
  amUnterenRandDruecken,
  aufrufScheitert,
  meldungMitNeuenDaten,
  neueDatenSpaeter,
} from "./gestaltung.ts";

/**
 * Gestaltung der Belege (#113), Farbe, Logo, Schalter und die Spalte Gestaltung in Editor und Einstellungen. Eigener Durchlauf mit eigener Firma (e2e/gestaltung.ts).
 */

gestaltungEinrichten();

test("Die Knöpfe der angehefteten Vorschau stehen rechts, auch wenn sie in die zweite Zeile rutschen", async ({ browser }) => {
  const page = await editor(browser, SCHMAL, "angeheftet");
  const kopf = await page.locator(".preview-pane-head").boundingBox();
  const knoepfe = await page.locator(".preview-pane-actions").boundingBox();
  expect(knoepfe!.x + knoepfe!.width).toBeCloseTo(kopf!.x + kopf!.width, 0);
  await page.context().close();
});

test("Die Spalte Gestaltung zeigt Änderungen sofort und verwirft sie", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const vorher = await brand(page);

  await panel(page).getByRole("button", { name: "Blau" }).click();
  await expect.poll(() => brand(page)).toBe("#1D4E89");
  await expect(panel(page).getByRole("button", { name: "Gestaltung speichern" })).toBeEnabled();

  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await expect.poll(() => brand(page)).toBe(vorher);
  await expect(panel(page).getByRole("button", { name: "Gestaltung speichern" })).toBeDisabled();
  await page.context().close();
});

test("Die Farbkreise stehen nebeneinander, auch mit den Stilen der Auswertungen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await testStylesheet(page, readFileSync("src/styles/auswertungen.css", "utf8"));
  await gestaltungOeffnen(page);
  const blau = await panel(page).getByRole("button", { name: "Blau" }).boundingBox();
  const gruen = await panel(page).getByRole("button", { name: "Grün" }).boundingBox();
  expect(blau!.width).toBeGreaterThan(40);
  expect(blau!.x).toBeGreaterThanOrEqual(gruen!.x + gruen!.width);
  // Sieben Punkte in einer Zeile: Der Regenbogen rutscht nicht um, Schwarz am Ende auch nicht
  const schwarz = await panel(page).getByRole("button", { name: "Schwarz" }).boundingBox();
  expect(schwarz!.y).toBeCloseTo(gruen!.y, 0);
  const regenbogen = await panel(page).getByLabel("Eigene Farbe wählen").boundingBox();
  expect(regenbogen!.y).toBeCloseTo(gruen!.y, 0);
  await page.context().close();
});

test("Der Regenbogen-Punkt setzt eine eigene Farbe und zeigt sie an", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  await panel(page).getByLabel("Eigene Farbe wählen").fill("#123456");
  await expect.poll(() => brand(page)).toBe("#123456");
  // Die eigene Farbe steht im Feld Hex-Wert, der Regenbogen-Punkt ist gewählt (#1674)
  await expect(panel(page).getByLabel("Hex-Wert")).toHaveValue("#123456");
  await expect(panel(page).locator(".color-swatch-custom")).toHaveAttribute("data-active", "true");
  await panel(page).getByRole("button", { name: "Grün" }).click();
  await expect(panel(page).getByLabel("Hex-Wert")).toHaveValue("#1F6F5C");
  await expect(panel(page).locator(".color-swatch-custom")).not.toHaveAttribute("data-active");
  await page.context().close();
});

test("Schwarz und ein getippter Hex-Wert setzen die Farbe, ein halber Wert noch nicht (#1674)", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  // Mit Schwarz hat das Blatt keine Farbe mehr: Auch die kräftigste ist ein neutrales Grau (R = G = B)
  const neutral = async () => {
    const hex = await brand(page);
    return hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7);
  };
  await panel(page).getByRole("button", { name: "Schwarz" }).click();
  await expect.poll(neutral).toBe(true);
  await expect(panel(page).getByLabel("Hex-Wert")).toHaveValue("#000000");

  const hex = panel(page).getByLabel("Hex-Wert");
  await hex.fill("1d4e");
  await expect(hex).toHaveAttribute("aria-invalid", "true");
  await expect.poll(neutral).toBe(true);
  await hex.fill("1d4e89");
  await expect.poll(() => brand(page)).toBe("#1D4E89");
  await expect(panel(page).getByRole("button", { name: "Blau" })).toHaveAttribute("aria-pressed", "true");

  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await page.context().close();
});

test("Das Logo lässt sich im Panel hochladen und entfernen, das Formular bleibt", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await bezeichnungFeld(page, 1).fill("Eingabe bleibt");
  await gestaltungOeffnen(page);
  await panel(page).getByLabel("Logodatei").setInputFiles("public/icon-192.png");
  await expect(panel(page).getByRole("status")).toContainText("Logo gespeichert");
  await expect.poll(() => svg(page)).toContain("<image");
  // Die Rückfrage liegt über der Vorschau: Esc schließt nur sie, Logo und Vorschau bleiben
  await panel(page).getByRole("button", { name: "Entfernen" }).click();
  await expect(page.getByRole("dialog", { name: "Logo entfernen?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Logo entfernen?" })).toHaveCount(0);
  await expect(panel(page).getByRole("img", { name: "Aktuelles Logo" })).toBeVisible();
  await panel(page).getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Logo entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect.poll(() => svg(page)).not.toContain("<image");
  await dialog(page).getByRole("button", { name: "Schließen" }).click();
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Eingabe bleibt");
  await page.context().close();
});

test("Schalter wirken auf das Blatt", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const mitMarken = await ruhigesBlatt(page);
  await panel(page).getByLabel("Falz- und Lochmarken").uncheck();
  await expect.poll(() => gesetzt(page)).not.toBe(mitMarken);
  await page.context().close();
});

test("Der Schalter Artikelnummer nimmt die Spalte vom Blatt", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await bezeichnungFeld(page, 1).fill("Dichtungssatz");
  await page.getByLabel("Menge Position 1").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("12,50");
  await page.getByLabel("Artikelnummer Position 1").fill("ET-1042");
  await gestaltungOeffnen(page);
  const positionen = blatt(page).locator('[data-teil="positionen"]');
  await expect(positionen).toContainText("ET-1042");
  await panel(page).getByLabel("Artikelnummer").uncheck();
  await expect(positionen).not.toContainText("ET-1042");
  await page.context().close();
});

test("Die Spalte USt entfällt nur bei einem einzigen Steuersatz, sonst sagt das Panel warum", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await bezeichnungFeld(page, 1).fill("Beratung");
  await page.getByLabel("Menge Position 1").fill("2");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("10,00");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Fachbuch");
  await page.getByLabel("Menge Position 2").fill("1");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/).fill("39,00");
  await pickOption(page.getByLabel("Steuersatz Position 2", { exact: true }), "7 %");
  await gestaltungOeffnen(page);
  const positionen = blatt(page).locator('[data-teil="positionen"]');
  await panel(page).getByLabel("Spalte USt je Position").uncheck();
  await expect(positionen).toContainText("7 %");
  await expect(panel(page).getByRole("status")).toContainText("mehrere Steuersätze");
  await page.context().close();
});

test("Schließen verwirft ungespeicherte Änderungen, die Vorschau zeigt wieder das, was das PDF zeigt", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const vorher = await brand(page);
  await panel(page).getByRole("button", { name: "Rot" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await vorschauKnopf(page).click();
  await expect.poll(() => brand(page)).toBe(vorher);
  await page.context().close();
});

test("Speichern gilt nach dem Neuladen und lässt das Formular stehen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await bezeichnungFeld(page, 1).fill("Eingabe bleibt");
  await gestaltungOeffnen(page);
  const vorher = await brand(page);

  await panel(page).getByRole("button", { name: "Violett" }).click();
  await panel(page).getByRole("button", { name: "Gestaltung speichern" }).click();
  await expect(panel(page).getByRole("status")).toContainText("Gespeichert");
  await dialog(page).getByRole("button", { name: "Schließen" }).click();
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Eingabe bleibt");

  await page.reload();
  await warteAufHydrierung(page);
  await gestaltungOeffnen(page);
  await expect.poll(() => brand(page)).toBe("#6B3FA0");

  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const akzent = page.getByRole("form", { name: "Akzentfarbe" });
  await akzent.getByLabel("Hex-Wert").fill(vorher.toUpperCase());
  await akzent.getByRole("button", { name: "Übernehmen" }).click();
  await expect(akzent.getByRole("status")).toContainText("Akzentfarbe gespeichert.");
  await page.context().close();
});

test("Änderungen, die während des Speicherns entstehen, bleiben als ungespeichert stehen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const vorher = await brand(page);
  let weiter = () => {};
  const gehalten = new Promise<void>((resolve) => {
    weiter = resolve;
  });
  await page.route("**/_serverFn/**", async (route) => {
    await gehalten;
    await route.continue();
  });

  await panel(page).getByRole("button", { name: "Violett" }).click();
  await panel(page).getByRole("button", { name: "Gestaltung speichern" }).click();
  await panel(page).getByRole("button", { name: "Blau" }).click();
  weiter();
  await expect(panel(page).getByRole("status")).toContainText("Gespeichert");

  await expect.poll(() => brand(page)).toBe("#1D4E89");
  await expect(panel(page).getByRole("button", { name: "Gestaltung speichern" })).toBeEnabled();

  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const akzent = page.getByRole("form", { name: "Akzentfarbe" });
  await akzent.getByLabel("Hex-Wert").fill(vorher.toUpperCase());
  await akzent.getByRole("button", { name: "Übernehmen" }).click();
  await expect(akzent.getByRole("status")).toContainText("Akzentfarbe gespeichert.");
  await page.context().close();
});

test("Das Zahnrad der angehefteten Vorschau öffnet die Überblendung mit der Spalte", async ({ browser }) => {
  const page = await editor(browser, BREIT, "angeheftet");
  await seitenansicht(page).getByRole("button", { name: "Gestaltung" }).click();
  await expect(panel(page)).toBeVisible();
  await page.context().close();
});

test("Am Handy ist die Gestaltung eine runde Karte mit Griff, wegziehen schließt nur sie", async ({ browser }) => {
  const page = await editor(browser, HANDY);
  await gestaltungOeffnen(page);
  const karte = dialog(page).locator(".design-sheet");
  const griff = karte.locator(".sheet-grip");
  await expect(griff).toBeVisible();
  expect(await karte.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("16px");
  await expect(dialog(page).locator(":scope > .sheet-grip")).toBeHidden();

  const oben = (await karte.boundingBox())!.y;
  await ziehen(page, griff, 30);
  expect(Math.round((await karte.boundingBox())!.y)).toBe(Math.round(oben) + 30);
  await page.mouse.up();
  expect(Math.round((await karte.boundingBox())!.y)).toBe(Math.round(oben));

  await ziehen(page, griff, 120);
  await page.mouse.up();
  await expect(panel(page)).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Gestaltung" })).toHaveAttribute("aria-pressed", "false");
  await page.context().close();
});

test("Am Handy stehen Blatt und Gestaltung untereinander, ohne seitliches Scrollen", async ({ browser }) => {
  const page = await editor(browser, HANDY);
  await gestaltungOeffnen(page);
  const breite = await page.evaluate(() => document.querySelector("dialog")!.scrollWidth - document.querySelector("dialog")!.clientWidth);
  expect(breite).toBe(0);
  await page.context().close();
});

test("Spalte Gestaltung am Desktop: ohne Griff, Logo-Größe mit sichtbarer Beschriftung im Namen, ohne Befund von axe", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  await expect(dialog(page).locator(".design-sheet .sheet-grip")).toBeHidden();
  // WCAG 2.5.3: Der zugängliche Name enthält die sichtbare Beschriftung
  const gruppe = panel(page).getByRole("group", { name: "Größe des Logos" });
  for (const sichtbar of ["S", "M", "L"]) await expect(gruppe.getByRole("button", { name: sichtbar, exact: true })).toHaveCount(1);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.context().close();
});

test("Eine gespeicherte Logo-Größe steht nach dem Wechsel des Bereichs noch da", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Logo und Blatt" });
  const groesse = karte.getByRole("group", { name: "Größe des Logos" });
  await groesse.getByRole("button", { name: "L", exact: true }).click();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");
  await bereichHinUndZurueck(page);
  try {
    await expect(groesse.getByRole("button", { name: "L", exact: true })).toHaveAttribute("aria-pressed", "true");
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await groesse.getByRole("button", { name: "M", exact: true }).click();
    await karte.getByRole("button", { name: "Speichern" }).click();
    await expect(karte.getByRole("status").last()).toContainText("Gespeichert");
    await page.context().close();
  }
});

test("Das Logo lässt sich mittig setzen, die Wahl bleibt nach dem Speichern", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Logo und Blatt" });
  const stelle = karte.getByRole("group", { name: "Stelle des Logos" });
  await expect(stelle.getByRole("button")).toHaveText(["Links", "Mitte", "Rechts"]);
  await stelle.getByRole("button", { name: "Mitte", exact: true }).click();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");
  await bereichHinUndZurueck(page);
  try {
    await expect(stelle.getByRole("button", { name: "Mitte", exact: true })).toHaveAttribute("aria-pressed", "true");
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await stelle.getByRole("button", { name: "Rechts", exact: true }).click();
    await karte.getByRole("button", { name: "Speichern" }).click();
    await expect(karte.getByRole("status").last()).toContainText("Gespeichert");
    await page.context().close();
  }
});

test("Logo und Blatt, Akzentfarbe: Nach jeder Aktion bleibt der Fokus auf dem Element oder geht auf die Meldung (#4246)", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Logo und Blatt" });
  const farbe = page.getByRole("form", { name: "Akzentfarbe" });
  const speichern = karte.getByRole("button", { name: "Speichern" });
  const gespeichert = karte.getByRole("status").filter({ hasText: "Gespeichert. Gilt" });
  const zuruecksetzen = farbe.getByRole("button", { name: "Auf Standard zurücksetzen" });
  const uebernommen = farbe.getByRole("status").filter({ hasText: "Akzentfarbe gespeichert." });
  await karte.getByLabel("GiroCode").click();
  await aufrufScheitert(page);
  await speichern.press("Enter");
  await expect(karte.getByRole("alert")).toBeVisible();
  await fokusAuf(page, speichern);
  // Gespeichert ist „Speichern“ gesperrt, weil nichts mehr zu speichern ist
  await speichern.press("Enter");
  await fokusAuf(page, gespeichert);

  // Wer während des Speicherns woanders weiterarbeitet, bleibt dort
  await karte.getByLabel("GiroCode").click();
  const server = await serverAnhalten(page);
  server.anhalten();
  await speichern.press("Enter");
  await server.wartet();
  const hex = farbe.getByLabel("Hex-Wert");
  await weiterIn(page, hex);
  await server.freigeben();
  await expect(gespeichert).toBeVisible();
  await fokusAuf(page, hex);

  await hex.fill("#123456");
  await farbe.getByRole("button", { name: "Übernehmen" }).press("Enter");
  await expect(uebernommen).toBeVisible();
  await fokusAuf(page, farbe.getByRole("button", { name: "Übernehmen" }));
  await zuruecksetzen.press("Enter");
  await expect(zuruecksetzen).toHaveCount(0);
  await fokusAuf(page, uebernommen);
  const vomLayout = farbe.getByLabel("Farbe des Layouts");
  const vorher = await vomLayout.isChecked();
  await neueDatenSpaeter(page);
  for (const an of [!vorher, vorher]) {
    await vomLayout.press("Space");
    await expect(farbe.getByRole("status").filter({ hasText: `Gespeichert. ${an ? "Jedes Layout" : "Alle Layouts"}` })).toBeVisible();
    // Schon mit der Meldung: Sonst schickte ein zweiter Druck gleich danach denselben Wert noch einmal
    expect(await vomLayout.isChecked()).toBe(an);
    await fokusAuf(page, vomLayout);
  }
  await page.context().close();
});

test("Logo und Blatt: Fokus und Meldung bleiben im Bild, auch wenn die neuen Daten später kommen (#4246)", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Logo und Blatt" });
  const meldung = (text: string) => karte.getByRole("status").filter({ hasText: text });
  await neueDatenSpaeter(page);
  await karte.getByLabel("GiroCode").click();
  await meldungMitNeuenDaten(page, meldung("Gespeichert. Gilt"), () => amUnterenRandDruecken(karte.getByRole("button", { name: "Speichern" })));
  await fokusAuf(page, meldung("Gespeichert. Gilt"));

  const [auswahl] = await Promise.all([page.waitForEvent("filechooser"), amUnterenRandDruecken(karte.getByRole("button", { name: "Logo hochladen" }))]);
  await meldungMitNeuenDaten(page, meldung("Logo gespeichert."), () => auswahl.setFiles("public/icon-192.png"));
  await fokusAuf(page, karte.getByRole("button", { name: "Anderes Logo wählen" }));
  await amUnterenRandDruecken(karte.getByRole("button", { name: "Entfernen" }));
  const bestaetigen = page.getByRole("dialog", { name: "Logo entfernen?" }).getByRole("button", { name: "Entfernen" });
  await meldungMitNeuenDaten(page, meldung("Logo entfernt."), () => bestaetigen.press("Enter"));
  await fokusAuf(page, meldung("Logo entfernt."));
  await page.context().close();
});

test("Wer schon in der nächsten Karte speichert, behält dort den Fokus (#4246)", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Logo und Blatt" });
  const farbe = page.getByRole("form", { name: "Akzentfarbe" });
  const fusszeile = page.getByRole("region", { name: "Fußzeile" }).getByRole("button", { name: "Fußzeile speichern" });
  const naechste = await aktionenEinzeln(page);
  await karte.getByLabel("GiroCode").click();
  await farbe.getByLabel("Hex-Wert").fill("#123456");
  // Die erste Aktion gäbe den Fokus der Meldung, die zweite ihrem Knopf; „Fußzeile speichern“ ist da gesperrt und hat ihn verloren
  const zuerst = [
    { knopf: karte.getByRole("button", { name: "Speichern" }), fertig: karte.getByRole("status").filter({ hasText: "Gespeichert. Gilt" }) },
    { knopf: farbe.getByRole("button", { name: "Übernehmen" }), fertig: farbe.getByRole("status").filter({ hasText: "Akzentfarbe gespeichert." }) },
  ];
  for (const { knopf, fertig } of zuerst) {
    await knopf.press("Enter");
    const erste = await naechste();
    await fusszeile.press("Enter");
    const zweite = await naechste();
    await erste.continue();
    await expect(fertig).toBeVisible();
    await zweite.continue();
    await expect(fusszeile).toBeEnabled();
    await fokusAuf(page, fusszeile);
  }
  await page.context().close();
});

test("Ein hochgeladenes Logo steht nach dem Wechsel des Bereichs noch da", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Logo und Blatt" });
  const entfernen = karte.getByRole("button", { name: "Entfernen" });
  if (await entfernen.isVisible()) {
    await entfernen.click();
    await page.getByRole("dialog", { name: "Logo entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
    await expect(karte.getByText("Noch kein Logo.")).toBeVisible();
    await page.reload();
    await warteAufHydrierung(page);
  }
  await karte.getByLabel("Logodatei").setInputFiles("public/icon-192.png");
  await expect(karte.getByRole("img", { name: "Aktuelles Logo" })).toBeVisible();
  await bereichHinUndZurueck(page);
  await expect(karte.getByRole("img", { name: "Aktuelles Logo" })).toBeVisible();
  await page.context().close();
});

test("Die Vorschau im Editor zeigt die in den Einstellungen gespeicherte Farbe, auch nach Zurück im Browser", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.getByRole("link", { name: "Einstellungen" }).first().click();
  await einstellungenNav(page)
    .getByRole("link", { name: /^Beleggestaltung/ })
    .click();
  const akzent = page.getByRole("form", { name: "Akzentfarbe" });
  const vorher = await akzent.getByLabel("Hex-Wert").inputValue();
  await akzent.getByLabel("Hex-Wert").fill("#123456");
  await akzent.getByRole("button", { name: "Übernehmen" }).click();
  await expect(akzent.getByRole("status")).toContainText("Akzentfarbe gespeichert.");
  try {
    await page.goBack();
    await page.goBack();
    await warteAufHydrierung(page);
    await gestaltungOeffnen(page);
    await expect.poll(() => brand(page)).toBe("#123456");
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await akzent.getByLabel("Hex-Wert").fill(vorher);
    await akzent.getByRole("button", { name: "Übernehmen" }).click();
    await expect(akzent.getByRole("status")).toContainText("Akzentfarbe gespeichert.");
    await page.context().close();
  }
});
