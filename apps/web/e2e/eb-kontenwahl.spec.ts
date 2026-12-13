import { generateKeyPairSync } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { EB_KONTENWAHL_PORT } from "./durchlaeufe.ts";
import { axeVerstoesse, bankVerbinden, durchlaufSeite, einrichten, kontrasteInThemes, ohneAxeVerstoesse } from "./einrichtung.ts";
import { gehe } from "./warten.ts";

/**
 * Konten wählen beim Verbinden über Enable Banking (#2168) in eigener, leerer Datenbank (Projekt „eb-kontenwahl“,
 * e2e/durchlaeufe.ts). Die API baut ein kleiner Server auf EB_KONTENWAHL_PORT nach; statt der Anmeldung bei der Bank
 * leitet er gleich zurück zu Haben, wie die Bank nach der Freigabe.
 */

test.describe.configure({ mode: "serial" });

const GIRO = "DE12500105170648489890";
const TAGESGELD = "DE02120300000000202051";
const RUECKLAGE = "DE75512108001245126199";

/** Tag vor heute, nie vor dem 1. Januar: Haben ruft ohne Angabe ab Jahresbeginn ab */
function tag(offset: number): string {
  const heute = new Date();
  const datum = Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate() + offset);
  return new Date(Math.max(datum, Date.UTC(heute.getFullYear(), 0, 1))).toISOString().slice(0, 10);
}

const api = {
  anfragen: [] as { method: string; path: string }[],
  sitzungen: 0,
  /** Freigegeben: drei Euro-Konten mit IBAN und eine Kreditkarte ohne */
  konten: [
    { key: "giro", account_id: { iban: GIRO }, product: "Girokonto", currency: "EUR" },
    { key: "tagesgeld", account_id: { iban: TAGESGELD }, details: "Tagesgeld", currency: "EUR" },
    { key: "ruecklage", account_id: { iban: RUECKLAGE }, name: "Rücklage", currency: "EUR" },
    { key: "karte", account_id: {}, name: "Kreditkarte", currency: "EUR" },
  ],
  umsaetze: { giro: [tag(-3)] } as Record<string, string[]>,
};

let page: Page;
let pageErrors: string[] = [];
let server: Server;

async function koerper(request: IncomingMessage): Promise<Record<string, string>> {
  const teile: Buffer[] = [];
  for await (const teil of request) teile.push(teil as Buffer);
  return teile.length > 0 ? JSON.parse(Buffer.concat(teile).toString("utf8")) : {};
}

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
  server = createServer(async (request, response) => {
    const send = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", "http://localhost");
    api.anfragen.push({ method, path: url.pathname });
    if (url.pathname === "/aspsps")
      return send(200, { aspsps: [{ name: "Testbank", country: "DE", psu_types: ["business"], maximum_consent_validity: 90 * 86_400 }] });
    if (url.pathname === "/auth") {
      // Statt der Anmeldung bei der Bank gleich zurück zu Haben, mit state und code wie nach der Freigabe
      const { redirect_url, state } = await koerper(request);
      return send(200, { url: `${redirect_url}?state=${encodeURIComponent(state!)}&code=e2e`, authorization_id: "a1" });
    }
    if (url.pathname === "/sessions" && method === "POST") {
      const n = ++api.sitzungen;
      return send(200, {
        session_id: `sess-${n}`,
        access: { valid_until: new Date(Date.now() + 90 * 86_400_000).toISOString() },
        accounts: api.konten.map(({ key, ...konto }) => ({ uid: `${key}-${n}`, ...konto })),
      });
    }
    if (url.pathname.startsWith("/sessions/") && method === "DELETE") return response.writeHead(204).end();
    const konto = /^\/accounts\/(\w+)-\d+\/(transactions|balances|details)$/.exec(url.pathname);
    if (konto?.[2] === "balances") return send(200, { balances: [] });
    if (konto?.[2] === "transactions") {
      const ab = url.searchParams.get("date_from") ?? "";
      const transactions = (api.umsaetze[konto[1]!] ?? [])
        .filter((d) => d >= ab)
        .map((d) => ({
          entry_reference: `${konto[1]}-${d}`,
          transaction_amount: { currency: "EUR", amount: "1190.00" },
          credit_debit_indicator: "CRDT",
          status: "BOOK",
          booking_date: d,
          value_date: d,
          debtor: { name: "Muster GmbH" },
          remittance_information: ["Rechnung RE-2026-0042"],
        }));
      return send(200, { transactions, continuation_key: null });
    }
    return send(404, { message: "nicht nachgebaut" });
  });
  await new Promise<void>((resolve) => server.listen(EB_KONTENWAHL_PORT, "127.0.0.1", resolve));
});

