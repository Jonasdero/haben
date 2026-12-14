import { testStylesheet } from "./test-stylesheet.ts";
import { vorschauBilderMerken, vorschauSvg } from "./vorschau-svg.ts";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { optionList, pickOption } from "./pick-option.ts";
import { SESSION } from "./daten.ts";

import { HANDY, ziehen } from "./kopfzeile.ts";
import { abgearbeitet, gehe, mitServerAufrufen, serverAufrufe, warteAufHydrierung } from "./warten.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { belegTextFeld } from "./editor-abschnitte.ts";

/**
 * Gestaltung der Belege (#113): Zahnrad in der Vorschau, Spalte neben dem Blatt, Speichern für alle künftigen Belege.
 * Mit der Sitzung aus app.spec.ts (Projekt „mit-daten“). Die Tests setzen die Gestaltung am Ende zurück.
 */

// Alle Tests ändern dasselbe Standardprofil und dasselbe Logo; nebeneinander überschrieben sie sich gegenseitig
test.describe.configure({ mode: "default" });

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SCHMAL = { width: 1400, height: 800 };
const BREIT = { width: 1920, height: 1080 };

/** Platzhalter über den Knopf am Feld einer Spalte einsetzen: Gruppe, dann Platzhalter (DESIGN.md: Platzhalter am Feld) */
async function platzhalter(karte: Locator, spalte: number, gruppe: string, name: string): Promise<void> {
  await karte.getByRole("button", { name: `Platzhalter für Spalte ${spalte}` }).click();
  await karte.getByRole("menuitem", { name: new RegExp(`^${gruppe}`) }).click();
  await karte.getByRole("menuitem", { name: new RegExp(`^\\{${name}\\}`) }).click();
}

async function editor(
  browser: Browser,
  viewport: { width: number; height: number },
  mode: "angeheftet" | "ueberblendung" = "ueberblendung",
  theme: "hell" | "dunkel" = "hell",
): Promise<Page> {
  const state = JSON.parse(readFileSync(SESSION, "utf8")) as {
    cookies: [];
    origins: { origin: string; localStorage: { name: string; value: string }[] }[];
  };
  const origins = state.origins.map((o) => ({
    ...o,
    localStorage: [
      ...o.localStorage.filter((item) => item.name !== "haben-vorschau" && item.name !== "haben-modus"),
      { name: "haben-vorschau", value: mode },
      { name: "haben-modus", value: theme },
    ],
  }));
  const page = await (await browser.newContext({ viewport, storageState: { ...state, origins } })).newPage();
  await vorschauBilderMerken(page);
  await page.goto("/rechnungen/neu");
  await warteAufHydrierung(page);
  return page;
}

const head = (p: Page) => p.locator(".main > .page-head");
const vorschauKnopf = (p: Page) => head(p).getByRole("button", { name: "Vorschau", exact: true });
const seitenansicht = (p: Page) => p.getByRole("region", { name: "Vorschau", exact: true });
const dialog = (p: Page) => p.getByRole("dialog", { name: "Vorschau" });
const panel = (p: Page) => dialog(p).getByRole("complementary", { name: "Gestaltung" });
const blatt = (p: Page) => dialog(p).getByLabel("Vorschau der Rechnung");
/** Das gesetzte SVG des Blatts; was nur als Bild existiert, lässt sich daran prüfen */
const svg = (p: Page) => vorschauSvg(blatt(p).locator(".sheet-page img").first());
/** Akzentfarbe des Blatts: die kräftigste Farbe darin, die Grautöne sind aus ihr abgeleitet und blasser */
const brand = async (p: Page) => {
  const farben = [...new Set([...(await svg(p)).matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{6})"/g)].map((m) => m[1]!))];
  const kraft = (hex: string) => {
    const teile = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return Math.max(...teile) - Math.min(...teile);
  };
  return farben.sort((a, b) => kraft(b) - kraft(a))[0]!.toUpperCase();
};
/** Ohne Glyphen und data-tid: Der warme Render-Prozess führt Glyphen mit, die Kennungen vergibt Typst nicht stabil */
const gesetzt = async (p: Page) => (await svg(p)).replace(/<defs class="glyph">[\s\S]*?<\/defs>/, "").replace(/ data-tid="[^"]*"/g, "");
/** Nach dem ersten Bild kann das Formular noch nachziehen; verglichen wird erst, wenn das Blatt zur Ruhe gekommen ist */
async function ruhigesBlatt(p: Page): Promise<string> {
  await expect(blatt(p).locator(".sheet-page img").first()).toBeVisible();
  let davor = "";
  await expect
    .poll(
      async () => {
        const jetzt = await gesetzt(p);
        const ruhig = jetzt === davor;
        davor = jetzt;
        return ruhig;
      },
      { intervals: [800] },
    )
    .toBe(true);
  return davor;
}
const fuss = (p: Page) => blatt(p).locator('[data-teil="fuss"]');
/** Die Auswahl „Schrift“ in der Spalte Gestaltung */
const fontSelect = (p: Page) => panel(p).getByRole("combobox", { name: "Schrift" });

/** Eine Schrift wählen; die Liste bleibt danach offen (zum Weiterprobieren), Esc schließt sie */
async function pickFont(p: Page, name: string): Promise<void> {
  await fontSelect(p).click();
  await (await optionList(fontSelect(p))).getByRole("option", { name, exact: true }).click();
  await expect(fontSelect(p)).toHaveText(name);
  await expect(fontSelect(p)).toHaveAttribute("aria-expanded", "true");
  await fontSelect(p).press("Escape");
}

async function gestaltungOeffnen(p: Page): Promise<void> {
  if ((p.viewportSize()?.width ?? 1280) <= 860) {
    await p.locator(".main > .action-bar").getByRole("button", { name: "Vorschau", exact: true }).click();
  } else {
    await vorschauKnopf(p).click();
  }
  // Erst klicken, wenn die Leiste steht: Fährt der Knopf zwischen Drücken und Loslassen unter der Maus weg, landet der Klick
  // auf der Leiste statt auf ihm
  await dialog(p).evaluate((leiste) => Promise.all(leiste.getAnimations().map((animation) => animation.finished)));
  await dialog(p).getByRole("button", { name: "Gestaltung" }).click();
  await expect(panel(p)).toBeVisible();
}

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

test("Am Desktop hat die Spalte Gestaltung keinen Griff", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  await expect(panel(page)).toBeVisible();
  await expect(dialog(page).locator(".design-sheet .sheet-grip")).toBeHidden();
  await page.context().close();
});

test("Am Handy stehen Blatt und Gestaltung untereinander, ohne seitliches Scrollen", async ({ browser }) => {
  const page = await editor(browser, HANDY);
  await gestaltungOeffnen(page);
  const breite = await page.evaluate(() => document.querySelector("dialog")!.scrollWidth - document.querySelector("dialog")!.clientWidth);
  expect(breite).toBe(0);
  await page.context().close();
});

test("Spalte Gestaltung ohne Befund von axe", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.context().close();
});

