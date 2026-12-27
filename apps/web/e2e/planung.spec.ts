import { expect, type Locator, type Page, type Route, test } from "@playwright/test";
import { currentDay, SESSION, YEAR } from "./daten.ts";
import { axeVerstoesse } from "./einrichtung.ts";
import { HANDY } from "./kopfzeile.ts";
import { pickOption } from "./pick-option.ts";
import { bilder, gehe, mitServerAufrufen, serverAufrufe } from "./warten.ts";

/*
 * Auswertungen › Planung (#1611): aus dem Vorschlag einen Plan für das nächste Jahr anlegen, ansehen, am Handy lesen und wieder
 * löschen. Andere Dateien buchen und legen nebenher Vorlagen an, deshalb stehen hier nur Beträge des Dauerbelegs Miete und einer
 * eigenen Buchung, die danach storniert ist; gerechnet wird in packages/core/src/bwa-plan*.test.ts und auswertungen/plan-*.test.ts.
 */

test.use({ storageState: SESSION });
test.describe.configure({ mode: "serial" });

const JAHR = YEAR + 1;
const plan = (page: Page, titel: "Plan" | "Vorschlag") => page.getByRole("table", { name: `${titel} ${JAHR}` });

async function loeschen(page: Page) {
  await page.getByRole("button", { name: "Plan löschen" }).click();
  const frage = page.getByRole("dialog", { name: `Plan ${JAHR} löschen?` });
  await mitServerAufrufen(page, () => frage.getByRole("button", { name: "Plan löschen" }).click());
}

