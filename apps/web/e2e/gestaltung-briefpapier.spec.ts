import { expect, test } from "@playwright/test";
import { bilder, fokusAuf, warteAufHydrierung } from "./warten.ts";
import { serverAnhalten } from "./bank-panel.ts";
import { belegTextFeld } from "./editor-abschnitte.ts";
import {
  pdfMitFormularfeld,
  einstellungen,
  vorschauKnopf,
  blatt,
  svg,
  gesetzt,
  panel,
  fuss,
  briefbogenPng,
  gestaltungEinrichten,
  amUnterenRandDruecken,
  aufrufScheitert,
  meldungMitNeuenDaten,
  neueDatenSpaeter,
} from "./gestaltung.ts";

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
  // Der Fokus bleibt auf dem Knopf, bei Fehler und Erfolg; der heißt danach „Anderes Briefpapier wählen“ (#4225)
  const waehlen = async (knopf: string, datei: string | { name: string; mimeType: string; buffer: Buffer }) => {
    const [auswahl] = await Promise.all([page.waitForEvent("filechooser"), amUnterenRandDruecken(karte.getByRole("button", { name: knopf }))]);
    await auswahl.setFiles(datei);
  };
  await waehlen("Briefpapier hochladen", { name: "zu-gross.png", mimeType: "image/png", buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
  await expect(karte.getByRole("alert")).toContainText("höchstens 2 MB");
  await waehlen("Briefpapier hochladen", { name: "kaputt.png", mimeType: "image/png", buffer: Buffer.from("kein Bild") });
  await expect(karte.getByRole("alert")).toContainText("Als Briefpapier gehen PNG, JPEG und PDF.");
  await bilder(page);
  await expect(karte.getByRole("button", { name: "Briefpapier hochladen" })).toBeFocused();
  await waehlen("Briefpapier hochladen", "public/icon-192.png");
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await expect(karte.getByRole("status").last()).toContainText("Briefpapier gespeichert.");
  await bilder(page);
  await expect(karte.getByRole("button", { name: "Anderes Briefpapier wählen" })).toBeFocused();
  await karte.getByRole("button", { name: "Alle Seiten" }).click();
  // Scheitert das Speichern, behält der Knopf den Fokus; danach ist er gesperrt und die Meldung bekommt ihn (#4246)
  const speichern = karte.getByRole("button", { name: "Speichern" });
  await aufrufScheitert(page);
  await speichern.press("Enter");
  await expect(karte.getByRole("alert")).toBeVisible();
  await fokusAuf(page, speichern);
  await speichern.press("Enter");
  await fokusAuf(page, karte.getByRole("status").filter({ hasText: "Gespeichert. Gilt" }));

  await page.reload();
  await warteAufHydrierung(page);
  await expect(karte.getByRole("button", { name: "Alle Seiten" })).toHaveAttribute("aria-pressed", "true");
  await karte.getByRole("button", { name: "Erste Seite" }).click();
  await karte.getByRole("button", { name: "Speichern" }).click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");
  const entfernen = async () => {
    await amUnterenRandDruecken(karte.getByRole("button", { name: "Entfernen" }));
    await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).press("Enter");
  };
  // Wer inzwischen in einer anderen Karte ist, behält den Fokus dort (#4225)
  const logo = page.getByRole("button", { name: "Logo hochladen" });
  const server = await serverAnhalten(page);
  server.anhalten();
  await entfernen();
  await server.wartet();
  await logo.focus();
  await server.freigeben();
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await bilder(page);
  await expect(logo).toBeFocused();
  // Auch wenn die neuen Daten später kommen, bleiben Fokus und Meldung im Bild (#4246)
  const meldung = (text: string) => karte.getByRole("status").filter({ hasText: text });
  await neueDatenSpaeter(page);
  await meldungMitNeuenDaten(page, meldung("Briefpapier gespeichert."), () => waehlen("Briefpapier hochladen", "public/icon-192.png"));
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();
  await meldungMitNeuenDaten(page, meldung("Briefpapier entfernt."), entfernen);
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  // „Entfernen“ gibt es ohne Briefpapier nicht mehr, der Fokus geht auf die Meldung (#4225)
  await fokusAuf(page, meldung("Briefpapier entfernt."));
  await page.context().close();
});