const einstellungenNav = (p: Page) => p.getByRole("navigation", { name: "Bereiche der Einstellungen" });

async function bereichHinUndZurueck(page: Page): Promise<void> {
  await einstellungenNav(page)
    .getByRole("link", { name: /^Rechnungen/ })
    .click();
  await expect(page.getByRole("form", { name: "Nummernformat" })).toBeVisible();
  await einstellungenNav(page)
    .getByRole("link", { name: /^Beleggestaltung/ })
    .click();
  await expect(page.getByRole("region", { name: "Logo und Blatt" })).toBeVisible();
}

test("Eine gespeicherte Logo-Größe steht nach dem Wechsel des Bereichs noch da", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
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
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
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

test("Ein hochgeladenes Logo steht nach dem Wechsel des Bereichs noch da", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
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

test("Die Knöpfe der Logo-Größe tragen ihre sichtbare Beschriftung im zugänglichen Namen (WCAG 2.5.3)", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const gruppe = panel(page).getByRole("group", { name: "Größe des Logos" });
  for (const sichtbar of ["S", "M", "L"]) await expect(gruppe.getByRole("button", { name: sichtbar, exact: true })).toHaveCount(1);
  await page.context().close();
});

// Jede Segmented-Gruppe hat ihren Namen sichtbar darüber, nicht nur im aria-label (DESIGN.md, #2111)
test("Größe, Stelle und Seiten mit Briefpapier stehen sichtbar über ihren Knöpfen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const logo = page.getByRole("region", { name: "Logo und Blatt" });
  const brief = page.getByRole("region", { name: "Briefpapier" });
  for (const [karte, name, knoepfe] of [
    [logo, "Größe", "Größe des Logos"],
    [logo, "Stelle", "Stelle des Logos"],
    [brief, "Seiten mit Briefpapier", "Seiten mit Briefpapier"],
  ] as const) {
    await expect(karte.getByRole("group", { name, exact: true }).first()).toBeVisible();
    const legende = karte.locator("fieldset.field > legend").getByText(name, { exact: true });
    await expect(legende).toBeVisible();
    const feld = legende.locator("..");
    // Der Name steht über der ersten Taste der Gruppe
    const unterkante = (await legende.boundingBox())!;
    const taste = (await feld.getByRole("group", { name: knoepfe }).getByRole("button").first().boundingBox())!;
    expect(unterkante.y + unterkante.height, name).toBeLessThanOrEqual(taste.y);
  }
  await page.context().close();
});

test("Eine gespeicherte Fußzeile steht nach dem Wechsel des Bereichs noch da", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByRole("button", { name: "4", exact: true }).click();
  await karte.getByLabel("Spalte 4", { exact: true }).fill("Sprechzeiten Mo bis Fr");
  await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  await bereichHinUndZurueck(page);
  try {
    await expect(karte.getByLabel("Eigene Fußzeile")).toBeChecked();
    await expect(karte.getByLabel("Spalte 4", { exact: true })).toHaveValue("Sprechzeiten Mo bis Fr");
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await karte.getByLabel("Eigene Fußzeile").uncheck();
    await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
    await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
    await page.context().close();
  }
});

