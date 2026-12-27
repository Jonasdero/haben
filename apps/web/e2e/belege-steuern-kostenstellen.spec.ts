import AxeBuilder from "@axe-core/playwright";
import { text } from "node:stream/consumers";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { abzugEinspielen } from "./abzug.ts";
import { receiptJpeg } from "./belegbild.ts";
import {
  aufBrutto,
  aufNetto,
  blattFertig,
  bruttoFeld,
  kategorieFeld,
  nettoEintragen,
  positionBlatt,
  positionHinzufuegen,
  positionOeffnen,
  satzFeld,
} from "./beleg-positionen.ts";
import { day } from "./daten.ts";
import { betragFeld, nachweisWaehlen, satzWaehlen } from "./dauerbeleg.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { belegLoeschen, durchlaufSeite, ohneAxeVerstoesse, weitereAngabenOeffnen } from "./einrichtung.ts";
import { kategorieName, waehleKategorie } from "./kategorie.ts";
import { optionList, pickOption } from "./pick-option.ts";
import { pickTaxRate } from "./pick-tax-rate.ts";
import { gehe, warteAufHydrierung } from "./warten.ts";

/**
 * Abschnitt von belege-steuern (#1742) mit eigenem Server und eigener Datenbank, abgespalten aus belege-steuern-vorsteuer,
 * damit beide auch auf langsamen Runnern unter 240 s bleiben (e2e/dauern.ts): Kostenstellen an Positionen, in den
 * Einstellungen und am Dauerbeleg, dazu Lage und Meldungen der Unterzeile „davon privat“. Beginnt mit dem Abzug nach
 * Einrichtung und Steuerdaten in belege-steuern.spec.ts (e2e/abzug.ts).
 */

const DURCHLAUF = "belege-steuern-kostenstellen" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("belege-steuern", DURCHLAUF)));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

/** Abstand von „Position hinzufügen“ zum Feld Kategorie der ersten Position, waagerecht; 0 heißt bündig */
async function knopfVersatz(seite: Page): Promise<number> {
  const knopf = await seite.locator(".positionen-neu").boundingBox();
  const feld = await seite.locator(".position-row[data-position] .position-kategorie input").first().boundingBox();
  return Math.round(knopf!.x - feld!.x);
}

/**
 * Positionen mit Spalte Kostenstelle in beiden Themes (Design-Prüfung #2463): barrierefrei am Desktop und am Handy, am
 * Handy mit Touch-Knöpfen im Blatt der Position und bei 320 px ohne Überlauf (WCAG 1.4.10), mit Feldnamen an jeder Zelle
 */