test("ungeeignetes PDF erst nach Bestätigung nur als Bild speichern", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  const datei = { name: "briefpapier.pdf", mimeType: "application/pdf", buffer: pdfMitFormularfeld() };

  // Über den Knopf statt direkt ins Eingabefeld: Nur dann hat er vor der Rückfrage den Fokus
  const hochladen = karte.getByRole("button", { name: "Briefpapier hochladen" });
  const [auswahl] = await Promise.all([page.waitForEvent("filechooser"), hochladen.press("Enter")]);
  await auswahl.setFiles(datei);
  const rueckfrage = page.getByRole("dialog", { name: "PDF nur als Bild verwenden?" });
  await expect(rueckfrage.getByText("Dieses PDF lässt sich nicht verlustfrei als Briefpapier einbinden.")).toBeVisible();
  await expect(rueckfrage.getByText("Das PDF enthält Formularfelder.")).toBeVisible();
  await expect(rueckfrage.getByRole("button", { name: "Als Bild speichern" })).toBeVisible();
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).press("Enter");
  await expect(rueckfrage).toHaveCount(0);
  await expect(hochladen).toBeFocused();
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

test("Ränder neben dem Briefpapier: prüfen, speichern, in der Vorschau ändern, mit dem Briefpapier entfernen (#665)", async ({ browser }) => {
  const page = await einstellungen(browser);
  const karte = page.getByRole("region", { name: "Briefpapier" });
  const links = karte.getByLabel("Rand links (mm)");
  const rechts = karte.getByLabel("Rand rechts (mm)");
  const speichern = karte.getByRole("button", { name: "Speichern" });
  // Ohne Briefpapier gibt es nichts, neben dem der Inhalt stehen müsste
  await expect(rechts).toHaveCount(0);
  await karte.getByLabel("Datei für das Briefpapier").setInputFiles("public/icon-192.png");
  await expect(karte.getByRole("img", { name: "Aktuelles Briefpapier" })).toBeVisible();

  // Zu schmal und zusammen zu breit: Die Meldung steht am Feld, das den Fokus bekommt
  await rechts.fill("5 mm");
  await expect(rechts).toHaveValue("5");
  await speichern.click();
  await expect(rechts).toBeFocused();
  await expect(rechts).toHaveAccessibleDescription(/Zu klein: mindestens 10\smm/);
  await rechts.fill("55");
  await links.fill("70");
  await expect(links, "zu breit steht schon beim Tippen da").toHaveAccessibleDescription(/höchstens 30\smm/);
  await speichern.click();
  await expect(links).toBeFocused();
  await links.fill("");
  await speichern.click();
  await expect(karte.getByRole("status").last()).toContainText("Gespeichert");

  await page.goto("/rechnungen/neu");
  await warteAufHydrierung(page);
  await vorschauKnopf(page).click();
  await page.getByRole("dialog", { name: "Vorschau" }).getByRole("button", { name: "Gestaltung" }).click();
  const imPanel = panel(page).getByLabel("Rand rechts (mm)");
  await expect(imPanel).toHaveValue("55");
  await expect.poll(() => svg(page)).toContain("<image");
  const schmal = await gesetzt(page);
  await imPanel.fill("");
  await expect.poll(() => gesetzt(page)).not.toBe(schmal);
  await panel(page).getByRole("button", { name: "Verwerfen" }).click();
  await expect(imPanel).toHaveValue("55");
  await expect.poll(() => gesetzt(page)).toBe(schmal);

  await page.goto("/einstellungen?bereich=gestaltung");
  await warteAufHydrierung(page);
  await expect(rechts).toHaveValue("55");
  await karte.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Briefpapier entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(karte.getByText("Noch kein Briefpapier.")).toBeVisible();
  await expect(rechts).toHaveCount(0);
  // Auch ein neues Briefpapier beginnt mit den üblichen Rändern
  await page.reload();
  await warteAufHydrierung(page);
  await karte.getByLabel("Datei für das Briefpapier").setInputFiles("public/icon-192.png");
  await expect(rechts).toHaveValue("");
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
