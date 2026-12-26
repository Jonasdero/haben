import { defineConfig, devices } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ABZUG_AUS,
  AMAZON_PORT,
  appDatabaseUrlFuer,
  DURCHLAEUFE,
  databaseUrlFuer,
  type Durchlauf,
  EB_ABRUF_PORT,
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
  mitAbhaengigkeiten,
  SEVDESK_PORT,
  specDatei,
  STORES_PORT,
  STRIPE_PORT,
  VIVID_PORT,
} from "./e2e/durchlaeufe.ts";
import { gruppiere, ladeLaufzeiten, projekteFuerTeil, rang } from "./e2e/zuschnitt.ts";

/**
 * Ende-zu-Ende-Tests gegen einen echten Server mit eigener, leerer Datenbank.
 * E2E_DATABASE_URL muss auf eine Datenbank zeigen, deren Name auf „e2e“ endet; sie wird geleert.
 * E2E_APP_DATABASE_URL trennt optional die echte App-Anmeldung von den Betreiberzugriffen auf dieselbe Datenbank.
 * Lokal startet Playwright den Entwicklungsserver, in der CI den gebauten Server (E2E_SERVER_COMMAND).
 * Lokal ohne heruntergeladene Browser: PLAYWRIGHT_CHROMIUM_EXECUTABLE auf ein vorhandenes Chromium setzen.
 */
const baseURL = `http://localhost:${portFuer()}`;
const durchlaeufe = Object.keys(DURCHLAEUFE) as Durchlauf[];
// Nur die Projekte und Server des CI-Teils aus E2E_TEIL (e2e/zuschnitt.ts); ohne Angabe alle
const imTeil = projekteFuerTeil();
const gewaehlt = (projekt: Projekt) => !imTeil || imTeil.includes(projekt);

const chromium = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };

/** Adressen der nachgebauten APIs von Google Play, App Store Connect, Etsy und Amazon */
function storesUndMarktplaetze(durchlauf?: Durchlauf): Record<string, string> {
  return {
    // Google Play und App Store Connect (#2099) in stores-abruf.spec.ts; jeder Server zeigt dorthin, damit kein Test Google
    // oder Apple fragt
    GOOGLE_PLAY_TOKEN_URL: `http://127.0.0.1:${STORES_PORT}/token`,
    GOOGLE_PLAY_STORAGE_URL: `http://127.0.0.1:${STORES_PORT}`,
    APP_STORE_CONNECT_URL: `http://127.0.0.1:${STORES_PORT}`,
    // Etsy Payments (#1133) nur im Durchlauf „etsy-abruf“ gegen die nachgebaute API; sonst die echten Adressen, die ohne
    // gespeicherten Zugang nie gefragt werden
    ...(durchlauf === "etsy-abruf"
      ? {
          ETSY_API_URL: `http://127.0.0.1:${ETSY_PORT}/v3/application`,
          ETSY_TOKEN_URL: `http://127.0.0.1:${ETSY_PORT}/v3/public/oauth/token`,
          ETSY_AUTH_URL: `http://127.0.0.1:${ETSY_PORT}/oauth/connect`,
        }
      : {}),
    // Amazon (#1947) nur im Durchlauf „amazon-abruf“ gegen die nachgebaute SP-API; sonst die echten Adressen, die ohne gespeicherten Zugang nie gefragt werden
    ...(durchlauf === "amazon-abruf"
      ? { AMAZON_SP_API_URL: `http://127.0.0.1:${AMAZON_PORT}`, AMAZON_LWA_TOKEN_URL: `http://127.0.0.1:${AMAZON_PORT}/auth/o2/token` }
      : {}),
  };
}

/**
 * Port der nachgebauten API von Enable Banking: „eb-kontenwahl“ und „enablebanking-abruf“ laufen gleichzeitig und haben je eine
 * eigene, alle übrigen zeigen auf die in belege-steuern-einstellungen.spec.ts. Ohne gespeicherten Zugang fragt kein Server dort an
 */
