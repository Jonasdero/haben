import { vorschauBilderMerken, vorschauSvg } from "./vorschau-svg.ts";
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { type Browser, expect, type Locator, type Page, type Request, type Route, test } from "@playwright/test";
import { optionList } from "./pick-option.ts";
import { einrichten } from "./einrichtung.ts";
import { bilder, gehe } from "./warten.ts";

/**
 * Gemeinsames der Durchläufe gestaltung-* (Gestaltung der Belege, #113): Zahnrad in der Vorschau, Spalte neben dem Blatt,
 * Speichern für alle künftigen Belege. Jeder Durchlauf hat eine eigene Firma, damit die Dateien nebeneinander laufen;
 * die Tests darin setzen die Gestaltung am Ende zurück.
 */

/** Sitzung eines Durchlaufs, einmal eingerichtet: Mehrere Anmeldungen hintereinander drosselt der Server (429) */
const sitzung = (projekt: string) => `test-results/${projekt}-sitzung.json`;

/**
 * Richtet die Firma des Durchlaufs einmal ein. Alle Tests einer Datei ändern dasselbe Standardprofil und dasselbe Logo;
 * nebeneinander überschrieben sie sich gegenseitig, deshalb laufen sie nacheinander. Startet Playwright nach einem Fehler
 * einen neuen Worker, nimmt er die Sitzung, die der erste geschrieben hat.
 */
export function gestaltungEinrichten(): void {
  test.describe.configure({ mode: "default" });
  test.beforeAll(async ({ browser }, info) => {
    const datei = sitzung(info.project.name);
    if (existsSync(datei)) return;
    const context = await browser.newContext();
    await einrichten(await context.newPage());
    mkdirSync("test-results", { recursive: true });
    writeFileSync(datei, JSON.stringify(await context.storageState()));
    await context.close();
  });
}

export const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
export const SCHMAL = { width: 1400, height: 800 };
export const BREIT = { width: 1920, height: 1080 };

/** Platzhalter über den Knopf am Feld einer Spalte einsetzen: Gruppe, dann Platzhalter (DESIGN.md: Platzhalter am Feld) */
export async function platzhalter(karte: Locator, spalte: number, gruppe: string, name: string): Promise<void> {
  await karte.getByRole("button", { name: `Platzhalter für Spalte ${spalte}` }).click();
  await karte.getByRole("menuitem", { name: new RegExp(`^${gruppe}`) }).click();
  await karte.getByRole("menuitem", { name: new RegExp(`^\\{${name}\\}`) }).click();
}

