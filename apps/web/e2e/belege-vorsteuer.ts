import { waehleKategorie } from "./kategorie.ts";
import { expect, test, type Browser, type Page } from "@playwright/test";
import type postgres from "postgres";
import { testClient } from "../src/server/test-db-client.ts";
import { currentDay } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { bestaetigen, belegLoeschen, weitereAngabenOeffnen } from "./einrichtung.ts";
import { pickTaxRate } from "./pick-tax-rate.ts";
import { nettoEintragen, positionHinzufuegen, positionsKarte } from "./beleg-positionen.ts";
import { gehe, warteAufHydrierung, warteAufSeite } from "./warten.ts";

const summen = (page: Page) => positionsKarte(page).locator(".summen-tabelle");

/** In einem seriellen Abschnitt von belege-steuern registriert; die globale Firmenvorgabe bleibt dadurch isoliert. */
export function vorsteuerPruefen(getPage: () => Page, durchlauf: Durchlauf) {
  test("Vorsteueranteile je Beleg und Satz speichern, vorrechnen und beim Buchen festhalten (#433)", async ({ browser }) => {
    const page = getPage();
    const sql = testClient(databaseUrlFuer(durchlauf), { max: 1 });
    const [company] = await sql`select ohne_vorsteuerabzug from company`;
    try {
      const route = await belegAnlegen(page, browser);
      const share = page.getByLabel("Abziehbare Vorsteuer in %", { exact: true });
      const preview = page.getByRole("status", { name: "Vorsteuervorschau" });
      await expect(share).toHaveValue("");
      await expect(preview).toContainText("Abziehbare Vorsteuer 19,00");
      await share.fill("50");
      await expect(preview).toContainText("Abziehbare Vorsteuer 9,50");
      await expect(preview).toContainText("Aufwand 109,50");
      await expect(summen(page)).toContainText("19,00");
      // Eine Position braucht der Beleg: „Entfernen“ fehlt an ihr und erscheint mit der zweiten (#2199)
      const positionEntfernen = positionsKarte(page).getByRole("button", { name: /^Position \d+ entfernen$/ });
      await expect(positionEntfernen).toHaveCount(0);
      await positionHinzufuegen(page);
      await expect(positionEntfernen).toHaveCount(2);
      // Die zweite Position zu 7 %: daraus wird der zweite Satz des Belegs
      await pickTaxRate(positionsKarte(page).getByRole("combobox", { name: "Satz Position 2", exact: true }), "7");
      await nettoEintragen(page, "100,00", 2);
      await page.getByText("Abweichend je Steuersatz", { exact: true }).click();
      const rateShare = page.getByLabel("Vorsteueranteil bei 7 % in %", { exact: true });
      await rateShare.fill("12,34");
      await expect(preview).toContainText("Abziehbare Vorsteuer 10,36");
      await expect(preview).toContainText("Aufwand 215,64");
      const id = route.split("/").at(-1)!;
      await share.fill("100,001");
      await expect(share).toHaveAttribute("aria-invalid", "true");
      // Die Aktionen bleiben erreichbar; ein ungültiger Anteil darf weder speichern noch die Buchungsrückfrage öffnen.
      const before = await sql`select to_jsonb(d) as record from documents d where id=${id}`;
      const amountsBefore = await sql`select to_jsonb(a) as record from document_amounts a where document_id=${id} order by tax_rate`;
      for (const name of ["Speichern", "Buchen"]) {
        const action = page.locator(".page-head").getByRole("button", { name, exact: true });
        await expect(action).toBeEnabled();
        await action.click();
        await expect(share).toBeFocused();
        await expect(share).toHaveAttribute("aria-invalid", "true");
        await expect(share).toHaveAccessibleDescription(/0 bis 100 %/);
        await expect(page.getByRole("dialog", { name: "Beleg buchen?" })).toHaveCount(0);
        expect(new URL(page.url()).pathname).toBe(route);
        expect(await sql`select to_jsonb(d) as record from documents d where id=${id}`).toEqual(before);
        expect(await sql`select to_jsonb(a) as record from document_amounts a where document_id=${id} order by tax_rate`).toEqual(amountsBefore);
      }
      await share.fill("50");
      await page.getByRole("button", { name: "Speichern", exact: true }).click();
      await expect.poll(async () => (await sql`select vorsteuer_anteil from documents where id=${id}`)[0]?.vorsteuer_anteil).toBe(5000);
      await page.reload();
      await warteAufHydrierung(page);
      await expect(share).toHaveValue("50");
      await expect(rateShare).toHaveValue("12,34");
      expect(await sql`select vorsteuer_anteil from documents where id=${id}`).toEqual([{ vorsteuer_anteil: 5000 }]);
      expect(await sql`select tax_rate, tax, vorsteuer_anteil from document_amounts where document_id=${id} order by tax_rate`).toEqual([
        { tax_rate: 700, tax: 700, vorsteuer_anteil: 1234 },
        { tax_rate: 1900, tax: 1900, vorsteuer_anteil: null },
      ]);
      // Eine leere Eingabe übernimmt die geänderte Firmenvorgabe; der eigene Satzanteil bleibt erhalten.
      await firmenvorgabe(sql, true);
      await page.reload();
      await warteAufHydrierung(page);
      await share.fill("");
      await expect(preview).toContainText("Abziehbare Vorsteuer 0,86");
      await expect(preview).toContainText("Aufwand 225,14");
      await share.fill("50");
      await page.locator(".page-head").getByRole("button", { name: "Buchen", exact: true }).click();
      await bestaetigen(page, "Buchen");
      await expect(page.getByText(/Gebucht .*festgeschrieben/)).toBeVisible();
      await expect(share).toBeDisabled();
      await expect(rateShare).toBeDisabled();
      await expect(preview).toContainText("Abziehbare Vorsteuer 10,36");
      await firmenvorgabe(sql, false);
      await page.reload();
      await warteAufHydrierung(page);
      await expect(preview).toContainText("Abziehbare Vorsteuer 10,36");
      await expect(summen(page)).toContainText("19,00");
    } finally {
      await firmenvorgabe(sql, company!.ohne_vorsteuerabzug);
      await sql.end();
    }
  });
  steuerspaltePruefen(getPage);
  einfuhrumsatzsteuerPruefen(getPage, durchlauf);
  privatanteilVorschauPruefen(getPage);
}

