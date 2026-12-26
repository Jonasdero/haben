import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Locator, type Page } from "@playwright/test";
import { footerAction } from "./pick-option.ts";
import { day, USER, vorschauAnheften } from "./daten.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { aufgeklappt, ganzNachUnten, gehe, warteAufHydrierung, warteAufSeite } from "./warten.ts";

/**
 * Was die Durchläufe app.spec.ts, rechnungen.spec.ts und belege-steuern.spec.ts gemeinsam brauchen (e2e/durchlaeufe.ts):
 * jeder fängt mit einer leeren Datenbank an und richtet sich dasselbe Unternehmen ein.
 */

/** Formular-Dialoge setzen den Rand selbst (FormDialog, DESIGN.md): Felder und Knöpfe halten links und rechts mindestens 16 px Abstand */
export async function randImDialog(dialog: Locator, elemente: Locator[]): Promise<void> {
  const rahmen = (await dialog.boundingBox())!;
  for (const element of elemente) {
    const box = (await element.boundingBox())!;
    expect(box.x - rahmen.x, "Abstand links").toBeGreaterThanOrEqual(16);
    expect(rahmen.x + rahmen.width - (box.x + box.width), "Abstand rechts").toBeGreaterThanOrEqual(16);
  }
}

/** Wie HABEN_SETUP_CODE in playwright.config.ts */
export const SETUP_CODE = "e2e-einrichtungscode";

