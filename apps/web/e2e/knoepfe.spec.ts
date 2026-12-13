import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

/**
 * Knopfarten aus styles.css (DESIGN.md, Knöpfe): Ein gesperrter Knopf färbt sich beim Überfahren nicht, gleich welcher Art.
 * Braucht keinen Server: die Regeln kommen direkt aus der Datei, die Schriften fehlen dabei.
 */
const ARTEN = [
  "btn",
  "btn btn-primary",
  "btn btn-danger",
  "btn btn-destructive",
  "btn btn-ghost",
  "btn btn-ghost btn-icon",
  "btn btn-ghost btn-icon btn-danger",
];

for (const mode of ["light", "dark"]) {
  test(`gesperrte Knöpfe färben sich beim Überfahren nicht (Modus ${mode})`, async ({ page }) => {
    const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
    const knoepfe = ARTEN.map((art) => `<button type="button" class="${art}" disabled>${art}</button>`).join("");
    await page.setContent(
      `<html data-theme="wald" data-mode="${mode}"><style>${css}</style><body><div class="actions" style="padding: 16px">${knoepfe}</div></body></html>`,
    );
    // Ohne Übergang, sonst misst der Test eine Zwischenfarbe
    await page.addStyleTag({ content: "* { transition: none !important; }" });
    for (const art of ARTEN) {
      const knopf = page.locator(`button[class="${art}"]`);
      const vorher = await knopf.evaluate((el) => getComputedStyle(el).backgroundColor);
      await knopf.hover({ force: true });
      expect(await knopf.evaluate((el) => getComputedStyle(el).backgroundColor), `${art}: Fläche beim Überfahren`).toBe(vorher);
      await page.mouse.move(0, 0);
    }
  });
}

test.describe("Symbolknöpfe auf einem Touchgerät (#2110)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("sind 44px groß; Entfernen zeigt ein rotes Symbol ohne Rahmen", async ({ page }) => {
    const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
    await page.setContent(
      `<html data-theme="wald" data-mode="light"><style>${css}</style><body><div class="line-actions"><button type="button" class="btn btn-ghost btn-icon" aria-label="Als Artikel speichern">A</button><button type="button" class="btn btn-ghost btn-icon btn-danger" aria-label="Entfernen">×</button></div></body></html>`,
    );
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "Touch-Gerät").toBe(true);
    for (const name of ["Als Artikel speichern", "Entfernen"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect([Math.round(box?.width ?? 0), Math.round(box?.height ?? 0)], name).toEqual([44, 44]);
    }
    const entfernen = page.getByRole("button", { name: "Entfernen" });
    const stil = await entfernen.evaluate((el) => ({ rahmen: getComputedStyle(el).borderTopColor, farbe: getComputedStyle(el).color }));
    expect(stil.rahmen).toBe("rgba(0, 0, 0, 0)");
    // Rot heißt hier: nicht die Schrift des neutralen Symbolknopfs daneben
    const neutral = await page.getByRole("button", { name: "Als Artikel speichern" }).evaluate((el) => getComputedStyle(el).color);
    expect(stil.farbe).not.toBe(neutral);
  });
});

test("Chips als Knopf haben die Schrift der Seite wie Chips als Link", async ({ page }) => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  await page.setContent(
    `<html data-theme="wald" data-mode="light"><style>${css}</style><body><div class="chip-row"><a class="chip" href="#">Link</a><button type="button" class="chip">Knopf</button></div></body></html>`,
  );
  const schrift = (selector: string) => page.locator(selector).evaluate((el) => getComputedStyle(el).fontFamily);
  expect(await schrift("button.chip")).toBe(await schrift("a.chip"));
});

