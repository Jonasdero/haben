import { ebayClient, ebayLieferung, ebayZugangSchema, type EbayZugang, type EbayOptionen } from "@haben/import";
import { z } from "zod";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import type { PspAdapter } from "./adapter.ts";
import { minusDays, utcDay } from "./regeln.ts";

const appSchema = z.object({ clientId: z.string().trim().min(1), clientSecret: z.string().trim().min(1), ruName: z.string().trim().min(1) });
const configSchema = z.object({ sandbox: z.boolean().default(false) });
type Config = z.infer<typeof configSchema>;
let clientFactory = ebayClient;
export function setEbayClientFactory(factory: (options: EbayOptionen) => ReturnType<typeof ebayClient>) {
  clientFactory = factory;
}
const APP_FELDER = { clientId: "Client-ID", clientSecret: "Client Secret", ruName: "RuName" };
const aufzaehlung = new Intl.ListFormat("de", { type: "conjunction" });

/** Nennt die Angaben der eBay-App, die fehlen, in der Reihenfolge des Formulars */
function appFehler(error: z.ZodError): EbayError {
  const felder = (Object.keys(APP_FELDER) as (keyof typeof APP_FELDER)[]).filter((feld) => error.issues.some((issue) => issue.path[0] === feld));
  return new EbayError(`${aufzaehlung.format(felder.map((feld) => APP_FELDER[feld]))} der eBay-App ${felder.length > 1 ? "fehlen" : "fehlt"}.`, { felder });
}

const client = (config: Config) => clientFactory({ ...config, apiUrl: env().EBAY_API_URL, tokenUrl: env().EBAY_TOKEN_URL });
export class EbayError extends UserError {}
export const EBAY_SCOPES = ["https://api.ebay.com/oauth/api_scope/sell.finances", "https://api.ebay.com/oauth/api_scope/commerce.identity.readonly"].join(" ");

/** eBay OAuth verwendet den im Entwicklerportal hinterlegten RuName als redirect_uri, nicht die Callback-URL. */
export const ebayAdapter: PspAdapter<EbayZugang, Config> = {
  provider: "ebay",
  name: "eBay",
  zugangName: "Client-ID",
  beschreibung:
    "Haben holt Zahlungen, Gebühren, Erstattungen und Auszahlungen in Euro. Lege eine eBay-App mit Finances-Zugang an und hinterlege die Rückleitung /api/zahlungsdienstleister/callback auf deiner Haben-Adresse. Trage hier Client-ID, Secret und den RuName der App ein.",
  link: { url: "https://developer.ebay.com/my/keys", text: "eBay Developer Portal" },
  felder: [
    { name: "clientId", label: "Client-ID", art: "geheim" },
    { name: "clientSecret", label: "Client Secret", art: "geheim" },
    { name: "ruName", label: "RuName", art: "geheim", hint: "Redirect-Name aus der eBay-App" },
    {
      name: "sandbox",
      label: "Umgebung",
      art: "auswahl",
      config: true,
      standard: false,
      optionen: [
        { wert: false, label: "Live" },
        { wert: true, label: "Sandbox" },
      ],
    },
  ],
  configSchema,
  configHinweis: (config) => (config.sandbox ? "Diese Verbindung holt ausschließlich Testdaten aus der eBay-Sandbox." : null),
  zugangLesen: (text) => ebayZugangSchema.parse(JSON.parse(text)),
  zugangAusEingabe(eingabe, config, bisher) {
    if (eingabe._oauthZugang) return ebayZugangSchema.parse(JSON.parse(eingabe._oauthZugang));
    if (bisher && !eingabe.clientId && !eingabe.clientSecret && !eingabe.ruName && bisher.config.sandbox === config.sandbox) return null;
    throw new EbayError("Bitte den Zugang zuerst mit eBay verbinden.", { felder: ["clientId"] });
  },
  oauth: {
    adresse(eingabe, config, state) {
      const app = appSchema.safeParse(eingabe);
      if (!app.success) throw appFehler(app.error);
      const url = new URL(
        env().EBAY_AUTH_URL ?? (config.sandbox ? "https://auth.sandbox.ebay.com/oauth2/authorize" : "https://auth.ebay.com/oauth2/authorize"),
      );
      url.search = new URLSearchParams({
        client_id: app.data.clientId,
        redirect_uri: app.data.ruName,
        response_type: "code",
        scope: EBAY_SCOPES,
        state,
      }).toString();
      return url.toString();
    },
    async abschliessen(eingabe, config, code, now) {
      const api = client(config);
      return api.erneuern(await api.exchange(appSchema.parse(eingabe), code, now), now);
    },
  },
  async zugangErneuern(zugang, config, now) {
    return { zugang: await client(config).erneuern(zugang, now), gueltigBis: new Date(zugang.gueltigBis) };
  },
  async pruefen(zugang, config) {
    return { accountId: await client(config).accountId(zugang), keyHint: zugang.clientId.slice(-4), gueltigBis: new Date(zugang.gueltigBis) };
  },
  einstellungFehler({ fetchFrom }, heute) {
    const grenze = new Date(heute + "T00:00:00Z");
    // Kein Buchungsjahr: Abrufgrenze von eBay: höchstens fünf Jahre rückwirkend
    grenze.setUTCFullYear(grenze.getUTCFullYear() - 5);
    return fetchFrom < grenze.toISOString().slice(0, 10) ? "eBay liefert Finanzdaten höchstens fünf Jahre rückwirkend." : null;
  },
  fenster(fetchFrom, now) {
    const dateFrom = [fetchFrom, utcDay(now)].sort()[0]!;
    return { dateFrom, dateTo: utcDay(now) };
  },
  async holen(zugang, config, fenster) {
    const api = client(config);
    const transactions: Awaited<ReturnType<typeof api.transaktionen>> = [];
    const payouts: Awaited<ReturnType<typeof api.auszahlungen>> = [];
    let start = fenster.dateFrom;
    // Der erste Abruf holt auch lange Historien vollständig. Teilfenster erfüllen zugleich die engeren Grenzen der Auszahlungs-API.
    while (start <= fenster.dateTo) {
      const ende = new Date(start + "T00:00:00Z");
      ende.setUTCDate(ende.getUTCDate() + 30);
      const bis = [ende.toISOString().slice(0, 10), fenster.dateTo].sort()[0]!;
      transactions.push(...(await api.transaktionen(zugang, start, bis)));
      payouts.push(...(await api.auszahlungen(zugang, start, bis)));
      start = minusDays(bis, -1);
    }
    const result = ebayLieferung({ transactions, payouts, ...fenster, fetchedAt: fenster.now.toISOString() });
    const offen = result.batch.unsupported
      .filter((u) => !u.final)
      .map((u) => u.bookingDate)
      .filter((d): d is string => Boolean(d))
      .sort()[0];
    return {
      input: { ...result },
      inhalt: result.batch.movements,
      eintraege: transactions.length + payouts.length,
      hinweise: [],
      meldungen: result.batch.unsupported.map((u) => u.reason),
      leer: result.batch.movements.length === 0 && result.batch.unsupported.length === 0,
      offenSeit: result.batch.unsupported.some((u) => !u.final && !u.bookingDate) ? fenster.dateFrom : (offen ?? null),
    };
  },
  naechsterStart({ dateTo, fetchFrom }, now, lieferung) {
    const start = dateTo < utcDay(now) ? dateTo : minusDays(dateTo, 2);
    return [fetchFrom, lieferung.offenSeit ? [start, lieferung.offenSeit].sort()[0]! : start].sort()[1]!;
  },
  standNachFehler: "bisher",
};
