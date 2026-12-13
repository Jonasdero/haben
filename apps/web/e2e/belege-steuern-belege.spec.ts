import { kategorieName, waehleEigenesKonto, waehleKategorie } from "./kategorie.ts";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, chromium, expect, type Locator, type Page, type Route, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { day, YEAR } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import {
  bestaetigen,
  durchlaufSeite,
  lieferantWaehlen,
  neuenLieferantenOeffnen,
  weitereAngabenOeffnen,
  ohneAxeVerstoesse,
  trefferliste,
  ueberSchnellsuche,
  belegLoeschen,
  belegMenue,
} from "./einrichtung.ts";
import { footerAction, optionList, pickOption } from "./pick-option.ts";
import { LAPTOP, sichtbar } from "./kopfzeile.ts";
import { abzugEinspielen } from "./abzug.ts";
import { receiptJpeg } from "./belegbild.ts";
import { vorsteuerPruefen } from "./belege-vorsteuer.ts";
import { gehe, mitServerAufrufen, serverAufrufe, warteAufHydrierung, warteAufSeite } from "./warten.ts";
import { eingabeNachAktion, fokusNachFehlschlag, gesperrtBisNeuGeladen, kurzNacheinanderSpeichern } from "./felder-sperre.ts";
import { pickTaxRate } from "./pick-tax-rate.ts";
import {
  aufBrutto,
  aufNetto,
  blattFertig,
  bruttoFeld,
  gesamtLautBeleg,
  kategorieFeld,
  nettoEintragen,
  nettoFeld,
  positionBlatt,
  positionHinzufuegen,
  positionKnopf,
  positionOeffnen,
  positionsKarte,
  satzFeld,
  steuerLautBeleg,
  summenWert,
  umsatzsteuerFeld,
  umsatzsteuerWaehlen,
} from "./beleg-positionen.ts";

/**
 * Abschnitt von belege-steuern (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Belege erfassen und prüfen: Kategorie per Suche, Beleg wechseln, § 13b, Brutto und Netto, Aufteilung, Lieferanten,
 * Vorsteueranteile, „Ohne Vorsteuerabzug“, eigene Konten und die Abschnitte unter den Positionen. Beginnt mit dem Abzug nach Einrichtung
 * und Steuerdaten in belege-steuern.spec.ts (e2e/abzug.ts).
 */

const DURCHLAUF = "belege-steuern-belege" satisfies Durchlauf;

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

test("Beleg prüfen: Ein Fehler beim Speichern rollt unter den stehenden Kopf in den Blick (#356)", async ({ browser }) => {
  const vorher = page.viewportSize();
  await page.setViewportSize(LAPTOP);
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "meldung.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH") }]);
  await expect(page.getByText("meldung.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /meldung\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  await page.getByLabel("Lieferant", { exact: true }).fill("Funknetz Mobil GmbH");
  await page.getByLabel("Rechnungsnummer").fill("MF-0816");
  await page.getByLabel("Belegdatum").fill(day(-9));
  await waehleKategorie(page.getByLabel("Kategorie"), "telefon");
  await nettoEintragen(page, "38,57");
  // Unten auf der Seite: Gespeichert wird im stehenden Kopf, die Meldung steht über dem Formular (#1975)
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeGreaterThan(200);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const abbrechen = (route: Route) => (route.request().method() === "POST" ? route.abort() : route.continue());
  await page.route(/_serverFn/, abbrechen);
  await page.locator(".page-head").getByRole("button", { name: "Speichern" }).click();
  await sichtbar(page.locator("#beleg-form .banner-danger"));
  await page.unroute(/_serverFn/, abbrechen);
  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
  if (vorher) await page.setViewportSize(vorher);
});

test("Beleg wechseln: J/K, Pfeiltasten und Wischen springen zum Nachbarn, ungespeicherte Änderungen fragen erst nach", async ({ browser }) => {
  await go("/belege");
  // Verschiedene Bilder, sonst legt Haben den zweiten Beleg nicht doppelt ab
  for (const [name, titel] of [
    ["wechsel-1.jpg", "Funknetz Mobil GmbH"],
    ["wechsel-2.jpg", "Bürobedarf Nord GmbH"],
  ] as const) {
    await page.locator("input[type=file][multiple]").setInputFiles([{ name, mimeType: "image/jpeg", buffer: await receiptJpeg(browser, titel) }]);
    await expect(page.getByText(`${name}: abgelegt.`)).toBeVisible();
  }
  // Ohne Belegdatum steht der zuletzt hochgeladene oben in der Liste
  await page
    .getByRole("link", { name: /wechsel-2\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const datei = page.locator(".page-head .eyebrow");
  const position = page.getByRole("group", { name: "Zwischen Belegen wechseln" }).locator(".small");
  const ueberschrift = page.locator(".page-head h1");
  await expect(datei).toContainText("wechsel-2.jpg");
  await expect(position).toHaveText(/^1 von /);
  for (const [taste, ziel] of [
    ["j", "wechsel-1.jpg"],
    ["k", "wechsel-2.jpg"],
    ["ArrowRight", "wechsel-1.jpg"],
    ["ArrowLeft", "wechsel-2.jpg"],
  ] as const) {
    await ueberschrift.click();
    await page.keyboard.press(taste);
    await expect(datei).toContainText(ziel);
  }
  await expect(position).toHaveText(/^1 von /);

  // Am Handy: nach links wischen zum nächsten, nach rechts zum vorigen Beleg
  const wischen = (dx: number) =>
    ueberschrift.evaluate((el, dx) => {
      const punkt = (x: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 200 });
      el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [punkt(200)] }));
      el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, changedTouches: [punkt(200 + dx)] }));
    }, dx);
  await wischen(-120);
  await expect(datei).toContainText("wechsel-1.jpg");
  await expect(position).toHaveText(/^2 von /);
  await wischen(120);
  await expect(datei).toContainText("wechsel-2.jpg");

  // Im Eingabefeld bleibt „j“ ein Buchstabe; danach fragt der Wechsel erst nach
  const nummer = page.getByLabel("Rechnungsnummer");
  await nummer.press("j");
  await expect(nummer).toHaveValue("j");
  await expect(datei).toContainText("wechsel-2.jpg");
  await ueberschrift.click();
  await page.keyboard.press("j");
  const rueckfrage = page.getByRole("dialog", { name: "Ohne Speichern wechseln?" });
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(rueckfrage).toBeHidden();
  await expect(datei).toContainText("wechsel-2.jpg");
  await expect(nummer).toHaveValue("j");
  // Esc führt zur Liste, ebenfalls erst nach der Rückfrage
  await ueberschrift.click();
  await page.keyboard.press("Escape");
  await bestaetigen(page, "Ohne Speichern wechseln");
  await page.waitForURL(/\/belege$/);

  // Die Belege gehören nur diesem Test: die folgenden zählen die offenen Belege. Nach dem Löschen geht es zum nächsten offenen
  await page
    .getByRole("link", { name: /wechsel-2\.jpg/ })
    .first()
    .click();
  for (const ziel of ["wechsel-2.jpg", "wechsel-1.jpg"]) {
    await expect(datei).toContainText(ziel);
    await belegLoeschen(page);
  }
  await page.waitForURL(/\/belege$/);
});

