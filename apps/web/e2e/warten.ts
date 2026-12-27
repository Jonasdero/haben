import { expect, type Locator, type Page, type Request } from "@playwright/test";

/*
 * Warten auf Ereignisse statt auf feste Zeit (docs/entwicklung.md, Tests). Für Prüfungen, dass etwas nicht passiert:
 * erst abwarten, was es auslösen würde, dann sofort prüfen.
 */

/**
 * Wartet, bis die Seite abgearbeitet hat, was bis jetzt angestoßen ist: einige Runden über MessageChannel, wo React
 * seine Updates einplant. Geht auch mit `page.clock`, denn MessageChannel verfälscht die Uhr nicht.
 */
export async function abgearbeitet(page: Page, runden = 5): Promise<void> {
  await page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) {
      await new Promise<void>((weiter) => {
        const kanal = new MessageChannel();
        kanal.port1.onmessage = () => weiter();
        kanal.port2.postMessage(null);
      });
    }
  }, runden);
}

/** Wartet `anzahl` Bilder ab; Übergänge melden ihren Start (transitionrun) spätestens im Bild nach der Änderung */
export async function bilder(page: Page, anzahl = 2): Promise<void> {
  await page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((weiter) => requestAnimationFrame(weiter));
  }, anzahl);
  await abgearbeitet(page);
}

/**
 * Arbeitet in `feld` weiter, während eine Aktion läuft. Die neue Rollposition kennt der Router erst nach dem nächsten Bild;
 * sind die Daten der Seite vorher da, stellt er die alte her
 */
export async function weiterIn(page: Page, feld: Locator): Promise<void> {
  await feld.focus();
  await bilder(page);
}

/** Der Fokus liegt auf `element` und das Element im Fenster, erst nach zwei Bildern geprüft: Einem Knopf, der gesperrt wird oder verschwindet, nimmt Chromium den Fokus erst beim nächsten Zeichnen */
export async function fokusAuf(page: Page, element: Locator): Promise<void> {
  await expect(element).toBeVisible();
  await bilder(page);
  await expect(element).toBeFocused();
  await expect(element).toBeInViewport({ ratio: 1 });
}

/**
 * Rollt ganz nach unten und wartet, bis die Seite nach einigen Bildern noch dort steht. Nach einem Wechsel der Breite baut
 * sie sich in mehreren Schritten um: Der Editor nimmt die angeheftete Vorschau erst weg, wenn sein ResizeObserver die neue
 * Breite meldet, und wird am Handy danach über 1.000 px höher. Wer davor rollt, steht nicht mehr am Ende (#4072)
 */
export async function ganzNachUnten(page: Page): Promise<void> {
  const rest = async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await bilder(page, 5);
    return page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY);
  };
  await expect.poll(rest, { message: "Die Seite steht ganz unten", intervals: [50] }).toBeLessThanOrEqual(1);
}

/**
 * Wartet, bis ein Abschnitt (`EinklappAbschnitt`, Klasse `.form-section-zu`) ganz aufgeklappt ist: `open` ist sofort wahr, der
 * Inhalt gleitet danach noch 0,2 s auf (`::details-content`) und ist bis dahin unten abgeschnitten. Ein Klick auf ein Feld im
 * abgeschnittenen Teil trifft, was unter dem Abschnitt liegt, auch wenn Playwright das Ziel für stabil hält, denn es bewegt sich
 * nicht (#3001). `getAnimations()` listet diesen Übergang in Chromium nicht; `overflow-y` springt erst an seinem Ende von `clip`
 * um. Ohne Übergang ist ein Abschnitt sofort fertig.
 */
export async function aufgeklappt(details: Locator): Promise<void> {
  await expect(details).toHaveJSProperty("open", true);
  await expect.poll(() => details.evaluate((element) => getComputedStyle(element, "::details-content").overflowY), { intervals: [50] }).not.toBe("clip");
}

/**
 * Verfolgt die Aufrufe von Server-Functions ab jetzt; `fertig()` wartet, bis mindestens einer kam (mit `keinerNoetig`
 * auch ohne) und keiner mehr offen ist, und arbeitet danach die Seite ab
 */
export function serverAufrufe(page: Page) {
  const offen = new Set<Request>();
  let gesehen = 0;
  const rein = (anfrage: Request) => {
    if (!new URL(anfrage.url()).pathname.startsWith("/_serverFn/")) return;
    offen.add(anfrage);
    gesehen += 1;
  };
  const raus = (anfrage: Request) => offen.delete(anfrage);
  page.on("request", rein);
  page.on("requestfinished", raus);
  page.on("requestfailed", raus);
  return {
    async fertig({ keinerNoetig = false } = {}): Promise<void> {
      await expect.poll(() => (keinerNoetig || gesehen > 0) && offen.size === 0).toBe(true);
      page.off("request", rein);
      page.off("requestfinished", raus);
      page.off("requestfailed", raus);
      await abgearbeitet(page);
    },
  };
}

/** Hält Anfragen an Server-Funktionen zurück, bis `freigeben()` läuft; mit `nurLaden` geht durch, was schreibt (POST) */
export async function anhalten(page: Page, { nurLaden = false } = {}): Promise<() => Promise<void>> {
  const frei = Promise.withResolvers<void>();
  await page.route("**/_serverFn/**", async (route) => {
    if (!nurLaden || route.request().method() === "GET") await frei.promise;
    await route.continue();
  });
  return async () => {
    frei.resolve();
    // Erst wenn die angehaltenen Anfragen weitergelaufen sind; sonst trifft route.continue() eine schon abgemeldete Route
    await page.unrouteAll({ behavior: "wait" });
  };
}

/** Wartet, bis React die Seite im Browser hydriert hat (routes/__root.tsx setzt dann data-bereit), ohne die 500 ms von networkidle */
export async function warteAufHydrierung(page: Page): Promise<void> {
  await page.locator('html[data-bereit="1"]').waitFor();
}

export async function gehe(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await warteAufHydrierung(page);
}

type Router = { state: { status: string } };

/**
 * Nach einer Navigation im Browser (Link, Formular, navigate): Die Seite war schon hydriert, und der Router setzt die
 * neue Adresse, bevor deren Daten geladen sind. Wartet deshalb auch, bis er wieder ruht.
 */
export async function warteAufSeite(page: Page): Promise<void> {
  await warteAufHydrierung(page);
  await page.waitForFunction(() => (window as { __TSR_ROUTER__?: Router }).__TSR_ROUTER__?.state.status === "idle");
}

/**
 * Führt die Aktion aus und wartet, bis die Server-Functions fertig sind, die sie anstößt (Speichern, Buchen). Mit
 * `keinerNoetig` für Prüfungen, dass keiner kommt: Erst arbeitet die Seite ab, was die Aktion angestoßen hat.
 */
export async function mitServerAufrufen(page: Page, aktion: () => Promise<unknown>, { keinerNoetig = false } = {}): Promise<void> {
  const aufrufe = serverAufrufe(page);
  await aktion();
  if (keinerNoetig) await abgearbeitet(page);
  await aufrufe.fertig({ keinerNoetig });
}
