import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import type postgres from "postgres";
import { testClient } from "../src/server/test-db-client.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe, warteAufHydrierung, warteAufSeite } from "./warten.ts";
import { currentDay, USER, YEAR } from "./daten.ts";
import { type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";
import { axeVerstoesse, bestaetigen, durchlaufSeite, editorMenue, ohneAxeVerstoesse, trefferliste, ueberSchnellsuche, belegLoeschen } from "./einrichtung.ts";
import { receiptJpeg } from "./belegbild.ts";
import { abzugEinspielen } from "./abzug.ts";
import { footerAction, pickOption } from "./pick-option.ts";
import { hinweisErscheint, leerOhneAbstand } from "./hinweis-ansage.ts";
import { bezeichnungFeld } from "./positionen.ts";

/**
 * Abschnitt von rechnungen (#1742) mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten:
 * Wiederkehrende Rechnungen, REST-API, CardDAV, Connector per OAuth und CSV-Import. Kontakte und Rechnungsentwurf prüft
 * rechnungen-kontakte.spec.ts, Lieferanschriften, Löschen und Rechnungsliste rechnungen-liste.spec.ts.
 * Beginnt mit dem Abzug nach der Einrichtung mit drei Kunden und einer festgeschriebenen Rechnung in rechnungen.spec.ts
 * (e2e/abzug.ts).
 */

const DURCHLAUF = "rechnungen-schnittstellen" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("rechnungen", DURCHLAUF)));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

/** Daten von außen in einer Transaktion, als Akteur „e2e“ für die Audit-Trigger */
const alsE2e = (sql: postgres.Sql, arbeit: (tx: postgres.TransactionSql) => Promise<unknown>) =>
  sql.begin(async (tx) => {
    await tx`select set_config('haben.actor', 'e2e', true)`;
    await arbeit(tx);
  });

test("Wiederkehrende Rechnung: Kunde suchen, ohne Kunde nicht speicherbar, neuen Kunden direkt anlegen", async () => {
  await go("/rechnungen/wiederkehrend/neu");
  await page.getByLabel("Name der Vorlage", { exact: true }).fill("Wartungsvertrag Test");
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  // Pflichtfeld: Ohne gewählten Kunden speichert „Vorlage anlegen“ nicht, sondern sagt es am Feld (DESIGN.md, Gesperrte Knöpfe)
  expect(await kunde.evaluate((feld: HTMLInputElement) => feld.validity.valueMissing)).toBe(true);
  await page.getByRole("button", { name: "Vorlage anlegen" }).click();
  await expect(kunde).toBeFocused();
  await expect(kunde).toHaveAccessibleDescription(/Kunde fehlt\./);
  await expect(page).toHaveURL(/\/rechnungen\/wiederkehrend\/neu$/);

  // Suche nach Name; nur Kunden stehen zur Auswahl
  await kunde.fill("Nordwerk");
  await trefferliste(page)
    .getByRole("option", { name: /Nordwerk Software GmbH/ })
    .click();
  await expect(kunde).toHaveValue("Nordwerk Software GmbH · Hamburg");
  expect(await kunde.evaluate((feld: HTMLInputElement) => feld.validity.valueMissing)).toBe(false);

  // Neuer Kunde mit dem getippten Namen, die Eingaben der Vorlage bleiben
  await kunde.fill("Vorlagenkunde GmbH");
  await footerAction(page, "„Vorlagenkunde GmbH“ als neuen Kunden anlegen").click();
  const dialog = page.getByRole("dialog", { name: "Neuen Kunden anlegen" });
  await expect(dialog.getByLabel("Name oder Firma")).toHaveValue("Vorlagenkunde GmbH");
  await expect(dialog.getByLabel("Kunde", { exact: true })).toBeChecked();
  await dialog.getByLabel("Ort").fill("Bremen");
  await dialog.getByRole("button", { name: "Kunden anlegen" }).click();
  await expect(dialog).toBeHidden();
  await expect(kunde).toHaveValue("Vorlagenkunde GmbH · Bremen");
  await expect(page.getByLabel("Name der Vorlage", { exact: true })).toHaveValue("Wartungsvertrag Test");
  await expect(page).toHaveURL(/\/wiederkehrend\/neu$/);

  // Nicht speichern; den Kunden archivieren, damit die folgenden Tests mit den bisherigen Kunden rechnen
  await go("/kontakte");
  await page.getByRole("link", { name: /Vorlagenkunde GmbH/ }).click();
  await page.getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
});

test("Wiederkehrende Rechnung: Wechsel ohne Neuladen zu einer Vorlage mit gleichem Zeitstempel zeigt deren Angaben, die Meldung der vorigen geht (#1839)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const zeile = (description: string, unitPrice: number) => JSON.stringify([{ description, quantity: 1000, unit: "Monat", unitPrice, taxRate: 1900 }]);
  const bezeichnung = page.getByLabel("Name der Vorlage", { exact: true });
  const position = bezeichnungFeld(page, 1);
  const gespeichert = page.getByRole("status").filter({ hasText: "Gespeichert." });
  try {
    // Zwei pausierte Vorlagen in einer Anweisung, also mit demselben updated_at
    await alsE2e(
      sql,
      (tx) => tx`insert into recurring_invoices (name, active, contact_id, lines, recurrence, anchor_day, next_date)
        select v.name, false, c.id, v.lines::jsonb, 'P1M', 1, ${`${YEAR + 1}-01-01`}::date
        from (values ('Wartung Wechsel Nord', ${zeile("Wartung Nord", 50000)}), ('Wartung Wechsel Süd', ${zeile("Wartung Süd", 70000)})) as v(name, lines),
          (select id from contacts where name = 'Nordwerk Software GmbH' and archived_at is null limit 1) as c`,
    );
    await go("/rechnungen/wiederkehrend");
    await ueberSchnellsuche(page, "Wartung Wechsel Nord", /Wartung Wechsel Nord/);
    await expect(page.getByRole("heading", { level: 1, name: "Wartung Wechsel Nord" })).toBeVisible();
    await expect(position).toHaveValue("Wartung Nord");
    await ueberSchnellsuche(page, "Wartung Wechsel Süd", /Wartung Wechsel Süd/);
    await expect(page.getByRole("heading", { level: 1, name: "Wartung Wechsel Süd" })).toBeVisible();
    await expect(bezeichnung).toHaveValue("Wartung Wechsel Süd");
    await expect(position).toHaveValue("Wartung Süd");

    // Gespeichert, dann zurück: Die Meldung gehört zur anderen Vorlage
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(gespeichert).toBeVisible();
    await ueberSchnellsuche(page, "Wartung Wechsel Nord", /Wartung Wechsel Nord/);
    await expect(bezeichnung).toHaveValue("Wartung Wechsel Nord");
    await expect(gespeichert).toHaveCount(0);
  } finally {
    await alsE2e(sql, (tx) => tx`delete from recurring_invoices where name like 'Wartung Wechsel %'`);
    await sql.end();
  }
});