test("Beleg prüfen: Kategorie per Suche wählen, auch ohne Umlaute, mit Tastatur und ohne Treffer", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "kategoriesuche.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH") }]);
  await expect(page.getByText("kategoriesuche.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /kategoriesuche\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const kategorie = page.getByLabel("Kategorie");
  // Ein Klick zeigt die ganze Liste, Tippen grenzt sie ein; „burobedarf“ findet auch „Bürobedarf“
  await kategorie.click();
  await expect(trefferliste(page).getByRole("option")).not.toHaveCount(1);
  await kategorie.fill("burobedarf");
  // Der Treffer nennt neben dem Namen die Gruppe (#1253)
  await expect(trefferliste(page).getByRole("option")).toHaveText([/^Bürobedarf \([0-9]{4}\)\s*Büro und IT$/]);
  await kategorie.press("Enter");
  await expect(kategorie).toHaveValue(kategorieName("buero"));
  // Pfeiltasten bewegen durch die Treffer, Enter übernimmt den markierten (der erste ist vorgewählt)
  await kategorie.fill("kfz");
  await kategorie.press("ArrowDown");
  await kategorie.press("Enter");
  await expect(kategorie).toHaveValue(kategorieName("kfzReparatur"));
  // Escape schließt die Liste; wer dann weitergeht, behält die bisherige Kategorie
  await kategorie.fill("hosting");
  await expect(trefferliste(page)).toBeVisible();
  await kategorie.press("Escape");
  await expect(trefferliste(page)).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(kategorie).toHaveValue(kategorieName("kfzReparatur"));
  // Tab übernimmt den ersten Treffer, wie bei Kontakt und Artikel
  await kategorie.fill("telefon");
  await kategorie.press("Tab");
  await expect(kategorie).toHaveValue(kategorieName("telefon"));
  // Kosten der Warenabgabe (#2918): „Karton“ steht nicht im Namen und findet doch Verpackungsmaterial
  await kategorie.fill("karton");
  await expect(trefferliste(page).getByRole("option")).toHaveText([/^Verpackungsmaterial \([0-9]{4}\)\s*Waren und Fremdleistungen$/]);
  await kategorie.press("Enter");
  await expect(kategorie).toHaveValue(kategorieName("verpackung"));
  await waehleKategorie(kategorie, "ausgangsfrachten");
  // Mehrere Wörter in beliebiger Reihenfolge, gewählt per Klick
  await kategorie.fill("leasing kfz");
  await trefferliste(page).getByRole("option", { name: "Kfz: Leasing" }).click();
  await expect(kategorie).toHaveValue(kategorieName("kfzLeasing"));
  // Ohne Treffer sagt die Liste es; wer die Eingabe stehen lässt, behält die bisherige Kategorie
  await kategorie.fill("xyz");
  await expect(page.getByText("Keine Treffer")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(kategorie).toHaveValue(kategorieName("kfzLeasing"));
  // Ein geleertes Feld nimmt die Kategorie weg
  await kategorie.fill("");
  await page.keyboard.press("Tab");
  await expect(kategorie).toHaveValue("");
  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Beleg prüfen: Die Wahl der Kategorie schlägt die Privatanteil-Vorgabe vor, „Position hinzufügen“ übernimmt sie (#2274)", async ({ browser }) => {
  const vorgabe = async (anteil: string) => {
    await go("/einstellungen");
    const firma = page.getByRole("form", { name: "Firmendaten" });
    // Der Abschnitt ist nach dem Laden zu (#1253)
    await firma.getByRole("heading", { name: "Privatanteile", exact: true }).click();
    await firma.getByLabel("Privatanteil Telefon in %").fill(anteil);
    await mitServerAufrufen(page, () => firma.getByRole("button", { name: "Speichern" }).click());
    await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  };
  await vorgabe("20");
  try {
    await go("/belege");
    await page
      .locator("input[type=file][multiple]")
      .setInputFiles([{ name: "privatanteil.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH") }]);
    await expect(page.getByText("privatanteil.jpg: abgelegt.")).toBeVisible();
    await page
      .getByRole("link", { name: /privatanteil\.jpg/ })
      .first()
      .click();
    await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
    await page.locator("#beleg-form").waitFor();
    const karte = positionsKarte(page);
    const kategorie = kategorieFeld(page);
    const vorschlag = karte.getByRole("group", { name: /^Vorschlag Privatanteil/ });
    const privat = karte.getByLabel("Prozent privat Position 1", { exact: true });
    // Bürobedarf hat keine Vorgabe, Telefon eine: Haben schlägt sie vor, eingetragen ist sie damit noch nicht
    await waehleKategorie(kategorie, "buero");
    await expect(vorschlag).toHaveCount(0);
    await waehleKategorie(kategorie, "telefon");
    await expect(vorschlag).toContainText("Telefon nutzt man oft auch privat, laut Firmendaten zu 20 %.");
    await expect(privat).toHaveCount(0);
    // „Nur betrieblich“ blendet den Vorschlag für diese Position aus; dieselbe Kategorie noch einmal bringt ihn nicht zurück
    await vorschlag.getByRole("button", { name: "Nur betrieblich", exact: true }).click();
    await expect(vorschlag).toHaveCount(0);
    await expect(bruttoFeld(page)).toBeFocused();
    await waehleKategorie(kategorie, "telefon");
    await expect(vorschlag).toHaveCount(0);
    // Eine andere Kategorie und zurück schlägt wieder vor; angenommen steht „davon privat“ mit 20 % unter der Position
    await waehleKategorie(kategorie, "buero");
    await waehleKategorie(kategorie, "telefon");
    await vorschlag.getByRole("button", { name: "Privatanteil 20 %", exact: true }).click();
    await expect(privat).toHaveValue("20");
    await expect(privat).toBeFocused();
    await bruttoFeld(page).fill("34,99");
    // 20 % von 34,99 € sind 7,00 € (6,998 kaufmännisch gerundet)
    const privatBetrag = karte.getByLabel("Privat brutto Position 1 in Euro", { exact: true });
    await expect(privatBetrag).toHaveValue("7,00");
    // Die Namen über den Feldern sind ein <label> wie bei Kategorie und Betrag: Ein Klick darauf setzt den Fokus ins Feld
    await karte.locator("label", { hasText: /^Privat brutto$/ }).click();
    await expect(privatBetrag).toBeFocused();
    await karte.locator("label", { hasText: /^Prozent$/ }).click();
    await expect(privat).toBeFocused();
    // Abspalten geht nur einmal: Im Menü ist der Punkt gesperrt und sagt warum
    await karte.getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /^Privatanteil abspalten/ })).toBeDisabled();
    await expect(page.getByRole("menuitem", { name: /^Privatanteil abspalten/ })).toContainText("Steht schon als Zeile darunter");
    await page.keyboard.press("Escape");
    // „Position hinzufügen“ übernimmt Kategorie und Privatanteil der vorigen Position (Wunsch aus #2275)
    await positionHinzufuegen(page);
    await expect(kategorieFeld(page, 2)).toHaveValue(kategorieName("telefon"));
    await expect(karte.getByLabel("Prozent privat Position 2", { exact: true })).toHaveValue("20");
    // Das Kreuz entfernt nur den Privatanteil; der Fokus geht auf das Menü der Position, dort lässt er sich wieder abspalten
    await karte.getByRole("button", { name: "Privatanteil Position 1 entfernen", exact: true }).click();
    await expect(privat).toHaveCount(0);
    await expect(karte.getByRole("button", { name: "Mehr zu Position 1", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Privatanteil abspalten", exact: true }).click();
    await expect(privat).toHaveValue("20");
    // Leer sagt das Feld darunter, was hineingehört; mehr als zwei Nachkommastellen meldet es beim Verlassen, nicht erst beim
    // Speichern, und die Eingabe bleibt stehen (#2623)
    const feldHinweis = karte.getByText("Der private Anteil mit höchstens zwei Nachkommastellen, etwa 81,63.");
    await expect(feldHinweis).toHaveCount(0);
    await privat.fill("");
    await expect(feldHinweis).toBeVisible();
    // Am Handy braucht das Feld eine Tastatur mit Komma
    await expect(privat).toHaveAttribute("inputmode", "decimal");
    await expect(privat).toHaveAccessibleDescription("Der private Anteil mit höchstens zwei Nachkommastellen, etwa 81,63.");
    await privat.fill("81,6339");
    await privat.press("Tab");
    await expect(privat).toHaveAttribute("aria-invalid", "true");
    await expect(privat).toHaveAccessibleDescription("Höchstens zwei Nachkommastellen. Betrieblich 18,37 %, privat 81,63 %.");
    await expect(privat).toHaveValue("81,6339");
    await expect(feldHinweis).toHaveCount(0);
    // Die Meldung beim Verlassen wird angesagt, nicht erst beim Zurückkehren ins Feld
    await expect(karte.getByRole("alert")).toHaveText("Höchstens zwei Nachkommastellen. Betrieblich 18,37 %, privat 81,63 %.");
    // Auch mit der Meldung am Feld barrierefrei (#2623)
    const mitMeldung = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(mitMeldung.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    // Beim Korrigieren sagt der Screenreader nichts mitten ins Tippen, erst das nächste Verlassen wieder
    await privat.fill("81,6339x");
    await expect(karte.getByText("Trag den Privatanteil als Wert von 0,01 bis 99,99 ein.")).toBeVisible();
    await expect(karte.getByRole("alert")).toHaveCount(0);
    await privat.press("Tab");
    await expect(karte.getByRole("alert")).toHaveText("Trag den Privatanteil als Wert von 0,01 bis 99,99 ein.");
    await privat.fill("20");
    await expect(privat).not.toHaveAttribute("aria-invalid", "true");
    // Nach einem gültigen Verlassen meldet das Feld eine neue Eingabe wieder erst beim nächsten Verlassen
    await privat.press("Tab");
    await privat.fill("81,6339");
    await expect(privat).not.toHaveAttribute("aria-invalid", "true");
    await privat.press("Tab");
    await expect(privat).toHaveAttribute("aria-invalid", "true");
    await privat.fill("20");
    // Statt des Prozentsatzes der Betrag (Entwurf R3): Er gilt, wie er eingegeben ist, das Prozentfeld zeigt, was er ergibt
    await karte.getByRole("button", { name: "Position 2 entfernen", exact: true }).click();
    await privatBetrag.fill("14,00");
    await expect(privat).toHaveValue("40");
    await privatBetrag.fill("15,00");
    await expect(privat).toHaveValue("42,87");
    await expect(karte.getByText("Gilt als Betrag, kein ganzer Prozentsatz. Ein Prozentsatz rechnet ihn neu.")).toBeVisible();
    // Über dem Brutto der Position: Speichern meldet es am Feld
    await privatBetrag.fill("40,00");
    await page.getByRole("button", { name: "Speichern" }).click();
    await expect(privatBetrag).toHaveAttribute("aria-invalid", "true");
    await expect(privatBetrag).toHaveAccessibleDescription(/unter 34,99\s€ brutto/);
    await privatBetrag.fill("15,00");
    const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Speichern" }).click();
    expect((await gespeichert).ok()).toBe(true);
    await page.reload();
    await warteAufHydrierung(page);
    await expect(privatBetrag).toHaveValue("15,00");
    await expect(privat).toHaveValue("42,87");
    // Barrierefrei mit der geladenen Privatanteil-Zeile und ihrem Hinweis „Gilt als Betrag“: hell und dunkel, am Desktop und am Handy (#2623)
    const breiteVorher = page.viewportSize();
    // Breite und Modus kommen auch nach einem Verstoß zurück: Sonst hängt das Aufräumen unten am Handy in den
    // Firmendaten fest, und statt des Verstoßes meldet der Test nur die Zeitgrenze
    try {
      for (const modus of ["hell", "dunkel"] as const) {
        if (breiteVorher) await page.setViewportSize(breiteVorher);
        await page.evaluate((m) => localStorage.setItem("haben-modus", m), modus);
        await page.reload();
        await warteAufHydrierung(page);
        await expect(privat).toHaveValue("42,87");
        await expect(karte.getByText("Gilt als Betrag, kein ganzer Prozentsatz. Ein Prozentsatz rechnet ihn neu.")).toBeVisible();
        for (const width of [1280, 375]) {
          await page.setViewportSize({ width, height: 900 });
          // Am Handy steht die Zeile im Blatt der Position (#1975)
          const handy = width < 640;
          if (handy) {
            await positionOeffnen(page, 1);
            await expect(positionBlatt(page).getByText("Gilt als Betrag, kein ganzer Prozentsatz. Ein Prozentsatz rechnet ihn neu.")).toBeVisible();
          }
          // Nur die Positionskarte bzw. das Blatt: Ein Verstoß irgendwo sonst auf der Belegseite soll diesen Test nicht mit
          // derselben Meldung fallen lassen
          const { violations } = await new AxeBuilder({ page })
            .include(handy ? ".position-blatt" : ".positionen-karte")
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
            .analyze();
          expect(
            violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
            `Privatanteil-Zeile, ${modus}, ${width} px`,
          ).toEqual([]);
          if (handy) await blattFertig(page);
        }
      }
    } finally {
      if (breiteVorher) await page.setViewportSize(breiteVorher);
      await page.evaluate(() => localStorage.setItem("haben-modus", "hell"));
      await page.reload();
      await warteAufHydrierung(page);
    }
    // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege
    await belegLoeschen(page);
    await page.waitForURL(/\/belege$/);
  } finally {
    // Die folgenden Tests rechnen ohne Vorgabe
    await vorgabe("");
  }
});

test("Beleg prüfen: Privatanteil nach Fläche über ⋯ nur bei Räumen, gespeichert und wieder geöffnet (#2721)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "flaeche.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Hausverwaltung Muster") }]);
  await expect(page.getByText("flaeche.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /flaeche\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const karte = positionsKarte(page);
  const menue = karte.getByRole("button", { name: "Mehr zu Position 1", exact: true });
  const nachFlaeche = page.getByRole("menuitem", { name: /^Privatanteil nach Fläche/ });
  // Die Fläche gibt es nur bei Räumen, Miete und Arbeitszimmer: Beim Telefon steht sie nicht im Menü (DESIGN.md, Sonderfälle auf Abruf)
  await waehleKategorie(kategorieFeld(page), "telefon");
  await menue.click();
  await expect(page.getByRole("menuitem", { name: /^Privatanteil abspalten/ })).toBeVisible();
  await expect(nachFlaeche).toHaveCount(0);
  await page.keyboard.press("Escape");
  await waehleKategorie(kategorieFeld(page), "miete");
  await bruttoFeld(page).fill("1.150,00");
  await menue.click();
  await nachFlaeche.click();
  const betrieblich = karte.getByLabel("Betriebliche Fläche Position 1 in Quadratmetern", { exact: true });
  const ganze = karte.getByLabel("Ganze Fläche Position 1 in Quadratmetern", { exact: true });
  await expect(betrieblich).toBeFocused();
  await expect(betrieblich).toHaveAttribute("inputmode", "decimal");
  await betrieblich.fill("14,77");
  await ganze.fill("80,42");
  // Betrieblich aufgerundet, privat der Rest, die Entnahme nach B2 vom Brutto
  const rechnung = karte.getByText("= 18,3661 % betrieblich, aufgerundet auf 18,37 %, privat 81,63 %", { exact: true });
  await expect(rechnung).toBeVisible();
  const entnahmeFeld = karte.getByLabel("Privat brutto Position 1 in Euro", { exact: true });
  await expect(entnahmeFeld).toHaveValue("938,75");
  await expect(entnahmeFeld).toHaveAttribute("readonly", "");
  // Nur eine Zeile je Position: beide Punkte gesperrt mit Grund
  await menue.click();
  await expect(nachFlaeche).toBeDisabled();
  await expect(nachFlaeche).toContainText("Steht schon als Zeile darunter");
  await expect(page.getByRole("menuitem", { name: /^Privatanteil abspalten/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  // Was nicht geht, meldet die Zeile beim Verlassen
  await ganze.fill("14,77");
  await expect(karte.getByRole("alert")).toHaveCount(0);
  await ganze.press("Tab");
  await expect(karte.getByRole("alert")).toHaveText("Die betriebliche Fläche muss kleiner sein als die ganze. Ist alles betrieblich, entferne die Zeile.");
  await expect(ganze).toHaveAttribute("aria-invalid", "true");
  await ganze.fill("80,42");
  await expect(karte.getByRole("alert")).toHaveCount(0);
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  // Wieder geöffnet steht die Zeile nach Fläche da, nicht „als Betrag“ (#2623)
  await page.reload();
  await warteAufHydrierung(page);
  await expect(betrieblich).toHaveValue("14,77");
  await expect(ganze).toHaveValue("80,42");
  await expect(rechnung).toBeVisible();
  await expect(karte.getByText("Gilt als Betrag", { exact: false })).toHaveCount(0);
  // Die Zeile nach Fläche ohne Verstöße gegen WCAG 2.2 AA
  const { violations } = await new AxeBuilder({ page })
    .include(".position-flaeche")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  // Mit 320 px läuft nichts über: die Felder bleiben in der grauen Fläche, das Kreuz steht darunter neben der Entnahme
  // (WCAG 1.4.10, #355). So schmal ist die Position ein Knopf, die Zeile steht im Blatt (#2846)
  const breiteVorher = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 720 });
  await positionOeffnen(page, 1);
  const blatt = positionBlatt(page);
  const entfernen = blatt.getByRole("button", { name: "Privatanteil nach Fläche Position 1 entfernen", exact: true });
  await expect(entfernen).toBeVisible();
  const flaecheBox = await blatt.locator(".flaeche-block").boundingBox();
  const kreuzBox = await entfernen.boundingBox();
  const ganzeBox = await blatt.getByLabel("Ganze Fläche Position 1 in Quadratmetern", { exact: true }).boundingBox();
  expect(flaecheBox && kreuzBox && ganzeBox).toBeTruthy();
  if (flaecheBox && kreuzBox && ganzeBox) {
    expect(ganzeBox.x + ganzeBox.width).toBeLessThanOrEqual(flaecheBox.x + flaecheBox.width);
    expect(kreuzBox.y).toBeGreaterThanOrEqual(flaecheBox.y + flaecheBox.height);
    expect(kreuzBox.x + kreuzBox.width).toBeLessThanOrEqual(flaecheBox.x + flaecheBox.width + 0.5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await blattFertig(page);
  if (breiteVorher) await page.setViewportSize(breiteVorher);
  // Das Kreuz entfernt die Zeile; wer einen anderen Betrag will, spaltet neu ab
  await karte.getByRole("button", { name: "Privatanteil nach Fläche Position 1 entfernen", exact: true }).click();
  await expect(betrieblich).toHaveCount(0);
  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Beleg prüfen: Ein geleertes Kategoriefeld gilt sofort als leer, auch wenn Enter vor dem Verlassen speichert", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "kategorieleer.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH") }]);
  await expect(page.getByText("kategorieleer.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /kategorieleer\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const kategorie = page.getByLabel("Kategorie");
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  await waehleKategorie(kategorie, "telefon");
  // Feld leeren und ohne es zu verlassen speichern: das erste Enter schließt die Liste, das zweite schickt das Formular ab
  await kategorie.fill("");
  await kategorie.press("Enter");
  await kategorie.press("Enter");
  await expect(speichern).toBeDisabled();
  await page.reload();
  await warteAufHydrierung(page);
  // Gespeichert ist, was im Feld stand: keine Kategorie, nicht die alte
  await expect(page.getByLabel("Kategorie")).toHaveValue("");
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Beleg prüfen: Nach dem Leeren mit den Pfeilen dieselbe Kategorie markiert, übernimmt Enter sie", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "kategoriepfeil.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH") }]);
  await expect(page.getByText("kategoriepfeil.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /kategoriepfeil\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const kategorie = page.getByLabel("Kategorie");
  await waehleKategorie(kategorie, "telefon");
  await kategorie.fill("");
  // Das leere Feld zeigt alle Kategorien und markiert keine: so lange abwärts, bis Telefon markiert ist
  const telefon = trefferliste(page)
    .getByRole("option")
    .filter({ has: page.getByText(kategorieName("telefon"), { exact: true }) });
  const telefonId = await telefon.getAttribute("id");
  for (let schritt = 0; schritt < 60 && (await kategorie.getAttribute("aria-activedescendant")) !== telefonId; schritt++) {
    await kategorie.press("ArrowDown");
  }
  await expect(kategorie).toHaveAttribute("aria-activedescendant", telefonId!);
  await kategorie.press("Enter");
  await expect(kategorie).toHaveValue(kategorieName("telefon"));
  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Dauerbeleg: Nach dem Kategoriewechsel fügt der Knopf den ersten freien Steuersatz hinzu (#2952)", async () => {
  await go("/dauerbelege/neu");
  await page.getByLabel("Bezeichnung").fill("Mietvertrag Steuersätze");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hafen Immobilien GmbH");
  const kategorie = page.getByLabel("Kategorie", { exact: true });
  await waehleKategorie(kategorie, "miete");
  await page.getByLabel(/^Weist die Umsatzsteuer gesondert aus/).check();
  await page.getByLabel("Netto 1").fill("100,00");
  await page.locator("input[type=file]").setInputFiles({ name: "miete.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") });
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);

  await waehleKategorie(kategorie, "telefon");
  await page.getByRole("button", { name: "Steuersatz hinzufügen" }).click();
  const zweiterSatz = page.getByLabel("Steuersatz 2", { exact: true });
  await expect(zweiterSatz).toHaveValue("700");
  await expect(zweiterSatz.locator('option[value="1900"]')).toHaveCount(0);
  await waehleKategorie(page.getByRole("combobox", { name: "Kategorie Position 2" }), "internet");
  await expect(zweiterSatz.locator('option[value="1900"]')).toHaveCount(1);
});

test("Dauerbeleg: Ein geleertes Kategoriefeld verlangt beim Anlegen per Enter wieder eine Kategorie", async () => {
  await go("/dauerbelege/neu");
  // Alles andere ist ausgefüllt: Nur die Kategorie hält das Anlegen auf
  await page.getByLabel("Bezeichnung").fill("Lagerraum Kategorie leer");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hafen Immobilien GmbH");
  await page.getByLabel("Erster Beleg am").fill(day(30));
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "lagervertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Lagervertrag\n%%EOF\n") }]);
  await page.getByLabel("Netto 1").fill("80,00");
  const vorlageKategorie = page.getByLabel("Kategorie", { exact: true });
  await waehleKategorie(vorlageKategorie, "miete");
  await vorlageKategorie.fill("");
  await vorlageKategorie.press("Enter");
  await vorlageKategorie.press("Enter");
  await expect(vorlageKategorie).toHaveAccessibleDescription("Wähle die Kategorie.");
  await expect(page).toHaveURL(/\/dauerbelege\/neu$/);
});

test("Dauerbeleg: Eingaben direkt nach dem Speichern und nach Pausieren bleiben erhalten (#1793)", async () => {
  await go("/dauerbelege/neu");
  const bezeichnung = page.getByLabel("Bezeichnung");
  await bezeichnung.fill("Lagerraum Sperre");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hafen Immobilien GmbH");
  await waehleKategorie(page.getByLabel("Kategorie", { exact: true }), "miete");
  await page.getByLabel("Erster Beleg am").fill(day(30));
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "lagervertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Lagervertrag\n%%EOF\n") }]);
  await page.getByLabel("Netto 1").fill("80,00");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);
  // Das Formular der neuen Seite, nicht mehr das von „neu“
  await expect(page.getByRole("heading", { name: "Lagerraum Sperre", level: 1 })).toBeVisible();

  await bezeichnung.fill("Lagerraum gespeichert");
  await eingabeNachAktion(page, {
    aktion: page.getByRole("button", { name: "Speichern", exact: true }),
    feld: bezeichnung,
    text: "Gleich danach getippt",
    neuGeladen: page.getByRole("heading", { name: "Lagerraum gespeichert", level: 1 }),
  });
  // Pausieren baut das Formular ebenso neu auf. Die Eingabe davor ist ungespeichert, deshalb erst die Rückfrage (#1805)
  await page.getByRole("button", { name: "Pausieren", exact: true }).click();
  await eingabeNachAktion(page, {
    aktion: page.getByRole("dialog").getByRole("button", { name: "Trotzdem pausieren", exact: true }),
    feld: bezeichnung,
    text: "Nach dem Pausieren getippt",
    neuGeladen: page.getByText(/Pausiert: Bis zum Fortsetzen/),
  });
});

test("Dauerbeleg: Kurz nacheinander gespeichert, baut sich das Formular jedes Mal neu auf (#1804)", async () => {
  // Der Dauerbeleg aus dem Test davor
  await kurzNacheinanderSpeichern({
    feld: page.getByLabel("Bezeichnung"),
    speichern: page.getByRole("button", { name: "Speichern", exact: true }),
    texte: ["Lagerraum eins", "Lagerraum zwei", "Lagerraum drei"],
  });
});

test("Dauerbeleg: Speichern schlägt fehl, der Fokus steht danach wieder im Feld (#1793)", async () => {
  // Der Dauerbeleg aus den Tests davor
  await fokusNachFehlschlag(page, page.getByLabel("Bezeichnung"));
  // Der Dauerbeleg gehört nur diesen drei Tests
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Vorlage löschen");
  await expect(page).toHaveURL(/\/dauerbelege(?:\?.*)?$/);
});