test.afterAll(async () => {
  await page.context().close();
  await new Promise((resolve) => server?.close(resolve));
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

const wahl = () => page.getByRole("form", { name: "Konten wählen" });
const konto = (name: string) => wahl().getByRole("checkbox", { name });
const meldung = () => page.getByRole("status").filter({ hasText: "Testbank verbunden" });
const banken = () => page.getByRole("region", { name: "Banken", exact: true });
const zeile = (text: string) => banken().locator("tbody tr").filter({ hasText: text });
/** Öffnet `⋯` der Zeile und gibt den Punkt zurück */
async function punkt(z: Locator, name: string): Promise<Locator> {
  await z.getByRole("button", { name: /^Weitere Aktionen für / }).click();
  return page.getByRole("menuitem", { name, exact: true });
}

/** Über Enable Banking bei der Testbank anmelden; die Bank leitet zurück zur Wahl */
async function anmelden() {
  await gehe(page, "/bank");
  await bankVerbinden(page, "Online-Banking über Enable Banking (PSD2)");
  await page.getByRole("button", { name: "Weiter zur Bank" }).click();
  await page.waitForURL(/\/bank\?.*wahl=/);
  await expect(wahl()).toBeVisible();
}

test("Einrichten und Zugang zu Enable Banking speichern", async () => {
  await einrichten(page);
  await gehe(page, "/einstellungen?bereich=bank");
  const card = page.getByRole("form", { name: "Automatischer Kontoabruf" });
  // Die Karte beginnt eingeklappt
  await card.getByRole("button", { name: "Automatischer Kontoabruf", exact: true }).click();
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await card.getByLabel("Privater Schlüssel (.pem)").setInputFiles({
    name: "0b7c3f1e-1234-4abc-9def-0123456789ab.pem",
    mimeType: "application/x-pem-file",
    buffer: Buffer.from(privateKey.export({ type: "pkcs8", format: "pem" })),
  });
  await card.getByRole("button", { name: "Prüfen und speichern" }).click();
  await expect(card.getByText("Zugang geprüft und verschlüsselt gespeichert")).toBeVisible();
});

test("Nach der Freigabe bei der Bank: Konten wählen, nur die gewählten legt Haben an und ruft sie ab", async () => {
  await anmelden();
  // Alle vorgewählt; der Name aus product, details oder name der Bank
  await expect(wahl().getByRole("group", { name: "Konten bei Testbank" })).toBeVisible();
  for (const name of ["Girokonto …9890", "Tagesgeld …2051", "Rücklage …6199"]) await expect(konto(name)).toBeChecked();
  await expect(wahl()).toContainText("1 Konten ohne IBAN (z. B. Kreditkarten) werden nicht abgerufen.");
  await expect(wahl()).toContainText("einschränken kannst du sie nur bei der Bank");
  // Bis zur Wahl ruft Haben nichts ab
  expect(api.anfragen.filter((a) => a.path.endsWith("/transactions"))).toEqual([]);

  // Barrierefrei in allen Themes, am Desktop und am Handy; die Wahl bleibt offen, solange sie in der Adresse steht
  const adresse = new URL(page.url());
  const pfad = `${adresse.pathname}${adresse.search}`;
  await ohneAxeVerstoesse(page, [pfad]);
  await kontrasteInThemes(page, [pfad]);
  await gehe(page, pfad);

  // Ohne Haken sagt das Feld, was fehlt
  for (const name of ["Girokonto …9890", "Tagesgeld …2051", "Rücklage …6199"]) await konto(name).uncheck();
  await wahl().getByRole("button", { name: "Übernehmen" }).click();
  await expect(konto("Girokonto …9890")).toHaveAccessibleDescription(/Wähle mindestens ein Konto\./);

  await konto("Girokonto …9890").check();
  await konto("Rücklage …6199").check();
  await wahl().getByRole("button", { name: "Übernehmen" }).click();
  await expect(meldung()).toContainText("Testbank verbunden, 1 neue Umsätze.");
  await expect(meldung()).toContainText("Neu angelegt: Testbank Girokonto …9890, Testbank Rücklage …6199.");
  await expect(wahl()).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("wahl")).toBe(false);
  await gehe(page, "/einstellungen?bereich=bank");
  await expect(zeile("Testbank Girokonto …9890")).toHaveCount(1);
  await expect(zeile("Testbank Rücklage …6199")).toHaveCount(1);
  await expect(zeile("Tagesgeld")).toHaveCount(0);
  expect(await axeVerstoesse(page)).toEqual([]);
});

test("„Konten wählen“ an der Verbindung ändert die Konten ohne neue Anmeldung bei der Bank", async () => {
  await gehe(page, "/einstellungen?bereich=bank");
  await (await punkt(zeile("Testbank Girokonto …9890"), "Konten wählen …")).click();
  await expect(wahl()).toBeVisible();
  await expect(konto("Girokonto …9890")).toBeChecked();
  await expect(konto("Tagesgeld …2051")).not.toBeChecked();
  await expect(konto("Rücklage …6199")).toBeChecked();

  await konto("Tagesgeld …2051").check();
  await konto("Rücklage …6199").uncheck();
  await wahl().getByRole("button", { name: "Übernehmen" }).click();
  await expect(meldung()).toContainText("Neu angelegt: Testbank Tagesgeld …2051.");
  await expect(meldung()).toContainText("Nicht mehr abgerufen: Testbank Rücklage …6199.");
  expect(api.sitzungen).toBe(1);
  // Die Rücklage bleibt mit ihren Daten als Konto ohne Abruf
  await expect(zeile("Testbank Rücklage …6199")).not.toContainText("Testbank · Abruf");
  await expect(zeile("Testbank Tagesgeld …2051")).toContainText("Testbank · Abruf");
});

test("Eine offene Wahl bleibt nach „Abbrechen“ an der Verbindung; neu verbunden wählt Haben die bisher abgerufenen vor", async () => {
  await anmelden();
  await expect(konto("Girokonto …9890")).toBeChecked();
  await expect(konto("Tagesgeld …2051")).toBeChecked();
  await expect(konto("Rücklage …6199")).not.toBeChecked();
  await wahl().getByRole("button", { name: "Abbrechen" }).click();
  await expect(wahl()).toHaveCount(0);

  // Die offene Wahl steht unter Verbindungen, bis jemand wählt
  await gehe(page, "/einstellungen?bereich=bank");
  const offen = zeile("Konten noch nicht gewählt");
  await expect(offen).toContainText("Wahl offen");
  await offen.getByRole("button", { name: "Konten wählen" }).click();
  await expect(wahl()).toBeVisible();
  await wahl().getByRole("button", { name: "Übernehmen" }).click();
  await expect(meldung()).toContainText("Testbank verbunden");
  // Die bisherige Zustimmung hat keine Konten mehr: Haben beendet sie auch bei Enable Banking
  expect(api.anfragen).toContainEqual({ method: "DELETE", path: "/sessions/sess-1" });
  await expect(zeile("Konten noch nicht gewählt")).toHaveCount(0);
});
