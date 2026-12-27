import { type Browser, expect, type Page, test } from "@playwright/test";
import { serverAnhalten } from "./bank-panel.ts";
import { aktionenEinzeln, aufrufScheitert, editor, einstellungenNav, gestaltungEinrichten, neueDatenSpaeter } from "./gestaltung.ts";
import { bilder, fokusAuf, gehe, warteAufSeite, weiterIn } from "./warten.ts";

/**
 * Gestaltung der Belege (#113), Karte „Markenprofile“: Fokus und Meldungen nach Anlegen, Bearbeiten, Löschen und „Als
 * Standard“ (#4246). Eigener Durchlauf mit eigener Firma (e2e/gestaltung.ts); in markenprofile.spec.ts läge „mit-daten“
 * über der Grenze der Dauer (e2e/dauern.ts).
 */

gestaltungEinrichten();

const EINSTELLUNGEN = "/einstellungen?bereich=gestaltung";
const NAME = "Studio";
const profile = (browser: Browser) => editor(browser, { width: 1280, height: 720 }, "ueberblendung", "hell", EINSTELLUNGEN);
const karte = (page: Page) => page.getByRole("region", { name: "Markenprofile" });

test("Das Formular führt ins Feld „Name“ und zurück auf seinen Knopf, Löschen und „Als Standard“ auf die Meldung (#4246)", async ({ browser }) => {
  const page = await profile(browser);
  // Am Handy ist das Formular höher als das Fenster: Klappt es zu, muss der Knopf wieder ins Bild
  await page.setViewportSize({ width: 375, height: 812 });
  const hinzufuegen = karte(page).getByRole("button", { name: "Markenprofil hinzufügen" });
  const bearbeiten = (name: string) => karte(page).getByRole("button", { name: `${name} bearbeiten` });
  const feld = karte(page).getByRole("form").getByLabel("Name", { exact: true });
  const meldung = (text: string) => karte(page).getByRole("status").filter({ hasText: text });
  await hinzufuegen.press("Enter");
  await fokusAuf(page, feld);
  await karte(page).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await fokusAuf(page, hinzufuegen);
  await hinzufuegen.press("Enter");
  await feld.fill(NAME);
  await aufrufScheitert(page);
  const anlegen = karte(page).getByRole("button", { name: "Markenprofil anlegen" });
  await anlegen.press("Enter");
  await expect(karte(page).getByRole("alert")).toBeVisible();
  await fokusAuf(page, anlegen);
  // Mit der Eingabe geht auch die Meldung dazu weg
  await karte(page).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await expect(karte(page).getByRole("alert")).toHaveCount(0);
  await hinzufuegen.press("Enter");
  await feld.fill(NAME);
  await anlegen.press("Enter");
  await expect(meldung(`Markenprofil „${NAME}“ angelegt.`)).toBeVisible();
  await fokusAuf(page, hinzufuegen);

  await bearbeiten(NAME).press("Enter");
  await fokusAuf(page, feld);
  // „Bearbeiten“ der anderen Zeile, während das Formular schon offen ist
  await bearbeiten("Standard").press("Enter");
  await fokusAuf(page, feld);
  await expect(feld).toHaveValue("Standard");
  await karte(page).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await fokusAuf(page, bearbeiten("Standard"));
  await bearbeiten(NAME).press("Enter");
  await feld.press("Enter");
  await expect(meldung(`Markenprofil „${NAME}“ gespeichert.`)).toBeVisible();
  await fokusAuf(page, bearbeiten(NAME));

  // Wer während des Speicherns woanders weiterarbeitet, bleibt dort
  await bearbeiten(NAME).press("Enter");
  const server = await serverAnhalten(page);
  server.anhalten();
  await feld.press("Enter");
  await server.wartet();
  // Was man jetzt noch tippte, wäre nach dem Speichern weg
  await expect(feld).toBeDisabled();
  const hex = page.getByRole("form", { name: "Akzentfarbe" }).getByLabel("Hex-Wert");
  await weiterIn(page, hex);
  await server.freigeben();
  await expect(feld).toHaveCount(0);
  await expect(bearbeiten(NAME)).toBeEnabled();
  await fokusAuf(page, hex);

  // „Als Standard“ und „Löschen“ verschwinden aus der Zeile
  for (const name of [NAME, "Standard"]) {
    await karte(page)
      .getByRole("button", { name: `${name} als Standard` })
      .press("Enter");
    await fokusAuf(page, meldung(`„${name}“ ist jetzt das Standardprofil.`));
    await expect(karte(page).getByRole("button", { name: `${name} als Standard` })).toHaveCount(0);
  }
  await karte(page)
    .getByRole("button", { name: `${NAME} löschen` })
    .press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Löschen" }).press("Enter");
  await fokusAuf(page, meldung(`Markenprofil „${NAME}“ gelöscht.`));
  await page.context().close();
});

