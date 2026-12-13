import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { bezahlungWaehlen, nettoEintragen } from "./beleg-positionen.ts";
import { currentDay, currentYear } from "./daten.ts";
import { databaseUrlFuer } from "./durchlaeufe.ts";
import { einrichten } from "./einrichtung.ts";
import { waehleKategorie } from "./kategorie.ts";
import { aufgeklappt, gehe, warteAufSeite } from "./warten.ts";

test("GbR einrichten, Schlüssel speichern und eine Einlage in der Feststellung ausweisen", async ({ page }) => {
  await einrichten(page);
  const firma = page.getByRole("form", { name: "Firmendaten" });
  await firma.getByLabel("Name", { exact: true }).fill("Testgesellschaft GbR");
  await firma.getByLabel("Rechtsform").selectOption("gbr");
  await firma.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();

  const year = currentYear();
  await gehe(page, `/jahreserklaerung/${year}`);
  await expect(page.getByRole("heading", { name: "Anlage EÜR", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Einkommensteuererklärung/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Anlage EÜR übermitteln/ })).toHaveCount(0);
  // Gleiche Teile kündigt die Seite erst ab zwei Gesellschaftern an; mit weniger schreibt der Vermerk sie nicht fest (#639)
  const gleicheTeile = page.getByText(/Vermerk der Anlage EÜR gleiche Teile fest/);
  await expect(page.getByText(/Erfasse mindestens zwei Gesellschafter/)).toBeVisible();
  await expect(gleicheTeile).toHaveCount(0);
  // Ohne Gesellschafter steht ihr Abschnitt offen: Ohne sie gibt es keine Feststellung (#355)
  const partner = page.getByRole("form", { name: "Gesellschafter speichern" });
  await expect(partner).toBeVisible();
  for (const [number, name] of [
    ["1", "Testperson A"],
    ["2", "Testperson B"],
  ] as const) {
    await partner.getByLabel("Beteiligtennummer").fill(number);
    await partner.getByLabel("Name").fill(name);
    await partner.getByRole("button", { name: "Gesellschafter speichern" }).click();
    await expect(partner.getByText("Gesellschafter gespeichert.")).toBeVisible();
  }
  // Erst wenn die Seite beide Gesellschafter kennt (das Feld des Schlüssels trägt ihren Namen), ist Nummer 2 vergeben;
  // die Meldung „gespeichert“ steht vom ersten Speichern noch da
  const schluesselFeld = (name: string) => page.getByLabel(`Verhältniszahl für 2 · ${name}`, { exact: true });
  await expect(schluesselFeld("Testperson B")).toHaveCount(1);
  await expect(gleicheTeile).toBeVisible();
  // Eine vergebene Nummer fragt vor dem Umbenennen nach, auch mit Enter (#639)
  await partner.getByLabel("Beteiligtennummer").fill("2");
  await partner.getByLabel("Name").fill("Testperson C");
  await partner.getByLabel("Name").press("Enter");
  const rueckfrage = page.getByRole("dialog", { name: "Gesellschafter 2 umbenennen?" });
  await expect(rueckfrage).toContainText("Testperson B");
  await rueckfrage.getByRole("button", { name: "Abbrechen" }).click();
  await expect(rueckfrage).toHaveCount(0);
  await expect(partner.getByLabel("Name")).toHaveValue("Testperson C");
  await expect(schluesselFeld("Testperson B")).toHaveCount(1);
  for (const [bisher, neu] of [
    ["Testperson B", "Testperson C"],
    ["Testperson C", "Testperson B"],
  ] as const) {
    await partner.getByLabel("Beteiligtennummer").fill("2");
    await partner.getByLabel("Name").fill(neu);
    await partner.getByRole("button", { name: "Gesellschafter speichern" }).click();
    await expect(rueckfrage).toContainText(bisher);
    await rueckfrage.getByRole("button", { name: "Umbenennen" }).click();
    await expect(schluesselFeld(neu)).toHaveCount(1);
  }
  // Ohne Schlüssel steht auch sein Abschnitt offen
  await expect(page.getByRole("form", { name: "Verteilungsschlüssel speichern" })).toBeVisible();
  await page.getByLabel(/Verhältniszahl für 1/).fill("1");
  await page.getByLabel(/Verhältniszahl für 2/).fill("2");
  await page.getByRole("button", { name: "Verteilung speichern" }).click();
  await expect(page.getByRole("row", { name: /Testperson A.*1\/3/ })).toBeVisible();
  await expect(gleicheTeile).toHaveCount(0);

  await gehe(page, "/kasse");
  const kasse = page.getByRole("form", { name: "Kassenbuchung eintragen" });
  await kasse.getByLabel("Gesellschafter").selectOption("2");
  await kasse.getByLabel("Betrag (€)").fill("50,00");
  await kasse.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(page.getByText(/Einlage über 50,00/)).toBeVisible();

  await gehe(page, `/jahreserklaerung/${year}`);
  const feststellung = page.locator("#feststellung");
  await expect(feststellung.getByRole("row", { name: /Testperson B/ })).toContainText("50,00");
  const wait = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV herunterladen" }).click();
  const download = await wait;
  expect(download.suggestedFilename()).toBe(`Feststellung-${year}.csv`);
  expect(await readFile((await download.path())!, "utf8")).toContain(`${year};2;Testperson B;2;3;0,00;50,00;0,00`);

  // Privat bezahlter Beleg (#2540): „Buchen“ erst mit Gesellschafter, die Einlage steht dann bei ihm
  await gehe(page, "/belege");
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: "gbr-privat.jpg", mimeType: "image/jpeg", buffer: jpeg }]);
  await expect(page.getByText("gbr-privat.jpg: abgelegt.")).toBeVisible();
  await gehe(
    page,
    (await page
      .getByRole("link", { name: /gbr-privat\.jpg/ })
      .first()
      .getAttribute("href"))!,
  );
  await page.getByLabel("Lieferant", { exact: true }).fill("Bürobedarf Muster");
  await page.getByLabel("Belegdatum").fill(currentDay());
  await waehleKategorie(page.getByLabel("Kategorie"), "buero");
  await nettoEintragen(page, "100,00");
  await bezahlungWaehlen(page, "privat");
  await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
  const belegDialog = page.getByRole("dialog", { name: "Beleg buchen?" });
  const belegBuchen = belegDialog.getByRole("button", { name: "Buchen", exact: true });
  await expect(belegBuchen).toBeDisabled();
  await expect(belegDialog.getByText("Gebucht wird, sobald du den Gesellschafter gewählt hast.")).toBeVisible();
  await belegDialog.getByLabel("Gesellschafter").selectOption("2");
  await belegBuchen.click();
  await expect(belegDialog).toHaveCount(0);
  await gehe(page, `/jahreserklaerung/${year}`);
  await expect(feststellung.getByRole("row", { name: /Testperson B/ })).toContainText("169,00");

  // Manuelle Buchung auf ein Privatkonto fragt nach dem Gesellschafter (#2540); sie zählt bei ihm als Entnahme
  await gehe(page, "/buchungen/neu");
  const buchung = page.getByRole("form", { name: "Manuelle Buchung" });
  await buchung.getByLabel("Buchungstext").fill("Entnahme Testperson A");
  await buchung.getByLabel("Konto Zeile 1").fill("1800");
  await buchung.getByLabel("Soll Zeile 1").fill("119,00");
  await buchung.getByLabel("Steuerschlüssel Zeile 2").selectOption("USt19");
  await buchung.getByLabel("Haben Zeile 2").fill("119,00");
  await buchung.getByRole("button", { name: "Buchen" }).click();
  const gesellschafter = buchung.getByLabel("Gesellschafter");
  await expect(gesellschafter).toBeFocused();
  await expect(gesellschafter).toHaveAccessibleDescription(/Wähle den Gesellschafter der Einlage oder Entnahme\./);
  await gesellschafter.selectOption("1");
  await buchung.getByRole("button", { name: "Buchen" }).click();
  await expect(page).toHaveURL(/\/buchungen\?/);

  await gehe(page, `/jahreserklaerung/${year}`);
  await expect(feststellung.getByRole("row", { name: /Testperson A/ })).toContainText("119,00");
  const kapital = page.locator("#kapitalkonten");
  await expect(kapital.getByRole("heading", { name: `Kapital- und Privatkonten ${year}` })).toBeVisible();
  const zeileA = kapital.getByRole("row", { name: /Testperson A/ });
  await expect(zeileA).toContainText("119,00");
  await kapital.locator("summary", { hasText: `Anfangsstand am 1. Januar ${year}` }).click();
  await aufgeklappt(kapital.locator("details:has(> summary > #gbr-anfangsstand)"));
  const anfang = kapital.getByRole("form", { name: "Anfangsstand speichern" });
  await anfang.getByLabel("1 · Testperson A").fill("zehn");
  await anfang.getByRole("button", { name: "Anfangsstand speichern" }).click();
  await expect(anfang.getByLabel("1 · Testperson A")).toHaveAccessibleDescription(/Betrag in Euro/);
  await anfang.getByLabel("1 · Testperson A").fill("1.000,00");
  await anfang.getByRole("button", { name: "Anfangsstand speichern" }).click();
  await expect(anfang.getByText("Anfangsstand gespeichert.")).toBeVisible();
  await expect(zeileA).toContainText("1.000,00");

  // Nachträgliche Zuordnung (#2540): eine Entnahme ohne Gesellschafter, wie aus einem Import, ordnet man auf der Seite zu
  await entnahmeOhneGesellschafter();
  await gehe(page, `/jahreserklaerung/${year}`);
  await expect(feststellung.getByRole("row", { name: "Ohne Zuordnung" })).toContainText("23,80");
  const zuordnung = page.getByRole("form", { name: /^Zuordnen: .*Entnahme aus dem Import/ });
  const zuordnen = zuordnung.getByRole("button", { name: "Zuordnen" });
  // Ohne Wahl meldet das Feld den Fehler und bekommt den Fokus (DESIGN.md, Gesperrte Knöpfe)
  await zuordnen.click();
  const wahl = zuordnung.getByLabel("Gesellschafter");
  await expect(wahl).toBeFocused();
  await expect(wahl).toHaveAccessibleDescription(/Wähle den Gesellschafter der Einlage oder Entnahme\./);
  await wahl.selectOption("2");
  await zuordnen.click();
  const abschnitt = page.locator("#zuordnung");
  await expect(abschnitt.getByText("Zugeordnet.")).toBeVisible();
  await expect(abschnitt.getByRole("list", { name: "Protokoll der Zuordnung" })).toContainText("Testperson B statt ohne Gesellschafter");
  await expect(zuordnung.getByRole("button", { name: "Zuordnung ändern" })).toBeVisible();
  await expect(feststellung.getByRole("row", { name: /Testperson B/ })).toContainText("23,80");
  // Ohne offene Bewegung fällt die Zeile „Ohne Zuordnung“ weg
  await expect(feststellung.getByRole("row", { name: "Ohne Zuordnung" })).toHaveCount(0);

  await test.step("Bankabgleich auf dem Privatkonto fragt bei jeder Buchungsart nach dem Gesellschafter (#2771)", () => privatkontoBuchen(page, feststellung));
});

