import { vorschauBilderMerken, vorschauSvg } from "./vorschau-svg.ts";
import { readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { TESTSCHRIFT_FAMILIE, testschrift } from "@haben/dokumente/testschrift";
import { paketArchiv } from "../src/server/modules/stammdaten/test-paket.ts";
import { SESSION } from "./daten.ts";
import { LAYOUT_PAKETE_PORT } from "./durchlaeufe.ts";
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
  meldung,
  OHNE_PFLICHTANGABEN,
  serverAnhalten,
  startvorlage,
} from "./layouts.ts";
import { fokusAuf, gehe, warteAufHydrierung } from "./warten.ts";

/*
 * Eigene Belegvorlagen (#113): hochladen mit Prüfung, Rückfrage bei Paketen, zuordnen, in der Vorschau sehen, löschen.
 * Nutzt das Angebot, damit Tests der Rechnungsvorschau in anderen Dateien nicht das eigene Layout sehen.
 */

test.describe.configure({ mode: "serial" });

/** Paketquelle wie Typst Universe: marke 0.1.0 braucht hilfe 1.0.0 */
const ARCHIVE: Record<string, Buffer> = {
  "/marke-0.1.0.tar.gz": paketArchiv("marke", "0.1.0", '#import "@preview/hilfe:1.0.0": gruss\n#let marke() = text(8pt)[AUS DEM PAKET #gruss]'),
  "/hilfe-1.0.0.tar.gz": paketArchiv("hilfe", "1.0.0", '#let gruss = "HALLO"'),
};
let paketquelle: Server;
test.beforeAll(async () => {
  paketquelle = createServer((request, response) => {
    const archiv = ARCHIVE[new URL(request.url ?? "/", "http://localhost").pathname];
    response.writeHead(archiv ? 200 : 404, { "content-type": "application/gzip" });
    response.end(archiv ?? "");
  });
  await new Promise<void>((resolve) => paketquelle.listen(LAYOUT_PAKETE_PORT, "127.0.0.1", resolve));
});
test.afterAll(() => new Promise<void>((resolve) => paketquelle.close(() => resolve())));

async function einstellungen(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 }, storageState: SESSION })).newPage();
  await vorschauBilderMerken(page);
  await gehe(page, "/einstellungen?bereich=gestaltung");
  return page;
}

const ROT = `#place(top + left, dx: 5mm, dy: 5mm, text(14pt, fill: rgb("#d40000"))[EIGENES LAYOUT])`;

// Hier statt in gestaltung-*.spec.ts: Die Tests dieser Datei ändern die Zuordnung und liefen dort parallel daneben
test("Die Einstellungen nennen je Belegart das eingebaute Layout", async ({ browser }) => {
  const page = await einstellungen(browser);
  // Die Kachel, die gilt, trägt „Aktuell“; die Tabelle je Belegart steht eingeklappt, solange alle dasselbe haben
  await expect(karte(page).locator(".layout-kachel:has(.layout-kachel-aktuell)")).toContainText("Klar");
  await expect(karte(page).locator(".layout-kachel-aktuell")).toHaveText("Aktuell: alle Belegarten");
  await karte(page).getByText("Je Belegart abweichend wählen").click();
  await expect(karte(page).getByRole("row")).toHaveCount(6);
  // Ohne eigene Zuordnung steht je Belegart das eingebaute Layout in der Auswahl
  const mahnung = karte(page).getByLabel("Layout für Mahnung");
  await expect(mahnung).toHaveValue("eingebaut:klar");
  await expect(mahnung.locator("option:checked")).toHaveText("Klar (eingebaut)");
  await page.context().close();
});

