import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { gehe } from "./warten.ts";

/**
 * Umsatzliste im Bankabgleich: Spalten sortieren (#681) und Vorschläge filtern (#932).
 * Mit den Umsätzen und der Sitzung aus app.spec.ts (Projekt „mit-daten“); geschrieben wird nichts.
 */

test.use({ storageState: SESSION });

test("Umsätze wechseln ohne Listenabruf; offene Details bleiben geladen, zugeordnete werden frisch abgefragt", async ({ page }) => {
  await page.goto("/bank?filter=alle");
  await page.waitForLoadState("networkidle");
  // Der gemeinsame Beispieldatenbestand enthält einen offenen Vorschlag und bereits zugeordnete Umsätze.
  const offen = page.locator(".tx-row").filter({ hasText: "Rheinpixel GmbH" });
  const zugeordnet = page.locator(".tx-row").filter({ hasText: "Nordwerk Software GmbH" });
  await expect(offen.locator(".status-text")).toHaveText("Vorschlag");
  await expect(zugeordnet.locator(".status-text")).toHaveText("Zugeordnet");
  const listenAbrufe: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/_serverFn/") && Boolean(url.searchParams.get("payload")?.includes('"sort"')),
    (route) => {
      listenAbrufe.push(route.request().url());
      return route.abort();
    },
  );
  const details = page.getByRole("region", { name: "Umsatzdetails" });
  // Tastaturauswahl vermeidet unbeabsichtigtes Hover-Vorladen anderer Links nach einem Layoutwechsel.
  await offen.focus();
  await offen.press("Enter");
  await expect(details.getByRole("heading", { name: "Rheinpixel GmbH", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const neueAbfragen: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/_serverFn/")) neueAbfragen.push(request.url());
  });
  for (let wechsel = 0; wechsel < 2; wechsel++) {
    const vorher = neueAbfragen.length;
    await zugeordnet.focus();
    await zugeordnet.press("Enter");
    await expect(details.getByRole("heading", { name: "Nordwerk Software GmbH", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(neueAbfragen.length).toBeGreaterThan(vorher);
    const nachZugeordnet = neueAbfragen.length;
    await offen.focus();
    await offen.press("Enter");
    await expect(details.getByRole("heading", { name: "Rheinpixel GmbH", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(neueAbfragen).toHaveLength(nachZugeordnet);
  }
  expect(listenAbrufe).toEqual([]);
});

test("Schmale Umsatzliste scrollt nach Auswahl zu den Details, die Desktopliste nicht", async ({ page }) => {
  for (const [breite, hoehe] of [
    [426, 900],
    [1100, 900],
    [1101, 900],
    [1111, 1218],
    [1280, 680],
  ]) {
    await page.setViewportSize({ width: breite, height: hoehe });
    await page.goto("/bank?filter=alle");
    if (breite > 1100) {
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(hoehe);
    }
    const zeile = page.locator(".tx-row").filter({ hasText: "Nordwerk Software GmbH" });
    const details = page.getByRole("region", { name: "Umsatzdetails" });
    await zeile.click();
    await expect(details.getByLabel("Sender", { exact: true })).toHaveValue("Nordwerk Software GmbH");
    if (breite <= 1100) {
      // Auch ein erneuter Klick auf denselben Umsatz führt wieder zu den Details.
      for (const erneut of [false, true]) {
        if (erneut) await zeile.click();
        await expect
          .poll(() =>
            details.evaluate((element) => {
              const top = element.getBoundingClientRect().top;
              const leiste = document.querySelector(".konten-klein")!.getBoundingClientRect().bottom;
              // Eine kurze Detailkarte kann am Seitenende nicht weiter nach oben scrollen.
              const amEnde = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
              return top >= leiste && top < window.innerHeight && (top < leiste + 100 || amEnde);
            }),
          )
          .toBe(true);
      }
    } else {
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(hoehe);
      if (hoehe === 680) {
        const liste = page.getByRole("region", { name: "Umsätze", exact: true });
        await liste.hover();
        await page.mouse.wheel(0, 500);
        await expect.poll(() => liste.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
      }
    }
  }
});

test("Ausgewählter Umsatz zeigt seine Angaben in deaktivierten Textfeldern", async ({ page }) => {
  await page.goto("/bank?filter=alle");
  const details = page.getByRole("region", { name: "Umsatzdetails" });
  for (const umsatz of [
    { name: "Nordwerk Software GmbH", rolle: "Sender", zweck: "Rechnung Softwareentwicklung" },
    { name: "Funknetz Mobil GmbH", rolle: "Empfänger", zweck: "Mobilfunk MF-0815" },
  ]) {
    await page.locator(".tx-row").filter({ hasText: umsatz.name }).click();
    await expect(details.getByLabel(umsatz.rolle, { exact: true })).toHaveValue(umsatz.name);
    await expect(details.getByLabel("Verwendungszweck")).toHaveValue(umsatz.zweck);
    await expect(details.getByLabel("IBAN der Gegenpartei")).toHaveValue("DE02 1001 0010 0006 8201 01");
    for (const feld of [umsatz.rolle, "Verwendungszweck", "IBAN der Gegenpartei", "Buchungsdatum", "Wertstellung"]) {
      await expect(details.getByLabel(feld, { exact: true })).toBeDisabled();
    }
  }
});

test("Spaltenköpfe sortieren die Umsatzliste, das Datum steht mit Jahr", async ({ page }) => {
  await gehe(page, "/bank?filter=alle");
  const zeilen = page.locator(".tx-row");
  const ersteZeile = zeilen.first();
  await expect(ersteZeile.locator("> div").first()).toHaveText(/^\d{2}\.\d{2}\.\d{4}$/);
  await expect(page.getByRole("link", { name: "Datum aufsteigend sortieren, zurzeit absteigend sortiert" })).toHaveText("Datum ↓");

  await page.getByRole("link", { name: "Betrag absteigend sortieren" }).click();
  await expect(page).toHaveURL(/sort=betrag&dir=ab/);
  await expect(ersteZeile).toContainText("Nordwerk Software GmbH");
  await expect(ersteZeile).toContainText("+10.852,80 €");
  const betrag = page.getByRole("link", { name: "Betrag aufsteigend sortieren, zurzeit absteigend sortiert" });
  await expect(betrag).toHaveText("Betrag ↓");

  await betrag.click();
  await expect(page).toHaveURL(/sort=betrag&dir=auf/);
  await expect(ersteZeile).toContainText("Hafen Immobilien GmbH");
  await expect(page.getByRole("link", { name: "Betrag absteigend sortieren, zurzeit aufsteigend sortiert" })).toHaveText("Betrag ↑");
  // Der Filter bleibt beim Sortieren erhalten
  await expect(page).toHaveURL(/filter=alle/);

  // Nach Status, absteigend: oben steht, was zu tun ist (der offene Zahlungseingang mit Vorschlag)
  await page.getByRole("link", { name: "Status absteigend sortieren" }).click();
  await expect(page).toHaveURL(/sort=status&dir=ab/);
  await expect(ersteZeile).toContainText("Rheinpixel GmbH");
  await expect(zeilen.last()).toContainText("Zugeordnet");

  await page.getByRole("link", { name: "Gegenpartei · Verwendungszweck absteigend sortieren" }).click();
  await page.getByRole("link", { name: "Gegenpartei · Verwendungszweck aufsteigend sortieren, zurzeit absteigend sortiert" }).click();
  await expect(page).toHaveURL(/sort=gegenpartei&dir=auf/);
  await expect(ersteZeile).toContainText("Alpenblick Media AG");
});

test("Filterwechsel behält die Sortierung, wie er die Suche behält", async ({ page }) => {
  await gehe(page, "/bank?filter=alle&sort=betrag&dir=ab");
  await expect(page.getByRole("link", { name: "Betrag aufsteigend sortieren, zurzeit absteigend sortiert" })).toHaveText("Betrag ↓");

  await page.getByRole("group", { name: "Filter" }).getByRole("link", { name: "Zugeordnet" }).click();
  await expect(page).toHaveURL(/filter=zugeordnet/);
  await expect(page).toHaveURL(/sort=betrag&dir=ab/);
  await expect(page.getByRole("link", { name: "Betrag aufsteigend sortieren, zurzeit absteigend sortiert" })).toHaveText("Betrag ↓");
});

test("Vorschlag zeigt nur Umsätze mit diesem Status", async ({ page }) => {
  await gehe(page, "/bank?filter=alle&sort=betrag&dir=ab");
  const rows = page.locator(".tx-row");
  await expect(rows.filter({ hasText: "Rheinpixel GmbH" })).toContainText("Vorschlag");
  await expect(rows.filter({ hasText: "Alpenblick Media AG" })).toContainText("Zugeordnet");

  const filter = page.getByRole("group", { name: "Filter" }).getByRole("link", { name: "Vorschlag", exact: true });
  await filter.click();
  await expect(filter).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/filter=vorschlag/);
  await expect(page).toHaveURL(/sort=betrag&dir=ab/);
  await expect(rows.filter({ hasText: "Rheinpixel GmbH" })).toBeVisible();
  await expect(rows.filter({ hasNotText: "Vorschlag" })).toHaveCount(0);

  await page.goto("/bank?filter=vorschlag&suche=Alpenblick");
  await expect(page.getByText("Keine Umsätze mit Vorschlag.")).toBeVisible();
});

test("Filterleiste: Suche vor den Chips, Zähler, Adresse und „Filter zurücksetzen“ (#1974)", async ({ page }) => {
  await gehe(page, "/bank?filter=alle");
  const leiste = page.getByRole("search", { name: "Umsätze filtern" });
  const suche = leiste.getByRole("searchbox", { name: "Umsätze durchsuchen" });
  await expect(suche).toHaveAttribute("placeholder", "Suchen: Name, Zweck oder Betrag");
  await expect(leiste.locator("> *").first()).toHaveClass(/filter-suche/);
  // Dazwischen der Zeitraum (#2330)
  await expect(leiste.locator("> *").nth(1)).toHaveClass(/zeitraum-picker/);
  await expect(leiste.locator("> *").nth(2)).toHaveAttribute("aria-label", "Filter");

  // Ohne Suche zeigt „Alle“ jede Zeile; der Zähler nennt dieselbe Zahl
  const zeilen = page.locator(".tx-row");
  const zaehler = leiste.getByRole("status");
  const alle = await zeilen.count();
  await expect(zaehler).toHaveText(`${alle} Umsätze`);

  await suche.fill("Rheinpixel");
  await expect(page).toHaveURL(/suche=Rheinpixel/);
  await expect(zeilen.filter({ hasNotText: "Rheinpixel" })).toHaveCount(0);
  await expect(zaehler).toHaveText(`${await zeilen.count()} von ${alle} Umsätzen`);

  // Passt nichts, führt „Filter zurücksetzen“ zum Start der Seite: „Offen“ ohne Suche
  await suche.fill("Kein solcher Umsatz");
  await expect(page.getByText("Keine Umsätze.")).toBeVisible();
  await expect(zaehler).toHaveText(`0 von ${alle} Umsätzen`);
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(page).not.toHaveURL(/suche=|filter=/);
  await expect(suche).toHaveValue("");
  await expect(leiste.getByRole("link", { name: /^Offen · \d+$/ })).toHaveAttribute("aria-current", "page");

  // Länger als die Suche des Servers (100 Zeichen) lässt das Feld nicht zu; vorher zeigte die Seite einen Fehler
  await suche.fill("x".repeat(101));
  await expect(suche).toHaveValue("x".repeat(100));
  await expect(page).toHaveURL(new RegExp(`suche=${"x".repeat(100)}(&|$)`));
  await expect(page.getByText("Keine Umsätze.")).toBeVisible();

  // Eine von Hand geschriebene Zahl liest der Router als Zahl; sie gilt als Suchtext, statt die Fehlerseite zu zeigen
  await gehe(page, "/bank?filter=alle&suche=2026");
  await expect(page.getByRole("heading", { name: "Bank", level: 1 })).toBeVisible();
  await expect(suche).toHaveValue("2026");
});

test("Filterleiste: Zugänge, Abgänge und Duplikatsverdacht stehen in der Adresse und gehen mit „Filter zurücksetzen“ (#2589)", async ({ page }) => {
  await gehe(page, "/bank?filter=alle");
  const leiste = page.getByRole("search", { name: "Umsätze filtern" });
  const richtung = leiste.getByRole("group", { name: "Richtung und Duplikate" });
  const zeilen = page.locator(".tx-row");
  const alle = await zeilen.count();
  const zugang = /\+[\d.]+,\d{2}\s€/;

  await richtung.getByRole("link", { name: "Abgänge" }).click();
  await expect(page).toHaveURL(/bewegung=abgang/);
  await expect(richtung.getByRole("link", { name: "Abgänge" })).toHaveAttribute("aria-current", "page");
  await expect(richtung.locator("a.active")).toHaveText(["Abgänge"]);
  await expect(richtung.locator('a[aria-current="page"]')).toHaveText(["Abgänge"]);
  await expect.poll(() => zeilen.count()).toBeLessThan(alle);
  expect(await zeilen.count()).toBeGreaterThan(0);
  await expect(zeilen.filter({ hasText: zugang })).toHaveCount(0);

  await richtung.getByRole("link", { name: "Zugänge" }).click();
  await expect(page).toHaveURL(/bewegung=zugang/);
  await expect(richtung.locator("a.active")).toHaveText(["Zugänge"]);
  await expect(richtung.locator('a[aria-current="page"]')).toHaveText(["Zugänge"]);
  await expect(zeilen.first()).toContainText(zugang);
  await expect(zeilen.filter({ hasNotText: zugang })).toHaveCount(0);

  // Ohne Dublettenverdacht in den Beispieldaten bleibt die Liste leer; „Filter zurücksetzen“ nimmt beide Filter weg
  await richtung.getByRole("link", { name: "Duplikatsverdacht" }).click();
  await expect(page).toHaveURL(/dublette=true/);
  await expect(page.getByText("Keine Umsätze.")).toBeVisible();
  await page.getByRole("link", { name: "Filter zurücksetzen" }).click();
  await expect(page).not.toHaveURL(/bewegung=|dublette=/);
  await expect(richtung.locator("a.active")).toHaveText(["Alle"]);
  await expect(richtung.locator('a[aria-current="page"]')).toHaveText(["Alle"]);
});

test("Eine Suche über 100 Zeichen in der Adresse kürzt der Loader, statt die Fehlerseite zu zeigen (#1974)", async ({ page }) => {
  await gehe(page, `/bank?filter=alle&suche=${"x".repeat(101)}`);
  await expect(page.getByRole("heading", { name: "Bank", level: 1 })).toBeVisible();
  await expect(page.getByText("Keine Umsätze.")).toBeVisible();
});

test("Im Filter „Offen“ nennt nur der Chip die Zahl der offenen, in „Alle“ auch die Zeile über der Liste (#1974)", async ({ page }) => {
  await gehe(page, "/bank");
  const umsaetze = page.getByRole("region", { name: "Umsätze" });
  await expect(umsaetze.getByRole("link", { name: /^Offen · \d+$/ })).toHaveAttribute("aria-current", "page");
  await expect(umsaetze.locator(".tx-row").first()).toBeVisible();
  await expect(umsaetze.getByText(/noch offen$/)).toHaveCount(0);

  await gehe(page, "/bank?filter=alle");
  await expect(umsaetze.getByText(/^\d+ (Umsatz|Umsätze) noch offen$/)).toBeVisible();
});