async function kostenstelleSpalteGeprueft(browser: Browser, url: string) {
  const storageState = await page.context().storageState();
  for (const [touch, widths] of [
    [false, [1440, 1024]],
    [true, [390, 320]],
  ] as const) {
    const context = await browser.newContext({
      storageState,
      viewport: { width: widths[0], height: 900 },
      hasTouch: touch,
      isMobile: touch,
    });
    const seite = await context.newPage();
    try {
      for (const modus of ["hell", "dunkel"] as const) {
        await seite.setViewportSize({ width: widths[0], height: 900 });
        if (modus === "hell") {
          await seite.goto(url);
        } else {
          await seite.evaluate((m) => localStorage.setItem("haben-modus", m), modus);
          await seite.reload();
        }
        await warteAufHydrierung(seite);
        await expect(seite.locator(".positionen.mit-kost")).toBeVisible();
        for (const width of widths) {
          await seite.setViewportSize({ width, height: 900 });
          const name = `${modus}, ${width} px`;
          // Am Handy stehen die Felder im Blatt der Position (#1975); axe prüft es offen
          if (touch && (await positionBlatt(seite).count()) === 0) await positionOeffnen(seite);
          if (width !== 320) {
            const { violations } = await new AxeBuilder({ page: seite })
              .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
              .analyze();
            expect(
              violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
              name,
            ).toEqual([]);
          }
          if (touch) {
            // Keine Zelle ragt rechts aus der Liste, die Seite scrollt nicht quer
            const ueber = await seite.locator(".position-blatt .positionen").evaluate((liste) => {
              const rand = liste.getBoundingClientRect().right + 1;
              return [...liste.querySelectorAll(":is(.position-felder, .position-anteil) > *")]
                .filter((z) => z.getBoundingClientRect().width > 0 && z.getBoundingClientRect().right > rand)
                .map((z) => `${z.className}: ${Math.round(z.getBoundingClientRect().right)} > ${Math.round(rand)}`);
            });
            expect(ueber, `Überlauf ${name}`).toEqual([]);
            expect(await seite.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `quer ${name}`).toBe(true);
            await expect(seite.locator(".position-row[data-position]").first().getByText("Kostenstelle", { exact: true })).toBeVisible();
            // Betrag und Satz stehen nebeneinander auf einer Höhe, Feldnamen und Felder (bei 320 px untereinander)
            const hoehen = await seite
              .locator(".position-row[data-position]")
              .first()
              .evaluate((zeile) => {
                const oben = (sel: string) => Math.round(zeile.querySelector(sel)!.getBoundingClientRect().top);
                return {
                  namen: oben(".position-betrag .field-label") - oben(".position-satz label"),
                  felder: oben(".position-betrag input") - oben(".position-satz input"),
                };
              });
            if (width !== 320) expect(hoehen, `Betrag und Satz ${name}`).toEqual({ namen: 0, felder: 0 });
            // Auch die Unterzeile „davon privat“ nennt ihre Felder; das Kreuz steht mittig zur ersten Zeile von „davon privat“ daneben
            const anteil = seite.locator(".position-anteil");
            if ((await anteil.count()) > 0) {
              await expect(anteil.first().getByText("Prozent", { exact: true })).toBeVisible();
              const mitten = await anteil.first().evaluate((zeile) => {
                const mitte = (sel: string) => {
                  const b = zeile.querySelector(sel)!.getBoundingClientRect();
                  return Math.round(b.top + b.height / 2);
                };
                return mitte(".anteil-ende button") - mitte(".anteil-name > :first-child");
              });
              expect(mitten, `Kreuz der Unterzeile ${name}`).toBe(0);
              // Ein großer Privatbetrag passt ganz ins Feld, auch bei 320 px (#355)
              const passt = await anteil
                .first()
                .locator(".anteil-betrag input")
                .evaluate((el) => {
                  const stil = getComputedStyle(el);
                  const text = document.createElement("canvas").getContext("2d")!;
                  text.font = `${stil.fontWeight} ${stil.fontSize} ${stil.fontFamily}`;
                  return text.measureText("125.000,00").width <= el.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight);
                });
              expect(passt, `Privatbetrag 125.000,00 im Feld, ${name}`).toBe(true);
            }
          } else {
            // Neben dem Beleg wird die Zeile mit Kostenstelle zweizeilig; „davon privat“ bleibt eine Zeile. Mit den Namen über den
            // Feldern stehen „davon privat“, „wie oben“ und das Kreuz mittig zu den Feldern, nicht zu deren Namen
            const anteil = seite.locator(".position-anteil").first();
            const mitten = await anteil.evaluate((zeile) => {
              const mitte = (sel: string) => {
                const b = zeile.querySelector(sel)!.getBoundingClientRect();
                return Math.round(b.top + b.height / 2);
              };
              const entnahme = mitte(".anteil-betrag input");
              return {
                prozent: mitte(".prozent-feld") - entnahme,
                // Mitte des Texts „davon privat“ samt „betrieblich …“ darunter
                name:
                  Math.round(
                    (zeile.querySelector(".anteil-name > :first-child")!.getBoundingClientRect().top +
                      zeile.querySelector(".anteil-name > :last-child")!.getBoundingClientRect().bottom) /
                      2,
                  ) - entnahme,
                // „wie oben“ als Text, ohne den Abstand für die Namen über der Zelle
                satz:
                  (() => {
                    const text = document.createRange();
                    text.selectNodeContents(zeile.querySelector(".anteil-ende > .small")!);
                    const b = text.getBoundingClientRect();
                    return Math.round(b.top + b.height / 2);
                  })() - entnahme,
                kreuz: mitte(".anteil-ende button") - entnahme,
                // Der Name „Prozent“ steht über dem Feld, nicht daneben
                prozentName: (() => {
                  const n = zeile.querySelector(".anteil-mitte .field-label")!;
                  return (
                    getComputedStyle(n).display !== "none" &&
                    Math.round(n.getBoundingClientRect().bottom) <= Math.round(zeile.querySelector(".prozent-feld")!.getBoundingClientRect().top)
                  );
                })(),
              };
            });
            const mitNamen = await anteil.getByText("Prozent", { exact: true }).isVisible();
            // Text sitzt je nach Schrift einen Pixel höher oder tiefer: 1 px gilt als mittig
            const text = (abstand: number) => (Math.abs(abstand) <= 1 ? 0 : abstand);
            expect({ ...mitten, name: text(mitten.name), satz: text(mitten.satz) }, `Unterzeile ${name}`).toEqual({
              prozent: 0,
              name: 0,
              satz: 0,
              kreuz: 0,
              prozentName: mitNamen,
            });
          }
          if (touch) {
            // Am Handy stehen in der Liste Knöpfe (#1975), „Position hinzufügen“ über die ganze Breite
            await expect(positionBlatt(seite)).toBeVisible();
            const liste = (await seite.locator(".positionen-handy").boundingBox())!;
            const neu = (await seite.locator(".positionen-handy .positionen-neu").boundingBox())!;
            expect(Math.round(neu.width), `Knopf ${name}`).toBe(Math.round(liste.width));
          } else {
            // „Position hinzufügen“ fluchtet mit der Spalte Kategorie, nicht mit dem Griff
            expect(await knopfVersatz(seite), `Knopf ${name}`).toBe(0);
            // Griff, Nummer, ⋯ und Mülleimer stehen auf der Linie über den Feldern, mittig zueinander (LineHeader wie in der Rechnung)
            const griff = await seite.getByRole("button", { name: "Position 1 verschieben", exact: true }).boundingBox();
            const kategorie = await seite.locator(".position-row[data-position] .position-kategorie input").first().boundingBox();
            expect(Math.round(kategorie!.y - (griff!.y + griff!.height)), `Griff über dem Feld ${name}`).toBeGreaterThanOrEqual(0);
            const mitte = (b: { y: number; height: number } | null) => Math.round(b!.y + b!.height / 2);
            const muell = await seite.locator(".position-row[data-position]").first().locator(".line-header .btn-danger").boundingBox();
            expect(mitte(muell) - mitte(griff), `Mülleimer auf der Linie ${name}`).toBe(0);
            // Die Linie zwischen zwei Positionen hält Abstand zur vorigen: mindestens 12 px unter deren Inhalt
            const ueberLinie = await seite
              .locator(".positionen .sortable-block + .sortable-block")
              .first()
              .evaluate((block) => {
                const unten = Math.max(
                  ...[...block.previousElementSibling!.querySelectorAll("*")]
                    .filter((e) => e.childElementCount === 0)
                    .map((e) => e.getBoundingClientRect())
                    .filter((r) => r.height > 1)
                    .map((r) => r.bottom),
                );
                return Math.round(block.getBoundingClientRect().top - unten);
              });
            expect(ueberLinie, `Linie ${name}`).toBeGreaterThanOrEqual(12);
          }
          // Über jedem Feld steht sein Name, ohne Spaltenkopf (#355); bricht die Zeile um, steht die Kostenstelle unter der Kategorie
          const erste = seite.locator(".position-row[data-position]").first();
          const umbruch = await erste.evaluate((zeile) => {
            const oben = (sel: string) => zeile.querySelector(sel)!.getBoundingClientRect().top;
            return oben(".position-kost") > oben(".position-kategorie");
          });
          if (width === 1024) expect(umbruch, `zweizeilig ${name}`).toBe(true);
          for (const feld of ["Kategorie", "Beschreibung", "Kostenstelle", "Brutto"]) {
            await expect(erste.getByText(feld, { exact: true }), `${feld} ${name}`).toBeVisible();
          }
          // Der Satz trägt seinen Namen im Label, sichtbar wie die übrigen
          expect((await erste.locator(".position-satz > label").boundingBox())!.width > 1, `Satz ${name}`).toBe(true);
          // Die Linie vorn verbindet „davon privat“ mit der Position: 8 px rechts vom Beginn der Kategorie, in jeder Breite
          if ((await seite.locator(".position-anteil").count()) > 0) {
            const abstand = await seite
              .locator(".position-anteil")
              .first()
              .evaluate((zeile) => {
                // Die Zeile zeichnet die Linie als linken Rand ihres ::before (#2783)
                const linie = getComputedStyle(zeile, "::before");
                // Am Handy steht die Position allein im Blatt, sonst in ihrem Block der Liste
                const block = zeile.closest(".sortable-block") ?? zeile.closest(".position-blatt");
                const kategorie = block?.querySelector(".position-row .position-kategorie") as HTMLElement;
                return {
                  links: Math.round(zeile.getBoundingClientRect().left + parseFloat(linie.left) - kategorie.getBoundingClientRect().left),
                  linie: linie.borderLeftWidth,
                };
              });
            expect(abstand, `Linie ${name}`).toEqual({ links: 8, linie: "2px" });
          }
        }
      }
    } finally {
      await context.close();
    }
  }
}

