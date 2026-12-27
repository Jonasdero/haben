import { pruefsumme, type Sollbestand } from "@speicherstadt/gobd-kern/sperren";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { testClient } from "../src/server/test-db-client.ts";
import { databaseUrlFuer, type Durchlauf } from "./durchlaeufe.ts";
import sollbestand from "../src/server/db/trigger-inventory.json" with { type: "json" };
import { durchlaufSeite } from "./einrichtung.ts";
import { gehe } from "./warten.ts";
import { abzugEinspielen } from "./abzug.ts";

/**
 * Abschnitt von ablauf mit eigenem Server und eigener Datenbank, parallel zu den anderen Abschnitten: „Kette prüfen“, sevDesk-Gutschriften
 * auf Buchungskonten, Spalten im Archiv und noindex für Suchmaschinen.
 * Beginnt mit dem Abzug am Ende von app.spec.ts, nach der Prüfung der Buchungen (e2e/abzug.ts).
 */

const DURCHLAUF = "ablauf-kette" satisfies Durchlauf;

test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser, await abzugEinspielen("ablauf", DURCHLAUF)));
});

test.afterAll(async () => {
  await page.context().close();
});

const go = (path: string) => gehe(page, path);

// Dieselbe Prüfsumme schreibt der Release-Workflow in die Versionshinweise (#1683)
test("Kette prüfen zeigt die Prüfsumme der Sperren, gleich der in den Versionshinweisen", async () => {
  await go("/einstellungen?bereich=betrieb");
  const card = page.locator("section.card").filter({ has: page.getByRole("heading", { name: "Änderungsprotokoll prüfen", exact: true }) });
  await card.getByRole("button", { name: "Kette prüfen", exact: true }).click();
  await expect(card).toContainText("Kette, Siegel und Sperren sind unverändert");
  await expect(card).toContainText(
    `Prüfsumme der Sperren${pruefsumme(sollbestand as Sollbestand)}Gleich der des Sollbestands, den diese Version ausliefert; veröffentlicht in den Versionshinweisen zu Haben`,
  );
  await expect(card.getByRole("link", { name: /^Versionshinweisen zu Haben / })).toHaveAttribute("href", /\/releases\/tag\/v/);
});

test("Kette prüfen unterscheidet Betreiberhinweise von abgeschalteten und fehlenden Sperren", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1, onnotice: () => {} });
  const [original] = await sql`select pg_get_triggerdef(oid) as definition from pg_trigger
    where tgrelid = 'public.contacts'::regclass and tgname = 'contacts_no_truncate'`;
  try {
    await sql`create function betreiber_probe() returns trigger language plpgsql as $$ begin return NEW; end $$`;
    await sql`create trigger betreiber_probe after insert on contacts for each row execute function betreiber_probe()`;
    await go("/einstellungen?bereich=betrieb");
    const card = page.locator("section.card").filter({ has: page.getByRole("heading", { name: "Änderungsprotokoll prüfen", exact: true }) });
    await card.getByRole("button", { name: "Kette prüfen", exact: true }).click();
    await expect(card).toContainText("Zusätzlicher Trigger public.contacts.betreiber_probe");
    await expect(card).toContainText("Kette, Siegel und Sperren sind unverändert");
    await expect(card.locator(".banner-danger")).toHaveCount(0);
    await sql`alter table year_closings disable trigger year_closings_append_only`;
    await card.getByRole("button", { name: "Kette prüfen", exact: true }).click();
    await expect(card).toContainText("Trigger public.year_closings.year_closings_append_only ist abgeschaltet");
    await expect(card).toContainText("1 Befund.");
    await sql`alter table year_closings enable trigger year_closings_append_only`;
    await sql`drop trigger contacts_no_truncate on contacts`;
    await card.getByRole("button", { name: "Kette prüfen", exact: true }).click();
    await expect(card).toContainText("Trigger public.contacts.contacts_no_truncate fehlt");
    await expect(card).toContainText("1 Befund.");
  } finally {
    await sql`alter table year_closings enable trigger year_closings_append_only`;
    await sql`drop trigger if exists contacts_no_truncate on contacts`;
    await sql.unsafe(original!.definition);
    await sql`drop trigger if exists betreiber_probe on contacts`;
    await sql`drop function if exists betreiber_probe()`;
    await sql.end();
  }
});

