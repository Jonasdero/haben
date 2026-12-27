import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { type DkbZeile, dkbCsv, uebertragAnlegen, umbuchungOhneKlick, zeileBestaetigen } from "./bank-bestaetigen-schritte.ts";
import { erwarteOffen, filtern, wegWaehlen } from "./bank-panel.ts";
import { databaseUrlFuer, portFuer } from "./durchlaeufe.ts";
import { einrichten } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/**
 * Vorschläge der Bankliste gemeinsam bestätigen (#1440): Markieren mit Klick und Leertaste, Bestätigen bucht alle
 * markierten Umsätze auf einmal; Umsätze ohne Vorschlag haben kein Markierfeld. Dazu der Fortschritt über der Liste
 * (#1253): Zahl der offenen Umsätze, „Nächsten offenen“ und nach dem letzten Umsatz der nächste Schritt. Einen Umsatz
 * direkt in seiner Zeile bestätigen (#1631) steht in bank-bestaetigen-schritte.ts.
 */

const DURCHLAUF = "bank-bestaetigen";
const ACTOR = "system:bank-bestaetigen-e2e";
const ZEILEN: DkbZeile[] = [
  ["13.10.26", "Erika Beispiel", "Reparatur eins", "119,00"],
  ["14.10.26", "Erika Beispiel", "Reparatur zwei", "119,00"],
  ["15.10.26", "Erika Beispiel", "Reparatur drei", "119,00"],
  ["15.10.26", "Erika Beispiel", "Reparatur vier", "119,00"],
  ["16.10.26", "Unbekannt AG", "Etwas anderes", "42,00"],
];

/** Fünf Eingänge; die ersten beiden von Erika Beispiel sind von Hand auf „Erlöse 19 %“ gebucht, daraus lernt Haben den Vorschlag für die nächsten beiden */
async function umsaetzeAnlegen() {
  const url = databaseUrlFuer(DURCHLAUF);
  if (!new URL(url).pathname.endsWith("bank_bestaetigen_e2e")) throw new Error("Eigene E2E-Datenbank fehlt.");
  Object.assign(process.env, {
    DATABASE_URL: url,
    BETTER_AUTH_URL: `http://localhost:${portFuer(DURCHLAUF)}`,
    BETTER_AUTH_SECRET: "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  });
  const bank = await import("../src/server/modules/bank/index.ts");
  await bank.importStatement(ACTOR, dkbCsv(ZEILEN), null);
  for (const purpose of ["Reparatur eins", "Reparatur zwei"]) await erloeseBuchen(purpose, 119_00);
}

/** Bucht den Umsatz mit diesem Verwendungszweck von Hand auf „Erlöse 19 %“; die Datenbank bleibt offen bis zum Ende der Datei */
async function erloeseBuchen(purpose: string, amount: number) {
  const { db, schema } = await import("../src/server/db/index.ts");
  const bank = await import("../src/server/modules/bank/index.ts");
  const rows = await db.select({ id: schema.bankTransactions.id, purpose: schema.bankTransactions.purpose }).from(schema.bankTransactions);
  const id = rows.find((r) => r.purpose === purpose)?.id;
  if (!id) throw new Error(`Umsatz fehlt: ${purpose}`);
  await bank.allocate(ACTOR, { kind: "kategorie", transactionId: id, amount, kategorie: { kategorie: "erloese", steuersatz: 1900 } });
}

/** Ein Auszahlungspaar mit einem Konto „Anderer Zahlungsdienstleister“, dessen Gegenpartei Haben nicht erkennt (#2094): Ausgang auf der Bank, Eingang dort */
async function auszahlungSonstigeAnlegen() {
  const { db, schema } = await import("../src/server/db/index.ts");
  const bank = await import("../src/server/modules/bank/index.ts");
  const konto = await bank.createProviderAccount(ACTOR, { name: "Marktplatz Test", provider: "sonstige" });
  const [geschaeft] = await db.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.iban, "DE12120300001234567890"));
  const anlegen = async (bankAccountId: string, amount: number, name: string, nummer: string) => {
    const [quelle] = await db
      .insert(schema.bankImports)
      .values({ bankAccountId, filename: `frei-${nummer}`, sha256: `frei-${nummer}`, format: "enablebanking", added: 1, skipped: 0 })
      .returning({ id: schema.bankImports.id });
    await db.insert(schema.bankTransactions).values({
      bankAccountId,
      importId: quelle!.id,
      bookingDate: "2026-10-22",
      amount,
      counterpartyName: name,
      purpose: "Freie Auszahlung Marktplatz",
      dedupHash: `frei-${nummer}`,
    });
  };
  await anlegen(geschaeft!.id, -75_00, "Marktplatz Test GmbH", "bank");
  await anlegen(konto.id, 75_00, "Auszahlung", "konto");
}