/** Ein Ausgang über 59,50 € auf einem privaten Konto, als Kategorie gebucht: Einlage von Testperson B (vorher 169,00 €) */
async function privatkontoBuchen(page: Page, feststellung: Locator) {
  const [jahr, monat, tag] = currentDay().split("-");
  const kopf = `"Girokonto";"DE02 1203 0000 0000 2020 51"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  const datum = `${tag}.${monat}.${jahr!.slice(2)}`;
  const zeile = [datum, datum, "Gebucht", "Testperson B", "Papeterie Beispiel", "Druckerpapier", "Ausgang", "", "-59,50", "", "", ""];
  await gehe(page, "/bank");
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "privat.csv", mimeType: "text/csv", buffer: Buffer.from(`\ufeff${kopf}${zeile.map((c) => `"${c}"`).join(";")}\n`) }]);
  await expect(page.getByText(/1 neue Umsätze/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Aktionen für Girokonto" }).click();
  await page.getByRole("menuitem", { name: "Name und Zweck …" }).click();
  const zweck = page.getByRole("dialog", { name: "Name und Zweck" });
  await zweck.getByLabel("Zweck", { exact: true }).selectOption("privat");
  await zweck.getByRole("button", { name: "Speichern" }).click();
  await expect(zweck).toBeHidden();

  await page
    .getByRole("link", { name: /Papeterie Beispiel/ })
    .first()
    .click();
  await warteAufSeite(page);
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await panel.getByRole("button", { name: "Direkt buchen", exact: true }).click();
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await waehleKategorie(panel.getByLabel("Kategorie"), "buero");
  // Ohne Wahl meldet das Feld den Fehler und bekommt den Fokus (DESIGN.md, Gesperrte Knöpfe)
  await panel.getByRole("button", { name: "Buchen", exact: true }).click();
  const wahl = panel.getByLabel("Gesellschafter");
  await expect(wahl).toBeFocused();
  await expect(wahl).toHaveAccessibleDescription(/Wähle einen Gesellschafter\./);
  await wahl.selectOption("2");
  await panel.getByRole("button", { name: "Buchen", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Buchen", exact: true })).toBeHidden();

  await gehe(page, `/jahreserklaerung/${currentYear()}`);
  await expect(feststellung.getByRole("row", { name: /Testperson B/ })).toContainText("228,50");
  await expect(feststellung.getByRole("row", { name: "Ohne Zuordnung" })).toHaveCount(0);
}

/**
 * Legt wie ein Import eine Entnahme ohne Gesellschafter an, direkt in der Datenbank des Durchlaufs (die Oberfläche verlangt
 * den Gesellschafter); wie in gesellschafterbeschluss.spec.ts gesperrt und damit versiegelt
 */
async function entnahmeOhneGesellschafter() {
  const sql = testClient(databaseUrlFuer("gbr"), { max: 1 });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e-gbr', true)`;
      const [buchung] = await tx`insert into journal_entries(date, description, source_type, source_id, kontenrahmen)
        values(${currentDay()}, 'Entnahme aus dem Import', 'import', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines(entry_id, account, debit, credit) values (${buchung!.id}, '1800', 2380, 0), (${buchung!.id}, '8400', 0, 2380)`;
      await tx`update journal_entries set locked_at = now() where id = ${buchung!.id}`;
    });
  } finally {
    await sql.end();
  }
}
