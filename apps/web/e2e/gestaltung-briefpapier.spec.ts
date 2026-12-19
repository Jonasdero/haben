import { expect, test } from "@playwright/test";
import { warteAufHydrierung } from "./warten.ts";
import { belegTextFeld } from "./editor-abschnitte.ts";
import { pdfMitFormularfeld, einstellungen, vorschauKnopf, blatt, svg, fuss, briefbogenPng, gestaltungEinrichten } from "./gestaltung.ts";

/**
 * Gestaltung der Belege (#113), Briefpapier: hochladen, Seiten, Fußzeile weglassen und die Vorschau auf einem langen Blatt. Eigener Durchlauf mit eigener Firma (e2e/gestaltung.ts).
 */

gestaltungEinrichten();

// Jede Segmented-Gruppe hat ihren Namen sichtbar darüber, nicht nur im aria-label (DESIGN.md, #2111)
test("Größe, Stelle und Seiten mit Briefpapier stehen sichtbar über ihren Knöpfen", async ({ browser }) => {
  const page = await einstellungen(browser);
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

test("Briefpapier: hochladen, Seiten wählen, entfernen", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await karte.getByLabel("Datei für das Briefpapier").setInputFiles("public/icon-192.png");
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await karte.getByRole("button", { name: "Alle Seiten" }).click();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");

  await page.reload();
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

test("ungeeignetes PDF erst nach Bestätigung nur als Bild speichern", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  const datei = { name: "briefpapier.pdf", mimeType: "application/pdf", buffer: pdfMitFormularfeld() };

  await karte.getByLabel("Datei für das Briefpapier").setInputFiles(datei);
  const rueckfrage = page.getByRole("dialog", { name: "PDF nur als Bild verwenden?" });
  await expect(rueckfrage.getByText("Dieses PDF lässt sich nicht verlustfrei als Briefpapier einbinden.")).toBeVisible();
  await expect(rueckfrage.getByText("Das PDF enthält Formularfelder.")).toBeVisible();
  await expect(rueckfrage.getByRole("button", { name: "Als Bild speichern" })).toBeVisible();
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();

  await karte.getByLabel("Datei für das Briefpapier").setInputFiles(datei);
  await page.getByRole("dialog", { name: "PDF nur als Bild verwenden?" }).getByRole("button", { name: "Als Bild speichern" }).click();
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await expect(karte.getByRole("status").last()).toContainText("Briefpapier gespeichert.");
  await karte.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await page.context().close();
});

test("Briefpapier mit eigenem Fuß: Fußzeile weglassen nur nach Rückfrage und nur mit Briefpapier", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  const schalter = karte.getByLabel("Fußzeile steht auf dem Briefpapier");
  // Die E2E-Datenbank kann ein Briefpapier aus einem vorherigen Lauf enthalten.
  if (await karte.getByRole("button", { name: "Entfernen" }).isVisible()) {
    await karte.getByRole("button", { name: "Entfernen" }).click();
    await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
    await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  }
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
  const page = await einstellungen(browser);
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
  const page = await einstellungen(browser);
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

test("Vorschau: Das Briefpapier bleibt auf einem langen Blatt so groß wie im PDF", async ({ browser }) => {
  const page = await einstellungen(browser);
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
