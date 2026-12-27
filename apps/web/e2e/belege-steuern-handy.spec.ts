import { type Browser, type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import postgres from "postgres";
import { abzugEinspielen } from "./abzug.ts";
import { receiptJpeg } from "./belegbild.ts";
import {
  blattFertig,
  bruttoFeld,
  beschreibungFeld,
  gesamtLautBeleg,
  kategorieFeld,
  positionBlatt,
  positionHinzufuegen,
  positionKnopf,
  positionOeffnen,
  positionsKarte,
  umsatzsteuerWaehlen,
} from "./beleg-positionen.ts";
import { day } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, belegLoeschen, durchlaufSeite, weitereAngabenOeffnen } from "./einrichtung.ts";
import { kategorieName, waehleKategorie } from "./kategorie.ts";
import { HANDY } from "./kopfzeile.ts";
import { gehe, warteAufHydrierung } from "./warten.ts";

/*
 * Abschnitt von belege-steuern: die Positionen eines Belegs am Handy (#1975, DESIGN.md, Positionen eines Belegs). Jede
 * Position ist ein Knopf mit `›`, ihre Felder stehen im Blatt von unten; Verschieben geht über das Menü des Griffs.
 * Gebucht und während die KI ausliest steht dieselbe Übersicht ohne Knopf da. axe hell und dunkel je Zustand: bearbeitbar,
 * Blatt offen, § 13b, Fremdwährung, KI liest aus, GmbH ohne Privatanteil, gebucht. Angelegt wird am Desktop, geprüft in
 * einem eigenen Kontext wie ein Handy (Touch, 375 × 812).
 */

const DURCHLAUF = "belege-steuern-handy" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];
let handyKontext: BrowserContext;
let handy: Page;
let belegUrl = "";
const sql = postgres(databaseUrlFuer(DURCHLAUF), { max: 1 });

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("belege-steuern", DURCHLAUF)));
  handyKontext = await browser.newContext({ storageState: await page.context().storageState(), viewport: HANDY, hasTouch: true, isMobile: true });
  handy = await handyKontext.newPage();
  handy.on("pageerror", (error) => pageErrors.push(error.message));
});

test.afterAll(async () => {
  expect(pageErrors).toEqual([]);
  await handyKontext.close();
  await page.context().close();
  await sql.end();
});

/** Lädt den Beleg auf dem Handy neu, im Modus hell oder dunkel */
async function handyLaden(modus: "hell" | "dunkel" = "hell"): Promise<void> {
  await handy.addInitScript((m) => localStorage.setItem("haben-modus", m), modus);
  await gehe(handy, belegUrl);
  await warteAufHydrierung(handy);
}

/** axe hell und dunkel, im jeweils frisch geladenen Beleg; `vorher` stellt den Zustand nach dem Laden her */
async function axeHellUndDunkel(zustand: string, vorher?: () => Promise<void>): Promise<void> {
  for (const modus of ["hell", "dunkel"] as const) {
    await handyLaden(modus);
    if (vorher) await vorher();
    // Erst nach den Übergängen der Farben (--fade) messen. Ganz unten wie in ohneAxeVerstoesse: Der Router stellt nach dem
    // Neuladen die alte Lage wieder her, und was dann halb unter dem Seitenkopf liegt, meldet axe als zu kleines Ziel
    await handy.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await handy.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    expect(await axeVerstoesse(handy), `${zustand}, ${modus}`).toEqual([]);
  }
  await handyLaden("hell");
}

async function speichern(): Promise<void> {
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
}

async function belegHochladen(browser: Browser, datei: string, lieferant: string): Promise<void> {
  await gehe(page, "/belege");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: datei, mimeType: "image/jpeg", buffer: await receiptJpeg(browser, lieferant) }]);
  await expect(page.getByText(`${datei}: abgelegt.`)).toBeVisible();
  await page
    .getByRole("link", { name: new RegExp(datei.replace(".", "\\.")) })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufHydrierung(page);
  belegUrl = new URL(page.url()).pathname;
  await page.getByLabel("Lieferant", { exact: true }).fill(lieferant);
  await page.getByLabel("Belegdatum").fill(day(-5));
}