function enableBankingPort(durchlauf?: Durchlauf): number {
  if (durchlauf === "eb-kontenwahl") return EB_KONTENWAHL_PORT;
  return durchlauf === "enablebanking-abruf" ? EB_ABRUF_PORT : ENABLE_BANKING_PORT;
}

/** Server starten, je Durchlauf (e2e/durchlaeufe.ts) ein eigener; Datenbank leeren und migrieren übernimmt e2e/vorbereiten.ts */
function webServer(durchlauf?: Durchlauf) {
  const serverPort = portFuer(durchlauf);
  const suffix = durchlauf ? `-${durchlauf}` : "";
  const serverURL = `http://localhost:${serverPort}`;
  return {
    command: "bun e2e/start-server.ts",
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
      // Der Hauptserver und der Durchlauf durch die Oberfläche (app.spec.ts) samt Abschnitten erzwingen die CSP wie im Betrieb
      HABEN_CSP: (!durchlauf || durchlauf === "ablauf" || ABZUG_AUS[durchlauf] === "ablauf") && process.env.E2E_SERVER_COMMAND ? "enforce" : "report-only",
      HABEN_UPDATE_CHECK: "off",
      E2E_BMF_STUB: durchlauf === "belege-steuern-fremdwaehrung" ? "1" : "",
      // muss zu SETUP_CODE in e2e/einrichtung.ts passen
      HABEN_SETUP_CODE: "e2e-einrichtungscode",
      // Vorlage und Schriften für das Rechnungs-PDF; der gebaute Server findet sie sonst nicht
      HABEN_EINVOICE_DIR: fileURLToPath(new URL("../../packages/dokumente", import.meta.url)),
      ERIC_HOME: "",
      ELSTER_HERSTELLER_ID: "",
      // Langsames ERiC (#1300), muss zu ERIC_DAUER_MS in elster-hintergrund.spec.ts passen
      ELSTER_SIMULIERT_DAUER_MS: durchlauf === "elster-hintergrund" ? "4000" : "",
      // Systemversand nur im Durchlauf „firmen“. Port 1 nimmt keine Mails an.
      HABEN_SYSTEM_SMTP_URL: durchlauf === "firmen" ? "smtps://127.0.0.1:1" : "",
      HABEN_MAIL_SMTP_HOST: "",
      HABEN_MAIL_SMTP_PORT: "",
      HABEN_MAIL_SMTP_SECURE: "",
      HABEN_MAIL_SMTP_USER: "",
      HABEN_MAIL_SMTP_PASSWORD: "",
      HABEN_MAIL_SMTP_PASSWORD_FILE: "",
      HABEN_MAIL_FROM: "",
      HABEN_MAIL_IMAP_HOST: "",
      HABEN_MAIL_IMAP_PORT: "",
      HABEN_MAIL_IMAP_SECURE: "",
      HABEN_MAIL_IMAP_USER: "",
      HABEN_MAIL_IMAP_PASSWORD: "",
      HABEN_MAIL_IMAP_PASSWORD_FILE: "",
      HABEN_MAIL_IMAP_FOLDER: "",
      HABEN_SYSTEM_SMTP_URL_FILE: "",
      HABEN_SYSTEM_MAIL_FROM: durchlauf === "firmen" ? "haben@betreiber.example" : "",
      ANTHROPIC_API_KEY: "",
      EXTRACTION_PROVIDER: "",
      // KI-Auslesung (#1735) nur im Durchlauf „ki-warteschlange“ gegen den nachgebauten Dienst; sonst ist sie aus
      EXTRACTION_BASE_URL: durchlauf === "ki-warteschlange" ? `http://127.0.0.1:${KI_PORT}/v1` : "",
      EXTRACTION_MODEL: durchlauf === "ki-warteschlange" ? "e2e-modell" : "",
      ENABLE_BANKING_API_URL: `http://127.0.0.1:${enableBankingPort(durchlauf)}`,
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
      ...storesUndMarktplaetze(durchlauf),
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
      // Firma wechseln (#504) nur im Durchlauf „firmen“: diese Instanz und zwei andere
      HABEN_FIRMEN: durchlauf === "firmen" ? habenFirmen(serverURL) : "",
      // Betreiber-Angaben (#949) nur im Durchlauf „firmen“, dem einer gehosteten Instanz; sonst wie ohne die Variablen
      HABEN_BETREIBER_DIR: "",
      HABEN_BETREIBER_NAME: durchlauf === "firmen" ? BETREIBER.name : "",
      HABEN_BETREIBER_SUPPORT_URL: durchlauf === "firmen" ? BETREIBER.support : "",
      HABEN_BETREIBER_IMPRESSUM_URL: durchlauf === "firmen" ? BETREIBER.impressum : "",
      HABEN_BETREIBER_DATENSCHUTZ_URL: durchlauf === "firmen" ? BETREIBER.datenschutz : "",
    },
  };
}