test("Seitenkopf am Handy: Menüknopf mit Text füllt nach Umbruch die Zeile, Symbolknopf bleibt kompakt", async ({ page }) => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.setContent(
    `<html data-theme="wald"><style>${css}</style><body><div class="main"><div class="page-head"><div><h1>Bank</h1></div><div class="actions"><button type="button" class="btn">Datei importieren</button><div class="more-actions-menu"><button type="button" class="btn btn-primary">Konto verbinden</button></div></div></div></div></body></html>`,
  );
  const aktionen = await page.locator(".page-head .actions").boundingBox();
  const hauptaktion = await page.getByRole("button", { name: "Konto verbinden" }).boundingBox();
  expect(aktionen).not.toBeNull();
  expect(hauptaktion).not.toBeNull();
  // Hauptaktion im Menüknopf schließt rechts mit der Aktionszeile ab (DESIGN.md, Reihenfolge der Knöpfe)
  expect(Math.abs(hauptaktion!.x + hauptaktion!.width - (aktionen!.x + aktionen!.width))).toBeLessThanOrEqual(1);

  // Symbolknopf im Menüknopf (⋯) bleibt kompakt und dehnt sich nicht über die ganze Breite
  await page.setContent(
    `<html data-theme="wald"><style>${css}</style><body><div class="main"><div class="page-head"><div><h1>Beleg</h1></div><div class="actions"><button type="button" class="btn btn-primary">Speichern</button><div class="more-actions-menu"><button type="button" class="btn btn-icon" aria-label="Weitere Aktionen">⋯</button></div></div></div></div></body></html>`,
  );
  const symbol = await page.getByRole("button", { name: "Weitere Aktionen" }).boundingBox();
  expect(symbol?.width ?? 999).toBeLessThanOrEqual(48);
});

test("Mahnungseditor am Handy: Vorschau und Entwurf als PDF teilen sich die erste Zeile zu gleichen Teilen", async ({ page }) => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.setContent(
    `<html data-theme="wald"><style>${css}</style><body><div class="main"><div class="page-head"><div><h1>Zahlungserinnerung</h1></div><div class="actions editor-actions"><div class="split-btn-solo"><button type="button" class="btn">Vorschau</button></div><button type="button" class="btn">Entwurf als PDF</button><button type="button" class="btn btn-primary">Zahlungserinnerung erstellen</button></div></div></div></body></html>`,
  );
  const vorschau = await page.getByRole("button", { name: "Vorschau" }).boundingBox();
  const pdf = await page.getByRole("button", { name: "Entwurf als PDF" }).boundingBox();
  expect(vorschau).not.toBeNull();
  expect(pdf).not.toBeNull();
  expect(Math.abs(vorschau!.y - pdf!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(vorschau!.width - pdf!.width)).toBeLessThanOrEqual(2);
});

/** Aufbau wie in routes/_app/rechnungen/mahnwesen/index.tsx, eine Zeile mit langem Kundennamen und eine mit Mahnung */
const MAHNLISTE = `<div class="table"><div class="table-row head dunning-cols"><div>Rechnung</div><div>Kunde</div><div>Überfällig</div><div class="num">Offen</div><div>Zuletzt</div><div></div></div>${[
  [
    "RE-2026-0003",
    "Hanseatische Werbeagentur Nord GmbH &amp; Co. KG",
    "26",
    "03.11.2026",
    "14.690,55 €",
    '<span class="muted">noch nicht gemahnt</span>',
    "Zahlungserinnerung",
  ],
  [
    "RE-2026-0001",
    "Muster GmbH",
    "30",
    "30.10.2026",
    "1.190,00 €",
    '<a href="#">Zahlungserinnerung</a> vom 20.11.2026<div class="muted">Frist läuft bis 04.12.2026</div>',
    "Mahnung",
  ],
]
  .map(
    ([nummer, kunde, tage, faellig, offen, zuletzt, knopf]) =>
      `<div class="table-row dunning-cols"><div class="mono small"><a href="#">${nummer}</a></div><div>${kunde}</div><div class="small">${tage} Tage<span class="overdue-word"> überfällig</span><div class="muted">fällig ${faellig}</div></div><div class="num">${offen}</div><div class="small">${zuletzt}</div><div style="text-align: right"><a class="btn btn-sm" href="#">${knopf}</a></div></div>`,
  )
  .join("")}</div>`;

test("Mahnliste am Handy: dass die Frist der letzten Mahnung noch läuft, bleibt zu sehen (#2108)", async ({ page }) => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  await page.setViewportSize({ width: 375, height: 812 });
  // Seit der Knopf der Zeile immer `btn btn-sm` ist, sagt das nur noch der Text
  await page.setContent(`<html data-theme="wald"><style>${css}</style><body>${MAHNLISTE}</body></html>`);
  await expect(page.getByText("Frist läuft bis 04.12.2026")).toBeVisible();
  // Ohne Kopf der Tabelle: Was die Zellen bedeuten, sagen sie am Handy selbst
  await expect(page.locator(".table-row.head")).toBeHidden();
});