test("Kostenstelle je Position: wählbar, an die neue Position weitergegeben, gespeichert (#313, #1975, #2521)", async ({ browser }) => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-kostenstelle', true)`;
      await tx`insert into cost_centers (dimension, code, name, created_by) values ('kost1', '210', 'Vertrieb E2E', 'e2e-kostenstelle'), ('kost2', '210', 'Standort E2E', 'e2e-kostenstelle')`;
    });
  } finally {
    await sql.end();
  }
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "kostenstelle.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Nord GmbH") }]);
  await expect(page.getByText("kostenstelle.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /kostenstelle\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  // Spalte „Kostenstelle“ in der Zeile; ohne Kategorie keine Wahl
  const kost = (n: number) => page.getByRole("combobox", { name: `Kostenstelle KOST1 Position ${n}`, exact: true });
  const kost2 = (n: number) => page.getByRole("combobox", { name: `KOST2 Position ${n}`, exact: true });
  await expect(kost(1)).toHaveCount(0);
  // Eine Position: nichts zu verschieben, kein Griff, der Knopf steht bündig unter ihr
  await expect(page.getByRole("button", { name: /^Position \d verschieben$/ })).toHaveCount(0);
  expect(await knopfVersatz(page)).toBe(0);
  await waehleKategorie(kategorieFeld(page, 1), "buero");
  await pickOption(kost(1), "210 Vertrieb E2E");
  await expect(kost2(1)).toBeVisible();
  await pickOption(kost2(1), "210 Standort E2E");
  await nettoEintragen(page, "50,00");
  // Die neue Position übernimmt die Kostenstelle der vorigen
  await positionHinzufuegen(page);
  await expect(kost(2)).toHaveText("210 Vertrieb E2E");
  await expect(kost2(2)).toHaveText("210 Standort E2E");
  // Ab zwei Positionen je ein Griff
  await expect(page.getByRole("button", { name: /^Position \d verschieben$/ })).toHaveCount(2);
  await pickOption(kost(2), "Ohne Kostenstelle");
  await nettoEintragen(page, "20,00", 2);
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(kost(1)).toHaveText("210 Vertrieb E2E");
  await expect(kost(2)).toHaveText("Ohne Kostenstelle");
  await expect(kost2(1)).toHaveText("210 Standort E2E");
  await expect(kost2(2)).toHaveText("210 Standort E2E");
  // Ganz privat: Eine Position mit Kategorie Privatentnahme bleibt eine Position mit Kategorie, ohne Kostenstelle, auch
  // nach dem Neuladen (Entnahme ohne Verweis, docs/adr/positionen-parent-id.md)
  await waehleKategorie(kategorieFeld(page, 2), "privatentnahme");
  await expect(kost(2)).toHaveCount(0);
  await expect(kost2(2)).toHaveCount(0);
  // Position 1 mit „davon privat“: Die Unterzeile muss am Handy ebenso in die Karte passen
  await page.getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Privatanteil abspalten", exact: true }).click();
  await page.getByLabel("Prozent privat Position 1", { exact: true }).fill("30");
  const privat = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await privat).ok()).toBe(true);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(kategorieFeld(page, 2)).toHaveValue(kategorieName("privatentnahme"));
  await expect(page.getByRole("button", { name: "Position 2 entfernen" })).toBeVisible();
  await expect(page.getByText("Privat: keine Betriebsausgabe, keine Vorsteuer.")).toBeVisible();
  // Beide auf 7 %: 4,90 € Steuer, davon privat 1,05 € (30 % von 50,00 €) und 1,40 € (20,00 €). Die zu 19 % gespeicherten
  // 3,80 € der Privatentnahme gelten nicht weiter
  await aufNetto(page);
  await pickTaxRate(satzFeld(page, 1), "7");
  await pickTaxRate(satzFeld(page, 2), "7");
  await weitereAngabenOeffnen(page);
  await expect(page.getByRole("status", { name: "Vorsteuervorschau" })).toContainText(/Abziehbare Vorsteuer 2,45\s€/);
  // „davon privat“ ist keine eigene Position: zwei Positionen, zwei Griffe, die Unterzeile ohne; verschoben wandert sie mit
  const griffe = page.getByRole("button", { name: /^Position \d verschieben$/ });
  await expect(griffe).toHaveCount(2);
  await expect(page.locator(".position-anteil .position-griff *")).toHaveCount(0);
  const block = (n: number) => page.locator(".positionen .sortable-block").nth(n);
  await page.getByRole("button", { name: "Position 1 verschieben", exact: true }).click();
  await page.getByRole("menuitem", { name: "Nach unten", exact: true }).click();
  await expect(kategorieFeld(page, 1)).toHaveValue(kategorieName("privatentnahme"));
  await expect(block(0).locator(".position-anteil")).toHaveCount(0);
  await expect(block(1).locator(".position-anteil")).toHaveCount(1);
  await page.getByRole("button", { name: "Position 2 verschieben", exact: true }).click();
  await page.getByRole("menuitem", { name: "Nach oben", exact: true }).click();
  await expect(block(0).locator(".position-anteil")).toHaveCount(1);
  await expect(griffe).toHaveCount(2);
  // Eine Position mit „davon privat“ allein: kein Griff
  await page.getByRole("button", { name: "Position 2 entfernen", exact: true }).click();
  await expect(griffe).toHaveCount(0);
  await expect(page.locator(".position-anteil")).toHaveCount(1);
  expect(await knopfVersatz(page)).toBe(0);
  await page.reload();
  await warteAufHydrierung(page);
  await kostenstelleSpalteGeprueft(browser, page.url());
  // Der Beleg gehört nur diesem Test
  await belegLoeschen(page);
  await page.waitForURL(/\/belege(?:\/[0-9a-f-]{36})?(\?.*)?$/);
});