test("Planung: Vorschlag ansehen, anlegen, nach dem Neuladen da, löschen", async ({ page }) => {
  await gehe(page, "/auswertungen");
  await page.locator(".page-head").getByRole("link", { name: "Planung" }).click();
  await expect(page).toHaveURL(new RegExp(`/auswertungen/planung\\?jahr=${YEAR}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Planung ${YEAR}`);

  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  await plan(page, "Vorschlag").getByRole("link", { name: "Raumkosten" }).click();
  const details = page.getByRole("region", { name: `Raumkosten · ${JAHR}` });
  // 500 € netto im Monat aus dem Grundbestand: Der Regler ändert daran nichts
  const miete = details.getByRole("row", { name: /Büromiete Hafenstraße/ });
  await expect(miete).toContainText("6.000,00 €");
  await page.getByLabel("Veränderung in %").fill("10");
  await mitServerAufrufen(page, () => page.getByLabel("Veränderung in %").press("Enter"));
  await expect(page).toHaveURL(/regler=1000/);
  await expect(miete).toContainText("6.000,00 €");

  await mitServerAufrufen(page, () => pickOption(page.getByRole("combobox", { name: "Verteilung auf die Monate", exact: true }), "Gleichmäßig"));
  await expect(page).toHaveURL(/verteilung=gleichmaessig/);

  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Plan anlegen" }).click());
  await expect(page.getByRole("status").filter({ hasText: `Plan ${JAHR} angelegt.` })).toBeFocused();
  try {
    await expect(page.getByText(/^Angelegt aus Buchungen vom .*, Veränderung 10 %, gleichmäßig verteilt\./)).toBeVisible();
    await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
    await expect(page.getByRole("button", { name: "Plan anlegen" })).toHaveCount(0);
    await expect(plan(page, "Plan").getByRole("rowheader", { name: /Raumkosten/ })).toContainText("Dauerbelege");
  } finally {
    await loeschen(page);
  }
  await expect(page.getByRole("status").filter({ hasText: `Plan ${JAHR} gelöscht.` })).toBeFocused();
  await expect(page.getByRole("button", { name: "Plan anlegen" })).toBeVisible();
});

/** Kursverlust und -gewinn im letzten vollen Monat, für den Plan betriebsfremd; zusammen null, damit kein Ergebnis in anderen Dateien davon abhängt */
async function betriebsfremdesBuchen(page: Page, text: string, aufwand: string) {
  const [jahr, monat] = currentDay().split("-").map(Number) as [number, number];
  await gehe(page, "/buchungen/neu");
  const form = page.getByRole("form", { name: "Manuelle Buchung" });
  await form.getByLabel("Datum").fill(new Date(Date.UTC(jahr, monat - 2, 15)).toISOString().slice(0, 10));
  await form.getByLabel("Buchungstext").fill(text);
  await form.getByLabel("Konto Zeile 1").fill(aufwand);
  await form.getByLabel("Soll Zeile 1").fill("120,00");
  await form.getByLabel("Konto Zeile 2").fill("2660");
  await form.getByLabel("Haben Zeile 2").fill("120,00");
  await form.getByRole("button", { name: "Buchen" }).click();
  await expect(page.getByRole("row", { name: new RegExp(text) })).toBeVisible();
  return page.url();
}

/** Führt `arbeit` mit zwei Posten unter „Nicht eingeplant“ aus („Sonstiger neutraler Aufwand“ und „… Ertrag“) und storniert die Buchung danach */
async function mitBetriebsfremdem(page: Page, wofuer: string, arbeit: () => Promise<void>, aufwand = "2150") {
  // Je Test ein eigener Text: Gebuchtes und Storniertes der anderen steht im selben Journal
  const text = `Kursdifferenz für die Planung, ${wofuer}`;
  const buchung = await betriebsfremdesBuchen(page, text, aufwand);
  try {
    await arbeit();
  } finally {
    await gehe(page, buchung);
    await page
      .getByRole("row", { name: new RegExp(text) })
      .getByRole("button", { name: "Buchungszeilen anzeigen" })
      .click();
    await page.getByRole("button", { name: `${text} stornieren` }).click();
    await mitServerAufrufen(page, () => page.getByRole("dialog").getByRole("button", { name: "Stornieren" }).click());
  }
}

test("Planung: Einmaliges übernehmen und wieder ausnehmen, im Vorschlag über das Neuladen hinweg und am gespeicherten Plan", async ({ page }) => {
  const nichtEingeplant = page.getByRole("table", { name: "Nicht eingeplant" });
  const posten = nichtEingeplant.getByRole("row", { name: /^Sonstiger neutraler Aufwand/ });
  const uebernehmen = page.getByRole("button", { name: "Sonstiger neutraler Aufwand übernehmen" });
  const nichtEinplanen = page.getByRole("button", { name: "Sonstiger neutraler Aufwand nicht einplanen" });
  const meldung = (text: string) => page.getByRole("status").filter({ hasText: text });
  const zeile = (titel: "Plan" | "Vorschlag") => plan(page, titel).getByRole("row", { name: /^Zinsen und sonstige Aufwendungen/ });
  await mitBetriebsfremdem(page, "Übernehmen", async () => {
    await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=sonstigeAufwendungen`);
    await expect(posten).toContainText("Betriebs- oder periodenfremd");
    await expect(posten).toContainText("120,00 €");
    await expect(zeile("Vorschlag")).toHaveCount(0);

    await uebernehmen.click();
    await expect(meldung("zählt im Vorschlag jetzt mit.")).toBeVisible();
    await page.reload();
    await expect(zeile("Vorschlag")).toContainText("120,00 €");
    await expect(uebernehmen).toHaveCount(0);

    // Am Handy steht der Knopf ganz in der Karte, nicht hinter dem Rand der Tabelle
    const desktop = page.viewportSize()!;
    await page.setViewportSize(HANDY);
    const breite = async (el: Locator) => (await el.boundingBox())!.width;
    const details = page.getByRole("region", { name: `Zinsen und sonstige Aufwendungen · ${JAHR}` });
    const [zeileBreit, karteBreit] = [await breite(details.getByRole("row").filter({ has: nichtEinplanen })), await breite(details.getByRole("heading"))];
    await page.setViewportSize(desktop);
    expect(zeileBreit).toBeCloseTo(karteBreit, 0);

    await nichtEinplanen.click();
    await expect(meldung("zählt im Vorschlag nicht mehr.")).toBeVisible();
    await expect(posten).toBeVisible();
    await expect(page).not.toHaveURL(/uebernommen=/);

    // Nur die Adresse ändert sich, der Server rechnet nicht neu
    await uebernehmen.click();
    await expect(zeile("Vorschlag")).toBeVisible();
    await mitServerAufrufen(page, () => page.getByRole("button", { name: "Plan anlegen" }).click());
    await expect(meldung(`Plan ${JAHR} angelegt.`)).toBeFocused();
    try {
      await expect(zeile("Plan")).toContainText("120,00 €");
      // Der Knopf steht am Ende der Zeile, hinter dem Betrag
      await expect(page.getByRole("table", { name: "Woraus Zinsen und sonstige Aufwendungen besteht" }).locator("tbody td").last()).toContainText(
        "Nicht einplanen",
      );
      await mitServerAufrufen(page, () => nichtEinplanen.click());
      await expect(meldung("zählt im Plan nicht mehr.")).toBeVisible();
      await page.reload();
      await expect(posten).toContainText("Von Hand ausgenommen");
      await expect(zeile("Plan")).toHaveCount(0);
      await mitServerAufrufen(page, () => uebernehmen.click());
      await expect(meldung("zählt im Plan jetzt mit.")).toBeVisible();
      await expect(zeile("Plan")).toContainText("120,00 €");
    } finally {
      await loeschen(page);
    }
  });
});

const AUFWAND = "Sonstiger neutraler Aufwand";
const karte = (page: Page, titel: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: titel, exact: true }) });

/** Klickt „Übernehmen“ am Aufwand: Der Fokus geht auf den Knopf daneben, und die Meldung oben holt die Seite nicht zu sich */
async function uebernehmenUndWeiter(page: Page, text: string) {
  const knoepfe = karte(page, "Nicht eingeplant").getByRole("button");
  const namen = await knoepfe.evaluateAll((alle) => alle.map((k) => k.getAttribute("aria-label")!));
  const stelle = namen.indexOf(`${AUFWAND} übernehmen`);
  await knoepfe.nth(stelle).click();
  await expect(page.getByRole("button", { name: namen[stelle + 1] ?? namen[stelle - 1]!, exact: true })).toBeFocused();
  await meldungAusserSicht(page, text);
}

async function meldungAusserSicht(page: Page, text: string) {
  const meldung = page.getByRole("status").filter({ hasText: text });
  await expect(meldung).toHaveCount(1);
  await expect(meldung).not.toBeInViewport();
}

/** Klickt den einzigen „Nicht einplanen“: Seine Karte geht mit, der Fokus geht auf die Überschrift der Tabelle */
async function ausnehmenUndWeiter(page: Page, titel: string, text: string) {
  await page.getByRole("button", { name: `${AUFWAND} nicht einplanen` }).click();
  await expect(page.getByRole("heading", { name: `${titel} ${JAHR}`, exact: true })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: text })).toHaveCount(1);
}

/** Hält jedes Speichern an, bis man das Ergebnis aufruft */
async function haltePost(page: Page) {
  const tor = Promise.withResolvers<void>();
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() === "POST") await tor.promise;
    await route.continue();
  });
  return async () => tor.resolve();
}

test("Planung: Nach „Übernehmen“ und „Nicht einplanen“ geht es an derselben Stelle weiter", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  await mitBetriebsfremdem(page, "Reihenfolge", async () => {
    await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=sonstigeAufwendungen`);
    await uebernehmenUndWeiter(page, `${AUFWAND} zählt im Vorschlag jetzt mit.`);
    await ausnehmenUndWeiter(page, "Vorschlag", `${AUFWAND} zählt im Vorschlag nicht mehr.`);
    await mitServerAufrufen(page, () => page.getByRole("button", { name: "Plan anlegen" }).click());
    try {
      await uebernehmenUndWeiter(page, `${AUFWAND} zählt im Plan jetzt mit.`);
      // Wer inzwischen woanders ist, bleibt dort
      const weiter = await haltePost(page);
      await page.getByRole("button", { name: `${AUFWAND} nicht einplanen` }).click();
      const bwa = page.locator(".page-head").getByRole("link", { name: "BWA" });
      await bwa.focus();
      await mitServerAufrufen(page, weiter);
      await expect(page.getByRole("button", { name: `${AUFWAND} übernehmen` })).toBeEnabled();
      await expect(bwa).toBeFocused();
      await mitServerAufrufen(page, () => page.getByRole("button", { name: `${AUFWAND} übernehmen` }).click());
      await ausnehmenUndWeiter(page, "Plan", `${AUFWAND} zählt im Plan nicht mehr.`);
    } finally {
      await loeschen(page);
    }
  });
});