function privatanteilVorschauPruefen(getPage: () => Page) {
  test("Privatanteil: ein ungültiger Anteil zeigt keine scheinbar gültige Vorsteuervorschau (#1221)", async ({ browser }) => {
    const page = getPage();
    const route = await belegAnlegen(page, browser);
    try {
      const preview = page.getByRole("status", { name: "Vorsteuervorschau" });
      await expect(preview).toContainText("Abziehbare Vorsteuer 19,00");
      // Der Privatanteil ist eine Unterzeile „davon privat“ der Position (#1975), abgespalten über ihr Menü
      await positionsKarte(page).getByRole("button", { name: "Mehr zu Position 1", exact: true }).click();
      await page.getByRole("menuitem", { name: "Privatanteil abspalten", exact: true }).click();
      const privat = positionsKarte(page).getByLabel("Prozent privat Position 1", { exact: true });
      await privat.fill("20");
      await expect(preview).toContainText("Abziehbare Vorsteuer 15,20");
      await expect(preview).toContainText("(nach Privatanteil)");
      // Mehr als 100 % ist kein Privatanteil: Die Vorschau rechnet nicht still mit 0 %, sondern wartet auf eine gültige Eingabe
      await privat.fill("150");
      await expect(preview).toHaveText("Vorschau nach gültiger Eingabe der Beträge und Anteile.");
    } finally {
      await belegLoeschen(page);
      await page.waitForURL((url) => url.pathname !== route && /^\/belege(?:\/[0-9a-f-]{36})?$/.test(url.pathname));
    }
  });
}

