import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";
import {
  ABZUG_AUS,
  AMAZON_PORT,
  appDatabaseUrlFuer,
  DURCHLAEUFE,
  databaseUrlFuer,
  type Durchlauf,
  EB_KONTENWAHL_PORT,
  ENABLE_BANKING_PORT,
  ETSY_PORT,
  EVATR_PORT,
  FINTS_PRODUKT_E2E,
  HAUPTPROJEKTE,
  KI_PORT,
  BETREIBER,
  habenFirmen,
  LAYOUT_PAKETE_PORT,
  PAYPAL_PORT,
  EBAY_PORT,
  MIT_DATEN,
  type Projekt,
  portFuer,
  projekteAusAufruf,
  projekteFuerTeil,
  mitAbhaengigkeiten,
  SEVDESK_PORT,
  STRIPE_PORT,
  VIVID_PORT,
} from "./e2e/durchlaeufe.ts";

/**
 * Ende-zu-Ende-Tests gegen einen echten Server mit eigener, leerer Datenbank.
 * E2E_DATABASE_URL muss auf eine Datenbank zeigen, deren Name auf „e2e“ endet; sie wird geleert.
 * E2E_APP_DATABASE_URL trennt optional die echte App-Anmeldung von den Betreiberzugriffen auf dieselbe Datenbank.
 * Lokal startet Playwright den Entwicklungsserver, in der CI den gebauten Server (E2E_SERVER_COMMAND).
 * Lokal ohne heruntergeladene Browser: PLAYWRIGHT_CHROMIUM_EXECUTABLE auf ein vorhandenes Chromium setzen.
 */
const baseURL = `http://localhost:${portFuer()}`;
const durchlaeufe = Object.keys(DURCHLAEUFE) as Durchlauf[];
// Nur die Projekte und Server des CI-Teils aus E2E_TEIL (e2e/durchlaeufe.ts: TEILE); ohne Angabe alle
const imTeil = projekteFuerTeil();
const gewaehlt = (projekt: Projekt) => !imTeil || imTeil.includes(projekt);
// Mit E2E_ABZUG=1 beginnen die Gruppen von „mit-daten“ (MIT_DATEN) mit dem Abzug eines früheren Laufs, ohne „ablauf“ (e2e/abzug.ts)
const ausAbzug = Boolean(process.env.E2E_ABZUG);
if (gewaehlt("abzug") && !gewaehlt("ablauf") && !ausAbzug) {
  throw new Error(`E2E_TEIL=${process.env.E2E_TEIL} braucht E2E_ABZUG=1 (Abzug aus e2e-vorlauf oder lokalem Lauf ohne E2E_ABZUG).`);
}

const chromium = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };

/** Datenbank leeren, migrieren, Server starten; je Durchlauf (e2e/durchlaeufe.ts) ein eigener */
function webServer(durchlauf?: Durchlauf) {
  const serverPort = portFuer(durchlauf);
  const suffix = durchlauf ? `-${durchlauf}` : "";
  const serverURL = `http://localhost:${serverPort}`;
  return {
    command: "bun e2e/reset-db.ts && bun run db:migrate && bun e2e/start-server.ts",
    url: `${serverURL}/login`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: "pipe" as const,
    env: {
      ...(process.env as Record<string, string>),
      DATABASE_URL: appDatabaseUrlFuer(durchlauf),
      MIGRATION_DATABASE_URL: process.env.E2E_APP_DATABASE_URL ? databaseUrlFuer(durchlauf) : "",
      PORT: String(serverPort),
      BETTER_AUTH_URL: serverURL,
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "e2e-geheimnis-mindestens-zweiunddreissig-zeichen",
      HABEN_ENCRYPTION_KEY: process.env.HABEN_ENCRYPTION_KEY ?? Buffer.alloc(32, 7).toString("base64"),
      DOCUMENTS_DIR: `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}${suffix}`,
      ERIC_DIR: `test-results/e2e-eric${suffix}`,
      HABEN_SCHEDULER: "off",
      HABEN_CSP: !durchlauf && process.env.E2E_SERVER_COMMAND ? "enforce" : "report-only",
      HABEN_UPDATE_CHECK: "off",
      E2E_BMF_STUB: durchlauf === "belege-steuern-bank" ? "1" : "",
      // muss zu SETUP_CODE in e2e/app.spec.ts passen
      HABEN_SETUP_CODE: "e2e-einrichtungscode",
      // Vorlage und Schriften für das Rechnungs-PDF; der gebaute Server findet sie sonst nicht
      HABEN_EINVOICE_DIR: fileURLToPath(new URL("../../packages/dokumente", import.meta.url)),
      ERIC_HOME: "",
      ELSTER_HERSTELLER_ID: "",
      // Langsames ERiC (#1300), muss zu ERIC_DAUER_MS in elster-hintergrund.spec.ts passen
      ELSTER_SIMULIERT_DAUER_MS: durchlauf === "elster-hintergrund" ? "4000" : "",
      ANTHROPIC_API_KEY: "",
      EXTRACTION_PROVIDER: "",
      // KI-Auslesung (#1735) nur im Durchlauf „ki-warteschlange“ gegen den nachgebauten Dienst; sonst ist sie aus
      EXTRACTION_BASE_URL: durchlauf === "ki-warteschlange" ? `http://127.0.0.1:${KI_PORT}/v1` : "",
      EXTRACTION_MODEL: durchlauf === "ki-warteschlange" ? "e2e-modell" : "",
      // Nachgebaute API in belege-steuern-einstellungen.spec.ts, für „eb-kontenwahl“ die in eb-kontenwahl.spec.ts; ohne
      // gespeicherten Zugang fragt kein Server dort an
      ENABLE_BANKING_API_URL: `http://127.0.0.1:${durchlauf === "eb-kontenwahl" ? EB_KONTENWAHL_PORT : ENABLE_BANKING_PORT}`,
      ENABLE_BANKING_APP_ID: "",
      ENABLE_BANKING_KEY: "",
      ENABLE_BANKING_KEY_FILE: "",
      // Nachgebaute sevDesk-API in sevdesk-anlagen.spec.ts; ohne gespeicherten Token fragt kein Server dort an
      SEVDESK_API_URL: `http://127.0.0.1:${SEVDESK_PORT}/api/v1`,
      // Bestätigung von USt-IdNrn. beim BZSt (#1385) nur in „belege-steuern“ und seinen Abschnitten gegen den nachgebauten
      // Dienst; die anderen Server schalten sie ab, und keiner fragt das echte BZSt
      EVATR_API_URL: `http://127.0.0.1:${EVATR_PORT}/app/v1/abfrage`,
      HABEN_EVATR: durchlauf?.startsWith("belege-steuern") ? "" : "off",
      // Nachgebaute Paketquelle in layouts.spec.ts, nie Typst Universe aus dem Test
      LAYOUTS_PACKAGES_URL: `http://127.0.0.1:${LAYOUT_PAKETE_PORT}`,
      // Kontoabruf über FinTS (#654) nur im Durchlauf „fints-abruf“; sonst bleibt FinTS aus wie ohne Registrierungsnummer
      FINTS_PRODUKT_ID: durchlauf === "fints-abruf" ? FINTS_PRODUKT_E2E : "",
      // Etsy Payments (#1133) nur im Durchlauf „etsy-abruf“ gegen die nachgebaute API; sonst die echten Adressen, die ohne
      // gespeicherten Zugang nie gefragt werden
      ...(durchlauf === "etsy-abruf"
        ? {
            ETSY_API_URL: `http://127.0.0.1:${ETSY_PORT}/v3/application`,
            ETSY_TOKEN_URL: `http://127.0.0.1:${ETSY_PORT}/v3/public/oauth/token`,
            ETSY_AUTH_URL: `http://127.0.0.1:${ETSY_PORT}/oauth/connect`,
          }
        : {}),
      // PayPal (#1512) nur im Durchlauf „paypal-abruf“ gegen die nachgebaute API; sonst die echten Hosts, die ohne
      // gespeicherten Zugang nie gefragt werden
      ...(durchlauf === "paypal-abruf" ? { PAYPAL_API_URL: `http://127.0.0.1:${PAYPAL_PORT}` } : {}),
      ...(durchlauf === "ebay-abruf"
        ? {
            EBAY_API_URL: `http://127.0.0.1:${EBAY_PORT}`,
            EBAY_TOKEN_URL: `http://127.0.0.1:${EBAY_PORT}/token`,
            EBAY_AUTH_URL: `http://127.0.0.1:${EBAY_PORT}/authorize`,
            EBAY_DELETION_URL: "https://meldungen.example/api/eingang/ebay-kontoloeschung",
            EBAY_DELETION_TOKEN: `e2e-${"t".repeat(32)}`,
          }
        : {}),
      // Stripe (#1280) nur im Durchlauf „stripe-abruf“ gegen die nachgebaute API; sonst die echte, die ohne gespeicherten
      // Schlüssel nie gefragt wird
      ...(durchlauf === "stripe-abruf" ? { STRIPE_API_URL: `http://127.0.0.1:${STRIPE_PORT}` } : {}),
      ...(durchlauf === "vivid-abruf" ? { VIVID_API_URL: `http://127.0.0.1:${VIVID_PORT}` } : {}),
      // Amazon (#1947) nur im Durchlauf „amazon-abruf“ gegen die nachgebaute SP-API; sonst die echten Adressen, die ohne gespeicherten Zugang nie gefragt werden
      ...(durchlauf === "amazon-abruf"
        ? { AMAZON_SP_API_URL: `http://127.0.0.1:${AMAZON_PORT}`, AMAZON_LWA_TOKEN_URL: `http://127.0.0.1:${AMAZON_PORT}/auth/o2/token` }
        : {}),
      // Firma wechseln (#504) nur im Durchlauf „firmen“: diese Instanz und zwei andere
      HABEN_FIRMEN: durchlauf === "firmen" ? habenFirmen(serverURL) : "",
      // Betreiber-Angaben (#949) nur im Durchlauf „firmen“, dem einer gehosteten Instanz; sonst wie ohne die Variablen
      HABEN_BETREIBER_NAME: durchlauf === "firmen" ? BETREIBER.name : "",
      HABEN_BETREIBER_SUPPORT_URL: durchlauf === "firmen" ? BETREIBER.support : "",
      HABEN_BETREIBER_IMPRESSUM_URL: durchlauf === "firmen" ? BETREIBER.impressum : "",
      HABEN_BETREIBER_DATENSCHUTZ_URL: durchlauf === "firmen" ? BETREIBER.datenschutz : "",
    },
  };
}

