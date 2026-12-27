import { generateKeyPairSync, randomBytes } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";

const ACTOR = "test-user";
const GIRO = "DE12500105170648489890";
const TAGESGELD = "DE02120300000000202051";
const vorTagen = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Nachgebaute Enable-Banking-API: Jede Sitzung gibt `ibans` frei, jedes Konto hat einen Umsatz von heute */
function fakeApi() {
  const state = { ibans: [GIRO], sessions: 0, auth: "", beendet: [] as string[], abrufe: [] as { iban: string; von: string }[] };
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/aspsps")
      return json({ aspsps: [{ name: "Testbank", country: "DE", maximum_consent_validity: 90 * 86400, psu_types: ["business"] }] });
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
    const [, , id, art] = url.pathname.split("/") as string[];
    if (url.pathname.startsWith("/sessions/")) {
      state.beendet.push(id!);
      return new Response(null, { status: 204 });
    }
    if (art !== "transactions") return art === "balances" ? json({ balances: [] }) : json({ message: "unbekannt" }, 404);
    const iban = id!.split("-")[0]!;
    state.abrufe.push({ iban, von: url.searchParams.get("date_from")! });
    const umsatz = {
      entry_reference: `${iban}-1`,
      transaction_amount: { currency: "EUR", amount: "5.00" },
      credit_debit_indicator: "CRDT",
      status: "BOOK",
      booking_date: today(),
      value_date: today(),
      debtor: { name: "Muster GmbH" },
      remittance_information: ["Rechnung 1"],
    };
    return json({ transactions: [umsatz], continuation_key: null });
  }) as typeof fetch;
  return { fetchFn, state };
}