test("Dauerbeleg: Pausieren, Fortsetzen und Beenden fragen bei ungespeicherten Änderungen nach (#1805)", async () => {
  await go("/dauerbelege/neu");
  const bezeichnung = page.getByLabel("Bezeichnung");
  await bezeichnung.fill("Lagerraum Rückfrage");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hafen Immobilien GmbH");
  await waehleKategorie(page.getByLabel("Kategorie", { exact: true }), "miete");
  await page.getByLabel("Erster Beleg am").fill(day(30));
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "lagervertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Lagervertrag Rückfrage\n%%EOF\n") }]);
  await page.getByLabel(/^Weist die Umsatzsteuer gesondert aus/).check();
  await page.getByLabel("Netto 1").fill("80,00");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Lagerraum Rückfrage", level: 1 })).toBeVisible();
  const dialog = page.getByRole("dialog");
  const aktiv = page.getByText(/^Aktiv: Haben legt/);
  const pausiert = page.getByText(/^Pausiert: Bis zum Fortsetzen/);
  const brutto = page.getByLabel("Brutto 1", { exact: true });
  const steuer = page.getByLabel("Umsatzsteuer 1", { exact: true });

  // Ohne Änderungen wie bisher: kein Dialog, auch nicht nach Zurücktippen. Danach gilt das Brutto als zuletzt eingegeben
  // und die Steuer als von Hand geändert; gespeichert würde trotzdem dasselbe
  await brutto.fill("95,21");
  await brutto.fill("95,20");
  await page.getByRole("button", { name: "Pausieren", exact: true }).click();
  await expect(pausiert).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await steuer.fill("15,21");
  await steuer.fill("15,20");
  await page.getByRole("button", { name: "Fortsetzen", exact: true }).click();
  await expect(aktiv).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // Mit Änderung: Abbrechen lässt Status und Eingabe stehen
  await bezeichnung.fill("Lagerraum ungespeichert");
  await page.getByRole("button", { name: "Pausieren", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Lagerraum Rückfrage pausieren?" })).toContainText(
    "Das Formular hat ungespeicherte Änderungen. Beim Pausieren gehen sie verloren.",
  );
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bezeichnung).toHaveValue("Lagerraum ungespeichert");
  await expect(aktiv).toBeVisible();
  // Bestätigt: pausiert, die Änderung ist verworfen
  await page.getByRole("button", { name: "Pausieren", exact: true }).click();
  await bestaetigen(page, "Trotzdem pausieren");
  await expect(pausiert).toBeVisible();
  await expect(bezeichnung).toHaveValue("Lagerraum Rückfrage");

  // Fortsetzen ebenso
  await bezeichnung.fill("Lagerraum ungespeichert");
  await page.getByRole("button", { name: "Fortsetzen", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Lagerraum Rückfrage fortsetzen?" })).toContainText("Beim Fortsetzen gehen sie verloren.");
  await bestaetigen(page, "Trotzdem fortsetzen");
  await expect(aktiv).toBeVisible();
  await expect(bezeichnung).toHaveValue("Lagerraum Rückfrage");

  // Beenden fragt ohnehin nach; mit Änderung nennt dieselbe Rückfrage den Verlust
  const beenden = page.getByRole("dialog", { name: "Lagerraum Rückfrage beenden?" });
  await page.getByRole("button", { name: "Beenden", exact: true }).click();
  await expect(beenden).toContainText("Beenden ist endgültig");
  await expect(beenden).not.toContainText("ungespeicherte Änderungen");
  await beenden.getByRole("button", { name: "Abbrechen" }).click();
  await bezeichnung.fill("Lagerraum ungespeichert");
  await page.getByRole("button", { name: "Beenden", exact: true }).click();
  await expect(beenden).toContainText("Das Formular hat ungespeicherte Änderungen. Beim Beenden gehen sie verloren.");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await bestaetigen(page, "Beenden");
  await expect(page.getByText(/^Beendet: Es entstehen keine Belege mehr/)).toBeVisible();

  // Löschen fragt ohne Formular wie bisher; der Dauerbeleg gehört nur diesem Test
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Vorlage löschen");
  await expect(page).toHaveURL(/\/dauerbelege(?:\?.*)?$/);
});

test("Dauerbeleg: Wechsel ohne Neuladen zu einem mit gleichem Zeitstempel zeigt dessen Angaben, die Meldung des vorigen geht (#1839)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const termin = day(30);
  const betrag = (net: number) => JSON.stringify([{ taxRate: 1900, net, tax: Math.round(net * 0.19) }]);
  const bezeichnung = page.getByLabel("Bezeichnung");
  const lieferant = page.getByLabel("Lieferant", { exact: true });
  const gespeichert = page.getByRole("status").filter({ hasText: "Gespeichert." });
  try {
    // Zwei pausierte Vorlagen ohne Datei in einer Anweisung, also mit demselben updated_at
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`insert into recurring_documents (name, status, supplier_name, category, amounts, recurrence, anchor_day, start_date, next_date)
        values ('Stellplatz Wechsel Nord', 'pausiert', 'Parkhaus Nord GmbH', 'miete', ${betrag(5000)}::jsonb, 'P1M', ${Number(termin.slice(8))}, ${termin}, ${termin}),
          ('Stellplatz Wechsel Süd', 'pausiert', 'Parkhaus Süd GmbH', 'miete', ${betrag(7000)}::jsonb, 'P1M', ${Number(termin.slice(8))}, ${termin}, ${termin})`;
    });
    await go("/dauerbelege");
    await ueberSchnellsuche(page, "Stellplatz Wechsel Nord", /Stellplatz Wechsel Nord/);
    await expect(page.getByRole("heading", { level: 1, name: "Stellplatz Wechsel Nord" })).toBeVisible();
    await expect(lieferant).toHaveValue("Parkhaus Nord GmbH");
    await ueberSchnellsuche(page, "Stellplatz Wechsel Süd", /Stellplatz Wechsel Süd/);
    await expect(page.getByRole("heading", { level: 1, name: "Stellplatz Wechsel Süd" })).toBeVisible();
    await expect(bezeichnung).toHaveValue("Stellplatz Wechsel Süd");
    await expect(lieferant).toHaveValue("Parkhaus Süd GmbH");
    await expect(page.getByLabel("Netto 1")).toHaveValue("70,00");

    // Gespeichert, dann zurück: Die Meldung gehört zur anderen Vorlage
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(gespeichert).toBeVisible();
    await ueberSchnellsuche(page, "Stellplatz Wechsel Nord", /Stellplatz Wechsel Nord/);
    await expect(bezeichnung).toHaveValue("Stellplatz Wechsel Nord");
    await expect(gespeichert).toHaveCount(0);
  } finally {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`delete from recurring_documents where name like 'Stellplatz Wechsel %'`;
    });
    await sql.end();
  }
});

test("Beleg mit § 13b: Steuer selbst berechnet, gezahlt wird netto", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "cloud.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Cloud EMEA Ltd") }]);
  await expect(page.getByText("cloud.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /cloud\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const steuer13b = () => summenWert(page, /von dir geschuldet/);
  // USt-IdNr. liegt in „Steuer und Währung“, die Überschrift zeigt sie auch zugeklappt
  await weitereAngabenOeffnen(page);
  await page.getByLabel(/^USt-IdNr\. des Lieferanten/).fill("IE6388047V");
  await expect(page.locator("details:has(> summary > #steuer-und-waehrung) > summary")).toContainText("USt-IdNr. IE6388047V");
  await nettoEintragen(page, "100");
  await expect(steuerLautBeleg(page, "19")).toBeEditable();
  await steuerLautBeleg(page, "19").fill("0");
  await expect(page.getByText(/meist Reverse Charge \(§ 13b\)/)).toBeVisible();
  await umsatzsteuerWaehlen(page, "eu");
  // Die Steuer rechnet Haben aus dem Netto, ein Feld „laut Beleg“ gibt es dafür nicht; gezahlt wird netto (#1975)
  await expect(steuer13b()).toHaveText(/^19,00\s€$/);
  await expect(steuerLautBeleg(page, "19")).toHaveCount(0);
  await expect(positionsKarte(page).getByRole("group", { name: "Beträge der Positionen" })).toHaveCount(0);
  // Die Kennzahlen stehen unter „Details“, der Hinweis am Feld nennt sie nicht
  await expect(page.getByText(/Kz 46/)).toBeHidden();
  await page.getByText("Details zur Voranmeldung", { exact: true }).click();
  await expect(page.getByText(/Netto in Kz 46, Steuer in Kz 47, Vorsteuer in Kz 67/)).toBeVisible();
  await expect(page.getByText("Zu zahlen (netto)")).toBeVisible();
  await nettoEintragen(page, "200");
  await expect(steuer13b()).toHaveText(/^38,00\s€$/);
  await pickTaxRate(satzFeld(page), "7");
  await expect(steuer13b()).toHaveText(/^14,00\s€$/);
  await umsatzsteuerWaehlen(page, "drittland");
  await expect(steuerLautBeleg(page, "7")).toHaveCount(0);
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();
  // Altbestand: Die bisherige Maske erlaubte, selbst geschuldete Steuer manuell auf 0 zu setzen. Erst wenn die Seite
  // nach dem Speichern nichts mehr schreibt, und neu geladen erst, wenn die 0 gelesen wird: Sonst lädt das Formular
  // noch die alte Steuer und gilt nicht als ungespeichert (Wackler in der CI, #2305)
  await warteAufSeite(page);
  const id = page.url().split("/").pop()!;
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`update document_amounts set tax = 0 where document_id = ${id}`;
    await expect.poll(async () => (await sql`select tax from document_amounts where document_id = ${id}`).map((r) => r.tax)).toEqual([0]);
  } finally {
    await sql.end();
  }
  await page.reload();
  await warteAufHydrierung(page);
  await expect(steuer13b()).toHaveText(/^14,00\s€$/);
  // Die Korrektur ist ungespeichert, damit auch „Buchen“ sie zuerst persistiert.
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
  const korrigiert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await korrigiert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();
  await page.reload();
  await warteAufHydrierung(page);
  await expect(steuer13b()).toHaveText(/^14,00\s€$/);
  // Auch gespeicherte Positionen müssen bei einer Änderung weiter automatisch rechnen.
  await nettoEintragen(page, "300");
  await expect(steuer13b()).toHaveText(/^21,00\s€$/);
  // Zurück zum normalen Beleg: Die Steuer laut Beleg lässt sich wieder eintragen und bleibt bei einem anderen Netto stehen
  await umsatzsteuerWaehlen(page, "");
  await expect(steuerLautBeleg(page, "7")).toBeEditable();
  await steuerLautBeleg(page, "7").fill("20,99");
  await nettoEintragen(page, "400");
  await expect(steuerLautBeleg(page, "7")).toHaveValue("20,99");
  // Nicht buchen: der Beleg würde die folgenden Auswertungen verändern
  await belegMenue(page, "Löschen");
  // Esc bricht nur die Rückfrage ab und bleibt beim Beleg
  const url = page.url();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".page-head").getByRole("button", { name: "Weitere Aktionen" })).toBeVisible();
  expect(page.url()).toBe(url);
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Beleg mit Bruttobetrag: Netto und Steuer vorgerechnet, Satzwechsel behält das Brutto (#917)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "tankstelle.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Tankstelle Nord") }]);
  await expect(page.getByText("tankstelle.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /tankstelle\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  await bruttoFeld(page).fill("119,00");
  await expect(summenWert(page, /^Netto 19/)).toHaveText(/^100,00\s€$/);
  await expect(summenWert(page, /^USt 19/)).toHaveText(/^19,00\s€$/);
  // Anderer Satz: das Brutto bleibt, Netto und Steuer ändern sich
  await pickTaxRate(satzFeld(page), "7");
  await expect(bruttoFeld(page)).toHaveValue("119,00");
  await expect(summenWert(page, /^Netto 7/)).toHaveText(/^111,21\s€$/);
  await expect(summenWert(page, /^USt 7/)).toHaveText(/^7,79\s€$/);
  // Steuer laut Rechnung von Hand: das Gesamt folgt
  await steuerLautBeleg(page, "7").fill("7,78");
  await expect(summenWert(page, /^Gesamt/)).toHaveText(/^118,99\s€$/);
  // Bei § 13b zahlt man netto: Die Beträge stehen netto, umschalten lässt sich nicht
  await umsatzsteuerWaehlen(page, "eu");
  await expect(bruttoFeld(page)).toHaveCount(0);
  await expect(nettoFeld(page)).toHaveValue("111,21");
  await umsatzsteuerWaehlen(page, "");
  // Wieder brutto: aus dem Netto und der Steuer des Satzes, 111,21 € und 7,78 €
  await aufBrutto(page);
  await expect(bruttoFeld(page)).toHaveValue("118,99");
  // Nicht buchen: die folgenden Tests zählen die Belege und Auswertungen
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Review #2463: Entfernen gibt die festgehaltene Steuer frei, leere Zeile, Gutschrift und Vorsteueranteil (#1975)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "review-2463.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Nord GmbH") }]);
  await expect(page.getByText("review-2463.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /review-2463\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const karte = positionsKarte(page);
  const rest = karte.locator("#beleg-rest");
  // Zwei Positionen zu 7 %, brutto 119,00 € und 107,00 €, dahinter eine leere: 14,79 € Steuer (226,00 − 211,21)
  await bruttoFeld(page).fill("119,00");
  await pickTaxRate(satzFeld(page), "7");
  await positionHinzufuegen(page);
  await bruttoFeld(page, 2).fill("107,00");
  await positionHinzufuegen(page);
  await expect(summenWert(page, /^USt 7/)).toHaveText(/^14,79\s€$/);
  // Netto: Die Steuer bleibt beim Umschalten stehen, die leere Zeile bleibt leer und zählt nicht
  await aufNetto(page);
  await expect(nettoFeld(page, 2)).toHaveValue("100,00");
  await expect(nettoFeld(page, 3)).toHaveValue("");
  // Festgehalten: Netto gerechnet wären es 14,78 €
  await expect(summenWert(page, /^USt 7/)).toHaveText(/^14,79\s€\s*gerechnet 14,78\s€$/);
  // Die leere Zeile entfernt: Kein Betrag ändert sich, die Steuer bleibt festgehalten
  await karte.getByRole("button", { name: "Position 3 entfernen" }).click();
  await expect(summenWert(page, /^USt 7/)).toHaveText(/^14,79\s€\s*gerechnet 14,78\s€$/);
  // Die erste entfernt: Die festgehaltene Steuer folgt wieder dem Netto, 7 % von 100,00 €
  await karte.getByRole("button", { name: "Position 1 entfernen" }).click();
  await expect(summenWert(page, /^USt 7/)).toHaveText(/^7,00\s€$/);
  // Gespeichert und neu geladen: eine Position mit 7,00 € Steuer, die leere Zeile ist nicht gespeichert
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await page.reload();
  await warteAufHydrierung(page);
  await expect(karte.getByRole("button", { name: /^Position \d+ entfernen$/ })).toHaveCount(0);
  await expect(summenWert(page, /^USt 7/)).toHaveText(/^7,00\s€$/);

  // Gutschrift: −119,00 € laut Beleg, −59,50 € erfasst; es fehlen noch −59,50 €, der Rest kommt mit Minus
  await aufBrutto(page);
  await bruttoFeld(page).fill("-59,50");
  await gesamtLautBeleg(page).fill("-119,00");
  await expect(rest).toContainText(/59,50\s€ nicht verteilt/);
  await rest.getByRole("button", { name: "Rest als Position" }).click();
  await expect(bruttoFeld(page, 2)).toHaveValue("-59,50");
  await expect(rest).toContainText("Stimmt mit dem Beleg");

  // Ein ungültiger Vorsteueranteil im zugeklappten Bereich: Speichern klappt „Steuer und Währung“ auf, der Fokus steht im Feld
  const bereich = page.locator("details:has(> summary > #steuer-und-waehrung)");
  await weitereAngabenOeffnen(page);
  await page.getByLabel("Abziehbare Vorsteuer in %").fill("101");
  await bereich.locator(":scope > summary").click();
  await expect(bereich).toHaveJSProperty("open", false);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(bereich).toHaveJSProperty("open", true);
  await expect(page.getByLabel("Abziehbare Vorsteuer in %")).toBeFocused();

  // Nicht buchen: Die folgenden Tests zählen die Belege und Auswertungen
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

test("Beleg gespeichert und neu geöffnet: Steuer folgt Netto und Satz, ein Brutto bleibt (#1099)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "buerobedarf.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürobedarf Süd") }]);
  await expect(page.getByText("buerobedarf.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /buerobedarf\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const speichernUndNeuLaden = async () => {
    const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
    await page.locator(".page-head").getByRole("button", { name: "Speichern" }).click();
    const antwort = await gespeichert;
    expect(antwort.ok()).toBe(true);
    expect(await antwort.finished()).toBeNull();
    await page.reload();
    await warteAufHydrierung(page);
  };
  const steuer = (satz: string) => summenWert(page, new RegExp(`^USt ${satz}\\s%`));
  // Aus dem Netto gespeichert: nach dem Öffnen folgt die Steuer einem neuen Netto und einem anderen Satz
  await nettoEintragen(page, "100,00");
  await expect(steuer("19")).toHaveText(/^19,00\s€$/);
  await speichernUndNeuLaden();
  await nettoEintragen(page, "200,00");
  await expect(steuer("19")).toHaveText(/^38,00\s€$/);
  await pickTaxRate(satzFeld(page), "7");
  await expect(steuer("7")).toHaveText(/^14,00\s€$/);
  // Aus dem Brutto gespeichert: ein anderer Satz behält das Brutto wie direkt nach der Eingabe
  await pickTaxRate(satzFeld(page), "19");
  await aufBrutto(page);
  await bruttoFeld(page).fill("45,00");
  await expect(steuer("19")).toHaveText(/^7,18\s€$/);
  await speichernUndNeuLaden();
  await pickTaxRate(satzFeld(page), "7");
  await expect(bruttoFeld(page)).toHaveValue("45,00");
  await expect(summenWert(page, /^Netto 7/)).toHaveText(/^42,06\s€$/);
  await expect(steuer("7")).toHaveText(/^2,94\s€$/);
  // Steuer laut Rechnung von Hand: bleibt nach dem Öffnen stehen
  await pickTaxRate(satzFeld(page), "19");
  await nettoEintragen(page, "100,00");
  await steuerLautBeleg(page, "19").fill("18,99");
  await speichernUndNeuLaden();
  await nettoEintragen(page, "200,00");
  await expect(steuerLautBeleg(page, "19")).toHaveValue("18,99");
  // Nicht buchen: die folgenden Tests zählen die Belege und Auswertungen
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Beleg am Laptop: Beträge und Summen der Positionen sind neben der Vorschau ganz zu lesen (#917)", async ({ browser }) => {
  // 1280 px: Formular und Vorschau stehen ab 1201 px nebeneinander, die Zeile hat mit Brutto drei Betragsfelder
  const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 1280, height: 800 } });
  const laptop = await context.newPage();
  await gehe(laptop, "/belege");
  await laptop
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "laptop-betraege.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Nord GmbH") }]);
  await expect(laptop.getByText("laptop-betraege.jpg: abgelegt.")).toBeVisible();
  await laptop
    .getByRole("link", { name: /laptop-betraege\.jpg/ })
    .first()
    .click();
  await laptop.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(laptop);
  await bruttoFeld(laptop).fill("14.691,26");
  await expect(summenWert(laptop, /^Netto 19/)).toHaveText(/^12\.345,60\s€$/);
  // Kein Feld der Positionen und keine Summe ist abgeschnitten, ausgeklappt und eingeklappt
  const abgeschnitten = () =>
    positionsKarte(laptop)
      .locator("input, .summen-tabelle td")
      .evaluateAll((felder) =>
        (felder as HTMLElement[])
          .filter((f) => f.scrollWidth > f.clientWidth + 1)
          .map((f) => `${(f as HTMLInputElement).value ?? f.textContent}: ${f.scrollWidth} > ${f.clientWidth}`),
      );
  expect(await abgeschnitten(), "Positionen und Summen").toEqual([]);
  // „davon privat“ neben der Vorschau: Prozentfeld und Entnahme halten 8 px Abstand wie die übrigen Felder der Zeile, die
  // Entnahme steht in der Spalte des Betrags darüber
  await positionsKarte(laptop).getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
  await laptop.getByRole("menuitem", { name: "Privatanteil abspalten", exact: true }).click();
  const abstandAnteil = () =>
    laptop
      .locator(".position-anteil")
      .first()
      .evaluate((zeile) => {
        const box = (el: Element, sel: string) => el.querySelector(sel)!.getBoundingClientRect();
        const entnahme = box(zeile, ".anteil-betrag input");
        const betrag = box(zeile.closest(".sortable-block")!, ".position-row[data-position] .position-betrag input");
        return {
          abstand: Math.round(entnahme.left - box(zeile, ".prozent-feld").right),
          flucht: Math.round(entnahme.left - betrag.left) + Math.round(entnahme.right - betrag.right),
        };
      });
  expect(await abstandAnteil(), "Prozent und Entnahme").toEqual({ abstand: 8, flucht: 0 });
  await laptop.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("button", { name: "Seitenleiste einklappen" }).click();
  expect(await abgeschnitten(), "Positionen und Summen eingeklappt").toEqual([]);
  expect(await abstandAnteil(), "Prozent und Entnahme eingeklappt").toEqual({ abstand: 8, flucht: 0 });
  // 1120 px: eingeklappt der Beleg (300 px) links neben dem Formular, ausgeklappt reicht der Platz nicht: Der Beleg
  // öffnet über „Vorschau“ als Überblendung (#1975)
  await laptop.setViewportSize({ width: 1120, height: 800 });
  const beleg = laptop.locator(".preview-layout-file > .preview-pane");
  const formular = laptop.locator(".preview-layout-file > .stack");
  await expect.poll(async () => (await formular.boundingBox())!.x).toBeGreaterThan((await beleg.boundingBox())!.x + 280);
  await laptop.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("button", { name: "Seitenleiste ausklappen" }).click();
  await expect(beleg).toHaveCount(0);
  await expect(laptop.locator(".page-head").getByRole("button", { name: "Vorschau", exact: true })).toBeVisible();
  // Das Formular hat die volle Breite, nichts liegt über ihm
  await bruttoFeld(laptop).click({ timeout: 5_000 });
  // Eingeklappt ausgeblendet und per Tastatur wieder angeheftet: „Vorschau“ verschwindet aus dem Kopf, der Fokus geht in
  // die Spalte statt auf <body>
  const nav = laptop.getByRole("navigation", { name: "Hauptnavigation" });
  await nav.getByRole("button", { name: "Seitenleiste einklappen" }).click();
  const spalte = laptop.getByRole("region", { name: "Beleg" });
  await spalte.getByRole("button", { name: "Ausblenden" }).click();
  await laptop.locator(".page-head").getByRole("button", { name: "Weitere Vorschau-Optionen" }).press("ArrowDown");
  await laptop.getByRole("menuitem", { name: /Neben Formular anheften/ }).press("Enter");
  await expect(spalte.getByRole("button", { name: "Vergrößern" })).toBeFocused();
  // Unter 861 px stehen die Aktionen in der Leiste und heißen kürzer; der Fokus geht trotzdem mit (WCAG 2.4.3)
  const buchenKopf = laptop.locator(".page-head").getByRole("button", { name: "Buchen", exact: true });
  await buchenKopf.focus();
  await laptop.setViewportSize({ width: 800, height: 800 });
  await expect(laptop.locator(".action-bar").getByRole("button", { name: "Buchen", exact: true })).toBeFocused();
  await laptop.setViewportSize({ width: 1120, height: 800 });
  await expect(buchenKopf).toBeFocused();
  await belegLoeschen(laptop);
  await laptop.waitForURL(/\/belege$/);
  await context.close();
});

