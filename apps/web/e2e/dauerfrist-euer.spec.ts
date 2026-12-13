import { expect, type Locator, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import type postgres from "postgres";
import { testClient } from "../src/server/test-db-client.ts";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { einrichten, fristenOeffnen, kontrasteInThemes, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/** #652: Hinweis nach dem Speichern; echte Bankzuordnung und übermittelte Jahreserklärung in eigener Datenbank. */
test.describe.configure({ mode: "serial" });
let page: Page;
let sql: postgres.Sql;
let dauerfrist: typeof import("../src/server/modules/umsatzsteuer/index.ts");
let closeDatabase: () => Promise<void>;
let originalFiling: unknown;
const errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ locale: "de-DE", timezoneId: "Europe/Berlin" })).newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await einrichten(page);
  const url = databaseUrlFuer("dauerfrist-euer");
  if (!new URL(url).pathname.endsWith("_e2e")) throw new Error("Eigene E2E-Datenbank fehlt.");
  Object.assign(process.env, {
    DATABASE_URL: url,
    BETTER_AUTH_SECRET: "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    BETTER_AUTH_URL: `http://localhost:${portFuer("dauerfrist-euer")}`,
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    DOCUMENTS_DIR: `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}-dauerfrist-euer`,
  });
  sql = testClient(url, { max: 1, onnotice: () => {} });
  dauerfrist = await import("../src/server/modules/umsatzsteuer/index.ts");
  const bank = await import("../src/server/modules/bank/index.ts");
  await sql`insert into vat_frequencies (year, from_month, frequency) values (2026, 1, 'monatlich')`;
  const [vat] = await sql`insert into vat_returns (year, month, kz83, status, source, sent_at, locked_at)
    values (2026, 12, 19000, 'sent', 'manuell', now(), now()) returning id`;
  const csv =
    `"Girokonto";"DE89370400440532013000"\n\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `"08.01.27";"08.01.27";"Gebucht";"Testfirma";"Finanzamt";"Vorauszahlung Dezember";"Überweisung";"DE02100100100006820101";"-190,00";"";"";""\n`;
  await bank.importStatement("e2e-dauerfrist", { bytes: new TextEncoder().encode(csv), filename: "konto.csv" }, null);
  const [transaction] = await sql`select id from bank_transactions where purpose = 'Vorauszahlung Dezember'`;
  await bank.allocate("e2e-dauerfrist", { kind: "ustva", transactionId: transaction!.id, vatReturnId: vat!.id, amount: -19_000 });
  await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml)
    values ('euer', 2026, 'send', true, 0, 'Testübermittlung', '{"unveraendert": true}'::jsonb, '<x/>', '<x/>', '<x/>')`;
  originalFiling = await sql`select * from annual_submissions`;
  closeDatabase = (await import("../src/server/db/index.ts")).closeDatabase;
});

test.afterAll(async () => {
  await sql?.end();
  await closeDatabase?.();
  await page?.context().close();
  expect(errors).toEqual([]);
});

test("nach Eintragen die betroffene übermittelte EÜR nennen, ohne Speichern zu sperren", async () => {
  const messages: string[] = [];
  for (const theme of ["light", "dark"])
    for (const [device, viewport] of [
      ["desktop", { width: 1440, height: 900 }],
      ["handy", { width: 390, height: 844 }],
    ] as const) {
      await dauerfrist.saveDauerfrist("e2e-dauerfrist", { year: 2026, active: false, sondervorauszahlung: null });
      await page.setViewportSize(viewport);
      await page.goto("/umsatzsteuer/2026-12");
      await fristenOeffnen(page);
      await page.evaluate((t) => {
        document.documentElement.dataset.mode = t;
      }, theme);
      const card = page.getByRole("region", { name: "Dauerfristverlängerung 2026", exact: true });
      await card.getByLabel("Dauerfristverlängerung besteht für 2026").check();
      await card.getByRole("button", { name: "Stand speichern", exact: true }).click();
      await expect(card.getByRole("status")).toContainText("für 2026 eingetragen");
      await card.getByRole("status").scrollIntoViewIfNeeded();
      messages.push((await card.getByRole("status").textContent()) ?? "");
      if (process.env.DAUERFRIST_SCREENSHOTS) {
        await mkdir("test-results/dauerfrist-bilder", { recursive: true });
        await card.getByRole("form", { name: "Außerhalb von Haben" }).screenshot({
          path: `test-results/dauerfrist-bilder/dauerfrist-${theme}-${device}-${process.env.DAUERFRIST_SCREENSHOTS}.png`,
        });
      }
      expect(await sql`select * from annual_submissions`).toEqual(originalFiling);
      expect(await dauerfrist.dauerfristFor(2026)).toBe(true);
    }
  expect(messages.every((message) => message.includes("EÜR 2026") && message.includes("Steuerberatung"))).toBe(true);
});

