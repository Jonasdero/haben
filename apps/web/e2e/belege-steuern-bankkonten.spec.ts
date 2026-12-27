import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { abzugEinspielen } from "./abzug.ts";
import { pruefeDateiZumAbrufstichtag } from "./bank-datei-abruf.ts";
import { direktBuchen, wegWaehlen } from "./bank-panel.ts";
import { day } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, dkb, durchlaufSeite, kontoVerbinden, ohneAxeVerstoesse } from "./einrichtung.ts";
import { waehleKategorie } from "./kategorie.ts";
import { gehe, mitServerAufrufen, warteAufSeite } from "./warten.ts";

/**
 * Abschnitt von belege-steuern (#1742) mit eigenem Server und eigener Datenbank: Kontoauszüge als Datei (Abrufstichtag,
 * unbekannte Bank-CSV, ING, Kreditkarte), Wiederzuordnung, Direktbuchungen und eigenes Sachkonto je Bankkonto. Getrennt von
 * belege-steuern-bank, damit beide unter 240 s bleiben (e2e/dauern.ts). Beginnt mit dem Abzug nach Einrichtung und
 * Steuerdaten in belege-steuern.spec.ts (e2e/abzug.ts).
 */

const DURCHLAUF = "belege-steuern-bankkonten" satisfies Durchlauf;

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

test("Datei zum Abrufstichtag: Ausnahme gilt nur für die gewählte Datei und das gewählte Konto (#1988)", async () => {
  await pruefeDateiZumAbrufstichtag(page, databaseUrlFuer(DURCHLAUF));
});