/** Dateien je Gruppe von „mit-daten“, nach den gemessenen CI-Zeiten auf drei ausgeglichene Gruppen verteilt */
const gruppen: Record<(typeof MIT_DATEN)[number], { testMatch: string[] }> = {
  "mit-daten": {
    testMatch: [
      "anmeldestatus.spec.ts",
      "auswahl-dialog.spec.ts",
      "bankverbindungen.spec.ts",
      "barrierefreiheit.spec.ts",
      "bestaetigung.spec.ts",
      "csp.spec.ts",
      "dateiauswahl.spec.ts",
      "einstellungen-export.spec.ts",
      "handy-felder.spec.ts",
      "karten-handy.spec.ts",
      "listen-zeitraum.spec.ts",
      "zz-doku-screenshots.spec.ts",
    ],
  },
  "mit-daten-2": {
    testMatch: [
      "anmelden.spec.ts",
      "befehlspalette.spec.ts",
      "belegvorschau.spec.ts",
      "bwa.spec.ts",
      "datumsfelder.spec.ts",
      "firmenname.spec.ts",
      "gestaltung.spec.ts",
      "ankerziele.spec.ts",
      "kopfzeile.spec.ts",
      "liquiditaet.spec.ts",
      "rechtsform.spec.ts",
      "status-anordnung.spec.ts",
      "vorschau.spec.ts",
      "zahlungsziel-vorlagen.spec.ts",
    ],
  },
  "mit-daten-3": {
    testMatch: [
      "auswahl-blatt.spec.ts",
      "bank-sortierung.spec.ts",
      "basiszinssatz.spec.ts",
      "beleg-wort.spec.ts",
      "knopfreihenfolge.spec.ts",
      "fundstellen.spec.ts",
      "layouts.spec.ts",
      "nav-einfahrbar.spec.ts",
      "platzhalter.spec.ts",
      "seiten.spec.ts",
      "seitenansicht.spec.ts",
      "seitenwechsel.spec.ts",
      "steuerberatung.spec.ts",
      "theme-picker.spec.ts",
      "verfahrensdokumentation.spec.ts",
    ],
  },
};