test("Planung: Bleibt nach „Nicht einplanen“ nur, was feststeht, geht der Fokus auf die Überschrift der Karte", async ({ page }) => {
  const mitZinsen = async () => {
    await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=sonstigeAufwendungen`);
    await page.getByRole("button", { name: `${AUFWAND} übernehmen` }).click();
    await page.getByRole("button", { name: `${AUFWAND} nicht einplanen` }).click();
    await expect(page.getByRole("heading", { name: `Zinsen und sonstige Aufwendungen · ${JAHR}` })).toBeFocused();
  };
  // Zinsen (2110) zählen im Plan und lassen sich nicht einzeln ausnehmen
  await mitBetriebsfremdem(page, "Karte", () => mitBetriebsfremdem(page, "Zinsen", mitZinsen, "2110"));
});

/** Löst `knopf` mit der Tastatur aus, während der Server nichts annimmt: Der Fehler steht da, der Fokus ist wieder am Knopf */
async function scheitert(page: Page, knopf: Locator, ausloesen = () => knopf.press("Enter")) {
  const ablehnen = async (route: Route) => {
    if (route.request().method() !== "POST") return route.continue();
    // Erst mit dem nächsten Bild nimmt der Browser dem gesperrten Knopf den Fokus
    await expect(knopf).toBeDisabled();
    await bilder(page);
    await route.abort();
  };
  await page.route("**/_serverFn/**", ablehnen);
  try {
    await ausloesen();
    await expect(knopf).toBeEnabled();
    await expect(knopf).toBeFocused();
    await bilder(page);
    await expect(page.getByRole("alert")).toBeInViewport();
  } finally {
    // Sonst scheitert nach einem Fehler auch das Aufräumen, und dessen Meldung verdeckt den Fehler
    await page.unroute("**/_serverFn/**", ablehnen);
  }
}

test("Planung: Scheitert eine Aktion, bleibt der Fokus am Knopf", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  await mitBetriebsfremdem(page, "Fehler", async () => {
    await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=sonstigeAufwendungen`);
    const anlegen = page.getByRole("button", { name: "Plan anlegen" });
    await page.getByRole("button", { name: `${AUFWAND} übernehmen` }).click();
    await scheitert(page, anlegen);
    await mitServerAufrufen(page, () => anlegen.click());
    // Bis nach dem Neuladen sind die Knöpfe gesperrt, ein Tastendruck ginge verloren; danach nimmt sich die Meldung den Fokus
    await expect(page.getByRole("status").filter({ hasText: `Plan ${JAHR} angelegt.` })).toBeFocused();
    try {
      await scheitert(page, page.getByRole("button", { name: `${AUFWAND} nicht einplanen` }));
      await scheitert(page, karte(page, "Nicht eingeplant").getByRole("button").first());
      const weg = page.getByRole("button", { name: "Plan löschen" });
      await scheitert(page, weg, async () => {
        await weg.click();
        await page.getByRole("dialog").getByRole("button", { name: "Plan löschen" }).click();
      });
    } finally {
      await loeschen(page);
    }
  });
});