/** Datum im DKB-Format: 14.09.26 */
export const dkb = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}`;

export type Kontakt = { name: string; street: string; zip: string; city: string; phone?: string };

export const CUSTOMERS: Kontakt[] = [
  { name: "Nordwerk Software GmbH", street: "Hafenstraße 5", zip: "20457", city: "Hamburg", phone: "+49 40 123456-0" },
  { name: "Alpenblick Media AG", street: "Sonnenstraße 12", zip: "80331", city: "München" },
  { name: "Rheinpixel GmbH", street: "Mediapark 8", zip: "50670", city: "Köln" },
];

export type Rechnung = { customer: string; date: string; lines: [string, string, string][]; gross: string };

export const INVOICES: Rechnung[] = [
  { customer: "Nordwerk Software GmbH · Hamburg", date: day(-40), lines: [["Softwareentwicklung", "96", "95,00"]], gross: "10.852,80" },
  {
    customer: "Alpenblick Media AG · München",
    date: day(-30),
    lines: [
      ["Beratung Architektur", "3", "960,00"],
      ["Workshop-Unterlagen", "1", "250,00"],
    ],
    gross: "3.724,70",
  },
  { customer: "Rheinpixel GmbH · Köln", date: day(-12), lines: [["Wartung und Support", "1", "1.450,00"]], gross: "1.725,50" },
];

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/**
 * Die eine Seite, mit der ein Durchlauf nacheinander arbeitet, und die Fehler, die der Browser dabei meldet. Ein eigener
 * Kontext statt browser.newPage(), sonst lehnt axe die Seite ab. `storageState`: die Sitzung aus einem Abzug (e2e/abzug.ts).
 */
export async function durchlaufSeite(browser: Browser, storageState?: string): Promise<{ page: Page; pageErrors: string[] }> {
  const context = await browser.newContext(storageState ? { storageState } : {});
  await vorschauAnheften(context);
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  // Ungültige SVG-Werte (etwa NaN in einem Diagramm) meldet der Browser nur in der Konsole, nicht als Seitenfehler
  page.on("console", (message) => {
    if (message.type() === "error" && /NaN/.test(message.text())) pageErrors.push(`${page.url()}: ${message.text()}`);
  });
  return { page, pageErrors };
}

/**
 * Nach dem Konto die Fragen zur Einrichtung (#266) mit „Später“ überspringen und zu den Firmendaten wie vorher; die
 * Fragen selbst prüft einrichtung.spec.ts
 */
export async function fragenUeberspringen(page: Page): Promise<void> {
  await page.waitForURL("**/einrichtung");
  // Die Adresse wechselt vor dem Inhalt, und das Passkey-Angebot davor hat auch einen Link „Später“
  await expect(page.getByRole("group", { name: "Wie bist du selbständig?" })).toBeVisible();
  await page.getByRole("link", { name: "Später" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await gehe(page, "/einstellungen");
}

/** Konto anlegen und die Firmendaten speichern; danach steht der Durchlauf in den Einstellungen */
export async function einrichten(page: Page, kleinunternehmer = false): Promise<void> {
  await gehe(page, "/");
  await expect(page).toHaveURL(/\/setup/);
  await page.getByLabel("Einrichtungscode").fill(SETUP_CODE);
  await page.getByLabel("Name").fill(USER.name);
  await page.getByLabel("E-Mail").fill(USER.email);
  await page.getByLabel(/Passwort/).fill(USER.password);
  await page.getByRole("button", { name: "Konto anlegen" }).click();
  await page.getByRole("link", { name: "Später" }).click();
  await fragenUeberspringen(page);

  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Name", { exact: true }).fill("Mustermann IT · Max Mustermann");
  await firma.getByLabel("E-Mail", { exact: true }).fill("rechnung@mustermann.example");
  await firma.getByRole("region", { name: "Anschrift", exact: true }).getByLabel("Straße und Hausnummer").fill("Musterstraße 12");
  await firma.getByRole("region", { name: "Anschrift", exact: true }).getByLabel("PLZ").fill("93047");
  await firma.getByRole("region", { name: "Anschrift", exact: true }).getByLabel("Ort").fill("Regensburg");
  await firma.getByLabel("Bundesland").selectOption("BY");
  await firma.getByLabel(/^Steuernummer/).fill("198/113/10010");
  await firma.getByLabel("IBAN").fill("DE89370400440532013000");
  if (kleinunternehmer) await firma.getByLabel("Kleinunternehmer nach § 19 UStG").check();
  await firma.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
}

export async function kontaktAnlegen(page: Page, kontakt: Kontakt): Promise<void> {
  await gehe(page, "/kontakte/neu");
  await page.getByLabel("Name oder Firma").fill(kontakt.name);
  await page.getByLabel("Straße und Hausnummer").fill(kontakt.street);
  await page.getByLabel("PLZ").fill(kontakt.zip);
  await page.getByLabel("Ort").fill(kontakt.city);
  if (kontakt.phone) {
    await page.getByRole("button", { name: "Telefonnummer hinzufügen" }).click();
    await page.getByLabel("Telefonnummer 1", { exact: true }).fill(kontakt.phone);
  }
  await page.getByRole("button", { name: "Kontakt anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Versionen" })).toBeVisible();
  if (kontakt.phone) await expect(page.getByLabel("Telefonnummer 1", { exact: true })).toHaveValue(kontakt.phone);
}

/** Die Trefferliste eines Suchfelds (Combobox.tsx) */
export const trefferliste = (page: Page) => page.getByRole("listbox", { name: "Treffer" });

/**
 * Text in ein Suchfeld (Combobox.tsx) tippen wie `fill`. Am Handy öffnet das Feld ein Blatt (OptionSheet) und bleibt
 * selbst ohne Tastatur; getippt wird dann ins Suchfeld oben im Blatt.
 */
export async function searchCombobox(field: Locator, text: string): Promise<void> {
  if ((await field.getAttribute("aria-haspopup")) !== "dialog") return field.fill(text);
  if ((await field.getAttribute("aria-expanded")) !== "true") await field.click();
  // Das offene Blatt heißt wie das Feld; über `field` fände getByLabel jetzt beide, darum das eine offene Blatt
  await field.page().locator("dialog.option-sheet[open]").getByRole("combobox").fill(text);
}

/**
 * Freien Text in ein Suchfeld mit `freeText` schreiben (etwa die Beschreibung einer Position) wie `fill`; am Handy im Blatt,
 * das danach mit Esc schließt und den Text stehen lässt
 */
export async function enterFreeText(field: Locator, text: string): Promise<void> {
  const inSheet = (await field.getAttribute("aria-haspopup")) === "dialog";
  await searchCombobox(field, text);
  if (inSheet) {
    await field.page().keyboard.press("Escape");
    await expect(field.page().locator("dialog.option-sheet[open]")).toHaveCount(0);
  }
  await expect(field).toHaveValue(text);
}

/** Kunden im Editor über die Suche wählen, Text wie im Feld: „Name · Ort“; ohne Text den ersten von A bis Z */
export async function kundeWaehlen(page: Page, kunde?: string): Promise<void> {
  const feld = page.getByRole("combobox", { name: "Kunde", exact: true });
  if (kunde === undefined) {
    await feld.click();
    // Unter „Zuletzt verwendet“ steht die ganze Liste unter eigener Überschrift; ohne zuletzt verwendete ohne Überschrift
    await expect(trefferliste(page).getByRole("option").first()).toBeVisible();
    const all = trefferliste(page).getByRole("group", { name: "Alle Kunden, A bis Z" });
    await ((await all.count()) > 0 ? all : trefferliste(page)).getByRole("option").first().click();
    return;
  }
  await searchCombobox(feld, kunde.split(" · ")[0]!);
  await trefferliste(page).getByRole("option").first().click();
  await expect(feld).toHaveValue(kunde);
}

/** Land der Anschrift wählen (#914): den Code tippen, der genau passende Treffer steht vorn */
export async function landWaehlen(page: Page, code: string): Promise<void> {
  await searchCombobox(page.getByRole("combobox", { name: "Land", exact: true }), code);
  await trefferliste(page).getByRole("option").first().click();
  await expect(page.locator('input[name="land"]')).toHaveValue(code);
}

/** Dialog für einen neuen Kunden über die Aktion in der Fußzeile der Liste öffnen */
export async function neuenKontaktOeffnen(page: Page): Promise<void> {
  await page.getByRole("combobox", { name: "Kunde", exact: true }).click();
  await footerAction(page, "Neuen Kunden anlegen").click();
}

/** Das eine Feld „Lieferant“ für Name und Kontakt, am Beleg wie im Dauerbeleg (#1253, #355) */
const lieferantFeld = (page: Page) => page.getByRole("combobox", { name: "Lieferant", exact: true });

/** Lieferanten am Beleg oder im Dauerbeleg über die Suche wählen; name wie in der Liste, auch „Name · USt-IdNr.“ */
export async function lieferantWaehlen(page: Page, name: string): Promise<void> {
  const feld = lieferantFeld(page);
  const gesucht = name.split(" · ")[0]!;
  await searchCombobox(feld, gesucht);
  await trefferliste(page).getByRole("option").filter({ hasText: gesucht }).first().click();
  await expect(feld).toHaveValue(new RegExp(`^${gesucht.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
}

