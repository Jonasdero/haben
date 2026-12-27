import { generateKeyPairSync } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { defaultFetchFrom, fetchFromForConnect } from "../../../lib/bank-connect.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { verbindenMitAllen } from "./test-eb-wahl.ts";

const ACTOR = "test-user";
const GIRO = "DE12500105170648489890";
const TAGESGELD = "DE02120300000000202051";
const tag = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** „Umsätze abrufen ab“ beim ersten Versuch */
const GEWAEHLT = tag(-40);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Nachgebaute Enable-Banking-API: Jede Sitzung gibt `ibans` frei; mit `gestoert` antwortet die Bank beim Abruf mit 503 */
function fakeApi() {
  const state = { ibans: [GIRO], gestoert: false, sessions: 0, auth: "", abrufe: [] as { iban: string; von: string }[] };
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/aspsps")
      return json({
        aspsps: ["Testbank", "Zweitbank"].map((name) => ({ name, country: "DE", maximum_consent_validity: 90 * 86400, psu_types: ["business"] })),
      });
    if (url.pathname === "/auth") {
      state.auth = (JSON.parse(String(init?.body)) as { state: string }).state;
      return json({ url: "https://bank.example/login", authorization_id: "a1" });
    }
    if (url.pathname === "/sessions") {
      state.sessions++;
      return json({
        session_id: `sess-${state.sessions}`,
        access: { valid_until: "2099-12-31T00:00:00Z" },
        accounts: state.ibans.map((iban) => ({ uid: `${iban}-${state.sessions}`, account_id: { iban }, currency: "EUR" })),
      });
    }
    if (url.pathname.startsWith("/sessions/")) return new Response(null, { status: 204 });
    const [, , uid, art] = url.pathname.split("/");
    if (art === "transactions") {
      state.abrufe.push({ iban: uid!.split("-")[0]!, von: url.searchParams.get("date_from")! });
      return state.gestoert ? json({ message: "Bank antwortet nicht" }, 503) : json({ transactions: [], continuation_key: null });
    }
    return art === "balances" ? json({ balances: [] }) : json({ message: "unbekannt" }, 404);
  }) as typeof fetch;
  return { fetchFn, state };
}

/** „Neu anmelden“ an einer Verbindung über Enable Banking behält den Tag aus „Umsätze abrufen ab“ (#4119) */
describe.skipIf(!testDatabaseUrl)("„Neu anmelden“ mit gewähltem Abruftag (Postgres)", () => {
  let sync: typeof import("./bank-sync.ts");
  let verbindungen: typeof import("./eb-verbindungen.ts");
  let sql: postgres.Sql;
  const api = fakeApi();

  beforeAll(async () => {
    sql = await setupTestDb();
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    Object.assign(process.env, { ENABLE_BANKING_APP_ID: "app-1", ENABLE_BANKING_KEY: privateKey.replace(/\n/g, "\\n") });
    sync = await import("./bank-sync.ts");
    verbindungen = await import("./eb-verbindungen.ts");
    const { EnableBankingClient } = await import("@haben/import");
    (await import("./eb-zugang.ts")).setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: api.fetchFn, sleep: async () => {} }));
  }, 30_000);

  beforeEach(async () => {
    await leeren(sql)`truncate bank_connections, import_sources, bank_transactions, bank_imports, bank_accounts cascade`;
    Object.assign(api.state, { ibans: [GIRO], gestoert: false, abrufe: [] });
  });

  afterAll(async () => {
    await sql?.end();
  });

  const starten = (angaben: Partial<Parameters<typeof sync.startConnection>[1]>) =>
    sync.startConnection(ACTOR, { aspspName: "Testbank", country: "DE", psuType: "business", ...angaben });
  const freigeben = async () => verbindenMitAllen(ACTOR, await sync.completeConnection(ACTOR, { state: api.state.auth, code: "code" }));
  const ablehnen = () => sync.completeConnection(ACTOR, { state: api.state.auth, error: "access_denied", errorDescription: "abgelehnt" });
  /** Die Verbindung, an deren Zeile die Person „Neu anmelden“ klickt */
  const verbindung = async (status: string) => (await verbindungen.listConnections()).find((c) => c.status === status)!;
  const neuAnmelden = async (status: string) => starten({ renewedConnectionId: (await verbindung(status)).id });
  /** Erster Tag des nächsten Abrufs je Konto */
  async function abrufTage(arbeit: () => Promise<unknown>) {
    api.state.abrufe = [];
    await arbeit();
    return Object.fromEntries(api.state.abrufe.map((a) => [a.iban, a.von]));
  }

  it("beginnt nach abgelehnter Freigabe am gewählten Tag, auch wenn die Bank mehrmals ablehnt", async () => {
    await starten({ fetchFrom: GEWAEHLT });
    await ablehnen();
    await neuAnmelden("fehler");
    await ablehnen();
    await neuAnmelden("fehler");
    expect(await abrufTage(freigeben)).toEqual({ [GIRO]: GEWAEHLT });
  });

  it("beginnt am gewählten Tag, wenn die Freigabe gelang und der erste Abruf scheiterte", async () => {
    api.state.ibans = [GIRO, TAGESGELD];
    await starten({ fetchFrom: GEWAEHLT });
    api.state.gestoert = true;
    expect(await freigeben()).toMatchObject({ ok: false });
    api.state.gestoert = false;
    await neuAnmelden("aktiv");
    expect(await abrufTage(freigeben)).toEqual({ [GIRO]: GEWAEHLT, [TAGESGELD]: GEWAEHLT });
  });

  it.each([
    ["ein anderer Tag", tag(-10), tag(-10)],
    ["der Jahresbeginn", defaultFetchFrom(today()), `${today().slice(0, 4)}-01-01`],
  ])("über „Bank hinzufügen“ geht der Tag im Formular vor: %s", async (_fall, imFormular, erwartet) => {
    await starten({ fetchFrom: GEWAEHLT });
    api.state.gestoert = true;
    await freigeben();
    api.state.gestoert = false;
    // Wie das Formular: Den vorgegebenen Jahresbeginn schickt es nicht mit
    await starten({ fetchFrom: fetchFromForConnect(imFormular, today()) });
    expect(await abrufTage(freigeben)).toEqual({ [GIRO]: erwartet });
  });

  it("ein schon abgerufenes Konto macht dort weiter, wo der Abruf aufgehört hat", async () => {
    await starten({ fetchFrom: GEWAEHLT });
    await freigeben();
    await neuAnmelden("aktiv");
    expect(await abrufTage(freigeben)).toEqual({ [GIRO]: tag(-7) });
  });

  it("meldet eine Verbindung, die es nicht mehr gibt, statt ab Jahresbeginn abzurufen", async () => {
    await starten({ fetchFrom: GEWAEHLT });
    await ablehnen();
    const { id } = await verbindung("fehler");
    await verbindungen.removeConnection(ACTOR, id);
    await expect(starten({ renewedConnectionId: id })).rejects.toThrow("Verbindung nicht gefunden.");
  });
});