/**
 * Lage der Unterzeile „davon privat“ in der Liste, am Handy (bis 640 px) im Blatt der Position.
 * Wo die Teile von „davon privat“ stehen, von der linken und oberen Kante der Liste: der Text (`text`), die Meldung darunter
 * (`meldung`), die Felder Prozent und Entnahme, „wie oben“ und der Text im Feld Satz der Position darüber (`satzText`) und, wo
 * es sie gibt, der Hinweis der Entnahme einer normalen Position (`normal`). Die Linie vorn (`linien`) sind die linken Ränder
 * von Zeile, Name und Meldungen samt ::before und ::after, wo einer gezeichnet ist, gleich mit welchem Element sie gebaut ist
 */
async function anteilLage(seite: Page, imBlatt = false) {
  return seite.locator(imBlatt ? ".position-blatt .positionen" : ".positionen").evaluate((liste) => {
    const l = liste.getBoundingClientRect();
    const rund = (n: number) => Math.round(n * 10) / 10;
    const box = (el: Element | null | undefined) => {
      if (!el || !(el as HTMLElement).offsetParent) return null;
      const b = el.getBoundingClientRect();
      return { links: rund(b.left - l.left), rechts: rund(b.right - l.left), oben: rund(b.top - l.top), unten: rund(b.bottom - l.top) };
    };
    const anteil = liste.querySelector(".position-anteil");
    const meldungen = anteil?.nextElementSibling?.classList.contains("position-meldungen") ? anteil.nextElementSibling : null;
    const linien: { x: number; oben: number; unten: number }[] = [];
    for (const el of [anteil, anteil?.querySelector(".anteil-name"), meldungen]) {
      if (!el) continue;
      const b = el.getBoundingClientRect();
      for (const pseudo of [undefined, "::before", "::after"]) {
        const stil = getComputedStyle(el, pseudo);
        if ((pseudo && stil.content === "none") || stil.borderLeftStyle === "none" || !parseFloat(stil.borderLeftWidth)) continue;
        // Ein ::before/::after steht absolut in seinem Element: Lage aus left, top und bottom
        linien.push(
          pseudo
            ? {
                x: rund(b.left + parseFloat(stil.left) - l.left),
                oben: rund(b.top + parseFloat(stil.top) - l.top),
                unten: rund(b.bottom - parseFloat(stil.bottom) - l.top),
              }
            : { x: rund(b.left - l.left), oben: rund(b.top - l.top), unten: rund(b.bottom - l.top) },
        );
      }
    }
    const zeile = anteil?.getBoundingClientRect();
    const position = anteil?.previousElementSibling;
    const wieOben = box(anteil?.querySelector(".anteil-ende > .small"));
    const satz = position?.querySelector(".position-satz [role=combobox]");
    const satzStil = satz ? getComputedStyle(satz) : null;
    return {
      breite: rund(l.width),
      linien,
      // Oberkante des Inhalts der Zeile, ohne ihren Innenabstand
      zeileOben: zeile ? rund(zeile.top - l.top + parseFloat(getComputedStyle(anteil!).paddingTop)) : null,
      text: box(anteil?.querySelector(".anteil-name > :first-child"))?.links ?? null,
      textUnten: box(anteil?.querySelector(".anteil-name > :first-child"))?.unten ?? null,
      meldung: box(meldungen?.firstElementChild),
      prozent: box(anteil?.querySelector(".prozent-feld > input")),
      privat: box(anteil?.querySelector(".anteil-betrag > input")),
      // Beginn des Texts „wie oben“
      wieOben: wieOben?.links ?? null,
      satzText:
        satz && satzStil ? rund(satz.getBoundingClientRect().left - l.left + parseFloat(satzStil.borderLeftWidth) + parseFloat(satzStil.paddingLeft)) : null,
      normal: box(liste.querySelector(".position-hinweis"))?.links ?? null,
      // Kostenstelle und Betrag der Position darüber
      kost: box(position?.querySelector(".position-kost :is(select, input, button)")),
      betrag: box(position?.querySelector(".position-betrag input")),
    };
  });
}

/**
 * Die Unterzeile „davon privat“ und ihre Meldung als ein eingerückter Block (#2783): eine Linie in einer Flucht, ohne Lücke
 * von der Zeile bis unter die Meldung; Text, Meldung und beide Felder rechts davon; Text und Meldung bündig; zwischen Prozent
 * und Entnahme in einer Zeile 8 px; „wie oben“ bündig mit dem Text im Feld Satz darüber wie dessen Spaltenkopf; nichts ragt
 * aus der Liste
 */