test("unveränderter Stand speichert ohne Berichtigungshinweis", async () => {
  await page.goto("/umsatzsteuer/2026-12");
  await fristenOeffnen(page);
  const card = page.getByRole("region", { name: "Dauerfristverlängerung 2026", exact: true });
  await card.getByRole("button", { name: "Stand speichern", exact: true }).click();
  await expect(card.getByRole("status")).toContainText("für 2026 eingetragen");
  await expect(card.getByRole("status")).not.toContainText("EÜR");
  expect(await sql`select * from annual_submissions`).toEqual(originalFiling);
});

test("Kennzahl und Sondervorauszahlung stehen zuerst in Klartext, der Paragraf danach", async () => {
  await page.goto("/umsatzsteuer/2026-12");
  await fristenOeffnen(page);
  await expect(page.getByText("Kz = Kennzahl, die Nummer des Felds im ELSTER-Formular.")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 }); // am Handy fehlt der Spaltenkopf, der Satz bleibt
  await expect(page.getByText("Kz = Kennzahl, die Nummer des Felds im ELSTER-Formular.")).toBeVisible();
  const card = page.getByRole("region", { name: "Dauerfristverlängerung 2026", exact: true });
  const text = (await card.textContent()) ?? "";
  expect(text.indexOf("Einen Monat mehr Zeit")).toBeGreaterThanOrEqual(0);
  expect(text.indexOf("Einen Monat mehr Zeit")).toBeLessThan(text.indexOf("§ 47, 48 UStDV"));
});

test("Zeitraum per Tastatur wechseln: Die Auswahl behält über den Neuaufbau der Seite den Fokus", async () => {
  await gehe(page, "/umsatzsteuer/2026-12");
  const zeitraum = page.getByRole("combobox", { name: "Zeitraum", exact: true });
  // Die Auswahl reicht 13 Monate bis heute zurück, neueste oben; ein Zeitraum außerhalb steht unten angehängt. Aus der Mitte
  // hat jeder Pfeil einen Nachbarn, gleich in welchem Monat der Test läuft (2026-12 stand bis November unten, ab Dezember oben).
  const middle = await zeitraum.evaluate((auswahl: HTMLSelectElement) => auswahl.options[Math.floor(auswahl.options.length / 2)]?.value);
  expect(middle).toMatch(/^\d{4}-/);
  await gehe(page, `/umsatzsteuer/${middle}`);
  const titel = page.getByRole("heading", { level: 1 });
  await zeitraum.focus();
  // Pfeil hoch in der geschlossenen Auswahl wählt den Zeitraum darüber; die Seite wechselt ohne neuen Aufruf und entsteht neu
  for (const schritt of [1, 2]) {
    const vorher = await titel.textContent();
    // Gewählt ist, was der Browser beim change meldet; danach setzt React die Auswahl bis zum Wechsel auf den alten Wert zurück
    await zeitraum.evaluate((auswahl: HTMLSelectElement) =>
      auswahl.addEventListener("change", () => (auswahl.ownerDocument.body.dataset.gewaehlt = auswahl.selectedOptions[0]?.textContent ?? ""), { once: true }),
    );
    await page.keyboard.press("ArrowUp");
    await expect(page.locator("body")).toHaveAttribute("data-gewaehlt", /./);
    const gewaehlt = (await page.locator("body").getAttribute("data-gewaehlt")) ?? "";
    await page.locator("body").evaluate((body) => delete body.dataset.gewaehlt);
    expect(gewaehlt, `Schritt ${schritt}`).not.toBe(vorher);
    await expect(titel).toHaveText(gewaehlt);
    // Sonst rollte der nächste Druck die Seite, statt weiterzublättern
    await expect(zeitraum, `Schritt ${schritt}`).toBeFocused();
  }
});