test("Planung: Der erste Klick nach einer neuen Veränderung zählt überall, auch unter einer alten Meldung", async ({ page }) => {
  await mitBetriebsfremdem(page, "erster Klick", async () => {
    const feld = page.getByLabel("Veränderung in %");
    /** Oben steht „Noch nicht angelegt“, im Feld eine neue Veränderung */
    const frischGetippt = async () => {
      await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=sonstigeAufwendungen`);
      await feld.fill("50");
      await mitServerAufrufen(page, () => page.getByRole("button", { name: "Plan anlegen" }).click());
      await expect(page.getByText(/^Noch nicht angelegt/)).toBeVisible();
      await feld.fill("40");
    };
    await frischGetippt();
    await page.getByRole("combobox", { name: "Verteilung auf die Monate", exact: true }).click();
    await expect.soft(page.getByRole("option", { name: "Gleichmäßig" })).toBeVisible();
    await expect(page).toHaveURL(/regler=4000/);

    await frischGetippt();
    await page.getByRole("button", { name: `${AUFWAND} übernehmen` }).click();
    await expect.soft(page.getByText(`${AUFWAND} zählt im Vorschlag jetzt mit.`)).toBeVisible();
    await expect(page).toHaveURL(/regler=4000/);

    await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=sonstigeAufwendungen`);
    await page.getByRole("button", { name: `${AUFWAND} übernehmen` }).click();
    await expect(page.getByText(`${AUFWAND} zählt im Vorschlag jetzt mit.`)).toBeVisible();
    await feld.fill("40");
    await page.getByRole("button", { name: `${AUFWAND} nicht einplanen` }).click();
    await expect.soft(page.getByText(`${AUFWAND} zählt im Vorschlag nicht mehr.`)).toBeVisible();
    await expect(page).toHaveURL(/regler=4000/);
  });
});

