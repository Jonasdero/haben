import { expect, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { warteAufHydrierung } from "./warten.ts";

// Hauptserver mit der vorbereiteten Firma im Erzwingungsmodus, zweiter Server mit öffentlicher Anmeldung im Meldemodus.
// biome-ignore lint/correctness/noEmptyPattern: Playwright verlangt für Fixture-Abhängigkeiten ein Objektmuster.
test.use({ storageState: async ({}, use, info) => use(info.project.name === "mit-daten" ? SESSION : undefined) });

test("der Browser hydriert mit der Nonce seiner HTML-Antwort ohne CSP-Verstoß", async ({ page }, testInfo) => {
  test.skip(!process.env.E2E_SERVER_COMMAND, "Prüft die ausgelieferten Skripte und Stile des Produktionsbuilds.");
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      document.documentElement.dataset.cspVerstoss = [event.effectiveDirective, event.blockedURI, event.sourceFile, event.lineNumber].join(" ");
    });
  });
  const angemeldet = testInfo.project.name === "mit-daten";
  const antwort = await page.goto(angemeldet ? "/" : "/login");
  const header = angemeldet ? "content-security-policy" : "content-security-policy-report-only";
  const nonce = antwort?.headers()[header]?.match(/'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
  expect(nonce).toBeTruthy();
  await warteAufHydrierung(page);
  const nonces = await page.locator("script:not([src])").evaluateAll((scripts) => scripts.map((node) => (node as HTMLScriptElement).nonce));
  expect(new Set(nonces)).toEqual(new Set([nonce]));
  if (angemeldet) {
    await page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("link", { name: "Rechnungen", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Rechnungen", level: 1 })).toBeVisible();
  }
  await expect(page.locator("html")).not.toHaveAttribute("data-csp-verstoss", /.+/);

  const zweite = await page.request.get(page.url());
  const zweiteNonce = zweite.headers()[header]?.match(/'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
  expect(zweiteNonce).toBeTruthy();
  expect(zweiteNonce).not.toBe(nonce);
});