for (const breite of [375, 320]) {
  test(`Mahnliste am Handy (${breite} px): Nummer als Link und Tage überfällig in jeder Zeile, nichts ragt über die Trennlinie (#2185)`, async ({ page }) => {
    const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
    await page.setViewportSize({ width: breite, height: 812 });
    await page.setContent(`<html data-theme="wald"><style>${css}</style><body>${MAHNLISTE}</body></html>`);
    const zeilen = page.locator(".table-row.dunning-cols:not(.head)");
    await expect(zeilen).toHaveCount(2);
    for (const [i, [nummer, tage]] of [
      ["RE-2026-0003", "26 Tage überfällig"],
      ["RE-2026-0001", "30 Tage überfällig"],
    ].entries()) {
      const zeile = zeilen.nth(i);
      await expect(zeile.getByRole("link", { name: nummer })).toBeVisible();
      await expect(zeile.locator(":scope > :nth-child(3)")).toHaveText(new RegExp(`^${tage}`));
      await expect(zeile.locator(".overdue-word")).toBeVisible();
      // Alle sechs Zellen sind zu sehen, bleiben innerhalb ihrer Zeile, überdecken sich nicht und laufen nicht seitlich über
      const befunde = await zeile.evaluate((row) => {
        const r = row.getBoundingClientRect();
        const zellen = [...row.children];
        const boxen = zellen.map((c) => c.getBoundingClientRect());
        const fehler = zellen.flatMap((c, j) => (getComputedStyle(c).display === "none" ? [`Zelle ${j + 1} ausgeblendet`] : []));
        boxen.forEach((b, j) => {
          if (b.top < r.top - 0.5 || b.bottom > r.bottom + 0.5 || b.left < r.left - 0.5 || b.right > r.right + 0.5)
            fehler.push(`Zelle ${j + 1} ragt aus der Zeile`);
          if (zellen[j]!.scrollWidth > zellen[j]!.clientWidth + 1) fehler.push(`Zelle ${j + 1} läuft seitlich über`);
          boxen.slice(j + 1).forEach((c, k) => {
            if (b.left < c.right - 0.5 && c.left < b.right - 0.5 && b.top < c.bottom - 0.5 && c.top < b.bottom - 0.5)
              fehler.push(`Zellen ${j + 1} und ${j + k + 2} überdecken sich`);
          });
        });
        return fehler;
      });
      expect(befunde, nummer).toEqual([]);
    }
  });
}

test("Mahnliste am Handy (320 px) in der Karte: Die Rechnungsnummer bricht neben dem breitesten Knopf nicht um (#2185)", async ({ page }) => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  await page.setViewportSize({ width: 320, height: 812 });
  // Rahmen wie in der App: Innenabstand von .main und .card, sonst hat die Zeile 60 px mehr Platz
  await page.setContent(
    `<html data-theme="wald"><style>${css}</style><body><div class="shell"><main class="main"><section class="card">${MAHNLISTE}</section></main></div></body></html>`,
  );
  const nummer = page.locator(".table-row.dunning-cols:not(.head)").first().getByRole("link", { name: "RE-2026-0003" });
  await expect(nummer).toBeVisible();
  expect(await nummer.evaluate((a) => a.getClientRects().length)).toBe(1);
});

test("Mahnliste am Laptop: Tage ohne „überfällig“, das sagt der Kopf der Spalte (#2185)", async ({ page }) => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setContent(`<html data-theme="wald"><style>${css}</style><body>${MAHNLISTE}</body></html>`);
  await expect(page.locator(".table-row.head").getByText("Überfällig")).toBeVisible();
  const zelle = page.locator(".table-row.dunning-cols:not(.head)").first().locator(":scope > :nth-child(3)");
  await expect(zelle.locator(".overdue-word")).toBeHidden();
  await expect(zelle.getByText("fällig 03.11.2026")).toBeVisible();
});