test("Wiederkehrende Rechnung: Ansprechpartner des Kunden wählen, er steht auf der erzeugten Rechnung, deaktiviert nicht mehr (#3465)", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const kontakte: string[] = [];
  const name = "Wartung Ansprechpartner";
  const kunde = page.getByRole("combobox", { name: "Kunde", exact: true });
  const feld = page.getByRole("combobox", { name: "Ansprechpartner", exact: true });
  const waehle = async (kundenname: string) => {
    await kunde.fill(kundenname);
    await trefferliste(page).getByRole("option", { name: kundenname }).click();
  };
  try {
    await alsE2e(sql, async (tx) => {
      for (const [firma, ...personen] of [["Einzelkunde GmbH", "Mara Beispiel"], ["Doppelkunde GmbH", "Erika Muster", "Max Beispiel"], ["Ohnekunde GmbH"]]) {
        const id = (await tx`insert into contacts (name, is_customer) values (${firma!}, true) returning id`)[0]!.id;
        kontakte.push(id);
        for (const person of personen) await tx`insert into contact_persons (contact_id, name, created_by) values (${id}, ${person}, 'e2e')`;
      }
    });
    await go("/rechnungen/wiederkehrend/neu");
    await page.getByLabel("Name der Vorlage", { exact: true }).fill(name);
    await expect(feld).toHaveCount(0);

    // Der einzige ist gleich gewählt, bei mehreren keiner, ohne Personen fehlt das Feld
    await waehle("Einzelkunde GmbH");
    await expect(feld).toContainText("Mara Beispiel");
    await waehle("Ohnekunde GmbH");
    await expect(feld).toHaveCount(0);
    await waehle("Doppelkunde GmbH");
    await expect(feld).toContainText("Keiner");
    await pickOption(feld, "Erika Muster");

    await bezeichnungFeld(page, 1).fill("Wartung");
    await page.getByLabel("Einzelpreis netto Position 1 in Euro").fill("100,00");
    await page.getByLabel("Nächste Rechnung am").fill(currentDay());
    await page.getByRole("button", { name: "Vorlage anlegen" }).click();
    await page.waitForURL(/\/rechnungen\/wiederkehrend\/[0-9a-f-]{36}$/);
    const vorlage = new URL(page.url()).pathname;
    await expect(feld).toContainText("Erika Muster");

    // Die Rechnung aus der Vorlage nennt sie
    await go("/rechnungen/wiederkehrend");
    await page.getByRole("button", { name: /fällige jetzt anlegen/ }).click();
    await expect.poll(async () => (await sql`select 1 from invoices where contact_id = ${kontakte[1]!}`).length).toBe(1);
    const [rechnung] = await sql`select id from invoices where contact_id = ${kontakte[1]!}`;
    await go(`/rechnungen/${rechnung!.id}`);
    await expect(feld).toContainText("Erika Muster");

    // Deaktiviert bleibt sie an der Vorlage stehen, und das Feld sagt, was das heißt
    await alsE2e(sql, (tx) => tx`update contact_persons set deactivated_at = now() where contact_id = ${kontakte[1]!}`);
    await go(vorlage);
    await expect(feld).toContainText("Erika Muster (deaktiviert)");
    await expect(feld).toHaveAccessibleDescription(/Neue Rechnungen entstehen ohne Ansprechpartner/);
    await ohneAxeVerstoesse(page, [vorlage]);

    // Abgewählt bleibt das Feld mit dem Fokus stehen, auch ohne aktive Person, und die Wahl lässt sich zurücknehmen
    await pickOption(feld, "Keiner");
    await expect(feld).toBeFocused();
    await feld.click();
    await page.getByRole("option", { name: /^Erika Muster/ }).click();
    await expect(feld).toContainText("Erika Muster (deaktiviert)");

    await alsE2e(sql, (tx) => tx`update contact_persons set deactivated_at = null where contact_id = ${kontakte[1]!} and name = 'Max Beispiel'`);
    await go(vorlage);
    await pickOption(feld, "Max Beispiel");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Gespeichert." })).toBeVisible();
    await page.reload();
    await expect(feld).toContainText("Max Beispiel");
  } finally {
    await alsE2e(sql, async (tx) => {
      await tx`delete from invoices where contact_id = any(${kontakte})`;
      await tx`delete from recurring_invoices where contact_id = any(${kontakte})`;
      await tx`update contacts set archived_at = now() where id = any(${kontakte})`;
    });
    await sql.end();
  }
});