/** Kleines, gültiges PDF mit Formularwörterbuch als Grund für den Bild-Fallback. */
export function pdfMitFormularfeld(): Buffer {
  const objekte = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R /AcroForm 4 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >> endobj",
    "4 0 obj << /Fields [] /NeedAppearances true >> endobj",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objekte.map((objekt) => {
    const offset = Buffer.byteLength(pdf);
    pdf += `${objekt}\n`;
    return offset;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${offset.toString().padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

export async function editor(
  browser: Browser,
  viewport: { width: number; height: number },
  mode: "angeheftet" | "ueberblendung" = "ueberblendung",
  theme: "hell" | "dunkel" = "hell",
  pfad = "/rechnungen/neu",
): Promise<Page> {
  const state = JSON.parse(readFileSync(sitzung(test.info().project.name), "utf8")) as {
    cookies: [];
    origins: { origin: string; localStorage: { name: string; value: string }[] }[];
  };
  // Vorschau und Modus für den Server des Durchlaufs, auch wenn die Sitzung noch nichts für ihn gespeichert hat
  const origin = new URL(test.info().project.use.baseURL ?? "").origin;
  const gespeichert = state.origins.find((o) => o.origin === origin)?.localStorage ?? [];
  const origins = [
    ...state.origins.filter((o) => o.origin !== origin),
    {
      origin,
      localStorage: [
        ...gespeichert.filter((item) => item.name !== "haben-vorschau" && item.name !== "haben-modus"),
        { name: "haben-vorschau", value: mode },
        { name: "haben-modus", value: theme },
      ],
    },
  ];
  const page = await (await browser.newContext({ viewport, storageState: { ...state, origins } })).newPage();
  await vorschauBilderMerken(page);
  await gehe(page, pfad);
  return page;
}

/** Gleich die Beleggestaltung in den Einstellungen, ohne den Umweg über den Editor */
export const einstellungen = (browser: Browser) => editor(browser, BREIT, "ueberblendung", "hell", "/einstellungen?bereich=gestaltung");

export const head = (p: Page) => p.locator(".main > .page-head");
export const vorschauKnopf = (p: Page) => head(p).getByRole("button", { name: "Vorschau", exact: true });
export const seitenansicht = (p: Page) => p.getByRole("region", { name: "Vorschau", exact: true });
export const dialog = (p: Page) => p.getByRole("dialog", { name: "Vorschau" });
export const panel = (p: Page) => dialog(p).getByRole("complementary", { name: "Gestaltung" });
export const blatt = (p: Page) => dialog(p).getByLabel("Vorschau der Rechnung");
/** Das gesetzte SVG des Blatts; was nur als Bild existiert, lässt sich daran prüfen */
export const svg = (p: Page) => vorschauSvg(blatt(p).locator(".sheet-page img").first());
/** Akzentfarbe des Blatts: die kräftigste Farbe darin, die Grautöne sind aus ihr abgeleitet und blasser */
export const brand = async (p: Page) => {
  const farben = [...new Set([...(await svg(p)).matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{6})"/g)].map((m) => m[1]!))];
  const kraft = (hex: string) => {
    const teile = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return Math.max(...teile) - Math.min(...teile);
  };
  return farben.sort((a, b) => kraft(b) - kraft(a))[0]!.toUpperCase();
};
/** Ohne Glyphen und data-tid: Der warme Render-Prozess führt Glyphen mit, die Kennungen vergibt Typst nicht stabil */
export const gesetzt = async (p: Page) => (await svg(p)).replace(/<defs class="glyph">[\s\S]*?<\/defs>/, "").replace(/ data-tid="[^"]*"/g, "");
/** Nach dem ersten Bild kann das Formular noch nachziehen; verglichen wird erst, wenn das Blatt zur Ruhe gekommen ist */
export async function ruhigesBlatt(p: Page): Promise<string> {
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
export const fuss = (p: Page) => blatt(p).locator('[data-teil="fuss"]');
/** Die Auswahl „Schrift“ in der Spalte Gestaltung */
export const fontSelect = (p: Page) => panel(p).getByRole("combobox", { name: "Schrift" });

/** Eine Schrift wählen; die Liste bleibt danach offen (zum Weiterprobieren), Esc schließt sie */
export async function pickFont(p: Page, name: string): Promise<void> {
  await fontSelect(p).click();
  await (await optionList(fontSelect(p))).getByRole("option", { name, exact: true }).click();
  await expect(fontSelect(p)).toHaveText(name);
  await expect(fontSelect(p)).toHaveAttribute("aria-expanded", "true");
  await fontSelect(p).press("Escape");
}

export async function gestaltungOeffnen(p: Page): Promise<void> {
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

const SERVERFUNKTIONEN = "**/_serverFn/**";
/** Eine Aktion unter „Beleggestaltung“. Die Muster der Layouts setzt Haben nebenher, auch nach jeder Änderung; ihre Aufrufe nennen `optionen` */
const istAktion = (route: Route) => route.request().method() === "POST" && !route.request().postData()?.includes('"optionen"');

/** Lässt die nächste Aktion unter „Beleggestaltung“ scheitern, und zwar erst, wenn der gesperrte Knopf den Fokus verloren hat */
export async function aufrufScheitert(page: Page): Promise<void> {
  const scheitern = async (route: Route) => {
    if (!istAktion(route)) return route.fallback();
    await bilder(page, 4);
    await route.abort();
    await page.unroute(SERVERFUNKTIONEN, scheitern);
  };
  await page.route(SERVERFUNKTIONEN, scheitern);
}

/** Hält jede Aktion an und gibt sie einzeln heraus: So laufen zwei zugleich und antworten in der gewünschten Reihenfolge */
export async function aktionenEinzeln(page: Page): Promise<() => Promise<Route>> {
  const angehalten: Route[] = [];
  await page.route(SERVERFUNKTIONEN, (route) => (istAktion(route) ? void angehalten.push(route) : route.fallback()));
  return async () => {
    await expect.poll(() => angehalten.length).toBeGreaterThan(0);
    return angehalten.shift()!;
  };
}

/** Die Seite bekommt ihre neuen Daten später: Eilt eine Meldung ihnen voraus, steht daneben noch der alte Stand */
export async function neueDatenSpaeter(page: Page): Promise<void> {
  await page.route(SERVERFUNKTIONEN, async (route) => {
    if (route.request().method() === "GET") await new Promise((weiter) => setTimeout(weiter, 500));
    await route.fallback();
  });
}

/**
 * Führt die Aktion aus und wartet auf ihre Meldung: Sie kommt erst mit den neuen Daten der Seite. Käme sie früher, schöbe
 * sie aus dem Bild, was mit den Daten darüber erscheint, etwa beim ersten Speichern die Liste der Markenprofile. Davor
 * `neueDatenSpaeter`, sonst sind die Daten oft zufällig schon da
 */
export async function meldungMitNeuenDaten(page: Page, meldung: Locator, aktion: () => Promise<unknown>): Promise<void> {
  const offen = new Set<Request>();
  const rein = (anfrage: Request) => {
    if (anfrage.method() === "GET" && new URL(anfrage.url()).pathname.startsWith("/_serverFn/")) offen.add(anfrage);
  };
  const raus = (anfrage: Request) => offen.delete(anfrage);
  page.on("request", rein);
  page.on("requestfinished", raus);
  page.on("requestfailed", raus);
  await aktion();
  await expect(meldung).toBeVisible();
  expect(offen.size, "Abfragen, die beim Erscheinen der Meldung noch laufen").toBe(0);
  await expect(meldung).toBeInViewport({ ratio: 1 });
  page.off("request", rein);
  page.off("requestfinished", raus);
  page.off("requestfailed", raus);
}

/** Drückt den Knopf am unteren Rand des Fensters: Was darunter erscheint, ist nur zu sehen, wenn die Seite dorthin rollt */
export async function amUnterenRandDruecken(knopf: Locator): Promise<void> {
  await knopf.evaluate((element) => element.scrollIntoView({ block: "end" }));
  await knopf.press("Enter");
}

export const einstellungenNav = (p: Page) => p.getByRole("navigation", { name: "Bereiche der Einstellungen" });

export async function bereichHinUndZurueck(page: Page): Promise<void> {
  await einstellungenNav(page)
    .getByRole("link", { name: /^Rechnungen/ })
    .click();
  await expect(page.getByRole("form", { name: "Nummernformat" })).toBeVisible();
  await einstellungenNav(page)
    .getByRole("link", { name: /^Beleggestaltung/ })
    .click();
  await expect(page.getByRole("region", { name: "Logo und Blatt" })).toBeVisible();
}

/**
 * Wie auf einem langsamen Rechner: Die Server-Funktion meldet für jedes Blatt 2600 ms Renderzeit (über zwei Sekunden setzt
 * die Vorschau beim Tippen nur noch auf Knopfdruck). Das Blatt selbst bleibt dasselbe
 */
export async function slowRenderer(page: Page): Promise<() => number> {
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

/** A4 im Verhältnis 210 × 297: oberste 10 % rot, der Rest weiß */
export function briefbogenPng(): Buffer {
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