/**
 * Dialog für einen neuen Lieferanten über die Aktion in der Fußzeile der Liste öffnen; mit text als getipptem Namen. Ohne
 * text bleibt stehen, was im Feld steht: am Beleg der Name („„Name“ als neuen Lieferanten anlegen“), sonst „Neuen Lieferanten anlegen“.
 */
export async function neuenLieferantenOeffnen(page: Page, text?: string): Promise<void> {
  const feld = lieferantFeld(page);
  if (text === undefined) await feld.click();
  else await searchCombobox(feld, text);
  await footerAction(page, text === undefined ? /neuen Lieferanten anlegen/i : `„${text}“ als neuen Lieferanten anlegen`).click();
}

/**
 * Klappt „Steuer und Währung“ am Beleg (USt-IdNr., Währung, Vorsteueranteil; ein Abschnitt im Accordion unter den
 * Positionen) oder „Weitere Angaben“ am Kontakt (DATEV-Konten, Zahlungsziel, Skonto, …) auf, wenn sie zu sind
 */
export async function weitereAngabenOeffnen(page: Page): Promise<void> {
  const bereich = page.locator("details.weitere-angaben, details:has(> summary > #steuer-und-waehrung)");
  // Nur die eigene Überschrift: Darin steht etwa „Abweichend je Steuersatz“ mit eigenem <summary>
  if (!(await bereich.evaluate((el) => (el as HTMLDetailsElement).open))) await bereich.locator(":scope > summary").click();
  await aufgeklappt(bereich);
}

