import { generateKeyPairSync } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";

const ACTOR = "test-user";
const GIRO = "DE12500105170648489890";
const TAGESGELD = "DE02120300000000202051";
const RUECKLAGE = "DE75512108001245126199";
const PRIVAT = "DE89370400440532013000";
const tag = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Ein Konto, wie es die nachgebaute Bank freigibt; `key` wird mit der Nummer der Sitzung zur uid */
type Konto = { key: string; iban?: string; product?: string; details?: string; name?: string; currency?: string };
const giro: Konto = { key: "giro", iban: GIRO, product: "Girokonto", details: "Kontokorrent", name: "Max Muster" };
const tagesgeld: Konto = { key: "tagesgeld", iban: TAGESGELD, details: "Tagesgeld", name: "Max Muster" };
const ruecklage: Konto = { key: "ruecklage", iban: RUECKLAGE, name: "Rücklage" };
const privat: Konto = { key: "privat", iban: PRIVAT, product: "Privatkonto" };
const karte: Konto = { key: "karte", name: "Kreditkarte" };
const dollar: Konto = { key: "usd", iban: GIRO, name: "USD", currency: "USD" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Nachgebaute Enable-Banking-API: Jede Sitzung gibt `state.konten` frei; `state.umsaetze` je Konto (key) */
function fakeApi() {
  const calls: { method: string; path: string; query: URLSearchParams; body: unknown }[] = [];
  const state = { konten: [] as Konto[], sessions: 0, umsaetze: {} as Record<string, string[]> };
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname, query: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.pathname === "/aspsps")
      return json({
        aspsps: ["Testbank", "Zweitbank"].map((name) => ({ name, country: "DE", maximum_consent_validity: 90 * 86400, psu_types: ["business"] })),
      });
    if (url.pathname === "/auth") return json({ url: "https://bank.example/login", authorization_id: "a1" });
    if (url.pathname === "/sessions" && method === "POST") {
      const n = ++state.sessions;
      return json({
        session_id: `sess-${n}`,
        access: { valid_until: "2099-12-31T00:00:00Z" },
        accounts: state.konten.map((k) => ({
          uid: `${k.key}-${n}`,
          account_id: k.iban ? { iban: k.iban } : {},
          ...(k.product ? { product: k.product } : {}),
          ...(k.details ? { details: k.details } : {}),
          ...(k.name ? { name: k.name } : {}),
          currency: k.currency ?? "EUR",
        })),
      });
    }
    if (url.pathname.startsWith("/sessions/") && method === "DELETE") return new Response(null, { status: 204 });
    const match = /^\/accounts\/([^/]+)\/(transactions|balances|details)$/.exec(url.pathname);
    if (match?.[2] === "details") return json({ message: "unbekannt" }, 404);
    if (match?.[2] === "balances") return json({ balances: [] });
    if (match?.[2] === "transactions") {
      const from = url.searchParams.get("date_from")!;
      const tage = state.umsaetze[match[1]!.replace(/-\d+$/, "")] ?? [];
      const transactions = tage
        .filter((d) => d >= from)
        .map((d) => ({
          entry_reference: `${match[1]}-${d}`,
          transaction_amount: { currency: "EUR", amount: "5.00" },
          credit_debit_indicator: "CRDT",
          status: "BOOK",
          booking_date: d,
          value_date: d,
          debtor: { name: "Bank" },
          remittance_information: [`Zinsen ${d}`],
        }));
      return json({ transactions, continuation_key: null });
    }
    return json({ message: "unbekannt" }, 404);
  }) as typeof fetch;
  return { fetchFn, calls, state };
}

/**
 * Konten wählen beim Verbinden über Enable Banking (#2168): Die Rückleitung merkt sich die freigegebenen Konten und wartet
 * auf die Wahl; Haben legt nur die gewählten an und ruft nur sie ab.
 */