/**
 * Klassische Scrollleiste (Windows, Linux, macOS mit „Rollbalken immer anzeigen“, #1152): Playwright blendet Scrollleisten
 * sonst aus. Ein eigener Browser, weil sich das je Test nicht umstellen lässt (wie in vorschau.spec.ts); mit den
 * launchOptions der Konfiguration, damit PLAYWRIGHT_CHROMIUM_EXECUTABLE auch hier gilt.
 */
async function mitScrollleiste(baseURL: string | undefined, viewport: { width: number; height: number }) {
  const browser = await chromium.launch({ ...test.info().project.use.launchOptions, ignoreDefaultArgs: ["--hide-scrollbars"] });
  const context = await browser.newContext({ baseURL, viewport, storageState: await page.context().storageState() });
  const seite = await context.newPage();
  return {
    seite,
    breite: (width: number, height = viewport.height) => seite.setViewportSize({ width, height }),
    /** Spalten von .editor-grid: 1 untereinander, 2 nebeneinander */
    spalten: () => seite.locator(".editor-grid").evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length),
    scrollleiste: () => seite.evaluate(() => window.innerWidth - document.documentElement.clientWidth),
    einklappen: async (zu: "einklappen" | "ausklappen") => {
      await seite
        .getByRole("navigation", { name: "Hauptnavigation" })
        .getByRole("button", { name: `Seitenleiste ${zu}` })
        .click();
      if (zu === "einklappen") await expect(seite.locator("html")).toHaveAttribute("data-nav", "collapsed");
      else await expect(seite.locator("html")).not.toHaveAttribute("data-nav", "collapsed");
    },
    schliessen: () => browser.close(),
  };
}

test("Klassische Scrollleiste: Dauerbeleg steht ab 1201 px neben dem Vertrag, eingeklappt ab 1033 px, auch wenn die Seite scrollt (#1152)", async ({
  baseURL,
}) => {
  await go("/dauerbelege/neu");
  await page.getByLabel("Bezeichnung").fill("Lagerraum Scrollleiste");
  await page.getByLabel("Lieferant", { exact: true }).fill("Hafen Immobilien GmbH");
  await page.getByLabel("Erster Beleg am").fill(day(30));
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "lagervertrag.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Lagervertrag\n%%EOF\n") }]);
  await page.getByLabel("Netto 1").fill("80,00");
  await waehleKategorie(page.getByLabel("Kategorie", { exact: true }), "miete");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);

  const { seite, breite, spalten, scrollleiste, einklappen, schliessen } = await mitScrollleiste(baseURL, { width: 1200, height: 800 });
  await gehe(seite, new URL(page.url()).pathname);
  // Die Seite scrollt in beiden Anordnungen; die Scrollleiste nimmt ihr Platz weg, die Grenze bleibt dieselbe wie ohne sie
  expect(await spalten()).toBe(1);
  expect(await scrollleiste()).toBeGreaterThan(0);
  await breite(1201);
  await expect.poll(spalten).toBe(2);
  expect(await scrollleiste()).toBeGreaterThan(0);
  await einklappen("einklappen");
  await breite(1032);
  await expect.poll(spalten).toBe(1);
  await breite(1033);
  await expect.poll(spalten).toBe(2);
  expect(await scrollleiste()).toBeGreaterThan(0);
  await einklappen("ausklappen");
  await expect.poll(spalten).toBe(1);
  await schliessen();

  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Vorlage löschen");
  await page.waitForURL(/\/dauerbelege$/);
});

test("Klassische Scrollleiste: Beleg prüfen heftet den Beleg an, sobald Formular und Beleg Platz haben, nichts ragt über die Seite (#1152, #1975)", async ({
  browser,
  baseURL,
}) => {
  const { seite, breite, scrollleiste, einklappen, schliessen } = await mitScrollleiste(baseURL, { width: 1160, height: 800 });
  /** Spalten neben dem Beleg: 1 ohne angehefteten Beleg, 2 angeheftet. Die genaue Grenze prüft vorschau.test.ts; die
   *  Scrollleiste nimmt dem Formular Platz und schiebt sie um ihre Breite */
  const spalten = () => seite.locator(".preview-layout-file").evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length);
  await gehe(seite, "/belege");
  await seite
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "scrollleiste.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Nord GmbH") }]);
  await expect(seite.getByText("scrollleiste.jpg: abgelegt.")).toBeVisible();
  await seite
    .getByRole("link", { name: /scrollleiste\.jpg/ })
    .first()
    .click();
  await seite.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(seite);
  const main = seite.locator(".main");
  /** Nichts ragt unten aus .main heraus: Sonst scrollen Seitenkopf und Leiste mit der Seite weg */
  const ueberstand = () => main.evaluate((m) => m.scrollHeight - m.clientHeight);

  // Ohne Platz zum Anheften scrollt die Seite mit Scrollleiste; breiter steht der Beleg links daneben
  expect(await spalten()).toBe(1);
  expect(await scrollleiste()).toBeGreaterThan(0);
  await breite(1210);
  await expect.poll(spalten).toBe(2);
  expect(await ueberstand()).toBeLessThanOrEqual(0);
  await einklappen("einklappen");
  await breite(980);
  await expect.poll(spalten).toBe(1);
  await breite(1040);
  await expect.poll(spalten).toBe(2);
  expect(await ueberstand()).toBeLessThanOrEqual(0);

  // Niedriges Fenster: Die Seite scrollt; .main wächst mit, Kopf und Leiste bleiben stehen
  const niedrig = async (width: number) => {
    await breite(width, 560);
    await expect.poll(spalten).toBe(2);
    expect(await scrollleiste()).toBeGreaterThan(0);
    expect(await ueberstand()).toBeLessThanOrEqual(0);
    await seite.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await seite.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await expect(seite.locator(".main > .page-head")).toBeInViewport({ ratio: 1 });
    // Die Leiste bleibt stehen; die Seite ist bruchteilig hoch (etwa 1670,5 px), der Browser rundet die Scrollhöhe auf,
    // und die Leiste rückt um diesen Rest unter einem Pixel mit
    expect((await seite.getByRole("navigation", { name: "Hauptnavigation" }).boundingBox())!.y).toBeGreaterThan(-1);
    await seite.evaluate(() => window.scrollTo(0, 0));
  };
  await niedrig(1040);
  await einklappen("ausklappen");
  await niedrig(1210);

  await belegLoeschen(seite);
  await seite.waitForURL(/\/belege$/);
  await schliessen();
});

test("Dauerbeleg mit Bruttobetrag: Netto und Umsatzsteuer vorgerechnet, ohne ausgewiesene Steuer kein Brutto (#1059, #1100)", async () => {
  await go("/dauerbelege/neu");
  // Ohne ausgewiesene Steuer ist der Betrag zugleich das Brutto; ein eigenes Feld gibt es dann nicht
  await expect(page.getByLabel("Brutto 1", { exact: true })).toHaveCount(0);
  // Ein neuer Dauerbeleg beginnt mit 0 %; der Haken setzt den Satz auf 19 % (#1100)
  await expect(page.getByLabel("Steuersatz 1", { exact: true })).toHaveValue("0");
  await page.getByLabel(/^Weist die Umsatzsteuer gesondert aus/).check();
  await expect(page.getByLabel("Steuersatz 1", { exact: true })).toHaveValue("1900");
  await page.getByLabel("Brutto 1", { exact: true }).fill("119,00");
  await expect(page.getByLabel("Netto 1", { exact: true })).toHaveValue("100,00");
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveValue("19,00");
  await expect(page.locator(".dauerbeleg-summe")).toContainText(/= 119,00\s€/);
  // Anderer Satz: das Brutto bleibt, Netto und Steuer ändern sich
  await page.getByLabel("Steuersatz 1", { exact: true }).selectOption("700");
  await expect(page.getByLabel("Netto 1", { exact: true })).toHaveValue("111,21");
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveValue("7,79");
  await expect(page.getByLabel("Brutto 1", { exact: true })).toHaveValue("119,00");
  // Steuer laut Vertrag von Hand: das Brutto folgt
  await page.getByLabel("Umsatzsteuer 1", { exact: true }).fill("7,78");
  await expect(page.getByLabel("Brutto 1", { exact: true })).toHaveValue("118,99");
  // Ein vertipptes Brutto sperrt das Anlegen wie ein vertipptes Netto
  await page.getByLabel("Brutto 1", { exact: true }).fill("119,005");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await expect(page.getByLabel("Brutto 1", { exact: true })).toHaveAccessibleDescription("Trag den Betrag ein, etwa 850,00.");
  await expect(page).toHaveURL(/\/dauerbelege\/neu$/);
  // Haken aus nach einem Brutto: Grundlage ist wieder das Netto; ein anderer Satz rechnet es nicht aus dem verborgenen Brutto neu
  await page.getByLabel("Brutto 1", { exact: true }).fill("119,00");
  await page.getByLabel("Weist keine Umsatzsteuer aus").check();
  await page.getByLabel("Steuersatz 1", { exact: true }).selectOption("1900");
  await expect(page.getByLabel("Netto 1", { exact: true })).toHaveValue("111,21");
  // Haken wieder an: die nicht von Hand geänderte Steuer folgt dem Netto
  await page.getByLabel(/^Weist die Umsatzsteuer gesondert aus/).check();
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveValue("21,13");
  // Haken aus und wieder an ändert ein eingegebenes Brutto nicht: 45,00 € zu 19 % sind 37,82 € + 7,18 € (aus dem Netto wären es 7,19 €)
  await page.getByLabel("Brutto 1", { exact: true }).fill("45,00");
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveValue("7,18");
  await page.getByLabel("Weist keine Umsatzsteuer aus").check();
  await page.getByLabel(/^Weist die Umsatzsteuer gesondert aus/).check();
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveValue("7,18");
  await expect(page.getByLabel("Brutto 1", { exact: true })).toHaveValue("45,00");
  // Ohne Haken 100,00 € zu 0 %, dann Haken: 19 % und die Steuer aus dem Netto (#1100)
  await page.getByLabel("Weist keine Umsatzsteuer aus").check();
  await page.getByLabel("Steuersatz 1", { exact: true }).selectOption("0");
  await page.getByLabel("Netto 1", { exact: true }).fill("100,00");
  await page.getByLabel(/^Weist die Umsatzsteuer gesondert aus/).check();
  await expect(page.getByLabel("Steuersatz 1", { exact: true })).toHaveValue("1900");
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveValue("19,00");
  await expect(page.getByLabel("Brutto 1", { exact: true })).toHaveValue("119,00");
  // 0 % bleibt mit Haken wählbar; Haken aus ändert den Satz nicht
  await page.getByLabel("Steuersatz 1", { exact: true }).selectOption("0");
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveValue("0,00");
  await page.getByLabel("Weist keine Umsatzsteuer aus").check();
  await expect(page.getByLabel("Steuersatz 1", { exact: true })).toHaveValue("0");
});

