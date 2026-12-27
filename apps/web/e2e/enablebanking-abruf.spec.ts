import { addDays } from "@haben/core";
import { expect, type Locator, type Page, test } from "@playwright/test";
import type postgres from "postgres";
import { formatDate } from "../src/lib/format.ts";
import { testClient } from "../src/server/test-db-client.ts";
import { currentDay } from "./daten.ts";
import { databaseUrlFuer, EB_ABRUF_PORT, portFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, bankVerbinden, bestaetigen, dkb, durchlaufSeite, einrichten, kontoVerbinden } from "./einrichtung.ts";
import { type EbUmsatz, type EnableBankingAttrappe, enableBankingAttrappe } from "./enablebanking-attrappe.ts";
import { gehe, mitServerAufrufen } from "./warten.ts";

/**
 * Kontoabruf über Enable Banking (#2099) in eigener, leerer Datenbank (Projekt „enablebanking-abruf“, e2e/durchlaeufe.ts):
 * Zugang speichern, bei der Bank ablehnen und freigeben, danach „Jetzt abrufen“ an der Zeile unter Verbindungen und im
 * Seitenkopf der Bankseite sowie „Alle abrufen“ an beiden Orten, ohne dass etwas doppelt ankommt (den Knopf am Status
 * „Veraltet“ prüfen die Tests nicht); ein Konto mit Umsätzen aus einer Datei, eine widerrufene Zustimmung, Trennen und eine
 * gelungene Freigabe nach abgelehnten (#3964). Die API baut enablebanking-attrappe.ts nach. Die Wahl unter mehreren Konten
 * prüft eb-kontenwahl.spec.ts.
 */

test.describe.configure({ mode: "serial" });

const GIRO = "DE12500105170648489890";
const ZWEITKONTO = "DE02120300000000202051";
/** Tag relativ zu heute in Deutschland; darf auch im Vorjahr liegen, weil der erste Abruf ab AB fragt und nicht ab Jahresbeginn */
const tag = (offset: number) => addDays(currentDay(), offset);
/** „Umsätze abrufen ab“ bei der Testbank */
const AB = tag(-40);

/** Folgeabrufe beginnen sieben Tage vor dem letzten Abruf: Bis auf die Miete liefert die Bank jeden Umsatz jedes Mal wieder */
const MIETE: EbUmsatz = { tag: tag(-20), betrag: "-595.00", name: "Hausverwaltung Nord", zweck: "Miete Büro", ref: "G1" };
const RECHNUNG: EbUmsatz = { tag: tag(-5), betrag: "1190.00", name: "Muster GmbH", zweck: "Rechnung RE-2026-0042", ref: "G2" };
const OHNE_REFERENZ: EbUmsatz = { tag: tag(-3), betrag: "-12.90", name: "Parkhaus Mitte", zweck: "Kartenzahlung" };
const VORGEMERKT: EbUmsatz = { tag: tag(-1), betrag: "-49.99", name: "Telefon Beispiel GmbH", zweck: "Mobilfunk", ref: "G3", vorgemerkt: true };
const testbank = {
  name: "Testbank",
  tage: 90,
  konten: [
    {
      key: "giro",
      iban: GIRO,
      produkt: "Girokonto",
      umsaetze: [{ tag: tag(-41), betrag: "-1.00", name: "Vor dem Abruf", zweck: "nicht holen", ref: "G0" }, MIETE, RECHNUNG, OHNE_REFERENZ, VORGEMERKT],
    },
  ],
};
/** Zwei Umsätze stehen schon in der Datei, von der Bank mit anderem Text; nur der dritte ist neu */
const zweitbank = {
  name: "Zweitbank",
  tage: 10,
  konten: [
    {
      key: "zweitkonto",
      iban: ZWEITKONTO,
      produkt: "Geschäftskonto",
      umsaetze: [
        { tag: tag(-12), betrag: "20.00", name: "Kundin Eins", zweck: "SEPA Gutschrift Eins", ref: "Z1" },
        { tag: tag(-11), betrag: "20.00", name: "Kundin Zwei", zweck: "SEPA Gutschrift Zwei", ref: "Z2" },
        { tag: tag(-4), betrag: "-7.50", name: "Porto Beispiel", zweck: "Briefmarken", ref: "Z3" },
      ],
    },
  ],
};

