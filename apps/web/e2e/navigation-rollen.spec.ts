import { readFile, writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { THEMES } from "../src/lib/theme.ts";

/**
 * Ist die Navigation höher als das Fenster, rollen am Desktop nur die Menüpunkte (.nav-body); die Marke mit dem
 * Firmennamen bleibt stehen. Die Leiste ist schmal, sitzt an der Kante der Navigation und hebt sich mit mindestens
 * 3 : 1 von --nav ab (WCAG 2.2, 1.4.11). Mit dem CSS der App in einer eigenen Seite, braucht keinen Server.
 */

/** Ein Menüpunkt wie in NavMenu.tsx: 18px-Symbol vor dem Text, auf Wunsch der aktive */
const punkt = (text: string, aktiv = false) =>
  `<a class="nav-link" href="#"${aktiv ? ' data-status="active"' : ""}><svg width="18" height="18" style="flex-shrink: 0"></svg>${text}</a>`;
const punkte = (anzahl: number) => Array.from({ length: anzahl }, (_, i) => punkt(`Punkt ${i + 1}`)).join("");

async function navigationLaden(page: Page, theme = "wald", mode = "light", eingeklappt = false, links = punkte(40)): Promise<void> {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  // Beide Fassungen wie in NavMenu.tsx (NavVarianten), CSS zeigt eine
  const variante = eingeklappt ? "nav-variante-rail" : "nav-variante-voll";
  await page.setContent(
    `<html data-theme="${theme}" data-mode="${mode}"${eingeklappt ? ' data-nav="collapsed"' : ""}><head><style>${css}</style><style>${await schrift()}</style></head><body><div class="shell"><nav class="nav">
      <a class="brand" href="#"><span class="brand-text">Haben<span class="brand-firma">Muster GmbH</span></span></a>
      <button type="button" class="btn btn-icon nav-search-btn"><span class="nav-search-label">Suche</span><span class="kuerzel nav-kbd"><kbd>Strg</kbd><kbd>K</kbd></span></button>
      <div class="nav-body"><div class="nav-variante ${variante}">${links}<div class="nav-spacer"></div><div class="nav-foot${eingeklappt ? " nav-foot-rail" : ""}"><a class="nav-link" href="#">Abmelden</a></div>
        <button type="button" class="nav-link nav-collapse-btn"><span class="nav-collapse-label">Einklappen</span><span class="kuerzel nav-kbd"><kbd>Strg</kbd><kbd>B</kbd></span></button></div></div>
    </nav><main class="main"></main></div></body></html>`,
  );
  await page.evaluate(() => Promise.all(["14px", "500 14px", "13px"].map((font) => document.fonts.load(`${font} "IBM Plex Probe"`))));
}

/**
 * IBM Plex Sans als data-URL: Die Adressen in styles.css (@fontsource/…) löst erst Vite auf. Ohne die echte Schrift
 * misst der Test die Ersatzschrift, und ob „Auftragsbestätigungen“ in eine Zeile passt, hängt an der Schrift
 */
async function schrift(): Promise<string> {
  const datei = (gewicht: number) =>
    readFile(new URL(`../node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-${gewicht}-normal.woff2`, import.meta.url), "base64");
  const [normal, mittel] = await Promise.all([datei(400), datei(500)]);
  return `@font-face { font-family: "IBM Plex Probe"; font-weight: 400; src: url(data:font/woff2;base64,${normal}) format("woff2"); }
    @font-face { font-family: "IBM Plex Probe"; font-weight: 500; src: url(data:font/woff2;base64,${mittel}) format("woff2"); }
    :root { --sans: "IBM Plex Probe"; }`;
}

for (const eingeklappt of [false, true]) {
  test(`am Desktop rollen nur die Menüpunkte, die Marke bleibt stehen${eingeklappt ? " (eingeklappt)" : ""}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await navigationLaden(page, "wald", "light", eingeklappt);
    const markeVorher = await page.locator(".brand").boundingBox();
    const sucheVorher = await page.locator(".nav-search-btn").boundingBox();
    await page.getByRole("link", { name: "Abmelden" }).focus();
    const gemessen = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>(".nav")!;
      const body = document.querySelector<HTMLElement>(".nav-body")!;
      const abmelden = [...body.querySelectorAll<HTMLElement>(".nav-link")].at(-1)!.getBoundingClientRect();
      return {
        navRollt: nav.scrollTop,
        bodyRollt: body.scrollTop > 0,
        abmeldenSichtbar: abmelden.bottom <= innerHeight,
        leisteAnDerKante: Math.round(body.getBoundingClientRect().right) === Math.round(nav.getBoundingClientRect().right),
        breite: getComputedStyle(body).scrollbarWidth,
      };
    });
    expect(gemessen).toEqual({ navRollt: 0, bodyRollt: true, abmeldenSichtbar: true, leisteAnDerKante: true, breite: "thin" });
    expect(await page.locator(".brand").boundingBox()).toEqual(markeVorher);
    // Die Schnellsuche steht über dem rollenden Bereich und rollt nicht mit; eingeklappt passt sie als Lupe in die Leiste
    expect(await page.locator(".nav-search-btn").boundingBox()).toEqual(sucheVorher);
    if (eingeklappt) {
      const passt = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>(".nav")!.getBoundingClientRect();
        const suche = document.querySelector<HTMLElement>(".nav-search-btn")!.getBoundingClientRect();
        return { navBreite: nav.width, suche: suche.width, drin: suche.left >= nav.left && suche.right <= nav.right };
      });
      expect(passt).toEqual({ navBreite: 64, suche: 40, drin: true });
    }
  });
}

test("die eingeklappte Desktop-Navigation zeigt nur die senkrechte Bildlaufleiste", async ({ playwright }, testInfo) => {
  const browser = await playwright.chromium.launch({ ...testInfo.project.use.launchOptions, ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 600 } });
    await navigationLaden(page, "wald", "light", true);
    const leisten = await page.locator(".nav-body").evaluate((body: HTMLElement) => ({
      senkrecht: body.offsetWidth - body.clientWidth,
      waagrecht: body.offsetHeight - body.clientHeight,
    }));
    expect(leisten.senkrecht).toBeGreaterThan(0);
    expect(leisten.waagrecht).toBe(0);
  } finally {
    await browser.close();
  }
});

// Ohne --hide-scrollbars hat Chromium eine echte Leiste. Sie steht im freien Rand der Navigation: Die Menüpunkte sind
// gleich breit, ob die Navigation rollt oder nicht, und schließen bündig mit der Schnellsuche ab. Der aktive Punkt
// „Auftragsbestätigungen“ (mittel, das längste Wort im Menü) steht in einer Zeile, rechts bleiben 4px für den
// Fokusring (2px Linie, 2px Abstand), und die Kürzel von Suche und Einklappen bilden eine Kante
test("die Leiste nimmt den Menüpunkten keine Breite", async ({ playwright }, testInfo) => {
  const browser = await playwright.chromium.launch({ ...testInfo.project.use.launchOptions, ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 600 } });
    const messen = () =>
      page.evaluate(() => {
        const body = document.querySelector<HTMLElement>(".nav-body")!;
        const suche = document.querySelector<HTMLElement>(".nav-search-btn")!.getBoundingClientRect();
        const aktiv = body.querySelector<HTMLElement>(".nav-link[data-status='active']")!;
        const punkt = aktiv.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(aktiv.lastChild!);
        const kuerzelRechts = (selektor: string) => document.querySelector(`${selektor} .nav-kbd`)!.getBoundingClientRect().right;
        return {
          leiste: body.offsetWidth - body.clientWidth,
          rollt: body.scrollHeight > body.clientHeight,
          links: punkt.left - suche.left,
          rechts: punkt.right - suche.right,
          zeilen: new Set([...text.getClientRects()].map((zeile) => Math.round(zeile.top))).size,
          fokusRaum: body.getBoundingClientRect().left + body.clientLeft + body.clientWidth - punkt.right >= 4,
          kuerzelVersatz: kuerzelRechts(".nav-collapse-btn") - kuerzelRechts(".nav-search-btn"),
        };
      });
    const erwartet = { links: 0, rechts: 0, zeilen: 1, fokusRaum: true, kuerzelVersatz: 0 };
    // Dunkel hat die Navigation rechts eine Kante, die Zeilen werden um sie schmaler
    for (const mode of ["light", "dark"]) {
      await navigationLaden(page, "wald", mode, false, punkt("Auftragsbestätigungen", true) + punkte(40));
      const rollend = await messen();
      expect(rollend.leiste, mode).toBeGreaterThan(0);
      expect(rollend, mode).toMatchObject({ rollt: true, ...erwartet });
      await navigationLaden(page, "wald", mode, false, punkt("Auftragsbestätigungen", true));
      expect(await messen(), mode).toMatchObject({ rollt: false, ...erwartet });
    }
  } finally {
    await browser.close();
  }
});

/** Schriftglättung wie die meisten Linux-Desktops (fontconfig: hintslight, Graustufen); Chromium hintet damit die Schrift */
const HINTSLIGHT = `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <match target="font"><edit name="antialias" mode="assign"><bool>true</bool></edit><edit name="hinting" mode="assign"><bool>true</bool></edit>
    <edit name="hintstyle" mode="assign"><const>hintslight</const></edit><edit name="rgba" mode="assign"><const>none</const></edit></match>
</fontconfig>`;

// IBM Plex Sans hat für 400 und 500 je eine Datei mit eigenen Hinting-Anweisungen. Unter Linux mit hintslight rundete
// Chromium die Versalhöhe bei 14px verschieden (400: 11px, 500: 10px): Der angeklickte Menüpunkt wurde fetter und
// zugleich kleiner. Erste und letzte Pixelzeile des „R“ stehen aktiv wie nicht aktiv an derselben Stelle
test("der aktive Menüpunkt wird nur fetter, nicht kleiner (Linux, hintslight)", async ({ playwright }, testInfo) => {
  const fontconfig = testInfo.outputPath("fonts.conf");
  await writeFile(fontconfig, HINTSLIGHT);
  const browser = await playwright.chromium.launch({ ...testInfo.project.use.launchOptions, env: { ...process.env, FONTCONFIG_FILE: fontconfig } });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 600 }, deviceScaleFactor: 1 });
    await navigationLaden(page, "wald", "dark", false, punkt("Rechnungen") + punkt("Rechnungen", true));
    const zeilen = async (index: number) => {
      const box = (await page.locator(".nav-body .nav-link").nth(index).boundingBox())!;
      // Nur das „R“: 12px Innenabstand, 18px Symbol und 12px Abstand vor dem Text, das „h“ reicht in beiden Stärken gleich hoch
      const bild = await page.screenshot({ clip: { x: box.x + 42, y: box.y, width: 8, height: box.height } });
      // Pixelzeilen mit Schrift: heller als die Mitte zwischen Fläche (links oben) und hellstem Pixel, so zählt die graue
      // Schrift auf --nav wie die weiße auf --nav-active
      return page.evaluate(async (png) => {
        const pixel = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const leinwand = new OffscreenCanvas(pixel.width, pixel.height).getContext("2d")!;
        leinwand.drawImage(pixel, 0, 0);
        const { data, width, height } = leinwand.getImageData(0, 0, pixel.width, pixel.height);
        const rot = (x: number, y: number) => data[(y * width + x) * 4]!;
        const flaeche = rot(0, 0);
        const schwelle = (flaeche + Math.max(...data.filter((_, i) => i % 4 === 0))) / 2;
        const ys = Array.from({ length: height }, (_, y) => y);
        const mitSchrift = ys.filter((y) => Array.from({ length: width }, (_, x) => rot(x, y)).some((wert) => wert > schwelle));
        return { oben: mitSchrift[0], unten: mitSchrift.at(-1) };
      }, bild.toString("base64"));
    };
    expect(await zeilen(1)).toEqual(await zeilen(0));
  } finally {
    await browser.close();
  }
});

// Mit Zoom oder Skalierung ist das Fenster auch zwischen 860 und 861 CSS-Pixel breit (hier 1,17-fach: 860,68). Dort
// darf keine der beiden Regeln fehlen, sonst schneidet .nav ab, .nav-body rollt nicht und mit Maus oder Touchpad ist
// der Fuß unerreichbar
test("auch zwischen 860 und 861 Pixel Breite rollt die Navigation bis zum Fuß", async ({ playwright }) => {
  const browser = await playwright.chromium.launch({ args: ["--force-device-scale-factor=1.17", "--window-size=860,600"] });
  try {
    const page = await (await browser.newContext({ viewport: null, deviceScaleFactor: undefined })).newPage();
    await navigationLaden(page);
    await page.mouse.move(100, 300);
    // mouse.wheel wartet nicht, bis Chromium gerollt hat (das geschieht erst in einem späteren Frame), deshalb messen, bis der Fuß sichtbar ist.
    // Vor jeder Messung erneut drehen: Ein einzelnes Rad direkt nach dem Laden setzte Chromium in der CI unter Last manchmal nicht um, gerollt war dann nichts
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 5000);
        return page.evaluate(() => {
          const breite = document.documentElement.getBoundingClientRect().width;
          const links = [...document.querySelectorAll<HTMLElement>(".nav-body .nav-link")];
          return { zwischen: breite > 860 && breite < 861, abmeldenSichtbar: links.at(-1)!.getBoundingClientRect().bottom <= innerHeight };
        });
      })
      .toEqual({ zwischen: true, abmeldenSichtbar: true });
  } finally {
    await browser.close();
  }
});

test("am Handy rollt das offene Menü, die Leiste darüber nicht", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await navigationLaden(page);
  await page.locator(".nav").evaluate((nav) => nav.classList.add("open"));
  const gemessen = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>(".nav")!;
    const body = document.querySelector<HTMLElement>(".nav-body")!;
    return { nav: getComputedStyle(nav).overflowY, body: getComputedStyle(body).overflowY, rollbar: body.scrollHeight > body.clientHeight };
  });
  expect(gemessen).toEqual({ nav: "visible", body: "auto", rollbar: true });
});

for (const mode of ["light", "dark"]) {
  test(`Daumen der Leiste mit mindestens 3 : 1 gegen die Navigation (Modus ${mode})`, async ({ page }) => {
    const zuWenig: string[] = [];
    for (const { id } of THEMES) {
      await navigationLaden(page, id, mode);
      const kontrast = await page.evaluate(() => {
        const lum = (c: number[]) => {
          const [r, g, b] = c.map((v) => {
            const x = v / 255;
            return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        // Die Farbe des Daumens über ein Probeelement in rgb() auflösen lassen, color-mix ergibt sonst color(srgb …)
        const probe = document.createElement("canvas").getContext("2d")!;
        const daumen = getComputedStyle(document.querySelector(".nav-body")!).scrollbarColor.split(/\s(?![^(]*\))/)[0]!;
        probe.fillStyle = getComputedStyle(document.querySelector(".nav")!).backgroundColor;
        probe.fillRect(0, 0, 1, 1);
        probe.fillStyle = daumen;
        probe.fillRect(0, 0, 1, 1);
        const sichtbar = [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        const nav = (getComputedStyle(document.querySelector(".nav")!).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
        const [hell, dunkel] = [lum(sichtbar), lum(nav)].sort((x, y) => y - x);
        return (hell! + 0.05) / (dunkel! + 0.05);
      });
      if (kontrast < 3) zuWenig.push(`${id} ${mode}: ${kontrast.toFixed(2)} : 1`);
    }
    expect(zuWenig).toEqual([]);
  });
}
