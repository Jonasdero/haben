import { type Browser, expect, type Locator, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { databaseUrlFuer } from "./durchlaeufe.ts";
import { aktionenEinzeln, aufrufScheitert, editor, gestaltungEinrichten, neueDatenSpaeter } from "./gestaltung.ts";
import {
  datei,
  dateiWaehlen,
  eigene,
  erledigt,
  gespeichert,
  hochladen,
  kachel,
  karte,
  layoutFuer,
  loeschen,
  loeschenDruecken,
  meldung,
  OHNE_PFLICHTANGABEN,
  serverAnhalten,
  startvorlage,
} from "./layouts.ts";
import { bilder, fokusAuf, gehe, weiterIn } from "./warten.ts";

/**
 * Gestaltung der Belege (#113), Liste der eigenen Layouts: Fokus und Meldungen nach Hochladen, Ersetzen, Umbenennen und
 * Löschen (#4225), die Muster und lange Namen (#4246). Eigener Durchlauf mit eigener Firma (e2e/gestaltung.ts); in layouts.spec.ts läge „mit-daten“ über der
 * Grenze der Dauer (e2e/dauern.ts).
 */

gestaltungEinrichten();

const EINSTELLUNGEN = "/einstellungen?bereich=gestaltung";
const layouts = (browser: Browser) => editor(browser, { width: 1400, height: 1000 }, "ueberblendung", "hell", EINSTELLUNGEN);

test("Hochladen und Ersetzen ohne Pakete: Der Fokus bleibt auf dem Knopf, bei Fehler und Erfolg (#4225)", async ({ browser }) => {
  const page = await layouts(browser);
  const vorlage = await startvorlage(page);
  const pruefen = hochladen(page).getByRole("button", { name: "Prüfen und speichern" });
  await datei(page, "Hausstil", OHNE_PFLICHTANGABEN);
  await expect(meldung(page)).toContainText("verwendet diese Pflichtfelder nicht");
  await fokusAuf(page, pruefen);
  await datei(page, "Hausstil", vorlage);
  await expect(meldung(page)).toContainText("Geprüft und gespeichert");
  await fokusAuf(page, pruefen);

  // Der Knopf klebt weder am Feld darüber noch an der Meldung darunter. In einem Schritt gemessen: Die Seite kann noch rollen
  const abstand = await hochladen(page).evaluate((form) => {
    const lage = (was: string) => form.querySelector(was)!.getBoundingClientRect();
    const knopf = lage("button[type=submit]");
    return { oben: knopf.top - lage(".form-grid").bottom, unten: lage(".banner:not(.banner-warn)").top - knopf.bottom };
  });
  expect(abstand.oben).toBeGreaterThanOrEqual(12);
  expect(abstand.unten).toBeGreaterThanOrEqual(12);

  const ersetzen = eigene(page).getByRole("button", { name: "Hausstil ersetzen" });
  await dateiWaehlen(page, ersetzen, OHNE_PFLICHTANGABEN);
  await expect(eigene(page).getByRole("alert")).toContainText("verwendet diese Pflichtfelder nicht");
  await fokusAuf(page, ersetzen);
  await dateiWaehlen(page, ersetzen, `${vorlage}\n// geändert\n`);
  await expect(erledigt(page, "„Hausstil“ geprüft und ersetzt.")).toBeVisible();
  await fokusAuf(page, ersetzen);
  // Die Meldung kann einen Hinweis tragen, etwa auf eine fehlende Schrift: „Umbenennen“ abzubrechen nimmt sie nicht weg
  await eigene(page).getByRole("button", { name: "Hausstil umbenennen", exact: true }).press("Enter");
  await eigene(page).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await bilder(page);
  await expect(erledigt(page, "„Hausstil“ geprüft und ersetzt.")).toBeVisible();
  await loeschen(page, "Hausstil");
  await page.context().close();
});

test("Umbenennen führt ins Feld und zurück auf den Knopf, Löschen auf die Meldung; jeder Knopf nennt sein Layout (#4225)", async ({ browser }) => {
  const page = await layouts(browser);
  for (const name of ["Hausstil", "Beistil"]) {
    await datei(page, name, await startvorlage(page));
    await expect(eigene(page).getByRole("link", { name: `${name} herunterladen`, exact: true })).toBeVisible();
  }
  const umbenennen = eigene(page).getByRole("button", { name: "Hausstil umbenennen", exact: true });
  const feld = eigene(page).getByLabel("Neuer Name für Hausstil");
  await umbenennen.press("Enter");
  await fokusAuf(page, feld);
  // Ein zweites Mal gedrückt, während das Feld schon offen ist
  await umbenennen.press("Enter");
  await fokusAuf(page, feld);
  await eigene(page).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await expect(feld).toHaveCount(0);
  await fokusAuf(page, umbenennen);

  // Lehnt Haben den Namen ab, bleibt das Feld offen; nach „Abbrechen“ ist auch die Meldung weg
  await umbenennen.press("Enter");
  await feld.fill("Beistil");
  await page.keyboard.press("Enter");
  await expect(eigene(page).getByRole("alert")).toContainText("Es gibt schon ein Layout");
  await fokusAuf(page, feld);
  await eigene(page).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await expect(eigene(page).getByRole("alert")).toHaveCount(0);
  await fokusAuf(page, umbenennen);

  // Esc bricht ab wie „Abbrechen“ (#4246)
  await umbenennen.press("Enter");
  await feld.fill("Beistil");
  await page.keyboard.press("Enter");
  await expect(eigene(page).getByRole("alert")).toContainText("Es gibt schon ein Layout");
  await feld.press("Escape");
  await expect(feld).toHaveCount(0);
  await expect(eigene(page).getByRole("alert")).toHaveCount(0);
  await fokusAuf(page, umbenennen);

  await umbenennen.press("Enter");
  await feld.fill("Zweitstil");
  await eigene(page).getByRole("button", { name: "Speichern" }).press("Enter");
  await expect(erledigt(page, "Umbenannt.")).toBeVisible();
  await fokusAuf(page, eigene(page).getByRole("button", { name: "Zweitstil umbenennen", exact: true }));

  // Die Liste ist nach Namen sortiert: Rückt die Zeile dabei nach oben, hängt React sie im DOM um (#4225)
  const zeilen = eigene(page).getByRole("listitem");
  await eigene(page).getByRole("button", { name: "Zweitstil umbenennen", exact: true }).press("Enter");
  await eigene(page).getByLabel("Neuer Name für Zweitstil").fill("Angebotsstil");
  await page.keyboard.press("Enter");
  await expect(zeilen.first()).toContainText("Angebotsstil");
  await fokusAuf(page, eigene(page).getByRole("button", { name: "Angebotsstil umbenennen", exact: true }));

  // Wer während des Speicherns schon das nächste umbenennt, bleibt dort, auch wenn die Zeilen den Platz tauschen
  await eigene(page).getByRole("button", { name: "Angebotsstil umbenennen", exact: true }).press("Enter");
  const weiter = await serverAnhalten(page);
  await eigene(page).getByLabel("Neuer Name für Angebotsstil").fill("Hausstil");
  await page.keyboard.press("Enter");
  await eigene(page).getByRole("button", { name: "Beistil umbenennen", exact: true }).press("Enter");
  const naechstes = eigene(page).getByLabel("Neuer Name für Beistil");
  await naechstes.fill("Beist");
  // Zwei Aktionen zugleich nähmen sich Meldung und Fokus gegenseitig weg
  await expect(eigene(page).getByRole("button", { name: "Beistil löschen", exact: true })).toBeDisabled();
  weiter();
  await expect(zeilen.last()).toContainText("Hausstil");
  await fokusAuf(page, naechstes);
  await page.keyboard.type("il 2");
  await expect(naechstes).toHaveValue("Beistil 2");

  // Beim Löschen ebenso: Die Meldung holt den Fokus nur, wenn er sonst verloren wäre
  const loeschenWeiter = await serverAnhalten(page);
  await loeschenDruecken(page, "Hausstil");
  await weiterIn(page, naechstes);
  // Beim Löschen setzt Haben nichts (#4246)
  await expect(eigene(page).getByRole("button", { name: "Hausstil löschen", exact: true })).toBeDisabled();
  await expect(eigene(page).getByText("Haben setzt das Layout")).toHaveCount(0);
  loeschenWeiter();
  await expect(erledigt(page, "Layout „Hausstil“ gelöscht. Wo es zugeordnet war")).toBeVisible();
  await fokusAuf(page, naechstes);

  // Klappt das Löschen nicht, bleibt der Knopf und mit ihm der Fokus
  await aufrufScheitert(page);
  await loeschenDruecken(page, "Beistil");
  await expect(eigene(page).getByRole("alert")).toBeVisible();
  await fokusAuf(page, eigene(page).getByRole("button", { name: "Beistil löschen", exact: true }));

  // Mit dem letzten Layout ist auch die Liste weg, die Meldung bleibt
  await loeschen(page, "Beistil");
  await fokusAuf(page, erledigt(page, "Layout „Beistil“ gelöscht. Wo es zugeordnet war"));
  await expect(karte(page).getByText("Noch keine eigenen Layouts.")).toBeVisible();
  await page.context().close();
});

test("Umbenennen: Ein mit Esc verlassenes Speichern schließt das neu geöffnete Feld nicht (#4246)", async ({ browser }) => {
  const page = await layouts(browser);
  await datei(page, "Hausstil", await startvorlage(page));
  const umbenennen = eigene(page).getByRole("button", { name: /^(Hausstil|Zweitstil) umbenennen$/ });
  const feld = eigene(page).getByLabel(/^Neuer Name für/);
  await umbenennen.press("Enter");
  await feld.fill("Zweitstil");
  const weiter = await serverAnhalten(page);
  await page.keyboard.press("Enter");
  await expect(eigene(page).getByRole("button", { name: "Speichern" })).toBeDisabled();
  await feld.press("Escape");
  await fokusAuf(page, umbenennen);
  await umbenennen.press("Enter");
  await feld.fill("Drittstil");
  weiter();
  await expect(eigene(page).getByRole("button", { name: "Zweitstil löschen", exact: true })).toBeEnabled();
  await bilder(page);
  await expect(feld).toHaveValue("Drittstil");
  await fokusAuf(page, feld);
  await feld.press("Escape");
  await loeschen(page, "Zweitstil");
  await expect(karte(page).getByText("Noch keine eigenen Layouts.")).toBeVisible();
  await page.context().close();
});

test("Lange Liste: Der Knopf mit dem Fokus und die Meldung nach dem Ersetzen bleiben im Bild (#4225)", async ({ browser }) => {
  const sql = testClient(databaseUrlFuer("gestaltung-layouts"));
  try {
    const page = await layouts(browser);
    const vorlage = await startvorlage(page);
    await datei(page, "L1", vorlage);
    await expect(meldung(page)).toContainText("Geprüft und gespeichert");
    // Die übrigen sechs gleich in der Datenbank: Über die Oberfläche prüft Haben jedes einzeln, das kostet in der CI eine halbe Minute
    await sql`insert into beleg_layouts (name, art, source, sha256, schema_version, packages)
      select 'L' || nummer, art, source, sha256, schema_version, packages from beleg_layouts, generate_series(2, 7) nummer where name = 'L1'`;
    await gehe(page, EINSTELLUNGEN);
    const umbenennen = async (alt: string, neu: string) => {
      await eigene(page)
        .getByRole("button", { name: `${alt} umbenennen`, exact: true })
        .press("Enter");
      await eigene(page).getByLabel(`Neuer Name für ${alt}`).fill(neu);
      await page.keyboard.press("Enter");
      const knopf = eigene(page).getByRole("button", { name: `${neu} umbenennen`, exact: true });
      await fokusAuf(page, knopf);
      await expect(knopf).toBeInViewport({ ratio: 1 });
    };
    // Der Rand der Liste schneidet den Fokusrahmen nicht ab: 2 px Abstand und 2 px Linie (#4246)
    const luft = (knopf: Locator) =>
      knopf.evaluate((element) => {
        const liste = element.closest("ul")!;
        const [innen, rand] = [element.getBoundingClientRect(), liste.getBoundingClientRect()];
        return Math.min(innen.left - rand.left, rand.left + liste.clientWidth - innen.right);
      });
    expect(await luft(eigene(page).getByRole("button", { name: "L1 löschen", exact: true }))).toBeGreaterThanOrEqual(4);
    await page.setViewportSize({ width: 375, height: 800 });
    expect(await luft(eigene(page).getByRole("link", { name: "L1 herunterladen", exact: true }))).toBeGreaterThanOrEqual(4);
    await page.setViewportSize({ width: 1400, height: 1000 });

    // Ab sieben rollt die Liste: Die Zeile wandert ans Ende und wieder an den Anfang
    await umbenennen("L1", "L9");
    await umbenennen("L9", "L0");

    // Quer am Handy passen Zeile und Meldung nicht zugleich ins Bild
    await page.setViewportSize({ width: 844, height: 390 });
    await umbenennen("L0", "L1");
    const ersetzenWeiter = await serverAnhalten(page);
    await dateiWaehlen(page, eigene(page).getByRole("button", { name: "L1 ersetzen" }), `${vorlage}\n// geändert\n`);
    await expect(eigene(page).getByText("Haben setzt das Layout")).toBeVisible();
    ersetzenWeiter();
    await expect(erledigt(page, "„L1“ geprüft und ersetzt.")).toBeVisible();
    await bilder(page);
    await expect(erledigt(page, "„L1“ geprüft und ersetzt.")).toBeInViewport({ ratio: 1 });
    await page.context().close();
  } finally {
    await sql`delete from beleg_layouts`;
    await sql.end();
  }
});

test("Ein langer Name ohne Leerzeichen macht die Seite nicht breiter als das Fenster (#4246)", async ({ browser }) => {
  const page = await layouts(browser);
  const lang = "Rechnungslayoutmitsehrlangemnamenohneleerzeichenundohneende1";
  await datei(page, lang, await startvorlage(page));
  await expect(kachel(page, lang)).toBeVisible();
  await expect(eigene(page).getByText(lang, { exact: true })).toBeVisible();
  // Auch in der Auswahl je Belegart und in der Rückfrage steht der ganze Name
  await layoutFuer(page, "Angebot");
  await eigene(page)
    .getByRole("button", { name: `${lang} löschen` })
    .press("Enter");
  for (const width of [1400, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await bilder(page);
    for (const selektor of ["html", "dialog.confirm-dialog"]) {
      const zuBreit = await page.locator(selektor).evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(zuBreit, `${selektor} bei ${width} px`).toBeLessThanOrEqual(0);
    }
  }
  await page.getByRole("dialog").getByRole("button", { name: "Layout löschen" }).press("Enter");
  await expect(kachel(page, lang)).toHaveCount(0);
  await page.context().close();
});

test("Muster und Auswahl je Belegart: Nach jeder Aktion bleibt der Fokus (#4246)", async ({ browser }) => {
  const page = await layouts(browser);
  const verwenden = (name: string) => kachel(page, name).getByRole("button", { name: "Verwenden" });
  const uebernehmen = karte(page).getByRole("button", { name: "Übernehmen" });
  const verworfen = karte(page).getByRole("status").filter({ hasText: "Verworfen." });
  try {
    // „Verwerfen“ und „Übernehmen“ verschwinden mit der Aktion, der Fokus geht auf die Meldung
    await verwenden("Atelier").press("Enter");
    await karte(page).getByRole("button", { name: "Verwerfen" }).press("Enter");
    await fokusAuf(page, verworfen);
    await verwenden("Atelier").press("Enter");
    await expect(verworfen).toHaveCount(0);
    await aufrufScheitert(page);
    await uebernehmen.press("Enter");
    await expect(karte(page).getByRole("alert")).toBeVisible();
    await fokusAuf(page, uebernehmen);
    await uebernehmen.press("Enter");
    await fokusAuf(page, gespeichert(page));

    const auswahl = await layoutFuer(page, "Angebot");
    await neueDatenSpaeter(page);
    await auswahl.focus();
    await auswahl.selectOption({ label: "Modern (eingebaut)" });
    await expect(karte(page).locator("details.layouts-je-beleg").getByRole("status")).toContainText("Gespeichert");
    // Schon mit der Meldung, nicht erst mit den neuen Daten
    expect(await auswahl.locator("option:checked").textContent()).toBe("Modern (eingebaut)");
    await fokusAuf(page, auswahl);

    // Wer während des Speicherns woanders weiterarbeitet, bleibt dort
    await verwenden("Klar").press("Enter");
    const weiter = await serverAnhalten(page);
    await uebernehmen.press("Enter");
    await expect(uebernehmen).toBeDisabled();
    const name = hochladen(page).getByLabel("Name");
    await weiterIn(page, name);
    weiter();
    await expect(uebernehmen).toHaveCount(0);
    await fokusAuf(page, name);
  } finally {
    await gehe(page, "/einstellungen?bereich=gestaltung");
    const aktuell = kachel(page, "Klar").locator(".layout-kachel-aktuell");
    if ((await aktuell.count()) === 0 || (await aktuell.textContent()) !== "Aktuell: alle Belegarten") {
      await verwenden("Klar").click();
      await uebernehmen.click();
    }
    await expect(aktuell).toHaveText("Aktuell: alle Belegarten");
  }
  await page.context().close();
});

test("Muster: „Gespeichert, außer für …“ kommt ins Bild, auch wenn man schon woanders ist (#4246)", async ({ browser }) => {
  const page = await layouts(browser);
  await page.setViewportSize({ width: 1280, height: 640 });
  await datei(page, "Hausstil", await startvorlage(page));
  await expect(eigene(page).getByText("Hausstil", { exact: true })).toBeVisible();
  await kachel(page, "Hausstil").getByRole("button", { name: "Verwenden" }).press("Enter");
  const naechste = await aktionenEinzeln(page);
  await karte(page).getByRole("button", { name: "Übernehmen" }).press("Enter");
  const zuordnen = await naechste();
  const hex = page.getByRole("form", { name: "Akzentfarbe" }).getByLabel("Hex-Wert");
  await weiterIn(page, hex);
  await zuordnen.continue();
  await (await naechste()).continue();
  await expect(karte(page).getByRole("status").filter({ hasText: "Gespeichert, außer für Mahnung" })).toBeInViewport({ ratio: 1 });
  await expect(hex).toBeFocused();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await loeschen(page, "Hausstil");
  await page.context().close();
});