test("REST-API: Token mit Rechten anlegen, Rechnungsentwurf mit Bestellnummer und Beleg über die API", async ({ browser }) => {
  await go("/einstellungen?bereich=ki");
  // Ohne ANTHROPIC_API_KEY, EXTRACTION_BASE_URL und gespeicherten Schlüssel ist die Belegauslesung aus; die Karte sagt es und verweist auf die Doku
  // exact: Mit Schlüssel kommt die Karte „Grenzen der Belegauslesung“ dazu
  const auslesung = page.getByRole("region", { name: "Belegauslesung", exact: true });
  await expect(auslesung).toContainText("Die KI-Auslesung ist aus.");
  await expect(auslesung.getByRole("link", { name: "Belegauslesung einrichten" })).toHaveAttribute("href", /einrichtung\.html#ki-auslesung-von-belegen/);
  // Gibt die Umgebung keinen Anbieter vor, trägt der Inhaber den Anthropic-Schlüssel selbst ein; er kommt nie zurück in den Browser
  const schluessel = auslesung.getByLabel("Anthropic-API-Schlüssel");
  await schluessel.fill("kein-schluessel");
  await auslesung.getByRole("button", { name: "Zugang speichern" }).click();
  await expect(auslesung.getByText("Ein Schlüssel der Anthropic-API beginnt mit sk-ant-")).toBeVisible();
  await schluessel.fill("sk-ant-e2e-nie-benutzt");
  await auslesung.getByRole("button", { name: "Zugang speichern" }).click();
  await expect(auslesung).toContainText("hier hinterlegt");
  await expect(schluessel).toHaveValue("");
  expect(await page.content()).not.toContain("sk-ant-e2e");
  await auslesung.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Zugang entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(auslesung).toContainText("Die KI-Auslesung ist aus.");
  await expect(auslesung.getByRole("button", { name: "Zugang speichern" })).toBeVisible();
  // Ollama: Anbieter wechseln, Modell und Adresse genügen, ein Schlüssel ist nicht nötig
  await auslesung.getByLabel("Anbieter").selectOption("ollama");
  await auslesung.getByLabel("Modell").fill("qwen2.5vl:7b");
  await auslesung.getByLabel("Adresse (Ollama)").fill("https://ollama.example.de/v1");
  await auslesung.getByRole("button", { name: "Zugang speichern" }).click();
  await expect(auslesung).toContainText("Ollama (selbst betrieben)");
  await expect(auslesung).toContainText("keiner");
  await auslesung.getByRole("button", { name: "Entfernen" }).click();
  await page.getByRole("dialog", { name: "Zugang entfernen?" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(auslesung).toContainText("Die KI-Auslesung ist aus.");
  // Gesteuertes Kästchen: es zeigt den Stand erst nach der Antwort des Servers
  const zugang = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  await zugang.click();
  await expect(zugang).toBeChecked();
  const form = page.getByRole("form", { name: "Neues Token" });
  await form.getByLabel("Name").fill("Shop-Automation");
  const rechte = form.getByRole("group", { name: "Rechte" });
  const mcp = rechte.getByRole("group", { name: "KI-Assistent (MCP)" });
  await expect(mcp.getByRole("button", { name: "Lesen" })).toHaveAttribute("aria-pressed", "true");
  await mcp.getByRole("button", { name: "Aus" }).click();

  // Ein Haken unter „Weitere Rechte“ schließt Lesen ein (#439): Die Zeile „Belege“ sagt es an, der Fokus bleibt am Haken
  const belege = rechte.getByRole("group", { name: "Belege" });
  const stufe = (name: string) => belege.getByRole("button", { name });
  const folge = rechte
    .locator(".token-matrix-zeile")
    .filter({ has: page.getByRole("group", { name: "Belege" }) })
    .locator(".field-hint[aria-live]");
  await leerOhneAbstand(folge);
  await rechte.getByText("Weitere Rechte", { exact: true }).click();
  // Ebenso der Bankabruf eines Assistenten (#3886): Er liest mit, ohne ihn steht die Zeile wieder auf „Aus“
  const bankabruf = rechte.getByRole("checkbox", { name: /haben:bankabruf/ });
  await bankabruf.check();
  await expect(mcp.getByRole("button", { name: "Lesen" })).toHaveAttribute("aria-pressed", "true");
  await bankabruf.uncheck();
  await expect(mcp.getByRole("button", { name: "Aus" })).toHaveAttribute("aria-pressed", "true");
  const buchen = rechte.getByRole("checkbox", { name: /belege:buchen/ });
  await buchen.focus();
  await hinweisErscheint(folge, () => page.keyboard.press("Space"), /^„Belege buchen“ schließt das Lesen unter „Belege“ ein\. .* entfernen\.$/, [belege]);
  await expect(buchen).toBeFocused();
  await expect(stufe("Lesen")).toHaveAttribute("aria-pressed", "true");
  // Eine eigene Auswahl in der Zeile bleibt ohne den Haken stehen, auch „Lesen“, das schon gedrückt aussah; der Hinweis nennt dann „Aus“ dazu
  for (const eigene of ["Lesen", "Hochladen"]) {
    await stufe(eigene).click();
    await expect(folge).toHaveText(/entfernen und „Belege“ auf „Aus“ stellen\.$/);
    await buchen.focus();
    await page.keyboard.press("Space");
    await expect(buchen).not.toBeChecked();
    await expect(folge).toHaveText("");
    await expect(stufe(eigene)).toHaveAttribute("aria-pressed", "true");
    await stufe("Aus").click();
    await expect(stufe("Aus")).toHaveAttribute("aria-pressed", "true");
    await buchen.check();
  }
  await buchen.uncheck();
  await expect(stufe("Aus")).toHaveAttribute("aria-pressed", "true");

  await rechte.getByRole("group", { name: "Kontakte" }).getByRole("button", { name: "Lesen" }).click();
  await rechte.getByRole("group", { name: "Rechnungen" }).getByRole("button", { name: "Entwürfe" }).click();
  await rechte.getByRole("group", { name: "Belege" }).getByRole("button", { name: "Hochladen" }).click();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const token = await page.getByLabel(/Token für „Shop-Automation“/).inputValue();
  expect(token).toMatch(/^hb_/);
  // Ohne MCP-Recht kein Befehl für Claude Code, dafür der Hinweis auf die REST-API
  await expect(page.getByLabel("In Claude Code eintragen")).toHaveCount(0);
  await expect(page.getByText(/Für die REST-API: Adresse/)).toBeVisible();
  await expect(page.getByText("Rechte: Kontakte: Lesen · Rechnungen: Entwürfe · Belege: Hochladen")).toBeVisible();

  // Die Sitzung im Browser reicht der API nicht, nur das Token
  expect((await page.request.get("/api/v1/kontakte")).status()).toBe(401);
  const auth = { Authorization: `Bearer ${token}` };
  expect((await page.request.get("/api/v1/openapi.json")).status()).toBe(200);
  const kontakte = (await (await page.request.get("/api/v1/kontakte?q=Nordwerk", { headers: auth })).json()) as { data: { id: string }[] };
  expect(kontakte.data).toHaveLength(1);

  const entwurf = {
    contactId: kontakte.data[0]!.id,
    externalSource: "etsy",
    externalId: "3141592653",
    lines: [{ description: "Keramikbecher handgemacht", quantity: 2000, unit: "Stk.", unitPrice: 2400, taxRate: 1900 }],
  };
  const created = await page.request.post("/api/v1/rechnungen", { headers: auth, data: entwurf });
  expect(created.status()).toBe(201);
  const invoice = (await created.json()) as { id: string; gross: number; url: string; status: string };
  expect(invoice).toMatchObject({ gross: 5712, status: "draft" });

  // Der Entwurf steht in Haben wie jeder andere, mit der Position aus der API
  await go(new URL(invoice.url).pathname);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Rechnung");
  await expect(bezeichnungFeld(page, 1)).toHaveValue("Keramikbecher handgemacht");

  // Wieder weg, damit die übrigen Seiten und Bilder dieselben Daten zeigen wie ohne diesen Test
  expect((await page.request.delete(`/api/v1/rechnungen/${invoice.id}`, { headers: auth })).status()).toBe(204);

  // Ein Beleg aus einem Dokumentenarchiv, wie mit curl -F datei=@… -F externalSource=… -F externalId=…
  const beleg = {
    datei: { name: "archiv-4711.jpg", mimeType: "image/jpeg", buffer: await receiptJpeg(browser, "Druckerei Archivtest GmbH") },
    externalSource: "archiv",
    externalId: "4711",
  };
  const uploaded = await page.request.post("/api/v1/belege", { headers: auth, multipart: beleg });
  expect(uploaded.status()).toBe(201);
  const document = (await uploaded.json()) as { id: string; url: string; status: string; booked: boolean };
  expect(document).toMatchObject({ status: "neu", booked: false });

  // Unter Belege steht er als „Zu prüfen“, wie ein Upload in Haben
  await go("/belege");
  const row = page.getByRole("link", { name: /archiv-4711\.jpg/ });
  await expect(row).toContainText("Zu prüfen");
  await row.click();
  await page.waitForURL(new URL(document.url).pathname);
  await warteAufSeite(page);
  // Nicht buchen: wieder löschen, damit die übrigen Seiten und Bilder dieselben Daten zeigen wie ohne diesen Test
  await belegLoeschen(page);
  await page.waitForURL(/\/belege(\?.*)?$/);
  expect((await page.request.get(`/api/v1/belege/${document.id}`, { headers: auth })).status()).toBe(404);

  // Jeder Aufruf steht im Protokoll, ohne Inhalte
  await go("/einstellungen?bereich=ki");
  const calls = page.getByRole("region", { name: "Letzte Aufrufe" });
  await expect(calls.getByText("POST /rechnungen").first()).toBeVisible();
  await expect(calls.getByText("POST /belege").first()).toBeVisible();
});

test("REST-API: Rechte zum Festschreiben und Mahnen nur mit Quelle (#1918, #3562, #3646)", async () => {
  await go("/einstellungen?bereich=ki");
  const zugang = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  if (!(await zugang.isChecked())) await zugang.click();
  await expect(zugang).toBeChecked();
  const form = page.getByRole("form", { name: "Neues Token" });
  const rechte = form.getByRole("group", { name: "Rechte" });

  // Ein Dienst legt zuerst einen Entwurf mit externer Referenz an; erst dann gibt es eine Quelle zur Wahl
  await form.getByLabel("Name").fill("Shop-Entwürfe");
  await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
  await rechte.getByRole("group", { name: "Kontakte" }).getByRole("button", { name: "Lesen" }).click();
  await rechte.getByRole("group", { name: "Rechnungen" }).getByRole("button", { name: "Entwürfe" }).click();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const auth = { Authorization: `Bearer ${await page.getByLabel(/Token für „Shop-Entwürfe“/).inputValue()}` };
  const kontakte = (await (await page.request.get("/api/v1/kontakte?q=Nordwerk", { headers: auth })).json()) as { data: { id: string }[] };
  const entwurf = await page.request.post("/api/v1/rechnungen", {
    headers: auth,
    data: {
      contactId: kontakte.data[0]!.id,
      externalSource: "e2eshop",
      externalId: "1918-1",
      lines: [{ description: "Becher", quantity: 1000, unit: "Stk.", unitPrice: 1990, taxRate: 1900 }],
    },
  });
  expect(entwurf.status()).toBe(201);
  const invoice = (await entwurf.json()) as { id: string };

  await go("/einstellungen?bereich=ki");
  await form.getByLabel("Name").fill("Shop-Festschreiben");
  await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
  await rechte.getByText("Weitere Rechte", { exact: true }).click();
  await rechte.getByRole("checkbox", { name: /rechnungen:festschreiben/ }).check();
  await form.getByLabel("Quelle des Dienstes").click();
  await page.getByRole("option", { name: "e2eshop", exact: true }).click();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const festschreiben = { Authorization: `Bearer ${await page.getByLabel(/Token für „Shop-Festschreiben“/).inputValue()}` };
  await expect(page.getByText(/Nur für Rechnungen der Quelle e2eshop, nur „Bereits bezahlt“/)).toBeVisible();

  // Unbezahlte Entwürfe nur mit dem Haken, den es erst mit dem Recht zum Festschreiben gibt und der aus ist (#3558)
  await go("/einstellungen?bereich=ki");
  await form.getByLabel("Name").fill("Shop-Abo");
  await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
  await rechte.getByText("Weitere Rechte", { exact: true }).click();
  const unbezahlt = form.getByRole("checkbox", { name: /Auch unbezahlte Entwürfe festschreiben/ });
  await expect(unbezahlt).toHaveCount(0);
  await rechte.getByRole("checkbox", { name: /rechnungen:festschreiben/ }).check();
  await expect(unbezahlt).not.toBeChecked();
  await unbezahlt.check();
  // Ohne das Recht verschwindet der Haken und ist beim nächsten Mal wieder aus
  await rechte.getByRole("checkbox", { name: /rechnungen:festschreiben/ }).uncheck();
  await expect(unbezahlt).toHaveCount(0);
  await rechte.getByRole("checkbox", { name: /rechnungen:festschreiben/ }).check();
  await expect(unbezahlt).not.toBeChecked();
  await unbezahlt.check();
  await form.getByLabel("Quelle des Dienstes").click();
  await page.getByRole("option", { name: "e2eshop", exact: true }).click();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  await expect(page.getByLabel(/Token für „Shop-Abo“/)).toBeVisible();
  await expect(page.getByText(/Nur für Rechnungen der Quelle e2eshop, auch unbezahlte Entwürfe/)).toBeVisible();
  await expect(page.getByText(/Nur für Rechnungen der Quelle e2eshop, nur „Bereits bezahlt“/)).toBeVisible();

  // Ohne „Bereits bezahlt“ bleibt der Entwurf stehen; so ändert der Test keine Nummern und keine Buchungen
  const abgelehnt = await page.request.post(`/api/v1/rechnungen/${invoice.id}/festschreiben`, { headers: festschreiben, data: {} });
  expect(abgelehnt.status()).toBe(422);
  expect(((await abgelehnt.json()) as { error: { message: string } }).error.message).toMatch(/Bereits bezahlt/);

  // Mahnen gilt für dieselbe Quelle, ohne den Haken für unbezahlte Entwürfe (#3562)
  await go("/einstellungen?bereich=ki");
  await form.getByLabel("Name").fill("Shop-Mahnen");
  await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
  await rechte.getByText("Weitere Rechte", { exact: true }).click();
  await rechte.getByRole("checkbox", { name: /rechnungen:mahnen/ }).check();
  await expect(unbezahlt).toHaveCount(0);
  // Mit beiden Rechten eine Quelle für beide, unter dem Festschreiben samt Haken; ohne Festschreiben wandert sie zum Mahnen
  await rechte.getByRole("checkbox", { name: /rechnungen:festschreiben/ }).check();
  await expect(form.getByLabel("Quelle des Dienstes")).toHaveCount(1);
  await expect(unbezahlt).toHaveCount(1);
  await rechte.getByRole("checkbox", { name: /rechnungen:festschreiben/ }).uncheck();
  await expect(form.getByLabel("Quelle des Dienstes")).toHaveCount(1);
  await expect(unbezahlt).toHaveCount(0);
  await form.getByLabel("Quelle des Dienstes").click();
  await page.getByRole("option", { name: "e2eshop", exact: true }).click();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const mahnen = { Authorization: `Bearer ${await page.getByLabel(/Token für „Shop-Mahnen“/).inputValue()}` };
  await expect(page.getByText(/^Nur für Rechnungen der Quelle e2eshop$/)).toBeVisible();
  // Einen Entwurf mahnt das Token nicht, den Mahnstand liest es mit
  const mahnung = await page.request.post(`/api/v1/rechnungen/${invoice.id}/mahnungen`, { headers: mahnen, data: { level: 1 } });
  expect(mahnung.status()).toBe(422);
  expect(((await mahnung.json()) as { error: { message: string } }).error.message).toMatch(/Entwurf/);
  expect((await page.request.get(`/api/v1/rechnungen/${invoice.id}/mahnungen`, { headers: mahnen })).status()).toBe(404);

  // Lieferscheine zur Rechnung festschreiben: eigenes Recht derselben Quelle (#3646)
  await go("/einstellungen?bereich=ki");
  await form.getByLabel("Name").fill("Shop-Lieferscheine");
  await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
  await rechte.getByText("Weitere Rechte", { exact: true }).click();
  await rechte.getByRole("checkbox", { name: /lieferscheine:festschreiben/ }).check();
  await expect(unbezahlt).toHaveCount(0);
  await form.getByLabel("Quelle des Dienstes").click();
  await page.getByRole("option", { name: "e2eshop", exact: true }).click();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const lieferscheine = { Authorization: `Bearer ${await page.getByLabel(/Token für „Shop-Lieferscheine“/).inputValue()}` };
  await expect(page.getByText(/^Nur für Lieferscheine der Quelle e2eshop$/)).toBeVisible();
  // Ohne Lieferschein festzuschreiben, damit die Nummern der übrigen Tests bleiben: Das Recht reicht bis zur Suche
  const unbekannt = "00000000-0000-4000-8000-000000000000";
  expect((await page.request.post(`/api/v1/lieferscheine/${unbekannt}/festschreiben`, { headers: lieferscheine, data: {} })).status()).toBe(404);
  expect((await page.request.post(`/api/v1/lieferscheine/${unbekannt}/festschreiben`, { headers: mahnen, data: {} })).status()).toBe(403);
  expect((await page.request.delete(`/api/v1/rechnungen/${invoice.id}`, { headers: auth })).status()).toBe(204);
});

test("Entwürfe einer Quelle gemeinsam freigeben: prüfen, Grund nennen, Auswahl und Rückfrage (#2638)", async () => {
  await go("/einstellungen?bereich=ki");
  const zugang = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  if (!(await zugang.isChecked())) await zugang.click();
  await expect(zugang).toBeChecked();
  const form = page.getByRole("form", { name: "Neues Token" });
  const rechte = form.getByRole("group", { name: "Rechte" });
  await form.getByLabel("Name").fill("Abo-Entwürfe");
  await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
  await rechte.getByRole("group", { name: "Kontakte" }).getByRole("button", { name: "Lesen" }).click();
  await rechte.getByRole("group", { name: "Rechnungen" }).getByRole("button", { name: "Entwürfe" }).click();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const headers = { Authorization: `Bearer ${await page.getByLabel(/Token für „Abo-Entwürfe“/).inputValue()}` };
  const kontakte = (await (await page.request.get("/api/v1/kontakte?q=Nordwerk", { headers })).json()) as { data: { id: string }[] };
  const ids: string[] = [];
  for (const [externalId, taxRate] of [
    ["2638-1", 1900],
    ["2638-2", 0],
  ] as const) {
    const antwort = await page.request.post("/api/v1/rechnungen", {
      headers,
      data: {
        contactId: kontakte.data[0]!.id,
        externalSource: "e2eabo",
        externalId,
        lines: [{ description: "Monatsabo", quantity: 1000, unit: "Stk.", unitPrice: 1990, taxRate }],
      },
    });
    expect(antwort.status()).toBe(201);
    ids.push(((await antwort.json()) as { id: string }).id);
  }

  await go("/rechnungen");
  await page.getByRole("link", { name: "Gemeinsam prüfen und festschreiben" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Entwürfe freigeben" })).toBeVisible();
  // Der gezeigte Lauf steht in der Adresse: Sonst zeigte die Seite nach dem Festschreiben den nächsten, ohne das Ergebnis
  await expect(page).toHaveURL(/[?&]quelle=/);
  await page.getByRole("combobox", { name: "Quelle und Rechnungsdatum" }).click();
  await page.getByRole("option", { name: /^e2eabo · .* · 2 Entwürfe$/ }).click();
  await page.getByRole("button", { name: "2 Entwürfe prüfen" }).click();
  await expect(page.getByText("1 Entwurf bereit, 1 nicht dabei.")).toBeFocused();
  // 0 % auf „Regulär“ fragt beim Festschreiben zurück und bleibt mit dem Grund liegen
  const nichtDabei = page.getByRole("region", { name: "Nicht dabei (1)" });
  await expect(nichtDabei.getByText("2638-2")).toBeVisible();
  await expect(nichtDabei.getByText(/Positionen zu 0 %/)).toBeVisible();
  const bereit = page.getByRole("region", { name: "Bereit zum Festschreiben (1)" });
  await expect(bereit.getByText(/1\s×\sÜberweisung/)).toBeVisible();
  await bereit.getByRole("button", { name: /^Eine Rechnung festschreiben/ }).click();
  const frage = page.getByRole("dialog", { name: /^Eine Rechnung festschreiben/ });
  await expect(frage).toContainText("23,68 €");
  // Abbrechen: So ändert der Test keine Nummern und keine Buchungen; das Festschreiben prüft entwuerfe-freigeben.test.ts
  await frage.getByRole("button", { name: "Abbrechen" }).click();
  await bereit.getByLabel("Alle auswählen").uncheck();
  await expect(bereit.getByRole("button", { name: /^0 Rechnungen festschreiben/ })).toBeDisabled();
  expect(await axeVerstoesse(page)).toEqual([]);
  for (const id of ids) expect((await page.request.delete(`/api/v1/rechnungen/${id}`, { headers })).status()).toBe(204);
});

test("Adressbuch per CardDAV (#3554): Token als Passwort, Karten lesen, nichts schreiben", async () => {
  await go("/einstellungen?bereich=ki");
  const zugang = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  if (!(await zugang.isChecked())) await zugang.click();
  await expect(zugang).toBeChecked();
  const form = page.getByRole("form", { name: "Neues Token" });
  const rechte = form.getByRole("group", { name: "Rechte" });
  await form.getByLabel("Name").fill("Adressbuch Handy");
  await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
  await rechte.getByText("Weitere Rechte", { exact: true }).click();
  await rechte.getByRole("checkbox", { name: /adressbuch:lesen/ }).check();
  await sitzungAuffrischen(DURCHLAUF);
  await form.getByRole("button", { name: "Token anlegen" }).click();
  const token = await page.getByLabel(/Token für „Adressbuch Handy“/).inputValue();
  await expect(page.getByText(/Fürs Adressbuch im Handy \(CardDAV-Account\): Server/)).toBeVisible();
  await expect(page.getByText(/Für die REST-API: Adresse/)).toHaveCount(0);

  // Wie ein iPhone: ohne Anmeldung kommt die Aufforderung, .well-known führt zum Adressbuch; PROPFIND und REPORT müssen
  // durch den Server bis zum Handler kommen, die Route kennt sie nur über ANY
  const ohne = await page.request.fetch("/api/carddav/", { method: "PROPFIND", headers: { Depth: "0" } });
  expect(ohne.status()).toBe(401);
  expect(ohne.headers()["www-authenticate"]).toBe('Basic realm="Haben", charset="UTF-8"');
  const wellKnown = await page.request.fetch("/.well-known/carddav", { method: "PROPFIND", maxRedirects: 0 });
  expect(wellKnown.status()).toBe(301);
  expect(wellKnown.headers().location).toBe("/api/carddav/");

  const anmeldung = { Authorization: `Basic ${Buffer.from(`beliebig:${token}`).toString("base64")}`, "Content-Type": "application/xml; charset=utf-8" };
  const liste = await page.request.fetch("/api/carddav/kontakte/", {
    method: "PROPFIND",
    headers: { ...anmeldung, Depth: "1" },
    data: '<propfind xmlns="DAV:"><prop><getetag/></prop></propfind>',
  });
  expect(liste.status()).toBe(207);
  const karten = [...(await liste.text()).matchAll(/<D:href>([^<]*\.vcf)<\/D:href>/g)].map((m) => m[1]!);
  expect(karten.length).toBeGreaterThan(0);

  const sync = await page.request.fetch("/api/carddav/kontakte/", {
    method: "REPORT",
    headers: { ...anmeldung, Depth: "1" },
    data: '<D:sync-collection xmlns:D="DAV:"><D:sync-token/><D:sync-level>1</D:sync-level><D:prop><D:getetag/></D:prop></D:sync-collection>',
  });
  expect(sync.status()).toBe(207);
  expect(await sync.text()).toContain("<D:sync-token>https://haben.app/ns/sync/");

  const multiget = await page.request.fetch("/api/carddav/kontakte/", {
    method: "REPORT",
    headers: { ...anmeldung, Depth: "1" },
    data: `<C:addressbook-multiget xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:carddav"><D:prop><D:getetag/><C:address-data/></D:prop>${karten
      .map((href) => `<D:href>${href}</D:href>`)
      .join("")}</C:addressbook-multiget>`,
  });
  expect(multiget.status()).toBe(207);
  expect(await multiget.text()).toContain("FN:Nordwerk Software GmbH");

  // Nur lesen: Schreiben lehnt der Server ab, ohne etwas zu ändern
  const put = await page.request.fetch(karten[0]!, {
    method: "PUT",
    headers: { ...anmeldung, "Content-Type": "text/vcard" },
    data: "BEGIN:VCARD\r\nEND:VCARD\r\n",
  });
  expect(put.status()).toBe(403);

  await go("/einstellungen?bereich=ki");
  await expect(page.getByRole("region", { name: "Letzte Aufrufe" }).getByText("CardDAV PUT").first()).toBeVisible();
});

test("Connector per OAuth (#96): registrieren, im Browser zustimmen, lesen und in den Einstellungen widerrufen", async () => {
  // Ausgeschaltet gibt es den OAuth-Weg nicht: jeder Endpunkt und die Zustimmungsseite antworten 404
  await go("/einstellungen?bereich=ki");
  const zugang = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
  await zugang.click();
  await expect(zugang).not.toBeChecked();
  for (const pfad of ["/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/mcp"])
    expect((await page.request.get(pfad)).status(), pfad).toBe(404);
  for (const pfad of ["/api/oauth/register", "/api/oauth/token"]) expect((await page.request.post(pfad, { data: {} })).status(), pfad).toBe(404);
  expect((await page.goto("/oauth/autorisieren?response_type=code"))?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Seite nicht gefunden" })).toBeVisible();
  await go("/einstellungen?bereich=ki");
  await zugang.click();
  await expect(zugang).toBeChecked();

  // Lehnt Haben die Anfrage ab (unbekannter Client), führt die Karte trotzdem weiter (DESIGN.md, Seiten ohne Navigation)
  await go("/oauth/autorisieren?response_type=code&client_id=unbekannt");
  await expect(page.getByRole("alert")).toContainText("Dieser Client ist in Haben nicht registriert.");
  await expect(page.locator(".auth-card .actions").getByRole("link", { name: "Zur Übersicht" })).toBeVisible();

  const metadaten = (await (await page.request.get("/.well-known/oauth-authorization-server")).json()) as Record<string, string>;
  const ressource = (await (await page.request.get("/.well-known/oauth-protected-resource")).json()) as { resource: string };
  const redirect = "http://127.0.0.1:9/callback";
  const registriert = await page.request.post(new URL(metadaten.registration_endpoint!).pathname, {
    data: { redirect_uris: [redirect], client_name: "Claude E2E", token_endpoint_auth_method: "none" },
  });
  expect(registriert.status()).toBe(201);
  const { client_id } = (await registriert.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  // Den Rücksprung zum Client fängt der Test ab; „1e5“ sähe für den Router wie JSON aus und muss unverändert zurückkommen
  let rueckweg = "";
  await page.route("http://127.0.0.1:9/**", (route) => {
    rueckweg = route.request().url();
    return route.fulfill({ body: "ok" });
  });
  const anfrage = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: redirect,
    state: "1e5",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: ressource.resource,
  });
  // Zulassen verlangt eine frische Anmeldung: Die Sitzung des Durchlaufs ist älter als fünf Minuten
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  await sql`update session set created_at = now() - interval '10 minutes'`;
  await sql.end();
  await go(`/oauth/autorisieren?${anfrage}`);
  await expect(page.getByRole("heading", { level: 1, name: "KI-Assistent verbinden" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Zum Zulassen melde dich bitte erneut an");
  await expect(page.getByRole("button", { name: "Zulassen" })).toHaveCount(0);
  await page.getByRole("button", { name: "Erneut anmelden" }).click();
  await page.waitForURL(/\/login\?weiter=/);
  await warteAufHydrierung(page);
  await page.getByRole("button", { name: "Passwort verwenden" }).click();
  await page.getByLabel("E-Mail").fill(USER.email);
  await page.getByLabel("Passwort").fill(USER.password);
  const seite = page.waitForResponse((antwort) => new URL(antwort.url()).pathname === "/oauth/autorisieren" && antwort.request().isNavigationRequest());
  await page.getByRole("button", { name: "Mit Passwort anmelden" }).click();
  await page.waitForURL(/\/oauth\/autorisieren\?/);
  await warteAufHydrierung(page);
  // Clickjacking (RFC 9700, 4.16): die Zustimmung steht in keinem Rahmen, auch nicht auf derselben Origin
  const kopf = (await seite).headers();
  expect(kopf["content-security-policy"]).toBe("frame-ancestors 'none'");
  expect(kopf["x-frame-options"]).toBe("DENY");
  // Den Namen wählt der Client selbst; er steht deshalb nur als „nennt sich …“ da, mit der Warnung davor
  const zustimmung = page.getByRole("main");
  await expect(zustimmung).toContainText("Ein KI-Assistent möchte deine Buchhaltung in Haben lesen. Er nennt sich „Claude E2E“.");
  await expect(zustimmung).toContainText("Nur zulassen, wenn du diese Verbindung gerade selbst eingerichtet hast.");
  await expect(zustimmung).toContainText("127.0.0.1:9");
  // Mehr als lesen darf der Assistent nur mit dem Haken, und der ist erst aus (#3885)
  const entwuerfe = zustimmung.getByRole("checkbox", { name: "Entwürfe für Rechnungen und Angebote anlegen" });
  await expect(entwuerfe).not.toBeChecked();
  await entwuerfe.check();
  // Ebenso der Bankabruf, mit eigenem Haken (#3886)
  const bankabruf = zustimmung.getByRole("checkbox", { name: "Bankabruf starten" });
  await expect(bankabruf).not.toBeChecked();
  await bankabruf.check();
  expect(await axeVerstoesse(page)).toEqual([]);
  await page.getByRole("button", { name: "Zulassen" }).click();
  await expect.poll(() => rueckweg).toContain("code=");
  const zurueck = new URL(rueckweg);
  expect(zurueck.searchParams.get("state")).toBe("1e5");

  const tokens = await page.request.post(new URL(metadaten.token_endpoint!).pathname, {
    form: { grant_type: "authorization_code", code: zurueck.searchParams.get("code")!, code_verifier: verifier, client_id, redirect_uri: redirect },
  });
  expect(tokens.status()).toBe(200);
  const { access_token } = (await tokens.json()) as { access_token: string };
  const mcp = (method: string, params: Record<string, unknown>) =>
    page.request.post("/api/mcp", {
      headers: { Authorization: `Bearer ${access_token}`, Accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method, params },
    });
  const werkzeuge = () => mcp("tools/list", {});
  const liste = (await (await werkzeuge()).json()) as { result: { tools: { name: string }[] } };
  expect(liste.result.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["rechnung_entwurf_anlegen", "bankumsaetze_abrufen"]));

  // Rechnung und Angebot nennen im Editor den Assistenten; wieder gelöscht, ändert der Test keine Nummern (#3885)
  const entwurfAnlegen = async (name: string) => {
    const positionen = [{ bezeichnung: "Wartung", menge: 1.5, einheit: "Std.", einzelpreis: 80 }];
    const angelegt = await mcp("tools/call", { name, arguments: { kennung: "e2e-wartung", positionen } });
    const antwort = (await angelegt.json()) as { result: { content: { text: string }[] } };
    return JSON.parse(antwort.result.content[0]!.text) as { id: string; link: string };
  };
  const vomAssistenten = page.getByRole("status").filter({ hasText: "Diesen Entwurf hat der KI-Assistent „Claude E2E“ angelegt." });
  const entwurf = await entwurfAnlegen("rechnung_entwurf_anlegen");
  expect(new URL(entwurf.link).pathname).toBe(`/rechnungen/${entwurf.id}`);
  await go(`/rechnungen/${entwurf.id}`);
  await expect(vomAssistenten).toBeVisible();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/rechnungen$/);
  const angebot = await entwurfAnlegen("angebot_entwurf_anlegen");
  expect(new URL(angebot.link).pathname).toBe(`/angebote/${angebot.id}`);
  await go(`/angebote/${angebot.id}`);
  await expect(vomAssistenten).toBeVisible();
  await editorMenue(page, "Entwurf löschen");
  await bestaetigen(page, "Entwurf löschen");
  await page.waitForURL(/\/angebote$/);

  await go("/einstellungen?bereich=ki");
  const verbindung = page.getByRole("region", { name: "API-Tokens" }).locator(".history-row", { hasText: "Claude E2E" });
  await expect(verbindung).toContainText("OAuth-Verbindung");
  await expect(verbindung).toContainText("KI-Assistent (MCP): Entwürfe, Bankabruf");
  await verbindung.getByRole("button", { name: "Widerrufen" }).click();
  await expect(page.getByRole("dialog")).toContainText("Verbindung „Claude E2E“ widerrufen?");
  await bestaetigen(page, "Widerrufen");
  // Der Knopf „Widerrufen“ steht schon vorher in der Zeile; erst ohne ihn ist der Widerruf gespeichert
  await expect(verbindung.getByRole("button", { name: "Widerrufen" })).toHaveCount(0);
  await expect(verbindung).toContainText("Widerrufen");
  const abgelehnt = await werkzeuge();
  expect(abgelehnt.status()).toBe(401);
  expect(abgelehnt.headers()["www-authenticate"]).toContain("resource_metadata=");
});

test("OAuth-Zustimmung steht auch unter anderer Schreibweise der Adresse in keinem Rahmen (RFC 9700, 4.16)", async () => {
  // Der Router unterscheidet Groß- und Kleinschreibung nicht; dieselbe Seite darf nicht ohne Schutz zu haben sein
  for (const pfad of ["/OAUTH/Autorisieren", "/oauth/AUTORISIEREN", "/oauth/%61utorisieren"]) {
    const antwort = await page.request.get(`${pfad}?response_type=code`, { maxRedirects: 0 });
    expect(antwort.status(), pfad).toBe(200);
    expect(antwort.headers()["content-type"], pfad).toContain("text/html");
    expect(antwort.headers()["content-security-policy"], pfad).toBe("frame-ancestors 'none'");
    expect(antwort.headers()["x-frame-options"], pfad).toBe("DENY");
  }
});

test("CSV-Import: Kontakte, Artikel und Anlagen mit Vorschau, Zuordnung und Dubletten", async ({ browser }) => {
  // Kontakte wie aus Excel unter Windows: Windows-1252, Semikolon; die E-Mail-Spalte heißt anders und wird von Hand zugeordnet
  const kontakte = [
    "Kundennummer;Firmenname;Straße;PLZ;Ort;Land;Elektronische Post;IBAN",
    "K-900;Brückenbau Süd GmbH;Talstraße 3;79098;Freiburg;DE;info@brueckenbau.example;DE89 3704 0044 0532 0130 00",
    "K-901;Nordwerk Software GmbH;Hafenstraße 5;20457;Hamburg;DE;;",
    "K-902;Öko-Druck eG;Feldweg 1;34117;Kassel;Deutschland;druck@oeko.example;DE89 3704 0044 0532 0130 01",
    "K-903;Weinhaus Ahr GmbH;Ahrstraße 7;53474;Bad Neuenahr;276;;",
  ].join("\r\n");
  await go("/einstellungen?bereich=import");
  await page.getByRole("link", { name: "CSV importieren" }).click();
  await page.waitForURL(/\/csv-import\?art=kontakte$/);
  // Die Arten sind Reiter mit eigener Adresse, der gewählte trägt aria-current (#2112)
  const arten = page.getByRole("navigation", { name: "Was importieren" });
  await expect(arten).toHaveClass("tabs");
  await expect(arten.getByRole("link", { name: "Kontakte" })).toHaveAttribute("aria-current", "page");
  await expect(arten.locator('[aria-current="page"]')).toHaveCount(1);
  await page.getByLabel("CSV-Datei").setInputFiles([{ name: "kontakte.csv", mimeType: "text/csv", buffer: Buffer.from(kontakte, "latin1") }]);
  await page.getByRole("button", { name: "Vorschau" }).click();
  const mapping = page.getByRole("region", { name: "Spalten zuordnen" });
  await expect(mapping).toContainText("Erkannt: Windows-1252, Semikolon, 8 Spalten");
  await expect(mapping.getByLabel("Firma")).toHaveValue("1");
  await expect(mapping.getByLabel("E-Mail")).toHaveValue("");
  await mapping.getByLabel("E-Mail").selectOption({ label: "Elektronische Post" });
  const preview = page.getByRole("region", { name: "Vorschau" });
  await expect(preview).toContainText("2 neu, 1 Dublette, 1 mit Fehlern");
  await expect(preview).toContainText("Gibt es schon (Name nordwerk software gmbh)");
  await expect(preview).toContainText("IBAN: „DE89 3704 0044 0532 0130 01“ ist ungültig");
  // Barrierefreiheit mit Zuordnung und Vorschau, in eigenem Kontext (axe braucht ihn); barrierefreiheit.spec.ts sieht nur das leere Formular
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  await axePage.goto(new URL("/csv-import?art=kontakte", page.url()).toString());
  // Erst nach der Hydration wählen; sonst verwirft React die gewählte Datei
  await warteAufHydrierung(axePage);
  await axePage.getByLabel("CSV-Datei").setInputFiles([{ name: "kontakte.csv", mimeType: "text/csv", buffer: Buffer.from(kontakte, "latin1") }]);
  await axePage.getByRole("button", { name: "Vorschau" }).click();
  await expect(axePage.getByRole("region", { name: "Vorschau" })).toContainText("mit Fehlern");
  const { violations } = await new AxeBuilder({ page: axePage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  await context.close();
  await preview.getByRole("button", { name: "2 Kontakte übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "übernommen" })).toHaveText(
    "2 Kontakte übernommen, 1 Dublette und 1 fehlerhafte Zeile übersprungen.",
  );
  await go("/kontakte");
  const liste = page.getByRole("region", { name: "Kontaktliste" });
  await expect(liste).toContainText("Brückenbau Süd GmbH");
  await expect(liste).toContainText("Weinhaus Ahr GmbH");
  await expect(liste).not.toContainText("Öko-Druck eG");

  // Artikel als UTF-8 mit Komma, Preise deutsch in Anführungszeichen
  const artikel = [
    "Artikelnummer,Bezeichnung,Einheit,Nettopreis,Umsatzsteuer",
    'CSV-1,Datenmigration,Tag,"1.150,00",19',
    'CSV-2,Fachbuch Steuern,Stück,"39,90",7',
  ].join("\n");
  await go("/einstellungen?bereich=import");
  await pickOption(page.getByRole("combobox", { name: "Was importieren?" }), "Artikel");
  await page.getByRole("link", { name: "CSV importieren" }).click();
  await page.waitForURL(/art=artikel$/);
  await page.getByLabel("CSV-Datei").setInputFiles([{ name: "artikel.csv", mimeType: "text/csv", buffer: Buffer.from(artikel) }]);
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(page.getByRole("region", { name: "Spalten zuordnen" })).toContainText("Erkannt: UTF-8, Komma");
  await page.getByRole("button", { name: "2 Artikel übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "übernommen" })).toHaveText("2 Artikel übernommen.");
  await go("/artikel");
  await expect(page.getByRole("region", { name: "Artikelliste" })).toContainText("Datenmigration");

  // Ein zweiter Import kann den extern gepflegten Artikelstamm über die Artikelnummer aktualisieren
  const aktualisierung = ["Artikelnummer,Bezeichnung,Einheit,Nettopreis,Umsatzsteuer", 'CSV-1,Datenmigration aktualisiert,Tag,"1.200,00",19'].join("\n");
  await go("/einstellungen?bereich=import");
  await pickOption(page.getByRole("combobox", { name: "Was importieren?" }), "Artikel");
  await page.getByRole("link", { name: "CSV importieren" }).click();
  await page.waitForURL(/art=artikel$/);
  await page.getByLabel("Vorhandene Artikel").selectOption("aktualisieren");
  await page.getByLabel("CSV-Datei").setInputFiles([{ name: "artikel-aktualisierung.csv", mimeType: "text/csv", buffer: Buffer.from(aktualisierung) }]);
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(page.getByRole("region", { name: "Vorschau" })).toContainText("1 geändert");
  await page.getByRole("button", { name: "1 Artikel übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "aktualisiert" })).toHaveText("0 Artikel übernommen, 1 Artikel aktualisiert.");

  // Zwei baugleiche Anlagen mit eigener Inventarnummer, eine wiederholte Nummer und eine Anschaffung nach dem Stichtag
  const anlagen = [
    "Bezeichnung;Art;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Restbuchwert;Inventarnummer",
    `Lastenrad;Fahrzeug;01.04.${YEAR - 2};4.800,00;6;3.600,00;RAD-1`,
    `Lastenrad;Fahrzeug;01.04.${YEAR - 2};4.800,00;6;3.600,00;RAD-2`,
    `Lastenrad;Fahrzeug;01.04.${YEAR - 2};4.800,00;6;3.600,00;RAD-1`,
    `Neuer Monitor;Computer;02.01.${YEAR};900,00;;900,00;`,
  ].join("\n");
  await go("/einstellungen?bereich=import");
  await pickOption(page.getByRole("combobox", { name: "Was importieren?" }), "Anlagen");
  await page.getByRole("link", { name: "CSV importieren" }).click();
  await page.waitForURL(/art=anlagen$/);
  await page.getByLabel("Erster Tag in Haben").fill(`${YEAR}-01-01`);
  await page.getByLabel("CSV-Datei").setInputFiles([{ name: "anlagen.csv", mimeType: "text/csv", buffer: Buffer.from(anlagen) }]);
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(page.getByRole("region", { name: "Vorschau" })).toContainText("als Beleg mit der Kategorie Anlagegut buchen");
  // Ein anderer Stichtag nach der Vorschau gilt nicht ungesehen: Der Import übernähme sonst andere Werte als gezeigt
  await page.getByLabel("Erster Tag in Haben").fill(`${YEAR - 1}-01-01`);
  await expect(page.getByRole("button", { name: "2 Anlagen übernehmen" })).toHaveCount(0);
  await page.getByLabel("Erster Tag in Haben").fill(`${YEAR}-01-01`);
  await page.getByRole("button", { name: "Vorschau" }).click();
  await page.getByRole("button", { name: "2 Anlagen übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "übernommen" })).toHaveText("2 Anlagen übernommen, 1 Dublette und 1 fehlerhafte Zeile übersprungen.");
  await go(`/anlagen?jahr=${YEAR}`);
  await expect(page.getByText("Lastenrad").first()).toBeVisible();
});

test("Anlage: Wechsel ohne Neuladen zwischen den baugleichen Anlagen aus dem Import zeigt die Angaben der zweiten, die Meldung der ersten geht (#1839)", async () => {
  // Die Lastenräder aus dem Test davor: in einer Transaktion angelegt, also mit demselben updated_at
  const angaben = page.getByRole("region", { name: "Angaben" });
  const notiz = angaben.getByRole("textbox", { name: "Notiz" });
  const gespeichert = page.getByRole("status").filter({ hasText: "Gespeichert." });
  await go("/anlagen");
  await ueberSchnellsuche(page, "RAD-1", /Lastenrad/);
  await expect(page.getByRole("heading", { level: 1, name: "Lastenrad" })).toBeVisible();
  await expect(notiz).toHaveValue("RAD-1");
  await ueberSchnellsuche(page, "RAD-2", /Lastenrad/);
  await expect(notiz).toHaveValue("RAD-2");

  // Gespeichert, dann zurück: Die Meldung gehört zur anderen Anlage
  await angaben.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(gespeichert).toBeVisible();
  await ueberSchnellsuche(page, "RAD-1", /Lastenrad/);
  await expect(notiz).toHaveValue("RAD-1");
  await expect(gespeichert).toHaveCount(0);
});

test("CSV-Import: Debitoren und Kreditoren aus DATEV-Stammdaten, Vorschlag nur mit Bestätigung (#472)", async ({ browser }) => {
  // Kopf und Spalten wie EXTF_GP_Stamm_*.csv aus sevDesk, Zeilen erfunden; Brückenbau Süd GmbH (K-900) kam im Test davor
  const spalten = readFileSync(new URL("../../../packages/import/test-fixtures/sevdesk/buchhaltung-2.0/extf-gp-stamm.csv", import.meta.url), "utf-8")
    .split(/\r?\n/)[1]!
    .split(";");
  const zeile = (werte: Record<string, string>) => spalten.map((name) => werte[name] ?? "").join(";");
  const firma = (konto: string, name: string, werte: Record<string, string> = {}) =>
    zeile({ Konto: konto, "Name (Adressatentyp Unternehmen)": name, ...werte });
  const gpStamm = [
    `"EXTF";700;16;"Debitoren/Kreditoren";5;;;;;;1;1;${YEAR}0101;4;;;;;;;;;;;;;;;;;`,
    spalten.join(";"),
    firma("10901", "Nordlicht Design GmbH", { "EU-Mitgliedstaat": "DE", "EU-UStId.": "136695976", Ort: "Kiel" }),
    firma("70901", "Nordlicht Design GmbH", { "EU-Mitgliedstaat": "DE", "EU-UStId.": "136695976" }),
    firma("10902", "Brückenbau Süd", { Kundennummer: "K-900" }),
    firma("8400", "Erlöse 19 %"),
  ].join("\r\n");
  const datei = [{ name: `EXTF_GP_Stamm_${YEAR}.csv`, mimeType: "text/csv", buffer: Buffer.from(gpStamm) }];
  await go("/csv-import?art=kontakte");
  await page.getByLabel("CSV-Datei").setInputFiles(datei);
  await page.getByRole("button", { name: "Vorschau" }).click();
  const preview = page.getByRole("region", { name: "Vorschau" });
  await expect(preview).toContainText("Erkannt: DATEV-Stammdaten Debitoren/Kreditoren, UTF-8");
  await expect(page.getByRole("region", { name: "Spalten zuordnen" })).toHaveCount(0);
  await expect(preview).toContainText("1 neu, 1 Vorschlag zum Bestätigen, 0 Dubletten, 1 mit Fehlern");
  await expect(preview.getByRole("row", { name: /Nordlicht Design GmbH/ })).toContainText("Debitor 10901 und Kreditor 70901: gleiche USt-IdNr. DE136695976");
  await expect(preview).toContainText("Debitor 10902 an „Brückenbau Süd GmbH“ vergeben (gleiche Kundennummer)");
  await expect(preview).toContainText("„8400“ ist kein Personenkonto");
  // Barrierefreiheit mit dem Kontrollkästchen in der Tabelle, in eigenem Kontext wie im Test davor
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  await axePage.goto(new URL("/csv-import?art=kontakte", page.url()).toString());
  // Erst nach der Hydration wählen; sonst verwirft React die gewählte Datei
  await warteAufHydrierung(axePage);
  await axePage.getByLabel("CSV-Datei").setInputFiles(datei);
  await axePage.getByRole("button", { name: "Vorschau" }).click();
  await expect(axePage.getByRole("checkbox", { name: "Bestätigen" })).toBeVisible();
  expect(await axeVerstoesse(axePage)).toEqual([]);
  await context.close();
  // Ohne Bestätigung bleibt der Vorschlag liegen; mit ihr bekommt der vorhandene Kontakt den Debitor
  await preview.getByRole("button", { name: "1 Kontakt übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "übernommen" })).toHaveText(
    "1 Kontakt übernommen, 1 nicht bestätigter Vorschlag und 1 fehlerhafte Zeile übersprungen.",
  );
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(preview).toContainText("0 neu, 1 Vorschlag zum Bestätigen, 1 Dublette, 1 mit Fehlern");
  await expect(preview.getByRole("button", { name: "0 Kontakte übernehmen" })).toBeDisabled();
  await preview.getByRole("checkbox", { name: "Bestätigen" }).check();
  await preview.getByRole("button", { name: "1 Kontakt übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "übernommen" })).toHaveText(
    "0 Kontakte übernommen, 1 Personenkonto zugeordnet, 1 Dublette und 1 fehlerhafte Zeile übersprungen.",
  );
  await go("/kontakte");
  const liste = page.getByRole("region", { name: "Kontaktliste" });
  await expect(liste.getByText("Nordlicht Design GmbH")).toHaveCount(1);
});

test("CSV-Import: Bei mehr als 200 Zeilen bleibt jeder Vorschlag aus DATEV-Stammdaten bestätigbar (#472)", async () => {
  // 201 vorhandene Kontakte mit Kundennummer, der GP-Stamm nennt sie mit Debitor: jede Zeile ein Vorschlag
  const anzahl = 201;
  const spalten = readFileSync(new URL("../../../packages/import/test-fixtures/sevdesk/buchhaltung-2.0/extf-gp-stamm.csv", import.meta.url), "utf-8")
    .split(/\r?\n/)[1]!
    .split(";");
  const zeile = (werte: Record<string, string>) => spalten.map((name) => werte[name] ?? "").join(";");
  const nummern = Array.from({ length: anzahl }, (_, i) => i + 1);
  const gpStamm = [
    `"EXTF";700;16;"Debitoren/Kreditoren";5;;;;;;1;1;${YEAR}0101;4;;;;;;;;;;;;;;;;;`,
    spalten.join(";"),
    ...nummern.map((n) => zeile({ Konto: String(12000 + n), "Name (Adressatentyp Unternehmen)": `Vorschlagskunde ${n}`, Kundennummer: `VS-${n}` })),
  ].join("\r\n");
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  try {
    const angelegt = await sql<{ id: string }[]>`insert into contacts (name, land, kundennummer, is_customer, is_supplier)
      select 'Vorschlagskunde ' || n, 'DE', 'VS-' || n, true, false from generate_series(1, ${anzahl}) as n returning id`;
    try {
      await go("/csv-import?art=kontakte");
      await page.getByLabel("CSV-Datei").setInputFiles([{ name: `EXTF_GP_Stamm_${YEAR}.csv`, mimeType: "text/csv", buffer: Buffer.from(gpStamm) }]);
      await page.getByRole("button", { name: "Vorschau" }).click();
      const preview = page.getByRole("region", { name: "Vorschau" });
      await expect(preview).toContainText(`0 neu, ${anzahl} Vorschläge zum Bestätigen`);
      await expect(preview.getByRole("checkbox", { name: "Bestätigen" })).toHaveCount(anzahl);
    } finally {
      await sql`update contacts set archived_at = now() where id in ${sql(angelegt.map((k) => k.id))}`;
    }
  } finally {
    await sql.end();
  }
});

test("CSV-Import: Bei gleichem Namen wählt die Vorschau zuordnen, neu anlegen oder überspringen (#472)", async ({ browser }) => {
  // Rheinpixel GmbH (Einrichtung) und Weinhaus Ahr GmbH (CSV-Import) stehen ohne Kreditor in Haben; der GP-Stamm nennt sie mit Kreditor
  const spalten = readFileSync(new URL("../../../packages/import/test-fixtures/sevdesk/buchhaltung-2.0/extf-gp-stamm.csv", import.meta.url), "utf-8")
    .split(/\r?\n/)[1]!
    .split(";");
  const zeile = (werte: Record<string, string>) => spalten.map((name) => werte[name] ?? "").join(";");
  const gpStamm = [
    `"EXTF";700;16;"Debitoren/Kreditoren";5;;;;;;1;1;${YEAR}0101;4;;;;;;;;;;;;;;;;;`,
    spalten.join(";"),
    zeile({ Konto: "70911", "Name (Adressatentyp Unternehmen)": "Rheinpixel GmbH" }),
    zeile({ Konto: "70912", "Name (Adressatentyp Unternehmen)": "Weinhaus Ahr GmbH", Ort: "Ahrweiler" }),
    zeile({ Konto: "70913", "Name (Adressatentyp Unternehmen)": "Nordwerk Software GmbH" }),
  ].join("\r\n");
  const datei = [{ name: `EXTF_GP_Stamm_${YEAR}.csv`, mimeType: "text/csv", buffer: Buffer.from(gpStamm) }];
  await go("/csv-import?art=kontakte");
  await page.getByLabel("CSV-Datei").setInputFiles(datei);
  await page.getByRole("button", { name: "Vorschau" }).click();
  const preview = page.getByRole("region", { name: "Vorschau" });
  await expect(preview).toContainText("0 neu, 3 Vorschläge zum Bestätigen");
  await expect(preview).toContainText("Kreditor 70911 an „Rheinpixel GmbH“ vergeben (gleicher Name)");
  const wahl = (name: string) => preview.getByRole("group", { name: `Gleicher Name: ${name}` });
  await expect(wahl("Rheinpixel GmbH").getByRole("radio", { name: "Überspringen" })).toBeChecked();
  await expect(preview.getByRole("checkbox", { name: "Bestätigen" })).toHaveCount(0);
  // Barrierefreiheit mit den Optionsfeldern in der Tabelle, in eigenem Kontext wie in den Tests davor
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  await axePage.goto(new URL("/csv-import?art=kontakte", page.url()).toString());
  // Erst nach der Hydrierung wählen, damit der neue Kontext die Dateiauswahl behält.
  await warteAufHydrierung(axePage);
  await axePage.getByLabel("CSV-Datei").setInputFiles(datei);
  await axePage.getByRole("button", { name: "Vorschau" }).click();
  await expect(axePage.getByRole("radio", { name: "Neu anlegen" }).first()).toBeVisible();
  expect(await axeVerstoesse(axePage)).toEqual([]);
  await context.close();
  await wahl("Rheinpixel GmbH").getByRole("radio", { name: "Zuordnen" }).check();
  await wahl("Weinhaus Ahr GmbH").getByRole("radio", { name: "Neu anlegen" }).check();
  await preview.getByRole("button", { name: "2 Kontakte übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "übernommen" })).toHaveText(
    "1 Kontakt übernommen, 1 Personenkonto zugeordnet, 1 nicht bestätigter Vorschlag übersprungen.",
  );
  // Danach stehen beide Nummern an einem Kontakt; Nordwerk bleibt ein Vorschlag
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(preview).toContainText("0 neu, 1 Vorschlag zum Bestätigen, 2 Dubletten, 0 mit Fehlern");
  await go("/kontakte");
  await expect(page.getByRole("region", { name: "Kontaktliste" }).getByText("Weinhaus Ahr GmbH")).toHaveCount(2);
});

test("CSV-Import: Ein Kontakt mit nur gleicher E-Mail-Adresse lässt sich trotzdem anlegen, einzeln oder alle (#4167)", async ({ browser }) => {
  const zeilen = [
    "Kundennummer;Debitorennummer;Firmenname;E-Mail",
    "K-951;10951;Lindner Immobilien GmbH;post@lindner.example",
    "K-952;10952;Lindner Verwaltung GmbH;post@lindner.example",
    "K-953;10953;Lindner Hosting GmbH;post@lindner.example",
    "K-954;;Lindner Immobilien GmbH;post@lindner.example",
  ];
  const datei = [{ name: "gleiche-adresse.csv", mimeType: "text/csv", buffer: Buffer.from(zeilen.join("\r\n")) }];
  await go("/csv-import?art=kontakte");
  await page.getByLabel("CSV-Datei").setInputFiles(datei);
  await page.getByRole("button", { name: "Vorschau" }).click();
  const preview = page.getByRole("region", { name: "Vorschau" });
  await expect(preview).toContainText("1 neu, 3 Dubletten, 0 mit Fehlern");
  await expect(preview.getByRole("button", { name: "1 Kontakt übernehmen" })).toBeEnabled();
  // Zeile 5 teilt auch den Namen, deshalb gibt es dort keine Wahl
  const wahl = (name: string) => preview.getByRole("row", { name }).getByRole("checkbox", { name: "Trotzdem anlegen" });
  await expect(preview.getByRole("row", { name: "Wie Zeile 2 (Name lindner immobilien gmbh)" })).toBeVisible();
  await expect(preview.getByRole("checkbox", { name: "Trotzdem anlegen", exact: true })).toHaveCount(2);

  // Mit der Tastatur: erst alle, dann eine wieder ab
  const alle = preview.getByRole("checkbox", { name: "Alle 2 Kontakte mit gleicher E-Mail-Adresse trotzdem anlegen" });
  await alle.focus();
  await page.keyboard.press("Space");
  await expect(wahl("Lindner Verwaltung GmbH")).toBeChecked();
  await expect(wahl("Lindner Hosting GmbH")).toBeChecked();
  await expect(preview.getByRole("button", { name: "3 Kontakte übernehmen" })).toBeEnabled();
  await page.keyboard.press("Tab");
  await expect(wahl("Lindner Verwaltung GmbH")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(wahl("Lindner Hosting GmbH")).not.toBeChecked();
  await expect(alle).toBeChecked({ indeterminate: true });

  // Barrierefreiheit mit den Kontrollkästchen in der Tabelle, in eigenem Kontext wie in den Tests davor
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const axePage = await context.newPage();
  await axePage.goto(new URL("/csv-import?art=kontakte", page.url()).toString());
  await warteAufHydrierung(axePage);
  await axePage.getByLabel("CSV-Datei").setInputFiles(datei);
  await axePage.getByRole("button", { name: "Vorschau" }).click();
  await expect(axePage.getByRole("checkbox", { name: "Trotzdem anlegen", exact: true }).first()).toBeVisible();
  expect(await axeVerstoesse(axePage)).toEqual([]);
  await context.close();

  await preview.getByRole("button", { name: "2 Kontakte übernehmen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "übernommen" })).toHaveText("2 Kontakte übernommen, 2 Dubletten übersprungen.");
  // Ein zweiter Import derselben Datei bietet nur noch den übersprungenen an
  await page.getByRole("button", { name: "Vorschau" }).click();
  await expect(preview).toContainText("0 neu, 4 Dubletten, 0 mit Fehlern");
  await expect(preview.getByRole("checkbox")).toHaveCount(1);
  await expect(wahl("Lindner Hosting GmbH")).not.toBeChecked();
  await go("/kontakte");
  await expect(page.getByRole("region", { name: "Kontaktliste" })).toContainText("K-952");
});

test("Seiten mit den Daten dieses Abschnitts ohne axe-Verstöße", async () => {
  await ohneAxeVerstoesse(page, ["/kontakte", "/rechnungen", "/anlagen", "/einstellungen?bereich=ki"]);
});

test("Keine Fehler im Browser", async () => {
  expect(pageErrors).toEqual([]);
});
