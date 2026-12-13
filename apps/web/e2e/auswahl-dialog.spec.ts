import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { neuenKontaktOeffnen } from "./einrichtung.ts";
import { editorAbschnittOeffnen } from "./editor-abschnitte.ts";
import { gehe } from "./warten.ts";

/**
 * Die aufgeklappte Liste (components/OptionList.tsx) liegt als Popover in der obersten Ebene, am Feld per CSS Anchor
 * Positioning (#2222): Kein rollender Bereich schneidet sie ab, auch nicht das Formular eines Dialogs. Geprüft an der echten
 * Stelle „Land“ im Dialog „Neuen Kunden anlegen“ (Combobox) und an „Umsatzsteuer“ in der Rechnung (Select).
 */

test.use({ storageState: SESSION });

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
/**
 * Niedriges Fenster: Der Dialog rollt, und neben dem Feld ist im Formular weniger Platz als die Liste braucht. „handy“ ist
 * schmal, aber über 640px: Darunter öffnet die Liste als Blatt von unten (auswahl-blatt.spec.ts)
 */
const NIEDRIG = { desktop: { width: 1280, height: 600 }, handy: { width: 700, height: 600 } } as const;

const rahmen = async (element: Locator) => (await element.boundingBox())!;

/** Die Liste hinter `aria-controls` des Felds und ihr Popover */
function liste(feld: Locator) {
  const page = feld.page();
  const listbox = page.getByRole("listbox", { name: "Treffer" });
  return { listbox, popover: page.locator(".combobox-popup").filter({ has: listbox }) };
}

async function landImDialog(page: Page) {
  await gehe(page, "/rechnungen/neu");
  await neuenKontaktOeffnen(page);
  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await expect(dialog).toBeVisible();
  return { dialog, feld: dialog.getByRole("combobox", { name: "Land", exact: true }), formular: dialog.locator("form").first() };
}

/** Das Formular des Dialogs so rollen, dass das Feld mittig zwischen Titel und stehender Knopfzeile steht */
async function feldMittig(feld: Locator) {
  await feld.evaluate((element) => {
    const form = element.closest("dialog")!.querySelector<HTMLElement>(":scope > form")!;
    const leiste = form.querySelector(":scope > .actions:last-child")!;
    const r = element.getBoundingClientRect();
    form.scrollTop += (r.top + r.bottom) / 2 - (form.getBoundingClientRect().top + leiste.getBoundingClientRect().top) / 2;
  });
}

/** Ist der Punkt wirklich die Liste, nicht abgeschnitten oder verdeckt? */
const trifftListe = (popover: Locator, x: number, y: number) =>
  popover.evaluate((element, [px, py]) => element.contains(document.elementFromPoint(px!, py!)), [x, y]);