// Die Dateien von „mit-daten“ nach gemessener Dauer auf die Gruppen verteilt (e2e/zuschnitt.ts, e2e/laufzeiten.json)
const laufzeiten = ladeLaufzeiten();
const gruppen = gruppiere(laufzeiten);

const projekte = [
  // Legt über die Server-Module in Sekunden an, was „mit-daten“ liest, und speichert die Sitzung (e2e/grundbestand)
  { name: "grundbestand", testMatch: "grundbestand.setup.ts", use: chromium },
  // Lesen, was „grundbestand“ angelegt hat, mit dessen Sitzung (e2e/daten.ts), jede Gruppe in einem eigenen
  // CI-Teil; Playwright startet „grundbestand“ auch mit, wenn nur eine dieser Dateien laufen soll
  ...MIT_DATEN.map((name) => ({ name, testMatch: gruppen[name], dependencies: ["grundbestand"], use: chromium })),
  // Das Blatt am Handy auch in WebKit, der Engine von Safari am iPhone (Tastatur über visualViewport, Fokus, Top Layer);
  // läuft im Nacht- und Release-Workflow (ci-voll.yml) sowie im PR bei passenden Änderungen (e2e-webkit)
  { name: "handy-webkit", testMatch: "auswahl-blatt.spec.ts", grep: /Handy:/, dependencies: ["grundbestand"], use: { ...devices["iPhone 13"] } },
  // Durchläufe mit eigenem Server und eigener Datenbank, von Anfang an daneben: die GmbH, weil die Rechtsform ab der
  // ersten Buchung fest ist, die übrigen, damit app.spec.ts kurz bleibt
  ...durchlaeufe.map((durchlauf) => ({
    name: durchlauf,
    testMatch: durchlauf === "gmbh" ? [specDatei(durchlauf), "csp.spec.ts"] : specDatei(durchlauf),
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
      "keep-alive.spec.ts",
      "langsame-anfrage.spec.ts",
      "beenden.spec.ts",
      "eigener-server.spec.ts",
      "doku-startseite.spec.ts",
      "datenbankrolle.spec.ts",
      "design-variablen.spec.ts",
      "felder-fehler.spec.ts",
      "knoepfe.spec.ts",
      "navigation-kontrast.spec.ts",
      "navigation-rollen.spec.ts",
    ],
    use: chromium,
  },
]
  .filter((projekt) => gewaehlt(projekt.name as Projekt))
  // Playwright verteilt die Testgruppen einer Phase in dieser Reihenfolge auf die Worker: das längste Projekt zuerst
  .sort((a, b) => rang(laufzeiten, gruppen, a.name) - rang(laufzeiten, gruppen, b.name));

// Server nur für die Projekte aus `--project` und ihre Abhängigkeiten; ohne `--project` für alle des Teils. Die Worker
// laden die Konfiguration ohne `--project`, starten aber keine Server
const ausAufruf = projekteAusAufruf();
const mitAufruf = ausAufruf && mitAbhaengigkeiten(projekte, ausAufruf);
const mitServer = (projekt: Projekt) => gewaehlt(projekt) && (!mitAufruf || mitAufruf.has(projekt));

/**
 * Playwright startet die Server aus `webServer` nacheinander und wartet auf jeden. Der erste Eintrag setzt deshalb die
 * Datenbanken aller zurück und migriert sie gleichzeitig (e2e/vorbereiten.ts) und startet dann alle Server auf einmal
 * (e2e/server-gleichzeitig.ts). Die übrigen Einträge warten nur, bis ihr Server antwortet: Antwortet er schon, nimmt
 * Playwright ihn (reuseExistingServer), sonst läuft ein Platzhalter, bis er antwortet. Belegt ein alter Prozess einen der
 * Ports, bricht server-gleichzeitig.ts vor dem Start ab, statt dass ein Eintrag den alten nimmt.
 */
function gleichzeitig(server: ReturnType<typeof webServer>[]) {
  const [erster, ...weitere] = server;
  if (!erster) return [];
  const datenbanken = server.map(({ env }) => ({ DATABASE_URL: env.DATABASE_URL, MIGRATION_DATABASE_URL: env.MIGRATION_DATABASE_URL }));
  // Nur die Variablen, die bei einem Server vom Aufruf abweichen, die aber für jeden: alle Umgebungen ganz wären für eine
  // Variable zu groß, und server-gleichzeitig.ts nimmt diese Namen aus dem Aufruf heraus
  const umgebungen = server.map(({ env }): Record<string, string> => env);
  const namen = new Set(umgebungen.flatMap((env) => Object.keys(env).filter((name) => process.env[name] !== env[name])));
  const eigene = umgebungen.map((env) => Object.fromEntries(Object.entries(env).filter(([name]) => namen.has(name))));
  // server-gleichzeitig.ts schreibt seine Prozessnummer hierher, server-warten.ts merkt daran, wenn es endet
  // (nicht in test-results: das leert Playwright beim Start), je Aufruf von Playwright eine eigene, damit zwei Läufe mit
  // gleichem E2E_PORT sich nicht stören
  const pid = { E2E_SERVER_PID: join(tmpdir(), `haben-e2e-server-${process.pid}.pid`) };
  return [
    {
      ...erster,
      command: "bun e2e/vorbereiten.ts && bun e2e/server-gleichzeitig.ts",
      // Das Zeitlimit gilt bis zur ersten Antwort, also auch für das Vorbereiten: ein lokaler Volllauf mit allen
      // Durchläufen brauchte dafür über 150 s
      timeout: erster.timeout + datenbanken.length * 5_000,
      env: { ...erster.env, ...pid, E2E_VORBEREITEN: JSON.stringify(datenbanken), E2E_SERVER: JSON.stringify(eigene) },
    },
    ...weitere.map((eintrag) => ({
      ...eintrag,
      command: "bun e2e/server-warten.ts",
      reuseExistingServer: true,
      env: { ...eintrag.env, ...pid },
      timeout: erster.timeout + datenbanken.length * 5_000,
    })),
  ];
}

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  // „ablauf“ läuft für sich nacheinander, die Gruppen von „mit-daten“ nach „grundbestand“ verteilt auf die Worker; die übrigen Durchläufe
  // mit eigenem Server und „ohne-daten“ von Anfang an daneben
  fullyParallel: true,
  workers: 4,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  // Der Wächter über die Dauer je Projekt prüft nur mit E2E_DAUER_PRUEFEN=1 (e2e/dauern.ts)
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }], ["./e2e/dauer-reporter.ts"]] : "list",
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
  webServer: gleichzeitig([...(HAUPTPROJEKTE.some(mitServer) ? [webServer()] : []), ...durchlaeufe.filter(mitServer).map(webServer)]),
});
