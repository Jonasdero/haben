import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EtsyClient, EtsyLedgerEntry } from "@haben/import";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Abruf des Etsy-Zahlungsverlaufs gegen Postgres: Zugang speichern, Verlauf abrufen, ins Konto des
 * Zahlungsdienstleisters übernehmen und beim zweiten Lauf nichts doppelt anlegen.
 *
 * Der Etsy-Client ist nachgebaut (setEtsyClientFactory); die Beträge und Typen stammen aus dem echten Verlauf von
 * Juni 2023, die Kennungen sind erfunden.
 */

const HEUTE = new Date("2023-07-05T10:00:00Z");
const am = (iso: string) => Math.floor(new Date(`${iso}T10:00:00Z`).getTime() / 1000);

const BESTELLUNG_1 = "1000000001";
const BESTELLUNG_2 = "1000000002";

const verlauf: EtsyLedgerEntry[] = [
  {
    entry_id: 1,
    amount: 2200,
    currency: "EUR",
    ledger_type: "PAYMENT_GROSS",
    reference_type: "shop_payment",
    reference_id: "5000000001",
    created_timestamp: am("2023-06-07"),
  },
  {
    entry_id: 2,
    amount: -118,
    currency: "EUR",
    ledger_type: "PAYMENT_PROCESSING_FEE",
    reference_type: "processing_fee",
    reference_id: "5000000001",
    created_timestamp: am("2023-06-07"),
  },
  {
    entry_id: 3,
    amount: -19,
    currency: "EUR",
    ledger_type: "listing",
    reference_type: "listing",
    reference_id: "1470058658",
    created_timestamp: am("2023-06-07"),
  },
  {
    entry_id: 4,
    amount: -143,
    currency: "EUR",
    ledger_type: "transaction",
    reference_type: "transaction",
    reference_id: "3588992730",
    created_timestamp: am("2023-06-07"),
  },
  {
    entry_id: 5,
    amount: 2495,
    currency: "EUR",
    ledger_type: "PAYMENT_GROSS",
    reference_type: "shop_payment",
    reference_id: "5000000002",
    created_timestamp: am("2023-06-13"),
  },
  {
    entry_id: 6,
    amount: -374,
    currency: "EUR",
    ledger_type: "offsite_ads_fee",
    reference_type: "receipt",
    reference_id: BESTELLUNG_2,
    created_timestamp: am("2023-06-13"),
  },
  {
    entry_id: 7,
    amount: -145,
    currency: "EUR",
    ledger_type: "sales_tax",
    reference_type: "receipt",
    reference_id: BESTELLUNG_2,
    created_timestamp: am("2023-06-13"),
  },
  {
    entry_id: 8,
    amount: -3490,
    currency: "EUR",
    ledger_type: "DISBURSE2",
    reference_type: "disbursement",
    reference_id: "133244522577",
    created_timestamp: am("2023-06-20"),
  },
  // Zeile aus dem laufenden Monat: die Gebühr kommt erst mit dem nächsten Abruf
  {
    entry_id: 9,
    amount: -500,
    currency: "EUR",
    ledger_type: "prolist",
    reference_type: "prolist",
    reference_id: "1170673972595",
    created_timestamp: am("2023-07-03"),
  },
];

/** Was der nachgebaute Zugang beim nächsten Abruf liefert */
let imAbruf: EtsyLedgerEntry[] = verlauf;

/** Nachgebauter Etsy-Zugang: liefert den Verlauf und die Bestellnummern */
function fakeClient(): EtsyClient {
  return {
    async ledger() {
      return imAbruf;
    },
    async ordersFor() {
      return new Map([
        ["5000000001", BESTELLUNG_1],
        ["5000000002", BESTELLUNG_2],
      ]);
    },
    async shop() {
      return { shopId: "35160089", shopName: "NiruHobbyArt" };
    },
    tokens: () => ({ accessToken: "gut", refreshToken: "erneuern", expiresAt: 4_000_000_000 }),
  };
}

