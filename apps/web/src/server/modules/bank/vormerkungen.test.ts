import type { EbTransaction, EnableBankingClient, VividClient } from "@haben/import";
import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bankkontoStand } from "../../../lib/kontenkarten.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const ACTOR = "test-user";
const HEUTE = "2026-10-20";
const IBAN_A = "DE12500105170648489890";
const IBAN_B = "DE02120300000000202051";
const IBAN_FREMD = "DE89370400440532013000";

const umsatz = (ref: string | null, tag: string | null, amount: string, status: string, name = "Telefon Beispiel GmbH"): EbTransaction => ({
  entry_reference: ref,
  status,
  transaction_amount: { currency: "EUR", amount: amount.replace("-", "") },
  credit_debit_indicator: amount.startsWith("-") ? "DBIT" : "CRDT",
  booking_date: status === "PDNG" ? null : tag,
  value_date: tag,
  creditor: { name },
  debtor: { name },
  remittance_information: [`Zahlung ${name}`],
});

describe.skipIf(!testDatabaseUrl)("Vorgemerkte Umsätze (#1394, Postgres)", () => {
  let bank: typeof import("./index.ts");
  let sql: postgres.Sql;
  let kontoA = "";
  let kontoB = "";
  let verbindung = "";
  /** Was die Bank je Konto liefert; eine Funktion läuft während des Abrufs */
  const api = { umsaetze: {} as Record<string, EbTransaction[] | (() => Promise<EbTransaction[]>)> };

  const ebClient = () =>
    ({
      transactions: async (uid: string) => {
        const antwort = api.umsaetze[uid] ?? [];
        return typeof antwort === "function" ? antwort() : antwort;
      },
      balances: async () => [{ balance_amount: { currency: "EUR", amount: "1500.00" }, balance_type: "CLBD", reference_date: HEUTE }],
      deleteSession: async () => undefined,
    }) as unknown as EnableBankingClient;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${HEUTE}T10:00:00Z`), shouldAdvanceTime: true });
    sql = await setupTestDb();
    Object.assign(process.env, { ENABLE_BANKING_APP_ID: "app-1", ENABLE_BANKING_KEY: "unbenutzt" });
    bank = await import("./index.ts");
    bank.setEnableBankingClientFactory(ebClient);
  }, 60_000);

  afterAll(async () => {
    vi.useRealTimers();
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate bank_pending_transactions, import_sources, bank_connections, vivid_connections, fints_connections, bank_transactions, bank_imports, bank_accounts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    kontoA = (await bank.createAccount(ACTOR, { name: "Geschäftskonto", iban: IBAN_A, purpose: "geschaeft" })).id;
    kontoB = (await bank.createAccount(ACTOR, { name: "Rücklagen", iban: IBAN_B, purpose: "geschaeft" })).id;
    const { encrypt } = await import("../../crypto.ts");
    // Konto A läuft über den Importvertrag, Konto B ohne Kennung der Bank über den bisherigen Weg
    const accounts = [
      { uid: "a", iban: IBAN_A, name: "Geschäftskonto", bankAccountId: kontoA, syncedTo: null, identificationHash: "hash-a" },
      { uid: "b", iban: IBAN_B, name: "Rücklagen", bankAccountId: kontoB, syncedTo: null, identificationHash: null },
    ];
    const [row] = await sql`insert into bank_connections (aspsp_name, aspsp_country, psu_type, status, ciphertext, accounts, valid_until)
      values ('Testbank', 'DE', 'business', 'aktiv', ${encrypt(Buffer.from("sitzung"))}, ${JSON.stringify(accounts)}::jsonb, '2026-12-31') returning id`;
    verbindung = row!.id;
    api.umsaetze = {};
  });

  const abrufen = () => bank.syncConnection(ACTOR, verbindung, HEUTE);
  const liste = async (
    suche: Partial<Exclude<Parameters<typeof bank.listVormerkungen>[2], string>> = {},
    filter: "offen" | "alle" | "zugeordnet" | "vorschlag" = "offen",
  ) => (await bank.listVormerkungen([kontoA, kontoB], filter, { text: "", ...suche })).map((v) => [v.bookingDate, v.amount, v.counterpartyName]);
  const gebucht = async () => (await sql`select amount::int as betrag from bank_transactions order by amount`).map((r) => r.betrag);
  const stand = async () => (await bank.listVormerkungen([kontoA], "offen", ""))[0]!.stand;
  /** Konto B, allein in der Verbindung und bis zum 19.10. von Hand geführt: Ein Abruf nur mit älteren Buchungen schreibt keine Importzeile */
  const nurKontoVonHand = async () => {
    const [{ accounts }] = (await sql`select accounts from bank_connections`) as unknown as [{ accounts: unknown[] }];
    const nur = (konten: unknown[]) => sql`update bank_connections set accounts = ${JSON.stringify(konten)}::jsonb`;
    await nur(accounts.slice(0, 1));
    const eintrag = { id: crypto.randomUUID(), bankAccountId: kontoB, bookingDate: "2026-10-19", amount: -700, counterpartyName: "Laden", purpose: "Hand" };
    await bank.umsatzEintragen(ACTOR, eintrag);
    await nur(accounts.slice(1));
    return [umsatz("x", "2026-10-18", "-2.00", "BOOK"), umsatz("r1", "2026-10-20", "-49.99", "PDNG")];
  };
  const protokoll = async () =>
    (await sql`select action, count(*)::int as n from audit_log where table_name = 'bank_pending_transactions' group by action order by action`).map((r) => [
      r.action,
      r.n,
    ]);

  it("zeigt sie nach dem Abruf mit dessen Zeit und ersetzt sie durch genau einen gebuchten Umsatz", async () => {
    api.umsaetze = { a: [umsatz("r1", "2026-10-19", "-49.99", "PDNG")], b: [umsatz(null, null, "-8.00", "PDNG", "Kaffee Beispiel")] };
    expect((await abrufen()).error).toBeNull();
    expect(await liste()).toEqual([
      // Ohne Tag der Bank zuerst: gerade erst vorgemerkt
      [null, -800, "Kaffee Beispiel"],
      ["2026-10-19", -4999, "Telefon Beispiel GmbH"],
    ]);
    const [erste] = await bank.listVormerkungen([kontoA], "offen", "");
    const [abruf] = await sql`select created_at from bank_imports where bank_account_id = ${kontoA}`;
    expect(erste).toMatchObject({ bankAccountId: kontoA, purpose: "Zahlung Telefon Beispiel GmbH", stand: new Date(abruf!.created_at).toISOString() });

    api.umsaetze = { a: [umsatz("r1", "2026-10-20", "-49.99", "BOOK")], b: [umsatz("r2", "2026-10-20", "-8.10", "BOOK", "Kaffee Beispiel")] };
    expect((await abrufen()).added).toBe(2);
    expect(await liste()).toEqual([]);
    expect(await gebucht()).toEqual([-4999, -810]);
  });

  it("schreibt Unverändertes nicht neu, zählt gleiche Zahlungen einzeln und hält jede Änderung im Änderungsprotokoll fest", async () => {
    const kaffee = umsatz(null, "2026-10-19", "-3.00", "PDNG", "Kaffee Beispiel");
    api.umsaetze = { a: [kaffee, kaffee, umsatz("r1", "2026-10-18", "-20.00", "PDNG")] };
    await abrufen();
    const ids = async () => (await sql`select id from bank_pending_transactions order by id`).map((r) => r.id);
    const vorher = await ids();
    const stand = await protokoll();
    const zeit = async () => (await bank.listVormerkungen([kontoA], "offen", "")).map((v) => Date.parse(v.stand));
    const [ersterAbruf] = await zeit();
    await abrufen();
    // Die Zeile bleibt, ihr Stand ist der des neuen Abrufs
    for (const neuerStand of await zeit()) expect(neuerStand).toBeGreaterThan(ersterAbruf!);
    expect(await ids()).toEqual(vorher);
    expect(await protokoll()).toEqual(stand);

    // Eine der beiden Zahlungen ist weg, die andere Vormerkung hat jetzt einen anderen Betrag (Tankstelle, Hotel)
    api.umsaetze = { a: [kaffee, umsatz("r1", "2026-10-18", "-17.50", "PDNG")] };
    await abrufen();
    expect(await liste()).toEqual([
      ["2026-10-19", -300, "Kaffee Beispiel"],
      ["2026-10-18", -1750, "Telefon Beispiel GmbH"],
    ]);
    const plus = Object.fromEntries((await protokoll()).map(([art, n]) => [art, n - (stand.find(([a]) => a === art)?.[1] ?? 0)]));
    expect(plus).toEqual({ DELETE: 2, INSERT: 1 });
  });

  it("behält den letzten Stand, wenn der Abruf scheitert oder ein Konflikt das Konto anhält", async () => {
    api.umsaetze = { a: [umsatz("r1", "2026-10-19", "-49.99", "PDNG"), umsatz("r2", "2026-10-18", "-5.00", "BOOK")] };
    await abrufen();
    const abgerufenAm = await stand();
    api.umsaetze = {
      a: async () => {
        throw new Error("Bank nicht erreichbar");
      },
    };
    expect((await abrufen()).error).toContain("Bank nicht erreichbar");
    expect(await liste()).toHaveLength(1);
    // Dieselbe Kennung mit anderem Betrag: Konflikt, gespeichert wird nichts
    api.umsaetze = { a: [umsatz("r2", "2026-10-18", "-6.00", "BOOK")] };
    expect((await abrufen()).konflikt).toBe(true);
    expect(await liste()).toHaveLength(1);
    expect(await stand()).toBe(abgerufenAm);
  });

  it("nennt als Stand den Abruf, nicht den Import einer Datei danach", async () => {
    api.umsaetze = { a: [umsatz("r1", "2026-10-19", "-49.99", "PDNG")] };
    await abrufen();
    const abgerufenAm = await stand();
    await sql`insert into bank_imports (bank_account_id, format, filename, sha256, added, skipped)
      values (${kontoA}, 'camt', 'auszug.xml', ${"0".repeat(64)}, 1, 0)`;
    expect(await stand()).toBe(abgerufenAm);
  });

  it("speichert die gebuchten Umsätze auch, wenn eine Vormerkung daneben unbrauchbar ist", async () => {
    // Konto B: Der Importvertrag von Konto A lehnt eine Lieferung mit einem unmöglichen Tag selbst ab
    const krumm = { ...umsatz(null, "2026-02-31", "-1.00", "PDNG", "Krumm\u0000 GmbH"), remittance_information: ["Zahl\u0000ung"] };
    api.umsaetze = { b: [krumm, umsatz("r1", "2026-10-19", "-49.99", "BOOK")] };
    expect(await abrufen()).toMatchObject({ error: null, added: 1 });
    expect(await liste()).toEqual([[null, -100, "Krumm GmbH"]]);
  });

  it("speichert je Konto höchstens so viele, wie die Liste an gebuchten zeigt", async () => {
    api.umsaetze = { a: Array.from({ length: 501 }, (_, i) => umsatz(null, "2026-10-19", `-${i + 1}.00`, "PDNG")) };
    await abrufen();
    expect(await liste()).toHaveLength(500);
  });

  it("hält Gegenseite, IBAN und Zweck beim Anlegen, Ändern und Löschen aus dem Änderungsprotokoll heraus", async () => {
    api.umsaetze = { a: [{ ...umsatz("r1", "2026-10-19", "-49.99", "PDNG", "Hotel Beispiel"), creditor_account: { iban: IBAN_FREMD } }] };
    await abrufen();
    const [zeile] = await sql`select id, pending_counterparty_name, pending_counterparty_iban, pending_purpose from bank_pending_transactions`;
    expect(zeile).toMatchObject({
      pending_counterparty_name: "Hotel Beispiel",
      pending_counterparty_iban: IBAN_FREMD,
      pending_purpose: "Zahlung Hotel Beispiel",
    });
    await sql`update bank_pending_transactions set pending_counterparty_name = 'Hotel Muster', amount = -5000`;
    api.umsaetze = {};
    await abrufen();
    const eintraege = await sql`select action, old_value as alt, new_value as neu from audit_log where row_id = ${zeile!.id} order by seq`;
    expect(eintraege.map((e) => e.action)).toEqual(["INSERT", "UPDATE", "DELETE"]);
    const felder = ["id", "amount", "created_at", "booking_date", "bank_account_id"].sort();
    for (const wert of eintraege.flatMap((e) => [e.alt, e.neu]).filter(Boolean)) expect(Object.keys(wert).sort()).toEqual(felder);
  });

  it("findet sie über Suche, Zeitraum und Richtung, aber nie unter „Zugeordnet“, „Vorschlag“ und den Filtern für gebuchte Umsätze", async () => {
    api.umsaetze = {
      a: [
        umsatz("r1", "2026-10-19", "-49.99", "PDNG"),
        umsatz("r2", "2026-10-12", "120.00", "PDNG", "Muster GmbH"),
        umsatz("r3", null, "-3.00", "PDNG", "Kaffee"),
      ],
    };
    await abrufen();
    const betraege = async (...args: Parameters<typeof liste>) => (await liste(...args)).map(([, betrag]) => betrag);
    expect(await betraege({}, "alle")).toEqual([-300, -4999, 12000]);
    for (const text of ["muster", "120,00", "12.10.2026", "120"]) expect(await betraege({ text }), text).toEqual([12000]);
    expect(await betraege({ von: "2026-10-15" })).toEqual([-4999]);
    expect(await betraege({ bis: "2026-10-15" })).toEqual([12000]);
    expect(await betraege({ richtung: "zugang" })).toEqual([12000]);
    expect(await betraege({ richtung: "abgang" })).toEqual([-300, -4999]);
    expect(await betraege({}, "zugeordnet")).toEqual([]);
    expect(await betraege({}, "vorschlag")).toEqual([]);
    expect(await betraege({ dublette: true })).toEqual([]);
    expect(await betraege({ ohneAuszug: true })).toEqual([]);
    expect(await bank.listVormerkungen([kontoB], "alle", "")).toEqual([]);
  });

  it("zählt sie weder im Kontostand noch als offenen Umsatz, Vorschlag oder im Export", async () => {
    api.umsaetze = { a: [{ ...umsatz("r1", "2026-10-19", "-49.99", "PDNG", "Nur Vorgemerkt GmbH"), creditor_account: { iban: IBAN_FREMD } }] };
    await abrufen();
    const konten = await bank.listAccounts();
    const konto = konten.find((k) => k.id === kontoA)!;
    expect(konto.openCount).toBe(0);
    expect(bankkontoStand(konto)).toBe(150000);
    const { umsatzauswahl } = await import("./umsatzauswahl.ts");
    for (const filter of ["offen", "alle", "vorschlag"] as const)
      expect(await umsatzauswahl(konten, filter, "", { feld: "datum", richtung: "ab" })).toEqual([]);

    const { exportYear } = await import("../archiv/export.ts");
    const teile: Uint8Array[] = [];
    for await (const teil of exportYear(2026, new Date())) teile.push(teil);
    const mitName = Object.entries(unzipSync(Buffer.concat(teile))).flatMap(([name, inhalt]) =>
      ["Nur Vorgemerkt GmbH", IBAN_FREMD].some((text) => Buffer.from(inhalt).toString("utf8").includes(text)) ? [name.split("/").at(-1)] : [],
    );
    expect(mitName).toEqual([]);
  });

  it("schreibt keine mehr, wenn das Trennen noch läuft und der Abruf sonst nichts zu speichern hat", async () => {
    const antwort = await nurKontoVonHand();
    let getrennt: Promise<unknown> = Promise.resolve();
    api.umsaetze = {
      b: () =>
        new Promise((antworten) => {
          getrennt = sql.begin(async (tx) => {
            await tx`delete from bank_connections`;
            await tx`delete from bank_pending_transactions`;
            antworten(antwort);
            await new Promise((weiter) => setTimeout(weiter, 1500));
          });
        }),
    };
    await abrufen();
    await getrennt;
    expect(await sql`select amount from bank_pending_transactions`).toHaveLength(0);
  });

  describe("ohne Abruf bleibt keine stehen", () => {
    /** Konten in der Tabelle selbst: Die Liste blendet Konten ohne Abruf schon aus */
    const gespeichert = async () => (await sql`select bank_account_id from bank_pending_transactions order by amount`).map((r) => r.bank_account_id);

    beforeEach(async () => {
      api.umsaetze = { a: [umsatz("r1", "2026-10-19", "-49.99", "PDNG")], b: [umsatz("r2", "2026-10-19", "-8.00", "PDNG")] };
      await abrufen();
      expect(await gespeichert()).toEqual([kontoA, kontoB]);
    });

    it("nach dem Trennen der Verbindung", async () => {
      await bank.removeConnection(ACTOR, verbindung);
      expect(await gespeichert()).toEqual([]);
    });

    it("nach dem Trennen von Vivid, bis dahin schon", async () => {
      const konten = JSON.stringify([{ uid: IBAN_B, iban: IBAN_B, name: "Konto", bankAccountId: kontoB, syncedTo: HEUTE }]);
      const [vivid] = await sql`insert into vivid_connections (ciphertext, accounts) values (${Buffer.from("x")}, ${konten}::jsonb) returning id`;
      await bank.removeConnection(ACTOR, verbindung);
      expect(await gespeichert()).toEqual([kontoB]);
      await bank.removeVividConnection(ACTOR, vivid!.id);
      expect(await gespeichert()).toEqual([]);
    });

    it("nach dem Trennen von FinTS, bis dahin schon", async () => {
      const konten = JSON.stringify([{ uid: IBAN_A, iban: IBAN_A, name: "Konto", bankAccountId: kontoA, syncedTo: HEUTE }]);
      const [fints] = await sql`insert into fints_connections (bank_name, bank_code, url, login, ciphertext, accounts)
        values ('Testbank', '50010517', 'https://bank.example', 'max', ${Buffer.from("x")}, ${konten}::jsonb) returning id`;
      await bank.removeConnection(ACTOR, verbindung);
      expect(await gespeichert()).toEqual([kontoA]);
      await bank.removeFintsConnection(ACTOR, fints!.id);
      expect(await gespeichert()).toEqual([]);
    });

    it("nach dem Stilllegen und Ausschließen, das andere Konto behält seine", async () => {
      await bank.closeAccount(ACTOR, { id: kontoA, closedOn: HEUTE });
      expect(await gespeichert()).toEqual([kontoB]);
      await bank.excludeAccount(ACTOR, kontoB);
      expect(await gespeichert()).toEqual([]);
    });

    it("nach dem Abwählen eines Kontos, auch wenn der Abruf danach ausbleibt", async () => {
      const konten = [
        { uid: "a", iban: IBAN_A, identificationHash: "hash-a", name: "Geschäftskonto" },
        { uid: "b", iban: IBAN_B, identificationHash: null, name: "Rücklagen" },
      ];
      await sql`update bank_connections set released_accounts = ${JSON.stringify(konten)}::jsonb`;
      bank.setEnableBankingClientFactory(() => {
        throw new Error("Zugang fehlt");
      });
      await expect(bank.chooseConnectionAccounts(ACTOR, verbindung, ["b"])).rejects.toThrow("Zugang fehlt");
      bank.setEnableBankingClientFactory(ebClient);
      expect(await gespeichert()).toEqual([kontoB]);
    });

    it("nach dem Wechsel von FinTS zu Enable Banking, auch wenn der erste Abruf ausbleibt; ein Konto, das dort schon war, behält seine", async () => {
      const konten = [
        { uid: "a", iban: IBAN_A, identificationHash: "hash-a", name: "Geschäftskonto" },
        { uid: "b", iban: IBAN_B, identificationHash: null, name: "Rücklagen" },
      ];
      await sql`update bank_connections set released_accounts = ${JSON.stringify(konten)}::jsonb, accounts = accounts - 0`;
      const ausFints = JSON.stringify([{ uid: IBAN_A, iban: IBAN_A, name: "Konto", bankAccountId: kontoA, syncedTo: HEUTE }]);
      await sql`insert into fints_connections (bank_name, bank_code, url, login, ciphertext, accounts)
        values ('Testbank', '50010517', 'https://bank.example', 'max', ${Buffer.from("x")}, ${ausFints}::jsonb)`;
      bank.setEnableBankingClientFactory(() => {
        throw new Error("Zugang fehlt");
      });
      await expect(bank.chooseConnectionAccounts(ACTOR, verbindung, ["a", "b"])).rejects.toThrow("Zugang fehlt");
      bank.setEnableBankingClientFactory(ebClient);
      expect(await gespeichert()).toEqual([kontoB]);
    });

    it("nach dem Wechsel zu Vivid, auch wenn der erste Abruf scheitert; ein neuer Schlüssel lässt sie stehen", async () => {
      const konto = { id: "v", name: "Konto", currency: "EUR", state: "active", account_details: [{ iban: IBAN_A, bic: null, type: "local" }] };
      // Die Probe vor der Übernahme gelingt, der Abruf danach nicht
      const transactions = () => vi.fn().mockResolvedValueOnce([]).mockRejectedValue(new Error("Ausfall"));
      const verbinden = async () => {
        const client = { ping: async () => undefined, accounts: async () => [konto], transactions: transactions() };
        bank.setVividClientFactory(() => client as unknown as VividClient);
        expect(await bank.vividVerbinden(ACTOR, { apiKey: "vivid_sk_v1_test" })).toMatchObject({ ok: false });
      };
      await verbinden();
      expect(await gespeichert()).toEqual([kontoB]);
      await sql`insert into bank_pending_transactions (bank_account_id, amount) values (${kontoA}, -9900)`;
      await verbinden();
      expect(await gespeichert()).toEqual([kontoA, kontoB]);
    });

    it("nach Ablauf der Zustimmung, sonst stünde sie neben dem Umsatz aus einer Datei; der nächste Abruf bringt sie wieder", async () => {
      await sql`update bank_connections set valid_until = '2026-10-19'`;
      expect((await abrufen()).error).toBeTruthy();
      expect(await gespeichert()).toEqual([]);
      await sql`update bank_connections set valid_until = '2026-12-31', status = 'aktiv'`;
      await abrufen();
      expect(await gespeichert()).toEqual([kontoA, kontoB]);
    });

    it("wenn die Bank die Zustimmung beim Abruf ablehnt", async () => {
      const { EnableBankingApiError } = await import("@haben/import");
      api.umsaetze = {
        a: async () => {
          throw new EnableBankingApiError("EXPIRED_SESSION", 401, "/accounts");
        },
      };
      expect((await abrufen()).error).toBeTruthy();
      expect(await gespeichert()).toEqual([]);
    });

    it("auch keine aus einem Abruf, der beim Aufräumen noch speichert", async () => {
      await sql`delete from bank_connections`;
      const { withActor } = await import("../../db/actor.ts");
      const { verwaisteVormerkungenLoeschen } = await import("./vormerkungen.ts");
      let abruf: Promise<unknown> = Promise.resolve();
      await new Promise<void>((geschrieben) => {
        abruf = sql.begin(async (tx) => {
          await tx`insert into bank_pending_transactions (bank_account_id, booking_date, amount, pending_counterparty_name, pending_purpose)
            values (${kontoA}, ${HEUTE}, -100, 'Laden', 'Noch nicht gespeichert')`;
          geschrieben();
          await new Promise((weiter) => setTimeout(weiter, 500));
        });
      });
      await withActor(ACTOR, verwaisteVormerkungenLoeschen);
      await abruf;
      expect(await gespeichert()).toEqual([]);
    });

    it("auch wenn jemand die Verbindung während des Abrufs trennt", async () => {
      const antwort = [umsatz("r1", "2026-10-19", "-49.99", "PDNG")];
      api.umsaetze = {
        a: async () => {
          await bank.removeConnection(ACTOR, verbindung);
          return antwort;
        },
      };
      await abrufen();
      expect(await gespeichert()).toEqual([]);
    });
  });
});