function anteilBlockGeprueft(lage: Awaited<ReturnType<typeof anteilLage>>, wo: string) {
  const [erste, ...weitere] = [...lage.linien].sort((a, b) => a.oben - b.oben);
  expect(erste, `Linie vor „davon privat“, ${wo}`).toBeDefined();
  const linie = erste!.x;
  for (const teil of weitere) expect(Math.abs(teil.x - linie), `Linie in einer Flucht, ${wo}: ${teil.x} statt ${linie}`).toBeLessThanOrEqual(0.5);
  expect(erste!.oben, `Linie beginnt oben an der Zeile, ${wo}`).toBeLessThanOrEqual(lage.zeileOben! + 0.5);
  let unten = erste!.unten;
  for (const teil of weitere) {
    expect(teil.oben, `Linie ohne Lücke, ${wo}: Lücke von ${unten} bis ${teil.oben}`).toBeLessThanOrEqual(unten + 0.5);
    unten = Math.max(unten, teil.unten);
  }
  expect(unten, `Linie läuft bis unter die Meldung, ${wo}: endet bei ${unten}, Meldung bei ${lage.meldung!.unten}`).toBeGreaterThanOrEqual(
    lage.meldung!.unten - 0.5,
  );
  // Der Text „davon privat“ steht rechts seiner Linie (2 px Rand), die Meldung bündig damit
  expect(lage.text!, `Text rechts der Linie, ${wo}`).toBeGreaterThan(linie + 2);
  expect(Math.abs(lage.meldung!.links - lage.text!), `Meldung bündig mit „davon privat“, ${wo}: ${lage.meldung!.links} statt ${lage.text}`).toBeLessThanOrEqual(
    1,
  );
  for (const [feld, b] of [
    ["Prozent", lage.prozent!],
    ["Entnahme", lage.privat!],
  ] as const) {
    expect(b.links, `${feld} rechts der Linie, ${wo}: ${b.links} bei Linie ${linie}`).toBeGreaterThan(linie + 2);
    expect(b.rechts, `${feld} ragt nicht aus der Liste, ${wo}`).toBeLessThanOrEqual(lage.breite + 0.5);
  }
  // Steht Prozent unter „davon privat“ (Handy), fluchtet es damit wie die Meldung
  if (lage.prozent!.oben >= lage.textUnten!) {
    expect(
      Math.abs(lage.prozent!.links - lage.text!),
      `Prozent bündig mit „davon privat“, ${wo}: ${lage.prozent!.links} statt ${lage.text}`,
    ).toBeLessThanOrEqual(1);
  }
  if (Math.abs(lage.prozent!.oben - lage.privat!.oben) < 1) {
    expect(lage.privat!.links - lage.prozent!.rechts, `Abstand Prozent zu Entnahme, ${wo}`).toBeGreaterThanOrEqual(8);
  } else {
    expect(lage.privat!.oben, `Entnahme unter Prozent, ${wo}`).toBeGreaterThanOrEqual(lage.prozent!.unten + 8);
  }
  if (lage.wieOben !== null)
    expect(
      Math.abs(lage.wieOben - lage.satzText!),
      `„wie oben“ bündig mit dem Satz darüber, ${wo}: ${lage.wieOben} statt ${lage.satzText}`,
    ).toBeLessThanOrEqual(1);
}

/**
 * Hinweis und Fehler unter „davon privat“ (#2783) stehen mit der Unterzeile in einem Block (anteilBlockGeprueft), mit und
 * ohne Griff, am Desktop und am Handy mit Touch. Bis 640 px ist die Position ein Knopf, die Unterzeile steht in ihrem Blatt. Erwartet wird die Lage von Text und Linie, nicht ein fester Wert: Sie ändert
 * sich mit der Breite der Karte und der Spalte des Griffs. Der Hinweis einer normalen Position bleibt, wo er war.
 */
async function anteilMeldungenGeprueft(browser: Browser, url: string, mitGriff: boolean, desktop: number[], mitKostenstelle = false) {
  const storageState = await page.context().storageState();
  for (const [touch, widths] of [
    [false, desktop],
    [true, [375, 320]],
  ] as const) {
    const context = await browser.newContext({ storageState, viewport: { width: widths[0], height: 900 }, hasTouch: touch, isMobile: touch });
    const seite = await context.newPage();
    try {
      for (const width of widths) {
        await seite.setViewportSize({ width, height: 900 });
        await seite.goto(url);
        await warteAufHydrierung(seite);
        const name = `${mitGriff ? "mit" : "ohne"} Griff${mitKostenstelle ? " und Kostenstelle" : ""}, ${width} px${touch ? ", Touch" : ""}`;
        const imBlatt = width <= 640;
        if (imBlatt) await positionOeffnen(seite, 1);
        const meldungen = seite.locator(".position-anteil + .position-meldungen");
        // Hinweis: ein Betrag, der kein ganzer Prozentsatz ist
        await seite.getByLabel(/^Privat (netto|brutto) Position 1/).fill("7,77");
        await expect(meldungen.getByText("Gilt als Betrag", { exact: false })).toBeVisible();
        const hinweis = await anteilLage(seite, imBlatt);
        // Hinweis am leeren Prozentfeld (#2623)
        const prozent = seite.getByLabel("Prozent privat Position 1", { exact: true });
        await prozent.fill("");
        await expect(meldungen.getByText("Der private Anteil mit höchstens zwei Nachkommastellen", { exact: false })).toBeVisible();
        const feldHinweis = await anteilLage(seite, imBlatt);
        // Fehler: kein Prozentsatz beim Speichern; „Speichern“ liegt hinter dem Blatt
        await prozent.fill("abc");
        if (imBlatt) await blattFertig(seite);
        await seite.getByRole("button", { name: "Speichern" }).click();
        if (imBlatt) await positionOeffnen(seite, 1);
        await expect(meldungen.getByText("Trag den Privatanteil als Wert von 0,01 bis 99,99 ein.")).toBeVisible();
        const fehler = await anteilLage(seite, imBlatt);
        for (const [art, lage] of [
          ["Hinweis", hinweis],
          ["Hinweis am leeren Feld", feldHinweis],
          ["Fehler", fehler],
        ] as const) {
          anteilBlockGeprueft(lage, `${art}, ${name}`);
          // Kostenstelle und Betrag der Position nebeneinander mit 8 px Abstand
          if (mitKostenstelle && Math.abs(lage.kost!.oben - lage.betrag!.oben) < 1) {
            expect(lage.betrag!.links - lage.kost!.rechts, `Abstand Kostenstelle zu Betrag, ${name}`).toBeGreaterThanOrEqual(8);
          }
          // Der Hinweis einer Position mit Entnahme gehört nicht dazu: bündig mit ihren Feldern an der linken Kante, der Griff
          // steht in der Linie darüber (#355). Im Blatt steht nur Position 1, ihre Meldungen stehen am Knopf
          if (mitGriff && !imBlatt) expect(lage.normal, `Hinweis der Position, ${name}`).toBe(0);
        }
      }
    } finally {
      await context.close();
    }
  }
}