const projekte = [
  // Der Betrieb in der leeren Datenbank, Schritt für Schritt (test.describe.configure serial in der Datei); legt
  // an, was „mit-daten“ liest
  ...(ausAbzug ? [] : [{ name: "ablauf", testMatch: "app.spec.ts", use: chromium }]),
  // Sichert den Stand nach „ablauf“ und spielt ihn ein (e2e/abzug.ts); mit E2E_ABZUG=1 nur den eines früheren Laufs
  { name: "abzug", testMatch: "abzug.setup.ts", dependencies: ausAbzug ? [] : ["ablauf"], use: chromium },
  // Lesen nur, was „ablauf“ angelegt hat, mit dessen Sitzung (e2e/daten.ts), aus dem Abzug. Drei Gruppen ähnlicher Dauer
  // für drei CI-Teile (TEILE); Playwright startet „abzug“ (und ohne E2E_ABZUG „ablauf“) auch mit, wenn nur eine dieser
  // Dateien laufen soll
  ...MIT_DATEN.map((name) => ({ name, ...gruppen[name], dependencies: ["abzug"], use: chromium })),
  // Das Blatt am Handy auch in WebKit, der Engine von Safari am iPhone (Tastatur über visualViewport, Fokus, Top Layer);
  // läuft im Nacht- und Release-Workflow (ci-voll.yml) sowie im PR bei passenden Änderungen (e2e-webkit)
  { name: "handy-webkit", testMatch: "auswahl-blatt.spec.ts", grep: /Handy:/, dependencies: ["abzug"], use: { ...devices["iPhone 13"] } },
  // Durchläufe mit eigenem Server und eigener Datenbank, von Anfang an daneben: die GmbH, weil die Rechtsform ab der
  // ersten Buchung fest ist, die übrigen, damit app.spec.ts kurz bleibt
  ...durchlaeufe.map((durchlauf) => ({
    name: durchlauf,
    testMatch: durchlauf === "gmbh" ? [`${durchlauf}.spec.ts`, "csp.spec.ts"] : `${durchlauf}.spec.ts`,
    // Ein Abschnitt beginnt mit dem Abzug seines Durchlaufs (e2e/abzug.ts)
    dependencies: ABZUG_AUS[durchlauf] ? [ABZUG_AUS[durchlauf]] : [],
    use: { ...chromium, baseURL: `http://localhost:${portFuer(durchlauf)}` },
  })),
  // Braucht keine Daten aus der App
  {
    name: "ohne-daten",
    testMatch: [
      "elster-helfer.spec.ts",
      "elster-helfer-erweiterung.spec.ts",
      "langsame-anfrage.spec.ts",
      "beenden.spec.ts",
      "doku-startseite.spec.ts",
      "datenbankrolle.spec.ts",
      "felder-fehler.spec.ts",
      "knoepfe.spec.ts",
      "navigation-kontrast.spec.ts",
      "navigation-rollen.spec.ts",
    ],
    use: chromium,
  },
].filter((projekt) => gewaehlt(projekt.name as Projekt));

// Server nur für die Projekte aus `--project` und ihre Abhängigkeiten; ohne `--project` für alle des Teils. Die Worker
// laden die Konfiguration ohne `--project`, starten aber keine Server
const ausAufruf = projekteAusAufruf();
const mitAufruf = ausAufruf && mitAbhaengigkeiten(projekte, ausAufruf);
const mitServer = (projekt: Projekt) => gewaehlt(projekt) && (!mitAufruf || mitAufruf.has(projekt));

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  // „ablauf“ läuft für sich nacheinander, die Gruppen von „mit-daten“ danach verteilt auf die Worker; die übrigen Durchläufe
  // mit eigenem Server und „ohne-daten“ von Anfang an daneben
  fullyParallel: true,
  workers: 4,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    // Anfragen, die ein Service Worker abfängt, sieht page.route nicht (Playwright-Doku zu page.route); der Service Worker
    // der App fängt in Chromium das Teilen-Ziel ab (src/share-worker.ts). Specs, die ihn selbst prüfen, erlauben ihn mit
    // test.use({ serviceWorkers: "allow" })
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
      // Datumsfelder zeigt Chromium in der Sprache des Browsers, nicht in locale: Ohne --lang stehen in den Bildern
      // für README und Doku auf macOS „11/11/2026“, unter Linux je nach LANG. Nur für die Bilder, die Tests bleiben unberührt
      ...(process.env.DOKU_SCREENSHOTS ? { args: ["--lang=de-DE"] } : {}),
    },
  },
  projects: projekte,
  webServer: [...(HAUPTPROJEKTE.some(mitServer) ? [webServer()] : []), ...durchlaeufe.filter(mitServer).map(webServer)],
});