describe.skipIf(!testDatabaseUrl)("Etsy-Zahlungsverlauf (Postgres)", () => {
  let etsy: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    etsy = await import("./index.ts");
    etsy.setEtsyClientFactory(() => fakeClient());
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function kontoAnlegen() {
    await sql`insert into bank_accounts (name, purpose, provider, ledger_index) values ('Etsy Payments', 'zahlungsdienstleister', 'etsy', 3)`;
  }

  it("speichert den Zugang verschlüsselt und ohne Geheimnis in der Zusammenfassung", async () => {
    await etsy.saveEtsyConnection(actor, { keystring: "abc", sharedSecret: "geheim", fetchFrom: "2023-06", sammelzeilen: true });
    const stand = await etsy.etsySummary();
    expect(stand).toMatchObject({ configured: true, connected: false, keystring: "abc", fetchFrom: "2023-06", sammelzeilen: true, rhythmus: "taeglich" });
    expect(JSON.stringify(stand)).not.toContain("geheim");
    const [row] = await sql`select ciphertext from etsy_connections`;
    expect(Buffer.from(row!.ciphertext).toString("utf8")).not.toContain("geheim");
    expect(await etsy.etsyConnected()).toBe(false);
    // Ohne gewählten Shop gibt es für die Kontokarte keinen Zugang (#3138)
    expect(await etsy.etsyAbrufStand()).toBeNull();
  });

  it("speichert den Rhythmus des automatischen Abrufs und lehnt unbekannte Werte ab", async () => {
    await etsy.saveEtsyConnection(actor, { keystring: "abc", fetchFrom: "2023-06", sammelzeilen: true, rhythmus: "monatlich" });
    expect((await etsy.etsySummary()).rhythmus).toBe("monatlich");
    await expect(etsy.saveEtsyConnection(actor, { keystring: "abc", fetchFrom: "2023-06", rhythmus: "minuetlich" as "taeglich" })).rejects.toThrow();
    await etsy.saveEtsyConnection(actor, { keystring: "abc", fetchFrom: "2023-06", sammelzeilen: true, rhythmus: "taeglich" });
    expect((await etsy.etsySummary()).rhythmus).toBe("taeglich");
  });

  it("übernimmt den Verlauf ins Konto des Dienstleisters und bündelt die Gebühren", async () => {
    await kontoAnlegen();
    await etsy.storeEtsySecret(
      actor,
      { sharedSecret: "geheim", accessToken: "gut", refreshToken: "erneuern", expiresAt: 4_000_000_000 },
      { shopId: "35160089", shopName: "NiruHobbyArt" },
    );
    expect(await etsy.etsyConnected()).toBe(true);

    const result = await etsy.syncEtsy(actor, HEUTE);
    expect(result.error).toBeNull();
    expect(result.accountName).toBe("Etsy Payments");
    expect(result.entries).toBe(9);
    // Zwei Verkäufe, eine Auszahlung und vier Sammelzeilen (Einstell-, Transaktions- und Zahlungsgebühren, Werbung);
    // die Sales Tax geht im Verkauf derselben Bestellung auf
    expect(result.added).toBe(7);
    expect(result.messages.join(" ")).toContain("noch laufenden Monat");

    const umsaetze = await sql`select purpose, amount, type from bank_transactions order by purpose`;
    expect(umsaetze.map((u) => u.purpose)).toEqual([
      "Auszahlung · Etsy 2023-06-20",
      "Gebühr · Einstellgebühren (Listing Fees) 2023-06",
      "Gebühr · Offsite Ads (Offsite Ads Fees) 2023-06",
      "Gebühr · Transaktionsgebühren (Transaction Fees) 2023-06",
      "Gebühr · Zahlungsabwicklung (Processing Fees) 2023-06",
      `Verkauf · Etsy Bestellung ${BESTELLUNG_1}`,
      `Verkauf · Etsy Bestellung ${BESTELLUNG_2} · Sales Tax 1,45 € von Etsy abgeführt`,
    ]);
    const summe = (name: string) => Number(umsaetze.find((u) => u.purpose === name)!.amount);
    expect(summe("Gebühr · Einstellgebühren (Listing Fees) 2023-06")).toBe(-19);
    expect(summe("Gebühr · Transaktionsgebühren (Transaction Fees) 2023-06")).toBe(-143);
    expect(summe("Gebühr · Zahlungsabwicklung (Processing Fees) 2023-06")).toBe(-118);
    // Offsite Ads aus Juni; die 5 € Etsy Ads aus Juli bleiben für den nächsten Abruf liegen
    expect(summe("Gebühr · Offsite Ads (Offsite Ads Fees) 2023-06")).toBe(-374);
    // Verkauf mit dem Betrag der Rechnung: 24,95 € brutto ohne die 1,45 € Sales Tax, die Etsy abführt
    expect(summe(`Verkauf · Etsy Bestellung ${BESTELLUNG_2} · Sales Tax 1,45 € von Etsy abgeführt`)).toBe(2350);
    expect(summe("Auszahlung · Etsy 2023-06-20")).toBe(-3490);
    const [lauf] = await sql`select anbieter, verbindung_name, ausloeser, ergebnis, neue_umsaetze from abruf_laeufe order by id desc limit 1`;
    expect(lauf).toEqual({
      anbieter: "etsy",
      verbindung_name: "Etsy",
      ausloeser: "hand",
      ergebnis: "ok",
      neue_umsaetze: 7,
    });
  });

  it("legt beim zweiten Abruf nichts doppelt an und zieht den Startpunkt nach", async () => {
    const result = await etsy.syncEtsy(actor, HEUTE);
    expect(result.added).toBe(0);
    const [lauf] = await sql`select ergebnis, neue_umsaetze from abruf_laeufe order by id desc limit 1`;
    expect(lauf).toEqual({ ergebnis: "nichts_neu", neue_umsaetze: 0 });
    const [anzahl] = await sql`select count(*)::int as n from bank_transactions`;
    expect(anzahl!.n).toBe(7);
    // Der nächste Abruf beginnt drei Tage vor der jüngsten Zeile (03.07. minus drei Tage)
    const stand = await etsy.etsySummary();
    expect(stand.fetchFrom).toBe("2023-06");
    const [row] = await sql`select fetch_from::text as f, last_sync_at, last_error from etsy_connections`;
    expect(row!.f).toBe("2023-06-30");
    expect(row!.last_error).toBeNull();
    expect(row!.last_sync_at).not.toBeNull();
  });

  it("speichert über den Importvertrag: Quelle des Shops und je Einzelzeile eine Bewegung", async () => {
    const quellen = await sql`select provider, external_account_id, account_kind from import_sources`;
    expect(quellen.map((q) => [q.provider, q.external_account_id, q.account_kind])).toEqual([["etsy", "35160089", "psp"]]);
    // Verkäufe und Auszahlung tragen ihre entry_id; die gebündelten Gebühren erkennt Haben wie bisher am Inhalt
    const bewegungen = await sql`select source_event_id from import_movements order by source_event_id::int`;
    expect(bewegungen.map((b) => b.source_event_id)).toEqual(["1", "5", "8"]);
  });

  it("bildet keine zweite Sammelzeile, wenn ein späterer Abruf noch Zeilen des gebündelten Monats bringt", async () => {
    // Die Überlappung reicht in den Juni, und Etsy liefert dort eine Gebühr: Ohne Prüfung entstünde eine zweite
    // Sammelzeile „Zahlungsabwicklung 2023-06“ mit nur diesem Betrag (anderer Betrag, also keine Dublette im Hash)
    imAbruf = [
      {
        entry_id: 10,
        amount: -50,
        currency: "EUR",
        ledger_type: "PAYMENT_PROCESSING_FEE",
        reference_type: "processing_fee",
        reference_id: "5000000003",
        created_timestamp: am("2023-06-30"),
      },
    ];
    try {
      const result = await etsy.syncEtsy(actor, new Date("2023-07-06T10:00:00Z"));
      expect(result.error).toBeNull();
      expect(result.added).toBe(0);
      expect(result.messages.join(" ")).toContain("schon gebündelten Monat");
      const [anzahl] = await sql`select count(*)::int as n from bank_transactions where purpose like 'Gebühr · Zahlungsabwicklung%'`;
      expect(anzahl!.n).toBe(1);
    } finally {
      imAbruf = verlauf;
    }
  });

  it("übernimmt eine Zeile mit unbekanntem Typ weiter einzeln, statt sie still zu verwerfen", async () => {
    // Der Vertrag führt einen unbekannten Typ unter unsupported; der Umsatz kommt trotzdem an, erkannt am Inhalt
    imAbruf = [
      {
        entry_id: 20,
        amount: -99,
        currency: "EUR",
        ledger_type: "neue_gebuehr",
        reference_type: "x",
        reference_id: "1",
        created_timestamp: am("2023-06-25"),
      },
    ];
    try {
      const result = await etsy.syncEtsy(actor, new Date("2023-07-07T10:00:00Z"));
      expect(result.error).toBeNull();
      expect(result.messages.join(" ")).toContain("unbekanntem Typ");
      const zeilen = await sql`select amount from bank_transactions where bank_reference = 'etsy-20'`;
      expect(zeilen.map((z) => Number(z.amount))).toEqual([-99]);
    } finally {
      imAbruf = verlauf;
    }
  });

  it("holt Zeilen nicht noch einmal, die früher als unbekannter Typ einzeln ins Konto kamen (#4256)", async () => {
    const zeile = (entry_id: number, ledger_type: string, amount: number): EtsyLedgerEntry => ({
      entry_id,
      amount,
      currency: "EUR",
      ledger_type,
      created_timestamp: am("2023-06-29"),
    });
    try {
      // Stand vor der Zuordnung der Typen: unbekannt, also einzeln im Konto
      imAbruf = [zeile(401, "frueher_unbekannt", -912), zeile(402, "frueher_unbekannt", 21)];
      // Jeder Abruf zu seiner Zeit: dieselbe Uhrzeit wäre dieselbe Lieferung mit anderem Inhalt
      expect((await etsy.syncEtsy(actor, new Date("2023-07-20T10:00:00Z"))).added).toBe(2);

      imAbruf = [zeile(401, "tier_2_subscription", -912), zeile(402, "etsy_plus_credit", 21), zeile(403, "etsy_plus_credit", 57)];
      const result = await etsy.syncEtsy(actor, new Date("2023-07-21T10:00:00Z"));
      expect(result.error).toBeNull();
      expect(result.added).toBe(1);
      expect(result.messages.join(" ")).toContain("2 Zeilen stehen schon einzeln im Konto");
      const umsaetze = await sql`
        select purpose, amount from bank_transactions
        where bank_reference in ('etsy-401', 'etsy-402', 'etsy-403', 'etsy-abo-2023-06', 'etsy-aktionsrabatt-2023-06') order by amount`;
      expect(umsaetze.map((u) => [u.purpose, Number(u.amount)])).toEqual([
        ["Etsy frueher_unbekannt · 2023-06-29", -912],
        ["Etsy frueher_unbekannt · 2023-06-29", 21],
        ["Gebühr · Aktionsrabatt (Promotional discount) 2023-06", 57],
      ]);
    } finally {
      imAbruf = verlauf;
    }
  });

  it("hält eine abgelehnte Lieferung im Importprotokoll fest und speichert nichts von ihr", async () => {
    // Zweimal dieselbe entry_id lehnt der Vertrag ab; wie bei Enable Banking steht der Grund im Importprotokoll
    const doppelt: EtsyLedgerEntry = {
      entry_id: 30,
      amount: 1000,
      currency: "EUR",
      ledger_type: "PAYMENT_GROSS",
      reference_type: "shop_payment",
      reference_id: "5000000030",
      created_timestamp: am("2023-06-26"),
    };
    imAbruf = [doppelt, doppelt];
    const [vorher] = await sql`select count(*)::int as n from bank_transactions`;
    try {
      const result = await etsy.syncEtsy(actor, new Date("2023-07-08T10:00:00Z"));
      expect(result.error).toMatch(/abgelehnt/);
      const [nachher] = await sql`select count(*)::int as n from bank_transactions`;
      expect(nachher!.n).toBe(vorher!.n);
      const [protokoll] = await sql`select added, warnings from bank_imports order by created_at desc limit 1`;
      expect(protokoll!.added).toBe(0);
      expect(JSON.stringify(protokoll!.warnings)).toMatch(/abgelehnt/);
    } finally {
      imAbruf = verlauf;
    }
  });

  it("zeigt einen Konflikt an der Karte; nach dem Klären übernimmt der nächste Abruf wieder", async () => {
    // Etsy liefert die Auszahlung vom 20.06. (entry_id 8) mit anderem Betrag: Der Abruf steht, bis der Nutzer klärt
    imAbruf = [{ ...verlauf[7]!, amount: -3500 }];
    try {
      expect((await etsy.syncEtsy(actor, new Date("2023-07-09T10:00:00Z"))).error).toMatch(/Konflikt/);
      // Der Abruf lief, nur der Konflikt hielt ihn an: teilweise, nicht fehlgeschlagen (#2874)
      const [lauf] = await sql`select ergebnis from abruf_laeufe order by id desc limit 1`;
      expect(lauf).toEqual({ ergebnis: "teilweise" });
      const { konflikte } = await etsy.etsySummary();
      expect(konflikte).toMatchObject([{ sourceEventId: "8", previous: { amount: -3490 }, delivered: { amount: -3500 } }]);

      const bank = await import("../bank/index.ts");
      await bank.resolveConflict(actor, { conflictId: konflikte[0]!.id, decision: "keep" });
      expect((await etsy.etsySummary()).konflikte).toEqual([]);
      const weiter = await etsy.syncEtsy(actor, new Date("2023-07-10T10:00:00Z"));
      expect(weiter).toMatchObject({ error: null, added: 0 });
    } finally {
      imAbruf = verlauf;
    }
  });

  it("nennt Etsy im Hinweis am Umsatz, wenn ein Etsy-Konflikt als weiterer Umsatz übernommen wurde", async () => {
    imAbruf = [{ ...verlauf[7]!, amount: -3600 }];
    try {
      await etsy.syncEtsy(actor, new Date("2023-07-11T10:00:00Z"));
      const [konflikt] = (await etsy.etsySummary()).konflikte;
      const bank = await import("../bank/index.ts");
      const { transactionId } = await bank.resolveConflict(actor, { conflictId: konflikt!.id, decision: "add" });
      expect(await bank.klaerungView(transactionId!)).toMatchObject({ provider: "etsy", previous: { amount: -3490 } });
    } finally {
      imAbruf = verlauf;
    }
  });

  it("liefert der Kontokarte Rhythmus und Stand des Abrufs, ohne Zugangsdaten, und nach dem Trennen nichts (#3138)", async () => {
    expect(await etsy.etsyConnected()).toBe(true);
    const stand = await etsy.etsyAbrufStand();
    expect(stand).toMatchObject({ rhythmus: "taeglich", lastSyncAt: expect.any(Date) });
    expect(Object.keys(stand ?? {}).sort()).toEqual(["lastError", "lastSyncAt", "rhythmus"]);
    await sql`update etsy_connections set last_error = 'Abruf fehlgeschlagen: x'`;
    expect(await etsy.etsyAbrufStand()).toMatchObject({ lastError: "Abruf fehlgeschlagen: x" });
    await sql`update etsy_connections set last_error = null`;
  });

  it("lässt den automatischen Abruf aus, solange das Etsy-Konto stillgelegt ist (#2899)", async () => {
    const [stand] = await sql`select last_sync_at as zuletzt from etsy_connections`;
    const faellig = new Date(new Date(stand!.zuletzt).getTime() + 3 * 86_400_000);
    const bisher = imAbruf;
    imAbruf = [];
    try {
      await sql`update bank_accounts set closed_on = '2099-12-31' where provider = 'etsy'`;
      expect(await etsy.runDueEtsySyncs(faellig)).toMatchObject({ synced: 0 });
      await sql`update bank_accounts set closed_on = null where provider = 'etsy'`;
      expect(await etsy.runDueEtsySyncs(faellig)).toMatchObject({ synced: 1, errors: [] });
    } finally {
      imAbruf = bisher;
    }
  });

  it("trennt die Verbindung, ohne den Schlüssel zu verlieren", async () => {
    await etsy.disconnectEtsyConnection(actor);
    expect(await etsy.etsyAbrufStand()).toBeNull();
    const stand = await etsy.etsySummary();
    expect(stand).toMatchObject({ configured: true, connected: false, keystring: "abc", shopId: "" });
    const [row] = await sql`select ciphertext from etsy_connections`;
    expect(Buffer.from(row!.ciphertext).toString("utf8")).not.toContain("geheim");
    expect(await etsy.etsyConnected()).toBe(false);
  });

  it("meldet fehlende Verbindung statt still nichts zu tun", async () => {
    await expect(etsy.syncEtsy(actor, HEUTE)).rejects.toThrow(/nicht verbunden/);
  });

  it("sagt es, wenn das Konto des Dienstleisters fehlt", async () => {
    await leeren(sql)`truncate bank_accounts cascade`;
    await etsy.storeEtsySecret(
      actor,
      { sharedSecret: "geheim", accessToken: "gut", refreshToken: "erneuern", expiresAt: 4_000_000_000 },
      { shopId: "35160089" },
    );
    await sql`update etsy_connections set fetch_from = '2023-06-01'`;
    const [vorher] = await sql`select fetch_from::text as f from etsy_connections`;
    const result = await etsy.syncEtsy(actor, HEUTE);
    expect(result.added).toBe(0);
    expect(result.accountName).toBeNull();
    expect(result.messages.join(" ")).toContain("kein Konto");
    // Nichts gespeichert, also bleibt der Startpunkt: sonst holte der nächste Abruf nach dem Anlegen des Kontos die
    // übersprungenen Monate nie mehr (in der Testinstanz am 17.11.2026 von 2023-11 auf 2026-05-13 gesprungen)
    const [nachher] = await sql`select fetch_from::text as f from etsy_connections`;
    expect(nachher!.f).toBe(vorher!.f);
  });

  it("verbindet Umsätze aus einem Abruf vor dem Importvertrag mit ihrer Kennung, statt sie neu anzulegen", async () => {
    await leeren(sql)`truncate bank_accounts, import_sources, etsy_connections cascade`;
    await kontoAnlegen();
    await etsy.storeEtsySecret(
      actor,
      { sharedSecret: "geheim", accessToken: "gut", refreshToken: "erneuern", expiresAt: 4_000_000_000 },
      { shopId: "35160089" },
    );
    await sql`update etsy_connections set fetch_from = '2023-06-01'`;
    // Der bisherige Weg: derselbe Verlauf als Kontoauszug über storeStatement, ohne Quellenbindung
    const bank = await import("../bank/index.ts");
    const { withActor } = await import("../../db/actor.ts");
    const [konto] = await sql`select id from bank_accounts`;
    const bestellung: Record<string, string> = { "5000000001": BESTELLUNG_1, "5000000002": BESTELLUNG_2 };
    const statement = etsy.etsyStatement(verlauf, { orderFor: (r) => bestellung[r], sammelzeilen: true, gebuehrenBis: "2023-06-30", reference: "alt" });
    await withActor(actor, (tx) => bank.storeStatement(tx, statement, { filename: "alt.json", sha256: "0".repeat(64) }, konto!.id));
    const [vorher] = await sql`select count(*)::int as n from bank_transactions`;

    const result = await etsy.syncEtsy(actor, HEUTE);
    expect(result.error).toBeNull();
    expect(result.added).toBe(0);
    const [nachher] = await sql`select count(*)::int as n from bank_transactions`;
    expect(nachher!.n).toBe(vorher!.n);
    // Die Einzelzeilen gehören jetzt ihrer Bewegung, verbunden mit den schon vorhandenen Umsätzen
    const verbunden =
      await sql`select m.source_event_id, t.purpose from import_movements m join bank_transactions t on t.id = m.transaction_id order by m.source_event_id::int`;
    expect(verbunden.map((v) => v.source_event_id)).toEqual(["1", "5", "8"]);
  });

  it("legt beim Verbinden das Konto für Etsy an, wenn keins da ist, und kein zweites (#1951)", async () => {
    await leeren(sql)`truncate bank_accounts, import_sources, etsy_connections cascade`;
    // Der Tausch des Codes gegen Token geht ohne nachgebauten Client über fetch an Etsy
    const tausch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(JSON.stringify({ access_token: "gut", refresh_token: "erneuern", expires_in: 3600 })));
    const verbinden = async () => {
      await etsy.saveEtsyConnection(actor, { keystring: "abc", sharedSecret: "geheim", fetchFrom: "2023-06" });
      const state = new URL(await etsy.startEtsyConnection(actor)).searchParams.get("state") ?? "";
      return etsy.completeEtsyConnection(actor, { state, code: "code" });
    };
    try {
      expect(await verbinden()).toMatchObject({ ok: true });
      const konten = async () => sql`select name, purpose, provider from bank_accounts`;
      expect(await konten()).toEqual([{ name: "Etsy", purpose: "zahlungsdienstleister", provider: "etsy" }]);
      // Neu verbunden: das Konto gibt es schon
      expect(await verbinden()).toMatchObject({ ok: true });
      expect(await konten()).toHaveLength(1);
    } finally {
      tausch.mockRestore();
    }
  });
});