test("Privatanteil: Hinweis und Fehler stehen bündig mit „davon privat“, rechts der Linie (#2783)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "anteil-meldungen.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Ost GmbH") }]);
  await expect(page.getByText("anteil-meldungen.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /anteil-meldungen\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const speichern = async () => {
    const antwort = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Speichern" }).click();
    expect((await antwort).ok()).toBe(true);
    await page.reload();
    await warteAufHydrierung(page);
  };
  await waehleKategorie(kategorieFeld(page, 1), "buero");
  await nettoEintragen(page, "50,00");
  await page.getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Privatanteil abspalten", exact: true }).click();
  await page.getByLabel("Prozent privat Position 1", { exact: true }).fill("30");
  await speichern();
  // Eine Position mit „davon privat“: kein Griff, die Linie liegt am Rand der Spalte Kategorie
  await expect(page.getByRole("button", { name: "Position 1 verschieben", exact: true })).toHaveCount(0);
  // 440 px ohne Touch: ein schmales Fenster, dessen Karte unter 460 px liegt, mit feinem Zeiger
  await anteilMeldungenGeprueft(browser, page.url(), false, [1280, 1024, 440]);
  // Mit einer zweiten Position (Privatentnahme mit eigenem Hinweis) hat jede Zeile einen Griff
  await positionHinzufuegen(page);
  await waehleKategorie(kategorieFeld(page, 2), "privatentnahme");
  await nettoEintragen(page, "20,00", 2);
  await speichern();
  await expect(page.getByRole("button", { name: "Position 1 verschieben", exact: true })).toHaveCount(1);
  await anteilMeldungenGeprueft(browser, page.url(), true, [1920, 1280, 1024, 440]);
  // Mit Kostenstelle wird die Zeile früher zweizeilig (Container unter 760 px); die Spalte Kategorie bleibt, wo der Griff sie lässt.
  // Der Abzug dieses Abschnitts hat noch keine, der Test zur Kostenstelle legt eine an: dieselbe nur, wenn keine da ist
  await kostenstelleFuerPosition();
  await anteilMeldungenGeprueft(browser, page.url(), true, [1920, 1280], true);
  // Der Hinweis der Entnahme einer einzelnen Position ohne Griff steht am linken Rand der Liste
  await page.getByRole("button", { name: "Position 1 entfernen", exact: true }).click();
  await expect(page.locator(".position-anteil")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Position 1 verschieben", exact: true })).toHaveCount(0);
  expect((await anteilLage(page)).normal).toBe(0);
  await belegLoeschen(page);
  await page.waitForURL(/\/belege(?:\/[0-9a-f-]{36})?(\?.*)?$/);
});

async function kostenstelleFuerPosition() {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-anteil-meldungen', true)`;
      await tx`insert into cost_centers (dimension, code, name, created_by) select 'kost1', '220', 'Vertrieb Anteil E2E', 'e2e-anteil-meldungen' where not exists (select 1 from cost_centers where dimension = 'kost1')`;
    });
  } finally {
    await sql.end();
  }
}

test("Position mit Kostenstelle: 8 px zwischen Kostenstelle und Brutto sowie Prozent und Privat brutto (#2818)", async ({ browser }) => {
  await kostenstelleFuerPosition();
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "feldabstand.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Ost GmbH") }]);
  await page
    .getByRole("link", { name: /feldabstand\.jpg/ })
    .first()
    .click();
  await warteAufHydrierung(page);
  await aufBrutto(page);
  await waehleKategorie(kategorieFeld(page, 1), "buero");
  await bruttoFeld(page, 1).fill("50,00");
  await page.getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Privatanteil abspalten" }).click();
  const liste = page.locator(".positionen.mit-kost");
  const vorher = page.viewportSize()!;
  try {
    for (const griff of [false, true]) {
      if (griff) await positionHinzufuegen(page);
      await expect(liste).toHaveCount(1);
      await expect(liste.getByRole("button", { name: "Position 1 verschieben", exact: true })).toHaveCount(griff ? 1 : 0);
      for (const breite of [1280, 1440]) {
        await page.setViewportSize({ width: breite, height: 900 });
        const kost = liste.locator(".position-kost").locator("button, select, input").first();
        const privat = page.getByLabel("Privat brutto Position 1 in Euro");
        const prozent = page.getByLabel("Prozent privat Position 1");
        const karte = (await liste.boundingBox())!.width;
        expect(karte).toBeGreaterThan(breite === 1280 ? 460 : 640);
        expect(karte).toBeLessThanOrEqual(breite === 1280 ? 640 : 760);
        for (const [links, rechts] of [
          [kost, bruttoFeld(page, 1)],
          [prozent, privat],
        ] as const) {
          const l = (await links.boundingBox())!;
          const r = (await rechts.boundingBox())!;
          const fall = `Bei ${breite} px, ${griff ? "mit" : "ohne"} Griff`;
          expect.soft(Math.abs(l.y - r.y), fall).toBeLessThanOrEqual(1);
          expect.soft(r.x - (l.x + l.width), fall).toBeCloseTo(8, 0);
        }
      }
    }
  } finally {
    await page.setViewportSize(vorher);
  }
  await belegLoeschen(page);
});