test("Planung: Die geöffnete Position ist getönt, auch in der stehenden Spalte, und beim Schließen bleibt die Seite stehen", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  const zeile = plan(page, "Vorschlag").getByRole("row", { name: /^Raumkosten/ });
  await zeile.getByRole("link").click();
  await expect(zeile).toHaveAttribute("aria-current", "true");
  const flaechen = await zeile.locator("th, td").evaluateAll((zellen) => [...new Set(zellen.map((z) => getComputedStyle(z).backgroundColor))]);
  const soft = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.background = "var(--accent-soft)";
    return getComputedStyle(probe).backgroundColor;
  });
  expect(flaechen).toEqual([soft]);

  await zeile.scrollIntoViewIfNeeded();
  const vorher = await page.evaluate(() => window.scrollY);
  expect(vorher).toBeGreaterThan(0);
  await zeile.getByRole("link").click();
  await expect(page).not.toHaveURL(/zeile=/);
  await expect(zeile).not.toHaveAttribute("aria-current");
  await bilder(page);
  await expect(zeile).toBeInViewport();
});

test("Auswertungen: „Planung“ nimmt das gewählte Jahr mit, wenn es sich planen lässt", async ({ page }) => {
  const link = page.locator(".page-head").getByRole("link", { name: "Planung" });
  await gehe(page, `/auswertungen?jahr=${JAHR}`);
  await expect(link).toHaveAttribute("href", `/auswertungen/planung?jahr=${JAHR}`);
  await gehe(page, "/auswertungen?jahr=2000");
  await expect(link).toHaveAttribute("href", "/auswertungen/planung");
});

test("Planung: Eine Veränderung direkt vor dem Klick wird erst gerechnet, nicht mit dem alten Stand gespeichert", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  await page.getByLabel("Veränderung in %").fill("50");
  await page.getByRole("button", { name: "Plan anlegen" }).click();
  await expect(page.getByText(/^Noch nicht angelegt/)).toBeVisible();
  await expect(page).toHaveURL(/regler=5000/);
  await expect(page.getByRole("button", { name: "Plan löschen" })).toHaveCount(0);
});

test("Planung: Der Klick auf „Plan anlegen“ zählt auch, wenn darüber noch die Meldung vom letzten steht", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  const feld = page.getByLabel("Veränderung in %");
  for (const [prozent, regler] of [
    ["50", "5000"],
    ["40", "4000"],
  ] as const) {
    await feld.fill(prozent);
    await page.getByRole("button", { name: "Plan anlegen" }).click();
    await expect(page).toHaveURL(new RegExp(`regler=${regler}`));
    await expect(page.getByText(/^Noch nicht angelegt/)).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Plan löschen" })).toHaveCount(0);
});