/** Mindesthöhe einer Tippfläche in px (WCAG 2.5.8 verlangt 24, DESIGN.md 44 am Handy) */
const hoehe = async (element: Locator) => (await element.boundingBox())!.height;

test("Handy: Positionen als Knöpfe mit Kategorie, Betrag und Privatanteil, Bearbeiten im Blatt", async ({ browser }) => {
  await belegHochladen(browser, "funknetz-handy.jpg", "Funknetz Mobil GmbH");
  const karte = positionsKarte(page);
  await waehleKategorie(kategorieFeld(page, 1), "telefon");
  await beschreibungFeld(page, 1).fill("Tarif Business M");
  await bruttoFeld(page, 1).fill("34,99");
  await karte.getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Privatanteil abspalten", exact: true }).click();
  await karte.getByLabel("Prozent privat Position 1", { exact: true }).fill("40");
  await positionHinzufuegen(page);
  await waehleKategorie(kategorieFeld(page, 2), "internet");
  await beschreibungFeld(page, 2).fill("Datenoption 10 GB");
  await bruttoFeld(page, 2).fill("9,90");
  await speichern();

  await handyLaden();
  // Zwei Knöpfe, jeder mit Kategorie, Beschreibung, Betrag und Satz, der erste mit „davon privat“ und der Entnahme
  await expect(positionKnopf(handy, 1)).toHaveAccessibleName(
    /^Position 1: Telefon.*Brutto 34,99\s€.*Tarif Business M.*19\s%.*davon privat 40\s%.*Privat brutto 14,00\s€/,
  );
  await expect(positionKnopf(handy, 2)).toHaveAccessibleName(/^Position 2: Internet.*9,90\s€.*Datenoption 10 GB/);
  await expect(positionKnopf(handy, 1)).toHaveAttribute("aria-haspopup", "dialog");
  await expect(positionKnopf(handy, 1).locator("[data-icon]")).toHaveCount(1);
  // Die Felder stehen nicht in der Liste
  await expect(kategorieFeld(handy, 1)).toHaveCount(0);
  // Tippflächen: Knopf mindestens 56 px, Griff 44 px
  expect(await hoehe(positionKnopf(handy, 1))).toBeGreaterThanOrEqual(56);
  const griff = positionsKarte(handy).getByRole("button", { name: "Position 2 verschieben", exact: true });
  expect(await hoehe(griff)).toBeGreaterThanOrEqual(44);
  // Nichts ragt aus dem Bild
  expect(await handy.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Öffnen: Blatt „Position 1“, der Fokus auf dem Titel, damit die Tastatur nicht aufspringt
  await positionOeffnen(handy, 1);
  const blatt = positionBlatt(handy);
  await expect(blatt).toHaveAccessibleName("Position 1");
  await expect(blatt.getByRole("heading", { name: "Position 1" })).toBeFocused();
  // Die Seite dahinter rollt nicht mit
  expect(await handy.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe("hidden");
  await expect(kategorieFeld(handy, 1)).toHaveValue(kategorieName("telefon"));
  await expect(handy.getByLabel("Prozent privat Position 1", { exact: true })).toHaveValue("40");
  // Die Symbolknöpfe im Blatt haben 44 px Tippfläche
  for (const name of ["Position 1 entfernen", "Mehr zu Position 1"])
    expect(await hoehe(blatt.getByRole("button", { name, exact: true })), name).toBeGreaterThanOrEqual(44);
  // „davon privat“: Prozent beginnt mit dem Text „davon privat“ rechts der Linie (#2783) und reicht bis an die Kante von
  // Brutto, die Entnahme steht so breit wie der Satz darunter; keine Lücke dazwischen
  const fluchten = await blatt.evaluate((b) => {
    const rand = (sel: string) => {
      const r = b.querySelector(sel)!.getBoundingClientRect();
      return { links: Math.round(r.left), rechts: Math.round(r.right) };
    };
    const position = ".position-row[data-position]";
    const prozent = rand(".position-anteil .prozent-feld");
    const entnahme = rand(".position-anteil .anteil-betrag input");
    const satz = rand(`${position} .position-satz input`);
    const text = document.createRange();
    text.selectNodeContents(b.querySelector(".position-anteil .anteil-name > :first-child")!);
    return {
      prozentLinks: prozent.links - Math.round(text.getBoundingClientRect().left),
      prozentRechts: prozent.rechts - rand(`${position} .position-betrag input`).rechts,
      entnahme: [entnahme.links - satz.links, entnahme.rechts - satz.rechts],
    };
  });
  expect(fluchten, "Prozent bis Brutto, Entnahme unter Satz").toEqual({ prozentLinks: 0, prozentRechts: 0, entnahme: [0, 0] });
  // Eine Änderung steht nach „Fertig“ im Knopf, der Fokus geht an ihn zurück
  await beschreibungFeld(handy, 1).fill("Tarif Business L");
  await blattFertig(handy);
  await expect(positionKnopf(handy, 1)).toBeFocused();
  await expect(positionKnopf(handy, 1)).toContainText("Tarif Business L");
  // Esc schließt ebenso
  await positionOeffnen(handy, 2);
  await handy.keyboard.press("Escape");
  await expect(positionBlatt(handy)).toHaveCount(0);
  await expect(positionKnopf(handy, 2)).toBeFocused();
  // Ein Tipp auf die abgedunkelte Fläche darüber auch
  await positionOeffnen(handy, 2);
  await handy.touchscreen.tap(Math.round(HANDY.width / 2), 8);
  await expect(positionBlatt(handy)).toHaveCount(0);
  await expect(positionKnopf(handy, 2)).toBeFocused();

  // Verschieben über das Menü des Griffs, nicht durch Ziehen
  await griff.click();
  await handy.getByRole("menuitem", { name: "Nach oben", exact: true }).click();
  await expect(positionKnopf(handy, 1)).toContainText("Internet");
  await expect(positionKnopf(handy, 2)).toContainText("Telefon");

  // „Position hinzufügen“ öffnet das Blatt der neuen Position, der Fokus steht in der Kategorie
  await positionHinzufuegen(handy);
  await expect(positionBlatt(handy)).toHaveAccessibleName("Position 3");
  await expect(kategorieFeld(handy, 3)).toBeFocused();
  // Entfernen im Blatt schließt es; der Fokus geht an den Knopf der Position davor
  await positionBlatt(handy).getByRole("button", { name: "Position 3 entfernen", exact: true }).click();
  await expect(positionBlatt(handy)).toHaveCount(0);
  await expect(positionKnopf(handy, 3)).toHaveCount(0);
  await expect(positionKnopf(handy, 2)).toBeFocused();

  await axeHellUndDunkel("bearbeitbar");
  await axeHellUndDunkel("Blatt offen", () => positionOeffnen(handy, 1));
  // Nichts davon gespeichert: Nach dem Laden wieder Telefon vor Internet
  await expect(positionKnopf(handy, 1)).toContainText("Telefon");
});

/** Breite des Texts in einem Feld und der Platz, den × und Kalender ihm lassen, aus dem Rahmen des Felds gerechnet */
const textUndPlatz = (feld: Locator) =>
  feld.evaluate((el: HTMLInputElement) => {
    const stil = getComputedStyle(el);
    const rand = [stil.borderLeftWidth, stil.paddingLeft, stil.paddingRight, stil.borderRightWidth].map(Number.parseFloat);
    const stift = document.createElement("canvas").getContext("2d")!;
    stift.font = stil.font;
    return {
      text: stift.measureText(el.value).width,
      platz: el.getBoundingClientRect().width - rand.reduce((summe, breite) => summe + breite, 0),
    };
  });

test("Handy: Unter „Leistung“ steht in beiden Feldern das ganze Datum, auch mit einer Meldung darunter (#4123)", async () => {
  await handyLaden();
  const von = handy.getByLabel("Leistung von", { exact: true });
  const bis = handy.getByLabel("Leistung bis", { exact: true });
  try {
    for (const width of [320, 375, 430, 700, 1280]) {
      await handy.setViewportSize({ width, height: 812 });
      await von.fill("04.12.2026");
      await bis.fill("08.12.2026");
      for (const feld of [von, bis]) {
        const { text, platz } = await textUndPlatz(feld);
        expect(platz, `${width} px`).toBeGreaterThanOrEqual(text);
        for (const knopf of await feld.locator("xpath=..").getByRole("button").all()) {
          const box = (await knopf.boundingBox())!;
          expect(Math.min(box.width, box.height), `${width} px`).toBeGreaterThanOrEqual(44);
        }
        // Kein ganzes Datum: Die Meldung steht unter ihrem Feld, und das Feld bleibt so breit, wie es war
        await feld.fill("31.12.");
        await feld.blur();
        const meldung = handy.locator(".beleg-leistung .field-error");
        await expect(meldung).toBeVisible();
        expect((await textUndPlatz(feld)).platz, `${width} px, mit Meldung`).toBeCloseTo(platz, 0);
        const box = (await feld.boundingBox())!;
        expect((await meldung.boundingBox())!.y, `${width} px, Meldung`).toBeGreaterThanOrEqual(box.y + box.height);
        await feld.fill("08.12.2026");
        await expect(meldung).toHaveCount(0);
      }
    }
  } finally {
    await handy.setViewportSize(HANDY);
    await handyLaden();
  }
});

test("Handy: „Buchen“ springt an die Position mit Fehler, „Rest als Position“ öffnet ihr Blatt", async () => {
  await handyLaden();
  // Ohne Kategorie bucht der Beleg nicht: Der Knopf der Position ist ungültig und nennt den Grund
  await positionOeffnen(handy, 1);
  await kategorieFeld(handy, 1).fill("");
  await kategorieFeld(handy, 1).press("Enter");
  await blattFertig(handy);
  // Am Handy steht „Buchen“ in der Leiste unten
  await handy.locator(".action-bar").getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(positionKnopf(handy, 1)).toBeFocused();
  await expect(positionKnopf(handy, 1)).toHaveAttribute("aria-invalid", "true");
  await expect(positionKnopf(handy, 1)).toHaveAccessibleDescription(/Kategorie/);
  await expect(positionKnopf(handy, 1)).toContainText("Ohne Kategorie");
  await positionOeffnen(handy, 1);
  await waehleKategorie(kategorieFeld(handy, 1), "telefon");
  await blattFertig(handy);
  await expect(positionKnopf(handy, 1)).not.toHaveAttribute("aria-invalid", "true");

  // Ein Rest gegen den Beleg wird mit einem Tipp zur Position, ihr Blatt ist offen, der Fokus im Betrag (34,99 € + 9,90 €)
  await gesamtLautBeleg(handy).fill("50,00");
  await positionsKarte(handy).getByRole("button", { name: "Rest als Position", exact: true }).click();
  await expect(positionBlatt(handy)).toHaveAccessibleName("Position 3");
  await expect(bruttoFeld(handy, 3)).toBeFocused();
  await expect(bruttoFeld(handy, 3)).toHaveValue("5,11");
  await blattFertig(handy);
  await expect(positionKnopf(handy, 3)).toBeFocused();

  // Der Mülleimer einer Zeile ohne Position hat am Handy mit Touch 44 px (vorher 32 px)
  await positionsKarte(handy).getByRole("button", { name: "Steuersatz vom Beleg", exact: true }).click();
  const muell = positionsKarte(handy).getByRole("button", { name: /^Steuersatz .* laut Beleg entfernen$/ });
  expect(await hoehe(muell)).toBeGreaterThanOrEqual(44);
  expect((await muell.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  expect(await handy.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Nichts davon gespeichert
});

test("Handy: Fremdwährung und § 13b zeigen die Beträge in der Währung und netto", async () => {
  await weitereAngabenOeffnen(page);
  await page.getByLabel("Währung", { exact: true }).fill("USD");
  await page.getByLabel("Währung", { exact: true }).press("Tab");
  await speichern();
  await handyLaden();
  // Der Knopf zeigt den Betrag wie das Feld, mit dem Code der Währung statt €
  await expect(positionKnopf(handy, 1)).toHaveAccessibleName(/^Position 1: Telefon.*Brutto\sUSD \d+,\d{2}\sUSD/);
  const imKnopf = (await positionKnopf(handy, 1).locator(".knopf-betrag").textContent())!.match(/(\d+,\d{2})\sUSD/)![1];
  await positionOeffnen(handy, 1);
  await expect(bruttoFeld(handy, 1, "USD")).toHaveValue(imKnopf!);
  await blattFertig(handy);
  await axeHellUndDunkel("Fremdwährung");
  await page.getByLabel("Währung", { exact: true }).fill("EUR");
  await page.getByLabel("Währung", { exact: true }).press("Tab");
  await speichern();

  await umsatzsteuerWaehlen(page, "eu");
  await speichern();
  await handyLaden();
  // Bei § 13b stehen die Beträge netto: 34,99 € brutto zu 19 % sind 29,40 €
  await expect(positionKnopf(handy, 1)).toHaveAccessibleName(/^Position 1: Telefon.*Netto 29,40\s€/);
  await axeHellUndDunkel("§ 13b");
  await umsatzsteuerWaehlen(page, "");
  await speichern();
});

test("Schmales Fenster mit Scrollleiste: Das Blatt hält die Breite der Seite, auch mit der Auswahl darin", async ({ browser }) => {
  // Ein Desktop-Browser unter 640 px mit klassischer Scrollleiste (15 px): Die Sperre der Seite nimmt sie weg, der Rand hält
  // ihre Breite, sonst spränge der Beleg hinter dem Blatt in die Breite
  const kontext = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 600, height: 700 } });
  const seite = await kontext.newPage();
  try {
    // Headless blendet Scrollleisten aus (--hide-scrollbars): eine Leiste von 15 px, die wie im Browser mit der Sperre der
    // Seite (overflow: hidden) wegfällt
    await seite.addInitScript(() => {
      const breite = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!.get!;
      Object.defineProperty(Element.prototype, "clientWidth", {
        get(this: Element) {
          if (this !== document.documentElement) return breite.call(this);
          return window.innerWidth - (getComputedStyle(this).overflowY === "hidden" ? 0 : 15);
        },
      });
    });
    await gehe(seite, belegUrl);
    await warteAufHydrierung(seite);
    expect(await seite.evaluate(() => window.innerWidth - document.documentElement.clientWidth)).toBe(15);
    const rand = () => seite.evaluate(() => getComputedStyle(document.body).paddingRight);
    await positionOeffnen(seite, 1);
    expect(await rand(), "Blatt offen").toBe("15px");
    // Die Auswahl der Kategorie öffnet als zweites Blatt darüber; die Breite der Leiste bleibt die gemessene
    await kategorieFeld(seite, 1).click();
    await expect(seite.locator(".option-sheet[open]")).toHaveCount(1);
    expect(await rand(), "Auswahl im Blatt offen").toBe("15px");
  } finally {
    await kontext.close();
  }
});

test("Handy: Während die KI ausliest, steht die Übersicht ohne Knopf da", async () => {
  const id = belegUrl.split("/").pop()!;
  const [vorher] = await sql`select extraction_status, extraction_queue_position from documents where id = ${id}`;
  await sql`update documents set extraction_status = 'wartet', extraction_queue_position = 1 where id = ${id}`;
  try {
    await handyLaden();
    await expect(positionsKarte(handy).getByRole("group", { name: "Position 1", exact: true })).toContainText("Telefon");
    await expect(positionKnopf(handy, 1)).toHaveCount(0);
    // Gesperrt wie alle Felder, bis die KI fertig ist
    await expect(positionsKarte(handy).getByRole("button", { name: "Position hinzufügen" })).toBeDisabled();
    await axeHellUndDunkel("KI liest aus");
  } finally {
    await sql`update documents set extraction_status = ${vorher!.extraction_status}, extraction_queue_position = ${vorher!.extraction_queue_position} where id = ${id}`;
  }
});

test("Handy: Privatanteil nach Fläche über ⋯ im Blatt, am Knopf mit Entnahme (#2721)", async ({ browser }) => {
  const url = belegUrl;
  await belegHochladen(browser, "miete-handy.jpg", "Hausverwaltung Nord");
  await waehleKategorie(kategorieFeld(page, 1), "miete");
  await bruttoFeld(page, 1).fill("1.150,00");
  await speichern();
  await handyLaden();
  await positionOeffnen(handy, 1);
  const blatt = positionBlatt(handy);
  await blatt.getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
  await handy.getByRole("menuitem", { name: /^Privatanteil nach Fläche/ }).click();
  // Die Felder stehen im Blatt, der Fokus in der betrieblichen Fläche
  const betrieblich = blatt.getByLabel("Betriebliche Fläche Position 1 in Quadratmetern", { exact: true });
  await expect(betrieblich).toBeFocused();
  await betrieblich.fill("14,77");
  await blatt.getByLabel("Ganze Fläche Position 1 in Quadratmetern", { exact: true }).fill("80,42");
  await expect(blatt.getByText("= 18,3661 % betrieblich, aufgerundet auf 18,37 %, privat 81,63 %")).toBeVisible();
  await blattFertig(handy);
  // 81,63 % von 1.150,00 € sind 938,75 €
  await expect(positionKnopf(handy, 1)).toContainText(/davon privat nach Fläche 81,63\s%.*938,75\s€/);
  const gespeichert = handy.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await handy.locator(".action-bar").getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  // Wieder geöffnet: Knopf und Blatt mit den Flächen
  await handyLaden();
  await expect(positionKnopf(handy, 1)).toContainText(/davon privat nach Fläche 81,63\s%.*938,75\s€/);
  await positionOeffnen(handy, 1);
  await expect(positionBlatt(handy).getByLabel("Ganze Fläche Position 1 in Quadratmetern", { exact: true })).toHaveValue("80,42");
  await axeHellUndDunkel("Fläche im Blatt", () => positionOeffnen(handy, 1));
  await belegLoeschen(page);
  belegUrl = url;
});

test("Handy: In der GmbH gibt es keinen Privatanteil", async ({ browser }) => {
  const [vorher] = await sql`select rechtsform from company`;
  await sql`update company set rechtsform = 'gmbh'`;
  try {
    const url = belegUrl;
    await belegHochladen(browser, "gmbh-handy.jpg", "Bürohaus Nord GmbH");
    await waehleKategorie(kategorieFeld(page, 1), "buero");
    await bruttoFeld(page, 1).fill("23,80");
    await speichern();
    await handyLaden();
    await expect(positionKnopf(handy, 1)).not.toContainText("privat");
    await positionOeffnen(handy, 1);
    await positionBlatt(handy).getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
    await expect(handy.getByRole("menuitem", { name: /Privatanteil/ })).toHaveCount(0);
    await handy.keyboard.press("Escape");
    await axeHellUndDunkel("GmbH", () => positionOeffnen(handy, 1));
    await belegLoeschen(page);
    belegUrl = url;
  } finally {
    await sql`update company set rechtsform = ${vorher!.rechtsform}`;
  }
});

test("Handy: Gebucht steht die Übersicht ohne Knopf und ohne Griff da", async () => {
  await gehe(page, belegUrl);
  await warteAufHydrierung(page);
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await page.getByRole("dialog", { name: "Beleg buchen?" }).getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.locator(".page-head")).toContainText("Gebucht");
  await handyLaden();
  const karte = positionsKarte(handy);
  await expect(karte.getByRole("group", { name: "Position 1", exact: true })).toContainText(/Telefon.*davon privat [\d,]+\s%/);
  await expect(karte.getByRole("group", { name: "Position 2", exact: true })).toContainText("Internet");
  await expect(positionKnopf(handy, 1)).toHaveCount(0);
  await expect(karte.getByRole("button", { name: /verschieben$/ })).toHaveCount(0);
  await axeHellUndDunkel("gebucht");
});