/** Aktivitätenexport von PayPal mit einer Zahlung von 595,00 € samt Gebühr, die nur die Bestellnummer nennt (#3714) */
function paypalCsv(bestellnummer: string) {
  const kopf = '"Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net","Transaction ID","Subject"';
  const zahlung = `"2026-10-23","10:00:00","CEST","Erika Beispiel","Express Checkout payment","Completed","EUR","595.00","-15.00","580.00","9XY12345AB678901C","Bestellung ${bestellnummer}"`;
  return { bytes: new TextEncoder().encode(`${kopf}\n${zahlung}`), filename: "paypal.csv" };
}

/** Eine festgeschriebene, offene Rechnung über 595,00 € (#3561), angelegt wie im Modul; gibt die Rechnungsnummer zurück */
async function offeneRechnungAnlegen(name = "Lindenhof Studio GmbH", bestellnummer = ""): Promise<string> {
  const contacts = await import("../src/server/modules/stammdaten/contacts.ts");
  const invoices = await import("../src/server/modules/rechnungen/index.ts");
  const { kleinunternehmerStand } = await import("../src/server/modules/auswertungen/test-umsatz-stand.ts");
  const kunde = await contacts.createContact(ACTOR, {
    kundennummer: "",
    name,
    strasse: "Lindenweg 3",
    plz: "10115",
    ort: "Berlin",
    land: "DE",
    email: "buchhaltung@lindenhof.example",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
  });
  const entwurf = await invoices.createDraft(ACTOR, {
    contactId: kunde.id,
    issueDate: "2026-10-05",
    serviceFrom: null,
    serviceTo: null,
    paymentTermDays: 14,
    format: "zugferd",
    note: "",
    buyerOrderReference: bestellnummer,
    lines: [{ description: "Fotoproduktion", quantity: 1000, unit: "Psch.", unitPrice: 50_000, taxRate: 1900 }],
  });
  const rechnung = await invoices.finalizeInvoice(ACTOR, entwurf.id, kleinunternehmerStand);
  return rechnung.number ?? "";
}

test.afterAll(async () => {
  const { closeDatabase } = await import("../src/server/db/index.ts");
  await closeDatabase();
});

