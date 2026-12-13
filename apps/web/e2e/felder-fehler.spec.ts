import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * Ein Feld mit Fehler (`aria-invalid`) trägt den Rahmen in --danger-ink, gleich welches Bauteil; mit Fokus den Ring in
 * --accent auf dem eigenen Rahmen, gesperrt den blassen Rahmen (DESIGN.md › Felder, #2917). Braucht keinen Server: die Regeln kommen direkt aus
 * styles.css wie in knoepfe.spec.ts, das Markup so, wie die Bauteile es ausgeben.
 */
const FELDER: { name: string; html: string }[] = [
  { name: "Textfeld", html: `<div class="field"><label for="f">Name</label><input id="f" data-ziel></div>` },
  { name: "Auswahlliste", html: `<div class="field"><label for="f">Art</label><select id="f" data-ziel><option>Rechnung</option></select></div>` },
  { name: "mehrzeiliges Feld", html: `<div class="field"><label for="f">Text</label><textarea id="f" data-ziel></textarea></div>` },
  { name: "Datumsfeld", html: `<div class="field"><label for="f">Datum</label><div class="datumfeld"><input id="f" data-ziel></div></div>` },
  { name: "Combobox", html: `<div class="field"><label for="f">Kunde</label><div class="combobox"><input id="f" role="combobox" data-ziel></div></div>` },
  { name: "Select", html: `<div class="field"><span>Steuer</span><button type="button" class="select-button" data-ziel>Regulär</button></div>` },
  { name: "Monatsauswahl", html: `<div class="field"><span>Monat</span><button type="button" class="month-picker-trigger" data-ziel>Juni 2026</button></div>` },
  { name: "Feld einer Position", html: `<div class="line-row"><input aria-label="Menge" data-ziel></div>` },
  { name: "Auswahl einer Position", html: `<div class="line-row"><select aria-label="Einheit" data-ziel><option>Stück</option></select></div>` },
  { name: "Beschreibung einer Position", html: `<div class="line-row"><textarea class="line-detail" aria-label="Beschreibung" data-ziel></textarea></div>` },
  {
    name: "Zusatztext im Lieferschein",
    html: `<div class="delivery-lines"><div class="field"><label for="f">Zusatztext</label><textarea id="f" class="line-detail" data-ziel></textarea></div></div>`,
  },
  { name: "Kennzahl", html: `<div class="kz-row"><input aria-label="Kz 81" data-ziel></div>` },
  { name: "Feld einer Belegzeile", html: `<div><input class="zeilen-feld" aria-label="Betrag" data-ziel></div>` },
];

/** Farbe eines Tokens an der Stelle des Felds, wie der Browser sie aufgelöst ausgibt (Positionen mischen ihren Rahmen) */
const tokenFarbe = (feld: Locator, token: string) =>
  feld.evaluate((el, name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    el.parentElement?.append(probe);
    const farbe = getComputedStyle(probe).color;
    probe.remove();
    return farbe;
  }, token);

const rahmen = (feld: Locator) => feld.evaluate((el) => getComputedStyle(el).borderTopColor);

async function zeigen(page: Page, css: string, mode: string, html: string): Promise<Locator> {
  await page.setContent(`<html data-theme="wald" data-mode="${mode}"><style>${css}</style><body><main style="padding: 16px">${html}</main></body></html>`);
  // Ohne Übergang, sonst misst der Test eine Zwischenfarbe
  await page.addStyleTag({ content: "* { transition: none !important; }" });
  return page.locator("[data-ziel]");
}

for (const mode of ["light", "dark"]) {
  test(`Felder mit Fehler: Rahmen in --danger-ink, mit Fokus der Ring in --accent, gesperrt blass (Modus ${mode})`, async ({ page }) => {
    const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
    for (const { name, html } of FELDER) {
      const feld = await zeigen(page, css, mode, html);
      expect(await rahmen(feld), `${name}: ohne Fehler`).toBe(await tokenFarbe(feld, "--control-border"));
      await feld.evaluate((el) => el.setAttribute("aria-invalid", "true"));
      expect(await rahmen(feld), `${name}: mit Fehler`).toBe(await tokenFarbe(feld, "--danger-ink"));

      // Mit der Tastatur, damit :focus-visible sicher greift
      await page.keyboard.press("Tab");
      expect(await feld.evaluate((el) => el === document.activeElement && el.matches(":focus-visible")), `${name}: Fokus`).toBe(true);
      // Der Ring liegt auf dem Rahmen, der dabei --accent annimmt, statt als zweiter Rahmen neben dem roten (DESIGN.md › Knöpfe)
      const ring = await feld.evaluate((el) => {
        const stil = getComputedStyle(el);
        return { farbe: stil.outlineColor, art: stil.outlineStyle, breite: stil.outlineWidth, abstand: stil.outlineOffset, rahmen: stil.borderTopColor };
      });
      const akzent = await tokenFarbe(feld, "--accent");
      expect(ring, `${name}: Ring mit Fokus`).toEqual({ farbe: akzent, art: "solid", breite: "2px", abstand: "-1px", rahmen: akzent });

      await feld.evaluate((el) => el.setAttribute("disabled", ""));
      expect(await rahmen(feld), `${name}: gesperrt mit Fehler`).toBe(await tokenFarbe(feld, "--line"));
    }
  });
}

test("ausgelesener Wert mit Fehler: durchgezogen in --danger-ink statt gestrichelt, gesperrt wie ohne Fehler", async ({ page }) => {
  const css = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const feld = await zeigen(
    page,
    css,
    "light",
    `<table class="summen-tabelle"><tbody><tr><td><input class="zeilen-feld num summen-feld ausgelesen" aria-label="Gesamt laut Beleg" data-ziel></td></tr></tbody></table>`,
  );
  const stil = () => feld.evaluate((el) => ({ farbe: getComputedStyle(el).borderTopColor, art: getComputedStyle(el).borderTopStyle }));
  expect(await stil()).toEqual({ farbe: await tokenFarbe(feld, "--ausgelesen-line"), art: "dashed" });
  await feld.evaluate((el) => el.setAttribute("aria-invalid", "true"));
  expect(await stil()).toEqual({ farbe: await tokenFarbe(feld, "--danger-ink"), art: "solid" });
  // Gesperrt, etwa während „Neu auslesen“ nach einem Rest beim Buchen: wie gesperrt ohne Fehler, getönt und gestrichelt
  await feld.evaluate((el) => el.removeAttribute("aria-invalid"));
  await feld.evaluate((el) => el.setAttribute("disabled", ""));
  const gesperrt = await stil();
  await feld.evaluate((el) => el.setAttribute("aria-invalid", "true"));
  expect(await stil(), "gesperrt mit Fehler").toEqual(gesperrt);
});