test("Unbekannte Bank-CSV: Spalten zuordnen, importieren, der nächste Export geht ohne Rückfrage durch (#1275)", async () => {
  let kontenListeVerzoegern = false;
  const wartendeKontenAntworten: Array<() => void> = [];
  await page.route("**/_serverFn/**", async (route) => {
    if (kontenListeVerzoegern && route.request().method() === "GET") {
      await new Promise<void>((resolve) => wartendeKontenAntworten.push(resolve));
    }
    await route.continue();
  });
  // Erfundene Bank mit Kopfblock, Soll und Haben in eigenen Spalten und dem Kontostand in der letzten Zeile
  const datei = readFileSync(new URL("../../../packages/import/test-fixtures/unbekannte-bank-soll-haben.csv", import.meta.url));
  await go("/bank");
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  const neuesKonto = page.locator("form", { has: page.getByRole("button", { name: "Konto anlegen" }) });
  await neuesKonto.getByLabel("Name", { exact: true }).fill("Konto ohne Format");
  await neuesKonto.getByLabel("IBAN", { exact: true }).fill("DE75 5121 0800 1245 1261 99");
  await neuesKonto.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByRole("navigation", { name: "Konten" }).locator('[aria-current="page"]')).toContainText("Konto ohne Format");
  // Der Import gehört zum neu angelegten Konto; die Datei nennt keine IBAN.
  const upload = page.locator('input[type=file][aria-label="Kontoauszugsdateien"]');
  await upload.setInputFiles([{ name: "umsaetze.csv", mimeType: "text/csv", buffer: datei }]);
  await expect(page.getByText("umsaetze.csv: Haben kennt diese Bank nicht. Ordne die Spalten einmal selbst zu.")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Spalten zuordnen" }).click();

  const dialog = page.getByRole("dialog", { name: "Spalten zuordnen" });
  // Die Vorschau steht oben; Spalten mit einem Wert aus der Datei, Kopfzeile und Zahlenformat eingeklappt
  await expect(dialog.getByRole("status")).toContainText("4 Umsätze, 1 Zeile mit Fehlern, die Haben nicht übernimmt");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Kontostand" })).toContainText("Zeile 9: Buchungstag „Kontostand“ ist kein Datum");
  // Der Hinweis zum Tag des Einkaufs gilt nur für Kreditkarten (#521)
  await expect(dialog.getByLabel("Buchungstag", { exact: true })).not.toHaveAccessibleDescription(/Kreditkarte/);
  await expect(dialog.getByLabel("Soll (Ausgänge)")).toHaveValue("15");
  await expect(dialog.getByLabel("Soll (Ausgänge)").locator("option:checked")).toHaveText("Soll – -1.190,00");
  await expect(dialog.getByLabel("Haben (Eingänge)")).toHaveValue("16");
  await expect(dialog.getByLabel("Kopfzeile")).toBeHidden();
  await dialog.getByText("Weitere Spalten, Kopfzeile und Zahlenformat").click();
  // Die leere dritte Zeile zählt nicht mit: Index 2 ist Zeile 4
  await expect(dialog.getByLabel("Kopfzeile")).toHaveValue("2");
  expect(await axeVerstoesse(page)).toEqual([]);

  // Vorgewählt ist das eben angelegte, gewählte Konto (#1951); ohne Konto meldet das Feld den Fehler und bekommt den Fokus
  await expect(dialog.getByLabel("Konto", { exact: true }).locator("option:checked")).toHaveText("Konto ohne Format");
  await dialog.getByLabel("Konto", { exact: true }).selectOption("");
  await dialog.getByRole("button", { name: "4 Umsätze importieren" }).click();
  await expect(dialog.getByLabel("Konto", { exact: true })).toBeFocused();
  await expect(dialog.getByText("Wähle das Konto, zu dem die Datei gehört.")).toBeVisible();
  await dialog.getByLabel("Konto", { exact: true }).selectOption({ label: "Konto ohne Format" });
  // Betrag statt Soll und Haben: die Spalte „Betrag“ ist leer, die Vorschau sagt es
  await dialog.getByLabel("Soll (Ausgänge)").selectOption("");
  await expect(dialog.getByRole("alert")).toHaveText("Ordne den Betrag zu oder Soll und Haben.");
  await dialog.getByLabel("Soll (Ausgänge)").selectOption("15");
  await expect(dialog.getByRole("status")).toContainText("4 Umsätze");
  kontenListeVerzoegern = true;
  await dialog.getByRole("button", { name: "4 Umsätze importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("umsaetze.csv: 4 neue Umsätze für Konto ohne Format. Spaltenzuordnung für Konto ohne Format gespeichert.")).toBeVisible();
  await expect(page.getByText(/Zeile 9 nicht übernommen: Buchungstag „Kontostand“ ist kein Datum/)).toBeVisible();

  // Beim Öffnen wartet die gespeicherte Zuordnung noch auf die verzögerte Antwort der Kontenliste.
  await expect.poll(() => wartendeKontenAntworten.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Zuordnung ändern" }).click();
  await expect(dialog.getByLabel("Konto", { exact: true })).toHaveValue(/.+/);
  // Erst mit gelesener Datei sagt ein fehlender Hinweis etwas
  await expect(dialog.getByRole("status")).toContainText("4 Umsätze");
  await expect(dialog.getByText("Zuordnung vom letzten Import in dieses Konto.")).toHaveCount(0);
  kontenListeVerzoegern = false;
  for (const antwortFreigeben of wartendeKontenAntworten) antwortFreigeben();
  await expect(dialog.getByText("Zuordnung vom letzten Import in dieses Konto.")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();

  // Der nächste Export mit derselben Kopfzeile, über „Datei importieren“ des gewählten Kontos: ohne Dialog, ohne Dubletten.
  // Die Datei nennt keine IBAN; erst das Konto bringt die gespeicherte Zuordnung mit (#1951)
  const [auswahl] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.locator(".page-head").getByRole("button", { name: "Datei importieren" }).click(),
  ]);
  await auswahl.setFiles([{ name: "umsaetze-november.csv", mimeType: "text/csv", buffer: datei }]);
  await expect(page.getByText("umsaetze-november.csv: 0 neue Umsätze für Konto ohne Format, 4 schon vorhanden.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Spalten zuordnen" })).toHaveCount(0);

  // Zuordnung ändern: der Dialog beginnt mit der gespeicherten und warnt, wenn eine Änderung die Dubletten berührt
  await page.getByRole("button", { name: "Zuordnung ändern" }).click();
  await expect(dialog.getByText("Zuordnung vom letzten Import in dieses Konto.")).toBeVisible();
  await expect(dialog.getByLabel("Konto", { exact: true })).toHaveValue(/.+/);
  await dialog.getByLabel("Verwendungszweck").selectOption("");
  await expect(dialog.getByText(/Umsätze, die schon importiert sind, erkennt Haben dann nicht mehr als Dubletten/)).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();

  // Wechselt die Seite dahinter das Konto (Zurück im Browser), bleibt das Konto, mit dem der Dialog geöffnet wurde.
  // Die Leiste markiert das Ziel schon vor den Daten, deshalb warten die Schritte auf die Umsatzliste
  const konten = page.getByRole("navigation", { name: "Konten" });
  const umsatzOhneFormat = page.locator(".tx-row", { hasText: "Miete Büro Oktober" });
  await konten
    .getByRole("link")
    .filter({ hasNotText: /Konto ohne Format|Alle Konten/ })
    .first()
    .click();
  await expect(umsatzOhneFormat).toHaveCount(0);
  await konten.getByRole("link", { name: /^Konto ohne Format/ }).click();
  await expect(umsatzOhneFormat).toBeVisible();
  await page.getByRole("button", { name: "Zuordnung ändern" }).click();
  const kontoFeld = dialog.getByLabel("Konto", { exact: true });
  await expect(kontoFeld.locator("option:checked")).toHaveText("Konto ohne Format");
  await page.goBack();
  await expect(umsatzOhneFormat).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(kontoFeld.locator("option:checked")).toHaveText("Konto ohne Format");
  // Wer das Feld selbst leert, bekommt auch beim nächsten Wechsel kein Konto nachgewählt
  await kontoFeld.selectOption("");
  await page.goForward();
  await expect(umsatzOhneFormat).toHaveCount(1);
  await expect(kontoFeld).toHaveValue("");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();

  await go("/bank?filter=alle");
  await page.getByRole("link", { name: /^Konto ohne Format/ }).click();
  await page.getByLabel("Umsätze durchsuchen").fill("Hafen Immobilien");
  // Die Umsatzliste schreibt das Minus typografisch (U+2212)
  await expect(page.locator(".tx-row", { hasText: "Miete Büro Oktober" })).toContainText("\u22121.190,00 €");
});

test("ING Business für DATEV: Zuordnung vorbelegt, Zweck aus den Feldern 1 bis 14 ohne Trenner (#2442)", async () => {
  const datei = readFileSync(new URL("../../../packages/import/test-fixtures/ing-business/datev.csv", import.meta.url));
  await go("/bank");
  await page.locator('input[type=file][aria-label="Kontoauszugsdateien"]').setInputFiles([{ name: "datev.csv", mimeType: "text/csv", buffer: datei }]);
  await page.getByRole("button", { name: "Spalten zuordnen" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Spalten zuordnen" });
  // Vorbelegt aus der Vorlage für diese Kopfzeile
  await expect(dialog.getByLabel("Betrag", { exact: true }).locator("option:checked")).toHaveText("Umsatz – -67,16");
  await expect(dialog.getByLabel("Name der Gegenseite", { exact: true })).toHaveValue("");
  await expect(dialog.getByLabel("Verwendungszweck", { exact: true }).locator("option:checked")).toHaveText(/^Verwendungszweck 1/);
  // Die Bank bricht nach fester Länge um („Wuerzb“ und „urg“); die Vorschau zeigt den Zweck am Stück
  await expect(dialog.getByRole("status")).toContainText("1 Umsatz.");
  await expect(dialog.getByRole("listitem").first()).toContainText("NR XXXX 4453 KAUFUMSATZ 27.11. Wuerzburg DEEUR 67,16 ARN74830726331314317112916");
  expect(await axeVerstoesse(page)).toEqual([]);

  await dialog.getByLabel("Konto", { exact: true }).selectOption({ label: "Konto ohne Format" });
  await dialog.getByRole("button", { name: "1 Umsatz importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^datev\.csv: 1 .* für Konto ohne Format\. Spaltenzuordnung für Konto ohne Format gespeichert\./)).toBeVisible();
});

test("Wiederzuordnung: je Teil die aufgehobene Zuordnung wählen (#1454)", async () => {
  const buchungstag = dkb(day(-18));
  const aufhebungen = [day(-8), day(-5)];
  const zweck = "Zahlung mit zwei aufgehobenen Teilzuordnungen";
  const csv = [
    '"Girokonto";"DE45 1203 0000 1234 5678 90"',
    '""',
    '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
    [buchungstag, buchungstag, "Gebucht", "Firma Musterkonto", "Mustermann IT", zweck, "Eingang", "", "238,00", "", "", ""]
      .map((wert) => `"${wert}"`)
      .join(";"),
  ].join("\n");
  await go("/bank");
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({ name: "wiederzuordnung.csv", mimeType: "text/csv", buffer: Buffer.from(`\ufeff${csv}`) });
  await expect(page.getByText(/wiederzuordnung\.csv: 1 neue Umsätze/)).toBeVisible();
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const umsaetze = await sql<{ id: string; bank_account_id: string }[]>`
      select id, bank_account_id from bank_transactions where purpose = ${zweck}`;
    expect(umsaetze).toHaveLength(1);
    const { id, bank_account_id } = umsaetze[0]!;
    await go(`/bank?${new URLSearchParams({ filter: "alle", konto: bank_account_id, umsatz: id, suche: zweck })}`);
    const panel = page.getByRole("complementary", { name: "Zuordnung" });
    for (const anzahl of [1, 2]) {
      await direktBuchen(panel);
      await panel.getByLabel("Buchen als").selectOption("zinsertrag");
      await panel.getByLabel("Betrag", { exact: true }).fill("119,00");
      await panel.getByRole("button", { name: "Buchen", exact: true }).click();
      await expect(panel.getByRole("button", { name: "Aufheben", exact: true })).toHaveCount(anzahl);
    }
    for (const [i, datum] of aufhebungen.entries()) {
      await panel.getByRole("button", { name: "Aufheben", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: "Zuordnung aufheben?" });
      await dialog.getByLabel("Tag der Aufhebung").fill(datum);
      await dialog.getByRole("button", { name: "Zuordnung aufheben" }).click();
      await expect(panel.getByText("aufgehoben", { exact: true })).toHaveCount(i + 1);
    }

    await wegWaehlen(panel, "Aufteilen");
    const form = panel.getByRole("form", { name: "Umsatz aufteilen" });
    for (const teil of [1, 2]) {
      const zeile = form.locator(".split-row").nth(teil - 1);
      await zeile.getByLabel(`Teil ${teil}`, { exact: true }).selectOption("zinsertrag");
      await zeile.getByLabel("Betrag", { exact: true }).fill("119,00");
    }
    const bezuege = form.getByRole("combobox", { name: "Aufgehobene Zuordnung" });
    await expect(bezuege).toHaveCount(2);
    await form.getByRole("button", { name: "Aufteilen und buchen" }).click();
    await expect(bezuege.first()).toBeFocused();
    await expect(bezuege.first()).toHaveAccessibleDescription("Wähle die aufgehobene Zuordnung, zu der der Betrag gehört.");
    for (const [i, datum] of aufhebungen.entries()) {
      const aufgehobenAm = datum.split("-").reverse().join(".");
      const auswahl = bezuege.nth(i);
      const option = auswahl.getByRole("option", { name: new RegExp(aufgehobenAm.replaceAll(".", "\\.")) });
      await expect(option).toHaveText(`Zinserträge · ${aufgehobenAm} · 119,00 €`);
      await auswahl.selectOption((await option.getAttribute("value")) ?? "");
    }
    await form.getByRole("button", { name: "Aufteilen und buchen" }).click();
    await expect(panel.getByRole("button", { name: "Aufteilung aufheben", exact: true })).toBeVisible();
    const zeilen = await sql`select a.date::text as wirksam, r.date::text as aufhebung, j.date::text as journal
      from allocations a join allocations r on r.reverses_id = a.reassigns_id
      join journal_entries j on j.source_id = a.id and j.source_type = 'allocation'
      where a.transaction_id = ${id} order by a.date`;
    expect(zeilen).toEqual(aufhebungen.map((datum) => ({ wirksam: datum, aufhebung: datum, journal: datum })));
  } finally {
    await sql.end();
  }
});

test("Direkt buchen: Mahngebühren an Lieferanten (gezahlt) sind Aufwand ohne Vorsteuer (#610)", async () => {
  const buchungstag = dkb(day(-20));
  const zweck = "Mahngebühr zur Rechnung des Lieferanten";
  const csv = [
    '"Girokonto";"DE45 1203 0000 1234 5678 90"',
    '""',
    '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
    [buchungstag, buchungstag, "Gebucht", "Mustermann IT", "Codewerk Lizenzen GmbH", zweck, "Ausgang", "", "-3,00", "", "", ""]
      .map((wert) => `"${wert}"`)
      .join(";"),
  ].join("\n");
  await go("/bank");
  await page.getByLabel("Kontoauszugsdateien").setInputFiles({ name: "mahngebuehr-lieferant.csv", mimeType: "text/csv", buffer: Buffer.from(`\ufeff${csv}`) });
  await expect(page.getByText(/mahngebuehr-lieferant\.csv: 1 neue Umsätze/)).toBeVisible();
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const [umsatz] = await sql<{ id: string; bank_account_id: string }[]>`select id, bank_account_id from bank_transactions where purpose = ${zweck}`;
    await go(`/bank?${new URLSearchParams({ filter: "alle", konto: umsatz!.bank_account_id, umsatz: umsatz!.id, suche: zweck })}`);
    const panel = page.getByRole("complementary", { name: "Zuordnung" });
    await direktBuchen(panel);
    await panel.getByLabel("Buchen als").selectOption("mahngebuehrGezahlt");
    await panel.getByRole("button", { name: "Buchen", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Aufheben", exact: true })).toHaveCount(1);
    const zeilen = await sql<{ debit: number; credit: number; beschreibung: string }[]>`
      select l.debit, l.credit, e.description as beschreibung from journal_lines l
      join journal_entries e on e.id = l.entry_id join allocations a on a.id = e.source_id
      where e.source_type = 'allocation' and a.transaction_id = ${umsatz!.id} and a.kind = 'mahngebuehrGezahlt' and l.account in ('4900', '6300')`;
    expect(zeilen).toEqual([{ debit: 300, credit: 0, beschreibung: "Codewerk Lizenzen GmbH · Mahngebühren (gezahlt)" }]);
  } finally {
    await sql.end();
  }
});

test("Direkt buchen auf ein eigenes Aufwandskonto: die Auswahl nennt Nummer und Name, gebucht wird darauf (#270)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const { kontenrahmen } = (await sql<{ kontenrahmen: string }[]>`select kontenrahmen from company`)[0]!;
    // 4950 ist im SKR03 das Systemkonto für Rechts- und Beratungskosten; 4985 ist frei
    const nummer = kontenrahmen === "SKR03" ? "4985" : "6985";
    // Das Anlegen eigener Konten ist in belege-steuern-vorsteuer.spec.ts im Browser geprüft; hier zählt der Bankdialog
    await sql`delete from own_accounts where account = ${nummer}`;
    await sql`insert into own_accounts (kontenrahmen, account, name, parent_category, created_by)
      values (${kontenrahmen}, ${nummer}, 'Werkstattbedarf', 'telefon', 'e2e')`;

    const zeile = (empfaenger: string, zweck: string, betrag: string) =>
      [dkb(day(0)), dkb(day(0)), "Gebucht", empfaenger, empfaenger, zweck]
        .concat(["Ausgang", "", betrag, "", "", ""])
        .map((v) => `"${v}"`)
        .join(";");
    const csv =
      "\ufeff" +
      `"Girokonto";"DE45 1203 0000 1234 5678 90"\n""\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `${zeile("Werkzeug Weber", "Ersatzteil Werkstatt", "-12,40")}\n`;
    await go("/bank");
    await page
      .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
      .setInputFiles([{ name: "eigenes-konto.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
    // Im CI-Durchlauf steht die Liste auf einem anderen Konto als dem, in das der Import ging;
    // die Meldung nennt das Girokonto, also dort nachsehen.
    await page
      .getByRole("link", { name: /^Girokonto/ })
      .first()
      .click();
    await warteAufSeite(page);
    const umsatz = page.getByRole("link", { name: /Werkzeug Weber/ }).first();
    await expect(umsatz).toBeVisible({ timeout: 30_000 });
    await umsatz.click();
    await warteAufSeite(page);

    const panel = page.getByRole("complementary", { name: "Zuordnung" });
    await expect(panel.getByRole("heading", { name: "Werkzeug Weber" })).toBeVisible();
    await direktBuchen(panel);
    await panel.getByLabel("Buchen als").selectOption("kategorie");
    await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "telefon");
    // Leer heißt das Konto der Kategorie; gewählt trägt die Aufwandszeile die eigene Nummer
    await expect(panel.getByLabel("Eigenes Konto")).toHaveValue("");
    await panel.getByLabel("Eigenes Konto").selectOption({ label: `${nummer} Werkstattbedarf` });
    await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
    // Die Zuordnung nennt das gebuchte Konto, nicht nur die Kategorie
    await expect(panel.getByText(new RegExp(`Direkt: Werkstattbedarf \\(${nummer}\\)`))).toBeVisible();
  } finally {
    await sql.end();
  }
});

test("Eigenes Sachkonto je Bankkonto: anlegen auf 1201 bzw. 1801, die Zahlung steht im Kontenblatt, danach ist es fest (#1853)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const { kontenrahmen } = (await sql<{ kontenrahmen: string }[]>`select kontenrahmen from company`.finally(() => sql.end()))[0]!;
  const sachkonto = kontenrahmen === "SKR03" ? "1201" : "1801";
  await go("/bank");
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  const neuesKonto = page.locator("form", { has: page.getByRole("button", { name: "Konto anlegen" }) });
  await neuesKonto.getByLabel("Name", { exact: true }).fill("Rücklagenkonto");
  await neuesKonto.getByLabel("IBAN", { exact: true }).fill("DE02 1203 0000 0000 2020 51");
  await expect(neuesKonto.getByLabel("Sachkonto")).toHaveValue("");
  await neuesKonto.getByLabel("Sachkonto").selectOption({ label: `${sachkonto} Bank` });
  await neuesKonto.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByRole("navigation", { name: "Konten" }).locator('[aria-current="page"]')).toContainText("Rücklagenkonto");

  const zeile = ["Buchungsdatum", "Wertstellung"]
    .map(() => dkb(day(0)))
    .concat(["Gebucht", "Max Mustermann", "Kontoführung Rücklage", "Kontoführung", "Ausgang", "", "-4,50", "", "", ""])
    .map((v) => `"${v}"`)
    .join(";");
  const csv =
    "\ufeff" +
    `"Girokonto";"DE02 1203 0000 0000 2020 51"\n""\n` +
    `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
    `${zeile}\n`;
  await page
    .locator('input[type=file][aria-label="Kontoauszugsdateien"]')
    .setInputFiles([{ name: "ruecklage.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }]);
  await expect(page.getByText("ruecklage.csv: 1 neue Umsätze für Rücklagenkonto")).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  await page
    .getByRole("link", { name: /Kontoführung Rücklage/ })
    .first()
    .click();
  await warteAufSeite(page);
  await direktBuchen(panel);
  await panel.getByLabel("Buchen als").selectOption("kategorie");
  await waehleKategorie(panel.getByRole("combobox", { name: "Kategorie", exact: true }), "telefon");
  await mitServerAufrufen(page, () => panel.getByRole("button", { name: "Buchen", exact: true }).click());
  await expect(panel.getByText(/Direkt: Telefon \([0-9]{4}\)/)).toBeVisible();

  // Gebucht auf das Sachkonto des Kontos, nicht auf die Bank
  await go(`/konten/${sachkonto}`);
  await expect(page.getByRole("main")).toContainText("Kontoführung Rücklage");
  await expect(page.getByRole("main")).toContainText("4,50");

  // Nach der ersten Buchung ist das Sachkonto fest; Name und Zweck bleiben änderbar
  await go("/bank");
  await page
    .getByRole("navigation", { name: "Konten" })
    .getByRole("link", { name: /^Rücklagenkonto/ })
    .click();
  await page.getByRole("button", { name: "Aktionen für Rücklagenkonto" }).click();
  await page.getByRole("menuitem", { name: "Name und Zweck …" }).click();
  const dialog = page.getByRole("dialog", { name: "Name und Zweck" });
  await expect(dialog.getByLabel("Sachkonto")).toBeDisabled();
  await expect(dialog.getByLabel("Sachkonto").locator("option:checked")).toHaveText(`${sachkonto} Bank`);
  await expect(dialog.getByText(/^Fest, weil ein Umsatz des Kontos gebucht ist/)).toBeVisible();

  // Buchungen und Konten nennen den Namen des Kontos, nach dem Umbenennen den neuen, auch an der alten Buchung (#3761)
  const name = "Rücklagenkonto für Umsatzsteuer, Einkommensteuer und Gewerbesteuervorauszahlungsverrechnung";
  await dialog.getByLabel("Name des Kontos").fill(name);
  await mitServerAufrufen(page, () => dialog.getByRole("button", { name: "Speichern" }).click());
  await kontonamePruefen(sachkonto, `Bank (${name})`);
});

/** Kontenblatt, Saldenliste, Journal, manuelle Buchung und Schnellsuche, dazu am Handy ohne seitliches Scrollen (#3761) */
async function kontonamePruefen(sachkonto: string, bezeichnung: string) {
  await go(`/konten/${sachkonto}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${sachkonto} ${bezeichnung}`);
  await go("/konten");
  await expect(page.getByRole("row").filter({ hasText: sachkonto })).toContainText(bezeichnung);
  await go("/buchungen");
  const buchung = page.getByRole("row").filter({ hasText: "Telefon" }).filter({ hasText: sachkonto });
  await expect(buchung.first()).toContainText(bezeichnung);
  await buchung.first().getByRole("button", { name: "Buchungszeilen anzeigen" }).click();
  await expect(page.locator(".lines-row").filter({ hasText: sachkonto })).toContainText(bezeichnung);

  const groesse = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 812 });
  for (const pfad of ["/buchungen", "/konten", `/konten/${sachkonto}`]) {
    await go(pfad);
    await expect(page.getByRole("main")).toContainText(sachkonto);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), pfad).toBeLessThanOrEqual(375);
  }
  await page.setViewportSize(groesse);

  await go("/buchungen/neu");
  await page.getByRole("combobox", { name: "Konto Zeile 1" }).fill("Umsatzsteuer, Einkommensteuer");
  await expect(page.getByRole("option", { name: `${sachkonto} · ${bezeichnung}` })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Befehlspalette" });
  await palette.getByRole("combobox").fill("Gewerbesteuervorauszahlungsverrechnung");
  await expect(palette).toContainText(`${sachkonto} ${bezeichnung}`);
  await page.keyboard.press("Escape");
}

test("Kreditkarte: CSV mit eigener Spalte für die Richtung, danach „Vorzeichen umkehren“ (#521)", async () => {
  await go("/bank");
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  const neuesKonto = page.locator("form", { has: page.getByRole("button", { name: "Konto anlegen" }) });
  await neuesKonto.getByLabel("Name", { exact: true }).fill("Karte mit Richtung");
  await neuesKonto.getByLabel("Zweck").selectOption("kreditkarte");
  await neuesKonto.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(page.getByRole("navigation", { name: "Konten" }).locator('[aria-current="page"]')).toContainText("Karte mit Richtung");

  const upload = page.locator('input[type=file][aria-label="Kontoauszugsdateien"]');
  const dialog = page.getByRole("dialog", { name: "Spalten zuordnen" });
  const zuordnen = async (name: string, buffer: Buffer) => {
    await upload.setInputFiles([{ name, mimeType: "text/csv", buffer }]);
    await page.getByRole("button", { name: "Spalten zuordnen" }).click({ timeout: 30_000 });
  };
  await zuordnen("karte.csv", readFileSync(new URL("../../../packages/import/test-fixtures/kreditkarte-richtung.csv", import.meta.url)));
  await expect(dialog.getByLabel("Konto", { exact: true }).locator("option:checked")).toHaveText("Karte mit Richtung");
  // Betrag und Richtung sind vorgeschlagen; welcher Tag zählt, entscheidet die Person
  await expect(dialog.getByLabel("Richtung", { exact: true }).locator("option:checked")).toHaveText("CdtDbtInd – DBIT");
  await expect(dialog.getByRole("alert")).toHaveText("Ordne den Buchungstag einer Spalte zu.");
  const buchungstag = dialog.getByLabel("Buchungstag", { exact: true });
  await expect(buchungstag).toHaveAccessibleDescription(/^Bei Kreditkarten am besten der Tag des Einkaufs, gleich ab dem ersten Import/);
  await buchungstag.selectOption("0");
  await expect(dialog.getByRole("status")).toContainText("3 Umsätze, 1 Zeile mit Fehlern, die Haben nicht übernimmt. 2 Ausgänge, 1 Eingang.");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Zeile 5" })).toHaveText("Zeile 5: Die Richtung fehlt.");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Druckerpapier" })).toContainText("30.12.2025-119,00 €");

  // Das Vorzeichen lässt sich nur ohne Richtung umkehren; der Haken gilt danach nicht heimlich weiter
  const umkehren = dialog.getByLabel("Vorzeichen umkehren");
  await expect(umkehren).toHaveCount(0);
  await dialog.getByLabel("Richtung", { exact: true }).selectOption("");
  await umkehren.check();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Erstattung Bahnfahrt" })).toContainText("-40,00 €");
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByLabel("Richtung", { exact: true }).selectOption("6");
  await expect(umkehren).toHaveCount(0);
  await expect(dialog.getByText("„Vorzeichen umkehren“ entfällt: Eine zugeordnete Spalte sagt schon, was ein Ausgang ist.")).toBeVisible();
  await dialog.getByRole("button", { name: "3 Umsätze importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("karte.csv: 3 neue Umsätze für Karte mit Richtung. Spaltenzuordnung für Karte mit Richtung gespeichert.")).toBeVisible();
  // Die Umsatzliste schreibt das Minus typografisch (U+2212)
  await expect(page.locator(".tx-row", { hasText: "Papierhaus Muster GmbH" })).toContainText("\u2212119,00 €");
  await expect(page.locator(".tx-row", { hasText: "Reisebüro Beispiel GmbH" })).toContainText("40,00 €");

  // Andere Kopfzeile, Ausgaben ohne Minus
  await zuordnen("ohne-minus.csv", Buffer.from("Datum;Betrag;Zweck;Betrag gebucht\n15.01.2026;64,90;Bürobedarf;64,90\n16.01.2026;-12,00;Rückgabe;-12,00\n"));
  await expect(dialog.getByRole("listitem").filter({ hasText: "Bürobedarf" })).toHaveText("15.01.202664,90 €Bürobedarf");
  await expect(dialog.getByRole("status")).toContainText("2 Umsätze. 1 Ausgang, 1 Eingang.");
  // Die Zuordnung am Konto gilt für eine andere Kopfzeile: nichts, womit Haben vergleichen könnte
  const warnung = dialog.getByText(/^Richtung oder Vorzeichen sind anders als beim letzten Import in dieses Konto\./);
  await expect(warnung).toHaveCount(0);
  await umkehren.check();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Bürobedarf" })).toHaveText("15.01.2026-64,90 €Bürobedarf");
  await dialog.getByRole("button", { name: "2 Umsätze importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".tx-row", { hasText: "Bürobedarf" })).toContainText("\u221264,90 €");

  // Beim Ändern ist der Haken noch gesetzt. Ohne ihn warnt der Dialog
  await page.getByRole("button", { name: "Zuordnung ändern" }).last().click();
  await expect(umkehren).toBeChecked();
  // Ein anderer Zweck ändert nur die Dubletten, nicht das Vorzeichen
  await dialog.getByLabel("Verwendungszweck", { exact: true }).selectOption("");
  const dubletten = dialog.getByText("erkennt Haben dann nicht mehr als Dubletten");
  await expect(dubletten).toBeVisible();
  await expect(dubletten).toHaveText(/^Geändert gegenüber der gespeicherten Zuordnung:/);
  await expect(warnung).toHaveCount(0);
  // Beides geändert: beide Hinweise. Nur das Vorzeichen: Die Warnung dazu nennt die Dubletten schon
  await umkehren.uncheck();
  await expect(warnung).toBeVisible();
  await expect(dubletten).toBeVisible();
  await expect(dubletten).toHaveText(/^Außer Richtung oder Vorzeichen ist noch etwas geändert:/);
  expect(await axeVerstoesse(page)).toEqual([]);
  await dialog.getByLabel("Verwendungszweck", { exact: true }).selectOption("2");
  await expect(dubletten).toHaveCount(0);
  await expect(warnung).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();

  // Ein anderes Konto übernimmt weder den Satz noch den Haken der Karte; zurück auf der Karte gilt wieder ihre Zuordnung
  await page.getByRole("button", { name: "Zuordnung ändern" }).last().click();
  const konto = dialog.getByLabel("Konto", { exact: true });
  const vomLetztenImport = dialog.getByText("Zuordnung vom letzten Import in dieses Konto.");
  await expect(vomLetztenImport).toBeVisible();
  await expect(umkehren).toBeChecked();
  const zurueckgesetzt = /^Zu diesem Konto ist für diese Datei keine Zuordnung gespeichert, Haben zeigt deshalb den Vorschlag\./;
  await expect(konto).not.toHaveAccessibleDescription(zurueckgesetzt);
  await konto.selectOption({ label: "Konto ohne Format" });
  await expect(konto).toHaveAccessibleDescription(zurueckgesetzt);
  await expect(dialog.getByText(zurueckgesetzt)).toBeVisible();
  // Der Fokus bleibt im Feld: Nur die Live-Region sagt dem Screenreader, was sich geändert hat
  const ansage = dialog.locator('[aria-live="polite"]').filter({ hasText: zurueckgesetzt });
  await expect(ansage).toContainText("Prüfe in der Vorschau, ob Ausgänge ein Minus tragen.");
  await expect(vomLetztenImport).toHaveCount(0);
  await expect(umkehren).not.toBeChecked();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Bürobedarf" })).toHaveText("15.01.202664,90 €Bürobedarf");
  // Ohne gewähltes Konto sagt der Hinweis nichts
  await konto.selectOption("");
  await expect(dialog.getByText(zurueckgesetzt)).toHaveCount(0);
  await konto.selectOption({ label: "Karte mit Richtung" });
  await expect(dialog.getByText(zurueckgesetzt)).toHaveCount(0);
  await expect(vomLetztenImport).toBeVisible();
  await expect(umkehren).toBeChecked();
  // Am Betrag selbst etwas geändert: Der Haken der Karte bleibt, und am Haken steht, woher er kommt
  const vonDerKarte = /^„Vorzeichen umkehren“ kommt noch aus der Zuordnung des vorigen Kontos\. Prüfe in der Vorschau/;
  await dialog.getByLabel("Betrag", { exact: true }).selectOption("3");
  await expect(dialog.getByText(vonDerKarte)).toHaveCount(0);
  await konto.selectOption({ label: "Konto ohne Format" });
  await expect(umkehren).toBeChecked();
  await expect(umkehren).toHaveAccessibleDescription(vonDerKarte);
  await expect(dialog.getByRole("listitem").filter({ hasText: "Bürobedarf" })).toHaveText("15.01.2026-64,90 €Bürobedarf");
  expect(await axeVerstoesse(page)).toEqual([]);
  await umkehren.uncheck();
  await expect(dialog.getByText(vonDerKarte)).toHaveCount(0);
  await umkehren.check();
  await expect(dialog.getByText(vonDerKarte)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();

  // „Soll/Haben-Kennzeichen“ heißt auch ein Feld im DATEV-Buchungsstapel, mit anderer Bedeutung: Die Person ordnet es zu
  await zuordnen("kennzeichen.csv", Buffer.from("Datum;Betrag;Soll/Haben-Kennzeichen;Zweck\n20.01.2026;30,00;S;Porto\n21.01.2026;8,00;H;Gutschrift\n"));
  const richtung = dialog.getByLabel("Richtung", { exact: true });
  const kennzeichen = dialog.getByText(/^Prüfe die Vorschau: Ohne Richtung können Ausgänge als Eingänge ankommen\./);
  await expect(richtung).toHaveValue("");
  await expect(kennzeichen).toBeVisible();
  // Die Warnung steht schon beim Öffnen da; angesagt wird sie am Feld „Richtung“
  await expect(richtung).toHaveAccessibleDescription(/^Prüfe die Vorschau: .* wähle „Soll\/Haben-Kennzeichen“ als Richtung/);
  await expect(dialog.getByRole("status")).toContainText("2 Umsätze. 0 Ausgänge, 2 Eingänge.");
  expect(await axeVerstoesse(page)).toEqual([]);
  await richtung.selectOption("2");
  await expect(kennzeichen).toHaveCount(0);
  await expect(richtung).toHaveAccessibleDescription(/^Spalte mit Angaben wie DBIT\/CRDT/);
  await expect(dialog.getByRole("status")).toContainText("2 Umsätze. 1 Ausgang, 1 Eingang.");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
});

test("Nach dem Wechsel des Kontos importiert Haben, was der Dialog zeigt: ohne „Vorzeichen umkehren“ der Karte (#521)", async () => {
  await go("/bank");
  // Mit Haken in die Karte importiert; die Datei gehört aber zum anderen Konto und schreibt Ausgänge mit Minus
  await page.locator('input[type=file][aria-label="Kontoauszugsdateien"]').setInputFiles([
    {
      name: "falsches-konto.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Datum;Betrag;Zweck;Filiale\n22.01.2026;-20,00;Werkzeug;7\n23.01.2026;35,00;Pfand;7\n"),
    },
  ]);
  await page.getByRole("button", { name: "Spalten zuordnen" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Spalten zuordnen" });
  const konto = dialog.getByLabel("Konto", { exact: true });
  const umkehren = dialog.getByLabel("Vorzeichen umkehren");
  await konto.selectOption({ label: "Karte mit Richtung" });
  await umkehren.check();
  await dialog.getByRole("button", { name: "2 Umsätze importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("falsches-konto.csv: 2 neue Umsätze für Karte mit Richtung.")).toBeVisible();
  // Die Liste kommt mit den Konten neu. Wählt man das Konto vorher, lädt der Dialog die gerade gespeicherte Zuordnung nicht nach
  await expect(page.locator(".tx-row", { hasText: "Werkzeug" })).toBeVisible();

  await page.getByRole("button", { name: "Zuordnung ändern" }).click();
  await konto.selectOption({ label: "Karte mit Richtung" });
  await expect(dialog.getByText("Zuordnung vom letzten Import in dieses Konto.")).toBeVisible();
  await expect(umkehren).toBeChecked();
  await konto.selectOption({ label: "Konto ohne Format" });
  await expect(umkehren).not.toBeChecked();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Werkzeug" })).toContainText("-20,00 €");
  await dialog.getByRole("button", { name: "2 Umsätze importieren" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("falsches-konto.csv: 2 neue Umsätze für Konto ohne Format. Spaltenzuordnung für Konto ohne Format gespeichert.")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Konten" })
    .getByRole("link", { name: /^Konto ohne Format/ })
    .click();
  // Erst wenn die Umsätze der Karte weg sind, gehört die Zeile zum neuen Konto
  await expect(page.locator(".tx-row", { hasText: "Papierhaus Muster GmbH" })).toHaveCount(0);
  await expect(page.locator(".tx-row", { hasText: "Werkzeug" })).toContainText("\u221220,00 €");
  await expect(page.locator(".tx-row", { hasText: "Pfand" })).toContainText("35,00 €");
  await expect(page.locator(".tx-row", { hasText: "Pfand" })).not.toContainText("\u2212");
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/bank"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