test("Vorschläge markieren (Klick, Leertaste) und gemeinsam bestätigen", async ({ page }) => {
  await einrichten(page);
  await umsaetzeAnlegen();

  // Fortschritt (#1253): drei Umsätze offen; die Zahl steht am Filter, nicht noch einmal über der Liste (#1974).
  // „Nächsten offenen“ springt vom gewählten zum folgenden
  const panel = page.getByRole("complementary", { name: "Zuordnung" });
  const offenGilt = (anzahl: number) => page.getByRole("button", { name: `Filter: Offen · ${anzahl}`, exact: true });
  await gehe(page, "/bank");
  await expect(offenGilt(3)).toBeVisible();
  await expect(page.getByText(/noch offen$/)).toHaveCount(0);
  await expect(page.locator(".tx-row.selected")).toContainText("Etwas anderes");
  // J und K wechseln den Umsatz und nehmen den Fokus mit; die Übersicht nennt Enter, solange „Zuordnen“ dasteht (#2453)
  await page.locator(".tx-row.selected").focus();
  await page.keyboard.press("j");
  await expect(page.locator(".tx-row.selected")).not.toContainText("Etwas anderes");
  await expect(page.locator(".tx-row.selected")).toBeFocused();
  await page.keyboard.press("k");
  await expect(page.locator(".tx-row.selected")).toContainText("Etwas anderes");
  await page.keyboard.press("?");
  const kuerzel = page.getByRole("dialog", { name: "Tastenkürzel" });
  await expect(kuerzel.getByText("Umsatz zuordnen")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(kuerzel).toBeHidden();
  await wegWaehlen(panel, "Nächsten offenen");
  await expect(page.locator(".tx-row.selected")).toContainText("Reparatur vier");
  await expect(page.locator(".tx-row.selected")).toBeFocused();

  // Noch bevor die Tipp-Pause endet, wechselt der Knopf den Filter. Die Suche war schon vorher leer (#2242).
  await gehe(page, "/bank?filter=zugeordnet");
  const jetzt = Date.now();
  await page.clock.install({ time: jetzt });
  await page.clock.pauseAt(jetzt + 1000);
  await page.getByLabel("Umsätze durchsuchen").fill("Rheinpixel");
  await panel.getByRole("button", { name: "Nächsten offenen" }).click();
  await page.clock.runFor(350);
  await page.clock.resume();
  await expect(offenGilt(3)).toBeVisible();
  await expect(page.getByLabel("Umsätze durchsuchen")).toHaveValue("");
  await expect(page).not.toHaveURL(/suche=/);

  // Suche mit nur einem Treffer im Filter „Offen“: Offen sind drei, also führt der Weg zurück zu allen offenen
  await gehe(page, "/bank?suche=Unbekannt");
  await expect(offenGilt(1)).toBeVisible();
  await erwarteOffen(page, 3);
  await wegWaehlen(panel, "Nächsten offenen");
  await expect(page).not.toHaveURL(/suche=/);
  // Das Suchfeld ist mit geleert, sonst setzte es die Suche kurz darauf wieder ein
  await expect(page.getByLabel("Umsätze durchsuchen")).toHaveValue("");
  await expect(page.locator(".tx-row")).toHaveCount(3);

  // Schmales Handy: Mit langem Filtertext weichen Suche und Text, der Kalender bleibt frei und nichts rollt waagrecht
  const breite = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 720 });
  await gehe(page, "/bank?filter=alle");
  await filtern(page, "Abgänge");
  const filter = page.getByRole("button", { name: /^Filter: Alle, Abgänge/ });
  const rechts = await filter.evaluate((e) => e.getBoundingClientRect().right);
  const kalender = await page.getByRole("button", { name: "Zeitraum wählen" }).evaluate((e) => e.getBoundingClientRect().left);
  expect(rechts).toBeLessThanOrEqual(kalender);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  if (breite) await page.setViewportSize(breite);

  await gehe(page, "/bank?filter=alle");

  const zeile = (zweck: string) => page.locator(".tx-wrap").filter({ hasText: zweck });
  const markierfeld = (zweck: string) => zeile(zweck).getByRole("checkbox");

  // Vorschlag mit Markierfeld nur dort, wo er ohne Rückfrage buchbar ist
  await expect(zeile("Reparatur drei")).toContainText("Vorschlag: Erlöse 19 %");
  await expect(zeile("Reparatur vier")).toContainText("Vorschlag: Erlöse 19 %");
  await expect(zeile("Etwas anderes")).not.toContainText("Vorschlag:");
  await expect(markierfeld("Etwas anderes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /bestätigen$/ })).toHaveCount(0);

  // Ein Umsatz mit Klick, der andere mit der Leertaste auf der Zeile
  await markierfeld("Reparatur drei").check();
  // Ein Teil markiert: „alle markieren“ steht dazwischen, mit allen ist es an
  const alle = page.locator(".tx-kopf").getByRole("checkbox");
  await expect(alle).toBeChecked({ indeterminate: true });
  await zeile("Reparatur vier").getByRole("link").focus();
  await page.keyboard.press("Space");
  await expect(markierfeld("Reparatur vier")).toBeChecked();
  await expect(alle).toBeChecked();
  await expect(page.getByRole("button", { name: "2 bestätigen" })).toBeEnabled();

  // Gebucht wird erst mit dem Klick auf „bestätigen“
  await expect(zeile("Reparatur drei")).not.toContainText("Zugeordnet");
  await page.getByRole("button", { name: "2 bestätigen" }).click();
  await expect(page.getByText("2 Umsätze bestätigt und gebucht.")).toBeVisible();
  await expect(zeile("Reparatur drei")).toContainText("Zugeordnet");
  await expect(zeile("Reparatur vier")).toContainText("Zugeordnet");
  await expect(zeile("Etwas anderes")).not.toContainText("Zugeordnet");
  await expect(page.getByRole("button", { name: /bestätigen/ })).toHaveCount(0);

  // Ein Umsatz bleibt offen: Der gewählte ist der einzige, also gibt es keinen „nächsten“
  await gehe(page, "/bank");
  await expect(offenGilt(1)).toBeVisible();
  await panel.getByRole("button", { name: "Weitere Möglichkeiten" }).click();
  await expect(page.getByRole("menuitem", { name: "Aufteilen" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Nächsten offenen" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Alles zugeordnet: kein Zähler mehr, dafür der nächste Schritt
  await erloeseBuchen("Etwas anderes", 42_00);
  await gehe(page, "/bank");
  await expect(page.getByText("Alles zugeordnet.")).toBeVisible();
  await expect(page.getByText("noch offen")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nächsten offenen" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Belege prüfen" })).toHaveAttribute("href", "/belege?status=pruefen");
  await expect(page.getByRole("link", { name: "Voranmeldung prüfen" })).toHaveAttribute("href", "/umsatzsteuer");

  await test.step("Im Journal beide Suchfelder kurz nacheinander ausfüllen", async () => {
    await gehe(page, "/buchungen?jahr=2026&monat=10");
    const text = page.getByLabel("Buchungen durchsuchen");
    const konto = page.getByLabel("Kontonummer");
    await expect(text).toBeVisible();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await text.fill("Reparatur");
    await page.clock.runFor(150);
    await konto.fill("1200");
    await page.clock.runFor(170);
    await expect(page).toHaveURL(/suche=Reparatur/);
    await page.clock.resume();
    await expect(page).toHaveURL(/konto=(%22)?1200/);
    await expect(konto).toHaveValue("1200");
    await expect(text).toHaveValue("Reparatur");
  });

  await test.step("Einen Vorschlag direkt in der Zeile bestätigen, mit Klick und Enter (#1631)", () => zeileBestaetigen(page, ACTOR));

  await test.step("Eindeutigen Zahlungseingang ohne Klick zuordnen, wenn am Konto eingeschaltet (#3561)", async () => {
    const nummer = await offeneRechnungAnlegen();
    // Noch gibt es nur das Girokonto; nach dem Übertrag im nächsten Schritt hieße ein zweites Konto genauso
    await gehe(page, "/bank?filter=alle");
    await page.getByRole("button", { name: "Aktionen für Girokonto" }).click();
    await page.getByRole("menuitem", { name: "Name und Zweck …" }).click();
    const dialog = page.getByRole("dialog", { name: "Name und Zweck" });
    const automatik = dialog.getByRole("checkbox", { name: "Eindeutige Zahlungseingänge und Rücklastschriften automatisch zuordnen" });
    await expect(automatik).not.toBeChecked();
    // Am Bankkonto bucht derselbe Haken auch eindeutige Rücklastschriften (#3603)
    await expect(automatik).toHaveAccessibleDescription(/Lastschrift aus Haben eindeutig zurück.*Rechnung ist danach wieder offen/);
    await automatik.check();
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog).toBeHidden();

    // Der Import ordnet den Eingang gleich zu: Betrag genau offen, vollständige Rechnungsnummer im Verwendungszweck. Der
    // Tag liegt vor dem Übertrag vom 20.10., den der nächste Schritt importiert
    const bank = await import("../src/server/modules/bank/index.ts");
    await bank.importStatement(ACTOR, dkbCsv([["17.10.26", "Lindenhof Studio GmbH", `Rechnung ${nummer}`, "595,00"]]), null);
    await gehe(page, "/bank?filter=alle");
    const eingang = zeile(`Rechnung ${nummer}`);
    await expect(eingang).toContainText("automatisch zugeordnet");
    // Das Kennzeichen steht ganz da und verschwindet nicht hinter dem gekürzten Verwendungszweck
    const kennzeichen = eingang.getByText(/automatisch zugeordnet/);
    await expect(kennzeichen).toBeVisible();
    expect(await kennzeichen.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(eingang).toContainText("Zugeordnet");
    await eingang.locator(".tx-row").click();
    await expect(page.getByRole("complementary", { name: "Zuordnung" }).getByText(/· automatisch zugeordnet/)).toBeVisible();
  });

  await test.step("Geldtransit zwischen eigenen Konten sammelweise bestätigen (#2856)", async () => {
    await uebertragAnlegen(ACTOR);
    // Ohne `konto=alle` zeigt die Seite nur ein Konto, der Übertrag steht aber auf zweien
    await gehe(page, "/bank?konto=alle&filter=alle");
    const seiten = page.locator(".tx-wrap").filter({ hasText: "Uebertrag Ruecklage" });
    await expect(seiten).toHaveCount(2);
    // Beide Seiten zeigen den Vorschlag und lassen sich markieren
    await expect(seiten.first()).toContainText("Vorschlag: Geldtransit mit");
    await expect(seiten.last()).toContainText("Vorschlag: Geldtransit mit");
    await seiten.first().getByRole("checkbox").check();
    await page.getByRole("button", { name: "1 bestätigen" }).click();
    // Ein Haken genügt: Haben bucht beide Seiten
    await expect(page.getByText("2 Umsätze bestätigt und gebucht.")).toBeVisible();
    await expect(seiten.first()).toContainText("Zugeordnet");
    await expect(seiten.last()).toContainText("Zugeordnet");
  });

  await test.step("Umbuchung ohne Klick, wenn beide Konten den Haken haben (#4057)", () => umbuchungOhneKlick(page, ACTOR));

  await test.step("Gegenbuchung bei „Anderer Zahlungsdienstleister“ selbst wählen (#2094)", async () => {
    await auszahlungSonstigeAnlegen();
    await gehe(page, "/bank?konto=alle&filter=alle");
    const seiten = page.locator(".tx-wrap").filter({ hasText: "Freie Auszahlung Marktplatz" });
    await expect(seiten).toHaveCount(2);
    // Das Konto hat kein Muster für die Gegenpartei: kein Vorschlag, die Wahl steht am Umsatz
    await expect(seiten.first()).not.toContainText("Vorschlag:");
    await seiten.first().locator(".tx-row").click();
    await expect(panel.getByText("Geldtransit mit eigenem Konto")).toBeVisible();
    // Ohne Wahl meldet der Druck, was fehlt, statt zu buchen
    await panel.getByRole("button", { name: "Beide Seiten als Geldtransit buchen" }).click();
    await expect(panel.getByText(/fehlt/)).toBeVisible();
    await expect(seiten.first()).not.toContainText("Zugeordnet");
    // Die Notiz aus „Direkt buchen“ geht mit (#2438)
    await wegWaehlen(panel, "Direkt buchen");
    await panel.getByLabel("Notiz (optional)").fill("Auszahlung Oktober");
    await panel.getByLabel("Gegenbuchung auf einem anderen Konto").selectOption({ index: 1 });
    await panel.getByRole("button", { name: "Beide Seiten als Geldtransit buchen" }).click();
    await expect(seiten.first()).toContainText("Zugeordnet");
    await expect(seiten.last()).toContainText("Zugeordnet");
    await expect(panel.getByText("Notiz: Auszahlung Oktober")).toBeVisible();
  });

  await test.step("Kundenzahlung beim Zahlungsdienstleister ohne Klick zuordnen, die Gebühr bleibt offen (#3714)", async () => {
    const nummer = await offeneRechnungAnlegen("Nordwerk Software GmbH", "4000123456");
    const bank = await import("../src/server/modules/bank/index.ts");
    const { id: kontoId } = await bank.createProviderAccount(ACTOR, { name: "PayPal", provider: "paypal" });
    await gehe(page, `/bank?filter=alle&konto=${kontoId}`);
    await page.getByRole("button", { name: "Aktionen für PayPal" }).click();
    await page.getByRole("menuitem", { name: "Name und Zweck …" }).click();
    const dialog = page.getByRole("dialog", { name: "Name und Zweck" });
    const automatik = dialog.getByRole("checkbox", { name: "Eindeutige Zahlungseingänge automatisch zuordnen" });
    await expect(automatik).not.toBeChecked();
    await expect(automatik).toHaveAccessibleDescription(/Bestellnummer.*Die Gebühr bucht Haben dabei nicht/);
    await automatik.check();
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog).toBeHidden();

    await bank.importStatement(ACTOR, paypalCsv("4000123456"), kontoId);
    await gehe(page, `/bank?filter=alle&konto=${kontoId}`);
    const zahlung = page.locator(".tx-wrap").filter({ hasText: "automatisch zugeordnet" });
    await expect(zahlung).toHaveCount(1);
    await expect(zahlung).toContainText("595,00");
    await zahlung.locator(".tx-row").click();
    await expect(panel.getByText(nummer)).toBeVisible();
    // Die Gebühr steht jetzt als eigene, offene Zeile da
    await gehe(page, `/bank?filter=offen&konto=${kontoId}`);
    await expect(page.locator(".tx-row")).toHaveCount(1);
    await expect(page.locator(".tx-row")).toContainText(/Gebühr.*15,00/);
  });
});
