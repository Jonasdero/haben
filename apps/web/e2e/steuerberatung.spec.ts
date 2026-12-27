import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { ANONYMOUS, BELEG_GRUNDBESTAND, firstLink, SESSION, USER, YEAR } from "./daten.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe, warteAufHydrierung } from "./warten.ts";

/*
 * Zugang für die Steuerberatung (Roadmap Platz 10, Stufe 1), mit den Daten aus dem Grundbestand: Der Inhaber lädt ein, die
 * Steuerberatung legt ihren Zugang an, liest und lädt herunter, kann aber nichts ändern, auch nicht an der Oberfläche
 * vorbei. Danach sperrt der Inhaber den Zugang.
 */

test.use({ storageState: SESSION });

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const KANZLEI = { name: "Kanzlei Muster", email: "kanzlei@example.com", password: "kanzlei-passwort-e2e" };

async function axe(p: Page) {
  const { violations } = await new AxeBuilder({ page: p }).withTags(WCAG).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${v.help} → ${n.target.join(" ")}`));
}

/** Der Inhaber erzeugt unter Einstellungen › Sicherheit einen Einladungslink */
async function invite(owner: Page, label: string): Promise<string> {
  await gehe(owner, "/einstellungen?bereich=sicherheit");
  await owner.getByLabel("Bezeichnung").fill(label);
  await sitzungAuffrischen();
  await owner.getByRole("button", { name: "Einladungslink erzeugen" }).click();
  const link = owner.getByRole("textbox", { name: /Einladungslink für/ });
  await expect(link).toHaveValue(/\/einladung\//);
  return link.inputValue();
}

/** Ein Aufruf, den der Inhaber gerade machen wollte, abgefangen statt gesendet: Adresse, Kopfzeilen, Inhalt */
async function captureServerFn(owner: Page, click: () => Promise<void>) {
  let captured: { url: string; headers: Record<string, string>; body: string } | undefined;
  await owner.route("**/_serverFn/**", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const { cookie: _cookie, ...headers } = await request.allHeaders();
    captured = { url: request.url(), headers, body: request.postData() ?? "" };
    await route.abort();
  });
  await click();
  await expect.poll(() => captured).toBeDefined();
  await owner.unroute("**/_serverFn/**");
  return captured!;
}

async function steuerberatung(browser: Browser) {
  const context = await browser.newContext(ANONYMOUS);
  return { context, page: await context.newPage() };
}

test("Einladung, lesen ja, ändern nein, sperren", async ({ page: owner, browser }) => {
  test.setTimeout(240_000);
  const url = await invite(owner, KANZLEI.name);

  // Schon angemeldet: ein Weg zurück und einer zum Abmelden. Abgemeldet wird eine eigene Sitzung, nicht die der übrigen Tests
  const eigene = await steuerberatung(browser);
  await gehe(eigene.page, "/login");
  await eigene.page.getByRole("button", { name: "Passwort verwenden" }).click();
  await eigene.page.getByLabel("E-Mail").fill(USER.email);
  await eigene.page.getByLabel("Passwort").fill(USER.password);
  await eigene.page.getByRole("button", { name: "Mit Passwort anmelden" }).click();
  await eigene.page.waitForURL((adresse) => !adresse.pathname.startsWith("/login"));
  await gehe(eigene.page, url);
  await expect(eigene.page.getByRole("heading", { name: "Einladung", exact: true })).toBeVisible();
  await expect(eigene.page.getByRole("link", { name: "Zu Haben" })).toHaveAttribute("href", "/");
  await eigene.page.getByRole("button", { name: "Abmelden" }).click();
  // Danach gilt die Einladung für diesen Browser, ihr Formular steht da
  await expect(eigene.page.getByRole("heading", { name: "Zugang für die Steuerberatung" })).toBeVisible();
  await eigene.context.close();

  // Ohne Konto: die Einladung einlösen
  const { context, page: stb } = await steuerberatung(browser);
  await gehe(stb, url);
  await expect(stb.getByRole("heading", { name: "Zugang für die Steuerberatung" })).toBeVisible();
  expect(await axe(stb), "Einladung").toEqual([]);
  // Leer abgeschickt: Fehler an jedem Feld statt der Blase des Browsers, Fokus auf dem ersten (#2105)
  await stb.getByRole("button", { name: "Zugang anlegen" }).click();
  await expect(stb.getByLabel("Name")).toBeFocused();
  for (const feld of ["Name", "E-Mail", "Passwort"]) await expect(stb.getByLabel(feld), feld).toHaveAttribute("aria-invalid", "true");
  // Vorgelesen wird der Fehler vor dem Hinweis, wie er zu sehen ist (#3147)
  await expect(stb.getByLabel("Passwort")).toHaveAccessibleDescription("Gib ein Passwort ein. Mindestens 12 Zeichen");
  expect(await axe(stb), "Einladung mit Fehlern").toEqual([]);
  await stb.getByLabel("Name").fill(KANZLEI.name);
  await stb.getByLabel("E-Mail").fill(KANZLEI.email);
  await stb.getByLabel("Passwort").fill(KANZLEI.password);
  await stb.getByRole("button", { name: "Zugang anlegen" }).click();
  await expect(stb.getByRole("button", { name: "Passkey hinzufügen" })).toBeVisible();
  // „Später“ steht vor der Hauptaktion (DESIGN.md, Reihenfolge der Knöpfe)
  await expect(stb.locator(".actions > .btn")).toHaveText(["Später", "Passkey hinzufügen"]);
  await expect(stb.getByText(/Mit einem Passkey meldest du dich künftig mit Fingerabdruck, Gesicht oder PIN deines Geräts an/)).toBeVisible();
  await stb.getByRole("link", { name: "Später" }).click();
  await stb.waitForURL(/\/steuerberatung$/);
  await expect(stb.getByRole("heading", { name: "Steuerberatung", level: 1 })).toBeVisible();
  await expect(stb.getByText("Erster Besuch")).toBeVisible();
  expect(await axe(stb), "/steuerberatung").toEqual([]);

  // Derselbe Link gilt nur einmal
  const again = await steuerberatung(browser);
  await again.page.goto(url);
  await expect(again.page.getByRole("heading", { name: "Einladung ungültig" })).toBeVisible();
  expect(await axe(again.page), "Einladung ungültig").toEqual([]);
  await again.page.getByRole("link", { name: "Zur Anmeldung" }).click();
  await again.page.waitForURL(/\/login$/);
  await again.context.close();

  // Lesen: Auswertungen, Journal, Konten, Belege, Rechnungen, Exporte
  const nav = stb.getByRole("navigation", { name: "Hauptnavigation" });
  // Mehrere Firmen (#504): Auch die Steuerberatung sieht, in welcher Firma sie gerade ist
  await expect(nav.getByRole("link", { name: "Haben Mustermann IT · Max Mustermann" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Einstellungen" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Bank" })).toHaveCount(0);
  for (const [path, heading] of [
    ["/auswertungen", /Auswertungen/],
    ["/buchungen", /Buchungen/],
    [`/konten?jahr=${YEAR}`, /Konten|Saldenliste/],
    ["/belege", /Belege/],
    ["/rechnungen", /Rechnungen/],
  ] as const) {
    await stb.goto(path);
    await expect(stb.getByRole("heading", { level: 1 }), path).toHaveText(heading);
  }
  // Zahlungen ohne Beleg führen auch für die Steuerberatung aus der BWA ins Kontenblatt (#1635)
  await stb.goto(`/auswertungen/bwa?jahr=${YEAR}&zeitraum=jahr&vergleich=keiner&zeile=ustZahlung`);
  // Den Hinweis auf den offenen Zahlungseingang sieht sie ohne Link: Die Bank sieht sie nicht
  const offen = stb.getByRole("status").filter({ hasText: "Zahlungseingang im Zeitraum noch nicht zugeordnet" });
  await expect(offen).toBeVisible();
  await expect(offen.getByRole("link")).toHaveCount(0);
  await stb
    .getByRole("region", { name: `Umsatzsteuer-Zahlungen · ${YEAR}` })
    .getByRole("link", { name: /^Bank · Konto \d{4}$/ })
    .click();
  await expect(stb).toHaveURL(/\/konten\/\d{4}\?.*#buchung-[0-9a-f-]{36}$/);
  await expect(stb.locator("tr[aria-current]")).toHaveCount(1);
  // Die Herkunft „Bank“ dieser Zahlung ist für die Steuerberatung nur Text: Die Bank sieht sie nicht (#1855)
  await expect(stb.locator('tr[aria-current] td[data-label="Herkunft"]')).toHaveText("Bank");
  await expect(stb.locator("tr[aria-current]").getByRole("link", { name: "Bank", exact: true })).toHaveCount(0);
  const beleg = await firstLink(stb, BELEG_GRUNDBESTAND, /^\/belege\/[0-9a-f-]{36}$/);
  expect(beleg, "Der Grundbestand hat einen Beleg gebucht").not.toBeNull();
  await gehe(stb, beleg!);
  // Im Menü `⋯` des Kopfs nur, was nichts ändert: herunterladen, kein Löschen und kein neu Auslesen (#1975)
  await stb.locator(".page-head").getByRole("button", { name: "Weitere Aktionen" }).click();
  await expect(stb.getByRole("menuitem")).toHaveText(["Original herunterladen"]);
  await stb.keyboard.press("Escape");
  await expect(stb.getByRole("button", { name: /buchen|Speichern|Löschen|Stornieren/ })).toHaveCount(0);
  const rechnung = await firstLink(stb, "/rechnungen", /^\/rechnungen\/[0-9a-f-]{36}$/);
  await stb.goto(rechnung!);
  // Herunterladen steht im Seitenkopf, die PDF-Vorschau bietet nur „PDF öffnen“ (#2113)
  await expect(stb.locator(".page-head").getByRole("link", { name: "PDF herunterladen" })).toBeVisible();
  await expect(stb.getByRole("button", { name: /Stornieren|senden/ })).toHaveCount(0);
  await expect(stb.getByRole("link", { name: "Neue Rechnung" })).toHaveCount(0);
  // Lieferscheine sind nur für den Inhaber (#2995): an der Rechnung keine Karte
  await expect(stb.getByRole("region", { name: "Lieferscheine" })).toHaveCount(0);
  expect((await stb.request.get(`/api/export/${YEAR}`)).status()).toBe(200);
  expect((await stb.request.get(beleg!.replace("/belege/", "/api/beleg/"))).status()).toBe(200);

  // Ändern: keine Seite dafür, und der Server lehnt auch ab, was an der Oberfläche vorbei kommt
  await stb.goto("/einstellungen?bereich=elster");
  await stb.waitForURL(/\/steuerberatung$/);
  await stb.goto("/buchungen/neu");
  await stb.waitForURL(/\/steuerberatung$/);
  expect((await stb.request.get("/api/ueberweisung/00000000-0000-4000-8000-000000000000")).status()).toBe(403);

  // Eine schreibende Server Function, wie sie der Inhaber aufruft (Einladung zurückziehen), mit der Sitzung der Steuerberatung
  await invite(owner, "Zweite Kanzlei");
  await owner.reload();
  await warteAufHydrierung(owner);
  const revoke = owner.getByRole("button", { name: "Zurückziehen" }).first();
  const call = await captureServerFn(owner, () => revoke.click());
  const answer = await stb.evaluate(
    async ({ url, headers, body }) => {
      const response = await fetch(url, { method: "POST", headers, body });
      return { status: response.status, text: await response.text() };
    },
    { url: call.url, headers: call.headers, body: call.body },
  );
  expect(answer.status).toBe(403);
  expect(answer.text).toContain("Lesezugriff");
  await owner.reload();
  await warteAufHydrierung(owner);
  await expect(owner.getByRole("button", { name: "Zurückziehen" }).first()).toBeVisible();

  // Der Inhaber sieht die Anmeldung und sperrt den Zugang; die Sitzung endet sofort
  // Die Zeile des Kontos, nicht die der eingelösten Einladung darunter: Nur sie hat das Menü
  const aktionen = owner.getByRole("button", { name: `Aktionen für ${KANZLEI.name}` });
  const row = owner.locator(".history-row", { hasText: KANZLEI.email }).filter({ has: aktionen });
  await expect(row).toContainText("Steuerberatung");
  await expect(row).toContainText("zuletzt angemeldet");
  await aktionen.click();
  await row.getByRole("menuitem", { name: "Sperren" }).click();
  await expect(row).toContainText("Gesperrt");
  await stb.goto("/steuerberatung");
  await stb.waitForURL(/\/login$/);
  await aktionen.click();
  await row.getByRole("menuitem", { name: "Freigeben" }).click();
  await expect(row).not.toContainText("Gesperrt");
  await aktionen.click();
  await expect(row.getByRole("menuitem", { name: "Sperren" })).toBeVisible();
  await context.close();
});