for (const modus of ["hell", "dunkel"] as const) {
  for (const geraet of ["desktop", "handy"] as const) {
    test(`Land im rollenden Dialog (${modus}, ${geraet}): Liste ganz zu sehen, auch über den Rand des Formulars, axe ohne Befund`, async ({ page }) => {
      await page.addInitScript((m) => localStorage.setItem("haben-modus", m), modus);
      await page.setViewportSize(NIEDRIG[geraet]);
      const { dialog, feld, formular } = await landImDialog(page);
      await feldMittig(feld);
      await feld.click();
      const { listbox, popover } = liste(feld);
      await expect(listbox).toBeVisible();
      expect(await popover.evaluate((element) => element.matches(":popover-open"))).toBe(true);

      const p = await rahmen(popover);
      const f = await rahmen(formular);
      // Im Fenster, ganz zu sehen bis an die Kanten, und über den Rand des rollenden Formulars hinaus
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y + p.height).toBeLessThanOrEqual(NIEDRIG[geraet].height);
      expect(p.y < f.y || p.y + p.height > f.y + f.height).toBe(true);
      expect(await trifftListe(popover, p.x + p.width / 2, p.y + 3)).toBe(true);
      expect(await trifftListe(popover, p.x + p.width / 2, p.y + p.height - 3)).toBe(true);
      // So hoch wie die Liste darf (min(320px, 50dvh)) oder bis kurz vor den Fensterrand (4px Rand, 2px Luft)
      const hoehe = NIEDRIG[geraet].height;
      expect(p.height >= Math.min(320, hoehe / 2) - 1 || p.y + p.height >= hoehe - 7 || p.y <= 7).toBe(true);

      // Die Lage im Top-Layer ändert das DOM nicht: aria-controls und aria-activedescendant zeigen in die Liste
      const controls = (await feld.getAttribute("aria-controls"))!;
      const aktiv = (await feld.getAttribute("aria-activedescendant"))!;
      expect(await page.locator(`[id="${controls}"]`).locator(`[id="${aktiv}"]`).count()).toBe(1);
      expect(await dialog.locator(".combobox-popup").count()).toBe(1);

      const { violations } = await new AxeBuilder({ page }).include("dialog").withTags(WCAG).analyze();
      expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${v.help} → ${n.target.join(" ")}`))).toEqual([]);
    });
  }
}

test("Rollen bei offener Liste: Sie folgt dem Feld und schließt, wenn es hinter der Knopfzeile verschwindet; Tab übernimmt dann nichts", async ({ page }) => {
  await page.setViewportSize(NIEDRIG.desktop);
  const { feld, formular } = await landImDialog(page);
  await feldMittig(feld);
  await feld.click();
  const { popover } = liste(feld);
  await expect(popover).toBeVisible();
  const abstand = async () => {
    const [p, f] = [await rahmen(popover), await rahmen(feld)];
    // Unter dem Feld oder darüber, je 4px Abstand
    return Math.min(Math.abs(p.y - (f.y + f.height)), Math.abs(f.y - (p.y + p.height)));
  };
  expect(await abstand()).toBeLessThanOrEqual(5);
  await formular.evaluate((form) => {
    form.scrollTop += 40;
  });
  await expect.poll(abstand).toBeLessThanOrEqual(5);
  await expect(feld).toHaveAttribute("aria-expanded", "true");

  // Ganz hinter der stehenden Knopfzeile, noch im rollenden Formular: Die Liste schließt. Nur ausgeblendet ließe sie sich
  // weiter bedienen, und Tab übernähme einen Treffer, den niemand sieht
  await page.keyboard.press("ArrowDown");
  await expect(feld).toHaveAttribute("aria-activedescendant", /.+/);
  const land = page.locator('input[name="land"]');
  const vorherLand = await land.inputValue();
  const vorher = await formular.evaluate((form) => form.scrollTop);
  await feld.evaluate((element) => {
    const form = element.closest("form")!;
    const leiste = form.querySelector(":scope > .actions:last-child")!.getBoundingClientRect();
    const r = element.getBoundingClientRect();
    form.scrollTop -= (leiste.top + leiste.bottom) / 2 - (r.top + r.bottom) / 2;
  });
  expect(
    await feld.evaluate((element) => {
      const r = element.getBoundingClientRect();
      const form = element.closest("form")!.getBoundingClientRect();
      const leiste = element.closest("form")!.querySelector(":scope > .actions:last-child")!.getBoundingClientRect();
      return r.top >= leiste.top && r.bottom <= leiste.bottom && r.bottom <= form.bottom;
    }),
  ).toBe(true);
  await expect(feld).toHaveAttribute("aria-expanded", "false");
  await expect(feld).not.toHaveAttribute("aria-activedescendant", /.*/);
  await expect(popover).toHaveCount(0);
  await expect(feld).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(land).toHaveValue(vorherLand);
  // Zurückgerollt bleibt sie zu, bis man sie wieder öffnet
  await formular.evaluate((form, top) => {
    form.scrollTop = top;
  }, vorher);
  await expect(feld).toHaveAttribute("aria-expanded", "false");
});

test("Rollt das Fenster bei offener Liste, bleibt sie offen, auch wenn das Feld unter dem Seitenkopf liegt", async ({ page }) => {
  // So rollt Chrome bei scrollIntoView auf einem Eintrag (Playwright vor jedem Klick, Hilfsmittel): um das scroll-padding
  // von Seitenkopf und Aktionsleiste. Schlösse die Liste dabei, ginge der Klick auf den Eintrag ins Leere
  await page.setViewportSize({ width: 375, height: 600 });
  await gehe(page, "/rechnungen/neu");
  const feld = page.getByRole("combobox", { name: "Kunde", exact: true });
  await feld.click();
  await expect(feld).toHaveAttribute("aria-expanded", "true");
  // Das Feld mittig hinter den Seitenkopf; der Kopf wird beim Rollen niedriger, daher bis es passt
  const unterKopf = () =>
    feld.evaluate((element) => {
      const kopf = document.querySelector(".page-head")!.getBoundingClientRect();
      const r = element.getBoundingClientRect();
      window.scrollBy(0, (r.top + r.bottom) / 2 - (kopf.top + kopf.bottom) / 2);
      const neu = element.getBoundingClientRect();
      return neu.top >= kopf.top && neu.bottom <= document.querySelector(".page-head")!.getBoundingClientRect().bottom;
    });
  await expect.poll(unterKopf).toBe(true);
  await expect(feld).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("group", { name: "Aktionen", exact: true }).getByRole("button", { name: "Neuen Kunden anlegen", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Neuen Kunden anlegen" })).toBeVisible();
});

// Desktop: Umsatzsteuer etwas unter der Mitte, die Liste füllt nach oben bis unter den Seitenkopf. Handy: Kunde oben auf der
// Seite, die Liste geht nach unten über die stehende Aktionsleiste
for (const [geraet, viewport, name, oben] of [
  ["desktop", { width: 1440, height: 900 }, "Umsatzsteuer", 0.53],
  ["handy", { width: 375, height: 600 }, "Kunde", null],
] as const) {
  test(`Einen Eintrag ins Bild rollen (${geraet}, ${name}): Das Fenster rollt nicht, die Liste bleibt offen`, async ({ page }) => {
    // Playwright rollt vor jedem Klick das Ziel ins Bild, Hilfsmittel beim Ansteuern ebenso. Ein Eintrag über dem Seitenkopf
    // oder der Aktionsleiste liegt im scroll-padding des Fensters; rollte Chrome deshalb das Fenster, verließe das Feld am
    // Fensterrand das Bild, die Liste schlösse, und der Klick ginge ins Leere
    await page.setViewportSize(viewport);
    await gehe(page, "/rechnungen/neu");
    if (name === "Umsatzsteuer") await editorAbschnittOeffnen(page, "Steuer und Währung");
    const feld = page.getByRole("combobox", { name, exact: true });
    if (oben !== null) await feld.evaluate((element, anteil) => window.scrollBy(0, element.getBoundingClientRect().top - anteil * window.innerHeight), oben);
    await feld.click();
    await expect(feld).toHaveAttribute("aria-expanded", "true");
    const popup = page.locator(".combobox-popup");
    const eintraege = popup.getByRole("option").or(popup.getByRole("button"));
    const anzahl = await eintraege.count();
    expect(anzahl).toBeGreaterThan(1);
    for (let i = 0; i < anzahl; i++) {
      const vorher = await page.evaluate(() => window.scrollY);
      await eintraege.nth(i).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => window.scrollY), `Eintrag ${i}`).toBe(vorher);
      await expect(feld).toHaveAttribute("aria-expanded", "true");
    }
  });
}

test("Ohne Anchor Positioning: Die Messung legt die Liste neu, wenn sich die Treffer ändern", async ({ page }) => {
  // Rückfallweg erzwingen, wie in Browsern ohne Anchor Positioning
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = ((...args: [string, string?]) => !/anchor|position-try/.test(args.join(" ")) && supports(...(args as [string]))) as typeof CSS.supports;
  });
  await page.setViewportSize(NIEDRIG.desktop);
  const { feld } = await landImDialog(page);
  // Das Feld knapp über der Knopfzeile: unten Platz für wenige Treffer, oben für viele
  await feld.evaluate((element) => {
    const form = element.closest("form")!;
    const leiste = form.querySelector(":scope > .actions:last-child")!.getBoundingClientRect();
    form.scrollTop -= leiste.top - element.getBoundingClientRect().bottom - 4;
  });
  await feld.click();
  await feld.fill("Deutschland");
  const { listbox, popover } = liste(feld);
  await expect(listbox.getByRole("option")).toHaveCount(1);
  let [p, f] = [await rahmen(popover), await rahmen(feld)];
  expect(p.y).toBeGreaterThanOrEqual(f.y + f.height);
  await feld.fill("a");
  await expect.poll(async () => listbox.getByRole("option").count()).toBeGreaterThan(5);
  // Mehr Treffer, als unten Platz haben: Die Liste geht nach oben auf, statt unten gekürzt zu bleiben
  await expect.poll(async () => (await rahmen(popover)).y + (await rahmen(popover)).height).toBeLessThanOrEqual(f.y);
  [p, f] = [await rahmen(popover), await rahmen(feld)];
  expect(p.height).toBeGreaterThan(150);
  expect(p.y).toBeGreaterThanOrEqual(0);
});

test("Auswahl in einem eben aufgeklappten Abschnitt: Der erste Klick öffnet sie, keine Zeile darunter (#3001)", async ({ page }) => {
  // Der Inhalt gleitet nach dem Aufklappen noch auf, bis dahin liegt über der Auswahl eine der folgenden Zeilen der Karte.
  // Playwright hält die Auswahl trotzdem für stabil, sie bewegt sich ja nicht. Der Test verlangsamt den Übergang zehnmal und
  // klickt gleich nach editorAbschnittOeffnen mit page.mouse, ohne Playwrights Trefferprüfung: Wartet der Helfer nicht, bis
  // der Inhalt ganz offen ist, fällt der Klick auch auf einem langsamen Runner ins Aufgleiten. Den Weg aus der CI in #3001
  // (Trefferprüfung bestanden, Klick trotzdem verloren) stellt der Test nicht nach
  await gehe(page, "/angebote/neu");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
  const plan = await editorAbschnittOeffnen(page, "Zahlungsplan");
  const auswahl = plan.getByLabel("Vorlage übernehmen", { exact: true });
  await auswahl.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await auswahl.boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(auswahl).toHaveAttribute("aria-expanded", "true");
  // Trifft ein Fehlklick eine der folgenden Zeilen, klappt sie auf
  await expect(page.locator(".card.accordion > section > details[open]")).toHaveCount(1);
});

test("Esc schließt erst die Liste, dann den Dialog; Klick daneben schließt die Liste, der Dialog bleibt", async ({ page }) => {
  await page.setViewportSize(NIEDRIG.desktop);
  const { dialog, feld } = await landImDialog(page);
  await feldMittig(feld);
  await feld.click();
  const { listbox, popover } = liste(feld);
  await expect(listbox).toBeVisible();

  // Ein Klick in die Liste (auf den Hinweis unter den Treffern) lässt den Fokus im Feld und die Liste offen
  await popover.getByText(/von .* Treffern/).click();
  await expect(feld).toBeFocused();
  await expect(feld).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Escape");
  await expect(listbox).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(feld).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const zweiter = await landImDialog(page);
  await feldMittig(zweiter.feld);
  await zweiter.feld.click();
  await expect(liste(zweiter.feld).listbox).toBeVisible();
  await zweiter.dialog.getByRole("heading", { name: "Neuen Kunden anlegen" }).click();
  await expect(liste(zweiter.feld).listbox).toBeHidden();
  await expect(zweiter.dialog).toBeVisible();
});

for (const [geraet, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  // Schmal, aber über 640px; darunter wäre es ein Blatt (auswahl-blatt.spec.ts)
  ["handy", { width: 700, height: 812 }],
] as const) {
  test(`Auswahl am unteren Fensterrand (${geraet}): Die Liste geht nach oben auf und bleibt ganz im Fenster`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await gehe(page, "/rechnungen/neu");
    await editorAbschnittOeffnen(page, "Steuer und Währung");
    const feld = page.getByRole("combobox", { name: "Umsatzsteuer", exact: true });
    // Unterkante des Felds 24px über dem Fensterrand, oder über der stehenden Aktionsleiste am Handy
    await feld.evaluate((element) => {
      const unten = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
      window.scrollBy(0, element.getBoundingClientRect().bottom - (window.innerHeight - unten - 24));
    });
    await feld.click();
    const popover = page.locator(".combobox-popup").filter({ has: page.getByRole("listbox", { name: "Umsatzsteuer Einträge" }) });
    await expect(popover).toBeVisible();
    const [p, f] = [await rahmen(popover), await rahmen(feld)];
    expect(p.y + p.height).toBeLessThanOrEqual(f.y);
    expect(p.y).toBeGreaterThanOrEqual(0);
    expect(await trifftListe(popover, p.x + p.width / 2, p.y + 3)).toBe(true);
  });
}

test("Auswahl, die weder unten noch oben ganz passt: auf der Seite mit mehr Platz gekürzt, die Seite springt nicht", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gehe(page, "/rechnungen/neu");
  await editorAbschnittOeffnen(page, "Steuer und Währung");
  const feld = page.getByRole("combobox", { name: "Umsatzsteuer", exact: true });
  // Oberkante des Felds etwas unter der Mitte: oben mehr Platz als unten, aber weniger als die ganze Liste
  await feld.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 421));
  const vorher = await rahmen(feld);
  await feld.click();
  const popover = page.locator(".combobox-popup").filter({ has: page.getByRole("listbox", { name: "Umsatzsteuer Einträge" }) });
  await expect(popover).toBeVisible();
  const [p, f] = [await rahmen(popover), await rahmen(feld)];
  expect(f.y).toBe(vorher.y);
  expect(p.y + p.height).toBeLessThanOrEqual(f.y);
  expect(p.y).toBeGreaterThanOrEqual(0);
  expect(p.y).toBeLessThanOrEqual(12);
  // Rollt die Liste per Pfeiltaste bis ans Ende, rollt nur sie, nicht die Seite
  await page.keyboard.press("End");
  await expect.poll(async () => (await rahmen(feld)).y).toBe(vorher.y);
  expect(await popover.getByRole("listbox").evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
});