test("Dauerbeleg als Kleinbetragsrechnung: nur Endbetrag je Satz, höchstens 250 € je Termin, ein anderer Satz behält ihn (#1101)", async () => {
  await go("/dauerbelege/neu");
  await page.getByLabel("Bezeichnung").fill("Fachzeitschrift Abo");
  await page.getByLabel("Lieferant", { exact: true }).fill("Fachverlag GmbH");
  await waehleKategorie(page.getByLabel("Kategorie", { exact: true }), "software");
  await page.getByLabel("Erster Beleg am").fill(day(30));
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "abo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Fachzeitschrift Abo\n%%EOF\n") }]);
  // Ohne Steuer eingetippt: Beim Wechsel bleibt der Betrag der Endbetrag; wie beim Steuerausweis springt 0 % auf 19 %
  await page.getByLabel("Netto 1", { exact: true }).fill("11,90");
  await page.getByLabel(/^Nennt nur Endbetrag und Steuersatz/).check();
  const brutto = page.getByLabel("Brutto 1", { exact: true });
  const summe = page.locator(".dauerbeleg-summe");
  await expect(page.getByLabel("Steuersatz 1", { exact: true })).toHaveValue("1900");
  await expect(page.getByLabel("Netto 1", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Umsatzsteuer 1", { exact: true })).toHaveCount(0);
  await expect(brutto).toHaveValue("11,90");
  // Netto und Steuer rechnet Haben aus dem Endbetrag (§ 35 Abs. 1 UStDV)
  await expect(summe).toContainText(/10,00\s€ netto \+ 1,90\s€ Umsatzsteuer = 11,90\s€/);
  // Über 250 € je Termin keine Kleinbetragsrechnung (§ 33 UStDV): die Meldung steht am Endbetrag
  await brutto.fill("250,01");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await expect(brutto).toHaveAccessibleDescription(/nur bis 250 € brutto je Termin \(§ 33 UStDV\)/);
  await expect(page).toHaveURL(/\/dauerbelege\/neu$/);
  await brutto.fill("11,90");
  await page.getByRole("button", { name: "Dauerbeleg anlegen" }).click();
  await page.waitForURL(/\/dauerbelege\/[0-9a-f-]{36}$/);
  // Gespeichert sind 10,00 € + 1,90 €, das folgt auch aus dem Netto; ein anderer Satz teilt trotzdem den Endbetrag neu auf
  await expect(brutto).toHaveValue("11,90");
  await page.getByLabel("Steuersatz 1", { exact: true }).selectOption("700");
  await expect(brutto).toHaveValue("11,90");
  await expect(summe).toContainText(/11,12\s€ netto \+ 0,78\s€ Umsatzsteuer = 11,90\s€/);
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await bestaetigen(page, "Vorlage löschen");
  await expect(page).toHaveURL(/\/dauerbelege(?:\?.*)?$/);
});

test("Beleg mit mehreren Positionen: hinzufügen und entfernen, Summen gegen den Beleg, Kategorie erst zum Buchen (#271, #1975)", async ({ browser }) => {
  // Beispiel aus #271, je 19 %: 100 € Handelsware, 50 € Software, 20 € Bürobedarf = 170 € netto, 32,30 € Steuer, 202,30 € gesamt
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "buerohaus.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Nord GmbH") }]);
  await expect(page.getByText("buerohaus.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /buerohaus\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  await page.getByLabel("Lieferant", { exact: true }).fill("Bürohaus Nord GmbH");
  await page.getByLabel("Belegdatum").fill(day(-5));
  const karte = positionsKarte(page);
  const rest = karte.locator("#beleg-rest");
  await gesamtLautBeleg(page).fill("202,30");
  await waehleKategorie(kategorieFeld(page, 1), "wareneinkauf");
  await nettoEintragen(page, "100,00");
  // Eine Position braucht der Beleg: „Entfernen“ fehlt an ihr und erscheint mit der zweiten
  const entfernen = karte.getByRole("button", { name: /^Position \d+ entfernen$/ });
  await expect(entfernen).toHaveCount(0);
  await positionHinzufuegen(page);
  await expect(entfernen).toHaveCount(2);
  // Die neue Position übernimmt die Kategorie der vorigen
  await expect(kategorieFeld(page, 2)).toHaveValue(kategorieName("wareneinkauf"));
  await waehleKategorie(kategorieFeld(page, 2), "software");
  await nettoEintragen(page, "50,00", 2);
  await expect(rest).toContainText(/23,80\s€ nicht verteilt/);
  // Eine Position ohne Kategorie speichert, aber bucht nicht: Buchen springt an das Feld und sagt, was fehlt
  await positionHinzufuegen(page);
  await kategorieFeld(page, 3).fill("");
  await kategorieFeld(page, 3).press("Enter");
  await nettoEintragen(page, "20,00", 3);
  await expect(rest).toContainText("Stimmt mit dem Beleg");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(kategorieFeld(page, 3)).toBeFocused();
  await expect(kategorieFeld(page, 3)).toHaveAccessibleDescription("Wähle die Kategorie.");
  await expect(page.getByRole("dialog", { name: "Beleg buchen?" })).toHaveCount(0);
  await waehleKategorie(kategorieFeld(page, 3), "buero");
  await expect(summenWert(page, /^USt 19/)).toHaveText(/^32,30\s€$/);

  // Eine vierte Position: zu viel verteilt; wieder entfernt
  await positionHinzufuegen(page);
  await nettoEintragen(page, "5,00", 4);
  await expect(rest).toContainText(/5,95\s€ zu viel verteilt/);
  await karte.getByRole("button", { name: "Position 4 entfernen" }).click();
  await expect(entfernen).toHaveCount(3);

  // Gespeichert und neu geladen: die Positionen bleiben, nichts fehlt mehr vor dem Buchen
  // Erst neu laden, wenn der Server das Speichern beantwortet hat: „Speichern“ ist schon während der Anfrage gesperrt
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await page.reload();
  await warteAufHydrierung(page);
  await expect(entfernen).toHaveCount(3);
  await expect(bruttoFeld(page, 3)).toHaveValue("23,80");
  await expect(kategorieFeld(page, 3)).toHaveValue(kategorieName("buero"));
  await expect(gesamtLautBeleg(page)).toHaveValue("202,30");
  await expect(rest).toContainText("Stimmt mit dem Beleg");
  await expect(page.getByText(/Vor dem Buchen/)).toHaveCount(0);

  // Barrierefrei mit mehreren Positionen, am Desktop und am Handy
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  for (const width of [1440, 390]) {
    await axePage.setViewportSize({ width, height: 900 });
    await gehe(axePage, page.url());
    await expect(axePage.locator(".positionen-karte")).toBeVisible();
    const { violations } = await new AxeBuilder({ page: axePage })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
      `Beleg mit mehreren Positionen bei ${width} px`,
    ).toEqual([]);
  }
  await context.close();
  // Nicht buchen: der Beleg würde die folgenden Auswertungen verändern; Buchung, EÜR, UStVA und DATEV prüfen die
  // Integrationstests in server/modules/belege/positionen.test.ts
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Satz laut Beleg falsch ausgelesen: Netto vorbelegt, Satz ändern oder Zeile entfernen, „So wird gebucht“ (#1975)", async ({ browser }) => {
  // Telefonrechnung aus dem Entwurf: die KI las 7 % mit 7,33 € Steuer, die Positionen haben 19 %
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "funknetz.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH") }]);
  await expect(page.getByText("funknetz.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /funknetz\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop()!;
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`update documents set extracted_by = 'ki', extraction = ${sql.json({ lautBeleg: { gesamt: 4_590, steuer: { 700: 733 }, zeilen: true } })} where id = ${id}`;
  } finally {
    await sql.end();
  }
  await page.reload();
  await warteAufHydrierung(page);
  const karte = positionsKarte(page);
  // Die Auslesung las Zeilen: die Positionen stehen netto, wie die meisten Rechnungen sie ausweisen
  await expect(karte.getByRole("button", { name: "Netto", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Lieferant", { exact: true }).fill("Funknetz Mobil GmbH");
  await page.getByLabel("Belegdatum").fill(day(-5));
  await waehleKategorie(kategorieFeld(page, 1), "telefon");
  await nettoEintragen(page, "38,57");
  await gesamtLautBeleg(page).fill("45,90");

  // Der gelesene Satz steht als eigene Zeile mit seiner Steuer; solange sie einen Betrag trägt, hält Buchen an
  const satz = karte.getByRole("combobox", { name: /^Steuersatz laut Beleg, Zeile 7\s%$/ });
  await expect(satz).toHaveText(/^7\s%$/);
  await expect(steuerLautBeleg(page, "7")).toHaveValue("7,33");
  await expect(karte.locator(".banner").getByText(/^7\s% hat keine Position$/)).toBeVisible();
  // Der Live-Bereich sagt dasselbe wie der Hinweis, nicht „Stimmt mit dem Beleg“
  await expect(karte.locator(".beleg-summen > [role=status]")).toHaveText(/^7\s% hat keine Position$/);
  const axe = async () => {
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  };
  await axe();
  // Auch bei 320 px Breite (docs/barrierefreiheit.md) stehen die Summen mit der Zeile ohne Position ganz in der Karte
  const breite = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 800 });
  const innerhalb = async (inhalt: Locator, rahmen: Locator) => {
    const [i, r] = [await inhalt.boundingBox(), await rahmen.boundingBox()];
    expect(i!.x).toBeGreaterThanOrEqual(r!.x);
    expect(i!.x + i!.width).toBeLessThanOrEqual(r!.x + r!.width + 0.5);
  };
  await innerhalb(karte.locator(".summen-tabelle"), karte);
  await page.setViewportSize(breite);
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(steuerLautBeleg(page, "7")).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Beleg buchen?" })).toHaveCount(0);

  // Satz auf 19 % geändert: Die Steuer zieht in die Zeile der Positionen, die Zeile ohne Position ist weg
  // Nicht über pickOption: Die Zeile mit der Auswahl ist danach weg
  await satz.click();
  await (await optionList(satz)).getByRole("option", { name: /^19\s%$/ }).click();
  await expect(steuerLautBeleg(page, "19")).toHaveValue("7,33");
  await expect(steuerLautBeleg(page, "7")).toHaveCount(0);
  await expect(karte.getByText(/hat keine Position/)).toHaveCount(0);
  await expect(karte.locator("#beleg-rest")).toContainText("Stimmt mit dem Beleg");

  // „Steuersatz vom Beleg“ legt eine leere Zeile an, der Fokus steht auf ihrer Auswahl; der Mülleimer nimmt sie wieder weg
  const neu = karte.getByRole("button", { name: "Steuersatz vom Beleg" });
  await neu.click();
  const angelegt = karte.getByRole("combobox", { name: /^Steuersatz laut Beleg, Zeile 7\s%$/ });
  await expect(angelegt).toBeFocused();
  await expect(steuerLautBeleg(page, "7")).toHaveValue("");
  await karte.getByRole("button", { name: /^Steuersatz 7\s% laut Beleg entfernen$/ }).click();
  await expect(angelegt).toHaveCount(0);
  await expect(neu).toBeFocused();

  // „So wird gebucht“: die Zeilen aus dem Stand des Formulars, ohne zu speichern
  const buchung = page.getByRole("region", { name: "So wird gebucht" });
  await buchung.locator("summary").click();
  await expect(buchung.getByRole("row")).toHaveText([
    /Konto\s*Bezeichnung\s*Soll\s*Haben/,
    /^4920\s*Telefon\s*38,57\s€$/,
    /^1576\s*Vorsteuer 19\s%\s*7,33\s€$/,
    /^1600\s*Verbindlichkeiten aus Lieferungen und Leistungen\s*45,90\s€$/,
    /^Summe\s*45,90\s€\s*45,90\s€$/,
  ]);
  await expect(buchung.getByRole("status")).toHaveText(/^SKR0[34], 3 Zeilen$/);
  await axe();
  // Am Handy scrollt die Tabelle in der Karte, statt die Seite zu verbreitern
  await page.setViewportSize({ width: 320, height: 800 });
  await innerhalb(buchung.locator(".buchungszeilen"), buchung);
  await page.setViewportSize(breite);
  // Eine Änderung rechnet neu
  await nettoEintragen(page, "40,00");
  await expect(buchung.getByRole("row").nth(1)).toHaveText(/^4920\s*Telefon\s*40,00\s€$/);
  await nettoEintragen(page, "38,57");
  await expect(buchung.getByRole("row").nth(1)).toHaveText(/^4920\s*Telefon\s*38,57\s€$/);
  // Zugeklappt fragt die Vorschau nicht mehr: Die nächste Anfrage ist das Speichern
  await buchung.locator("summary").click();
  await expect(buchung.locator("details")).not.toHaveAttribute("open");

  // Gespeichert und neu geladen: Der korrigierte Satz kommt nicht wieder, die Steuer steht bei 19 %
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await page.reload();
  await warteAufHydrierung(page);
  await expect(steuerLautBeleg(page, "19")).toHaveValue("7,33");
  await expect(steuerLautBeleg(page, "7")).toHaveCount(0);
  // Offen gespeichert bleibt „So wird gebucht“ offen und zeigt den gespeicherten Stand
  await buchung.locator("summary").click();
  await nettoEintragen(page, "40,00");
  await expect(buchung.getByRole("row").nth(1)).toHaveText(/^4920\s*Telefon\s*40,00\s€$/);
  // Nach dem Speichern setzt das Formular mit den neuen Werten neu auf (#1824): erst danach zählt, ob der Abschnitt offen ist
  await buchung.locator("details").evaluate((d) => d.setAttribute("data-vor-dem-speichern", ""));
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await expect(buchung.locator("details[data-vor-dem-speichern]")).toHaveCount(0);
  await expect(buchung.locator("details")).toHaveAttribute("open");
  await expect(buchung.getByRole("row").nth(1)).toHaveText(/^4920\s*Telefon\s*40,00\s€$/);
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Review: Satz an der Position korrigiert, nach Speichern und Neuladen dieselben Zeilen ohne Position (#1975)", async ({ browser }) => {
  // Wie nach der KI-Auslesung: Position und Beträge zu 7 % mit 2,70 € gelesener Steuer; der Beleg weist 19 % aus
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "funknetz-position.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH Position") }]);
  await expect(page.getByText("funknetz-position.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /funknetz-position\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop()!;
  await page.getByLabel("Lieferant", { exact: true }).fill("Funknetz Mobil GmbH");
  await page.getByLabel("Belegdatum").fill(day(-5));
  await waehleKategorie(kategorieFeld(page, 1), "telefon");
  await pickTaxRate(satzFeld(page), "7");
  await nettoEintragen(page, "38,57");
  const speichern = async () => {
    const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Speichern" }).click();
    expect((await gespeichert).ok()).toBe(true);
    await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
  };
  await speichern();
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    await sql`update documents set extracted_by = 'ki', extraction = ${sql.json({ lautBeleg: { gesamt: 4_127, steuer: { 700: 270 }, zeilen: false } })} where id = ${id}`;
  } finally {
    await sql.end();
  }
  await page.reload();
  await warteAufHydrierung(page);
  const karte = positionsKarte(page);
  await expect(steuerLautBeleg(page, "7")).toHaveValue("2,70");

  // Der Satz der Position wird auf 19 % korrigiert: so viele Zeilen ohne Position wie danach im Formular stehen
  await pickTaxRate(satzFeld(page), "19");
  await expect(steuerLautBeleg(page, "19")).toBeVisible();
  const ohnePosition = await karte
    .locator(".banner")
    .getByText(/hat keine Position$/)
    .count();

  // Gespeichert und neu geladen: dasselbe Formular, Buchen hält nicht an einem Satz an, der vorher nicht da war
  await speichern();
  await page.reload();
  await warteAufHydrierung(page);
  await expect(steuerLautBeleg(page, "19")).toBeVisible();
  await expect(karte.locator(".banner").getByText(/hat keine Position$/)).toHaveCount(ohnePosition);
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Beleg mit § 13b und zwei Kategorien: Steuer aus dem Netto, Erwerb nur mit einer Kategorie (#508, #1975)", async ({ browser }) => {
  // Erfundene Sammelrechnung (#508): 200 € Gebühren und 50 € Werbung zu 19 % nach § 13b, 47,50 € Steuer
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "gebuehren.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Beispiel Payments Ltd.") }]);
  await expect(page.getByText("gebuehren.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /gebuehren\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  await page.getByLabel("Lieferant", { exact: true }).fill("Beispiel Payments Ltd.");
  await page.getByLabel("Belegdatum").fill(day(-5));
  await waehleKategorie(kategorieFeld(page, 1), "geldverkehr");
  await nettoEintragen(page, "250,00");

  // Erwerb bucht nur eine Kategorie: Das steht am Knopf
  await umsatzsteuerWaehlen(page, "ig_erwerb");
  await expect(page.getByText("Mit innergemeinschaftlichem Erwerb bucht Haben alle Positionen auf eine Kategorie. Mehrere gehen noch nicht.")).toBeVisible();

  await umsatzsteuerWaehlen(page, "eu");
  const steuer13b = summenWert(page, /von dir geschuldet/);
  await expect(steuer13b).toHaveText(/^47,50\s€$/);
  await nettoEintragen(page, "200,00");
  await positionHinzufuegen(page);
  await expect(kategorieFeld(page, 2)).toHaveValue(kategorieName("geldverkehr"));
  await waehleKategorie(kategorieFeld(page, 2), "werbung");
  await nettoEintragen(page, "50,00", 2);
  await expect(steuer13b).toHaveText(/^47,50\s€$/);
  await expect(summenWert(page, /^Zu zahlen/)).toHaveText(/^250,00\s€$/);

  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await page.reload();
  await warteAufHydrierung(page);
  await expect(kategorieFeld(page, 2)).toHaveValue(kategorieName("werbung"));
  await expect(page.getByText(/Vor dem Buchen/)).toHaveCount(0);
  await expect(page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true })).toBeEnabled();
  // Nicht buchen: Buchung, Voranmeldung, EÜR und DATEV prüfen die Integrationstests in server/modules/belege/splits-13b.test.ts
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
});