function einfuhrumsatzsteuerPruefen(getPage: () => Page, durchlauf: Durchlauf) {
  test("Einfuhrumsatzsteuer: Zollbetrag ist Vorsteuer ohne Aufwand, kein Teilabzug (#433)", async ({ browser }) => {
    const page = getPage();
    const route = await belegAnlegen(page, browser);
    try {
      await waehleKategorie(page.getByLabel("Kategorie"), "einfuhrumsatzsteuer");
      await pickTaxRate(positionsKarte(page).getByRole("combobox", { name: "Satz Position 1", exact: true }), "0");
      await nettoEintragen(page, "380,00");
      const share = page.getByLabel("Abziehbare Vorsteuer in %", { exact: true });
      const preview = page.getByRole("status", { name: "Vorsteuervorschau" });
      await share.fill("100");
      await expect(preview).toContainText("Abziehbare Vorsteuer 380,00");
      await expect(preview).toContainText("Aufwand 0,00");
      await share.fill("50");
      await expect(preview).toContainText("vollständigem Vorsteuerabzug");
      await expect(preview.locator(".amount")).toHaveCount(0);
      await share.fill("100");
      await nettoEintragen(page, "-380,00");
      await expect(preview).toContainText("Abziehbare Vorsteuer -380,00");
      await expect(preview).toContainText("Aufwand 0,00");
    } finally {
      await belegLoeschen(page);
      // Weitere offene Belege führen zum nächsten Beleg, sonst zur Liste; die eigene Fixture muss in beiden Fällen weg sein.
      await page.waitForURL((url) => url.pathname !== route && /^\/belege(?:\/[0-9a-f-]{36})?$/.test(url.pathname));
      const sql = testClient(databaseUrlFuer(durchlauf), { max: 1 });
      try {
        const id = route.split("/").at(-1)!;
        await expect.poll(async () => (await sql`select id from documents where id=${id}`).length).toBe(0);
      } finally {
        await sql.end();
      }
    }
  });
}

async function firmenvorgabe(sql: postgres.Sql, value: boolean) {
  await sql.begin(async (tx) => {
    await tx`select set_config('haben.actor', 'e2e-vorsteuer', true)`;
    await tx`update company set ohne_vorsteuerabzug=${value}`;
  });
}

async function belegAnlegen(page: Page, browser: Browser): Promise<string> {
  const image = await browser.newPage({ viewport: { width: 620, height: 400 } });
  await image.setContent(`<body style="font:16px sans-serif;padding:32px"><h2>Musterbedarf GmbH</h2><p>Rechnung TEST-433-${Date.now()} · ${currentDay()}</p>
    <p>Software 100,00 € netto · Umsatzsteuer 19 %: 19,00 €</p><p>Fachbuch 100,00 € netto · Umsatzsteuer 7 %: 7,00 €</p><strong>Gesamt 226,00 €</strong></body>`);
  const bytes = await image.screenshot({ type: "jpeg" });
  await image.close();
  await gehe(page, "/belege");
  await page.locator("input[type=file][multiple]").setInputFiles([{ name: "vorsteuer-test-433.jpg", mimeType: "image/jpeg", buffer: bytes }]);
  await expect(page.getByText("vorsteuer-test-433.jpg: abgelegt.")).toBeVisible();
  await page
    .getByRole("link", { name: /vorsteuer-test-433\.jpg/ })
    .first()
    .click();
  await page.waitForURL(/belege\/[0-9a-f-]{36}$/);
  await warteAufSeite(page);
  await page.getByLabel("Lieferant", { exact: true }).fill("Musterbedarf GmbH");
  await page.getByLabel("Rechnungsnummer").fill("TEST-433");
  await page.getByLabel("Belegdatum").fill(currentDay());
  await waehleKategorie(page.getByLabel("Kategorie"), "software");
  await nettoEintragen(page, "100,00");
  // Vorsteueranteil und Vorschau stehen unter „Steuer und Währung“ (#1975)
  await weitereAngabenOeffnen(page);
  return new URL(page.url()).pathname;
}

function steuerspaltePruefen(getPage: () => Page) {
  test("Ohne Vorsteuerabzug legt die Summe keinen Vorsteuerabzug nahe (#978)", async ({ browser }) => {
    const page = getPage();
    const route = await belegAnlegen(page, browser);
    try {
      const share = page.getByLabel("Abziehbare Vorsteuer in %", { exact: true });
      // Die Summen nennen die Steuer „USt“, wie sie auf dem Beleg steht, gleich ob und wie viel davon abziehbar ist
      await share.fill("0");
      await expect(summen(page)).toContainText(/USt 19\s%/);
      await expect(summen(page)).not.toContainText("Vorsteuer");
      await expect(page.getByRole("status", { name: "Vorsteuervorschau" })).toContainText("Abziehbare Vorsteuer 0,00");
    } finally {
      await belegLoeschen(page);
      await page.waitForURL((url) => url.pathname !== route && /^\/belege(?:\/[0-9a-f-]{36})?$/.test(url.pathname));
    }
  });
}
