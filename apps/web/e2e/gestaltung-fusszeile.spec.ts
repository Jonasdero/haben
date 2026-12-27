import { expect, test } from "@playwright/test";
import { fokusAuf, gehe, mitServerAufrufen, serverAufrufe, warteAufHydrierung } from "./warten.ts";
import { BREIT, platzhalter, einstellungen, vorschauKnopf, blatt, fuss, bereichHinUndZurueck, gestaltungEinrichten } from "./gestaltung.ts";

/**
 * Gestaltung der Belege (#113), Eigene Fußzeile: Platzhalter, Auszeichnungen, Spalten und Speichern. Eigener Durchlauf mit eigener Firma (e2e/gestaltung.ts).
 */

gestaltungEinrichten();

test("Eigene Fußzeile: Platzhalter, Prüfung und Übernahme aufs Blatt", async ({ browser }) => {
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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
    await expect(karte.getByLabel("Eigene Fußzeile")).toBeChecked();
    await expect(karte.getByLabel("Spalte 2", { exact: true })).toHaveValue("\nBankverbindung");
    await expect(karte.getByLabel("Spalte 3", { exact: true })).toHaveValue("{steuernummer}");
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
  const page = await einstellungen(browser);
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

test("Nach dem Verringern der Spalten fügt der Platzhalter-Knopf einer sichtbaren Spalte in sie ein", async ({ browser }) => {
  const page = await einstellungen(browser);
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

test("Die Meldung „Fußzeile gespeichert“ bleibt stehen, wenn sich die Spalten ändern, und der Knopf behält den Fokus (#4246)", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Fußzeile" });
  await karte.getByLabel("Eigene Fußzeile").check();
  await karte.getByLabel("Spalte 1", { exact: true }).fill("Sprechzeiten Mo bis Fr");
  const speichern = serverAufrufe(page);
  await karte.getByRole("button", { name: "Fußzeile speichern" }).press("Enter");
  await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert");
  // Speichern und Neuladen ganz durch, dann muss die Meldung noch stehen
  await speichern.fertig();
  try {
    await fokusAuf(page, karte.getByRole("button", { name: "Fußzeile speichern" }));
    await expect(karte.getByRole("status").last()).toContainText("Fußzeile gespeichert", { timeout: 1000 });
  } finally {
    await karte.getByLabel("Eigene Fußzeile").uncheck();
    await mitServerAufrufen(page, () => karte.getByRole("button", { name: "Fußzeile speichern" }).click());
    await page.context().close();
  }
});

test("Fußzeile: Eine Änderung gleich nach „gespeichert“ bleibt, auch wenn das Neuladen dauert", async ({ browser }) => {
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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

test("Ein Platzhalter-Knopf ohne Klick ins Feld lässt den vorhandenen Text vorne stehen", async ({ browser }) => {
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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