test("Eigene Fußzeile: Platzhalter, Prüfung und Übernahme aufs Blatt", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  // Einzelunternehmen: keine Registerangaben, weder Einstellung noch Platzhalter (#1651)
  await expect(karte.getByRole("group", { name: "Stelle der Registerangaben" })).toHaveCount(0);
  await karte.getByRole("button", { name: "Platzhalter für Spalte 1" }).click();
  await expect(karte.getByRole("menuitem", { name: /^Anschrift und Kontakt/ })).toBeVisible();
  await expect(karte.getByRole("menuitem", { name: /^Registerangaben/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await karte.getByRole("button", { name: "4", exact: true }).click();

  await karte.getByLabel("Spalte 3", { exact: true }).fill("");
  await expect(karte.getByRole("alert")).toContainText("Steuernummer oder USt-IdNr.");
  await expect(karte.getByRole("button", { name: "Fußzeile speichern" })).toBeDisabled();
  await karte.getByLabel("Spalte 3", { exact: true }).fill("{steuernummer}");
  await expect(karte.getByRole("alert")).toHaveCount(0);

  await karte.getByLabel("Spalte 4", { exact: true }).fill("{fax}");
  await expect(karte.getByRole("alert")).toContainText("{fax}");
  await expect(karte.getByRole("button", { name: "Fußzeile speichern" })).toBeDisabled();

  await karte.getByLabel("Spalte 4", { exact: true }).fill("Sprechzeiten Mo bis Fr ");
  await platzhalter(karte, 4, "Anschrift und Kontakt", "email");
  await expect(karte.getByLabel("Spalte 4", { exact: true })).toHaveValue(/\{email\}/);
  await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");

  await page.goto("/rechnungen/neu");
  await warteAufHydrierung(page);
  await vorschauKnopf(page).click();
  await expect(fuss(page)).toContainText("Sprechzeiten Mo bis Fr");

  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  await karte.getByLabel("Eigene Fußzeile").uncheck();
  await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  await page.context().close();
});

test("Spalten der Fußzeile unten bündig, leere Zeilen bleiben in der Vorschau stehen (#2046)", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  const ausrichtung = karte.getByRole("group", { name: "Ausrichtung der Spalten" });
  // Gilt auch für die automatische Fußzeile, darum ohne eigene Spalten zu sehen
  await expect(ausrichtung.getByRole("button")).toHaveText(["Oben", "Unten"]);
  await expect(ausrichtung.getByRole("button", { name: "Oben", exact: true })).toHaveAttribute("aria-pressed", "true");
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByRole("button", { name: "3", exact: true }).click();
  await karte.getByLabel("Spalte 1", { exact: true }).fill("{firma}\n{strasse}\n{plz} {ort}\n{email}");
  await karte.getByLabel("Spalte 2", { exact: true }).fill("\nBankverbindung");
  await karte.getByLabel("Spalte 3", { exact: true }).fill("{steuernummer}");
  const spalten = karte.locator(".footer-preview .footer-columns > div");
  const zeile = (spalte: number, nr: number) => spalten.nth(spalte).locator(":scope > div").nth(nr);
  const box = async (spalte: number, nr: number) => (await zeile(spalte, nr).boundingBox())!;
  // Die leere erste Zeile hält ihre Höhe: „Bankverbindung“ steht auf der zweiten Zeile
  expect(Math.abs((await box(1, 1)).y - (await box(0, 1)).y)).toBeLessThan(1);

  await ausrichtung.getByRole("button", { name: "Unten", exact: true }).click();
  const unterkante = async (spalte: number, nr: number) => {
    const b = await box(spalte, nr);
    return b.y + b.height;
  };
  await expect.poll(async () => Math.abs((await unterkante(2, 0)) - (await unterkante(0, 3)))).toBeLessThan(1);
  expect(Math.abs((await unterkante(1, 1)) - (await unterkante(0, 3)))).toBeLessThan(1);
  await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  await bereichHinUndZurueck(page);
  try {
    await expect(ausrichtung.getByRole("button", { name: "Unten", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(karte.getByLabel("Spalte 2", { exact: true })).toHaveValue("\nBankverbindung");
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await ausrichtung.getByRole("button", { name: "Oben", exact: true }).click();
    await karte.getByLabel("Eigene Fußzeile").uncheck();
    await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
    await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
    await page.context().close();
  }
});

test("Eine Fußzeile über 400 Zeichen meldet das verständlich auf Deutsch", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  // Tippen und der Platzhalter-Knopf halten maxLength; ein Wert von außen (Skript, ältere Daten) nicht. Den setzt der Test
  // am Feld vorbei, wie ihn React als Eingabe sieht, damit die Meldung des Servers geprüft bleibt.
  await karte.getByLabel("Spalte 1", { exact: true }).evaluate(
    (feld: HTMLTextAreaElement, text) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, text);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    },
    `{steuernummer} ${"x".repeat(400)}`,
  );
  const speichern = karte.getByRole("button", { name: "Fußzeile speichern" });
  if (await speichern.isEnabled()) await speichern.click();
  const meldung = karte.locator(".banner-danger, [role=alert]").first();
  try {
    await expect(meldung).toBeVisible();
    await expect(meldung).not.toContainText("Too big");
    await expect(meldung).toContainText(/Zeichen/);
  } finally {
    await page.context().close();
  }
});

test("Die Schrift wirkt sofort aufs Blatt", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const ohneWechsel = await ruhigesBlatt(page);

  await pickFont(page, "IBM Plex Serif");
  await expect.poll(() => gesetzt(page)).not.toBe(ohneWechsel);
  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await expect.poll(() => gesetzt(page)).toBe(ohneWechsel);
  await page.context().close();
});