test("Beleg am Handy: Beträge sind auch mit 16 px Schrift ganz zu lesen", async ({ browser }) => {
  const context = await browser.newContext({
    storageState: await page.context().storageState(),
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const handy = await context.newPage();
  await gehe(handy, "/belege");
  await handy
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "handy-betraege.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Nord GmbH") }]);
  await expect(handy.getByText("handy-betraege.jpg: abgelegt.")).toBeVisible();
  await handy
    .getByRole("link", { name: /handy-betraege\.jpg/ })
    .first()
    .click();
  await handy.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(handy);

  /** Felder, deren Inhalt breiter ist als das Feld: Beim Betrag wären die letzten Ziffern nicht zu sehen */
  const abgeschnitten = (selektor: string) =>
    handy
      .locator(selektor)
      .evaluateAll((felder) =>
        (felder as HTMLInputElement[]).filter((f) => f.scrollWidth > f.clientWidth + 1).map((f) => `${f.value}: ${f.scrollWidth} > ${f.clientWidth}`),
      );

  // Am Handy stehen die Felder einer Position im Blatt, das ihr Knopf öffnet; die Summen bleiben in der Karte
  const blatt = ".position-blatt input[inputmode='decimal']";
  const summen = ".beleg-summen input[inputmode='decimal']";
  await positionOeffnen(handy, 1);
  await waehleKategorie(kategorieFeld(handy, 1), "wareneinkauf");
  await bruttoFeld(handy).fill("1.234,56");
  expect.soft(await abgeschnitten(blatt), "Betrag im Blatt").toEqual([]);
  await blattFertig(handy);
  await steuerLautBeleg(handy, "19").fill("197,11");
  await gesamtLautBeleg(handy).fill("12.345,67");
  expect.soft(await abgeschnitten(summen), "Summen").toEqual([]);
  // „Position hinzufügen“ öffnet gleich das Blatt der neuen Position
  await positionHinzufuegen(handy);
  await expect(positionBlatt(handy)).toHaveAccessibleName("Position 2");
  await bruttoFeld(handy, 2).fill("10.000,00");
  expect.soft(await abgeschnitten(blatt), "Betrag der zweiten Position im Blatt").toEqual([]);
  // Auch auf dem kleinsten Handy (320 px, Touch-Knöpfe): Betrag und Satz stehen dann untereinander
  await handy.setViewportSize({ width: 320, height: 844 });
  expect.soft(await abgeschnitten(blatt), "Betrag im Blatt bei 320 px").toEqual([]);
  await blattFertig(handy);
  expect.soft(await abgeschnitten(summen), "Summen bei 320 px").toEqual([]);
  // Die Knöpfe der Positionen zeigen die Beträge ganz
  const knoepfe = await handy
    .locator(".position-knopf .knopf-betrag")
    .evaluateAll((spans) => spans.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent));
  expect.soft(knoepfe, "Beträge in den Knöpfen bei 320 px").toEqual([]);
  await expect(positionKnopf(handy, 2)).toContainText("10.000,00");

  // Nicht buchen: Die folgenden Tests zählen die Belege und Auswertungen
  await belegLoeschen(handy);
  await handy.waitForURL(/\/belege$/);
  await context.close();
});

// Breit wird der Belegeditor kompakter; Kontrollkästchen schrumpfen dabei nur mit Maus, das Tablet quer behält 44px (#2111)
test("Beleg am Tablet quer: Kontrollkästchen bleiben 44px hoch, mit Maus 28px", async ({ browser }) => {
  const storageState = await page.context().storageState();
  const viewport = { width: 1366, height: 1024 };
  const tablet = await browser.newContext({ storageState, viewport, hasTouch: true });
  const maus = await browser.newContext({ storageState, viewport });
  const seite = await tablet.newPage();
  try {
    await gehe(seite, "/belege");
    await seite
      .locator("input[type=file][multiple]")
      .setInputFiles([{ name: "tablet-kaestchen.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Bürohaus Nord GmbH") }]);
    await expect(seite.getByText("tablet-kaestchen.jpg: abgelegt.")).toBeVisible();
    await seite
      .getByRole("link", { name: /tablet-kaestchen\.jpg/ })
      .first()
      .click();
    await seite.waitForURL(/belege\/[0-9a-f-]{36}$/);
    await warteAufSeite(seite);
    const hoehen = (p: Page) =>
      p
        .locator("#beleg-form label.checkbox")
        .evaluateAll((zeilen) => zeilen.filter((z) => z.getClientRects().length > 0).map((z) => z.getBoundingClientRect().height));

    expect(await seite.evaluate(() => matchMedia("(pointer: coarse)").matches), "Touch-Gerät").toBe(true);
    // Ein Kontrollkästchen am Beleg: „Erstattet bereits Bezahltes“ an einer Gutschrift über die Bank (das Häkchen
    // „Nach dem Buchen …“ gibt es nicht mehr, #1975)
    await bruttoFeld(seite).fill("-10,00");
    await expect(seite.locator("#beleg-form label.checkbox").first()).toBeVisible();
    const touch = await hoehen(seite);
    expect(touch.length).toBeGreaterThan(0);
    expect(Math.min(...touch)).toBeGreaterThanOrEqual(44);

    const mitMaus = await maus.newPage();
    await gehe(mitMaus, seite.url());
    await bruttoFeld(mitMaus).fill("-10,00");
    await expect(mitMaus.locator("#beleg-form label.checkbox").first()).toBeVisible();
    expect(Math.max(...(await hoehen(mitMaus)))).toBeLessThan(44);
  } finally {
    // Nicht buchen: Die folgenden Tests zählen die Belege und Auswertungen; auch nach einem Fehler weg damit
    if (/belege\/[0-9a-f-]{36}$/.test(seite.url())) {
      await belegLoeschen(seite);
      await seite.waitForURL(/\/belege$/);
    }
    await tablet.close();
    await maus.close();
  }
});

test("Lieferant im Kontaktverzeichnis und im Beleg auswählen", async ({ browser }) => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Hetzner Online GmbH");
  await page.getByLabel("Kunde", { exact: true }).uncheck();
  await page.getByLabel("Lieferant", { exact: true }).check();
  await page.getByLabel("USt-IdNr.").fill("DE812871812");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  // Filter in der Liste: Lieferanten zeigt ihn, Kunden nicht; im Rechnungseditor steht er nicht zur Auswahl
  await go("/kontakte?rolle=lieferant");
  await expect(page.getByRole("region", { name: "Kontaktliste" })).toContainText("Hetzner Online GmbH");
  await go("/kontakte?rolle=kunde");
  await expect(page.getByRole("region", { name: "Kontaktliste" })).not.toContainText("Hetzner Online GmbH");
  await go("/rechnungen/neu");
  // Nur Kunden in der Suche: Für den Lieferanten bleibt allein das Anlegen
  await page.getByRole("combobox", { name: "Kunde", exact: true }).fill("Hetzner");
  await expect(page.getByText("Kein Kunde passt.")).toBeVisible();
  await expect(trefferliste(page)).toBeHidden();
  await expect(footerAction(page, "„Hetzner“ als neuen Kunden anlegen")).toBeVisible();

  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "hetzner.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Hetzner Online GmbH") }]);
  await expect(page.getByText("hetzner.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /hetzner\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  await lieferantWaehlen(page, "Hetzner Online GmbH · DE812871812");
  // Ein Feld für Name und Kontakt (#1253): keine zweite Suche „Aus den Kontakten“, die gewählte Verknüpfung steht als Hinweis am Feld
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Hetzner Online GmbH");
  await expect(page.getByRole("combobox", { name: /Lieferant|Kontakten/ })).toHaveCount(1);
  await expect(page.getByLabel("Aus den Kontakten")).toHaveCount(0);
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveAccessibleDescription("Aus den Kontakten gewählt.");
  // Name und USt-IdNr. aus dem Kontakt: Die USt-IdNr. liegt in „Steuer und Währung“, deren Überschrift sie zugeklappt zeigt
  await expect(page.locator("details:has(> summary > #steuer-und-waehrung) > summary")).toContainText("USt-IdNr. DE812871812");
  await expect(page.getByLabel(/^USt-IdNr\. des Lieferanten/)).toHaveValue("DE812871812");

  // Lieferant direkt im Beleg anlegen (#330): Name und USt-IdNr. vom Beleg, Rolle Lieferant, Eingaben bleiben
  await page.getByLabel("Rechnungsnummer").fill("H-2026-77");
  const dialog = page.getByRole("dialog", { name: "Neuen Lieferanten anlegen" });
  await neuenLieferantenOeffnen(page);
  await expect(dialog.getByLabel("Name oder Firma")).toHaveValue("Hetzner Online GmbH");
  await expect(dialog.getByLabel("Lieferant", { exact: true })).toBeChecked();
  await expect(dialog.getByLabel("Kunde", { exact: true })).not.toBeChecked();
  // Gleiche USt-IdNr.: Haben bietet den vorhandenen Kontakt an, statt eine Dublette anzulegen
  await expect(dialog.getByRole("status")).toContainText("gibt es schon „Hetzner Online GmbH“");
  await dialog.getByRole("button", { name: "„Hetzner Online GmbH“ wählen" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Hetzner Online GmbH");

  await neuenLieferantenOeffnen(page);
  await dialog.getByLabel("Name oder Firma").fill("Druckerei Süd GmbH");
  await dialog.getByLabel("USt-IdNr.").fill("");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Lieferanten anlegen" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Druckerei Süd GmbH");
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveAccessibleDescription("Aus den Kontakten gewählt.");
  await expect(page.getByLabel("Rechnungsnummer")).toHaveValue("H-2026-77");
  // Nicht buchen: Beleg löschen und die Lieferanten archivieren, damit die folgenden Tests unverändert rechnen
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
  for (const name of ["Hetzner Online GmbH", "Druckerei Süd GmbH"]) {
    await go("/kontakte?rolle=lieferant");
    await page.getByRole("link", { name: new RegExp(name) }).click();
    // Reiner Lieferant ohne gebuchten Beleg (#587): Abschnitt für Belege mit Hinweis, keiner für Rechnungen
    await expect(page.getByRole("region", { name: "Ausgaben und Belege", exact: true })).toContainText("Noch keine gebuchten Belege von diesem Kontakt.");
    await expect(page.getByRole("region", { name: "Umsatz und Rechnungen", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Archivieren" }).click();
    await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
  }
});

test("Beleg prüfen: Lieferant im Dialog anlegen speichert den Beleg nicht mit (#1835)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "kopierwerk.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Kopierwerk Nord GmbH") }]);
  await expect(page.getByText("kopierwerk.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /kopierwerk\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const id = page.url().split("/").pop()!;
  // Vollständig und gespeichert, danach eine Änderung: Ein Absenden des Belegs würde wirklich speichern
  await page.getByLabel("Lieferant", { exact: true }).fill("Kopierwerk Nord GmbH");
  await page.getByLabel("Rechnungsnummer").fill("KN-1");
  await page.getByLabel("Belegdatum").fill(day(-4));
  await waehleKategorie(page.getByLabel("Kategorie"), "telefon");
  await bruttoFeld(page).fill("119,00");
  const speichern = page.getByRole("button", { name: "Speichern", exact: true });
  await speichern.click();
  await expect(speichern).toBeDisabled();
  await page.getByLabel("Rechnungsnummer").fill("KN-2");
  await expect(speichern).toBeEnabled();

  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const stand = async () => (await sql`select invoice_number, updated_at from documents where id = ${id}`)[0];
    const vorher = await stand();
    expect(vorher?.invoice_number).toBe("KN-1");
    const dialog = page.getByRole("dialog", { name: "Neuen Lieferanten anlegen" });
    await neuenLieferantenOeffnen(page);
    await expect(dialog.getByLabel("Name oder Firma")).toHaveValue("Kopierwerk Nord GmbH");
    const aufrufe = serverAufrufe(page);
    await dialog.getByRole("button", { name: "Lieferanten anlegen" }).click();
    await expect(dialog).toBeHidden();
    await aufrufe.fertig();
    // Der neue Kontakt steht im Feld, die Änderung bleibt ungespeichert: Das Absenden im Dialog erreicht das Belegformular nicht
    await expect(page.getByLabel("Lieferant", { exact: true })).toHaveAccessibleDescription("Aus den Kontakten gewählt.");
    await expect(page.getByLabel("Rechnungsnummer")).toHaveValue("KN-2");
    await expect(speichern).toBeEnabled();
    expect(await stand()).toEqual(vorher);
  } finally {
    await sql.end();
  }

  // Nicht buchen: Beleg löschen und den Lieferanten archivieren, damit die folgenden Tests unverändert rechnen
  await belegLoeschen(page);
  await page.waitForURL(/\/belege$/);
  await go("/kontakte?rolle=lieferant");
  await page.getByRole("link", { name: /Kopierwerk Nord GmbH/ }).click();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Dauerbeleg: Lieferanten suchen und direkt anlegen, ohne die Eingaben zu verlieren", async () => {
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Suchfirma Nord GmbH");
  await page.getByLabel("Kunde", { exact: true }).uncheck();
  await page.getByLabel("Lieferant", { exact: true }).check();
  await page.getByLabel("Ort").fill("Kiel");
  await page.getByLabel("Lieferantennummer", { exact: true }).fill("L-4711");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  // Ein Kunde mit USt-IdNr.: Wer ihn als Lieferanten anlegen will, bekommt einen Hinweis, aber keine Wahl
  await go("/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill("Kundenfirma Ost AG");
  await page.getByLabel("USt-IdNr.").fill("DE234567894");
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();

  await go("/dauerbelege/neu");
  await page.getByLabel("Bezeichnung").fill("Wartung Server");
  const kontakte = page.getByRole("combobox", { name: "Aus den Kontakten" });
  // Gesucht wird auch nach der Lieferantennummer; die Zeile zeigt Nummer und Ort
  await kontakte.fill("L-4711");
  // Ein Treffer; das Anlegen steht in der Fußzeile, nicht unter den Optionen
  await expect(trefferliste(page).getByRole("option")).toHaveCount(1);
  await expect(footerAction(page, "„L-4711“ als neuen Lieferanten anlegen")).toBeVisible();
  await expect(trefferliste(page).getByRole("option").first()).toContainText("Suchfirma Nord GmbH");
  await expect(trefferliste(page).getByRole("option").first()).toContainText("L-4711 · Kiel");
  await trefferliste(page).getByRole("option").first().click();
  await expect(kontakte).toHaveValue("Suchfirma Nord GmbH · Kiel");
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Suchfirma Nord GmbH");

  // Der getippte Name geht in den Dialog; nach dem Speichern ist der neue Lieferant gewählt
  await neuenLieferantenOeffnen(page, "Neufirma Süd");
  const dialog = page.getByRole("dialog", { name: "Neuen Lieferanten anlegen" });
  await expect(dialog.getByLabel("Name oder Firma")).toHaveValue("Neufirma Süd");
  await expect(dialog.getByLabel("Lieferant", { exact: true })).toBeChecked();
  await expect(dialog.getByLabel("Kunde", { exact: true })).not.toBeChecked();
  // Gleiche USt-IdNr. wie bei einem Kunden, auch mit Leerzeichen: Der Server findet ihn unter allen Kontakten. Er ist kein
  // Lieferant, also nur der Hinweis mit Link; ihn als Lieferanten zu wählen gäbe es nicht
  await dialog.getByLabel("USt-IdNr.").fill("de 234 567 894");
  await expect(dialog.getByRole("status")).toContainText("gibt es schon „Kundenfirma Ost AG“ (Kunde)");
  await expect(dialog.getByRole("link", { name: "„Kundenfirma Ost AG“ öffnen" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "„Kundenfirma Ost AG“ wählen" })).toHaveCount(0);
  await dialog.getByLabel("USt-IdNr.").fill("");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByLabel("Ort").fill("Köln");
  await dialog.getByRole("button", { name: "Lieferanten anlegen" }).click();
  await expect(dialog).toBeHidden();
  await expect(kontakte).toHaveValue("Neufirma Süd · Köln");
  await expect(page.getByLabel("Lieferant", { exact: true })).toHaveValue("Neufirma Süd");
  await expect(page.getByLabel("Bezeichnung")).toHaveValue("Wartung Server");
  // Der Dialog schickt das Formular nicht ab: Es steht noch auf der Seite „Neuer Dauerbeleg“
  await expect(page).toHaveURL(/\/dauerbelege\/neu$/);

  // Nicht speichern; die Lieferanten archivieren, damit die folgenden Tests unverändert rechnen
  for (const name of ["Suchfirma Nord GmbH", "Neufirma Süd", "Kundenfirma Ost AG"]) {
    await go("/kontakte");
    await page.getByRole("link", { name: new RegExp(name) }).click();
    await page.getByRole("button", { name: "Archivieren" }).click();
    await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
  }
});

test("Vorgabe „Ohne Vorsteuerabzug“: der Beleg folgt ihr und weicht gespeichert ab (#852)", async ({ browser }) => {
  // Vorgabe in den Firmendaten setzen
  await go("/einstellungen");
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Ohne Vorsteuerabzug (steuerfreie Umsätze nach § 4 UStG)", { exact: true }).check();
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(firma.getByRole("status")).toContainText("Firmendaten gespeichert.");

  // Ein neuer Beleg übernimmt ohne eigene Angabe die Firmenvorgabe 0 %.
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "apotheke.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Linden-Apotheke") }]);
  await expect(page.getByText("apotheke.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /apotheke\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const anteil = page.getByLabel("Abziehbare Vorsteuer in %", { exact: true });
  await expect(anteil).toHaveValue("");
  await expect(page.getByText(/Leer gilt die Firmenvorgabe von 0 %/)).toBeVisible();

  // Am Beleg abweichend voller Abzug: bleibt nach dem Speichern und Neuladen erhalten.
  await anteil.fill("100");
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await gespeichert).ok()).toBe(true);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(anteil).toHaveValue("100");

  // Aufräumen: Beleg löschen und Vorgabe zurücknehmen, damit spätere Tests regulär rechnen
  await belegLoeschen(page);
  // Danach steht Haben auf dem nächsten offenen Beleg oder in der Liste
  await page.waitForURL(/\/belege(\/[0-9a-f-]{36})?$/);
  await go("/einstellungen");
  await firma.getByLabel("Ohne Vorsteuerabzug (steuerfreie Umsätze nach § 4 UStG)", { exact: true }).uncheck();
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(firma.getByRole("status")).toContainText("Firmendaten gespeichert.");
});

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
  // Nicht buchen: die folgenden Tests zählen die Belege und Auswertungen
  await belegLoeschen(page);
  await page.waitForURL(/\/belege(?:\/[0-9a-f-]{36})?$/);
});