describe.skipIf(!testDatabaseUrl)("Konten wählen beim Verbinden über Enable Banking (Postgres)", () => {
  let sync: typeof import("./bank-sync.ts");
  let zugang: typeof import("./eb-zugang.ts");
  let verbindungen: typeof import("./eb-verbindungen.ts");
  let wahl: typeof import("./eb-kontenwahl.ts");
  let db: typeof import("../../db/index.ts");
  let actor: typeof import("../../db/actor.ts");
  let accounts: typeof import("./accounts.ts");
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
    zugang = await import("./eb-zugang.ts");
    verbindungen = await import("./eb-verbindungen.ts");
    wahl = await import("./eb-kontenwahl.ts");
    db = await import("../../db/index.ts");
    actor = await import("../../db/actor.ts");
    accounts = await import("./accounts.ts");
    const { EnableBankingClient } = await import("@haben/import");
    zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: api.fetchFn }));
  }, 30_000);

  beforeEach(async () => {
    await leeren(sql)`truncate bank_connections, fints_connections, vivid_connections, import_sources, bank_transactions, bank_imports, bank_accounts cascade`;
    api.state.umsaetze = {};
  });

  afterAll(async () => {
    await sql?.end();
  });

  /** Anmeldung bei der Bank bis zur Rückleitung; die Bank gibt die genannten Konten frei */
  async function verbinden(konten: Konto[], bank = "Testbank", fetchFrom?: string) {
    api.state.konten = konten;
    await sync.startConnection(ACTOR, { aspspName: bank, country: "DE", psuType: "business", fetchFrom });
    const auth = api.calls.findLast((c) => c.path === "/auth")!.body as { state: string };
    return sync.completeConnection(ACTOR, { state: auth.state, code: "code" });
  }
  /** uid eines Kontos in der zuletzt angelegten Sitzung */
  const uid = (k: Konto) => `${k.key}-${api.state.sessions}`;
  /** Konten (key), deren Umsätze Haben seit dem Stand vorher abgefragt hat */
  const abgefragt = (vorher: number) =>
    api.calls.slice(vorher).flatMap((c) => {
      const m = /^\/accounts\/(.+)-\d+\/transactions$/.exec(c.path);
      return m ? [m[1]!] : [];
    });
  const beendet = (vorher: number) => api.calls.slice(vorher).flatMap((c) => (c.method === "DELETE" ? [c.path.split("/").pop()] : []));
  const zustimmung = async (id: string) => (await verbindungen.listConnections()).find((c) => c.id === id)!;
  const kontoAnlegen = (iban: string, name: string) => actor.withActor(ACTOR, (tx) => accounts.accountForIban(tx, iban, name));

  it("wartet nach der Rückleitung auf die Wahl, merkt sich die freigegebenen Konten und ruft nichts ab", async () => {
    const vorher = api.calls.length;
    const r = await verbinden([giro, tagesgeld, ruecklage, karte, dollar]);
    expect(r).toMatchObject({ ok: true, wahl: true });
    // Die Hinweise zu den übrigen Konten stehen schon über der Wahl
    expect(r.message).toContain("1 Konten ohne IBAN");
    expect(r.message).toContain("Fremdwährung (USD)");
    expect(abgefragt(vorher)).toEqual([]);
    expect(await sql`select id from bank_accounts`).toHaveLength(0);
    expect(await zustimmung(r.connectionId)).toMatchObject({ status: "wahl", accounts: [], kontenwahl: true });

    // Bezeichnung: product vor details vor name; alle vorgewählt
    const geladen = await wahl.kontenwahlLaden(r.connectionId);
    expect(geladen).toEqual({
      id: r.connectionId,
      aspspName: "Testbank",
      konten: [
        { uid: uid(giro), iban: GIRO, bezeichnung: "Girokonto", gewaehlt: true, gesperrt: null },
        { uid: uid(tagesgeld), iban: TAGESGELD, bezeichnung: "Tagesgeld", gewaehlt: true, gesperrt: null },
        { uid: uid(ruecklage), iban: RUECKLAGE, bezeichnung: "Rücklage", gewaehlt: true, gesperrt: null },
      ],
    });
  });

  it("übernimmt nur die gewählten Konten, benennt neue nach Bank und Bezeichnung und ruft nur sie ab", async () => {
    await kontoAnlegen(GIRO, "Hausbank Giro");
    const r = await verbinden([giro, tagesgeld, ruecklage]);
    await expect(sync.chooseConnectionAccounts(ACTOR, r.connectionId, ["fremd-1"])).rejects.toThrow("Dieses Konto hat die Bank nicht freigegeben.");
    await expect(sync.chooseConnectionAccounts(ACTOR, r.connectionId, [])).rejects.toThrow("Wähle mindestens ein Konto.");

    const vorher = api.calls.length;
    const fertig = await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(ruecklage)]);
    expect(fertig.ok).toBe(true);
    expect(fertig.message).toContain("Testbank verbunden, 0 neue Umsätze.");
    // Das schon vorhandene Konto behält seinen Namen
    expect(fertig.message).toContain("Neu angelegt: Testbank Rücklage …6199.");
    expect(abgefragt(vorher).sort()).toEqual(["giro", "ruecklage"]);

    const z = await zustimmung(r.connectionId);
    expect(z.status).toBe("aktiv");
    expect(z.accounts.map((a) => [a.iban, a.name])).toEqual([
      [GIRO, "Hausbank Giro"],
      [RUECKLAGE, "Testbank Rücklage …6199"],
    ]);
    expect((await sql`select iban from bank_accounts order by iban`).map((a) => a.iban)).toEqual([GIRO, RUECKLAGE].sort());
    // Später „Konten wählen“: vorgewählt sind die eigenen Konten der Zustimmung
    expect(z.kontenwahl).toBe(true);
    expect((await wahl.kontenwahlLaden(r.connectionId)).konten.map((k) => [k.iban, k.gewaehlt])).toEqual([
      [GIRO, true],
      [TAGESGELD, false],
      [RUECKLAGE, true],
    ]);
  });

  it("überspringt die Wahl bei nur einem Konto und ruft gleich ab", async () => {
    const vorher = api.calls.length;
    const r = await verbinden([giro, karte, dollar]);
    expect(r).toMatchObject({ ok: true, wahl: false });
    expect(r.message).toContain("Testbank verbunden");
    expect(r.message).toContain("1 Konten ohne IBAN");
    expect(abgefragt(vorher)).toEqual(["giro"]);
    const z = await zustimmung(r.connectionId);
    expect(z).toMatchObject({ status: "aktiv", kontenwahl: false });
    expect(z.accounts.map((a) => a.name)).toEqual(["Testbank Girokonto …9890"]);
  });

  it("wählt beim neuen Verbinden derselben Bank vor, was die bisherige Zustimmung abruft; abgewählte ruft auch sie nicht mehr ab", async () => {
    const alt = await verbinden([giro, tagesgeld, privat, ruecklage]);
    await sync.chooseConnectionAccounts(ACTOR, alt.connectionId, [uid(giro), uid(tagesgeld), uid(privat)]);
    const stand = (await zustimmung(alt.connectionId)).accounts[0]!.syncedTo;
    expect(stand).not.toBeNull();

    // Die neue Zustimmung gibt das Privatkonto nicht frei
    const vorher = api.calls.length;
    const neu = await verbinden([giro, tagesgeld, ruecklage]);
    expect(neu.wahl).toBe(true);
    expect((await wahl.kontenwahlLaden(neu.connectionId)).konten.map((k) => [k.iban, k.gewaehlt])).toEqual([
      [GIRO, true],
      [TAGESGELD, true],
      [RUECKLAGE, false],
    ]);
    // Bis zur Wahl ruft die bisherige Zustimmung weiter alles ab
    expect((await zustimmung(alt.connectionId)).accounts.map((a) => a.iban)).toEqual([GIRO, TAGESGELD, PRIVAT]);

    const fertig = await sync.chooseConnectionAccounts(ACTOR, neu.connectionId, [uid(giro)]);
    expect(fertig.message).toContain("Nicht mehr abgerufen: Testbank Tagesgeld …2051.");
    expect((await zustimmung(neu.connectionId)).accounts.map((a) => a.iban)).toEqual([GIRO]);
    // Das Privatkonto gibt die neue Zustimmung nicht frei, es bleibt bei der bisherigen; deren Sitzung gilt weiter
    expect((await zustimmung(alt.connectionId)).accounts.map((a) => a.iban)).toEqual([PRIVAT]);
    expect(beendet(vorher)).toEqual([]);
    // Das Girokonto behält den Abrufstand der bisherigen Zustimmung
    expect((await zustimmung(neu.connectionId)).accounts[0]!.syncedTo).toBe(stand);
  });

  it("wählt ein unter Bank ausgeschlossenes Konto nie vor", async () => {
    const konto = await kontoAnlegen(TAGESGELD, "Fremdes Tagesgeld");
    const { excludeAccount } = await import("./konto-ausschliessen.ts");
    await excludeAccount(ACTOR, konto.id);
    const r = await verbinden([giro, tagesgeld]);
    expect((await wahl.kontenwahlLaden(r.connectionId)).konten.map((k) => [k.iban, k.gewaehlt])).toEqual([
      [GIRO, true],
      [TAGESGELD, false],
    ]);
  });

  it("sperrt ein Konto mit externer Quelle mit Grund; die übrigen lassen sich verbinden", async () => {
    const konto = await kontoAnlegen(GIRO, "Shop-Konto");
    const { addExternalSource } = await import("./externe-quellen.ts");
    await addExternalSource(ACTOR, { accountId: konto.id, provider: "haben-ebay", externalAccountId: "shop-1" });

    const r = await verbinden([giro, tagesgeld, ruecklage]);
    expect(r.wahl).toBe(true);
    const [gesperrt] = (await wahl.kontenwahlLaden(r.connectionId)).konten;
    expect(gesperrt).toMatchObject({ iban: GIRO, gewaehlt: false, gesperrt: expect.stringContaining("Shop-Konto") });
    expect(gesperrt!.gesperrt).toContain("haben-ebay");
    await expect(sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)])).rejects.toThrow(gesperrt!.gesperrt!);
    const fertig = await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(tagesgeld), uid(ruecklage)]);
    expect(fertig.ok).toBe(true);
    expect((await zustimmung(r.connectionId)).accounts.map((a) => a.iban)).toEqual([TAGESGELD, RUECKLAGE]);

    // Bleibt nur ein wählbares Konto, verbindet Haben es gleich und nennt den Grund für das andere
    const zweite = await verbinden([giro, privat], "Zweitbank");
    expect(zweite).toMatchObject({ ok: true, wahl: false });
    expect(zweite.message).toContain(gesperrt!.gesperrt!);
    expect((await zustimmung(zweite.connectionId)).accounts.map((a) => a.iban)).toEqual([PRIVAT]);
  });

  it("ersetzt eine offene Wahl bei einem neuen Versuch an derselben Bank und beendet ihre Sitzung", async () => {
    const erste = await verbinden([giro, tagesgeld]);
    const ersteSitzung = `sess-${api.state.sessions}`;
    const ersteUid = uid(giro);
    const andereBank = await verbinden([ruecklage, privat], "Zweitbank");
    const vorher = api.calls.length;
    const zweite = await verbinden([giro, tagesgeld]);
    expect(beendet(vorher)).toEqual([ersteSitzung]);
    const offen = (await verbindungen.listConnections()).filter((c) => c.status === "wahl").map((c) => c.id);
    expect(offen.sort()).toEqual([zweite.connectionId, andereBank.connectionId].sort());
    await expect(sync.chooseConnectionAccounts(ACTOR, erste.connectionId, [ersteUid])).rejects.toThrow("Verbindung nicht gefunden.");
  });

  it("„Konten wählen“ an einer aktiven Zustimmung: ein abgewähltes Konto ruft sie nicht mehr ab, ein wieder angehaktes setzt nach dem letzten Umsatz fort", async () => {
    const t0 = today();
    api.state.umsaetze = { tagesgeld: [tag(t0, -10)] };
    const r = await verbinden([giro, tagesgeld], "Testbank", tag(t0, -30));
    await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]);

    // Ohne neue Anmeldung: dieselbe Sitzung, dieselben uids
    const vorher = api.calls.length;
    const nurGiro = await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro)]);
    expect(nurGiro.message).toContain("Nicht mehr abgerufen: Testbank Tagesgeld …2051.");
    expect(abgefragt(vorher)).toEqual(["giro"]);
    expect(beendet(vorher)).toEqual([]);
    expect(await zustimmung(r.connectionId)).toMatchObject({ status: "aktiv", kontenwahl: true });

    const wieder = api.calls.length;
    await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]);
    const tagesgeldAbruf = api.calls.slice(wieder).find((c) => c.path.startsWith("/accounts/tagesgeld") && c.path.endsWith("/transactions"))!;
    expect(tagesgeldAbruf.query.get("date_from")).toBe(tag(t0, -9));
    expect(await sql`select count(*)::int as n from bank_transactions`).toEqual([{ n: 1 }]);
  });

  it("nimmt FinTS- und Vivid-Verbindungen nur die gewählten Konten ab", async () => {
    const { encrypt } = await import("../../crypto.ts");
    const ibans: Record<string, string> = { giro: GIRO, tagesgeld: TAGESGELD, ruecklage: RUECKLAGE, privat: PRIVAT };
    const ids: Record<string, string> = {};
    for (const [key, iban] of Object.entries(ibans)) ids[key] = (await kontoAnlegen(iban, key)).id;
    // Bei FinTS ist die uid die IBAN
    const eintrag = (key: string) => ({ uid: ibans[key]!, iban: ibans[key]!, name: key, bankAccountId: ids[key]!, syncedTo: null });
    const [fints] = await actor.withActor(ACTOR, (tx) =>
      tx
        .insert(db.schema.fintsConnections)
        .values({
          bankName: "Testbank",
          bankCode: "12030000",
          url: "https://fints.example",
          login: "max",
          ciphertext: encrypt(Buffer.from("{}")),
          accounts: [eintrag("giro"), eintrag("tagesgeld")],
        })
        .returning(),
    );
    const [vivid] = await actor.withActor(ACTOR, (tx) =>
      tx
        .insert(db.schema.vividConnections)
        .values({ ciphertext: encrypt(Buffer.from("x")), accounts: [eintrag("ruecklage"), eintrag("privat")] })
        .returning(),
    );

    const r = await verbinden([giro, tagesgeld, ruecklage]);
    const fertig = await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(ruecklage)]);
    // Das abgewählte Tagesgeld ruft FinTS weiter ab
    expect(fertig.message).not.toContain("Nicht mehr abgerufen");
    const [f] = await sql`select accounts from fints_connections where id = ${fints!.id}`;
    expect(f!.accounts.map((a: { iban: string }) => a.iban)).toEqual([TAGESGELD]);
    const [v] = await sql`select accounts from vivid_connections where id = ${vivid!.id}`;
    expect(v!.accounts.map((a: { iban: string }) => a.iban)).toEqual([PRIVAT]);
  });

  it("bietet „Konten wählen“ an einer Zustimmung von vor #2168 nicht an und verweist auf „Neu anmelden“", async () => {
    const r = await verbinden([giro, tagesgeld]);
    await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]);
    await sql`update bank_connections set released_accounts = '[]'::jsonb where id = ${r.connectionId}`;
    expect((await zustimmung(r.connectionId)).kontenwahl).toBe(false);
    await expect(sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro)])).rejects.toThrow("erst nach „Neu anmelden“");

    await sql`update bank_connections set status = 'abgelaufen' where id = ${r.connectionId}`;
    await expect(sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro)])).rejects.toThrow("Die Zustimmung gilt nicht mehr.");
  });

  it("nimmt Euro-Konten mit IBAN und bezeichnet sie mit product, details oder name", () => {
    const { konten, fremd, ohneIban } = wahl.freigegebeneKonten([
      { uid: "a", account_id: { iban: "de12 5001 0517 0648 4898 90" }, product: " Girokonto ", details: "x", name: "y", currency: "EUR" },
      { uid: "b", account_id: { iban: TAGESGELD }, identification_hash: "h", details: "Tagesgeld", name: "Max" },
      { uid: "c", account_id: { iban: RUECKLAGE }, currency: "eur" },
      { uid: "d", account_id: {}, name: "Karte", currency: "EUR" },
      { uid: "e", account_id: { iban: GIRO }, name: "USD", currency: "USD" },
    ]);
    expect(konten).toEqual([
      { uid: "a", iban: GIRO, label: "Girokonto" },
      { uid: "b", iban: TAGESGELD, identificationHash: "h", label: "Tagesgeld" },
      { uid: "c", iban: RUECKLAGE, label: "" },
    ]);
    expect(fremd).toEqual(["USD"]);
    expect(ohneIban).toBe(1);
  });

  it("nennt Bank, Bezeichnung und die letzten vier Ziffern, höchstens 100 Zeichen", () => {
    expect(wahl.kontoname("Testbank", { uid: "a", iban: GIRO, label: "Girokonto" })).toBe("Testbank Girokonto …9890");
    expect(wahl.kontoname("Testbank", { uid: "a", iban: GIRO, label: "" })).toBe("Testbank …9890");
    expect(wahl.kontoname("Testbank", { uid: "a", iban: GIRO, label: "x".repeat(200) })).toHaveLength(100);
  });

  it("nimmt ein abgewähltes Konto nur Zustimmungen derselben Bank und Art ab, nicht dem privaten Zugang bei derselben Bank", async () => {
    const { encrypt } = await import("../../crypto.ts");
    const konto = await kontoAnlegen(TAGESGELD, "Tagesgeld privat");
    // Privater Zugang bei derselben Bank ruft das Tagesgeld ab; die neue Zustimmung ist geschäftlich, also eine andere „Bank“
    const [privatZugang] = await actor.withActor(ACTOR, (tx) =>
      tx
        .insert(db.schema.bankConnections)
        .values({
          aspspName: "Testbank",
          aspspCountry: "DE",
          psuType: "personal",
          status: "aktiv",
          ciphertext: encrypt(Buffer.from("sess-privat", "utf8")),
          validUntil: new Date("2099-12-31T00:00:00Z"),
          accounts: [{ uid: "tagesgeld-privat", iban: TAGESGELD, name: "Tagesgeld privat", bankAccountId: konto.id, syncedTo: null }],
        })
        .returning(),
    );
    const vorher = api.calls.length;
    const r = await verbinden([giro, tagesgeld]);
    expect(r.wahl).toBe(true);
    const fertig = await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro)]);
    expect(fertig.message).not.toContain("Nicht mehr abgerufen");
    expect((await verbindungen.listConnections()).find((c) => c.id === privatZugang!.id)?.accounts.map((a) => a.iban)).toEqual([TAGESGELD]);
    expect(beendet(vorher)).toEqual([]);
  });

  it("beendet die Sitzung bei Enable Banking, wenn kein freigegebenes Konto wählbar ist", async () => {
    const konto = await kontoAnlegen(GIRO, "Shop-Konto");
    const { addExternalSource } = await import("./externe-quellen.ts");
    await addExternalSource(ACTOR, { accountId: konto.id, provider: "haben-ebay", externalAccountId: "shop-1" });
    const vorher = api.calls.length;
    await expect(verbinden([giro, karte])).rejects.toThrow("haben-ebay");
    expect(beendet(vorher)).toEqual([`sess-${api.state.sessions}`]);
    expect(abgefragt(vorher)).toEqual([]);
  });

  it("beendet ohne Wahl die Sitzung einer bisherigen Zustimmung, deren einziges Konto die neue übernimmt", async () => {
    const alt = await verbinden([giro]);
    expect(alt.wahl).toBe(false);
    const altSitzung = `sess-${api.state.sessions}`;
    const vorher = api.calls.length;
    const neu = await verbinden([giro, karte]);
    expect(neu).toMatchObject({ ok: true, wahl: false });
    expect((await verbindungen.listConnections()).map((c) => c.id)).toEqual([neu.connectionId]);
    expect(beendet(vorher)).toEqual([altSitzung]);
  });

  it("übernimmt aus einer abgelaufenen offenen Wahl nichts und lässt FinTS das Konto", async () => {
    const { encrypt } = await import("../../crypto.ts");
    const konto = await kontoAnlegen(TAGESGELD, "Tagesgeld");
    const [fints] = await actor.withActor(ACTOR, (tx) =>
      tx
        .insert(db.schema.fintsConnections)
        .values({
          bankName: "Testbank",
          bankCode: "12030000",
          url: "https://fints.example",
          login: "max",
          ciphertext: encrypt(Buffer.from("{}")),
          accounts: [{ uid: TAGESGELD, iban: TAGESGELD, name: "Tagesgeld", bankAccountId: konto.id, syncedTo: null }],
        })
        .returning(),
    );
    // Wahl abgebrochen; Monate später ist die Zustimmung abgelaufen, die Zeile steht noch auf „Wahl offen“
    const r = await verbinden([giro, tagesgeld]);
    await sql`update bank_connections set valid_until = now() - interval '1 day' where id = ${r.connectionId}`;
    // Unter Verbindungen steht sie als abgelaufen, ohne „Konten wählen“
    expect((await verbindungen.listConnections()).find((c) => c.id === r.connectionId)).toMatchObject({ status: "abgelaufen", kontenwahl: false });
    const ergebnis = await sync
      .chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)])
      .catch((e: Error) => ({ ok: false, message: e.message }));
    expect(ergebnis).toEqual({ ok: false, message: "Die Zustimmung ist abgelaufen. Bitte bei der Bank erneuern." });
    const [f] = await sql`select accounts from fints_connections where id = ${fints!.id}`;
    expect(f?.accounts.map((a: { iban: string }) => a.iban)).toEqual([TAGESGELD]);
  });

  it("eine Wahl während eines laufenden Abrufs derselben Zustimmung geht nicht verloren", async () => {
    const { EnableBankingClient } = await import("@haben/import");
    const r = await verbinden([giro, tagesgeld]);
    await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]);
    let angekommen!: () => void;
    const amAbruf = new Promise<void>((resolve) => (angekommen = resolve));
    let freigeben!: () => void;
    const frei = new Promise<void>((resolve) => (freigeben = resolve));
    let bremsen = true;
    const gebremst = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (bremsen && String(input).includes("/transactions")) {
        bremsen = false;
        angekommen();
        await frei;
      }
      return api.fetchFn(input, init);
    }) as typeof fetch;
    zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: gebremst }));
    try {
      // Der Abruf im Hintergrund läuft schon, als die Person das Tagesgeld abwählt
      const laufend = sync.syncConnection(ACTOR, r.connectionId);
      await amAbruf;
      await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro)]);
      freigeben();
      await laufend;
    } finally {
      zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: api.fetchFn }));
    }
    expect((await zustimmung(r.connectionId)).accounts.map((a) => a.iban)).toEqual([GIRO]);
  });

  it("eine abgelaufene offene Wahl, an der jemand noch gewählt hat, ersetzt das neue Verbinden derselben Bank", async () => {
    const alt = await verbinden([giro, tagesgeld]);
    await sql`update bank_connections set valid_until = now() - interval '1 day' where id = ${alt.connectionId}`;
    // Offener Tab: „Übernehmen“ nach dem Ablauf
    await expect(sync.chooseConnectionAccounts(ACTOR, alt.connectionId, [uid(giro)])).rejects.toThrow("abgelaufen");
    // „Neu anmelden“ an der Zeile: dieselbe Bank, dieselbe Art
    const neu = await verbinden([giro, tagesgeld]);
    await sync.chooseConnectionAccounts(ACTOR, neu.connectionId, [uid(giro)]);
    expect((await verbindungen.listConnections()).map((c) => c.id)).toEqual([neu.connectionId]);
  });

  it("behält nach einem abgebrochenen Abruf den Abrufstand der Konten, die vorher durchgingen", async () => {
    const { EnableBankingClient } = await import("@haben/import");
    const r = await verbinden([giro, tagesgeld]);
    await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]);
    const vorgestern = tag(today(), -2);
    await sql`update bank_connections set accounts = (select jsonb_agg(a || jsonb_build_object('syncedTo', ${vorgestern}::text) order by i) from jsonb_array_elements(accounts) with ordinality as e(a, i)) where id = ${r.connectionId}`;
    // Das Girokonto geht durch, beim Tagesgeld ist die Bank gestört: Der Abruf endet im catch
    const gestoert = (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes(`/accounts/${uid(tagesgeld)}/transactions`) ? json({ message: "kaputt" }, 500) : api.fetchFn(input, init)) as typeof fetch;
    zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: gestoert }));
    try {
      expect((await sync.syncConnection(ACTOR, r.connectionId)).error).toContain("Abruf fehlgeschlagen");
    } finally {
      zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: api.fetchFn }));
    }
    expect((await zustimmung(r.connectionId)).accounts.map((a) => [a.iban, a.syncedTo])).toEqual([
      [GIRO, today()],
      [TAGESGELD, vorgestern],
    ]);
  });

  it("nennt ein bereits ausgeschlossenes Konto nicht unter „Nicht mehr abgerufen“", async () => {
    const r = await verbinden([giro, tagesgeld]);
    await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]);
    const { excludeAccount } = await import("./konto-ausschliessen.ts");
    const tg = (await zustimmung(r.connectionId)).accounts.find((a) => a.iban === TAGESGELD)!;
    await excludeAccount(ACTOR, tg.bankAccountId);

    const fertig = await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro)]);
    expect(fertig.message).not.toContain("Nicht mehr abgerufen");
  });

  it("lädt keine Kontenwahl für abgelaufene, beendete oder ältere Zustimmungen ohne freigegebene Konten", async () => {
    const r = await verbinden([giro, tagesgeld]);
    await sql`update bank_connections set valid_until = now() - interval '1 day' where id = ${r.connectionId}`;
    await expect(wahl.kontenwahlLaden(r.connectionId)).rejects.toThrow("Die Zustimmung ist abgelaufen. Bitte bei der Bank erneuern.");

    await sql`update bank_connections set valid_until = '2099-12-31T00:00:00Z', status = 'abgelaufen' where id = ${r.connectionId}`;
    await expect(wahl.kontenwahlLaden(r.connectionId)).rejects.toThrow("Die Zustimmung gilt nicht mehr. Bitte neu anmelden.");

    await sql`update bank_connections set status = 'aktiv', released_accounts = '[]'::jsonb where id = ${r.connectionId}`;
    await expect(wahl.kontenwahlLaden(r.connectionId)).rejects.toThrow("erst nach „Neu anmelden“");
  });

  it("nimmt FinTS bei gleichzeitigem Trennen oder Ersetzen der offenen Wahl keine Konten ab", async () => {
    const { encrypt } = await import("../../crypto.ts");
    const konto = await kontoAnlegen(TAGESGELD, "Tagesgeld");
    const [fints] = await actor.withActor(ACTOR, (tx) =>
      tx
        .insert(db.schema.fintsConnections)
        .values({
          bankName: "Testbank",
          bankCode: "12030000",
          url: "https://fints.example",
          login: "max",
          ciphertext: encrypt(Buffer.from("{}")),
          accounts: [{ uid: TAGESGELD, iban: TAGESGELD, name: "Tagesgeld", bankAccountId: konto.id, syncedTo: null }],
        })
        .returning(),
    );
    const r = await verbinden([giro, tagesgeld]);
    // Eine andere Transaktion (etwa Trennen oder ein neuer Versuch derselben Bank) sperrt und löscht die offene Wahl
    const conn = await sql.reserve();
    try {
      await conn`begin`;
      await conn`select id from bank_connections where id = ${r.connectionId} for update`;
      const lauf = sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]).catch((e: Error) => e);
      // Warten, bis chooseConnectionAccounts auf die gesperrte Zeile wartet (ohne FOR UPDATE erst beim UPDATE → Deadlock mit audit_log)
      for (let i = 0; i < 100; i++) {
        const [{ n } = { n: 0 }] = await conn<{ n: number }[]>`select count(*)::int as n from pg_locks where not granted`;
        if (n > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await conn`delete from bank_connections where id = ${r.connectionId}`;
      await conn`commit`;
      const err = await lauf;
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toBe("Verbindung nicht gefunden.");
    } finally {
      await conn`rollback`.catch(() => undefined);
      conn.release();
    }
    const [f] = await sql`select accounts from fints_connections where id = ${fints!.id}`;
    expect(f?.accounts.map((a: { iban: string }) => a.iban)).toEqual([TAGESGELD]);
  });
});