test("Schrift: Probe per Maus und Pfeiltasten im Blatt, Esc und Zuklappen nehmen sie zurück", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const chosen = await ruhigesBlatt(page);
  const field = fontSelect(page);
  const display = (await field.textContent())!;
  const saveButton = panel(page).getByRole("button", { name: "Gestaltung speichern" });

  await field.click();
  const options = await optionList(field);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  // Jeder Eintrag steht in seiner Schrift; die Probezeile darunter gehört nicht zum Namen
  await expect(options.getByRole("option", { name: "Lora", exact: true })).toHaveCount(1);
  // Name und Probezeile in der eigenen Schrift, das geschlossene Feld in der Schrift der Oberfläche
  expect(await options.locator(".letterhead-font-name", { hasText: "Lora" }).evaluate((el) => getComputedStyle(el).fontFamily)).toContain('"Belegschrift I"');
  expect(await field.locator(".select-value").evaluate((el) => getComputedStyle(el).fontFamily)).not.toContain("Belegschrift");
  // Die Teilmenge von Lora ist geladen, nicht nur genannt
  await expect.poll(() => page.evaluate(() => document.fonts.check('16px "Belegschrift I"'))).toBe(true);

  await options.getByRole("option", { name: "Lora", exact: true }).hover();
  await expect.poll(() => gesetzt(page)).not.toBe(chosen);
  const loraSheet = await ruhigesBlatt(page);
  await expect(dialog(page).locator(".sheet-preview-note")).toHaveText(/^Probe: Lora\./);
  await expect(field).toHaveText(display);
  await expect(saveButton).toBeDisabled();
  await field.press("Escape");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => gesetzt(page)).toBe(chosen);
  await expect(dialog(page).locator(".sheet-preview-note")).toHaveCount(0);

  // Pfeiltasten: Ende springt auf Lora, Pfeil hoch auf Literata; zuklappen ohne Wahl nimmt die Probe zurück
  await field.press("Alt+ArrowDown");
  await field.press("End");
  await expect.poll(() => gesetzt(page)).toBe(loraSheet);
  await field.press("ArrowUp");
  await expect.poll(() => gesetzt(page)).not.toBe(loraSheet);
  await panel(page).getByRole("heading", { name: "Logo" }).click();
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => gesetzt(page)).toBe(chosen);
  await expect(field).toHaveText(display);
  await expect(saveButton).toBeDisabled();
  await page.context().close();
});

test("Schrift: gespeichert wird die Wahl, nie die Probe", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gestaltungOeffnen(page);
  const field = fontSelect(page);
  const display = (await field.textContent())!;

  await field.click();
  const options = await optionList(field);
  await options.getByRole("option", { name: "Lora", exact: true }).click();
  await expect(field).toHaveText("Lora");
  await expect(field).toHaveAttribute("aria-expanded", "true");
  await expect(options.getByRole("option", { name: "Lora", exact: true })).toHaveClass(/\bselected\b/);
  const loraSheet = await ruhigesBlatt(page);
  // Während der Probe speichern: Der Klick daneben schließt die Liste, gespeichert wird Lora
  await options.getByRole("option", { name: "Inter", exact: true }).hover();
  await panel(page).getByRole("button", { name: "Gestaltung speichern" }).click();
  await expect(panel(page).getByRole("status").last()).toContainText("Gespeichert");
  // Vor dem Neuladen: Das Blatt zeigt Lora, kein gemerktes Blatt von vor der Wahl
  await expect.poll(() => gesetzt(page)).toBe(loraSheet);

  await page.reload();
  await warteAufHydrierung(page);
  await gestaltungOeffnen(page);
  await expect(fontSelect(page)).toHaveText("Lora");

  await pickFont(page, display);
  await panel(page).getByRole("button", { name: "Gestaltung speichern" }).click();
  await expect(panel(page).getByRole("status").last()).toContainText("Gespeichert");
  await page.context().close();
});

test("Schrift in den Einstellungen: Die Liste schließt nach der Wahl, ohne Blatt daneben", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const card = page.getByRole("region", { name: "Logo und Blatt" });
  const field = card.getByRole("combobox", { name: "Schrift" });
  await field.click();
  await (await optionList(field)).getByRole("option", { name: "Lora", exact: true }).click();
  await expect(field).toHaveText("Lora");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(field).toBeFocused();
  // Nicht gespeichert: Der Test ändert die Gestaltung nicht
  await expect(card.getByRole("button", { name: "Speichern" })).toBeEnabled();
  await page.context().close();
});

/**
 * Wie auf einem langsamen Rechner: Die Server-Funktion meldet für jedes Blatt 2600 ms Renderzeit (über zwei Sekunden setzt
 * die Vorschau beim Tippen nur noch auf Knopfdruck). Das Blatt selbst bleibt dasselbe
 */
async function slowRenderer(page: Page): Promise<() => number> {
  let rewritten = 0;
  await page.route("**/_serverFn/**", async (route) => {
    const response = await route.fetch();
    const text = await response.text();
    if (!text.includes('"ms"')) return route.fulfill({ response });
    const data = JSON.parse(text) as unknown;
    const replaceMs = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const fields = (node as { p?: { k?: string[]; v?: unknown[] } }).p;
      const index = fields?.k?.indexOf("ms") ?? -1;
      if (fields?.v && index >= 0) {
        fields.v[index] = { ...(fields.v[index] as object), s: 2600 };
        rewritten++;
      }
      for (const value of Object.values(node)) replaceMs(value);
    };
    replaceMs(data);
    return route.fulfill({ response, body: JSON.stringify(data) });
  });
  return () => rewritten;
}