test("Review #2463: „Position hinzufügen“ am Handy über die ganze Breite, ohne Griff bei einer Position (#1975)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "knopf-handy.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Knopfhaus Süd GmbH") }]);
  await expect(page.getByText("knopf-handy.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /knopf-handy\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const versaetze: string[] = [];
  for (const width of [390, 320]) {
    const context = await browser.newContext({
      storageState: await page.context().storageState(),
      viewport: { width, height: 900 },
      hasTouch: true,
      isMobile: true,
    });
    const seite = await context.newPage();
    await gehe(seite, page.url());
    // Eine Position: kein Griff; am Handy ist sie ein Knopf, „Position hinzufügen“ darunter so breit wie die Liste
    await expect(seite.locator(".positionen")).toBeVisible();
    await expect(seite.getByRole("button", { name: "Position 1 verschieben", exact: true })).toHaveCount(0);
    const [liste, neu] = [await seite.locator(".positionen").boundingBox(), await seite.locator(".positionen-neu").boundingBox()];
    versaetze.push(`${width} px: ${Math.round(neu!.x - liste!.x)}, ${Math.round(neu!.width - liste!.width)}`);
    await context.close();
  }
  await belegLoeschen(page);
  await page.waitForURL(/\/belege(?:\/[0-9a-f-]{36})?$/);
  expect(versaetze).toEqual(["390 px: 0, 0", "320 px: 0, 0"]);
});

/**
 * Wo die Teile von „davon privat“ stehen, von der linken und oberen Kante der Liste: der Text (`text`), die Meldung darunter
 * (`meldung`), die Felder Prozent und Entnahme, „wie oben“ und der Text im Feld Satz der Position darüber (`satzText`) und, wo
 * es sie gibt, der Hinweis der Entnahme einer normalen Position (`normal`). Die Linie vorn (`linien`) sind die linken Ränder
 * von Zeile, Name und Meldungen samt ::before und ::after, wo einer gezeichnet ist, gleich mit welchem Element sie gebaut ist
 */
/** Lage der Unterzeile „davon privat“ in der Liste, am Handy (bis 640 px) im Blatt der Position */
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
  await page.waitForURL(/\/belege(?:\/[0-9a-f-]{36})?$/);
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

test("Eigene Konten: anlegen, je Position wählen, buchen, archivieren (#270)", async ({ browser }) => {
  await go("/einstellungen?bereich=konten");
  const karte = page.getByRole("region", { name: "Eigene Konten", exact: true });
  const neu = karte.getByRole("form", { name: "Neues Konto" });
  await expect(karte).toContainText("Noch keine eigenen Konten.");
  // Der Knopf ist nicht gesperrt: Ein Druck ohne Angaben nennt die Fehler an den Feldern, der Fokus steht im ersten (#2110)
  const anlegen = neu.getByRole("button", { name: "Konto anlegen" });
  await anlegen.click();
  await expect(neu.getByLabel("Elternkategorie")).toBeFocused();
  await expect(neu.getByLabel("Elternkategorie")).toHaveAccessibleDescription(/Wähle die Elternkategorie\./);
  await expect(neu.getByLabel("Kontonummer")).toHaveAccessibleDescription(/vier Ziffern/);
  await expect(neu.getByLabel("Name", { exact: true })).toHaveAccessibleDescription(/Der Name fehlt/);
  // Dieselbe Regel wie im Server: eine Nummer, die Haben schon belegt, wird vor dem Anlegen abgelehnt, am Feld der Nummer
  await neu.getByLabel("Elternkategorie").selectOption("software");
  await neu.getByLabel("Kontonummer").fill("4964");
  await neu.getByLabel("Name", { exact: true }).fill("Software: Entwicklung");
  await anlegen.click();
  await expect(neu.getByLabel("Kontonummer")).toBeFocused();
  await expect(neu.getByLabel("Kontonummer")).toHaveAccessibleDescription(/in Haben schon belegt/);
  await neu.getByLabel("Kontonummer").fill("4999");
  await expect(neu).not.toContainText("in Haben schon belegt");
  await anlegen.click();
  await expect(page.getByText("Konto 4999 angelegt.")).toBeVisible();
  const liste = karte.getByRole("group", { name: "Eigene Konten der Firma" });
  await expect(liste).toContainText("4999");
  await expect(liste).toContainText("Software: Entwicklung");
  await ohneAxeVerstoesse(page, ["/einstellungen?bereich=konten"]);

  // Am Beleg: nur zur gewählten Kategorie, leer heißt das Konto der Kategorie
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "codewerk.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Codewerk GmbH") }]);
  await expect(page.getByText("codewerk.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /codewerk\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  await page.getByLabel("Lieferant", { exact: true }).fill("Codewerk GmbH");
  await page.getByLabel("Belegdatum").fill(day(-3));
  // Das Konto steht in der Auswahl der Kategorie unter seiner Elternkategorie und bringt sie mit
  const konto = "Software: Entwicklung (4999)";
  await kategorieFeld(page, 1).fill("Entwicklung");
  await expect(page.getByRole("option").filter({ hasText: konto })).toContainText(/Eigenes Konto zu Software/);
  // Eingerückt unter seiner Kategorie
  await expect(page.getByRole("option").filter({ hasText: konto })).toHaveCSS("padding-left", "28px");
  await waehleEigenesKonto(kategorieFeld(page, 1), konto);
  await nettoEintragen(page, "60,00");
  // Eine Kategorie gewählt: das Konto der Kategorie, das eigene fällt weg
  await waehleKategorie(kategorieFeld(page, 1), "software");
  await expect(kategorieFeld(page, 1)).toHaveValue(kategorieName("software"));
  await waehleEigenesKonto(kategorieFeld(page, 1), konto);

  // Je Position wählbar: Die neue übernimmt Kategorie und Konto der vorigen, eine andere Kategorie hat keins
  await positionHinzufuegen(page);
  await expect(kategorieFeld(page, 2)).toHaveValue(konto);
  await waehleKategorie(kategorieFeld(page, 2), "buero");
  await nettoEintragen(page, "40,00", 2);
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern" }).click();
  expect((await gespeichert).ok()).toBe(true);
  await page.reload();
  await warteAufHydrierung(page);
  await expect(kategorieFeld(page, 1)).toHaveValue(konto);
  await expect(kategorieFeld(page, 2)).toHaveValue(kategorieName("buero"));

  // Gebucht: die Buchung steht auf 4999. Mit dem Kürzel statt dem Knopf, auch aus einem Eingabefeld (#2453)
  await page.getByLabel("Lieferant", { exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await bestaetigen(page, "Buchen");
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();
  await go(`/konten/4999?jahr=${YEAR}`);
  await expect(page.getByText("Software: Entwicklung").first()).toBeVisible();

  // Archiviert: nicht mehr zur Wahl, der gebuchte Beleg behält es
  await go("/einstellungen?bereich=konten");
  await page.getByRole("button", { name: "Konto 4999 archivieren" }).click();
  await expect(page.getByText("Konto 4999 archiviert.")).toBeVisible();
  await expect(karte).toContainText("Archiviert");
  // Ein Konto mit Belegen lässt sich nicht löschen
  await page.getByRole("button", { name: "Konto 4999 löschen" }).click();
  await bestaetigen(page, "Löschen");
  await expect(page.getByText(/wird in Belegen verwendet/)).toBeVisible();
});

vorsteuerPruefen(() => page, DURCHLAUF);

test("Leistungszeitraum: zwei Felder am Beleg, gespeichert und wieder angezeigt (#693)", async ({ browser }) => {
  test.setTimeout(180_000);
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "zeitraum.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Funknetz Mobil GmbH") }]);
  await expect(page.getByText("zeitraum.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /zeitraum\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  // Das Formular kommt nach dem Laden aus einer Server-Function; ohne dieses Warten greift jeder
  // Zugriff auf die Felder ins Leere und der Test hielte den Stand für einen ohne Leistungszeitraum
  const belegdatum = page.getByLabel("Belegdatum");
  await belegdatum.waitFor({ state: "visible", timeout: 30_000 });

  await page.getByLabel("Lieferant", { exact: true }).fill("Funknetz Mobil GmbH");
  await page.getByLabel("Belegdatum").fill(day(-9));
  await waehleKategorie(page.getByLabel("Kategorie"), "telefon");
  await nettoEintragen(page, "38,57");
  // Der Leistungszeitraum steht in den Belegdaten, neben dem Belegdatum (#1975)
  await page.getByLabel("Leistung von").fill(day(-24));
  await page.getByLabel("Leistung bis").fill(day(-9));
  // Die Meldung ist Beiwerk; der Beweis ist, dass der Zeitraum nach dem Neuladen noch steht
  const speichern = serverAufrufe(page);
  await page.getByRole("button", { name: "Speichern" }).click();
  await speichern.fertig();

  await page.reload();
  await belegdatum.waitFor({ state: "visible", timeout: 30_000 });
  await expect(page.getByLabel("Leistung von")).toHaveValue(day(-24).split("-").reverse().join("."));
  await expect(page.getByLabel("Leistung bis")).toHaveValue(day(-9).split("-").reverse().join("."));
  // Darunter steht wie in der Rechnung, was gilt; bei einem Text, der kein Tag ist, die Regel statt des alten Tags (#355)
  const hinweis = page.locator("#leistung-hint");
  const tt = (iso: string) => iso.split("-").reverse().join(".");
  await expect(hinweis).toHaveText(`Leistungszeitraum ${tt(day(-24))} bis ${tt(day(-9))}.`);
  await page.getByLabel("Leistung von").fill("31.04.2026");
  await page.getByLabel("Leistung von").press("Tab");
  await expect(hinweis).toHaveText("Leer gilt das Belegdatum.");
});

/**
 * Letzter Tag des zweiten Monatsabschnitts ab `von` (§ 188 Abs. 2 und 3 BGB, wie teilleistungsmonate in @haben/core):
 * Teilleistungen je Monat gehen nur mit ganzen Abschnitten.
 */
function zweiMonateAb(von: string): string {
  const [jahr, monat, tag] = von.split("-").map(Number) as [number, number, number];
  const ziel = monat + 1; // Monatsindex ab 0: zwei Monate nach `von`
  const letzter = new Date(Date.UTC(jahr, ziel + 1, 0)).getUTCDate();
  return new Date(Date.UTC(jahr, ziel, tag > letzter ? letzter : tag - 1)).toISOString().slice(0, 10);
}

test("Teilleistungen je Monat: Häkchen nur bei § 13b mit EU-Leistung über mehrere Monate, gespeichert, nach dem Buchen gesperrt (#2182)", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "abo-monate.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Abo Cloud Ltd") }]);
  await expect(page.getByText("abo-monate.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /abo-monate\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  const belegdatum = page.getByLabel("Belegdatum");
  await belegdatum.waitFor({ state: "visible", timeout: 30_000 });

  await page.getByLabel("Lieferant", { exact: true }).fill("Abo Cloud Ltd");
  await belegdatum.fill(day(-9));
  await waehleKategorie(page.getByLabel("Kategorie"), "software");
  await nettoEintragen(page, "300,00");
  await weitereAngabenOeffnen(page);
  // Zwei ganze Monatsabschnitte: Die Teilleistungen enden in verschiedenen Monaten
  await page.getByLabel("Leistung von").fill(day(-80));
  await page.getByLabel("Leistung bis").fill(zweiMonateAb(day(-80)));
  const haekchen = page.getByRole("checkbox", { name: /^Teilleistungen je Monat/ });
  // Ohne § 13b, beim Drittland und mit einem Zeitraum in nur einem Monat ändert es nichts und fehlt
  await expect(haekchen).toHaveCount(0);
  await umsatzsteuerWaehlen(page, "eu");
  await expect(haekchen).toBeVisible();
  await expect(haekchen).not.toBeChecked();
  await expect(haekchen).toHaveAccessibleDescription(/verteilt Netto und Steuer gleichmäßig/);
  await umsatzsteuerWaehlen(page, "drittland");
  await expect(haekchen).toHaveCount(0);
  await umsatzsteuerWaehlen(page, "eu");
  await page.getByLabel("Leistung von").fill(day(-20));
  await expect(haekchen).toHaveCount(0);
  await page.getByLabel("Leistung von").fill(day(-80));
  await haekchen.check();
  await expect(page.locator("details:has(> summary > #steuer-und-waehrung) > summary")).toContainText("je Monat");

  const speichern = serverAufrufe(page);
  await page.getByRole("button", { name: "Speichern" }).click();
  await speichern.fertig();
  await page.reload();
  await belegdatum.waitFor({ state: "visible", timeout: 30_000 });
  // Erst nach dem Laden aufklappen: Ein Klick vor der Hydrierung klappt auf, und React klappt wieder zu
  await warteAufHydrierung(page);
  await expect(page.locator("details:has(> summary > #steuer-und-waehrung) > summary")).toContainText("je Monat");
  await weitereAngabenOeffnen(page);
  await expect(haekchen).toBeChecked();

  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await bestaetigen(page, "Buchen");
  await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();
  await weitereAngabenOeffnen(page);
  await expect(haekchen).toBeChecked();
  await expect(haekchen).toBeDisabled();
});