test("Zeitraum mit den Pfeilen blättern: Der Pfeil behält über den Neuaufbau der Seite den Fokus (#2112)", async () => {
  await gehe(page, "/umsatzsteuer/2026-12");
  const wahl = page.locator(".page-head").getByRole("navigation", { name: "Zeitraum wählen" });
  const titel = page.getByRole("heading", { level: 1 });
  // Über den Rand der Auswahl hinaus: Die Pfeile blättern um einen Monat, auch in Monate ohne Voranmeldung
  await wahl.getByRole("link", { name: "Folgemonat Januar 2027" }).focus();
  await page.keyboard.press("Enter");
  await expect(titel).toHaveText("Januar 2027");
  await expect(wahl.getByRole("link", { name: "Folgemonat Februar 2027" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(titel).toHaveText("Februar 2027");
  await wahl.getByRole("link", { name: "Vormonat Januar 2027" }).click();
  await expect(titel).toHaveText("Januar 2027");
  await expect(wahl.getByLabel("Zeitraum", { exact: true })).toHaveValue("2027-01");
});

test("Fristen und Zeitraum stehen offen, wenn der Wechsel auf einen Zeitraum führt, der nicht zur Einstellung passt", async () => {
  // Ab Oktober vierteljährlich, der gesendete Dezember bleibt monatlich und passt nicht mehr dazu
  await sql`insert into vat_frequencies (year, from_month, frequency) values (2026, 10, 'vierteljaehrlich')`;
  try {
    await gehe(page, "/umsatzsteuer/2026-Q4");
    const bereich = page.locator('section[aria-labelledby="ust-fristen"] > details');
    await expect(bereich).toHaveJSProperty("open", false);
    // Im Verlauf führt der Link ohne neuen Seitenaufruf zum Dezember: Der Zustand der Seite bleibt, der Bereich muss trotzdem aufgehen
    await page.getByRole("link", { name: "Dezember 2026" }).click();
    await expect(page.getByText("Für Dezember 2026 passt die Voranmeldung nicht zum eingestellten Zeitraum (vierteljährlich).")).toBeVisible();
    await expect(bereich).toHaveJSProperty("open", true);
  } finally {
    await sql`delete from vat_frequencies where year = 2026 and from_month = 10`;
  }
});

test("vierteljährlich, ab April monatlich: Sondervorauszahlung eintragen, Kz 39 im Dezember; ein Quartalsjahr ohne Feld (#2648)", async () => {
  // Erfundenes Jahr vor 2026: 2024 nur Quartale, 2025 ab April monatlich; die übrigen Tests nehmen 2026
  await sql`insert into vat_frequencies (year, from_month, frequency) values (2024, 1, 'vierteljaehrlich'), (2025, 4, 'monatlich')`;
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/umsatzsteuer/2025-12");
    await fristenOeffnen(page);
    const card = page.getByRole("region", { name: "Dauerfristverlängerung 2025", exact: true });
    // Termin der Voranmeldung für April ohne die Verlängerung: der 10.05.2025 ist ein Samstag (§ 48 Abs. 1 Satz 1 UStDV)
    await expect(card).toContainText("bis zum 12.05.2025, dem Termin der Voranmeldung für April 2025 ohne die Verlängerung");
    await card.getByRole("textbox", { name: "Sondervorauszahlung (Kz 38, volle Euro)" }).fill("1.100");
    await card.getByRole("checkbox", { name: "Dauerfristverlängerung besteht für 2025" }).check();
    await card.getByRole("button", { name: "Stand speichern", exact: true }).click();
    await expect(card.getByRole("status")).toContainText("Dauerfristverlängerung für 2025 eingetragen.");
    expect((await dauerfrist.loadDauerfrist()).find((s) => s.year === 2025)).toEqual({ year: 2025, active: true, sondervorauszahlung: 110_000 });
    await page.reload();
    await expect(page.locator("#kz-39")).toHaveText(/1\.100,00/);

    await page.goto("/umsatzsteuer/2024-Q4");
    await fristenOeffnen(page);
    const quartale = page.getByRole("region", { name: "Dauerfristverlängerung 2024", exact: true });
    await expect(quartale).toContainText("Bei vierteljährlicher Abgabe beantragst du die Verlängerung einmal, ohne Sondervorauszahlung");
    await expect(quartale.getByRole("textbox", { name: "Sondervorauszahlung (Kz 38, volle Euro)" })).toHaveCount(0);
  } finally {
    await sql`delete from vat_extensions where year in (2024, 2025)`;
    await sql`delete from vat_frequencies where year in (2024, 2025)`;
  }
});

/** Lage von Art, Statuswort und Auskunft einer Zeile im Verlauf, gemessen an der Zeile */
async function verlaufZeile(zeile: Locator) {
  return zeile.evaluate((e) => {
    const rahmen = e.getBoundingClientRect();
    const betreff = e.querySelector(".verlauf-betreff")!;
    const titel = e.querySelector(".verlauf-betreff > :first-child")!;
    const status = e.querySelector(".status")!.getBoundingClientRect();
    const wort = e.querySelector(".status-text")!.getBoundingClientRect();
    const auskunft = e.querySelector(".status-detail")!.getBoundingClientRect();
    // Mitte der ersten Textzeile der Art gegen die Mitte des Worts: beide auf der ersten Grundlinie (align-items: first baseline)
    const bereich = document.createRange();
    bereich.selectNodeContents(titel);
    const zeile = bereich.getClientRects()[0]!;
    const ersteZeile = (zeile.top + zeile.bottom) / 2;
    // Am Handy ragt die Fläche von .status-edge.status-urgent 8 px in den Kartenrand (styles.css), damit das Wort fluchtet
    const rand = e.querySelector(".status-urgent") ? 8 : 0;
    return {
      statusRechts: rahmen.right - status.right,
      wortRechts: rahmen.right - wort.right,
      wortZuerst: wort.left < auskunft.left,
      grundlinie: Math.abs((wort.top + wort.bottom) / 2 - ersteZeile),
      ueberlauf: Math.max(betreff.scrollWidth - betreff.clientWidth, e.scrollWidth - e.clientWidth - rand),
    };
  });
}

test("Verlauf der Voranmeldung: Art links, kurzes Statuswort mit Zeitpunkt rechts an der Kante, am Handy das Wort am Ende (DESIGN.md › Verlauf)", async () => {
  const [vat] = await sql<{ id: string }[]>`select id from vat_returns where year = 2026 and month = 12`;
  const meldung = "Die Steuernummer ist für dieses Bundesland ungültig. Bitte prüfe die Angaben in den Firmendaten und sende die Voranmeldung erneut.";
  await sql`insert into vat_return_submissions (vat_return_id, kind, ok, code, message, transfer_ticket, request_xml, response_xml, server_response_xml, protocol_pdf, created_at)
    values (${vat!.id}, 'validate', true, 0, 'Plausibel.', null, '<x/>', '<x/>', '<x/>', null, '2027-01-08 09:14+01'),
      (${vat!.id}, 'send', false, 610001050, ${meldung}, null, '<x/>', '<x/>', '<x/>', null, '2027-01-08 09:16+01'),
      (${vat!.id}, 'send', true, 0, 'Übermittelt.', 'et4f8a2b19c7d04e5f6a7b8c9d0e', '<x/>', '<x/>', '<x/>', ${Buffer.from("%PDF-")}, '2027-01-08 09:22+01')`;

  await page.setViewportSize({ width: 1280, height: 900 });
  await gehe(page, "/umsatzsteuer/2026-12");
  const verlauf = page.getByRole("region", { name: "Verlauf Dezember 2026", exact: true });
  const zeilen = verlauf.locator(".verlauf-zeile");
  await expect(zeilen).toHaveCount(3);
  // Das Wort bleibt kurz, Code und Meldung stehen darunter; Angaben mit Komma, kein Mittelpunkt als Füllzeichen
  const fehler = zeilen.filter({ hasText: "610001050" });
  await expect(fehler.locator(".status-text")).toHaveText("Fehler");
  await expect(fehler.locator(".status-detail")).toHaveText("08.01.2027, 09:16");
  await expect(fehler.locator(".verlauf-fehler")).toHaveText(`${meldung} Code 610001050`);
  const gesendet = zeilen.filter({ hasText: "et4f8a2b19c7d04e5f6a7b8c9d0e" });
  await expect(gesendet.locator(".status-text")).toHaveText("OK");
  // Das Protokoll steht immer am Ende der Angaben
  await expect(gesendet.locator(".verlauf-angaben > :last-child")).toHaveText("Protokoll");
  expect(await verlauf.textContent()).not.toContain("·");

  // Desktop: der Status rechts an der Kante, das Wort auf der Grundlinie der Art, auch wenn die Meldung umbricht
  for (const zeile of await zeilen.all()) {
    const m = await verlaufZeile(zeile);
    expect(Math.abs(m.statusRechts)).toBeLessThanOrEqual(1);
    expect(m.grundlinie).toBeLessThanOrEqual(4);
  }

  // Handy: das Wort am Ende rechts an der Kante, die Auskunft davor; bei 320 px läuft keine Zeile über
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    for (const zeile of await zeilen.all()) {
      await expect(zeile.locator(".status-detail")).toBeVisible();
      const m = await verlaufZeile(zeile);
      expect(m.wortZuerst, `${width} px`).toBe(false);
      expect(Math.abs(m.wortRechts), `${width} px`).toBeLessThanOrEqual(8);
      expect(m.ueberlauf, `${width} px`).toBeLessThanOrEqual(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }

  await ohneAxeVerstoesse(page, ["/umsatzsteuer/2026-12"]);
  await kontrasteInThemes(page, ["/umsatzsteuer/2026-12"]);
});