test("Kostenstellen: gleiche Kennung in KOST1 und KOST2 getrennt verwalten (#2521)", async () => {
  await go("/einstellungen?bereich=konten");
  const karte = page.getByRole("region", { name: "Kostenstellen", exact: true });
  const neu = karte.getByRole("form", { name: "Neue Kostenstelle" });
  const dimension = neu.getByRole("combobox", { name: "DATEV-Feld" });
  await expect(dimension).toHaveText("KOST1");

  for (const [feld, name] of [
    ["KOST1", "Projekt Nord"],
    ["KOST2", "Standort Nord"],
  ] as const) {
    if (feld === "KOST2") await pickOption(dimension, feld);
    await neu.getByLabel("Kennung").fill("K2521");
    await neu.getByLabel("Name", { exact: true }).fill(name);
    await neu.getByRole("button", { name: "Kostenstelle anlegen" }).click();
    await expect(karte.getByText(`${feld} · K2521`, { exact: true })).toBeVisible();
  }
  await karte.getByRole("button", { name: "Kostenstelle KOST2 K2521 archivieren" }).click();
  await expect(karte.getByRole("button", { name: "Kostenstelle KOST2 K2521 wieder aktivieren" })).toBeVisible();
  await page.reload();
  await expect(karte.getByRole("button", { name: "Kostenstelle KOST2 K2521 wieder aktivieren" })).toBeVisible();
  await expect(karte.getByRole("button", { name: "Kostenstelle KOST1 K2521 archivieren" })).toBeVisible();
});

test("Dauerbeleg: Kostenstellen je Position bleiben nach dem Speichern erhalten (#2521)", async () => {
  const datenbank = databaseUrlFuer(DURCHLAUF);
  const sql = testClient(datenbank, { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-dauerbeleg', true)`;
      await tx`insert into cost_centers (dimension, code, name, created_by)
        values ('kost1', 'MIETE', 'Büromiete', 'e2e-dauerbeleg'), ('kost2', 'NORD', 'Standort Nord', 'e2e-dauerbeleg')`;
    });
  } finally {
    await sql.end();
  }
  await go("/dauerbelege/neu");
  await page.getByLabel("Bezeichnung").fill("Miete mit Kostenstellen");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hafen Immobilien GmbH");
  const kategorie = page.getByRole("combobox", { name: "Kategorie Position 1", exact: true });
  await waehleKategorie(kategorie, "miete");
  await page.getByLabel("Erster Beleg am").fill(day(30));
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "mietvertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Mietvertrag\n%%EOF\n") }]);
  await betragFeld(page, "Betrag", 1).fill("119,00");

  const abschnitt = page.getByText("Kostenstellen je Position", { exact: true });
  await waehleKategorie(kategorie, "einfuhrumsatzsteuer");
  await expect(abschnitt).toBeHidden();
  await waehleKategorie(kategorie, "miete");
  const kost1 = page.getByRole("combobox", { name: "KOST1 Position 1", exact: true });
  const kost2 = page.getByRole("combobox", { name: "KOST2 Position 1", exact: true });
  await expect(kost1).toBeHidden();
  await abschnitt.click();
  await expect(kost1).toHaveAttribute("aria-haspopup", "listbox");
  await expect(kost1).toHaveText("Ohne Kostenstelle");
  await expect(kost2).toHaveText("Ohne Kostenstelle");
  await nachweisWaehlen(page, "Gesondert ausgewiesen");
  const brutto = betragFeld(page, "Brutto", 1);
  await brutto.fill("119,005");
  await pickOption(kost1, "MIETE Büromiete");
  await pickOption(kost2, "NORD Standort Nord");
  await expect(brutto).toHaveValue("119,005");
  await brutto.fill("119,00");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);

  await page.reload();
  await warteAufHydrierung(page);
  await abschnitt.click();
  await expect(kost1).toHaveText("MIETE Büromiete");
  await expect(kost2).toHaveText("NORD Standort Nord");

  const archiv = testClient(datenbank, { max: 1 });
  try {
    await archiv.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-dauerbeleg', true)`;
      await tx`update cost_centers set archived_at = now() where code in ('MIETE', 'NORD')`;
    });
  } finally {
    await archiv.end();
  }
  const vorher = page.viewportSize()!;
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await warteAufHydrierung(page);
    await abschnitt.click();
    await expect(kost1).toHaveText("MIETE Büromiete (archiviert)");
    await expect(kost2).toHaveText("NORD Standort Nord (archiviert)");
    await kost1.click();
    const miete = (await optionList(kost1)).getByRole("option", { name: "MIETE Büromiete", exact: true });
    await expect(miete).toHaveAttribute("aria-disabled", "true");
    await (await optionList(kost1)).getByRole("option", { name: "Ohne Kostenstelle", exact: true }).click();
    await expect(kost2).toHaveAttribute("aria-haspopup", "dialog");
    await kost2.click();
    const nord = (await optionList(kost2)).getByRole("option", { name: "NORD Standort Nord", exact: true });
    await expect(nord).toHaveAttribute("aria-disabled", "true");
    await (await optionList(kost2)).getByRole("option", { name: "Ohne Kostenstelle", exact: true }).click();
    await expect(kost2).toHaveText("Ohne Kostenstelle");
    await expect(kost2).toBeFocused();
    const ausklappen = page.getByRole("region", { name: "Kostenstellen je Position", exact: true }).locator("summary");
    await ausklappen.press("Enter");
    await expect(kost2).toBeHidden();
    await expect(ausklappen).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Weitere Aktionen", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Gespeichert. Die Änderung gilt für künftige Belege.")).toBeVisible();
    await page.reload();
    await warteAufHydrierung(page);
    await expect(ausklappen.getByText(/\d+ zugeordnet/)).toHaveCount(0);
  } finally {
    await page.setViewportSize(vorher);
  }
});