test("Ein Markenprofil löschen, während man es bearbeitet oder schon woanders ist: Der Fokus bleibt (#4246)", async ({ browser }) => {
  const page = await profile(browser);
  const hinzufuegen = karte(page).getByRole("button", { name: "Markenprofil hinzufügen" });
  const geloescht = karte(page)
    .getByRole("status")
    .filter({ hasText: `Markenprofil „${NAME}“ gelöscht.` });
  const inZeile = (aktion: string) => karte(page).getByRole("button", { name: `${NAME} ${aktion}` });
  const anlegen = async () => {
    // Neu geladen ist das Standardprofil gewählt: Mit dem gewählten Profil würden auch die Karten darunter ersetzt
    await gehe(page, EINSTELLUNGEN);
    await hinzufuegen.press("Enter");
    await karte(page).getByRole("form").getByLabel("Name", { exact: true }).fill(NAME);
    await karte(page).getByRole("button", { name: "Markenprofil anlegen" }).press("Enter");
    await expect(inZeile("löschen")).toBeVisible();
    await gehe(page, EINSTELLUNGEN);
  };
  const bestaetigen = () => page.getByRole("dialog").getByRole("button", { name: "Löschen" }).press("Enter");

  // „Bearbeiten“ hat das Formular geöffnet und ist mit der Zeile weg: „Abbrechen“ führt auf „Hinzufügen“
  await anlegen();
  await inZeile("bearbeiten").press("Enter");
  await inZeile("löschen").press("Enter");
  await bestaetigen();
  await fokusAuf(page, geloescht);
  await karte(page).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await fokusAuf(page, hinzufuegen);

  await anlegen();
  const server = await serverAnhalten(page);
  server.anhalten();
  await inZeile("löschen").press("Enter");
  await bestaetigen();
  await server.wartet();
  const hex = page.getByRole("form", { name: "Akzentfarbe" }).getByLabel("Hex-Wert");
  await weiterIn(page, hex);
  await server.freigeben();
  await expect(geloescht).toBeVisible();
  await fokusAuf(page, hex);
  await page.context().close();
});

test("Wer gleich nach „Markenprofil anlegen“ den Bereich wechselt, bleibt dort (#4246)", async ({ browser }) => {
  const page = await profile(browser);
  await neueDatenSpaeter(page);
  const naechste = await aktionenEinzeln(page);
  await karte(page).getByRole("button", { name: "Markenprofil hinzufügen" }).press("Enter");
  await karte(page).getByRole("form").getByLabel("Name", { exact: true }).fill(NAME);
  await karte(page).getByRole("button", { name: "Markenprofil anlegen" }).press("Enter");
  const anlegen = await naechste();
  await anlegen.continue();
  await anlegen.request().response();
  // Angelegt ist es, die neuen Daten sind noch unterwegs
  await einstellungenNav(page)
    .getByRole("link", { name: /^Rechnungen/ })
    .click();
  const nummernformat = page.getByRole("form", { name: "Nummernformat" });
  await expect(nummernformat).toBeVisible();
  // Jetzt ist auch das Anlegen zu Ende: Wählte es sein Profil noch aus, ginge die Seite zurück
  await bilder(page, 10);
  await warteAufSeite(page);
  await expect(nummernformat).toBeVisible();
  await expect(page).toHaveURL(/bereich=rechnungen/);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await gehe(page, EINSTELLUNGEN);
  await karte(page)
    .getByRole("button", { name: `${NAME} löschen` })
    .press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Löschen" }).press("Enter");
  await expect(karte(page).getByRole("button", { name: `${NAME} löschen` })).toHaveCount(0);
  await page.context().close();
});

test("Nach dem zehnten Markenprofil fehlt „hinzufügen“, der Fokus geht auf die Meldung (#4246)", async ({ browser }) => {
  const page = await profile(browser);
  const hinzufuegen = karte(page).getByRole("button", { name: "Markenprofil hinzufügen" });
  const zeilen = karte(page).getByRole("button", { name: /^Marke \d+ löschen$/ });
  const anlegen = async (name: string) => {
    await hinzufuegen.press("Enter");
    await karte(page).getByRole("form").getByLabel("Name", { exact: true }).fill(name);
    await karte(page).getByRole("button", { name: "Markenprofil anlegen" }).press("Enter");
  };
  try {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
      await anlegen(`Marke ${n}`);
      await expect(zeilen).toHaveCount(n - 1);
    }
    await anlegen("Marke 10");
    await expect(zeilen).toHaveCount(9);
    await expect(hinzufuegen).toHaveCount(0);
    await fokusAuf(page, karte(page).getByRole("status").filter({ hasText: "Markenprofil „Marke 10“ angelegt." }));
  } finally {
    await gehe(page, EINSTELLUNGEN);
    for (let rest = await zeilen.count(); rest > 0; rest--) {
      await zeilen.first().click();
      await page.getByRole("dialog").getByRole("button", { name: "Löschen" }).click();
      await expect(zeilen).toHaveCount(rest - 1);
    }
  }
  await page.context().close();
});