test("Schrift auf einem langsamen Rechner: Die Probe setzt das Blatt ohne Aktualisieren, die Wahl lässt es stehen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  const rewritten = await slowRenderer(page);
  await gestaltungOeffnen(page);
  const before = await ruhigesBlatt(page);
  expect(rewritten()).toBeGreaterThan(0);
  const field = fontSelect(page);
  const outdatedNote = blatt(page).locator(".sheet-outdated");

  await field.click();
  const options = await optionList(field);
  await options.getByRole("option", { name: "Lora", exact: true }).hover();
  await expect.poll(() => gesetzt(page), { timeout: 30_000 }).not.toBe(before);
  await expect(outdatedNote).toHaveCount(0);
  const loraSheet = await gesetzt(page);

  // Die geprobte Schrift wählen: dasselbe Blatt, kein „vorigen Stand“
  await options.getByRole("option", { name: "Lora", exact: true }).click();
  await expect(field).toHaveText("Lora");
  await abgearbeitet(page);
  expect(await gesetzt(page)).toBe(loraSheet);
  await expect(outdatedNote).toHaveCount(0);

  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await page.context().close();
});

test("Schrift am Handy, dunkel: Liste ohne Befund von axe, Pfeiltaste probt, Esc nimmt zurück, Tipp wählt und schließt", async ({ browser }) => {
  const page = await editor(browser, HANDY, "ueberblendung", "dunkel");
  await gestaltungOeffnen(page);
  const chosen = await ruhigesBlatt(page);
  const field = fontSelect(page);

  await field.click();
  // Am Handy ein Blatt von unten (OptionSheet); darin hat die Liste den Fokus, die Tasten gehen an sie
  const list = await optionList(field);
  await expect(list.getByRole("listbox")).toBeFocused();
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press("End");
  await expect.poll(() => gesetzt(page)).not.toBe(chosen);
  // Das Blatt liegt über der stehenden Fußleiste der Gestaltung: Der aktive Eintrag ist ganz zu sehen
  await expect(list.getByRole("option", { name: "Lora", exact: true })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => gesetzt(page)).toBe(chosen);

  // Ohne keepOpen am Handy: Das Blatt deckte die Vorschau zu, ein Tipp wählt und schließt, danach ist das Ergebnis zu sehen
  await field.click();
  await (await optionList(field)).getByRole("option", { name: "Lora", exact: true }).click();
  await expect(page.locator("dialog.option-sheet")).toHaveCount(0);
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await expect(field).toHaveText("Lora");
  await expect.poll(() => gesetzt(page)).not.toBe(chosen);
  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await page.context().close();
});

test("Briefpapier: hochladen, auf dem Blatt sehen, entfernen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await karte.getByLabel("Datei für das Briefpapier").setInputFiles("public/icon-192.png");
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await karte.getByRole("button", { name: "Alle Seiten" }).click();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");

  await page.goto("/rechnungen/neu");
  await warteAufHydrierung(page);
  await vorschauKnopf(page).click();
  await expect.poll(() => svg(page)).toContain("<image");

  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  await expect(karte.getByRole("button", { name: "Alle Seiten" })).toHaveAttribute("aria-pressed", "true");
  await karte.getByRole("button", { name: "Erste Seite" }).click();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");
  await karte.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await page.context().close();
});

test("Nach dem Verringern der Spalten fügt der Platzhalter-Knopf einer sichtbaren Spalte in sie ein", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByRole("button", { name: "4", exact: true }).click();
  await karte.getByLabel("Spalte 4", { exact: true }).click();
  await karte.getByRole("button", { name: "2", exact: true }).click();

  await platzhalter(karte, 2, "Anschrift und Kontakt", "email");

  const sichtbar = `${await karte.getByLabel("Spalte 1", { exact: true }).inputValue()}\n${await karte.getByLabel("Spalte 2", { exact: true }).inputValue()}`;
  await page.context().close();
  // Die Vorgabe in Spalte 1 hat schon ein {email}; der Klick muss ein zweites bringen
  expect((sichtbar.match(/\{email\}/g) ?? []).length).toBe(2);
});

test("Briefpapier mit eigenem Fuß: Fußzeile weglassen nur nach Rückfrage und nur mit Briefpapier", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  const schalter = karte.getByLabel("Fußzeile steht auf dem Briefpapier");
  await expect(schalter).toBeDisabled();

  await karte.getByLabel("Datei für das Briefpapier").setInputFiles("public/icon-192.png");
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await expect(schalter).toBeEnabled();

  await schalter.click();
  const rueckfrage = page.getByRole("dialog", { name: "Fußzeile weglassen?" });
  await expect(rueckfrage.getByText(/Steuernummer oder USt-IdNr\. muss dann auf dem Briefpapier stehen/)).toBeVisible();
  await expect(schalter).not.toBeChecked();
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(schalter).not.toBeChecked();

  await schalter.click();
  await rueckfrage.getByRole("button", { name: "Fußzeile weglassen" }).click();
  await expect(schalter).toBeChecked();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");

  await page.goto("/rechnungen/neu");
  await warteAufHydrierung(page);
  await vorschauKnopf(page).click();
  await expect(fuss(page)).toHaveCount(0);

  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  await schalter.uncheck();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");
  await karte.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await page.context().close();
});

test("Entfernen des Briefpapiers nimmt auch ein noch nicht gespeichertes „Fußzeile weglassen“ zurück", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  const schalter = karte.getByLabel("Fußzeile steht auf dem Briefpapier");
  await karte.getByLabel("Datei für das Briefpapier").setInputFiles("public/icon-192.png");
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await schalter.click();
  await page.getByRole("dialog", { name: "Fußzeile weglassen?" }).getByRole("button", { name: "Fußzeile weglassen" }).click();
  await expect(schalter).toBeChecked();
  await karte.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await expect(schalter).not.toBeChecked();
  await page.context().close();
});