test("Planung: ungültige Veränderung meldet das Feld, der Vorschlag bleibt", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  const feld = page.getByLabel("Veränderung in %");
  await feld.fill("-120");
  await feld.press("Enter");
  await expect(page.getByText("Trag Prozent von −100 bis 1000 ein, etwa 5 oder −10.")).toBeVisible();
  await expect(feld).toHaveAttribute("aria-invalid", "true");
  await expect(page).not.toHaveURL(/regler=/);

  // Direkt aus dem Feld auf „Plan anlegen“: Der Fokus geht zurück ins Feld, und die Vorgaben haben sich nicht geändert
  await feld.fill("-120");
  await page.getByRole("button", { name: "Plan anlegen" }).click();
  await expect(feld).toBeFocused();
  await expect(feld).toHaveAccessibleDescription(/^Trag Prozent von −100 bis 1000 ein/);
  await expect(page.getByText(/^Noch nicht angelegt/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Plan löschen" })).toHaveCount(0);
});

for (const modus of ["hell", "dunkel"] as const)
  test(`Planung am Handy (${modus}): Monate stehen in der geöffneten Zeile, nichts ragt hinaus`, async ({ page }) => {
    await page.addInitScript((m) => localStorage.setItem("haben-modus", m), modus);
    await page.setViewportSize(HANDY);
    await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=raum`);
    await expect(plan(page, "Vorschlag").getByRole("columnheader", { name: "Januar" })).toHaveCount(0);
    const monate = page.getByRole("table", { name: "Je Monat" });
    await expect(monate.getByRole("rowheader")).toHaveCount(12);
    // Die Zeilen füllen die Karte, nicht nur die Box um die Tabelle: Sie ist auch dann breit, wenn die Zeilen schmal bleiben
    const breite = async (el: Locator) => (await el.boundingBox())!.width;
    const karte = await breite(page.getByRole("region", { name: `Raumkosten · ${JAHR}` }).locator("h2"));
    for (const name of ["Je Monat", "Woraus Raumkosten besteht"])
      expect(await breite(page.getByRole("table", { name }).locator("tbody tr").first()), name).toBeCloseTo(karte, 0);
    // Auch das Ergebnis hat seine Monate, die Spalten dafür fehlen am Handy
    await plan(page, "Vorschlag").getByRole("link", { name: "Ergebnis ohne Umsatzsteuer" }).click();
    await expect(page.getByRole("region", { name: `Ergebnis ohne Umsatzsteuer · ${JAHR}` }).getByRole("rowheader")).toHaveCount(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(await axeVerstoesse(page)).toEqual([]);
  });

for (const [name, groesse] of [
  ["Desktop", { width: 1440, height: 900 }],
  ["Handy", HANDY],
] as const)
  test(`Planung (${name}): Eine frisch getippte ungültige Veränderung führt beim ersten Klick auf „Plan anlegen“ ins Feld`, async ({ page }) => {
    await page.setViewportSize(groesse);
    await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
    const feld = page.getByLabel("Veränderung in %");
    await feld.fill("-120");
    // Schon das Drücken verlässt das Feld: Erscheint dabei der Fehler, rückt der Knopf vor dem Loslassen weg und bekommt keinen Klick
    await page.getByRole("button", { name: "Plan anlegen" }).click();
    await expect(feld).toHaveAttribute("aria-invalid", "true");
    await expect(feld).toBeFocused();
  });

/** „Nicht eingeplant“ zeigt zwei Posten, oben steht schon eine einzeilige Meldung: Die Liste rückt um eine Zeile nach, sonst nichts */
async function zweiPosten(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}&zeile=sonstigeAufwendungen`);
  const uebernehmen = page.getByRole("button", { name: `${AUFWAND} übernehmen` });
  await uebernehmen.click();
  await page.getByRole("button", { name: `${AUFWAND} nicht einplanen` }).click();
  await expect(page.getByRole("heading", { name: `Vorschlag ${JAHR}`, exact: true })).toBeFocused();
  return uebernehmen;
}

test("Planung: Ein Doppelklick auf „Übernehmen“ übernimmt nur diesen Posten", async ({ page }) => {
  await mitBetriebsfremdem(page, "Doppelklick", async () => {
    await (await zweiPosten(page)).dblclick({ delay: 80 });
    await expect(page.getByText(/ zählt im Vorschlag jetzt mit\.$/)).toBeVisible();
    await bilder(page, 10);
    await expect(page.getByRole("button", { name: "Sonstiger neutraler Ertrag übernehmen" })).toBeVisible();
  });
});

test("Planung: Eine gehaltene Eingabetaste auf „Übernehmen“ übernimmt nur diesen Posten", async ({ page }) => {
  await mitBetriebsfremdem(page, "gehalten", async () => {
    await (await zweiPosten(page)).focus();
    await page.keyboard.down("Enter");
    await expect(page.getByRole("button", { name: `${AUFWAND} übernehmen` })).toHaveCount(0);
    await bilder(page, 10);
    // Playwright meldet den zweiten Druck ohne Loslassen als Wiederholung (`repeat`)
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await bilder(page, 10);
    await expect(page.getByRole("button", { name: "Sonstiger neutraler Ertrag übernehmen" })).toBeVisible();
  });
});

test("Planung: „Zurück“, während der neue Vorschlag lädt, stellt auch das Feld zurück", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  const feld = page.getByLabel("Veränderung in %");
  await feld.fill("5");
  await mitServerAufrufen(page, () => feld.press("Enter"));
  await expect(page).toHaveURL(/regler=500$/);
  const tor = Promise.withResolvers<void>();
  await page.route("**/_serverFn/**", async (route) => {
    await tor.promise;
    await route.continue().catch(() => undefined);
  });
  await feld.fill("50");
  await feld.press("Enter");
  await expect(page).toHaveURL(/regler=5000$/);
  await page.goBack();
  await expect(page).toHaveURL(/regler=500$/);
  tor.resolve();
  await bilder(page, 10);
  await expect(feld).toHaveValue("5");
});