/** Klappt „Fristen und Zeitraum ändern“ auf der Voranmeldung (Voranmeldungszeitraum, Dauerfristverlängerung) auf, wenn sie zu sind */
export async function fristenOeffnen(page: Page): Promise<void> {
  // Erst nach der Hydration klicken, sonst klappt React den Bereich danach wieder zu
  await warteAufHydrierung(page);
  const bereich = page.locator('section[aria-labelledby="ust-fristen"] > details');
  // Nur die eigene Zeile: Die Dauerfristverlängerung darin hat ohne ERiC ihr eigenes „Über ERiC senden“ (#2114)
  if (!(await bereich.evaluate((el) => (el as HTMLDetailsElement).open))) await bereich.locator(":scope > summary").click();
  await aufgeklappt(bereich);
}

/** Klappt auf der Seite Fristen alle Serien und gekürzten Abschnitte der offenen Fristen auf, damit jede Frist eine eigene Zeile hat */
export async function alleFristenZeigen(page: Page): Promise<void> {
  await warteAufHydrierung(page);
  // Erst „n weitere“, dahinter können Serien stehen; jeder Klick nimmt den Knopf aus der Auswahl
  for (const art of [".trimmed-more", ".fristen-serie"]) {
    const zu = page.locator(`.fristen-card ${art}[aria-expanded="false"]`);
    for (let n = await zu.count(); n > 0; n--) {
      await zu.first().click();
      await expect(zu).toHaveCount(n - 1);
    }
  }
}

/** Über die Schnellsuche (Strg+K) zum Treffer, ohne Neuladen: der Wechsel zwischen zwei Einträgen derselben Art, ohne dass der Browser die Seite neu lädt */
export async function ueberSchnellsuche(page: Page, suche: string, treffer: RegExp): Promise<void> {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Befehlspalette" });
  await palette.getByRole("combobox").fill(suche);
  await palette.getByRole("option", { name: treffer }).click();
  await expect(palette).toBeHidden();
}

/** Artikel aus der Trefferliste einer Position übernehmen */
export async function artikelInPosition(page: Page, position: number, bezeichnung: string): Promise<void> {
  await bezeichnungFeld(page, position).fill(bezeichnung);
  await trefferliste(page).getByRole("option", { name: bezeichnung }).first().click();
}

/** Artikel über „Aus dem Katalog einfügen“ als Position einfügen */
export async function artikelEinfuegen(page: Page, bezeichnung: string): Promise<void> {
  await page.getByLabel("Aus dem Artikelkatalog einfügen").fill(bezeichnung);
  await trefferliste(page).getByRole("option", { name: bezeichnung }).first().click();
}

export async function rechnungFestschreiben(page: Page, rechnung: Rechnung): Promise<void> {
  await gehe(page, "/rechnungen/neu");
  await kundeWaehlen(page, rechnung.customer);
  await page.getByLabel("Rechnungsdatum").fill(rechnung.date);
  for (const [i, [description, quantity, price]] of rechnung.lines.entries()) {
    if (i > 0) await page.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
    await enterFreeText(bezeichnungFeld(page, i + 1), description);
    await page.getByLabel(`Menge Position ${i + 1}`).fill(quantity);
    await page.getByLabel(new RegExp(`Einzelpreis (?:netto |brutto )?Position ${i + 1}`)).fill(price);
  }
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByRole("button", { name: "Festschreiben" }).click();
  await bestaetigen(page, "Festschreiben");
  await expect(page.getByText(/Festgeschrieben/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`${rechnung.gross} €`).first()).toBeVisible();
}

/** Unter Verbindungen einen Punkt im Menü „Konten hinzufügen“ wählen. */
export async function kontoVerbinden(page: Page, punkt: string): Promise<void> {
  const adresse = new URL(page.url());
  if (adresse.pathname !== "/einstellungen" || adresse.searchParams.get("bereich") !== "bank") await gehe(page, "/einstellungen?bereich=bank");
  const name = "Konten hinzufügen";
  await page.getByRole("button", { name }).click();
  await page.getByRole("menu", { name }).getByRole("menuitem", { name: punkt }).click();
}