test("Vorschau: Ein hoher Fuß deckt den Hinweis auf einem vollen Blatt nicht zu", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  const zeile = "Zahlbar innerhalb von vierzehn Tagen ohne Abzug";
  const spalte = Array.from({ length: 5 }, () => zeile).join("\n");
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByRole("button", { name: "4", exact: true }).click();
  for (const nummer of [1, 2, 3]) await karte.getByLabel(`Spalte ${nummer}`, { exact: true }).fill(spalte);
  await karte.getByLabel("Spalte 4", { exact: true }).fill("{steuernummer}");
  await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  try {
    await page.goto("/rechnungen/neu");
    await warteAufHydrierung(page);
    await (await belegTextFeld(page, "Fußtext")).fill(Array.from({ length: 90 }, (_, i) => `Hinweiszeile ${i + 1}`).join("\n"));
    await vorschauKnopf(page).click();
    // Typst bricht um; dass nichts in den Fuß läuft, prüft fusszeile-platz.test.ts am PDF
    await expect(blatt(page)).toContainText("Hinweiszeile 90");
    await expect(blatt(page).getByRole("img", { name: /^Seite 2 von/ })).toBeVisible();
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await karte.getByLabel("Eigene Fußzeile").uncheck();
    await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
    await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
    await page.context().close();
  }
});

/** A4 im Verhältnis 210 × 297: oberste 10 % rot, der Rest weiß */
function briefbogenPng(): Buffer {
  const crcTabelle = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (daten: Buffer) => (daten.reduce((c, b) => crcTabelle[(c ^ b) & 0xff]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
  const abschnitt = (typ: string, daten: Buffer) => {
    const inhalt = Buffer.concat([Buffer.from(typ, "latin1"), daten]);
    const laenge = Buffer.alloc(4);
    laenge.writeUInt32BE(daten.length);
    const pruefsumme = Buffer.alloc(4);
    pruefsumme.writeUInt32BE(crc(inhalt));
    return Buffer.concat([laenge, inhalt, pruefsumme]);
  };
  const breite = 210;
  const hoehe = 297;
  const kopf = Buffer.alloc(13);
  kopf.writeUInt32BE(breite, 0);
  kopf.writeUInt32BE(hoehe, 4);
  kopf[8] = 8;
  kopf[9] = 2;
  const zeilen = Array.from({ length: hoehe }, (_, y) => {
    const zeile = Buffer.alloc(1 + breite * 3, 255);
    zeile[0] = 0;
    if (y < 30) for (let x = 0; x < breite; x++) zeile.fill(Buffer.from([255, 0, 0]), 1 + x * 3, 4 + x * 3);
    return zeile;
  });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    abschnitt("IHDR", kopf),
    abschnitt("IDAT", deflateSync(Buffer.concat(zeilen))),
    abschnitt("IEND", Buffer.alloc(0)),
  ]);
}

test("Vorschau: Das Briefpapier bleibt auf einem langen Blatt so groß wie im PDF", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  await karte.getByLabel("Datei für das Briefpapier").setInputFiles({ name: "bogen.png", mimeType: "image/png", buffer: briefbogenPng() });
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  try {
    // Ohne Fahrt steht der Dialog gleich an seinem Platz; gemessen wird erst, wenn alle Seiten des Blatts geladen sind
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/rechnungen/neu");
    await warteAufHydrierung(page);
    await (await belegTextFeld(page, "Fußtext")).fill(Array.from({ length: 90 }, (_, i) => `Hinweiszeile ${i + 1}`).join("\n"));
    await vorschauKnopf(page).click();
    await expect.poll(() => svg(page)).toContain("<image");
    const seiten = blatt(page).locator(".sheet-page img");
    await expect
      .poll(() => seiten.evaluateAll((bilder) => bilder.every((bild) => (bild as HTMLImageElement).complete && (bild as HTMLImageElement).naturalWidth > 0)))
      .toBe(true);
    const { width, height } = (await blatt(page).boundingBox())!;
    const a4Hoehe = (width * 297) / 210;
    // Sonst prüft der Test nichts: Das Blatt muss deutlich länger sein als eine A4-Seite
    expect(height).toBeGreaterThan(a4Hoehe * 1.3);
    const bild = (await blatt(page).screenshot()).toString("base64");
    const leer = await page.context().newPage();
    const [oben, darunter] = await leer.evaluate(
      async ({ bild, punkte }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${bild}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        return punkte.map(([x, y]) => {
          const [r, g, b] = ctx.getImageData(x!, y!, 1, 1).data;
          // Farbmanagement des Screenshots verschiebt Werte um wenige Stufen
          if (r! > 240 && g! < 20 && b! < 20) return "rot";
          return r! > 240 && g! > 240 && b! > 240 ? "weiß" : `${r},${g},${b}`;
        });
      },
      {
        bild,
        punkte: [
          [Math.round(width * 0.02), Math.round(a4Hoehe * 0.05)],
          [Math.round(width * 0.02), Math.round(a4Hoehe * 0.14)],
        ],
      },
    );
    await leer.close();
    // Im PDF ist der rote Streifen 10 % einer A4-Seite hoch: bei 5 % rot, bei 14 % schon weiß
    expect(oben).toBe("rot");
    expect(darunter).toBe("weiß");
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await karte.getByRole("button", { name: "Entfernen" }).click();
    await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
    await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
    await page.context().close();
  }
});