let page: Page;
let pageErrors: string[] = [];
let api: EnableBankingAttrappe;

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  api = await enableBankingAttrappe({
    port: EB_ABRUF_PORT,
    rueckleitung: `http://localhost:${portFuer("enablebanking-abruf")}/api/bank/callback`,
    banken: [testbank, zweitbank],
  });
});

test.afterAll(async () => {
  await page.context().close();
  await api?.schliessen();
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

async function mitDatenbank<T>(arbeit: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = testClient(databaseUrlFuer("enablebanking-abruf"), { max: 1, onnotice: () => {} });
  try {
    return await arbeit(sql);
  } finally {
    await sql.end();
  }
}

/** Umsätze eines Kontos in Haben, der älteste zuerst; ein doppelt angelegter stünde zweimal darin */
const umsaetzeInHaben = (iban: string) =>
  mitDatenbank(async (sql) => [
    ...(await sql<{ tag: string; cent: number; name: string; zweck: string }[]>`select t.booking_date::text as tag, t.amount::int as cent,
      t.counterparty_name as name, t.purpose as zweck from bank_transactions t join bank_accounts a on a.id = t.bank_account_id
      where a.iban = ${iban} order by t.booking_date, t.amount`),
  ]);
const gebucht = (...umsaetze: EbUmsatz[]) => umsaetze.map(({ tag, betrag, name, zweck }) => ({ tag, cent: Math.round(Number(betrag) * 100), name, zweck }));
/** Was Haben für ein Konto fragt: alle Seiten der Umsätze ab `von`, je Seite zwei Umsätze, dann den Kontostand */
const abrufVon = (key: string, von: string, seiten: number) => [
  ...Array.from({ length: seiten }, (_, i) => `Umsätze ${key} ${von} bis ${currentDay()}${i > 0 ? `, ab ${i * 2 + 1}` : ""}`),
  `Kontostand ${key}`,
];

const abruf = () => page.getByRole("region", { name: "Automatischer Abruf" });
/** Rückmeldung über den Konten; andere Statusmeldungen dürfen daneben stehen */
const meldung = (text: string) => abruf().getByRole("status").filter({ hasText: text });
const zeile = (text: string) => page.getByRole("region", { name: "Banken", exact: true }).locator("tbody tr").filter({ hasText: text });
const kopf = () => page.locator(".page-head");
const zuVerbindungen = () => gehe(page, "/einstellungen?bereich=bank");

/** Bankseite mit gewähltem Konto oder „Alle Konten“ */
async function bankseite(konto: string) {
  await gehe(page, "/bank");
  const kachel = page.getByRole("navigation", { name: "Konten" }).getByRole("link", { name: new RegExp(`^${konto}`) });
  await kachel.click();
  await expect(kachel).toHaveAttribute("aria-current", "page");
}

/** Führt die Aktion aus und gibt zurück, was Haben dabei bei der nachgebauten API gefragt hat, nachdem die Meldung steht */
async function gefragt(aktion: () => Promise<unknown>, text: string): Promise<string[]> {
  api.anfragen.length = 0;
  await aktion();
  await expect(meldung(text)).toBeVisible();
  return [...api.anfragen];
}

/** „Bank hinzufügen › Enable Banking“ bis zur Seite der Bank */
async function zurBank(bank: string, ab?: string) {
  await bankVerbinden(page, "Online-Banking über Enable Banking (PSD2)");
  await page.getByLabel("Bank", { exact: true }).selectOption(bank);
  if (ab) await page.getByLabel("Umsätze abrufen ab").fill(ab);
  await page.getByRole("button", { name: "Weiter zur Bank" }).click();
  await expect(page.getByRole("heading", { name: `${bank}: Zugriff freigeben?` })).toBeVisible();
}

/** Klickt auf der Seite der Bank und wartet, bis sie zu Haben zurückgeleitet hat */
async function beiDerBank(wahl: "Freigeben" | "Ablehnen", ergebnis: "ok" | "fehler") {
  await page.getByRole("link", { name: wahl }).click();
  await page.waitForURL(/\/bank\?.*abruf=/);
  // Bei einem anderen Ergebnis steht der Grund in der Adresse
  expect(page.url()).toContain(`abruf=${ergebnis}`);
}

/** Das Menü `⋯` bietet weder einen Abruf noch einen Dateiimport an; andere Punkte dürfen dazukommen */
async function menueOhneAbruf(menue: Locator) {
  await expect(menue).toBeVisible();
  await expect(menue.getByRole("menuitem", { name: /abrufen/i })).toHaveCount(0);
  await expect(menue.getByRole("menuitem", { name: /datei/i })).toHaveCount(0);
}

test("Zugang: Ein fremder Schlüssel wird abgelehnt, der richtige geprüft und verschlüsselt gespeichert", async () => {
  await einrichten(page);
  await zuVerbindungen();
  const karte = page.getByRole("form", { name: "Automatischer Kontoabruf" });
  await karte.getByRole("button", { name: "Automatischer Kontoabruf", exact: true }).click();
  const gespeichert = () =>
    mitDatenbank(async (sql) => [...(await sql<{ id: string; ciphertext: Buffer }[]>`select application_id as id, ciphertext from enable_banking_settings`)]);

  await karte.getByLabel("Privater Schlüssel (.pem)").setInputFiles(api.schluesseldatei(true));
  await karte.getByRole("button", { name: "Prüfen und speichern" }).click();
  await expect(karte.getByText("Enable Banking lehnt den Zugang ab: Zugriff abgelehnt: Invalid JWT.")).toBeVisible();
  expect(await gespeichert()).toEqual([]);

  const datei = api.schluesseldatei();
  await karte.getByLabel("Privater Schlüssel (.pem)").setInputFiles(datei);
  await karte.getByRole("button", { name: "Prüfen und speichern" }).click();
  await expect(karte.getByText("Zugang geprüft und verschlüsselt gespeichert")).toBeVisible();
  expect(api.anfragen).toEqual(["GET /aspsps abgelehnt", "GET /aspsps"]);
  const [zugang, ...weitere] = await gespeichert();
  expect(weitere).toEqual([]);
  // Die Application ID liest Haben aus dem Dateinamen
  expect(zugang!.id).toBe(api.anwendung);
  expect(zugang!.ciphertext.length).toBeGreaterThan(datei.buffer.length);
  expect(zugang!.ciphertext.includes("PRIVATE KEY")).toBe(false);
});

test("Lehnt die Bank die Freigabe ab, steht der Grund an der Verbindung, und Haben legt kein Konto an", async () => {
  api.anfragen.length = 0;
  await zurBank("Testbank");
  await beiDerBank("Ablehnen", "fehler");
  await expect(meldung("Die Freigabe wurde bei der Bank abgelehnt.")).toBeVisible();
  expect(api.anfragen).toEqual(["GET /aspsps", "POST /auth"]);
  expect(await mitDatenbank(async (sql) => [...(await sql`select name from bank_accounts`)])).toEqual([]);

  await zuVerbindungen();
  await expect(zeile("Testbank").locator(".verbindung-kennung")).toHaveText("Abruf · kein Konto in Haben");
  await expect(zeile("Testbank").locator(".spalte-status")).toContainText("Fehlgeschlagen");
  await expect(zeile("Testbank").locator(".spalte-status")).toContainText("Die Freigabe wurde bei der Bank abgelehnt.");
  await zeile("Testbank").getByRole("button", { name: "Weitere Aktionen für Testbank" }).click();
  await page.getByRole("menuitem", { name: "Trennen" }).click();
  await bestaetigen(page, "Trennen");
  await expect(zeile("Testbank")).toHaveCount(0);
});

test("Freigabe mit Rückleitung: legt das Konto an und holt ab dem gewählten Tag alle gebuchten Umsätze", async () => {
  api.anfragen.length = 0;
  await zurBank("Testbank", AB);
  // Eine Rückleitung mit fremdem `state` nimmt Haben nicht an, und sie verbraucht die eigene nicht
  const fremd = await page.request.get(`/api/bank/callback?${new URLSearchParams({ state: "fremd", code: "fremd" })}`, { maxRedirects: 0 });
  expect(new URL(fremd.headers().location!, page.url()).searchParams.get("meldung")).toContain("Unbekannte, abgelaufene oder schon verwendete Freigabe.");
  await beiDerBank("Freigeben", "ok");
  await expect(meldung("Testbank verbunden, 3 neue Umsätze. Neu angelegt: Testbank Girokonto …9890.")).toBeVisible();
  // Vier Umsätze liegen im Zeitraum, einer davon ist nur vorgemerkt
  expect(api.anfragen).toEqual(["POST /auth", "POST /sessions", ...abrufVon("giro", AB, 2)]);
  expect(await umsaetzeInHaben(GIRO)).toEqual(gebucht(MIETE, RECHNUNG, OHNE_REFERENZ));
  // Der gebuchte Saldo: 1.000,00 − 1,00 − 595,00 + 1.190,00 − 12,90, nicht der höhere verfügbare
  await expect(page.getByRole("navigation", { name: "Konten" }).getByRole("link", { name: /^Testbank Girokonto …9890/ })).toContainText("1.581,10");
  // Die Kennung der Sitzung ist der Zugang zum Konto und liegt nicht im Klartext
  const [verbindung] = await mitDatenbank((sql) => sql<{ ciphertext: Buffer }[]>`select ciphertext from bank_connections`);
  const [sitzung] = api.sitzungen();
  expect(sitzung!.bank).toBe("Testbank");
  expect(verbindung!.ciphertext.length).toBeGreaterThan(sitzung!.id.length);
  expect(verbindung!.ciphertext.includes(sitzung!.id)).toBe(false);
});

test("Zeile unter Verbindungen: nennt Bank, Weg und IBAN; „Jetzt abrufen“ legt nichts doppelt an, im ⋯ steht kein Abruf", async () => {
  await zuVerbindungen();
  const z = zeile("Testbank Girokonto …9890");
  await expect(z.locator(".verbindung-kennung")).toHaveText("Testbank · Abruf · DE12 …9890");
  await expect(z.locator(".spalte-abruf")).toContainText(`(Bankabruf seit ${formatDate(AB)})`);
  await expect(z.locator(".spalte-status")).toHaveText("Aktiv");
  await z.getByRole("button", { name: "Weitere Aktionen für Testbank Girokonto …9890" }).click();
  await expect(page.getByRole("menuitem", { name: "Neu anmelden" })).toBeVisible();
  await menueOhneAbruf(page.getByRole("menu"));
  await page.keyboard.press("Escape");
  expect(await axeVerstoesse(page), "Verbindungen mit Enable Banking").toEqual([]);

  const anfragen = await gefragt(() => z.getByRole("button", { name: "Testbank Girokonto …9890 jetzt abrufen" }).click(), "Testbank: 0 neue Umsätze.");
  expect(anfragen).toEqual(abrufVon("giro", tag(-7), 2));
  expect(await umsaetzeInHaben(GIRO)).toEqual(gebucht(MIETE, RECHNUNG, OHNE_REFERENZ));
});

test("Bankseite: „Jetzt abrufen“ im Seitenkopf holt den inzwischen gebuchten Umsatz genau einmal, ⋯ bietet weder Abruf noch Dateiimport und führt zur Verbindung", async () => {
  await bankseite("Testbank Girokonto …9890");
  await expect(kopf().getByRole("button", { name: "Datei importieren" })).toHaveCount(0);
  // Bis die Bank ihn bucht, steht der vorgemerkte Umsatz ohne Auswahl über den anderen (#1394)
  const vorgemerkt = page.getByRole("region", { name: "Umsätze" }).locator(".tx-vorgemerkt");
  await expect(vorgemerkt).toHaveCount(1);
  await expect(vorgemerkt).toContainText(/Telefon Beispiel GmbH.*49,99.*Vorgemerkt/);
  await expect(vorgemerkt.getByRole("link")).toHaveCount(0);
  VORGEMERKT.vorgemerkt = false;
  const jetztAbrufen = () => kopf().getByRole("button", { name: "Jetzt abrufen" }).click();
  expect(await gefragt(jetztAbrufen, "Testbank: 1 neue Umsätze.")).toEqual(abrufVon("giro", tag(-7), 2));
  expect(await umsaetzeInHaben(GIRO)).toEqual(gebucht(MIETE, RECHNUNG, OHNE_REFERENZ, VORGEMERKT));
  await expect(vorgemerkt).toHaveCount(0);
  expect(await gefragt(jetztAbrufen, "Testbank: 0 neue Umsätze.")).toEqual(abrufVon("giro", tag(-7), 2));
  expect(await umsaetzeInHaben(GIRO)).toEqual(gebucht(MIETE, RECHNUNG, OHNE_REFERENZ, VORGEMERKT));

  await kopf().getByRole("button", { name: "Aktionen für Testbank Girokonto …9890" }).click();
  await menueOhneAbruf(page.getByRole("menu"));
  await page.getByRole("menuitem", { name: "Verbindung bearbeiten" }).click();
  await page.waitForURL("**/einstellungen?bereich=bank");
  await expect(zeile("Testbank Girokonto …9890")).toBeVisible();
});

test("Konto mit Umsätzen aus einer Datei: Der erste Abruf beginnt am Tag danach und legt nichts doppelt an", async () => {
  await kontoVerbinden(page, "Konto ohne Abruf anlegen");
  const formular = page.getByRole("form", { name: "Konto hinzufügen" });
  await formular.getByLabel("Name", { exact: true }).fill("Zweitkonto");
  await formular.getByLabel("IBAN", { exact: true }).fill(ZWEITKONTO);
  await formular.getByRole("button", { name: "Konto anlegen" }).click();
  const auswahl = page.waitForEvent("filechooser");
  await kopf().getByRole("button", { name: "Datei importieren" }).click();
  const dateiZeile = (t: string, zweck: string) => `"${dkb(t)}";"${dkb(t)}";"Gebucht";"Kundin";"Musterfirma";"${zweck}";"Eingang";"";"20,00";"";"";""`;
  const csv = [
    `"Girokonto";"${ZWEITKONTO}"`,
    '""',
    '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
    dateiZeile(tag(-11), "Zwei aus der Datei"),
    dateiZeile(tag(-12), "Eins aus der Datei"),
    "",
  ].join("\n");
  await (await auswahl).setFiles({ name: "zweitkonto.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByText("zweitkonto.csv: 2 neue Umsätze")).toBeVisible();
  const ausDatei = await umsaetzeInHaben(ZWEITKONTO);
  expect(ausDatei.map((u) => u.zweck)).toEqual(["Eins aus der Datei", "Zwei aus der Datei"]);
  await zuVerbindungen();
  await expect(zeile("Zweitkonto").locator(".verbindung-kennung")).toHaveText("Datei · DE02 …2051");

  api.anfragen.length = 0;
  await zurBank("Zweitbank");
  await beiDerBank("Freigeben", "ok");
  await expect(meldung("Zweitbank verbunden, 1 neue Umsätze.")).toBeVisible();
  expect(api.anfragen).toEqual(["POST /auth", "POST /sessions", ...abrufVon("zweitkonto", tag(-10), 1)]);
  expect(await umsaetzeInHaben(ZWEITKONTO)).toEqual([...ausDatei, ...gebucht(zweitbank.konten[0]!.umsaetze[2]!)]);
  await zuVerbindungen();
  await expect(zeile("Zweitkonto").locator(".verbindung-kennung")).toHaveText("Zweitbank · Abruf · DE02 …2051");
  await expect(zeile("Zweitkonto").locator(".spalte-abruf")).toContainText("davor Dateien oder FinTS");
  // Die Zweitbank gibt nur zehn Tage frei
  await expect(zeile("Zweitkonto").locator(".spalte-status")).toContainText("Läuft ab");
  await expect(zeile("Zweitkonto").getByRole("button", { name: "Neu anmelden" })).toBeVisible();
});

for (const { ort, oeffnen, knopf } of [
  { ort: "unter Verbindungen", oeffnen: zuVerbindungen, knopf: () => page.getByRole("button", { name: "Alle abrufen" }) },
  { ort: "auf der Bankseite bei „Alle Konten“", oeffnen: () => bankseite("Alle Konten"), knopf: () => kopf().getByRole("button", { name: "Alle abrufen" }) },
]) {
  test(`„Alle abrufen“ ${ort} fragt beide Banken und legt nichts doppelt an`, async () => {
    await oeffnen();
    const vorher = [await umsaetzeInHaben(GIRO), await umsaetzeInHaben(ZWEITKONTO)];
    // Die zuletzt verbundene Bank zuerst
    const beide = [...abrufVon("zweitkonto", tag(-7), 1), ...abrufVon("giro", tag(-7), 2)];
    api.anfragen.length = 0;
    // Zwischen den Banken ist kurz kein Aufruf offen: erst auf die Anfragen beider warten, dann auf das Speichern
    await mitServerAufrufen(page, async () => {
      await knopf().click();
      await expect.poll(() => api.anfragen).toEqual(beide);
    });
    expect(api.anfragen).toEqual(beide);
    expect([await umsaetzeInHaben(GIRO), await umsaetzeInHaben(ZWEITKONTO)]).toEqual(vorher);
  });
}

test("Widerrufene Zustimmung: „Abgelaufen“ mit „Neu anmelden“, danach geht der Abruf weiter, ohne etwas doppelt anzulegen", async () => {
  const bisherige = api.sitzungen().find((s) => s.bank === "Testbank")!;
  // Der letzte Abruf liegt drei Tage zurück: Von heute aus gerechnet begänne der nächste sonst am selben Tag
  await mitDatenbank(
    (sql) => sql`update bank_connections set accounts = jsonb_set(accounts, '{0,syncedTo}', to_jsonb(${tag(-3)}::text)) where aspsp_name = 'Testbank'`,
  );
  api.widerrufen("Testbank");
  await bankseite("Testbank Girokonto …9890");
  const abgelehnt = "Abruf fehlgeschlagen: Zugriff abgelehnt: Session is expired. Die Zustimmung ist vermutlich abgelaufen oder widerrufen; bitte erneuern.";
  expect(await gefragt(() => kopf().getByRole("button", { name: "Jetzt abrufen" }).click(), abgelehnt)).toEqual(["transactions giro ohne gültige Sitzung"]);
  await expect(kopf().getByRole("button", { name: "Jetzt abrufen" })).toBeDisabled();
  await zuVerbindungen();
  await expect(zeile("Testbank Girokonto …9890").locator(".spalte-status")).toHaveText("Abgelaufen");
  await expect(zeile("Testbank Girokonto …9890").getByRole("button", { name: "Testbank Girokonto …9890 jetzt abrufen" })).toBeDisabled();
  // „Alle abrufen“ lässt die abgelaufene Verbindung aus; ihre Ablehnung stünde sonst neben der Meldung der Zweitbank
  await mitServerAufrufen(page, () => page.getByRole("button", { name: "Alle abrufen" }).click());
  await expect(meldung("Zweitbank: 0 neue Umsätze.")).toBeVisible();
  await expect(meldung("Zustimmung ist vermutlich abgelaufen")).toHaveCount(0);

  await bankseite("Testbank Girokonto …9890");
  const hinweis = page.locator(".konto-hinweis");
  await expect(hinweis).toContainText("Die Zustimmung bei der Bank ist abgelaufen.");
  const neu: EbUmsatz = { tag: tag(-2), betrag: "238.00", name: "Muster GmbH", zweck: "Rechnung RE-2026-0043", ref: "G4" };
  testbank.konten[0]!.umsaetze.push(neu);
  api.anfragen.length = 0;
  await hinweis.getByRole("button", { name: "Neu anmelden" }).click();
  await beiDerBank("Freigeben", "ok");
  await expect(meldung("Testbank verbunden, 1 neue Umsätze.")).toBeVisible();
  // Sieben Tage vor dem gespeicherten Stand (oben drei Tage zurückgesetzt), nicht ab dem ersten Tag; das Konto hat in der neuen Sitzung eine andere Kennung
  expect(api.anfragen).toEqual(["POST /auth", "POST /sessions", "DELETE /sessions Testbank", ...abrufVon("giro", tag(-10), 2)]);
  expect(api.sitzungen().map((s) => s.id)).not.toContain(bisherige.id);
  expect(await umsaetzeInHaben(GIRO)).toEqual(gebucht(MIETE, RECHNUNG, OHNE_REFERENZ, neu, VORGEMERKT));
  await zuVerbindungen();
  await expect(zeile("Testbank")).toHaveCount(1);
  await expect(zeile("Testbank").locator(".spalte-status")).toHaveText("Aktiv");
});

test("Trennen beendet die Zustimmung bei Enable Banking, die Umsätze bleiben und die Unterzeile nennt die Datei als Weg", async () => {
  const vorher = await umsaetzeInHaben(GIRO);
  api.anfragen.length = 0;
  const z = zeile("Testbank Girokonto …9890");
  await z.getByRole("button", { name: "Weitere Aktionen für Testbank Girokonto …9890" }).click();
  await page.getByRole("menuitem", { name: "Trennen" }).click();
  await bestaetigen(page, "Trennen");
  await expect(z.locator(".verbindung-kennung")).toHaveText("Datei · DE12 …9890");
  await expect(z.getByRole("button", { name: "Testbank Girokonto …9890 jetzt abrufen" })).toHaveCount(0);
  expect(api.anfragen).toEqual(["DELETE /sessions Testbank"]);
  expect(api.sitzungen().map((s) => s.bank)).toEqual(["Zweitbank"]);
  expect(await umsaetzeInHaben(GIRO)).toEqual(vorher);
});

test("Nach abgelehnter Freigabe steht je Bank höchstens eine Zeile mit dem Grund da, nach gelungener nur noch die Verbindung (#3964)", async () => {
  const fehlgeschlagen = zeile("kein Konto in Haben");
  const konto = zeile("Testbank Girokonto …9890");
  /** An der fehlgeschlagenen Zeile, wie im Issue */
  async function neuAnmelden(wahl: "Freigeben" | "Ablehnen", ergebnis: "ok" | "fehler") {
    await fehlgeschlagen.getByRole("button", { name: "Neu anmelden" }).click();
    await beiDerBank(wahl, ergebnis);
    await zuVerbindungen();
  }
  async function nurDieVerbindung() {
    await expect(konto.locator(".verbindung-kennung")).toHaveText("Testbank · Abruf · DE12 …9890");
    await expect(konto.locator(".spalte-status")).toHaveText("Aktiv");
    await expect(zeile("Testbank")).toHaveCount(1);
    await expect(fehlgeschlagen).toHaveCount(0);
    expect(
      api
        .sitzungen()
        .map((s) => s.bank)
        .sort(),
    ).toEqual(["Testbank", "Zweitbank"]);
  }

  // „Neu anmelden“ an der fehlgeschlagenen Zeile: erst noch einmal abgelehnt, dann freigegeben
  await zuVerbindungen();
  await zurBank("Testbank", AB);
  await beiDerBank("Ablehnen", "fehler");
  await zuVerbindungen();
  await expect(fehlgeschlagen).toHaveCount(1);
  await neuAnmelden("Ablehnen", "fehler");
  await expect(fehlgeschlagen).toHaveCount(1);
  await expect(fehlgeschlagen.locator(".spalte-status")).toContainText("Die Freigabe wurde bei der Bank abgelehnt.");
  await neuAnmelden("Freigeben", "ok");
  await nurDieVerbindung();
  // Der Tag vom ersten Versuch gilt weiter (#4119); am Abruf zeigt er sich hier nicht, das Konto hat schon Umsätze
  expect(await mitDatenbank(async (sql) => [...(await sql`select fetch_from::text as ab from bank_connections where aspsp_name = 'Testbank'`)])).toEqual([
    { ab: AB },
  ]);

  // Erneuern abgelehnt: Die bisherige Verbindung bleibt daneben aktiv, bis „Bank hinzufügen“ gelingt
  await konto.getByRole("button", { name: "Weitere Aktionen für Testbank Girokonto …9890" }).click();
  await page.getByRole("menuitem", { name: "Neu anmelden" }).click();
  await beiDerBank("Ablehnen", "fehler");
  await zuVerbindungen();
  await expect(fehlgeschlagen).toHaveCount(1);
  await expect(konto.locator(".spalte-status")).toHaveText("Aktiv");
  await zurBank("Testbank");
  await beiDerBank("Freigeben", "ok");
  await zuVerbindungen();
  await nurDieVerbindung();
});
