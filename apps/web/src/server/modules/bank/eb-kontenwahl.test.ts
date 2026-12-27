import { generateKeyPairSync } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
        aspsps: ["Testbank", "Zweitbank"].map((name) => ({
          name,
          country: url.searchParams.get("country") ?? "DE",
          maximum_consent_validity: 90 * 86400,
          psu_types: ["business", "personal"],
        })),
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

  it("wählt ein stillgelegtes Konto nie vor (#2899)", async () => {
    const konto = await kontoAnlegen(TAGESGELD, "Aufgelöstes Tagesgeld");
    const { closeAccount } = await import("./konto-stilllegen.ts");
    await closeAccount(ACTOR, { id: konto.id, closedOn: "2026-01-31" });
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

  it("nennt ein stillgelegtes Konto nicht unter „Nicht mehr abgerufen“ (#2899)", async () => {
    const r = await verbinden([giro, tagesgeld]);
    await sync.chooseConnectionAccounts(ACTOR, r.connectionId, [uid(giro), uid(tagesgeld)]);
    const { closeAccount } = await import("./konto-stilllegen.ts");
    const tg = (await zustimmung(r.connectionId)).accounts.find((a) => a.iban === TAGESGELD)!;
    await closeAccount(ACTOR, { id: tg.bankAccountId, closedOn: "2026-01-31" });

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

  /**
   * Fehlgeschlagene Freigaben (#3964): Der Grund bleibt sichtbar, bis eine Freigabe bei derselben Bank gelingt; ein neuer
   * Fehlversuch ersetzt den alten. „Neu anmelden“ und „Bank hinzufügen“ laufen beide über startConnection und completeConnection.
   */
  describe("fehlgeschlagene Freigabe (#3964)", () => {
    const ABGELEHNT = "Die Freigabe wurde bei der Bank abgelehnt.";
    const OHNE_KONTO = "Die Bank hat kein Konto mit IBAN freigegeben.";
    type Ziel = Partial<Parameters<typeof sync.startConnection>[1]>;

    /** Startet einen Versuch und gibt sein `state` zurück; ohne Angabe wie „Neu anmelden“ an einer Zeile der Testbank */
    async function starten(ziel: Ziel = {}) {
      await sync.startConnection(ACTOR, { aspspName: "Testbank", country: "DE", psuType: "business", ...ziel });
      return (api.calls.findLast((c) => c.path === "/auth")!.body as { state: string }).state;
    }
    const ablehnen = async (ziel?: Ziel, errorDescription = ABGELEHNT) =>
      sync.completeConnection(ACTOR, { state: await starten(ziel), error: "access_denied", errorDescription });
    async function freigeben(konten: Konto[], ziel?: Ziel) {
      api.state.konten = konten;
      return sync.completeConnection(ACTOR, { state: await starten(ziel), code: "code" });
    }
    const zeilen = async () => (await verbindungen.listConnections()).map((c) => [c.id, c.status, c.lastError]);
    const letzteSitzung = () => `sess-${api.state.sessions}`;

    /** Führt `arbeit` mit einer API aus, deren Anfragen erst durch `vorher` laufen; eine Antwort von dort ersetzt die der API */
    async function mitApi(vorher: (pfad: string, method: string) => Promise<Response | undefined>, arbeit: () => Promise<void>) {
      const { EnableBankingClient } = await import("@haben/import");
      const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const antwort = await vorher(new URL(String(input)).pathname, init?.method ?? "GET");
        return antwort ?? api.fetchFn(input, init);
      }) as typeof fetch;
      zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: fetchFn }));
      try {
        await arbeit();
      } finally {
        zugang.setEnableBankingClientFactory((o) => new EnableBankingClient({ ...o, fetch: api.fetchFn }));
      }
    }

    /** Eine Verbindung, die über die Oberfläche so nicht oder nur umständlich entsteht */
    async function verbindungAnlegen(werte: Partial<typeof db.schema.bankConnections.$inferInsert>) {
      const [zeile] = await actor.withActor(ACTOR, (tx) =>
        tx
          .insert(db.schema.bankConnections)
          .values({ aspspName: "Testbank", aspspCountry: "DE", psuType: "business", status: "fehler", lastError: "alt", ...werte })
          .returning(),
      );
      return zeile!.id;
    }

    it.each([
      { weg: "„Neu anmelden“", ziel: {}, konten: [giro], status: "aktiv" },
      { weg: "„Neu anmelden“ mit Wahl unter mehreren Konten", ziel: {}, konten: [giro, tagesgeld], status: "wahl" },
      { weg: "„Bank hinzufügen“", ziel: { fetchFrom: tag(today(), -30) }, konten: [giro], status: "aktiv" },
      { weg: "„Bank hinzufügen“ mit Wahl unter mehreren Konten", ziel: { fetchFrom: tag(today(), -30) }, konten: [giro, tagesgeld], status: "wahl" },
    ])("verschwindet mit der nächsten gelungenen Freigabe über $weg", async ({ ziel, konten, status }) => {
      const alt = await ablehnen();
      expect(await zeilen()).toEqual([[alt.connectionId, "fehler", ABGELEHNT]]);
      const neu = await freigeben(konten, ziel);
      expect(neu.ok).toBe(true);
      expect(await zeilen()).toEqual([[neu.connectionId, status, null]]);
    });

    it("bleibt mit dem Grund stehen, solange keine Freigabe gelingt, auch wenn ein neuer Versuch läuft oder verfällt", async () => {
      const { connectionId } = await ablehnen();
      const nurDieAlte = [[connectionId, "fehler", ABGELEHNT]];
      const state = await starten();
      expect(await zeilen()).toEqual(nurDieAlte);
      await sql`update bank_connections set created_at = now() - interval '2 hours' where state = ${state}`;
      await expect(sync.completeConnection(ACTOR, { state, code: "code" })).rejects.toThrow("Unbekannte, abgelaufene");
      expect(await zeilen()).toEqual(nurDieAlte);
    });

    it("steht nach mehreren Fehlversuchen nur einmal da, mit dem letzten Grund, und nach der gelungenen Freigabe gar nicht mehr", async () => {
      await ablehnen();
      await ablehnen({}, "Zeit abgelaufen.");
      const dritte = await freigeben([karte]);
      expect(await zeilen()).toEqual([[dritte.connectionId, "fehler", OHNE_KONTO]]);
      let vierte: { connectionId: string } | undefined;
      await mitApi(
        async (pfad) => (pfad === "/sessions" ? json({ message: "Code ungültig" }, 422) : undefined),
        async () => {
          vierte = await freigeben([giro]);
        },
      );
      expect(await zeilen()).toEqual([[vierte!.connectionId, "fehler", expect.stringContaining("Code ungültig")]]);
      const neu = await freigeben([giro]);
      expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null]]);
    });

    it("räumt auch mehrere Fehlversuche aus der Zeit vor #3964 auf", async () => {
      for (const lastError of ["eins", "zwei", "drei"]) await verbindungAnlegen({ lastError });
      const neu = await freigeben([giro]);
      expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null]]);
    });

    it("steht nach abgelehntem „Neu anmelden“ neben der bisherigen Verbindung mit Konto, die unberührt bleibt, bis das Erneuern gelingt", async () => {
      const bisher = await freigeben([giro]);
      const abgelehnt = await ablehnen();
      const nochmal = await ablehnen({}, "Zeit abgelaufen.");
      expect(await zeilen()).toEqual([
        [nochmal.connectionId, "fehler", "Zeit abgelaufen."],
        [bisher.connectionId, "aktiv", null],
      ]);
      expect((await zustimmung(bisher.connectionId)).accounts.map((a) => a.iban)).toEqual([GIRO]);
      expect(abgelehnt.connectionId).not.toBe(nochmal.connectionId);
      const neu = await freigeben([giro]);
      expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null]]);
    });

    it("lässt eine offene Wahl bei derselben Bank stehen, ihre Sitzung gilt weiter", async () => {
      const offen = await freigeben([giro, tagesgeld]);
      const ab = api.calls.length;
      const abgelehnt = await ablehnen();
      expect(await zeilen()).toEqual([
        [abgelehnt.connectionId, "fehler", ABGELEHNT],
        [offen.connectionId, "wahl", null],
      ]);
      expect(beendet(ab)).toEqual([]);
    });

    it("lässt andere Banken, Länder und Kontoarten, Verbindungen mit Konto sowie FinTS und Vivid unberührt", async () => {
      const { encrypt } = await import("../../crypto.ts");
      const konto = await kontoAnlegen(PRIVAT, "Privatkonto");
      const accounts = [{ uid: "p", iban: PRIVAT, name: "Privatkonto", bankAccountId: konto.id, syncedTo: "2026-01-02" }];
      await ablehnen({ aspspName: "Zweitbank" });
      await ablehnen({ country: "AT" });
      await ablehnen({ psuType: "personal" });
      await verbindungAnlegen({ accounts, ciphertext: encrypt(Buffer.from("sess-mit-konto", "utf8")) });
      await actor.withActor(ACTOR, async (tx) => {
        const zugangsdaten = { ciphertext: encrypt(Buffer.from("{}")), status: "fehler" as const, lastError: "PIN falsch" };
        await tx
          .insert(db.schema.fintsConnections)
          .values({ ...zugangsdaten, bankName: "Testbank", bankCode: "12030000", url: "https://fints.example", login: "max" });
        await tx.insert(db.schema.vividConnections).values(zugangsdaten);
      });
      const stand = async () => ({
        eb: [...(await sql`select * from bank_connections order by id`)],
        fints: [...(await sql`select * from fints_connections`)],
        vivid: [...(await sql`select * from vivid_connections`)],
      });
      const vorher = await stand();
      expect([vorher.eb.length, vorher.fints.length, vorher.vivid.length]).toEqual([4, 1, 1]);
      const ab = api.calls.length;

      const fehlversuch = await ablehnen();
      expect(await zeilen()).toHaveLength(5);
      const neu = await freigeben([giro]);
      const nachher = await stand();
      expect({ ...nachher, eb: nachher.eb.filter((c) => c.id !== neu.connectionId) }).toEqual(vorher);
      expect(nachher.eb.map((c) => c.id)).not.toContain(fehlversuch.connectionId);
      expect(beendet(ab)).toEqual([]);
    });

    it("verwirft beim neuen Versuch einen wartenden auch bei einer anderen Bank", async () => {
      await starten({ aspspName: "Zweitbank" });
      await starten();
      expect((await sql`select aspsp_name from bank_connections`).map((c) => c.aspsp_name)).toEqual(["Testbank"]);
    });

    it("lässt Verbindungen mit anderem Status unberührt, auch ohne Konto", async () => {
      for (const status of ["aktiv", "abgelaufen", "widerrufen"] as const) await verbindungAnlegen({ status });
      const andere = await zeilen();
      await ablehnen();
      const neu = await freigeben([giro]);
      expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null], ...andere]);
    });

    it("lässt Banken mit ähnlichem Namen unberührt", async () => {
      for (const aspspName of ["testbank", "Testbank ", "Testbank Nord"]) await verbindungAnlegen({ aspspName });
      const aehnliche = await zeilen();
      await ablehnen();
      const neu = await freigeben([giro]);
      expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null], ...aehnliche]);
    });

    it("beendet die Sitzung eines ersetzten Fehlversuchs genau einmal bei Enable Banking, nach Fehlschlag und nach Erfolg; ohne Sitzung fragt Haben nicht", async () => {
      await ablehnen();
      let ab = api.calls.length;
      await freigeben([karte]);
      const erste = letzteSitzung();
      expect(beendet(ab)).toEqual([]);

      ab = api.calls.length;
      await freigeben([karte]);
      const zweite = letzteSitzung();
      expect(beendet(ab)).toEqual([erste]);

      ab = api.calls.length;
      const neu = await freigeben([giro]);
      expect(beendet(ab)).toEqual([zweite]);
      expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null]]);
    });

    it("beendet die Sitzungen aller ersetzten Fehlversuche, auch wenn Enable Banking die erste ablehnt", async () => {
      const { encrypt } = await import("../../crypto.ts");
      const alte = ["alt-1", "alt-2", "alt-3"];
      for (const sitzung of alte) await verbindungAnlegen({ ciphertext: encrypt(Buffer.from(sitzung, "utf8")) });
      const beendete: string[] = [];
      await mitApi(
        async (pfad, method) => {
          if (method !== "DELETE") return undefined;
          return beendete.push(pfad.split("/").pop()!) === 1 ? json({ message: "gestört" }, 500) : undefined;
        },
        async () => {
          expect(await freigeben([giro])).toMatchObject({ ok: true });
        },
      );
      expect(beendete.sort()).toEqual(alte);
    });

    it("verbindet auch, wenn Enable Banking das Beenden der alten Sitzung ablehnt, wie beim Trennen", async () => {
      await freigeben([karte]);
      let versuche = 0;
      await mitApi(
        async (_, method) => {
          if (method !== "DELETE") return undefined;
          versuche++;
          return json({ message: "gestört" }, 500);
        },
        async () => {
          const neu = await freigeben([giro]);
          expect(neu).toMatchObject({ ok: true, message: expect.stringContaining("Testbank verbunden") });
          expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null]]);
        },
      );
      expect(versuche).toBe(1);
    });

    it("verbindet auch, wenn die Sitzung des Fehlversuchs mit einem früheren HABEN_ENCRYPTION_KEY verschlüsselt ist", async () => {
      await verbindungAnlegen({ ciphertext: Buffer.alloc(60, 1) });
      const ab = api.calls.length;
      const neu = await freigeben([giro]);
      expect(await zeilen()).toEqual([[neu.connectionId, "aktiv", null]]);
      expect(beendet(ab)).toEqual([]);
    });

    it("bleibt stehen, wenn die Bank nur ein Konto freigibt, das schon eine externe Quelle hat", async () => {
      const { connectionId } = await ablehnen();
      const konto = await kontoAnlegen(GIRO, "Shop-Konto");
      const { addExternalSource } = await import("./externe-quellen.ts");
      await addExternalSource(ACTOR, { accountId: konto.id, provider: "haben-ebay", externalAccountId: "shop-1" });
      await expect(freigeben([giro])).rejects.toThrow("haben-ebay");
      expect(await zeilen()).toEqual([[connectionId, "fehler", ABGELEHNT]]);
    });

    it("bleibt stehen, wenn das Speichern der neuen Verbindung scheitert", async () => {
      const { connectionId } = await freigeben([karte]);
      const konto = await kontoAnlegen(GIRO, "Shop-Konto");
      const { addExternalSource } = await import("./externe-quellen.ts");
      const { sperrtest } = await import("../../testdaten/test-banksperren.ts");
      const state = await starten();
      api.state.konten = [giro];
      const ab = api.calls.length;
      // Die externe Quelle kommt dazu, nachdem Haben die Konten geprüft hat und bevor es speichert
      const ergebnisse = await sperrtest(sql).gleichzeitig(
        (halter) => halter`select id from bank_connections where id = ${connectionId} for update`,
        () => sync.completeConnection(ACTOR, { state, code: "code" }),
        () => addExternalSource(ACTOR, { accountId: konto.id, provider: "haben-ebay", externalAccountId: "shop-1" }),
        { zweiterWartet: false },
      );
      expect(ergebnisse).toEqual([expect.stringContaining("haben-ebay")]);
      expect(await zeilen()).toEqual([[connectionId, "fehler", OHNE_KONTO]]);
      // Nur die neue Sitzung endet, die der stehen gebliebenen Zeile nicht (#4117)
      expect(beendet(ab)).toEqual([`sess-${api.state.sessions}`]);
    });

    it("bleibt samt Sitzung stehen, wenn das Speichern des neuen Fehlversuchs scheitert", async () => {
      const { connectionId } = await freigeben([karte]);
      const state = await starten();
      const ab = api.calls.length;
      await sql`alter table bank_connections add constraint nicht_speicherbar check (last_error <> 'nicht speicherbar')`;
      try {
        await expect(sync.completeConnection(ACTOR, { state, error: "access_denied", errorDescription: "nicht speicherbar" })).rejects.toThrow();
      } finally {
        await sql`alter table bank_connections drop constraint nicht_speicherbar`;
      }
      expect(await zeilen()).toEqual([[connectionId, "fehler", OHNE_KONTO]]);
      expect(beendet(ab)).toEqual([]);
    });

    it("weicht dem neuen Fehlversuch in einem Schritt: Solange er speichert, steht nur der alte da", async () => {
      const { sperrtest } = await import("../../testdaten/test-banksperren.ts");
      const alt = await ablehnen();
      const state = await starten();
      let waehrenddessen: unknown;
      let neu: { connectionId: string } | undefined;
      const ergebnisse = await sperrtest(sql).gleichzeitig(
        (halter) => halter`select id from bank_connections where id = ${alt.connectionId} for update`,
        async () => {
          neu = await sync.completeConnection(ACTOR, { state, error: "access_denied", errorDescription: "Zeit abgelaufen." });
        },
        async () => {
          waehrenddessen = await zeilen();
        },
        { zweiterWartet: false },
      );
      expect(ergebnisse).toEqual([]);
      expect(waehrenddessen).toEqual([[alt.connectionId, "fehler", ABGELEHNT]]);
      expect(await zeilen()).toEqual([[neu!.connectionId, "fehler", "Zeit abgelaufen."]]);
    });

    it("bleibt stehen, wenn ein neuer Versuch den laufenden vor dessen Abschluss verworfen hat", async () => {
      const { connectionId } = await ablehnen();
      const state = await starten();
      api.state.konten = [giro, tagesgeld];
      await mitApi(
        async (pfad) => {
          // Während Haben den Code einlöst, startet jemand in einem anderen Tab neu; verworfen wird erst, was älter als eine Stunde ist (#4117)
          if (pfad === "/sessions") {
            await sql`update bank_connections set created_at = now() - interval '61 minutes' where status = 'wartet'`;
            await starten();
          }
          return undefined;
        },
        async () => {
          await sync.completeConnection(ACTOR, { state, code: "code" }).catch(() => undefined);
        },
      );
      expect(await zeilen()).toEqual([[connectionId, "fehler", ABGELEHNT]]);
    });

    /** Zwei Versuche speichern gleichzeitig; `erste` und `zweite` sind die Konten, die die Bank dem ersten und dem zweiten freigibt */
    async function gleichzeitigZurueck(erste: Konto[], zweite: Konto[]) {
      const { sperrtest } = await import("../../testdaten/test-banksperren.ts");
      const states = ["gleichzeitig-1", "gleichzeitig-2"];
      const ids: string[] = [];
      for (const state of states) ids.push(await verbindungAnlegen({ status: "wartet", lastError: null, state }));
      const { protokoll, gleichzeitig } = sperrtest(sql);
      const bereit: (() => void)[] = [];
      const laeufe: Promise<unknown>[] = [];
      await mitApi(
        async (pfad) => {
          // Bis hier hat jeder Versuch nur sein `state` verbraucht; weiter geht es, wenn das Protokoll gesperrt ist
          if (pfad === "/sessions") await new Promise<void>((resolve) => bereit.push(resolve));
          return undefined;
        },
        async () => {
          for (const [i, state] of states.entries()) {
            laeufe.push(sync.completeConnection(ACTOR, { state, code: "code" }));
            await vi.waitFor(() => expect(bereit).toHaveLength(i + 1));
          }
          const weiter = (i: number, konten: Konto[]) => () => {
            api.state.konten = konten;
            bereit[i]!();
            return laeufe[i]!;
          };
          expect(await gleichzeitig(protokoll, weiter(0, erste), weiter(1, zweite))).toEqual([]);
        },
      );
      return ids;
    }

    it("steht auch nach zwei gleichzeitig gescheiterten Versuchen nur einmal da, und die Sitzung des anderen ist beendet", async () => {
      await ablehnen();
      const ab = api.calls.length;
      const ids = await gleichzeitigZurueck([karte], [karte]);
      const rest = await zeilen();
      expect(rest).toEqual([[expect.any(String), "fehler", OHNE_KONTO]]);
      expect(ids).toContain(rest[0]![0]);
      expect(beendet(ab)).toHaveLength(1);
    });

    it("verklemmt sich nicht mit einem neuen Versuch, der die wartenden verwirft, während einer von ihnen zurückkommt", async () => {
      const { sperrtest } = await import("../../testdaten/test-banksperren.ts");
      // Die Zeilen liegen umgekehrt zu ihrer id: Wer sie sperrt, wie sie liegen, kommt von der anderen Seite. Ohne das Aufräumen
      // davor nähme Postgres Lücken früherer Fälle, in beliebiger Reihenfolge
      await sql`vacuum full bank_connections`;
      const [zuletzt, mitte, zuerst] = ["3", "2", "1"].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
      for (const id of [zuletzt, mitte, zuerst]) await verbindungAnlegen({ id, status: "wartet", lastError: null, state: `wartet-${id}` });
      const ergebnisse = await sperrtest(sql).gleichzeitig(
        (halter) => halter`select id from bank_connections where id = ${mitte!} for update`,
        () => sync.completeConnection(ACTOR, { state: `wartet-${zuerst}`, error: "access_denied", errorDescription: ABGELEHNT }),
        () => starten(),
      );
      expect(ergebnisse).toEqual([]);
      expect(await zeilen()).toEqual([[zuerst, "fehler", ABGELEHNT]]);
      // Es wartet nur noch der neue Versuch
      const wartend = await sql`select id from bank_connections where status = 'wartet'`;
      expect(wartend).toHaveLength(1);
      expect([zuletzt, mitte]).not.toContain(wartend[0]!.id);
    });

    it("verklemmt sich nicht mit einem neuen Versuch, wenn währenddessen ein weiterer dazukommt und gleich scheitert", async () => {
      const { sperrtest } = await import("../../testdaten/test-banksperren.ts");
      const [spaeter, wartet] = ["1", "2"].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
      await verbindungAnlegen({ id: wartet, status: "wartet", lastError: null, state: "wartet" });
      const ergebnisse = await sperrtest(sql).gleichzeitig(
        (halter) => halter`select id from bank_connections where id = ${wartet!} for update`,
        () => starten(),
        async () => {
          // Diese Zeile sieht der neue Versuch beim Sperren noch nicht; löschte er danach alle wartenden, träfe er auf sie
          await verbindungAnlegen({ id: spaeter, status: "wartet", lastError: null, state: "spaeter" });
          await sync.completeConnection(ACTOR, { state: "spaeter", error: "access_denied", errorDescription: ABGELEHNT });
        },
      );
      expect(ergebnisse).toEqual([]);
      expect(await zeilen()).toEqual([[spaeter, "fehler", ABGELEHNT]]);
      // Es wartet nur noch der neue Versuch
      const wartend = await sql`select id from bank_connections where status = 'wartet'`;
      expect(wartend).toHaveLength(1);
      expect(wartend[0]!.id).not.toBe(wartet);
    });

    it("hinterlässt nach zwei gleichzeitig gelungenen Versuchen nur eine Verbindung", async () => {
      await ablehnen();
      const ab = api.calls.length;
      await gleichzeitigZurueck([giro, tagesgeld], [giro, tagesgeld]);
      expect(await zeilen()).toEqual([[expect.any(String), "wahl", null]]);
      expect(beendet(ab)).toHaveLength(1);
    });

    it("verschwindet, wenn der gleichzeitige andere Versuch gelingt", async () => {
      await ablehnen();
      const [, gelungen] = await gleichzeitigZurueck([karte], [giro]);
      expect(await zeilen()).toEqual([[gelungen, "aktiv", null]]);
    });
  });
});