test("Die Meldung „Fußzeile gespeichert“ bleibt stehen, wenn sich die Spalten ändern", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByLabel("Spalte 1", { exact: true }).fill("Sprechzeiten Mo bis Fr");
  const speichern = serverAufrufe(page);
  await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  // Speichern und Neuladen ganz durch, dann muss die Meldung noch stehen
  await speichern.fertig();
  try {
    await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert", { timeout: 1000 });
  } finally {
    await karte.getByLabel("Eigene Fußzeile").uncheck();
    await mitServerAufrufen(page, () => karte.getByRole("button", { name: "Fußzeile speichern" }).click());
    await page.context().close();
  }
});

test("Fußzeile: Eine Änderung gleich nach „gespeichert“ bleibt, auch wenn das Neuladen dauert", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await gehe(page, "/einstellungen?bereich=gestaltung");
  const karte = page.getByRole("region", { name: "Fußzeile" });
  const eigene = karte.getByRole("checkbox", { name: "Eigene Fußzeile" });
  const speichern = karte.getByRole("button", { name: "Fußzeile speichern" });
  // Nur das Neuladen nach dem Speichern bremsen; so kommt der gespeicherte Stand sicher erst nach der Meldung, falls die
  // Karte nicht darauf wartet
  const laden = (url: URL) => url.pathname.startsWith("/_serverFn/");
  await page.route(laden, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await new Promise((weiter) => setTimeout(weiter, 1500));
    await route.fulfill({ response: await route.fetch() });
  });
  try {
    await eigene.check();
    const aufrufe = serverAufrufe(page);
    await speichern.click();
    await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
    await eigene.uncheck();
    // Speichern und Neuladen ganz durch, dann muss der Schalter noch aus sein
    await aufrufe.fertig();
    await expect(eigene).not.toBeChecked();
  } finally {
    await page.unroute(laden);
    await gehe(page, "/einstellungen?bereich=gestaltung");
    if (await eigene.isChecked()) {
      await eigene.uncheck();
      await mitServerAufrufen(page, () => speichern.click());
    }
    await page.context().close();
  }
});

test("Eigene Fußzeile: Auszeichnungen stehen fett auf dem Blatt, die Zeichen nicht", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByLabel("Spalte 1", { exact: true }).fill("*Fettzeile*");
  await expect(karte.locator(".footer-preview strong")).toHaveText("Fettzeile");
  await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  try {
    await page.goto("/rechnungen/neu");
    await warteAufHydrierung(page);
    await vorschauKnopf(page).click();
    await expect(fuss(page)).toContainText("Fettzeile");
    await expect(fuss(page)).not.toContainText("*Fettzeile*");
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await karte.getByLabel("Eigene Fußzeile").uncheck();
    await karte.getByRole("button", { name: "Fußzeile speichern" }).click();
    await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
    await page.context().close();
  }
});

test("Zwei Platzhalter nacheinander landen beide an der Schreibmarke", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  const feld = karte.getByLabel("Spalte 1", { exact: true });
  await feld.fill("Tel. \nEnde");
  await feld.evaluate((el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(5, 5);
  });

  await platzhalter(karte, 1, "Anschrift und Kontakt", "plz");
  await platzhalter(karte, 1, "Anschrift und Kontakt", "ort");

  const wert = await feld.inputValue();
  await page.context().close();
  expect(wert).toBe("Tel. {plz}{ort}\nEnde");
});

test("Vorschau: Die Steuerzeile bricht auch in einer breiten Schrift nicht um", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await bezeichnungFeld(page, 1).fill("Workshop");
  await page.getByLabel("Menge Position 1").fill("400");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("12345,67");
  await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
  await bezeichnungFeld(page, 2).fill("Fachbuch");
  await page.getByLabel("Menge Position 2").fill("400");
  await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 2/).fill("4990,00");
  await pickOption(page.getByLabel("Steuersatz Position 2", { exact: true }), "7 %");
  await gestaltungOeffnen(page);
  await pickFont(page, "Inter");
  // Dass die Zeile nicht umbricht, prüft das PDF (gestaltung.test.ts); hier nur, dass sie im gesetzten Blatt ankommt
  await expect(blatt(page).locator('[data-teil="summen"]')).toContainText("19 %");
  await page.context().close();
});

test("Ein Platzhalter-Knopf ohne Klick ins Feld lässt den vorhandenen Text vorne stehen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  const feld = karte.getByLabel("Spalte 1", { exact: true });
  const vorher = await feld.inputValue();

  await platzhalter(karte, 1, "Anschrift und Kontakt", "telefon");

  const nachher = await feld.inputValue();
  await page.context().close();
  expect(nachher.startsWith(vorher)).toBe(true);
});

test("Ein Platzhalter-Knopf lässt den Text auch nach Aus- und Einschalten der eigenen Fußzeile vorne stehen", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  const schalter = karte.getByLabel("Eigene Fußzeile");
  await schalter.check();
  await karte.getByLabel("Spalte 1", { exact: true }).click();
  await schalter.uncheck();
  await schalter.check();
  const feld = karte.getByLabel("Spalte 1", { exact: true });
  const vorher = await feld.inputValue();

  await platzhalter(karte, 1, "Anschrift und Kontakt", "telefon");

  const nachher = await feld.inputValue();
  await page.context().close();
  expect(nachher).toBe(`${vorher}{telefon}`);
});

test("Ein Platzhalter-Knopf lässt den Text vorne stehen, wenn eine Spalte wieder eingeblendet wurde", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByLabel("Spalte 3", { exact: true }).click();
  await karte.getByRole("button", { name: "2", exact: true }).click();
  await karte.getByRole("button", { name: "3", exact: true }).click();
  const feld = karte.getByLabel("Spalte 3", { exact: true });
  const vorher = await feld.inputValue();

  await platzhalter(karte, 3, "Anschrift und Kontakt", "telefon");

  const nachher = await feld.inputValue();
  await page.context().close();
  expect(nachher).toBe(`${vorher}{telefon}`);
});

