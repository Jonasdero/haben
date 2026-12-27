import { pruefeGruppen } from "./env-gruppen.ts";
import { systemSmtpUrl, checkMailEnv, instanceMailEnv } from "./mail-env.ts";
import { z } from "zod";
import { parseOrigin } from "@haben/core";
import { parseNetwork } from "@speicherstadt/auth-security/ip";
import type { Betreiber } from "../lib/betreiber.ts";
import { parseFirmen } from "../lib/firmen.ts";
import { LOG_FORMATS, LOG_LEVELS } from "../lib/log-werte.ts";
import { SECRET_DATEI_VARIABLEN, secretsAusDateien } from "./secret-dateien.ts";
import { speicherSchluessel } from "./storage-verschluesselung.ts";

function gueltigesNetz(netz: string): boolean {
  try {
    parseNetwork(netz);
    return true;
  } catch {
    return false;
  }
}

/** Adresse, die als Link auf der Seite steht (#949): nur https, ohne Zugangsdaten, da sie im Quelltext und in der Anmeldeseite jedem zu sehen ist */
const httpsAdresse = z
  .string()
  .trim()
  .max(2000)
  .refine((adresse) => {
    if (!URL.canParse(adresse)) return false;
    const url = new URL(adresse);
    return url.protocol === "https:" && !url.username && !url.password;
  }, "nur https://-Adressen ohne Zugangsdaten")
  .optional();

/** Form der FinTS-Registrierungsnummer (HKVVB Produktbezeichnung, an..25), auch für die Nummer aus dem Image */
export const FINTS_PRODUKT_FORM = /^[0-9A-Za-z]{1,25}$/;

/** Meldung für eine fehlende Pflichtvariable; bei Compose kam sie früher schon aus `${VAR:?…}` in compose.yml */
const pflicht = (name: string, compose?: string) => ({
  error: (issue: { input: unknown }) =>
    issue.input === undefined ? `fehlt: ${compose ? `${compose} in .env` : name} oder ${name}_FILE (docs/installation-konfiguration.md)` : undefined,
});

const apiAdresseOderLeer = z.union([z.literal(""), z.string().url()]).optional();
// Andere Anbieteradressen für nachgebaute Dienste in Tests.
const testAdresse = z.string().url().optional().meta({ intern: true });
const testAdresseOderLeer = apiAdresseOderLeer.meta({ intern: true });
const leseHinweis = z.string().trim().max(500).optional();
const schalter = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");
const vorlagenGrenze = z.coerce.number().int().min(1).optional();

const SSO = { OIDC_ONLY: "true" };
export const SSO_PFLICHT = ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_GROUP_INHABER", "OIDC_GROUP_STEUERBERATUNG"] as const;