test("Dauerbeleg: Eigenes Konto je Position wählen, der gleiche Satz neben der Kategorie, archiviert bleibt es (#3673)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const [konto] = await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-dauerbeleg', true)`;
      return tx<{ id: string; account: string }[]>`insert into own_accounts (kontenrahmen, account, name, parent_category, created_by)
        select kontenrahmen, case kontenrahmen when 'SKR04' then '6806' else '4926' end, 'Mobilfunk', 'telefon', 'e2e-dauerbeleg' from company
        returning id, account`;
    });
    const mobilfunk = `Mobilfunk (${konto!.account})`;
    await go("/dauerbelege/neu");
    await page.getByLabel("Bezeichnung").fill("Telefonvertrag");
    await page.getByLabel("Lieferant", { exact: true }).fill("Nordfunk GmbH");
    await page.getByLabel("Erster Beleg am").fill(day(30));
    await page
      .locator("input[type=file]")
      .setInputFiles([{ name: "telefonvertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Telefonvertrag\n%%EOF\n") }]);
    await nachweisWaehlen(page, "Gesondert ausgewiesen");
    const kategorie = (position: number) => page.getByRole("combobox", { name: `Kategorie Position ${position}`, exact: true });
    await waehleKategorie(kategorie(1), "telefon");
    await betragFeld(page, "Netto", 1).fill("30,00");
    await page.getByRole("button", { name: "Position hinzufügen" }).click();
    await kategorie(2).click();
    await kategorie(2).fill("Mobilfunk");
    await page.getByRole("option").filter({ hasText: mobilfunk }).click();
    await expect(kategorie(2)).toHaveValue(mobilfunk);
    await satzWaehlen(page, 2, "19 %");
    await betragFeld(page, "Netto", 2).fill("20,00");
    await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
    await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);

    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-dauerbeleg', true)`;
      await tx`update own_accounts set archived_at = now() where id = ${konto!.id}`;
    });
    await page.reload();
    await warteAufHydrierung(page);
    await expect(kategorie(1)).toHaveValue(kategorieName("telefon"));
    await expect(kategorie(2)).toHaveValue(`${mobilfunk} (archiviert)`);
    await betragFeld(page, "Netto", 2).fill("25,00");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(page.getByText("Gespeichert. Die Änderung gilt für künftige Belege.")).toBeVisible();
    await expect(kategorie(2)).toHaveValue(`${mobilfunk} (archiviert)`);
  } finally {
    await sql.end();
  }
});

test("Kostenstellen auswerten: KOST1 und KOST2 gemeinsam filtern, alle Zeiträume, Datumsbezug, CSV und PDF (#3669)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-kost-auswertung', true)`;
      await tx`insert into cost_centers (dimension, code, name, created_by)
        values ('kost1', 'AUSW1', 'Werkstatt', 'e2e-kost-auswertung'), ('kost2', 'AUSW2', 'Projekt Nord', 'e2e-kost-auswertung')`;
      const [firma] = await tx<{ kontenrahmen: "SKR03" | "SKR04" }[]>`select kontenrahmen from company`;
      const [aufwand, bank] = firma!.kontenrahmen === "SKR03" ? ["4970", "1200"] : ["6855", "1800"];
      for (const [datum, text, kost2] of [
        ["2024-05-02", "Projektmaterial 2024", "AUSW2"],
        ["2024-06-03", "Werkstattbedarf 2024", null],
      ] as const) {
        const [buchung] = await tx<{ id: string }[]>`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
          values (${datum}, ${text}, 'manuell', gen_random_uuid(), ${firma!.kontenrahmen}) returning id`;
        await tx`insert into journal_lines (entry_id, account, debit, credit, kost1, kost2) values
          (${buchung!.id}, ${aufwand!}, 5000, 0, 'AUSW1', ${kost2}), (${buchung!.id}, ${bank!}, 0, 5000, null, null)`;
        await tx`update journal_entries set locked_at = now() where id = ${buchung!.id}`;
      }
    });
  } finally {
    await sql.end();
  }

  await go("/auswertungen?kostenstellen=ja");
  await page.getByLabel("Zeitraum", { exact: true }).selectOption("alle");
  await expect(page.getByRole("heading", { name: "Kostenstellen Alle Zeiträume" })).toBeVisible();
  await expect(page.getByLabel("Jahr", { exact: true })).toBeDisabled();
  await pickOption(page.getByLabel("KOST1", { exact: true }), "AUSW1 · Werkstatt");
  const buchungen = page.getByRole("region", { name: "Buchungen" });
  await expect(buchungen.getByRole("row")).toHaveCount(3);
  await pickOption(page.getByLabel("KOST2", { exact: true }), "Ohne Kostenstelle");
  await expect(buchungen.getByRole("row")).toHaveCount(2);
  await expect(buchungen.getByRole("row").nth(1)).toContainText("Werkstattbedarf 2024");

  await pickOption(page.getByLabel("Auswertung nach", { exact: true }), "Leistungsdatum");
  await expect(page.getByText("Nach dem letzten Tag der Leistung")).toBeVisible();
  await expect(buchungen.getByRole("row")).toHaveCount(2);

  const pdf = page.waitForEvent("download");
  await page.getByRole("link", { name: "PDF", exact: true }).click();
  expect((await pdf).suggestedFilename()).toMatch(/^Kostenstellen-alle.*\.pdf$/);
  expect((await text(await (await pdf).createReadStream())).slice(0, 5)).toBe("%PDF-");

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "CSV", exact: true }).click();
  const csv = await text(await (await download).createReadStream());
  expect(csv).toContain("Auswertung nach;Leistungsdatum");
  expect(csv).toContain("KOST1;AUSW1 · Werkstatt");
  expect(csv).toContain("2024-06-03;Werkstattbedarf 2024");
  expect(csv).not.toContain("Projektmaterial 2024");

  await pickOption(page.getByLabel("KOST1", { exact: true }), "Alle KOST1");
  await pickOption(page.getByLabel("KOST2", { exact: true }), "Alle KOST2");
  await page.getByLabel("Zeitraum", { exact: true }).selectOption("frei");
  const frei = page.getByRole("form", { name: "Freier Zeitraum" });
  await frei.getByLabel("Von", { exact: true }).fill("01.06.2024");
  await frei.getByLabel("Bis", { exact: true }).fill("31.05.2024");
  await frei.getByRole("button", { name: "Anzeigen" }).click();
  await expect(frei.getByRole("alert")).toHaveText("Bis liegt vor Von.");
  await frei.getByLabel("Von", { exact: true }).fill("01.05.2024");
  await frei.getByLabel("Bis", { exact: true }).fill("31.05.2024");
  await frei.getByRole("button", { name: "Anzeigen" }).click();
  await expect(page.getByRole("row", { name: /AUSW2 · Projekt Nord/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^AUSW1 · Werkstatt Ohne Kostenstelle/ })).toHaveCount(0);
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/belege", "/einstellungen?bereich=konten", "/auswertungen?kostenstellen=ja&zeitraum=alle&kost1=AUSW1&modus=leistung"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