/** Verbindungen: „Bank hinzufügen“ und im Dialog „Wie verbinden?“ einen Weg, etwa „FinTS (PIN/TAN)“ */
export async function bankVerbinden(page: Page, weg: string): Promise<void> {
  await kontoVerbinden(page, "Bank hinzufügen");
  const dialog = page.getByRole("dialog", { name: "Wie verbinden?" });
  await dialog.getByRole("radio", { name: weg }).check();
  await dialog.getByRole("button", { name: "Weiter" }).click();
  await expect(dialog).toHaveCount(0);
}

/** Im Dialog des Umzugs (Einstellungen › Import) zu einem Schritt wechseln; er zeigt immer nur einen */
export async function umzugSchritt(page: Page, titel: string): Promise<void> {
  await page.getByRole("navigation", { name: "Schritte des Umzugs" }).getByRole("button", { name: titel, exact: true }).click();
}

export async function bestaetigen(page: Page, aktion: string): Promise<void> {
  await page.getByRole("dialog").getByRole("button", { name: aktion, exact: true }).click();
}

/**
 * Einen Punkt im Menü `⋯` der Belegansicht wählen: im Seitenkopf, am Handy in der Leiste unten (#1975). Dort stehen
 * Original, Duplizieren, neu Auslesen und Löschen
 */
export async function belegMenue(page: Page, punkt: string): Promise<void> {
  await warteAufHydrierung(page);
  await page.locator(".page-head, .action-bar").getByRole("button", { name: "Weitere Aktionen" }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: punkt, exact: true }).click();
}

/** Einen Punkt im Menü `⋯` des Rechnungs- und Angebotseditors wählen: im Kopf, am Handy in der Leiste unten (DESIGN.md, Seitenkopf) */
export async function editorMenue(page: Page, punkt: string): Promise<void> {
  await page.locator(".page-head, .action-bar").getByRole("button", { name: "Weitere Aktionen" }).filter({ visible: true }).click();
  await page.getByRole("menuitem", { name: punkt, exact: true }).click();
}

/** Den offenen Beleg über `⋯` löschen und bestätigen */
export async function belegLoeschen(page: Page): Promise<void> {
  await belegMenue(page, "Löschen");
  await bestaetigen(page, "Beleg löschen");
}

/** Die Zeilen über den Folgen im offenen ConfirmDialog, in dieser Reihenfolge (weitere dürfen dazwischen stehen) */
export async function faktenZeigen(page: Page, ...zeilen: string[]): Promise<void> {
  await expect(page.getByRole("dialog").locator("dt")).toContainText(zeilen);
}

/** Die Breiten aus barrierefreiheit.spec.ts (Desktop, Handy mit 320 px nach WCAG 1.4.10) und seiten.spec.ts (390 px) */
const DESKTOP = { width: 1440, height: 900 };
const HANDY_AXE = { width: 320, height: 720 };
const HANDY_BREITE = { width: 390, height: 844 };
/** Die Farben außer Wald hell, als „Farbe“ oder „Farbe:dunkel“ wie in barrierefreiheit.spec.ts */
const THEMES = ["ozean", "pflaume", "graphit", "wald:dunkel", "ozean:dunkel", "pflaume:dunkel", "graphit:dunkel"];