// #2267: Der Befund entsteht an einem Eintrag im Audit-Log und verschwindet am Ende wieder; der Vermerk dazu bleibt und passt zu nichts mehr
test("Kette prüfen führt einen Befund nach dem Vermerk getrennt als erklärt", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const akteur = (actor: string) =>
    sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update audit_log set actor = ${actor} where seq = 2`;
    });
  const [original] = await sql`select actor from audit_log where seq = 2`;
  try {
    await akteur("e2e-eingriff");
    await go("/einstellungen?bereich=betrieb");
    const card = page.getByRole("region", { name: "Änderungsprotokoll prüfen" });
    await card.getByRole("button", { name: "Kette prüfen", exact: true }).click();
    await expect(card.getByRole("alert")).toContainText("1 Befund.");
    await card.getByRole("button", { name: "Erklären: Audit-Log Nr. 2: Inhalt passt nicht zum Hash" }).click();

    const dialog = page.getByRole("dialog", { name: "Befund erklären" });
    await dialog.getByRole("button", { name: "Als erklärt vermerken" }).click();
    await expect(dialog).toContainText("Gib eine Begründung ein.");
    await dialog.getByLabel("Begründung").fill("Eingriff bei der Umstellung, mit der Steuerberatung geklärt");
    await dialog.getByRole("button", { name: "Als erklärt vermerken" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(card.getByRole("status")).toContainText("zeigen keinen neuen Befund, 1 ist erklärt");
    await expect(card.getByRole("status")).toBeFocused();
    const erklaert = card.getByRole("region", { name: "Erklärte Befunde" });
    await expect(erklaert).toContainText("Audit-Log Nr. 2: Inhalt passt nicht zum Hash");
    await expect(erklaert).toContainText("Eingriff bei der Umstellung, mit der Steuerberatung geklärt");
    await expect(card.getByRole("button", { name: /^Erklären/ })).toHaveCount(0);

    // Noch einmal geändert: wieder ein neuer Befund
    await akteur("e2e-eingriff-2");
    await card.getByRole("button", { name: "Kette prüfen", exact: true }).click();
    await expect(card.getByRole("alert")).toContainText("1 Befund.");
    await expect(erklaert).toHaveCount(0);
  } finally {
    await akteur(original!.actor);
    await sql.end();
  }
});

// Die beiden sevDesk-Tests räumen ihre Daten an den Triggern vorbei weg (session_replication_role = replica). Danach meldet
// „Kette prüfen“ die gelöschten Zeilen, weil sie im Audit-Log stehen (Abgleich nur anhängbarer Tabellen, #861). Deshalb
// laufen sie erst nach den Tests zu „Kette prüfen“.
// #472: Gutschrift auf ein Buchungskonto aus sevDesk folgt dem Kontostamm; ohne erkannte Kontoart markiert Haben sie. Die Daten
// stehen in 2019 und werden danach wieder entfernt, damit spätere Tests und Bilder das Archiv wie vorher sehen.
test("sevDesk-Gutschrift auf Buchungskonto: Ausgabe-Gutschrift, Hinweis „Buchungskonto nicht erkannt“ und Kontoart von Hand", async ({ browser }) => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const note = (id: string, accountingTypeId: string) => ({
    id,
    bookingCategory: "ACCOUNTING_TYPE",
    accountingType: { id: accountingTypeId, objectName: "AccountingType" },
  });
  let runId = "";
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      const [run] = await tx`insert into lexoffice_imports (source, status, progress)
        values ('sevdesk', 'fertig', '{"phase":"fertig","contacts":0,"contactsLinked":0,"listed":2,"imported":2,"skipped":0,"files":0,"failed":[]}') returning id`;
      runId = run!.id as string;
      await tx`insert into sevdesk_accounting_types (import_id, accounting_type_id, raw)
        values (${runId}, 'E2E-1', '{"id":"E2E-1","objectName":"AccountingType","skr03":"3100","skr04":"5900"}')`;
      for (const [id, number, accountingTypeId] of [
        ["901", "GS-E2E-1", "E2E-1"],
        ["902", "GS-E2E-2", "E2E-2"],
      ] as const)
        await tx`insert into lexoffice_vouchers (lexoffice_id, source, import_id, type, direction, number, date, status, contact_name, net, tax, gross, taxes, categories, payment, raw)
          values (${`creditnote/${id}`}, 'sevdesk', ${runId}, 'creditnote', 'einnahme', ${number}, '2019-03-10', 'open', 'Erfundene Agentur', -10000, -1900, -11900,
          '[{"rate":1900,"net":-10000,"tax":-1900}]', '[]', '{"status":"open","openAmount":-11900,"paidDate":null,"items":[]}', ${tx.json(note(id, accountingTypeId))})`;
    });
    await go("/archiv?ansicht=belege&jahr=2019");
    await expect(page.getByRole("link", { name: /GS-E2E-1/ })).toContainText("Ausgabe-Gutschrift");
    await expect(page.getByRole("link", { name: /GS-E2E-1/ })).not.toContainText("Buchungskonto nicht erkannt");
    await expect(page.getByRole("link", { name: /GS-E2E-2/ })).toContainText("Buchungskonto nicht erkannt");
    await page.getByRole("link", { name: /GS-E2E-2/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "GS-E2E-2" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Buchungskonto nicht erkannt" })).toContainText("„Erneut abrufen“");
    // Markierung und Hinweis prüft axe am Desktop und am Handy (WCAG 2.2 AA wie barrierefreiheit.spec.ts)
    const context = await browser.newContext({ storageState: await page.context().storageState() });
    const axePage = await context.newPage();
    // 320 px ist die schmalste Breite nach WCAG 1.4.10, wie in barrierefreiheit.spec.ts
    for (const url of ["/archiv?ansicht=belege&jahr=2019", page.url()])
      for (const width of [1440, 1000, 900, 800, 390, 320]) {
        await axePage.setViewportSize({ width, height: 900 });
        await gehe(axePage, new URL(url, page.url()).toString());
        // Das Raster richtet sich nach der Tabelle, nicht dem Fenster: Neben der Seitenleiste hatte „Kontakt · Art“ 0 px
        // und die letzte Spalte ragte aus der Karte
        if (url.startsWith("/archiv?") && width >= 800) {
          // Unter 820 px Tabelle fehlt die Nummer wie am Handy, die Zeile mit der Markierung ist GS-E2E-2
          const breiten = await axePage.locator("a.table-row", { hasText: "Buchungskonto nicht erkannt" }).evaluate((row) => {
            const kontakt = [...row.children].find((cell) => cell.textContent?.includes("Erfundene Agentur"))!;
            const zellen = [...row.children].filter((cell) => getComputedStyle(cell).display !== "none");
            return {
              kontakt: kontakt.getBoundingClientRect().width,
              ueberstand: Math.max(...zellen.map((cell) => cell.getBoundingClientRect().right)) - row.getBoundingClientRect().right,
            };
          });
          expect(breiten.kontakt, `Kontakt · Art bei ${width} px`).toBeGreaterThanOrEqual(120);
          expect(breiten.ueberstand, `keine Spalte ragt aus der Zeile bei ${width} px`).toBeLessThanOrEqual(0.5);
        }
        // Die Markierung steht ganz in ihrer Spalte, auch am Handy, wo Kontakt und Art schmal sind
        if (url.startsWith("/archiv?"))
          expect(
            await axePage.getByText("Buchungskonto nicht erkannt").evaluate((el) => {
              const cell = el.closest(".table-row > div")!.getBoundingClientRect();
              const pill = el.getBoundingClientRect();
              return pill.left >= cell.left - 0.5 && pill.right <= cell.right + 0.5;
            }),
            `Markierung ganz sichtbar bei ${width} px`,
          ).toBe(true);
        const { violations } = await new AxeBuilder({ page: axePage })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
          .analyze();
        expect(
          violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
          `${url} bei ${width} px`,
        ).toEqual([]);
      }
    await context.close();

    // #888: Kontoart von Hand festlegen, mit Rückfrage; danach rechnet Haben wie bei einem erkannten Konto
    await page.getByRole("button", { name: "Als Aufwandskonto festlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Kontoart von GS-E2E-2 festlegen?" });
    await expect(dialog).toContainText("119,00 €");
    await expect(dialog).toContainText("Kz 66");
    await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
    const dialogAxe = await new AxeBuilder({ page })
      .include(".confirm-dialog")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(dialogAxe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await dialog.getByRole("button", { name: "Als Aufwandskonto festlegen" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Als Aufwandskonto festgelegt." })).toBeFocused();
    await expect(page.getByText("Aufwandskonto, von Hand festgelegt")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Buchungskonto nicht erkannt" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Stattdessen als Erlöskonto festlegen" })).toBeVisible();
    const vorher = page.viewportSize();
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
        `von Hand festgelegt bei ${width} px`,
      ).toEqual([]);
    }
    if (vorher) await page.setViewportSize(vorher);
    await go("/archiv?ansicht=belege&jahr=2019");
    await expect(page.getByRole("link", { name: /GS-E2E-2/ })).toContainText("Ausgabe-Gutschrift");
    await expect(page.getByRole("link", { name: /GS-E2E-2/ })).not.toContainText("Buchungskonto nicht erkannt");
  } finally {
    if (runId)
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`delete from sevdesk_accounting_type_decisions where voucher_id in (select id from lexoffice_vouchers where import_id = ${runId})`;
        await tx`delete from sevdesk_accounting_types where import_id = ${runId}`;
        await tx`delete from lexoffice_vouchers where import_id = ${runId}`;
        await tx`delete from lexoffice_imports where id = ${runId}`;
      });
    await sql.end();
  }
});

// Archiv › Dateien: Das Raster richtet sich nach der Tabelle wie bei den Belegen; neben der Seitenleiste hatte „Datei“ nur
// wenige Pixel. Die Datei wird danach an den Triggern vorbei entfernt wie die Daten der sevDesk-Tests.
test("Archiv › Dateien: Spalte „Datei“ neben der Seitenleiste breit genug", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  const sha256 = "e2".repeat(32);
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      await tx`insert into archive_files (kind, year, filename, sha256, mime_type, size)
        values ('sonstiges', 2019, 'Erfundener-Jahresabschluss-2019.pdf', ${sha256}, 'application/pdf', 182400)`;
    });
    const vorher = page.viewportSize();
    for (const width of [1440, 1000, 900, 800]) {
      await page.setViewportSize({ width, height: 900 });
      await go("/archiv?ansicht=dateien");
      const breiten = await page.locator(".table-row", { hasText: "Erfundener-Jahresabschluss-2019.pdf" }).evaluate((row) => {
        const datei = [...row.children].find((cell) => cell.textContent?.includes("Erfundener-Jahresabschluss"))!;
        const zellen = [...row.children].filter((cell) => getComputedStyle(cell).display !== "none");
        return {
          datei: datei.getBoundingClientRect().width,
          ueberstand: Math.max(...zellen.map((cell) => cell.getBoundingClientRect().right)) - row.getBoundingClientRect().right,
        };
      });
      expect(breiten.datei, `Datei bei ${width} px`).toBeGreaterThanOrEqual(120);
      expect(breiten.ueberstand, `keine Spalte ragt aus der Zeile bei ${width} px`).toBeLessThanOrEqual(0.5);
    }
    if (vorher) await page.setViewportSize(vorher);
  } finally {
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`delete from archive_files where sha256 = ${sha256}`;
    });
    await sql.end();
  }
});

// #888: Widerspricht ein später abgerufener Kontostamm der Entscheidung von Hand, klärt nur noch die Art des Kontostamms;
// die Rückfrage nennt nur Kennzahlen, die für die Gutschrift stimmen (hier 7 %: Kz 86, nicht Kz 81). Daten in 2018, danach entfernt.
test("sevDesk-Gutschrift auf Buchungskonto: Widerspruch zum Kontostamm bietet nur dessen Art an, Rückfrage bei 7 %", async () => {
  const sql = testClient(databaseUrlFuer(DURCHLAUF), { max: 1 });
  let runId = "";
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'e2e', true)`;
      const [run] = await tx`insert into lexoffice_imports (source, status, progress)
        values ('sevdesk', 'fertig', '{"phase":"fertig","contacts":0,"contactsLinked":0,"listed":1,"imported":1,"skipped":0,"files":0,"failed":[]}') returning id`;
      runId = run!.id as string;
      const [voucher] =
        await tx`insert into lexoffice_vouchers (lexoffice_id, source, import_id, type, direction, number, date, status, contact_name, net, tax, gross, taxes, categories, payment, raw)
        values ('creditnote/903', 'sevdesk', ${runId}, 'creditnote', 'einnahme', 'GS-E2E-3', '2018-05-14', 'open', 'Erfundener Verlag', -10000, -700, -10700,
        '[{"rate":700,"net":-10000,"tax":-700}]', '[]', '{"status":"open","openAmount":-10700,"paidDate":null,"items":[]}',
        ${tx.json({ id: "903", bookingCategory: "ACCOUNTING_TYPE", accountingType: { id: "E2E-3", objectName: "AccountingType" } })}) returning id`;
      await tx`insert into sevdesk_accounting_type_decisions (voucher_id, kind, decided_by) values (${voucher!.id as string}, 'aufwand', 'e2e')`;
      await tx`insert into sevdesk_accounting_types (import_id, accounting_type_id, raw)
        values (${runId}, 'E2E-3', '{"id":"E2E-3","objectName":"AccountingType","skr03":"8300","skr04":"4300"}')`;
    });
    await go("/archiv?ansicht=belege&jahr=2018");
    await page.getByRole("link", { name: /GS-E2E-3/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "GS-E2E-3" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "von Hand festgelegt ist ein Aufwandskonto" })).toBeVisible();
    // Aufwand steht schon von Hand fest; ein zweites Aufwand klärt den Widerspruch nicht
    await expect(page.getByRole("button", { name: "Als Aufwandskonto festlegen" })).toHaveCount(0);
    await page.getByRole("button", { name: "Als Erlöskonto festlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Kontoart von GS-E2E-3 festlegen?" });
    await expect(dialog).toContainText("107,00 €");
    await expect(dialog).not.toContainText("Kz 81");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
  } finally {
    if (runId)
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`delete from sevdesk_accounting_type_decisions where voucher_id in (select id from lexoffice_vouchers where import_id = ${runId})`;
        await tx`delete from sevdesk_accounting_types where import_id = ${runId}`;
        await tx`delete from lexoffice_vouchers where import_id = ${runId}`;
        await tx`delete from lexoffice_imports where id = ${runId}`;
      });
    await sql.end();
  }
});

test("Suchmaschinen: Seiten und API tragen noindex im Antwortkopf, die Seite auch im Seitenkopf (#2559)", async ({ browser, baseURL }) => {
  // Ein Kontext ohne Anmeldung: so sieht ein Crawler die Instanz
  const anonym = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    for (const pfad of ["/login", "/setup", "/api/health", "/gibt-es-nicht", "/favicon.svg", "/manifest.webmanifest"]) {
      const antwort = await anonym.request.get(pfad, { maxRedirects: 0 });
      expect(antwort.headers()["x-robots-tag"], pfad).toBe("noindex, nofollow");
    }
    const seite = await anonym.newPage();
    const login = await seite.goto("/login");
    await expect(seite.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
    // Die Caches der Antworten bleiben, wie sie sind
    expect(login?.headers()["cache-control"]).toBe("private, no-store");
    expect((await anonym.request.get("/favicon.svg")).headers()["cache-control"]).toBe("no-cache");
  } finally {
    await anonym.close();
  }
});

test("Keine Fehler im Browser", () => {
  expect(pageErrors).toEqual([]);
});