test("Planung: Wer „Plan anlegen“ lange drückt, speichert keinen Vorschlag, der erst währenddessen kam", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  await page.getByLabel("Veränderung in %").fill("50");
  await page.getByRole("button", { name: "Plan anlegen" }).hover();
  const aufrufe = serverAufrufe(page);
  await page.mouse.down();
  await bilder(page, 10);
  await aufrufe.fertig({ keinerNoetig: true });
  await page.mouse.up();
  await expect(page.getByText(/^Noch nicht angelegt/)).toBeVisible();
  await expect(page).toHaveURL(/regler=5000/);
  await expect(page.getByRole("button", { name: "Plan löschen" })).toHaveCount(0);
});

test("Planung: Zweimal „Zurück“, während der Vorschlag lädt, stellt das Feld auf den gezeigten Vorschlag zurück", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  const feld = page.getByLabel("Veränderung in %");
  const tor = Promise.withResolvers<void>();
  await page.route("**/_serverFn/**", async (route) => {
    await tor.promise;
    await route.continue().catch(() => undefined);
  });
  for (const [prozent, regler] of [
    ["5", 500],
    ["50", 5000],
  ] as const) {
    await feld.fill(prozent);
    await feld.press("Enter");
    await expect(page).toHaveURL(new RegExp(`regler=${regler}$`));
  }
  await page.goBack();
  await expect(page).toHaveURL(/regler=500$/);
  await expect(feld).toHaveValue("5");
  await page.goBack();
  await expect(page).not.toHaveURL(/regler=/);
  tor.resolve();
  await bilder(page, 10);
  await expect(feld).toHaveValue("0");
});

test("Planung: „Zurück“ und gleich wieder „Vor“, während der Vorschlag lädt: Das Feld folgt dem Vorschlag", async ({ page }) => {
  await gehe(page, `/auswertungen/planung?jahr=${JAHR}`);
  const feld = page.getByLabel("Veränderung in %");
  const tor = Promise.withResolvers<void>();
  await page.route("**/_serverFn/**", async (route) => {
    await tor.promise;
    await route.continue().catch(() => undefined);
  });
  await feld.fill("50");
  await feld.press("Enter");
  await expect(page).toHaveURL(/regler=5000$/);
  await page.goBack();
  await expect(page).not.toHaveURL(/regler=/);
  await expect(feld).toHaveValue("0");
  await page.goForward();
  await expect(page).toHaveURL(/regler=5000$/);
  tor.resolve();
  await bilder(page, 10);
  await expect(feld).toHaveValue("50");
});