export async function axeVerstoesse(page: Page, rules?: string[], bereich?: string): Promise<string[]> {
  const builder = new AxeBuilder({ page }).withTags(WCAG);
  if (rules) builder.withRules(rules);
  if (bereich) builder.include(bereich);
  const { violations } = await builder.analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${v.help} → ${n.target.join(" ")}`));
}

/**
 * Prüft Seiten mit den Daten eines Durchlaufs wie barrierefreiheit.spec.ts und seiten.spec.ts: WCAG 2.2 AA am Desktop
 * und am Handy, auf dem Handy kein waagrechtes Scrollen. Die beiden sehen nur den Grundbestand, also leere
 * Listen für alles, was die übrigen Durchläufe anlegen. `unten` prüft jede Ansicht ganz unten gerollt: Auf langen Seiten
 * stellt der Router nach dem Neuladen sonst die alte Lage wieder her, und was dann halb unter dem Seitenkopf oder der
 * Aktionsleiste am Handy liegt, meldet axe als zu kleines Ziel (target-size), je nach Lage ein anderes.
 */
export async function ohneAxeVerstoesse(page: Page, paths: string[], { unten = false }: { unten?: boolean } = {}): Promise<void> {
  for (const path of paths) {
    await page.setViewportSize(DESKTOP);
    await gehe(page, path);
    if (unten) await ganzNachUnten(page);
    expect.soft(await axeVerstoesse(page), `Desktop ${path}`).toEqual([]);
    await page.setViewportSize(HANDY_AXE);
    if (unten) await ganzNachUnten(page);
    expect.soft(await axeVerstoesse(page), `Handy ${path}`).toEqual([]);
    await page.setViewportSize(HANDY_BREITE);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(overflow, `${path} ist nicht breiter als das Handy`).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize(DESKTOP);
}

/** Farbkontraste in den übrigen Themes wie die THEME_PAGES in barrierefreiheit.spec.ts, für Seiten, deren Daten hier entstehen */
export async function kontrasteInThemes(page: Page, paths: string[]): Promise<void> {
  for (const theme of THEMES) {
    await page.evaluate((t) => {
      const [farbe, modus = "hell"] = t.split(":");
      localStorage.setItem("haben-theme", farbe!);
      localStorage.setItem("haben-modus", modus);
    }, theme);
    for (const path of paths) {
      await gehe(page, path);
      expect.soft(await axeVerstoesse(page, ["color-contrast", "link-in-text-block"]), `${theme} ${path}`).toEqual([]);
    }
  }
  await page.evaluate(() => {
    localStorage.removeItem("haben-theme");
    localStorage.removeItem("haben-modus");
  });
}

/**
 * Einrichtung eines Zahlungsdienstleisters bis zum Schritt „Konto“ (#2008): „Zahlungsdienstleister hinzufügen“, den
 * Anbieter in der Combobox suchen und übernehmen — die Wahl führt direkt hin — und, wo es mehrere Wege gibt, „Mit
 * Exportdatei“. Gibt das Formular des Schritts zurück.
 */
export async function zahlungsdienstleisterKontoSchritt(page: Page, anbieter: string): Promise<Locator> {
  await kontoVerbinden(page, "Zahlungsdienstleister hinzufügen");
  const dialog = page.getByRole("dialog", { name: "Zahlungsdienstleister hinzufügen" });
  const wahl = dialog.getByRole("combobox", { name: "Anbieter" });
  await wahl.fill(anbieter);
  await wahl.press("Enter");
  const weg = page.getByRole("form", { name: "Weg" });
  const konto = page.getByRole("form", { name: "Konto" });
  await expect(weg.or(konto)).toBeVisible();
  if (await weg.isVisible()) {
    await weg.getByLabel("Mit Exportdatei").check();
    await weg.getByRole("button", { name: "Weiter" }).click();
  }
  await expect(konto).toBeVisible();
  return konto;
}

/**
 * Konto eines Zahlungsdienstleisters ohne Datei anlegen (#2008), mit Marktplatz bei Amazon; endet auf der Bankseite mit
 * dem neuen Konto
 */
export async function zahlungsdienstleisterKonto(page: Page, p: { anbieter: string; name: string; marktplatz?: string }): Promise<void> {
  const konto = await zahlungsdienstleisterKontoSchritt(page, p.anbieter);
  if (p.marktplatz) await konto.getByLabel("Marktplatz").selectOption(p.marktplatz);
  await konto.getByLabel("Name", { exact: true }).fill(p.name);
  await konto.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: "Nur Konto anlegen, Datei später" }).click();
  await expect(page.getByText(`Konto „${p.name}“ angelegt.`)).toBeVisible();
  await page.getByRole("link", { name: "Zum Konto" }).click();
  await page.waitForURL(/\/bank\?konto=/);
}
