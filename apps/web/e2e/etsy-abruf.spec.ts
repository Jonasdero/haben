import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import type postgres from "postgres";
import { testClient } from "../src/server/test-db-client.ts";
import { currentDay } from "./daten.ts";
import { databaseUrlFuer, ETSY_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, durchlaufSeite, einrichten } from "./einrichtung.ts";
import { aufgeklappt, fokusAuf, gehe } from "./warten.ts";

/**
 * Etsy Payments (#1133) in eigener, leerer Datenbank (Projekt „etsy-abruf“, e2e/durchlaeufe.ts): Zugang speichern,
 * bei Etsy freigeben, Verlauf abrufen, trennen und entfernen. Nur der Server dieses Durchlaufs fragt die nachgebaute
 * API unten (ETSY_API_URL, ETSY_TOKEN_URL, ETSY_AUTH_URL in playwright.config.ts): Die Freigabe leitet sofort mit Code
 * zurück, der Verlauf hat einen Verkauf mit Sales Tax. Am Konto selbst gibt es keinen Abruf, sondern den Weg zum Abschnitt und
 * den Import der Monatsabrechnung; beides legt den abgerufenen Verkauf nicht noch einmal an (#2099).
 */

test.describe.configure({ mode: "serial" });

const SHOP = "35160089";
const BESTELLUNG = 3000000001;

let page: Page;
let pageErrors: string[] = [];
let etsy: Server;
/** Was Haben an die nachgebaute API geschickt hat: Pfad mit Abfrage, beim Token auch der Rumpf */
const anfragen: string[] = [];
/** Betrag des Verkaufs im Verlauf; ein späterer Abruf liefert ihn geändert (Konflikt, #306) */
let verkauf = 2495;

function verlauf() {
  const jetzt = Math.floor(Date.now() / 1000) - 60;
  return [
    {
      entry_id: 900,
      ledger_id: 1,
      sequence_number: 1,
      amount: verkauf,
      currency: "EUR",
      balance: verkauf,
      created_timestamp: jetzt,
      ledger_type: "PAYMENT_GROSS",
      reference_type: "shop_payment",
      reference_id: "5000000001",
    },
    {
      entry_id: 901,
      ledger_id: 1,
      sequence_number: 2,
      amount: -145,
      currency: "EUR",
      balance: 2350,
      created_timestamp: jetzt,
      ledger_type: "sales_tax",
      reference_type: "receipt",
      reference_id: String(BESTELLUNG),
    },
  ];
}

/** Nachgebaute Etsy-API: Freigabe, Token, Konto und Shop, Verlauf und Bestellbezug */
async function etsyAttrappe(): Promise<Server> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      anfragen.push(`${request.method} ${url.pathname}${url.search}${body ? ` ${body}` : ""}`);
      if (url.pathname === "/oauth/connect") {
        const ziel = new URL(url.searchParams.get("redirect_uri") ?? "");
        ziel.searchParams.set("code", "e2e-code");
        ziel.searchParams.set("state", url.searchParams.get("state") ?? "");
        response.writeHead(302, { location: ziel.toString() });
        response.end();
        return;
      }
      const json = (status: number, value: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(value));
      };
      if (url.pathname === "/v3/public/oauth/token") return json(200, { access_token: "e2e-zugang", refresh_token: "e2e-erneuerung", expires_in: 3600 });
      if (url.pathname === "/v3/application/users/me") return json(200, { user_id: 77, shop_id: Number(SHOP) });
      if (url.pathname === "/v3/application/users/77/shops") return json(200, { shop_id: Number(SHOP), shop_name: "Werkstatt Nord" });
      if (url.pathname === `/v3/application/shops/${SHOP}/payment-account/ledger-entries`) return json(200, { count: 2, results: verlauf() });
      if (url.pathname === `/v3/application/shops/${SHOP}/payment-account/ledger-entries/payments`) {
        return json(200, { results: [{ receipt_id: BESTELLUNG, payment_id: 5000000001 }] });
      }
      json(404, { error: "nicht nachgebaut" });
    });
  });
  await new Promise<void>((resolve) => server.listen(ETSY_PORT, "127.0.0.1", resolve));
  return server;
}

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  etsy = await etsyAttrappe();
});