test("Jedes Layout zeigt sein Muster; ein Klick vergrößert es, Escape schließt", async ({ browser }) => {
  const page = await einstellungen(browser);
  await expect(karte(page).locator(".layout-kachel").filter({ hasText: "Eingebaut" })).toHaveCount(5);
  await expect(karte(page).locator(".layout-kachel-seite img")).toHaveCount(5, { timeout: 60_000 });
  await karte(page).getByRole("button", { name: "Muster Atelier vergrößern" }).click();
  const dialog = page.getByRole("dialog", { name: "Atelier" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("img")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.context().close();
});

test("Ein Layout ohne Pflichtangaben wird abgelehnt und nicht gespeichert", async ({ browser }) => {
  const page = await einstellungen(browser);
  await expect(hochladen(page).locator(".banner-warn")).toContainText("keine Gewähr");
  await datei(page, "Nur Titel", OHNE_PFLICHTANGABEN);
  // Ohne die Pflichtfelder lehnt Haben schon vor dem Setzen ab
  await expect(meldung(page)).toContainText("verwendet diese Pflichtfelder nicht");
  await expect(karte(page).getByText("Nur Titel", { exact: true })).toHaveCount(0);
  await page.context().close();
});

test("Bei Paketen fragt Haben erst nach, mit Abhängigkeiten; Abbrechen speichert nichts, Bestätigen schon", async ({ browser }) => {
  const page = await einstellungen(browser);
  const quelltext = `#import "@preview/marke:0.1.0": marke\n${await startvorlage(page)}\n#marke()\n`;
  await datei(page, "Mit Paket", quelltext);
  const frage = page.getByRole("dialog", { name: "Pakete aus dem Netz laden?" });
  await expect(frage).toContainText("@preview/marke:0.1.0");
  await expect(frage).toContainText("@preview/hilfe:1.0.0");
  const abbrechen = async () => {
    await expect(frage.getByRole("button", { name: "Abbrechen" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(frage).toHaveCount(0);
  };
  await abbrechen();
  // Der Fokus steht wieder dort, wo abgeschickt wurde, nicht am Seitenanfang: auf dem Knopf, nach Enter im Feld
  const pruefen = hochladen(page).getByRole("button", { name: "Prüfen und speichern" });
  await expect(pruefen).toBeFocused();
  await expect(karte(page).getByText("Mit Paket", { exact: true })).toHaveCount(0);
  // Es gibt nichts mehr zu bestätigen, also bleibt auch keine Aufforderung dazu stehen (#4225)
  await expect(meldung(page)).toHaveCount(0);
  await hochladen(page).getByLabel("Name").press("Enter");
  await abbrechen();
  await expect(hochladen(page).getByLabel("Name")).toBeFocused();
  // Safari gibt den Fokus beim Klick auf einen Knopf nicht ihm, sondern <main>
  await page.locator("main").focus();
  await pruefen.dispatchEvent("click");
  await abbrechen();
  await expect(pruefen).toBeFocused();

  await datei(page, "Mit Paket", quelltext);
  await frage.getByRole("button", { name: "Pakete laden und prüfen" }).click();
  await expect(meldung(page)).toContainText("Geprüft und gespeichert");
  await expect(pruefen).toBeFocused();
  const zeile = karte(page).getByRole("listitem").filter({ hasText: "Mit Paket" });

  // Ersetzen fragt bei geänderter Vorlage erneut; nach dem Abbruch steht der Fokus auf dem Knopf der Zeile
  const ersetzen = zeile.getByRole("button", { name: "Mit Paket ersetzen" });
  await dateiWaehlen(page, ersetzen, `${quelltext}\n// geändert\n`);
  await abbrechen();
  await expect(ersetzen).toBeFocused();
  await expect(eigene(page).getByRole("alert")).toHaveCount(0);

  // Fehlen die Pakete nach einer Wiederherstellung, verschwindet der Knopf mit dem Hinweis, sobald sie wieder da sind (#4225)
  const id = new URL((await zeile.getByRole("link").getAttribute("href"))!, page.url()).searchParams.get("id")!;
  await rm(`${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}/vorlagen/${id}/pakete`, { recursive: true });
  await gehe(page, "/einstellungen?bereich=gestaltung");
  const ladenWeiter = await serverAnhalten(page);
  await zeile.getByRole("button", { name: "Pakete neu laden für Mit Paket" }).press("Enter");
  await expect(eigene(page).getByText("Haben setzt das Layout")).toBeVisible();
  ladenWeiter();
  await fokusAuf(page, erledigt(page, "Pakete geladen und geprüft."));
  await zeile.getByRole("button", { name: "Löschen" }).click();
  await page
    .getByRole("dialog", { name: /Layout „Mit Paket“ löschen\?/ })
    .getByRole("button", { name: "Layout löschen" })
    .click();
  await expect(karte(page).getByText("Mit Paket", { exact: true })).toHaveCount(0);
  await page.context().close();
});

test("Kommt die Rückfrage zu Paketen erst, wenn man schon woanders ist, geht der Fokus nach „Abbrechen“ dorthin zurück", async ({ browser }) => {
  const page = await einstellungen(browser);
  const vorlage = await startvorlage(page);
  await datei(page, "Schlicht", vorlage);
  await expect(meldung(page)).toContainText("Geprüft und gespeichert");
  const zeile = karte(page).getByRole("listitem").filter({ hasText: "Schlicht" });
  const frage = page.getByRole("dialog", { name: "Pakete aus dem Netz laden?" });
  const nachfragen = async (weiter: () => void) => {
    weiter();
    await expect(frage.getByRole("button", { name: "Abbrechen" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(frage).toHaveCount(0);
  };

  // In eine andere Rückfrage, die schon offen steht: Alles dahinter nimmt den Fokus nicht an
  let weiter = await serverAnhalten(page);
  await datei(page, "Mit Paket", `#import "@preview/marke:0.1.0": marke\n${vorlage}\n#marke()\n`);
  await zeile.getByRole("button", { name: "Löschen" }).click();
  const loeschen = page.getByRole("dialog", { name: "Layout „Schlicht“ löschen?" });
  await nachfragen(weiter);
  await expect(loeschen.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await page.keyboard.press("Enter");

  // In ein Feld, in dem man inzwischen schreibt
  weiter = await serverAnhalten(page);
  await hochladen(page).getByRole("button", { name: "Prüfen und speichern" }).click();
  await zeile.getByRole("button", { name: "Umbenennen" }).click();
  const neuerName = karte(page).getByLabel("Neuer Name für Schlicht");
  await neuerName.fill("Schli");
  await nachfragen(weiter);
  await expect(neuerName).toBeFocused();

  await karte(page).locator(".own-layout-rename").getByRole("button", { name: "Abbrechen" }).click();
  await zeile.getByRole("button", { name: "Löschen" }).click();
  await loeschen.getByRole("button", { name: "Layout löschen" }).click();
  await expect(zeile).toHaveCount(0);
  await page.context().close();
});

test("Schließt die Rückfrage zu Paketen das Flyout mit dem Fokus, geht er nach „Abbrechen“ auf „Prüfen und speichern“", async ({ browser }) => {
  const page = await einstellungen(browser);
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await nav.getByRole("button", { name: "Seitenleiste einklappen" }).click();
  const vorlage = await startvorlage(page);
  const weiter = await serverAnhalten(page);
  await datei(page, "Mit Paket", `#import "@preview/marke:0.1.0": marke\n${vorlage}\n#marke()\n`);

  // Per Tastatur in die eingeklappte Navigation: Der Fokus steht auf dem ersten Link des Flyouts
  await nav.locator(".nav-rail-trigger").first().press("Enter");
  const flyout = nav.locator(".nav-flyout:not([hidden])");
  await expect(flyout.locator("a").first()).toBeFocused();

  weiter();
  const frage = page.getByRole("dialog", { name: "Pakete aus dem Netz laden?" });
  await expect(frage.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  // Der Fokus liegt jetzt außerhalb des Flyouts, es schließt sich, der Link nimmt ihn nicht mehr an
  await expect(flyout).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(frage).toHaveCount(0);
  await expect(hochladen(page).getByRole("button", { name: "Prüfen und speichern" })).toBeFocused();
  await page.context().close();
});

test("Hochladen, dem Angebot zuordnen, in der Vorschau sehen und löschen", async ({ browser }) => {
  const page = await einstellungen(browser);
  await datei(page, "Rotes Angebot", `${await startvorlage(page)}\n${ROT}\n`);
  await expect(meldung(page)).toContainText("Geprüft und gespeichert");
  // Die Dateiauswahl ist danach wieder leer, für das nächste Layout
  await expect(hochladen(page).getByText("Keine Datei gewählt")).toBeVisible();
  const auswahl = await layoutFuer(page, "Angebot");
  try {
    await auswahl.selectOption({ label: "Rotes Angebot" });
    await expect(gespeichert(page)).toContainText("Gespeichert");

    await gehe(page, "/angebote/neu");
    await page.locator(".main > .page-head").getByRole("button", { name: "Vorschau", exact: true }).click();
    const bild = page.getByRole("dialog", { name: "Vorschau" }).locator(".sheet-page img").first();
    await expect(bild).toBeVisible();
    await expect.poll(() => vorschauSvg(bild)).toContain('fill="#d40000"');
  } finally {
    await gehe(page, "/einstellungen?bereich=gestaltung");
    const zeile = karte(page).getByRole("listitem").filter({ hasText: "Rotes Angebot" });
    await zeile.getByRole("button", { name: "Löschen" }).click();
    await page
      .getByRole("dialog", { name: /Layout „Rotes Angebot“ löschen\?/ })
      .getByRole("button", { name: "Layout löschen" })
      .click();
    await expect(karte(page).getByText("Rotes Angebot", { exact: true })).toHaveCount(0);
  }
  await expect(await layoutFuer(page, "Angebot")).toHaveValue("eingebaut:klar");
  await page.context().close();
});

test("Eigene Schrift (#1376): Layout vor der Schrift mit Hinweis, Schrift mit Lizenz hochladen, vor dem Löschen das Layout nennen", async ({ browser }) => {
  const page = await einstellungen(browser);
  await datei(page, "Hausschrift", `${await startvorlage(page)}\n#set text(font: "${TESTSCHRIFT_FAMILIE}")\n`);
  await expect(meldung(page)).toContainText("„testschrift a“, die nicht hochgeladen ist");
  const auswahl = await layoutFuer(page, "Angebot");
  const vorschau = async () => {
    await gehe(page, "/angebote/neu");
    await page.locator(".main > .page-head").getByRole("button", { name: "Vorschau", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Vorschau" });
    await expect(dialog.locator(".sheet-page img").first()).toBeVisible();
    return dialog;
  };
  const schriften = () => karte(page).getByRole("region", { name: "Eigene Schriften" });
  try {
    await auswahl.selectOption({ label: "Hausschrift" });
    await expect(gespeichert(page)).toContainText("Gespeichert");
    await expect((await vorschau()).locator(".banner-warn")).toContainText("„testschrift a“");

    await gehe(page, "/einstellungen?bereich=gestaltung");
    await schriften()
      .getByLabel("Schriftdateien")
      .setInputFiles([
        { name: "Testschrift-Regular.ttf", mimeType: "font/ttf", buffer: Buffer.from(testschrift()) },
        { name: "Testschrift-Italic.ttf", mimeType: "font/ttf", buffer: Buffer.from(testschrift({ schnitt: "Italic" })) },
        { name: "Testschrift-SemiBold.ttf", mimeType: "font/ttf", buffer: Buffer.from(testschrift({ schnitt: "SemiBold" })) },
        { name: "kaputt.ttf", mimeType: "font/ttf", buffer: Buffer.from("keine Schrift") },
      ]);
    const zeile = schriften().locator(".checkbox-hinted").filter({ hasText: "Lizenz der Schriften" });
    const lizenz = zeile.getByRole("checkbox");
    // Pflicht schon vor dem Absenden: `required` sagt es dem Screenreader (DESIGN.md › Gesperrte Knöpfe)
    await expect(lizenz).toHaveJSProperty("required", true);
    await expect(lizenz).toHaveAccessibleDescription(/^Ob die Lizenz das Einbetten erlaubt, prüfst du selbst\..*Dokumente\.$/);
    // Ohne Bestätigung der Lizenz lädt Haben nichts hoch
    await schriften().getByRole("button", { name: "Schriften hochladen" }).click();
    await expect(schriften().getByText("Bestätige die Lizenz")).toBeVisible();
    // Der Fehler steht unter der Beschriftung über dem Hinweis und wird zuerst vorgelesen, sobald der Fokus auf dem Kästchen liegt (#3158)
    await expect(lizenz).toBeFocused();
    await expect(lizenz).toHaveAccessibleDescription(/^Bestätige die Lizenz, sonst lädt Haben die Schriften nicht hoch\. Ob die Lizenz das Einbetten erlaubt/);
    expect((await zeile.locator(".field-error").boundingBox())!.y).toBeLessThan((await zeile.locator(".field-hint").boundingBox())!.y);
    await lizenz.check();
    await expect(lizenz).toHaveAccessibleDescription(/^Ob die Lizenz das Einbetten erlaubt, prüfst du selbst\..*Dokumente\.$/);
    await schriften().getByRole("button", { name: "Schriften hochladen" }).click();
    // Mehrere Schnitte auf einmal; eine kaputte Datei hält die anderen nicht auf
    const nachHochladen = schriften().locator(".banner").last();
    await expect(nachHochladen).toContainText("Hochgeladen: Testschrift A Regular, Testschrift A Italic, Testschrift A SmBld SemiBold");
    await expect(nachHochladen).toContainText("Nicht hochgeladen: kaputt.ttf");
    await expect(schriften().getByRole("listitem").filter({ hasText: "Testschrift-Italic.ttf" })).toBeVisible();
    // Ohne Italic findet das Layout die Familie weiter; die Rückfrage beim Löschen von Regular nennt es deshalb erst danach
    await schriften().getByRole("listitem").filter({ hasText: "Testschrift-Italic.ttf" }).getByRole("button", { name: "Löschen" }).click();
    await page
      .getByRole("dialog", { name: /Schrift „Testschrift A Italic“ löschen\?/ })
      .getByRole("button", { name: "Schrift löschen" })
      .click();
    await expect(schriften().getByRole("listitem").filter({ hasText: "Testschrift-Italic.ttf" })).toHaveCount(0);

    const dialog = await vorschau();
    await expect(dialog.locator(".sheet-page img").first()).toBeVisible();
    await expect(dialog.locator(".banner-warn")).toHaveCount(0);

    await gehe(page, "/einstellungen?bereich=gestaltung");
    // Zum Schluss alle auf einmal; die Rückfrage nennt das Layout, das die Familie dann nicht mehr fände
    await schriften()
      .getByRole("button", { name: /^Alle \d+ Schriften löschen$/ })
      .click();
    const rueckfrage = page.getByRole("dialog", { name: /^Alle \d+ Schriften löschen\?$/ });
    await expect(rueckfrage).toContainText("„Hausschrift“");
    await rueckfrage.getByRole("button", { name: "Alle Schriften löschen" }).click();
    await expect(schriften().getByText("Noch keine eigenen Schriften.")).toBeVisible();
  } finally {
    await gehe(page, "/einstellungen?bereich=gestaltung");
    await karte(page).getByRole("listitem").filter({ hasText: "Hausschrift" }).getByRole("button", { name: "Löschen" }).click();
    await page
      .getByRole("dialog", { name: /Layout „Hausschrift“ löschen\?/ })
      .getByRole("button", { name: "Layout löschen" })
      .click();
    await expect(karte(page).getByText("Hausschrift", { exact: true })).toHaveCount(0);
  }
  await page.context().close();
});

test("Ein Layout, das nur look.logoLeft kennt: Hinweis zu „Mitte“, der Knopf bleibt an, solange andere Belege mittig setzen", async ({ browser }) => {
  const page = await einstellungen(browser);
  // Wie ein Layout von vor look.logoPosition: die Stelle nur aus logoLeft
  const alt = (await startvorlage(page)).replaceAll("logoPosition", "logoAlt");
  await datei(page, "Altes Angebot", alt);
  await expect(meldung(page)).toContainText("Geprüft und gespeichert");
  try {
    await (await layoutFuer(page, "Angebot")).selectOption({ label: "Altes Angebot" });
    await expect(gespeichert(page)).toContainText("Gespeichert");
    await page.reload();
    await warteAufHydrierung(page);
    const blatt = page.getByRole("region", { name: "Logo und Blatt" });
    await expect(blatt).toContainText("Wirkt nicht auf Angebote: Das Layout „Altes Angebot“ verwendet look.logoPosition nicht. „Mitte“ steht dort rechts.");
    await expect(blatt.getByRole("group", { name: "Stelle des Logos" }).getByRole("button", { name: "Mitte", exact: true })).toBeEnabled();
  } finally {
    const zeile = karte(page).getByRole("listitem").filter({ hasText: "Altes Angebot" });
    await zeile.getByRole("button", { name: "Löschen" }).click();
    await page
      .getByRole("dialog", { name: /Layout „Altes Angebot“ löschen\?/ })
      .getByRole("button", { name: "Layout löschen" })
      .click();
    await expect(karte(page).getByText("Altes Angebot", { exact: true })).toHaveCount(0);
  }
  await page.context().close();
});

test("Eingebautes Layout mit Optionen: wählen, gesperrte Werte ausgegraut, Wahl bleibt gespeichert", async ({ browser }) => {
  const page = await einstellungen(browser);
  try {
    await kachel(page, "Atelier").getByRole("button", { name: "Verwenden" }).click();
    const fuss = karte(page).getByRole("group", { name: "Fuß (Atelier)" });
    const kerndaten = karte(page).getByRole("group", { name: "Kerndaten (Atelier)" });
    await expect(kerndaten.getByRole("button", { name: "Zweispaltig" })).toBeEnabled();
    await fuss.getByRole("button", { name: "In der Randspalte" }).click();
    await expect(fuss.getByRole("button", { name: "In der Randspalte" })).toHaveAttribute("aria-pressed", "true");
    // Zweispaltig geht nur mit dem Fuß unten
    await expect(kerndaten.getByRole("button", { name: "Zweispaltig" })).toBeDisabled();
    await karte(page).getByRole("button", { name: "Übernehmen" }).click();
    await expect(gespeichert(page)).toContainText("Gespeichert");
    await page.reload();
    await warteAufHydrierung(page);
    await expect(karte(page).getByRole("group", { name: "Fuß (Atelier)" }).getByRole("button", { name: "In der Randspalte" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  } finally {
    await kachel(page, "Klar").getByRole("button", { name: "Verwenden" }).click();
    await karte(page).getByRole("button", { name: "Übernehmen" }).click();
    await expect(karte(page).getByRole("group", { name: "Fuß (Atelier)" })).toHaveCount(0);
  }
  await page.context().close();
});

test("Ein Layout für alle Belegarten: wählen und übernehmen; weicht eine Belegart ab, zeigt es die Kachel", async ({ browser }) => {
  const page = await einstellungen(browser);
  const aktuell = (name: string) => kachel(page, name).locator(".layout-kachel-aktuell");
  try {
    await kachel(page, "Modern").getByRole("button", { name: "Verwenden" }).click();
    await karte(page).getByRole("button", { name: "Übernehmen" }).click();
    await expect(gespeichert(page)).toContainText("Gespeichert");
    await page.reload();
    await warteAufHydrierung(page);
    await expect(aktuell("Modern")).toHaveText("Aktuell: alle Belegarten");
    await expect(karte(page).locator("details.layouts-je-beleg")).not.toHaveAttribute("open");
    await (await layoutFuer(page, "Mahnung")).selectOption({ label: "Klar (eingebaut)" });
    await expect(gespeichert(page)).toContainText("Gespeichert");
    await page.reload();
    await warteAufHydrierung(page);
    await expect(aktuell("Modern")).toHaveText("Aktuell: Rechnung, Angebot, Bestätigung, Lieferschein");
    await expect(aktuell("Klar")).toHaveText("Aktuell: Mahnung");
  } finally {
    await kachel(page, "Klar").getByRole("button", { name: "Verwenden" }).click();
    await karte(page).getByRole("button", { name: "Übernehmen" }).click();
    await expect(aktuell("Klar")).toHaveText("Aktuell: alle Belegarten");
  }
  await page.context().close();
});

test("Die Downloads liefern die eingebauten Layouts, Beispieldaten, Feldvertrag und Anleitung", async ({ browser }) => {
  const page = await einstellungen(browser);
  expect(await startvorlage(page)).toContain("json(bytes(sys.inputs.data))");
  const beispiele = (await (await page.request.get("/api/belegvorlagen?datei=beispiele&art=mahnung")).json()) as { name: string }[];
  expect(beispiele.map((b) => b.name)).toContain("Mahnung");
  const vertrag = (await (await page.request.get("/api/belegvorlagen?datei=feldvertrag")).json()) as { version: number };
  expect(vertrag.version).toBe(1);
  expect(await (await page.request.get("/api/belegvorlagen?datei=anleitung")).text()).toContain('name: "belegvorlage"');
  await page.context().close();
});

test("Ein eingebautes Layout in einer Variante herunterladen und als eigenes hochladen", async ({ browser }) => {
  const page = await einstellungen(browser);
  await karte(page).getByRole("button", { name: "Eingebautes Layout herunterladen" }).click();
  const dialog = page.getByRole("dialog", { name: "Eingebautes Layout herunterladen" });
  await dialog.getByLabel("Layout", { exact: true }).selectOption({ label: "Atelier" });
  await dialog.getByRole("group", { name: "Belegart" }).getByRole("button", { name: "Belege" }).click();
  // Zweispaltig nur mit dem Fuß unten, wie in der Gestaltung
  await dialog.getByRole("group", { name: "Fuß (Atelier)" }).getByRole("button", { name: "In der Randspalte" }).click();
  await expect(dialog.getByRole("group", { name: "Kerndaten (Atelier)" }).getByRole("button", { name: "Zweispaltig" })).toBeDisabled();
  await dialog.getByRole("group", { name: "Fuß (Atelier)" }).getByRole("button", { name: "Unten" }).click();
  await dialog.getByRole("group", { name: "Kerndaten (Atelier)" }).getByRole("button", { name: "Zweispaltig" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Herunterladen" }).click()]);
  expect(download.suggestedFilename()).toBe("atelier-unten-zweispaltig-beleg.typ");
  await expect(dialog).toHaveCount(0);
  const quelltext = await readFile(await download.path(), "utf8");
  expect(quelltext).toContain('#let optionen = (fuss: "unten", kerndaten: "zweispaltig")');

  await datei(page, "Atelier zweispaltig", quelltext);
  await expect(meldung(page)).toContainText("Geprüft und gespeichert");
  const zeile = karte(page).getByRole("region", { name: "Eigene Layouts" }).getByRole("listitem").filter({ hasText: "Atelier zweispaltig" });
  await zeile.getByRole("button", { name: "Löschen" }).click();
  await page
    .getByRole("dialog", { name: /Layout „Atelier zweispaltig“ löschen\?/ })
    .getByRole("button", { name: "Layout löschen" })
    .click();
  await expect(zeile).toHaveCount(0);
  await page.context().close();
});

test("Alle Varianten eines oder aller eingebauten Layouts als ZIP herunterladen", async ({ browser }) => {
  const page = await einstellungen(browser);
  const laden = async (umfang: string, layout?: string) => {
    await karte(page).getByRole("button", { name: "Eingebautes Layout herunterladen" }).click();
    const dialog = page.getByRole("dialog", { name: "Eingebautes Layout herunterladen" });
    await dialog.getByRole("radio", { name: umfang }).check();
    if (layout) await dialog.getByLabel("Layout", { exact: true }).selectOption({ label: layout });
    else await expect(dialog.getByLabel("Layout", { exact: true })).toHaveCount(0);
    const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Herunterladen" }).click()]);
    return { name: download.suggestedFilename(), dateien: Object.keys(unzipSync(await readFile(await download.path()))) };
  };
  const atelier = await laden("Alle Varianten eines Layouts", "Atelier");
  expect(atelier.name).toBe("atelier-varianten.zip");
  expect(atelier.dateien).toHaveLength(6);
  expect(atelier.dateien).toContain("atelier-rechts-liste-mahnung.typ");
  const alle = await laden("Alle eingebauten Layouts");
  expect(alle.name).toBe("eingebaute-layouts.zip");
  expect(alle.dateien).toContain("klar/klar-klassisch-beleg.typ");
  expect(alle.dateien).toContain("atelier/atelier-unten-zweispaltig-mahnung.typ");
  await page.context().close();
});