test("Beleg prüfen: Seltenes ist eingeklappt, zeigt Gesetztes in der Überschrift und klappt bei einem Fehler auf (#1253)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "weitere.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Schreibwaren Lindenhof e. K.") }]);
  await expect(page.getByText("weitere.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /weitere\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const bereich = page.locator("details:has(> summary > #steuer-und-waehrung)");
  const ueberschrift = bereich.locator(":scope > summary");

  // Zu: die Felder sind nicht zu sehen, die Überschrift nennt die Währung
  await expect(bereich).toHaveJSProperty("open", false);
  await expect(ueberschrift).toHaveText("Steuer und WährungEUR");
  await expect(page.getByLabel(/^USt-IdNr\. des Lieferanten/)).toBeHidden();
  // Fälligkeit und Leistung stehen in den Belegdaten (#1975)
  await expect(page.getByLabel("Fällig am")).toBeVisible();

  // Was gesetzt ist, steht auch zugeklappt in der Überschrift
  await weitereAngabenOeffnen(page);
  await page.getByLabel(/^USt-IdNr\. des Lieferanten/).fill("DE123456789");
  await ueberschrift.click();
  await expect(bereich).toHaveJSProperty("open", false);
  await expect(ueberschrift).toContainText("USt-IdNr. DE123456789");

  // Die Notiz hat ihren eigenen Abschnitt (#355): zu, zugeklappt mit ihrer ersten Zeile im Titel
  const notiz = page.locator("details:has(> summary > #beleg-notiz)");
  await expect(notiz).toHaveJSProperty("open", false);
  await notiz.locator(":scope > summary").click();
  await page.getByRole("textbox", { name: "Notiz", exact: true }).fill("Für das Projekt Lindenhof\nzweite Zeile");
  await notiz.locator(":scope > summary").click();
  await expect(notiz).toHaveJSProperty("open", false);
  await expect(notiz.locator(":scope > summary")).toHaveText("NotizFür das Projekt Lindenhof");

  // Pflicht: Der Erwerb braucht die USt-IdNr. des Lieferanten aus der EU, das Feld liegt dann offen
  await umsatzsteuerWaehlen(page, "ig_erwerb");
  await expect(bereich).toHaveJSProperty("open", true);
  await expect(page.getByLabel(/^USt-IdNr\. des Lieferanten/)).toBeVisible();
  await umsatzsteuerWaehlen(page, "");

  // Fehler: Ein zugeklappter Bereich verschluckt ihn nicht, „Buchen“ klappt auf und setzt den Fokus aufs Feld
  await page.getByLabel("Währung", { exact: true }).fill("EU");
  await ueberschrift.click();
  await expect(bereich).toHaveJSProperty("open", false);
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(bereich).toHaveJSProperty("open", true);
  await expect(page.getByLabel("Währung", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Währung", { exact: true })).toHaveAccessibleDescription(/drei Buchstaben/);

  // Barrierefrei mit aufgeklapptem Bereich, Fehlermeldung und den Details zur Umsatzsteuer, am Desktop und am Handy
  await umsatzsteuerWaehlen(page, "eu");
  await page.getByText("Details zur Voranmeldung", { exact: true }).click();
  const vorher = page.viewportSize();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // Ganz unten wie in ohneAxeVerstoesse: Was je nach Lage halb unter Seitenkopf oder Aktionsleiste liegt, meldet axe sonst
    // als zu kleines Ziel
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
      `Beleg mit „Steuer und Währung“ bei ${width} px`,
    ).toEqual([]);
  }
  if (vorher) await page.setViewportSize(vorher);

  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege. Gibt es noch einen offenen, geht es dort weiter
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

test("Beleg prüfen: Kategorien stehen in Gruppen, ein Beispiel hilft bei der Wahl (#1253)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "gruppen.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Kopierladen Stadtmitte GmbH") }]);
  await expect(page.getByText("gruppen.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /gruppen\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const kategorie = page.getByLabel("Kategorie");
  await kategorie.click();
  // Alle Kategorien eines Belegs, in Gruppen geordnet; jeder Eintrag nennt seine Gruppe. Miete und Leasing von Geräten
  // stehen neben der Miete für Geschäftsräume (#2363). Dazu im Einzelunternehmen „Privatentnahme“ für eine ganz private
  // Position, als letzte Gruppe. Nicht abziehbare Geschenke stehen neben den abziehbaren (#2474)
  const liste = kategorie.locator("xpath=..").getByRole("option");
  // Seit #2391 mit dem häuslichen Arbeitszimmer eine Kategorie mehr, seit #2474 zusätzlich
  // „Geschenke über 50 EUR (nicht abziehbar)“, seit #2918 Verpackungsmaterial und Ausgangsfrachten — die Zählung steigt auf 42
  await expect(liste).toHaveCount(42);
  await expect(liste.filter({ hasText: "Waren und Fremdleistungen" })).toHaveText([
    /Wareneinkauf/,
    /Fremdleistungen \(/,
    /Verpackungsmaterial/,
    /Ausgangsfrachten/,
  ]);
  await expect(liste.last()).toContainText(/^Privatentnahme \([0-9]{4}\)Privat$/);
  await expect(liste.filter({ hasText: "Fahrzeug" })).toHaveCount(6);
  await expect(liste.filter({ hasText: "Räume und Ausstattung" })).toHaveText([
    /Miete für Geschäftsräume/,
    /Arbeitszimmer/,
    /Miete für Geräte/,
    /Leasing für Geräte/,
    /Reparatur/,
  ]);
  await expect(liste.filter({ hasText: "Geschenke an Geschäftspartner" })).toHaveText([/bis 50 €.*Werbung und Bewirtung/, /über 50 €.*Werbung und Bewirtung/]);
  await expect(liste.first()).toContainText("Büro und IT");
  await expect(page.getByText("Z. B. Hosting oder Software unter „Büro und IT“")).toBeVisible();
  await kategorie.press("Escape");
  await waehleKategorie(kategorie, "kfzBetrieb");
  await expect(kategorie).toHaveValue(kategorieName("kfzBetrieb"));
  await expect(page.getByText("Z. B. Hosting oder Software unter „Büro und IT“")).toBeHidden();
  // Die Suche findet auch nach der Nummer des Kontos (#1438)
  await kategorie.fill("Telefon");
  const nummer = ((await liste.filter({ hasText: "Telefon" }).first().textContent()) ?? "").match(/\(([0-9]{4})\)/)?.[1] ?? "";
  await kategorie.fill(nummer);
  await expect(liste).toHaveCount(1);
  await expect(liste).toContainText("Telefon");
  await kategorie.press("Escape");
  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege. Gibt es noch einen offenen, geht es dort weiter
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

test("Beleg prüfen: Der Hinweis „Vor dem Buchen“ bleibt bei Änderungen stehen (#1253)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "hinweis.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Druckhaus Elbe GmbH") }]);
  await expect(page.getByText("hinweis.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /hinweis\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const hinweis = page.locator("#beleg-form .banner").filter({ hasText: "Vor dem Buchen:" });
  await expect(hinweis).toContainText("Lieferant fehlt");
  await expect(hinweis).not.toContainText("Stand der letzten Speicherung");
  // Eine Änderung nimmt den Hinweis nicht weg; er sagt, dass er den letzten gespeicherten Stand meint
  await page.getByLabel("Rechnungsnummer").fill("DE-2026-17");
  await expect(hinweis).toContainText("Lieferant fehlt");
  await expect(hinweis).toContainText("Stand der letzten Speicherung.");
  // Nach dem Speichern gilt er wieder für den Beleg, wie er jetzt ist
  await page.getByLabel("Lieferant", { exact: true }).fill("Druckhaus Elbe GmbH");
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(hinweis).not.toContainText("Lieferant fehlt");
  await expect(hinweis).not.toContainText("Stand der letzten Speicherung");
  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege. Gibt es noch einen offenen, geht es dort weiter
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

test("Beleg prüfen: Ein Leistungsende vor dem Beginn setzt den Fokus aufs Feld in den Belegdaten (#1253)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "zeitraum-fehler.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Schreibwaren Rosengasse e. K.") }]);
  await expect(page.getByText("zeitraum-fehler.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /zeitraum-fehler\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  // Der Leistungszeitraum endet vor seinem Beginn: Speichern setzt den Fokus aufs Feld, „Steuer und Währung“ bleibt zu
  await page.getByLabel("Leistung von").fill(day(-5));
  await page.getByLabel("Leistung bis").fill(day(-20));
  await page.getByLabel("Rechnungsnummer").fill("RG-4711");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByLabel("Leistung bis")).toBeFocused();
  await expect(page.getByLabel("Leistung bis")).toHaveAccessibleDescription(/Ende der Leistung liegt vor dem Beginn/);

  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege. Gibt es noch einen offenen, geht es dort weiter
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

test("Beleg prüfen: Erwerb mit einer zu kurzen USt-IdNr. aus der EU legt das Feld offen (#1253)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "erwerb-kurz.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Papeterie Lyon SARL") }]);
  await expect(page.getByText("erwerb-kurz.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /erwerb-kurz\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const bereich = page.locator("details:has(> summary > #steuer-und-waehrung)");
  // „FR1234“ hat zu wenig Zeichen nach dem Länderkennzeichen (5 bis 12, packages/core/src/zm.ts): der Server lehnt sie ab
  await weitereAngabenOeffnen(page);
  await page.getByLabel(/^USt-IdNr\. des Lieferanten/).fill("FR1234");
  await bereich.locator(":scope > summary").click();
  await expect(bereich).toHaveJSProperty("open", false);
  await umsatzsteuerWaehlen(page, "ig_erwerb");
  await expect(bereich).toHaveJSProperty("open", true);
  await expect(page.getByLabel(/^USt-IdNr\. des Lieferanten/)).toBeVisible();

  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege. Gibt es noch einen offenen, geht es dort weiter
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

test("Beleg prüfen: Ein Fehler des Servers zu einem Feld in „Steuer und Währung“ klappt den Bereich auf (#1253)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "erwerb-server.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Papeterie Bordeaux SARL") }]);
  await expect(page.getByText("erwerb-server.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /erwerb-server\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const bereich = page.locator("details:has(> summary > #steuer-und-waehrung)");
  const ustId = page.getByLabel(/^USt-IdNr\. des Lieferanten/);
  // Gespeicherter Erwerb, dem nur eine gültige USt-IdNr. fehlt: „FR1234“ hat nach dem Länderkennzeichen zu wenig Zeichen
  await page.getByLabel("Lieferant", { exact: true }).fill("Papeterie Bordeaux SARL");
  await page.getByLabel("Belegdatum").fill(day(-5));
  await waehleKategorie(page.getByLabel("Kategorie"), "buero");
  await nettoEintragen(page, "100,00");
  await weitereAngabenOeffnen(page);
  await ustId.fill("FR1234");
  await umsatzsteuerWaehlen(page, "ig_erwerb");
  const gespeichert = page.waitForResponse((r) => r.url().includes("/_serverFn/") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  expect((await gespeichert).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();

  // Der Hinweis „Vor dem Buchen“ nennt die USt-IdNr.: Das Feld liegt offen
  await expect(page.locator("#beleg-form .banner").filter({ hasText: "Vor dem Buchen:" })).toContainText("FR1234");
  await expect(bereich).toHaveJSProperty("open", true);
  await expect(ustId).toBeVisible();

  // Zugeklappt lehnt der Server das Buchen ab: Seine Meldung klappt den Bereich wieder auf
  await bereich.locator(":scope > summary").click();
  await expect(bereich).toHaveJSProperty("open", false);
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await bestaetigen(page, "Buchen");
  await expect(page.locator("#beleg-form").getByText(/Noch nicht bereit: .*FR1234/)).toBeVisible();
  await expect(bereich).toHaveJSProperty("open", true);
  await expect(ustId).toBeVisible();

  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege. Gibt es noch einen offenen, geht es dort weiter
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

/**
 * Im Browser: wartet, bis jedes schon angestoßene toggle-Ereignis eines `<details>` gemeldet ist. Der Browser reiht es als
 * Aufgabe der Quelle „DOM manipulation“ ein (HTML-Standard, „queue a details toggle event task“); das einer Sonde, die erst
 * danach aufklappt, kommt aus derselben Quelle und damit nach allen früheren
 */
async function toggleAbwarten(): Promise<void> {
  const sonde = document.createElement("details");
  document.body.append(sonde);
  await new Promise((resolve) => {
    sonde.addEventListener("toggle", resolve, { once: true });
    sonde.open = true;
  });
  sonde.remove();
}

test("Beleg prüfen: Zuklappen und Wahl im selben Bild lassen „Steuer und Währung“ offen (#1253)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "gleichzeitig.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Papeterie Nantes SARL") }]);
  await expect(page.getByText("gleichzeitig.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /gleichzeitig\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const bereich = page.locator("details:has(> summary > #steuer-und-waehrung)");
  await weitereAngabenOeffnen(page);
  await page.getByLabel(/^USt-IdNr\. des Lieferanten/).fill("FR1234");
  // Das Ereignis des Aufklappens ist durch: der Zustand der Seite ist „offen“
  await page.evaluate(toggleAbwarten);
  // Der Browser meldet das Zuklappen erst mit einem späteren toggle-Ereignis: Wer im selben Bild den Erwerb wählt, braucht
  // das Feld offen. Jedes toggle-Ereignis des Bereichs hält fest, ob er danach offen ist. Die Liste der Umsatzsteuer ist
  // vorher offen, damit Zuklappen und Wahl im selben Bild geschehen
  await umsatzsteuerFeld(page).click();
  await page.evaluate(() => {
    const details = document.querySelector<HTMLDetailsElement>("details:has(> summary > #steuer-und-waehrung)")!;
    const offen: boolean[] = [];
    (window as unknown as { toggleOffen: boolean[] }).toggleOffen = offen;
    details.addEventListener("toggle", () => offen.push(details.open));
    const erwerb = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent?.startsWith("§ 1a, Erwerb aus der EU"))!;
    details.querySelector("summary")!.click();
    erwerb.click();
  });
  await page.evaluate(toggleAbwarten);
  // Kein Ereignis hat ihn zugeklappt, und er steht offen
  expect(await page.evaluate(() => (window as unknown as { toggleOffen: boolean[] }).toggleOffen)).not.toContain(false);
  await expect(bereich).toHaveJSProperty("open", true);
  // Mit der Tastatur: Enter klappt zu, Leertaste auf
  await bereich.locator(":scope > summary").focus();
  await page.keyboard.press("Enter");
  await expect(bereich).toHaveJSProperty("open", false);
  await page.keyboard.press("Space");
  await expect(bereich).toHaveJSProperty("open", true);

  // Der Beleg gehört nur diesem Test: die folgenden zählen die offenen Belege. Gibt es noch einen offenen, geht es dort weiter
  const belegUrl = page.url();
  await belegLoeschen(page);
  await expect(page).not.toHaveURL(belegUrl);
});

// Die vier Tests zu #1824 teilen sich einen Beleg und stehen am Ende: Der letzte bucht ihn, die Tests davor zählen offene Belege
test("Beleg prüfen: Eingaben direkt nach dem Speichern bleiben erhalten (#1824)", async ({ browser }) => {
  await go("/belege");
  await page
    .locator("input[type=file][multiple]")
    .setInputFiles([{ name: "sperre.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Papierhaus Sperre GmbH") }]);
  await expect(page.getByText("sperre.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /sperre\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await page.locator("#beleg-form").waitFor();
  const nummer = page.getByLabel("Rechnungsnummer");
  await page.getByLabel("Lieferant", { exact: true }).fill("Papierhaus Sperre GmbH");
  await nummer.fill("PS-0001");
  await eingabeNachAktion(page, {
    aktion: page.locator(".page-head").getByRole("button", { name: "Speichern" }),
    feld: nummer,
    text: "Gleich danach getippt",
    // Vor dem ersten Speichern heißt die Seite „Neuer Beleg“
    neuGeladen: page.getByRole("heading", { name: "Papierhaus Sperre GmbH", level: 1 }),
  });
});

test("Beleg prüfen: Kurz nacheinander gespeichert, baut sich das Formular jedes Mal neu auf (#1824)", async () => {
  // Der Beleg aus dem Test davor
  await kurzNacheinanderSpeichern({
    feld: page.getByLabel("Rechnungsnummer"),
    speichern: page.locator(".page-head").getByRole("button", { name: "Speichern" }),
    texte: ["PS-eins", "PS-zwei", "PS-drei"],
  });
});

test("Beleg prüfen: Speichern schlägt fehl, der Fokus steht danach wieder im Feld (#1824)", async () => {
  // Der Beleg aus den Tests davor; Enter speichert nur mit Änderungen, sonst ist „Speichern“ gesperrt
  const nummer = page.getByLabel("Rechnungsnummer");
  await nummer.fill("PS-Fehler");
  await fokusNachFehlschlag(page, nummer);
});

test("Beleg prüfen: Nach dem Buchen werden die Felder bis zum Neuaufbau nicht frei (#1824)", async () => {
  // Der Beleg aus den Tests davor; auf ihm bleiben, damit die Seite ihn neu lädt statt zum nächsten zu wechseln
  await page.getByLabel("Belegdatum").fill(day(-2));
  await waehleKategorie(page.getByLabel("Kategorie"), "buero");
  await nettoEintragen(page, "42,00");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  await gesperrtBisNeuGeladen(page, {
    aktion: page.getByRole("dialog").getByRole("button", { name: "Buchen", exact: true }),
    feld: page.getByLabel("Rechnungsnummer"),
    neuGeladen: page.getByText(/Gebucht .*festgeschrieben/),
  });
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/belege"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