// Die Metadaten beschreiben die Eingaben für das Betriebs-Manifest (scripts/betrieb/manifest.ts).
export const envSchema = z
  .object({
    DATABASE_URL: z
      .string(pflicht("DATABASE_URL"))
      .url()
      .meta({ ebene: "instanz", geheim: true, description: "PostgreSQL-Verbindung der App, mit Benutzername und Passwort." }),
    OIDC_ONLY: schalter.meta({ ebene: "instanz", description: "Ausschließlich Single Sign-on statt lokaler Anmeldung verwenden." }),
    OIDC_ISSUER: z.string().url().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Issuer des SSO-Anbieters als HTTPS-Adresse." }),
    OIDC_SCOPES: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Scopes mit Leerzeichen trennen und openid einschließen." }),
    OIDC_CLIENT_ID: z.string().min(1).optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Client-ID beim SSO-Anbieter." }),
    OIDC_CLIENT_SECRET: z.string().min(1).optional().meta({ ebene: "instanz", geheim: true, benoetigt: SSO, description: "Clientsecret beim SSO-Anbieter." }),
    OIDC_DISPLAY_NAME: z.string().trim().min(1).max(80).optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Name der SSO-Anmeldung." }),
    OIDC_GROUPS_CLAIM: z
      .string()
      // Punkte nur in URL-förmigen Namen (OIDC Core 5.1.2, kollisionsfrei): „realm_access.roles“ sähe wie ein Pfad aus
      .regex(/^(?:https?:\/\/[A-Za-z0-9_:/.-]{1,92}|[A-Za-z0-9_:/-]{1,100})$/, "ein einzelner Claimname aus Buchstaben, Ziffern, _ : / - oder eine URL")
      .default("groups")
      .meta({ ebene: "instanz", benoetigt: SSO, description: "Name eines einzelnen Claims aus der UserInfo-Antwort, kein Pfad." }),
    OIDC_GROUP_INHABER: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Gruppe mit Inhaberrechten." }),
    OIDC_GROUP_STEUERBERATUNG: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Eigene Gruppe für den Lesezugang." }),
    OIDC_GROUP_VERTRIEB: z.string().optional().meta({ ebene: "instanz", benoetigt: SSO, description: "Optionale Gruppe für Angebote und Rechnungsentwürfe." }),
    BETTER_AUTH_SECRET: z.string(pflicht("BETTER_AUTH_SECRET", "AUTH_SECRET")).min(32).meta({
      ebene: "auto",
      geheim: true,
      description: "Geheimnis für Sitzungen und die Verschlüsselung der Authenticator-Schlüssel und Wiederherstellungscodes.",
    }),
    BETTER_AUTH_URL: z.string().url().meta({ ebene: "instanz", description: "Öffentliche Adresse von Haben. Sie bestimmt die Domain der Passkeys." }),
    HABEN_SETUP_CODE: z
      .union([z.literal(""), z.string().min(8)])
      .optional()
      .meta({
        ebene: "auto",
        geheim: true,
        description: "Code für die Ersteinrichtung unter /setup. Ohne Vorgabe erzeugt Haben beim Start einen und schreibt ihn ins Log.",
      }),
    HABEN_TRUSTED_PROXIES: z
      .string()
      .optional()
      .transform((wert) => (wert?.trim() ? wert.split(",").map((netz) => netz.trim()) : undefined))
      .refine((netze) => !netze || netze.every(gueltigesNetz), "Adressen oder Netze wie 10.0.0.0/8, mit Komma getrennt")
      .meta({
        ebene: "betreiber",
        description: "Adressen oder Netze vertrauenswürdiger Proxys für X-Forwarded-For, mit Komma getrennt. Standard sind Loopback und private Netze.",
      }),
    HABEN_ENCRYPTION_KEY: z
      .string(pflicht("HABEN_ENCRYPTION_KEY", "ENCRYPTION_KEY"))
      .refine((value) => Buffer.from(value, "base64").length === 32, "muss 32 Byte (base64) sein")
      .meta({ ebene: "auto", geheim: true, description: "32 Byte, base64-kodiert, zur Verschlüsselung von Zertifikaten und Zugangsdaten." }),
    STORAGE_ENCRYPTION_KEY: z
      .string()
      .refine((value) => speicherSchluessel(value) !== undefined, "muss 32 Byte (base64) sein")
      .optional()
      .meta({
        ebene: "instanz",
        geheim: true,
        description: "32 Byte, base64-kodiert: Belegdateien verschlüsselt ablegen. Ohne Angabe unverschlüsselt; ohne den Schlüssel sind die Belege verloren.",
      }),
    ERIC_HOME: z.string().optional().meta({ ebene: "betreiber", description: "Entpacktes ERiC-Paket mit Vorrang vor dem Download." }),
    HABEN_COMMIT: z.string().optional().meta({ intern: true }),
    HABEN_CSP: z
      .enum(["report-only", "enforce"])
      .default("report-only")
      .meta({ ebene: "betreiber", description: "Verstöße gegen die Content-Security-Policy nur melden oder die Richtlinie durchsetzen." }),
    HABEN_LOG_LEVEL: z
      .enum(LOG_LEVELS)
      .default("info")
      .meta({ ebene: "instanz", description: "Ab dieser Stufe schreibt der Server ins Log. Mit debug protokolliert er auch die Dauer der Hintergrundjobs." }),
    HABEN_LOG_FORMAT: z.enum(LOG_FORMATS).default("text").meta({ ebene: "betreiber", description: "Lesbare Textzeilen oder ein JSON-Objekt je Meldung." }),
    HABEN_METRICS_TOKEN: z
      .string()
      .trim()
      .min(32, "mindestens 32 Zeichen, z. B. openssl rand -hex 32")
      .optional()
      .meta({ ebene: "instanz", geheim: true, description: "Bearer-Token für GET /api/metrics. Ohne Token bleibt der Endpunkt aus." }),
    ERIC_LOG_DIR: z.string().optional().meta({ ebene: "betreiber", description: "Verzeichnis für ERiC-Logs." }),
    ERIC_WORKER_PATH: z.string().optional().meta({ intern: true }),
    // Neben dem gebündelten Baustein fehlt der Einstieg für den PDF-Worker. Das Image setzt ihn explizit.
    PDF_WORKER_PATH: z.string().optional().meta({ intern: true }),
    BRIEFPAPIER_PDF_WORKER_PATH: z.string().optional().meta({ intern: true }),
    ERIC_WORKER_COMMAND: z
      .string()
      .optional()
      .meta({ ebene: "betreiber", description: "Befehl für den ERiC-Worker, etwa für den Start unter QEMU auf arm64." }),
    ELSTER_SIMULIERT_DAUER_MS: z.coerce.number().int().min(0).max(600_000).optional().meta({ intern: true }),
    ERIC_DIR: z.string().default("data/eric").meta({ ebene: "betreiber", description: "Ziel für den Download von ERiC, falls ERIC_HOME fehlt." }),
    ERIC_DOWNLOAD_URL: testAdresse,
    ERIC_SHA256: z
      .union([z.literal(""), z.string().regex(/^[0-9a-fA-F]{64}$/)])
      .optional()
      .meta({ ebene: "betreiber", description: "Erwartete SHA-256-Prüfsumme des ERiC-Pakets. Bei einer Abweichung bricht die Installation ab." }),
    ELSTER_HERSTELLER_ID: z
      .string()
      .regex(/^\d{5}$/)
      .optional()
      .meta({ ebene: "betreiber", description: "Eigene Hersteller-ID für die Prüfung und Übermittlung mit ERiC." }),
    DOCUMENTS_DIR: z.string().default("data/belege").meta({ ebene: "instanz", description: "Verzeichnis der Belegdateien, im Container ein Volume." }),
    FILE_CHECK_TIME: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit im Format HH:MM von 00:00 bis 23:59")
      .optional()
      .meta({ ebene: "instanz", description: "Frühester Beginn der täglichen Vollprüfung des Dokumentenspeichers in Berliner Zeit (HH:MM)." }),
    LAYOUTS_MAX_COUNT: vorlagenGrenze.meta({ ebene: "instanz", description: "Höchstzahl eigener Belegvorlagen. Ohne Angabe unbegrenzt." }),
    LAYOUTS_MAX_MB: vorlagenGrenze.meta({
      ebene: "instanz",
      description: "Speicher für Quelltexte und Pakete eigener Belegvorlagen in MB. Ohne Angabe unbegrenzt.",
    }),
    LAYOUTS_PACKAGES_URL: z
      .string()
      .url()
      .optional()
      .meta({ ebene: "betreiber", description: "Quelle der Typst-Pakete für eigene Belegvorlagen. Standard ist Typst Universe." }),
    ...instanceMailEnv,
    HABEN_SYSTEM_SMTP_URL: systemSmtpUrl,
    HABEN_SYSTEM_MAIL_FROM: z.email().optional().meta({ ebene: "betreiber", description: "Absender des Systemversands an den Inhaber." }),
    ANTHROPIC_API_KEY: z.string().optional().meta({ ebene: "instanz", geheim: true, description: "Schlüssel für die KI-Auslesung von Belegen mit Claude." }),
    EXTRACTION_PROVIDER: z.enum(["anthropic", "openai-compatible"]).optional().meta({
      ebene: "instanz",
      description: "Anbieter der KI-Auslesung. Ohne Angabe gilt bei gesetzter EXTRACTION_BASE_URL der OpenAI-kompatible Dienst, sonst Anthropic.",
    }),
    EXTRACTION_BASE_URL: z.string().url().optional().meta({ ebene: "instanz", description: "Basis-URL des OpenAI-kompatiblen Dienstes, etwa für Ollama." }),
    EXTRACTION_MODEL: z.string().trim().min(1).optional().meta({ ebene: "instanz", description: "Modell des OpenAI-kompatiblen Dienstes." }),
    EXTRACTION_API_KEY: z.string().optional().meta({ ebene: "instanz", geheim: true, description: "Bearer-Token für den OpenAI-kompatiblen Dienst." }),
    EXTRACTION_TIMEOUT_SECONDS: z.coerce
      .number()
      .int()
      .min(5)
      .max(3600)
      .default(300)
      .meta({ ebene: "instanz", description: "Wartezeit auf den OpenAI-kompatiblen Dienst in Sekunden." }),
    EXTRACTION_MAX_PAGES: z.coerce
      .number()
      .int()
      .min(1)
      .max(20)
      .default(4)
      .meta({ ebene: "instanz", description: "Höchstzahl der PDF-Seiten, die als Bild an den OpenAI-kompatiblen Dienst gehen." }),
    EXTRACTION_INPUT: z
      .enum(["text-und-bild", "text", "bild"])
      .default("text-und-bild")
      .meta({ ebene: "instanz", description: "Text, Seitenbilder oder beides aus PDFs an den OpenAI-kompatiblen Dienst senden." }),
    EXTRACTION_EXTRA_BODY: z.string().optional().meta({
      ebene: "instanz",
      description: "Zusätzliche Felder als JSON-Objekt für den OpenAI-kompatiblen Dienst. Haben setzt model, messages und stream selbst.",
    }),
    LEXOFFICE_API_URL: apiAdresseOderLeer.meta({ ebene: "betreiber", description: "Andere Basis-URL der Lexware-Office-API." }),
    SEVDESK_API_URL: apiAdresseOderLeer.meta({ ebene: "betreiber", description: "Andere Basis-URL der sevDesk-API." }),
    FASTBILL_API_URL: testAdresseOderLeer,
    MOCO_API_URL: testAdresseOderLeer,
    ENABLE_BANKING_APP_ID: z.string().optional().meta({ ebene: "betreiber", description: "Application ID für den Abruf über Enable Banking." }),
    ENABLE_BANKING_KEY: z.string().optional().meta({ ebene: "betreiber", geheim: true, description: "Privater PEM-Schlüssel für Enable Banking." }),
    ENABLE_BANKING_KEY_FILE: z.string().optional().meta({ ebene: "betreiber", description: "Pfad zur PEM-Datei anstelle von ENABLE_BANKING_KEY." }),
    ENABLE_BANKING_API_URL: testAdresse,
    VIVID_API_URL: testAdresseOderLeer,
    FINTS_PRODUKT_ID: z
      .string()
      .regex(FINTS_PRODUKT_FORM, "FINTS_PRODUKT_ID: die Registrierungsnummer der Deutschen Kreditwirtschaft, bis 25 Buchstaben und Ziffern")
      .optional()
      .meta({ ebene: "betreiber", description: "Eigene FinTS-Registrierungsnummer der Deutschen Kreditwirtschaft. Sie hat Vorrang vor der Nummer im Image." }),
    GOOGLE_PLAY_TOKEN_URL: testAdresse,
    GOOGLE_PLAY_STORAGE_URL: testAdresse,
    APP_STORE_CONNECT_URL: testAdresse,
    EVATR_API_URL: testAdresse,
    ETSY_API_URL: testAdresse,
    ETSY_TOKEN_URL: testAdresse,
    ETSY_AUTH_URL: testAdresse,
    PAYPAL_API_URL: testAdresse,
    EBAY_API_URL: testAdresse,
    EBAY_TOKEN_URL: testAdresse,
    EBAY_AUTH_URL: testAdresse,
    EBAY_DELETION_URL: z
      .string()
      .url()
      .refine((value) => {
        const u = new URL(value);
        return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash && u.pathname === "/api/eingang/ebay-kontoloeschung";
      }, "öffentliche HTTPS-Adresse mit /api/eingang/ebay-kontoloeschung, ohne Query oder Zugangsdaten")
      .optional()
      .meta({ ebene: "instanz", description: "Öffentliche HTTPS-Adresse für eBay-Kontolöschungen mit dem Pfad /api/eingang/ebay-kontoloeschung." }),
    EBAY_DELETION_TOKEN: z
      .string()
      .regex(/^[A-Za-z0-9_-]{32,80}$/)
      .optional()
      .meta({ ebene: "instanz", geheim: true, description: "Prüf-Token für den Empfang von eBay-Kontolöschungen." }),
    EBAY_DELETION_CONNECTION_ID: z.uuid().optional().meta({ ebene: "instanz", description: "Bestehender eBay-Zugang derselben App für Kontolöschungen." }),
    EBAY_DELETION_SETUP: schalter.meta({
      ebene: "instanz",
      description: "Beim Einrichten nur die Challenge beantworten und noch keine Löschmeldungen annehmen.",
    }),
    STRIPE_API_URL: testAdresse,
    STRIPE_ALLOW_TEST_KEYS: schalter.meta({
      ebene: "instanz",
      description: "Schlüssel des Testmodus von Stripe annehmen, nur für Entwicklungsumgebungen. Nie in einer Instanz mit echten Büchern setzen.",
    }),
    AMAZON_SP_API_URL: testAdresse,
    AMAZON_LWA_TOKEN_URL: testAdresse,
    HABEN_FIRMEN: z.string().optional().meta({
      ebene: "instanz",
      description:
        "Eigene Firmen für den Wechsel in der Navigation. Einträge im Format Name|https://adresse mit Semikolon trennen; mit SSO dahinter wahlweise |Gruppe|Farbe, dann sieht die Firma nur, wer in ihrer Inhaber-Gruppe ist.",
    }),
    HABEN_FIRMENPORTAL_URL: z
      .string()
      .optional()
      .transform((value) => (value?.trim() ? (parseOrigin(value.trim()) ?? value) : undefined))
      .meta({ ebene: "instanz", benoetigt: SSO, description: "HTTPS-Adresse des Firmenportals ohne Pfad. Nur mit SSO." }),
    HABEN_READONLY: schalter.meta({
      ebene: "instanz",
      description: "Anmelden, Lesen und Exportieren erlauben, fachliche Änderungen und Hintergrundjobs anhalten.",
    }),
    HABEN_READONLY_HINWEIS: leseHinweis.meta({ ebene: "instanz", description: "Zusatz zum Hinweis auf den Nur-Lese-Modus nach der Anmeldung." }),
    HABEN_BETREIBER_DIR: z
      .string()
      .optional()
      .meta({ ebene: "betreiber", description: "Verzeichnis im Container mit Marke, Zeichen, Schrift und Stil des Betreibers." }),
    HABEN_BETREIBER_NAME: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .meta({ ebene: "betreiber", description: "Name des Betreibers in der Navigation und auf der Anmeldeseite." }),
    HABEN_BETREIBER_SUPPORT_URL: httpsAdresse.meta({ ebene: "betreiber", description: "HTTPS-Adresse des Supports beim Betreiber." }),
    HABEN_BETREIBER_IMPRESSUM_URL: httpsAdresse.meta({ ebene: "betreiber", description: "HTTPS-Adresse des Impressums des Betreibers." }),
    HABEN_BETREIBER_DATENSCHUTZ_URL: httpsAdresse.meta({ ebene: "betreiber", description: "HTTPS-Adresse der Datenschutzerklärung des Betreibers." }),
  })
  // Unvollständig eingerichteter Dienst: lieber nicht starten als stillschweigend einen anderen Anbieter nehmen
  .superRefine(checkMailEnv)
  .superRefine((value, ctx) => {
    // Nur OIDC_ONLY=true schaltet SSO ein; Anbieterwerte allein aktivieren nichts und werden im Standardmodus nicht gelesen
    if (value.OIDC_ONLY) {
      if (value.OIDC_SCOPES && !value.OIDC_SCOPES.split(/\s+/).includes("openid"))
        ctx.addIssue({ code: "custom", path: ["OIDC_SCOPES"], message: "muss openid enthalten" });
      for (const field of SSO_PFLICHT) {
        if (!value[field]?.trim()) ctx.addIssue({ code: "custom", path: [field], message: "fehlt für den SSO-Modus (OIDC_ONLY=true)" });
      }
      pruefeGruppen(value, ctx);
      for (const field of ["OIDC_ISSUER", "BETTER_AUTH_URL"] as const) {
        // Eine ungültige URL hat Zod schon gemeldet; superRefine läuft trotzdem
        if (!value[field] || !URL.canParse(value[field])) continue;
        const url = new URL(value[field]);
        const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        if (
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && process.env.NODE_ENV !== "production"))
        ) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: "OIDC verlangt HTTPS ohne Zugangsdaten, Query oder Fragment (HTTP nur lokal außerhalb des Betriebs)",
          });
        }
      }
    }
    if (value.HABEN_FIRMEN) {
      const firmen = parseFirmen(value.HABEN_FIRMEN);
      if ("fehler" in firmen) ctx.addIssue({ code: "custom", path: ["HABEN_FIRMEN"], message: firmen.fehler });
      // Ohne SSO kennt Haben keine Gruppen; der Eintrag bliebe für alle unsichtbar, ohne dass es jemand merkt
      else if (!value.OIDC_ONLY && firmen.firmen.some((firma) => firma.gruppe !== undefined))
        ctx.addIssue({ code: "custom", path: ["HABEN_FIRMEN"], message: "Gruppen nur mit SSO (OIDC_ONLY=true)" });
    }
    if (value.HABEN_FIRMENPORTAL_URL) {
      // Ungültige Adressen lässt transform unverändert durch, damit sie hier mit der Variable gemeldet werden
      if (parseOrigin(value.HABEN_FIRMENPORTAL_URL) !== value.HABEN_FIRMENPORTAL_URL) {
        ctx.addIssue({
          code: "custom",
          path: ["HABEN_FIRMENPORTAL_URL"],
          message: "nur https://domain ohne Pfad, Query und Zugangsdaten (http nur für localhost)",
        });
      }
      // Das Firmenportal meldet nur per SSO an; ohne SSO führte die Zeile in ein Firmenportal, das diese Instanz nicht kennt
      if (!value.OIDC_ONLY) ctx.addIssue({ code: "custom", path: ["HABEN_FIRMENPORTAL_URL"], message: "nur mit SSO (OIDC_ONLY=true)" });
    }
    if (Boolean(value.HABEN_SYSTEM_SMTP_URL) !== Boolean(value.HABEN_SYSTEM_MAIL_FROM)) {
      ctx.addIssue({
        code: "custom",
        path: [value.HABEN_SYSTEM_SMTP_URL ? "HABEN_SYSTEM_MAIL_FROM" : "HABEN_SYSTEM_SMTP_URL"],
        message: "fehlt für den Systemversand",
      });
    }
    const local = value.EXTRACTION_PROVIDER === "openai-compatible" || (!value.EXTRACTION_PROVIDER && value.EXTRACTION_BASE_URL);
    if (local && !value.EXTRACTION_BASE_URL) {
      ctx.addIssue({ code: "custom", path: ["EXTRACTION_BASE_URL"], message: "fehlt für den OpenAI-kompatiblen Dienst" });
    }
    if (local && !value.EXTRACTION_MODEL) {
      ctx.addIssue({ code: "custom", path: ["EXTRACTION_MODEL"], message: "fehlt für den OpenAI-kompatiblen Dienst" });
    }
    // Ein Tippfehler im JSON soll beim Start auffallen, nicht erst beim ersten Beleg
    if (value.EXTRACTION_EXTRA_BODY?.trim()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value.EXTRACTION_EXTRA_BODY);
      } catch {
        parsed = null;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        ctx.addIssue({
          code: "custom",
          path: ["EXTRACTION_EXTRA_BODY"],
          message: 'muss ein JSON-Objekt sein, z. B. {"reasoning_effort":"none"}',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function env(): Env {
  // Wie unten: Anbieterwerte von OIDC gelten nur mit OIDC_ONLY=true, auch ihre Dateien
  if (!cached) secretsAusDateien({ namen: SECRET_DATEI_VARIABLEN.filter((name) => process.env.OIDC_ONLY === "true" || !name.startsWith("OIDC_")) });
  // Leere Zeilen aus haben.env (z. B. „ELSTER_HERSTELLER_ID=“) gelten als nicht gesetzt
  cached ??= envSchema.parse(
    Object.fromEntries(
      Object.entries(process.env).filter(
        ([key, value]) => value !== "" && (process.env.OIDC_ONLY === "true" || !key.startsWith("OIDC_") || key === "OIDC_ONLY"),
      ),
    ),
  );
  return cached;
}

/**
 * Die Betreiber-Angaben (#949) aus HABEN_BETREIBER_*, `null`, solange keine gesetzt ist. Sie gehen auch ohne Anmeldung an den
 * Browser (Anmeldeseite): Deshalb nur diese vier Werte, nie das Objekt aus `env()`.
 */
export function betreiberAngaben(): Betreiber | null {
  const e = env();
  const angaben: Betreiber = {
    name: e.HABEN_BETREIBER_NAME ?? null,
    supportUrl: e.HABEN_BETREIBER_SUPPORT_URL ?? null,
    impressumUrl: e.HABEN_BETREIBER_IMPRESSUM_URL ?? null,
    datenschutzUrl: e.HABEN_BETREIBER_DATENSCHUTZ_URL ?? null,
  };
  return Object.values(angaben).some((wert) => wert !== null) ? angaben : null;
}