test.afterAll(async () => {
  await page.context().close();
  await new Promise((resolve) => etsy?.close(resolve));
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

const karte = () => page.getByRole("region", { name: "Etsy Payments" });
/** Etsy steht auf der Seite Verbindungen eingeklappt unter „Stores und Marktplätze“ (#1951) */
async function aufklappen() {
  const abschnitt = page.locator("details", { has: page.getByRole("heading", { name: "Etsy Payments" }) });
  if ((await abschnitt.getAttribute("open")) === null) await abschnitt.locator("summary").click();
  await aufgeklappt(abschnitt);
}

/** Zeile des Kontos in der Tabelle „Zahlungsdienstleister“ derselben Seite; das Konto heißt „Etsy“ */
const zeile = () => page.getByRole("region", { name: "Zahlungsdienstleister", exact: true }).getByRole("row").filter({ hasText: "Etsy" });
/** Wie oft Haben den Verlauf bei der nachgebauten API geholt hat */
const abrufe = () => anfragen.filter((a) => a.startsWith(`GET /v3/application/shops/${SHOP}/payment-account/ledger-entries?`)).length;

async function mitDatenbank<T>(arbeit: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = testClient(databaseUrlFuer("etsy-abruf"), { max: 1, onnotice: () => {} });
  try {
    return await arbeit(sql);
  } finally {
    await sql.end();
  }
}

test("Einrichtung", async () => {
  await einrichten(page);
});

test("Zugangsdaten speichern: Schlüssel gespeichert, Freigabe fehlt noch", async () => {
  await gehe(page, "/einstellungen?bereich=bank");
  await expect(karte()).toHaveCount(0);
  await gehe(page, "/einstellungen?bereich=bank#etsy");
  await expect(page.getByRole("heading", { name: "Etsy Payments" }).locator("..")).toContainText("nicht verbunden");
  await aufklappen();
  await expect(karte().getByText("Nicht eingerichtet.")).toBeVisible();
  await expect(karte().getByRole("button", { name: "Verbinden" })).toBeDisabled();

  await karte().getByLabel("App-Schlüssel (keystring)").fill("e2eschluessel");
  await karte().getByLabel("Gemeinsames Geheimnis").fill("e2e-geheimnis");
  // Ab dem Vormonat: Das Fenster des Abrufs beginnt um Mitternacht UTC am Ersten, der Monat zählt nach deutscher Zeit. In der
  // ersten Stunde eines Monats läge der Beginn sonst noch in der Zukunft, und der Verkauf von eben fiele heraus.
  const [year, month] = currentDay().split("-").map(Number) as [number, number];
  const previousMonth = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
  await karte().getByLabel("Abruf ab Monat").fill(previousMonth);
  await karte().getByRole("button", { name: "Speichern" }).click();

  await expect(karte().getByText("Zugang gespeichert. Jetzt verbinden, damit Etsy die Freigabe zeigt.")).toBeVisible();
  await expect(karte().getByText("Nicht verbunden. Schlüssel gespeichert, die Freigabe bei Etsy fehlt noch.")).toBeVisible();
  // Das Geheimnis steht nicht im Feld und nicht im Klartext in der Datenbank
  await expect(karte().getByLabel("Gemeinsames Geheimnis (leer lassen zum Behalten)")).toHaveValue("");
  const [zeile] = await mitDatenbank(
    (sql) => sql`select keystring, position('e2e-geheimnis' in encode(ciphertext, 'escape')) as klartext from etsy_connections`,
  );
  expect(zeile).toEqual({ keystring: "e2eschluessel", klartext: 0 });
});

test("Verbinden: Etsy gibt frei, die Karte nennt den Shop", async () => {
  await karte().getByRole("button", { name: "Verbinden" }).click();
  // Die Rückleitung springt den Abschnitt an und klappt ihn auf
  await page.waitForURL("**/einstellungen?bereich=bank#etsy");
  await expect(page.locator("details", { has: page.getByRole("heading", { name: "Etsy Payments" }) })).toHaveAttribute("open", "");
  await expect(karte().getByText(`Verbunden mit Werkstatt Nord (${SHOP}).`)).toBeVisible();

  const freigabe = anfragen.find((a) => a.startsWith("GET /oauth/connect"));
  expect(freigabe).toContain("code_challenge_method=S256");
  expect(freigabe).toContain("scope=transactions_r+shops_r");
  const token = anfragen.find((a) => a.startsWith("POST /v3/public/oauth/token"));
  expect(token).toContain("grant_type=authorization_code");
  expect(token).toContain("code_verifier=");
});

const umsaetze = () => mitDatenbank((sql) => sql`select amount, purpose from bank_transactions order by amount`);
const ERWARTET = [{ amount: 2350, purpose: `Verkauf · Etsy Bestellung ${BESTELLUNG} · Sales Tax 1,45 € von Etsy abgeführt` }];

test("Jetzt abrufen: der Verkauf kommt mit dem Betrag ohne Sales Tax ins Konto des Zahlungsdienstleisters", async () => {
  // Das Konto hat das Verbinden angelegt (#1951)
  expect(await mitDatenbank((sql) => sql`select name, purpose, provider from bank_accounts where purpose = 'zahlungsdienstleister'`)).toEqual([
    { name: "Etsy", purpose: "zahlungsdienstleister", provider: "etsy" },
  ]);
  await gehe(page, "/einstellungen?bereich=bank");
  await aufklappen();
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(karte().getByText("Abruf durchgelaufen.")).toBeVisible();
  await expect(karte().getByText(/Letzter Abruf: /)).toBeVisible();
  expect(await umsaetze()).toEqual(ERWARTET);
});

/** Monatsabrechnung von Etsy mit dem Verkauf, den der Abruf schon geholt hat, samt Sales Tax; `tag` ist sein Buchungstag */
function monatsabrechnung(tag: string): string {
  const [jahr, monat, tagImMonat] = tag.split("-").map(Number) as [number, number, number];
  const datum = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(Date.UTC(jahr, monat - 1, tagImMonat));
  return [
    "Date,Type,Title,Info,Currency,Amount,Fees & Taxes,Net,Tax Details",
    `"${datum}",Tax,Sales tax paid by buyer,Order #${BESTELLUNG},EUR,--,-€1.45,-€1.45,--`,
    `"${datum}",Sale,Payment for Order #${BESTELLUNG},,EUR,€24.95,--,€24.95,--`,
    "",
  ].join("\n");
}

test("Datei importieren am Konto auf der Bankseite: Der schon abgerufene Verkauf kommt nicht doppelt (#2099)", async () => {
  const [umsatz] = await mitDatenbank((sql) => sql<{ tag: string }[]>`select booking_date::text as tag from bank_transactions`);
  const tag = umsatz!.tag;
  await gehe(page, "/bank?filter=alle");
  const kopf = page.locator(".page-head");
  // Etsy ruft im eigenen Abschnitt ab, am Konto bleibt der Weg über die Datei
  await expect(kopf.getByRole("button", { name: "Jetzt abrufen" })).toHaveCount(0);
  await kopf.getByRole("button", { name: "Datei importieren", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Datei importieren: Etsy" });
  await dialog
    .getByLabel("Monatsabrechnung (CSV) für Etsy")
    .setInputFiles({ name: "etsy-monat.csv", mimeType: "text/csv", buffer: Buffer.from(monatsabrechnung(tag), "utf8") });
  await expect(dialog).toHaveCount(0);
  // Haben hat den Verkauf in der Datei gelesen und ihn dem Abruf überlassen
  const tagLang = tag.split("-").reverse().join(".");
  await expect(page.getByText(`etsy-monat.csv: 1 Umsatz vom ${tagLang} für Etsy nicht importiert.`)).toBeVisible();
  expect(await umsaetze()).toEqual(ERWARTET);
});

test("Zeile des Kontos nennt den Weg, ⋯ auf der Bankseite führt zum Abschnitt; ein zweiter Abruf legt nichts doppelt an (#2099)", async () => {
  await gehe(page, "/einstellungen?bereich=bank");
  await expect(zeile().locator(".verbindung-kennung")).toHaveText("Etsy Payments · Abruf");
  await expect(zeile().getByRole("button", { name: "Weitere Aktionen für Etsy" })).toBeVisible();
  await expect(zeile().getByRole("button", { name: "Etsy jetzt abrufen" })).toHaveCount(0);

  await gehe(page, "/bank");
  await page.getByRole("button", { name: "Aktionen für Etsy" }).click();
  await page.getByRole("menu", { name: "Aktionen für Etsy" }).getByRole("menuitem", { name: "Verbindung bearbeiten" }).click();
  await page.waitForURL("**/einstellungen?bereich=bank#etsy");
  await aufgeklappt(page.locator("details", { has: page.getByRole("heading", { name: "Etsy Payments" }) }));
  const vorher = abrufe();
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(karte().getByText("Abruf durchgelaufen.")).toBeVisible();
  expect(abrufe()).toBeGreaterThan(vorher);
  expect(await umsaetze()).toEqual(ERWARTET);
  // Ohne den Anker weiter: Er hielte den Abschnitt auch ohne Zugang sichtbar
  await gehe(page, "/einstellungen?bereich=bank");
  await aufklappen();
});

test("Konflikt klären an der Karte: Etsy liefert den Verkauf anders, nach „Bisherigen behalten“ läuft der Abruf wieder (#306)", async () => {
  verkauf = 2595;
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(karte().getByRole("status").filter({ hasText: "Konflikt mit schon übernommenen Umsätzen: 900/main" }).first()).toBeVisible();

  await karte().getByRole("button", { name: "Konflikt klären" }).click();
  const dialog = page.getByRole("dialog", { name: "Konflikt klären" });
  await expect(dialog.getByText("Etsy liefert diesen Umsatz (900) jetzt anders als beim ersten Abruf.", { exact: false })).toBeVisible();
  await expect(dialog.getByText("Jetzt von Etsy")).toBeVisible();
  expect(await axeVerstoesse(page), "Dialog „Konflikt klären“ an der Etsy-Karte").toEqual([]);
  await dialog.getByRole("button", { name: "Klären" }).click();
  await expect(dialog).toBeHidden();
  await fokusAuf(page, karte().getByRole("status").filter({ hasText: "Konflikt geklärt." }));

  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(karte().getByText("Abruf durchgelaufen.")).toBeVisible();
  await expect(karte().getByRole("button", { name: /Konflikt/ })).toHaveCount(0);
  await expect(karte().getByText("Konflikt geklärt.")).toHaveCount(0);
  expect(await mitDatenbank((sql) => sql`select decision from import_resolutions`)).toEqual([{ decision: "keep" }]);
  expect(await umsaetze()).toEqual(ERWARTET);
});

test("Konflikt an der Zeile des Kontos klären: Der Fokus geht auf die Meldung der Seite (#4267)", async () => {
  verkauf = 2620;
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await zeile().getByRole("button", { name: "Klären" }).click();
  await page.getByRole("dialog", { name: "Konflikt klären" }).getByRole("button", { name: "Klären" }).click();
  await fokusAuf(page, page.getByRole("status").filter({ hasText: /^Etsy: Konflikt geklärt\.$/ }));
});

test("Neuer Konflikt beim Abruf an der Karte: „Konflikt geklärt.“ steht nicht mehr über den Konten (#4267)", async () => {
  const meldung = page.getByRole("status").filter({ hasText: /^Etsy: Konflikt geklärt\.$/ });
  await expect(meldung).toBeVisible();
  verkauf = 2632;
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(zeile().getByRole("button", { name: "Klären" })).toBeVisible();
  await expect(meldung).toHaveCount(0);
  // Der Test danach beginnt ohne offenen Konflikt
  await zeile().getByRole("button", { name: "Klären" }).click();
  await page.getByRole("dialog", { name: "Konflikt klären" }).getByRole("button", { name: "Klären" }).click();
  await fokusAuf(page, meldung);
});

test("Konflikt klären nach dem Trennen: Der Fokus geht auf eine Meldung (#4267)", async () => {
  verkauf = 2645;
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(karte().getByRole("status").filter({ hasText: "Konflikt mit schon übernommenen Umsätzen" }).first()).toBeVisible();
  await karte().getByRole("button", { name: "Trennen" }).click();
  await expect(karte().getByText("Nicht verbunden. Schlüssel gespeichert, die Freigabe bei Etsy fehlt noch.")).toBeVisible();

  // Der offene Konflikt bleibt und lässt sich klären; mit ihm verschwindet der Auslöser
  await karte().getByRole("button", { name: "Konflikt klären" }).click();
  const dialog = page.getByRole("dialog", { name: "Konflikt klären" });
  await dialog.getByRole("button", { name: "Klären" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(karte().getByRole("button", { name: "Konflikt klären" })).toHaveCount(0);
  await fokusAuf(page, karte().getByRole("status").filter({ hasText: "Konflikt geklärt." }));

  // Wieder verbinden für den Test danach, weiter ohne den Anker (siehe oben)
  await karte().getByRole("button", { name: "Verbinden" }).click();
  await page.waitForURL("**/einstellungen?bereich=bank#etsy");
  await expect(karte().getByText(`Verbunden mit Werkstatt Nord (${SHOP}).`)).toBeVisible();
  await gehe(page, "/einstellungen?bereich=bank");
  await aufklappen();
});

/** Der gespeicherte Zugang nach einem neuen HABEN_ENCRYPTION_KEY: Er lässt sich nicht mehr entschlüsseln */
const zugangUnlesbar = () =>
  mitDatenbank((sql) => sql`update etsy_connections set ciphertext = set_byte(ciphertext, 20, get_byte(ciphertext, 20) # 255) returning fetch_from::text`);

async function geheimnisEintragenUndVerbinden() {
  await karte().getByLabel("Gemeinsames Geheimnis").fill("e2e-geheimnis");
  await karte().getByRole("button", { name: "Speichern" }).click();
  await expect(karte().getByText("Zugang gespeichert. Jetzt verbinden, damit Etsy die Freigabe zeigt.")).toBeVisible();
  await karte().getByRole("button", { name: "Verbinden" }).click();
  await expect(karte().getByText(`Verbunden mit Werkstatt Nord (${SHOP}).`)).toBeVisible();
}

test("Zugang nicht mehr lesbar: Die Seite lädt und sagt es, neu eingetragen läuft der Abruf weiter, Trennen geht (#4189)", async () => {
  const [vorher] = await zugangUnlesbar();
  await gehe(page, "/einstellungen?bereich=bank");
  await aufklappen();
  await expect(page.getByRole("heading", { name: "Etsy Payments" }).locator("..")).toContainText("Zugang nicht lesbar");
  await expect(karte().getByText(`Zugang zu Werkstatt Nord (${SHOP}) nicht lesbar.`)).toBeVisible();
  await expect(karte().getByText(/Trag ihn vollständig neu ein\./)).toBeVisible();
  expect(await axeVerstoesse(page), "Etsy-Karte mit nicht lesbarem Zugang").toEqual([]);

  await expect(karte().getByLabel("Gemeinsames Geheimnis (leer lassen zum Behalten)")).toHaveCount(0);
  await karte().getByRole("button", { name: "Speichern" }).click();
  // Der Fehler steht am Feld, das den Fokus bekommt
  await expect(karte().getByText("Gemeinsames Geheimnis fehlt.")).toBeVisible();
  await expect(karte().getByLabel("Gemeinsames Geheimnis")).toBeFocused();
  await geheimnisEintragenUndVerbinden();
  expect(await mitDatenbank((sql) => sql`select fetch_from::text from etsy_connections`)).toEqual([vorher]);
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(karte().getByText("Abruf durchgelaufen.")).toBeVisible();
  expect(await umsaetze()).toEqual(ERWARTET);

  await zugangUnlesbar();
  await gehe(page, "/einstellungen?bereich=bank");
  await aufklappen();
  await karte().getByRole("button", { name: "Trennen" }).click();
  await expect(karte().getByText("Verbindung getrennt.", { exact: true })).toBeVisible();
  await expect(karte().getByText("Nicht verbunden. Das gemeinsame Geheimnis fehlt.")).toBeVisible();
  await geheimnisEintragenUndVerbinden();
  // Die Rückleitung endet am Anker; ohne ihn weiter wie oben
  await gehe(page, "/einstellungen?bereich=bank");
  await aufklappen();
});

test("Trennen behält den Schlüssel, Zugang entfernen löscht ihn", async () => {
  // Ein neuer Konflikt, wieder geklärt: Die Bestätigung darf das Trennen nicht überleben
  verkauf = 2695;
  await karte().getByRole("button", { name: "Jetzt abrufen" }).click();
  await expect(karte().getByRole("status").filter({ hasText: "Konflikt mit schon übernommenen Umsätzen" }).first()).toBeVisible();
  await karte().getByRole("button", { name: "Konflikt klären" }).click();
  const konflikt = page.getByRole("dialog", { name: "Konflikt klären" });
  await konflikt.getByRole("button", { name: "Klären" }).click();
  await expect(karte().getByText("Konflikt geklärt.")).toBeVisible();

  await karte().getByRole("button", { name: "Trennen" }).click();
  await expect(karte().getByText("Verbindung getrennt. Der Schlüssel bleibt gespeichert.")).toBeVisible();
  await expect(karte().getByText("Nicht verbunden. Schlüssel gespeichert, die Freigabe bei Etsy fehlt noch.")).toBeVisible();
  await expect(karte().getByRole("button", { name: "Jetzt abrufen" })).toBeDisabled();
  await expect(karte().getByText("Konflikt geklärt.")).toHaveCount(0);

  await karte().getByRole("button", { name: "Zugang entfernen" }).click();
  const dialog = page.getByRole("dialog", { name: "Etsy-Zugang entfernen?" });
  await dialog.getByRole("button", { name: "Entfernen" }).click();
  await expect(karte()).toHaveCount(0);
  await gehe(page, "/einstellungen?bereich=bank#etsy");
  await expect(karte().getByText("Nicht eingerichtet.")).toBeVisible();
  await expect(karte().getByLabel("App-Schlüssel (keystring)")).toHaveValue("");
  // Das Konto bleibt mit seinem Verkauf und bekommt Umsätze jetzt nur noch als Datei
  await expect(zeile().locator(".verbindung-kennung")).toHaveText("Etsy Payments · Datei");
  expect(await umsaetze()).toEqual(ERWARTET);
});