test("Eigene Fußzeile: Die Knöpfe zeichnen den markierten Text aus", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  const spalte = karte.getByLabel("Spalte 1", { exact: true });
  await spalte.fill("Sprechzeiten nach Vereinbarung");
  await spalte.focus();
  await spalte.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 12));
  await karte.getByRole("button", { name: "Fett" }).click();
  await expect(spalte).toHaveValue("*Sprechzeiten* nach Vereinbarung");
  await expect(karte.locator(".footer-preview strong")).toHaveText("Sprechzeiten");
  await platzhalter(karte, 1, "Anschrift und Kontakt", "firma");
  await expect(spalte).toHaveValue(/\{firma\}/);
  await page.context().close();
});

test("Eigene Fußzeile richtet Werte aus und lädt die Einstellung nach dem Speichern erneut (#2047)", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  const card = page.getByRole("region", { name: "Fußzeile" });
  const own = card.getByRole("checkbox", { name: "Eigene Fußzeile" });
  await own.check();
  const align = card.getByRole("checkbox", { name: "Werte bündig" });
  const save = card.getByRole("button", { name: "Fußzeile speichern" });
  const notice = card.getByText("Fußzeile gespeichert.", { exact: false });
  const first = card.getByLabel("Spalte 1", { exact: true });
  const second = card.getByLabel("Spalte 2", { exact: true });
  const originalFirst = await first.inputValue();
  const originalSecond = await second.inputValue();
  const preview = card.locator(".footer-preview");
  const input = "*E-Mail:* | {email}\n\nWeb: | studio.example\nSprechzeiten: | Nur nach Vereinbarung";
  const valueX = (text: string) =>
    preview.getByText(text, { exact: true }).evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().left;
    });
  // Beide Werte beginnen an derselben Stelle. Gewartet, bis die Vorschau steht: Gleich nach dem Laden lag ein Wert noch
  // bei 0, ohne Layout (lokal unter Last)
  const buendig = () =>
    expect
      .poll(async () => {
        const [web, zeiten] = [await valueX("studio.example"), await valueX("Nur nach Vereinbarung")];
        return web > 0 && Math.abs(web - zeiten) < 0.05;
      })
      .toBe(true);

  try {
    await first.fill(input);
    // Zwischen den Spalten steht der Knopf „{ }“ von Spalte 2 in der Zeile ihres Namens
    await first.press("Tab");
    await expect(card.getByRole("button", { name: "Platzhalter für Spalte 2" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(second).toBeFocused();
    await second.fill("IBAN | {iban}\nSteuernummer: | {steuernummer}\nBüro \\| Werkstatt");
    await expect(preview).toContainText("| studio.example");
    await expect(align).toHaveAccessibleDescription(/E-Mail: \|/);
    await align.check();
    await expect(preview.getByText("E-Mail:", { exact: true })).toHaveJSProperty("tagName", "STRONG");
    await expect(preview).toContainText("Büro | Werkstatt");
    await expect(preview).not.toContainText("| studio.example");
    await buendig();
    await save.click();
    await expect(notice).toBeVisible();

    await page.reload();
    await expect(align).toBeChecked();
    await expect(first).toHaveValue(input);
    await buendig();

    await expect(preview).not.toHaveAttribute("data-stelle", "rand");
    // Wie auf dem Blatt stehen die Spalten auch auf schmalen Bildschirmen nebeneinander
    for (const width of [375, 901]) {
      await page.setViewportSize({ width, height: 812 });
      const columns = preview.locator(".footer-columns > div");
      const firstColumn = (await columns.nth(0).boundingBox())!;
      const secondColumn = (await columns.nth(1).boundingBox())!;
      expect(secondColumn.x).toBeGreaterThanOrEqual(firstColumn.x + firstColumn.width);
      await buendig();
    }
    await page.setViewportSize(BREIT);

    await page.goto("/rechnungen/neu");
    await warteAufHydrierung(page);
    await vorschauKnopf(page).click();
    await expect(fuss(page)).toContainText("Web: studio.example");
    await expect(blatt(page).locator(".sheet-page img").first()).toBeVisible();
  } finally {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    if (await own.isChecked()) {
      await first.fill(originalFirst);
      await second.fill(originalSecond);
      await align.uncheck();
      await save.click();
      await expect(notice).toBeVisible();
      await own.uncheck();
      await save.click();
      await expect(notice).toBeVisible();
    }
    await page.context().close();
  }
});

test("Die WEEE-Reg.-Nr. aus den Firmendaten steht im Fuß der Rechnung", async ({ browser }) => {
  const page = await editor(browser, BREIT);
  const speichern = async (nummer: string) => {
    await page.goto("/einstellungen?bereich=firma");
    await warteAufHydrierung(page);
    const firma = page.getByRole("form", { name: "Firmendaten" });
    await firma.getByLabel("WEEE-Reg.-Nr.").fill(nummer);
    await firma.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  };
  await speichern("DE 12345678");
  try {
    await page.goto("/einstellungen?bereich=gestaltung");
    await warteAufHydrierung(page);
    await expect(page.getByRole("region", { name: "Fußzeile" }).getByText("WEEE-Reg.-Nr. DE 12345678")).toBeVisible();
  } finally {
    await speichern("");
    await page.context().close();
  }
});