/** Nach einer Wiederherstellung ohne den alten HABEN_ENCRYPTION_KEY ist die Sitzung einer Verbindung nicht mehr lesbar (#4118) */
describe.skipIf(!testDatabaseUrl)("Enable Banking nach einem neuen HABEN_ENCRYPTION_KEY (Postgres)", () => {
  let sync: typeof import("./bank-sync.ts");
  let wahl: typeof import("./eb-kontenwahl.ts");
  let zugang: typeof import("./eb-zugang.ts");
  let verbindungen: typeof import("./eb-verbindungen.ts");
  let uebernahme: typeof import("./konto-uebernahme.ts");
  let db: typeof import("../../db/index.ts");
  let env: typeof import("../../env.ts");
  let sql: postgres.Sql;
  const api = fakeApi();
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  beforeAll(async () => {
    sql = await setupTestDb();
    sync = await import("./bank-sync.ts");
    wahl = await import("./eb-kontenwahl.ts");
    zugang = await import("./eb-zugang.ts");
    verbindungen = await import("./eb-verbindungen.ts");
    uebernahme = await import("./konto-uebernahme.ts");
    db = await import("../../db/index.ts");
    env = await import("../../env.ts");
    const { EnableBankingClient } = await import("@haben/import");
    zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: api.fetchFn }));
  }, 30_000);

  beforeEach(async () => {
    await leeren(sql)`truncate enable_banking_settings, bank_connections, import_sources, bank_transactions, bank_imports, bank_accounts cascade`;
    await zugangEintragen();
  });

  afterAll(async () => {
    await sql?.end();
  });

  const zugangEintragen = () => zugang.saveEnableBankingSettings(ACTOR, { applicationId: "app-1", privateKey });
  const neuerSchluessel = () => {
    env.env().HABEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  };
  /** Anmeldung bei der Bank, die `ibans` freigibt; bei mehreren Konten gehen die gewählten durch „Konten wählen“ */
  async function anmelden(ibans: string[], gewaehlt = ibans) {
    api.state.ibans = ibans;
    await sync.startConnection(ACTOR, { aspspName: "Testbank", country: "DE", psuType: "business" });
    Object.assign(api.state, { beendet: [], abrufe: [] });
    const r = await sync.completeConnection(ACTOR, { state: api.state.auth, code: "code" });
    if (!r.wahl) return r;
    const { konten } = await wahl.kontenwahlLaden(r.connectionId);
    const uids = konten.filter((k) => gewaehlt.includes(k.iban)).map((k) => k.uid);
    return { ...(await sync.chooseConnectionAccounts(ACTOR, r.connectionId, uids)), connectionId: r.connectionId };
  }
  const umsaetze = async () => (await sql`select id from bank_transactions`).length;
  const zeilen = async () => (await verbindungen.listConnections()).map((c) => [c.id, c.status, c.accounts.map((a) => a.iban)]);

  it.each([
    ["ein Konto", [GIRO], [GIRO]],
    ["mehrere Konten", [GIRO, TAGESGELD], [GIRO, TAGESGELD]],
    ["mehrere Konten, nur eines wieder gewählt", [GIRO, TAGESGELD], [TAGESGELD]],
  ])("„Neu anmelden“ löst die alte Verbindung ab, der Abruf macht weiter: %s", async (_fall, ibans, gewaehlt) => {
    await anmelden(ibans);
    neuerSchluessel();
    await zugangEintragen();

    const neu = await anmelden(ibans, gewaehlt);
    expect(neu).toMatchObject({ ok: true });
    expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", gewaehlt]]);
    expect(api.state.abrufe).toEqual(gewaehlt.map((iban) => ({ iban, von: vorTagen(7) })));
    expect(await umsaetze()).toBe(ibans.length);
    // Die alte Sitzung kennt Haben nicht mehr, sie läuft bei der Bank von selbst ab
    expect(api.state.beendet).toEqual([]);
  });

  it("der Abruf läuft mit neu eingetragenem Zugang ohne neue Anmeldung weiter", async () => {
    const { connectionId } = await anmelden([GIRO]);
    neuerSchluessel();
    await zugangEintragen();
    api.state.abrufe = [];
    await sync.syncConnection(ACTOR, connectionId);
    expect(api.state.abrufe).toEqual([{ iban: GIRO, von: vorTagen(7) }]);
    expect(await zeilen()).toEqual([[connectionId, "aktiv", [GIRO]]]);
  });

  it.each([
    ["bevor der Zugang zu Enable Banking neu eingetragen ist", async () => {}],
    ["mit neu eingetragenem Zugang", zugangEintragen],
  ])("„Trennen“ entfernt die Verbindung, die Umsätze bleiben: %s", async (_fall, vorher) => {
    const { connectionId } = await anmelden([GIRO]);
    neuerSchluessel();
    await vorher();

    await verbindungen.removeConnection(ACTOR, connectionId);
    expect(await zeilen()).toEqual([]);
    expect(await umsaetze()).toBe(1);
    expect(api.state.beendet).toEqual([]);
  });

  it("gibt das Konto frei, wenn FinTS oder Vivid es übernimmt", async () => {
    await anmelden([GIRO]);
    neuerSchluessel();
    const [konto] = await sql<{ id: string }[]>`select id from bank_accounts`;
    expect(await db.db.transaction((tx) => uebernahme.kontenUebernehmen(tx, new Set([konto!.id])))).toEqual([]);
    expect(await zeilen()).toEqual([]);
  });

  it("beendet eine lesbare Sitzung weiter auch bei Enable Banking, beim Neu-Anmelden und beim Trennen", async () => {
    await anmelden([GIRO]);
    const alte = `sess-${api.state.sessions}`;
    const { connectionId } = await anmelden([GIRO]);
    expect(api.state.beendet).toEqual([alte]);
    await verbindungen.removeConnection(ACTOR, connectionId);
    expect(api.state.beendet).toEqual([alte, `sess-${api.state.sessions}`]);
  });

  it("ohne neuen Schlüssel eine verständliche Meldung, wenn der gespeicherte nicht mehr lesbar ist (Nachprüfung #4192)", async () => {
    const { BankError } = await import("./bank-error.ts");
    neuerSchluessel();
    const speichern = zugang.saveEnableBankingSettings(ACTOR, { applicationId: "app-1" });
    await expect(speichern).rejects.toBeInstanceOf(BankError);
    await expect(zugang.saveEnableBankingSettings(ACTOR, { applicationId: "app-1" })).rejects.toThrow(/nicht lesbar/);
  });
});
