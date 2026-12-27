import type { EnableBankingClient, PayPalClient, StripeBalanceTransaction, StripeClient } from "@haben/import";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, firma } from "./test-liquiditaet.ts";

/*
 * Rückblick mit verbundenen Konten (#4137) gegen Postgres: Ein Abruf ohne neue Umsätze zählt als „bekannt bis“, ein gescheiterter
 * oder unvollständiger nicht. Die Aufnahme ist vom 16.11.2026, ihr Girokonto reicht immer weit genug.
 */

const IBAN = "DE02100100100006820101";
const GIRO = "DE02120300000000202051";

describe.skipIf(!testDatabaseUrl)("Liquiditätsvorschau: Rückblick mit abgerufenen Konten (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let psp: typeof import("../zahlungsdienstleister/index.ts");
  let liquiditaet: typeof import("./index.ts");
  /** Was der Anbieter hat; er liefert daraus das gefragte Fenster. Ein Fehler lässt den Abruf scheitern */
  let beimAnbieter: StripeBalanceTransaction[] | Error = [];

  const liefern = async (von: string, bis: string) => {
    if (beimAnbieter instanceof Error) throw beimAnbieter;
    return beimAnbieter.filter((t) => {
      const tag = new Date(t.created * 1000).toISOString().slice(0, 10);
      return tag >= von && tag <= bis;
    });
  };

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T10:00:00Z"), shouldAdvanceTime: true });
    sql = await setupTestDb();
    Object.assign(process.env, { ENABLE_BANKING_APP_ID: "app-1", ENABLE_BANKING_KEY: "unbenutzt" });
    bank = await import("../bank/index.ts");
    psp = await import("../zahlungsdienstleister/index.ts");
    liquiditaet = await import("./index.ts");
    psp.setStripeClientFactory(() => ({ accountId: async () => "acct_beispiel", balanceTransactions: liefern }) as unknown as StripeClient);
    psp.setPayPalClientFactory(() => ({ accountId: async () => "HAENDLER1", transactions: liefern }) as unknown as PayPalClient);
    const saldo = { balance_amount: { currency: "EUR", amount: "2000.00" }, balance_type: "CLBD" };
    const eb = { transactions: (_uid: string, von: string, bis: string) => liefern(von, bis), balances: async () => [saldo] };
    bank.setEnableBankingClientFactory(() => eb as unknown as EnableBankingClient);
  }, 60_000);

  afterAll(async () => {
    vi.useRealTimers();
    await sql?.end();
  });

  beforeEach(async () => {
    beimAnbieter = [];
    await leeren(sql)`truncate liquidity_snapshots, psp_connections, bank_connections, import_sources cascade`;
    await firma(sql, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const [giro] = await sql<{ id: string }[]>`insert into bank_accounts (name, purpose, iban) values ('Giro', 'geschaeft', ${GIRO}) returning id`;
    await auszug(giro!.id, "2026-12-31", 1_000_000);
  });

  let nr = 0;
  /** Datei-Import vom 1.11. bis zum genannten Tag, ohne Umsätze */
  const auszug = (kontoId: string, bis: string, ende: number | null) =>
    sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, opening_balance, closing_balance, added, skipped)
      values (${kontoId}, 'auszug.csv', ${String(++nr).padStart(64, "0")}, 'csv', '2026-11-01', ${bis}, ${ende}, ${ende}, 1, 0)`;

  const paypal = (id: string, tag: string, status: "P" | "S") =>
    ({
      id,
      eventCode: "T0006",
      status,
      initiated: `${tag}T12:00:00Z`,
      created: Date.parse(`${tag}T12:00:00Z`) / 1000,
      amount: 5_000,
      currency: "EUR",
      fee: 0,
      feeCurrency: "EUR",
    }) as unknown as StripeBalanceTransaction;

  const zugaenge = {
    stripe: { apiKey: "rk_live_beispielbeispiel" },
    paypal: { clientId: "BeispielClientId", clientSecret: "BeispielSecret" },
  };

  /** Konto beim Zahlungsdienstleister mit Verbindung, abgerufen ab 1.11.; mit Anfangsbestand kennt Haben seinen Stand, es gehört zur Aufnahme */
  async function verbunden(provider: "stripe" | "paypal", anfang = 0) {
    const name = "Shop";
    const konto = await bank.createProviderAccount(ACTOR, { name, provider });
    await sql`insert into bank_opening_balances (bank_account_id, cutoff, amount, kind, source, decided_by)
      values (${konto.id}, '2026-10-31', ${anfang}, 'set', 'eingabe', 'test')`;
    const eingabe = { provider, name, bankAccountId: konto.id, fetchFrom: "2026-11-01" };
    const { id } = await psp.speichereVerbindung(ACTOR, { ...eingabe, eingabe: zugaenge[provider] });
    return { id, kontoId: konto.id, eingabe: { ...eingabe, id } };
  }

  const bewegung = (id: string, tag: string, betrag: number, art = "charge"): StripeBalanceTransaction => ({
    id,
    amount: betrag,
    created: Date.parse(`${tag}T12:00:00Z`) / 1000,
    currency: "eur",
    fee: 0,
    net: betrag,
    type: art,
  });

  /** Etwas tun, während Stripe eine andere Kontokennung nennt */
  async function mitKennung<T>(accountId: string, tun: () => Promise<T>) {
    psp.setStripeClientFactory(() => ({ accountId: async () => accountId, balanceTransactions: liefern }) as unknown as StripeClient);
    const ergebnis = await tun();
    psp.setStripeClientFactory(() => ({ accountId: async () => "acct_beispiel", balanceTransactions: liefern }) as unknown as StripeClient);
    return ergebnis;
  }

  const abrufen = (id: string, tag: string) => psp.abrufen(ACTOR, id, new Date(`${tag}T10:00:00Z`));
  const aufnahme = () => liquiditaet.runDueMomentaufnahme("2026-11-16");
  const abgerufenBis = async () => (await sql`select covered_to::text as bis from psp_connections`)[0]!.bis;
  const blick = async (heute = "2026-12-01") => {
    const { rueckblick, hinweise } = await liquiditaet.liquiditaetsRueckblick(heute, { raster: "woche" });
    return { bekanntBis: rueckblick!.bekanntBis, hinweise };
  };

  it.each(["stripe", "paypal"] as const)("%s: ein vollständiger Abruf ohne neue Umsätze hält den Vergleich nicht an", async (provider) => {
    const { id, kontoId } = await verbunden(provider);
    await auszug(kontoId, "2026-11-10", null);
    await aufnahme();
    expect(await blick()).toEqual({
      bekanntBis: null,
      hinweise: ["Seit der Aufnahme hat Haben noch keine Umsätze von Shop; danach steht hier der Vergleich."],
    });
    expect(await abrufen(id, "2026-12-01")).toMatchObject({ error: null, added: 0 });
    expect(await blick()).toEqual({ bekanntBis: "2026-11-30", hinweise: [] });
    // Den Tag des Abrufs kennt Haben erst zum Teil
    expect(await blick("2026-12-02")).toEqual({
      bekanntBis: "2026-11-30",
      hinweise: ["Der Vergleich reicht bis 30.11.2026, so weit gehen die Umsätze von Shop."],
    });
  });

  it("nach einem gescheiterten Abruf endet der Vergleich am letzten bekannten Tag", async () => {
    const { id, kontoId } = await verbunden("stripe");
    await auszug(kontoId, "2026-11-10", null);
    await aufnahme();
    await abrufen(id, "2026-11-25");
    beimAnbieter = new Error("503");
    // Der Zeitplan setzt last_sync_at auch nach dem Fehler
    expect((await psp.runDuePspSyncs(new Date("2026-12-01T10:00:00Z"))).errors).toHaveLength(1);
    expect(await blick()).toEqual({ bekanntBis: "2026-11-24", hinweise: ["Der Vergleich reicht bis 24.11.2026, so weit gehen die Umsätze von Shop."] });
  });

  it("ein unvollständiger Abruf rückt nicht vor, auch wenn das nächste Fenster erst danach beginnt", async () => {
    const { id } = await verbunden("stripe");
    await abrufen(id, "2026-11-18");
    // Übertrag auf ein anderes Stripe-Konto: Haben legt ihn als Umsatz an, ordnet ihn aber nicht ein
    beimAnbieter = [bewegung("txn_offen", "2026-11-20", 5_000, "transfer")];
    await aufnahme();
    expect((await abrufen(id, "2026-11-25")).complete).toBe(false);
    expect(await abgerufenBis()).toBe("2026-11-17");
    await abrufen(id, "2026-12-01");
    expect(await abgerufenBis()).toBe("2026-11-17");
    expect((await blick()).bekanntBis).toBe("2026-11-20");
  });

  it("ein Abruf nur mit Umsätzen in fremder Währung ist nicht leer und rückt nicht vor", async () => {
    const { id } = await verbunden("stripe");
    await abrufen(id, "2026-11-18");
    beimAnbieter = [{ ...bewegung("txn_usd", "2026-11-20", 5_000), currency: "usd" }];
    expect(await abrufen(id, "2026-11-21")).toMatchObject({ error: null, added: 0, complete: false });
    expect(await abgerufenBis()).toBe("2026-11-19");
    await abrufen(id, "2026-12-01");
    expect(await abgerufenBis()).toBe("2026-11-19");
  });

  it("ein Konflikt mit übernommenen Umsätzen rückt nicht vor", async () => {
    const { id } = await verbunden("stripe");
    beimAnbieter = [bewegung("txn_1", "2026-11-24", 5_000)];
    await abrufen(id, "2026-11-25");
    beimAnbieter = [bewegung("txn_1", "2026-11-24", 6_000)];
    expect((await abrufen(id, "2026-11-26")).konflikt).toBe(true);
    expect(await abgerufenBis()).toBe("2026-11-24");
  });

  it("der erste Umsatz nach langer Ruhe schließt an die leeren Abrufe an", async () => {
    const { id } = await verbunden("stripe");
    beimAnbieter = [bewegung("txn_1", "2026-11-03", 5_000)];
    for (const tag of ["2026-11-04", "2026-11-14", "2026-11-24"]) await abrufen(id, tag);
    beimAnbieter.push(bewegung("txn_2", "2026-11-30", 7_000));
    expect(await abrufen(id, "2026-12-01")).toMatchObject({ added: 1, complete: true });
    expect(await abgerufenBis()).toBe("2026-11-30");
    expect(await sql`select max(checkpoint)::text as bis from import_batches`).toEqual([{ bis: "2026-12-01" }]);
  });

  describe("Verbindung von vor der Spalte covered_to", () => {
    const wieVorher = () => sql`update psp_connections set covered_from = null, covered_to = null`;

    it("nimmt an, dass die Abrufe bis zum Start des nächsten vollständig waren", async () => {
      const { id } = await verbunden("stripe");
      beimAnbieter = [bewegung("txn_1", "2026-11-03", 5_000)];
      for (const tag of ["2026-11-04", "2026-11-24"]) await abrufen(id, tag);
      await wieVorher();
      await abrufen(id, "2026-12-01");
      expect(await abgerufenBis()).toBe("2026-11-30");
    });

    it("rückt nicht über eine offene Lieferung hinaus, auch wenn danach noch eine kam", async () => {
      const { id } = await verbunden("stripe");
      await abrufen(id, "2026-11-04");
      // Stripe nennt zum Übertrag keinen Tag: Es bleibt beim 3.11., bis zu dem der leere Abruf davor reichte
      beimAnbieter = [bewegung("txn_offen", "2026-11-20", 5_000, "transfer"), bewegung("txn_1", "2026-11-26", 7_000)];
      await abrufen(id, "2026-11-24");
      for (const tag of ["2026-11-27", "2026-12-01"]) {
        await wieVorher();
        await abrufen(id, tag);
        expect(await abgerufenBis()).toBe("2026-11-03");
      }
    });

    it("bleibt vor einer ausstehenden PayPal-Zahlung stehen und rückt vor, sobald sie nachgeholt ist, auch neben einer neuen", async () => {
      const { id } = await verbunden("paypal");
      beimAnbieter = [paypal("A", "2026-11-15", "P")];
      for (const tag of ["2026-11-21", "2026-11-22"]) {
        await wieVorher();
        await abrufen(id, tag);
        expect(await abgerufenBis()).toBe("2026-11-14");
      }
      beimAnbieter = [paypal("A", "2026-11-15", "S"), paypal("B", "2026-11-29", "P")];
      await abrufen(id, "2026-11-30");
      beimAnbieter = [paypal("A", "2026-11-15", "S"), paypal("B", "2026-11-29", "S")];
      await abrufen(id, "2026-12-09");
      beimAnbieter = [];
      await wieVorher();
      await abrufen(id, "2026-12-20");
      expect(await abgerufenBis()).toBe("2026-12-19");
    });

    it("sieht nicht auf die Lieferungen eines anderen Kontos beim selben Anbieter", async () => {
      const { id } = await verbunden("stripe");
      beimAnbieter = [bewegung("txn_offen", "2026-11-20", 5_000, "transfer")];
      await abrufen(id, "2026-11-24");
      beimAnbieter = [];
      const zweites = await mitKennung("acct_zweites", () => verbunden("stripe"));
      await abrufen(zweites.id, "2026-12-01");
      expect(await sql`select covered_to::text as bis from psp_connections where id = ${zweites.id}`).toEqual([{ bis: "2026-11-30" }]);
    });

    it.each([true, false])("behält die Lücke vor einem später gewählten ersten Tag (mit Lieferung danach: %s)", async (mitLieferung) => {
      const { id, eingabe } = await verbunden("stripe");
      beimAnbieter = [bewegung("txn_1", "2026-11-09", 5_000)];
      await abrufen(id, "2026-11-10");
      await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-11-20" });
      if (mitLieferung) beimAnbieter.push(bewegung("txn_2", "2026-11-23", 7_000));
      await abrufen(id, "2026-11-24");
      await wieVorher();
      await abrufen(id, "2026-12-01");
      expect(await abgerufenBis()).toBe("2026-11-10");
    });
  });

  it("nach einer offenen ersten Lieferung meldet die nächste die Lücke", async () => {
    const { id } = await verbunden("stripe");
    beimAnbieter = [bewegung("txn_offen", "2026-11-20", 5_000, "transfer"), bewegung("txn_1", "2026-11-26", 7_000)];
    await abrufen(id, "2026-11-24");
    expect(await abrufen(id, "2026-11-27")).toMatchObject({ added: 1, complete: false });
    expect(await abgerufenBis()).toBe("2026-10-31");
  });

  it("Einstellungen und ein früherer erster Tag lassen den Stand stehen, ein anderes Konto beim Anbieter beginnt neu", async () => {
    const { id, eingabe } = await verbunden("stripe");
    await abrufen(id, "2026-11-25");
    await psp.speichereVerbindung(ACTOR, { ...eingabe, rhythmus: "woechentlich" });
    await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-10-01" });
    expect(await abgerufenBis()).toBe("2026-11-24");
    await mitKennung("acct_anderes", () => psp.speichereVerbindung(ACTOR, { ...eingabe, bankAccountId: null, eingabe: zugaenge.stripe }));
    expect(await abgerufenBis()).toBeNull();
  });

  describe("ein später gewählter erster Tag lässt eine Lücke, die kein Abruf überspringt", () => {
    const umstellen = {
      geändert: async (_id: string, eingabe: object) => void (await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-11-25" } as never)),
      "entfernt und neu angelegt": async (id: string, eingabe: object) => {
        await sql`delete from psp_connections where id = ${id}`;
        await psp.speichereVerbindung(ACTOR, { ...eingabe, id: undefined, fetchFrom: "2026-11-25", eingabe: zugaenge.stripe } as never);
      },
    };
    const id = async () => (await sql<{ id: string }[]>`select id from psp_connections`)[0]!.id;

    it.each(Object.entries(umstellen))("%s", async (_name, umstellung) => {
      const v = await verbunden("stripe");
      beimAnbieter = [bewegung("txn_1", "2026-11-09", 5_000)];
      await abrufen(v.id, "2026-11-10");
      await umstellung(v.id, v.eingabe);
      const stand = "2026-11-10";
      for (const tag of ["2026-11-28", "2026-11-30"]) await abrufen(await id(), tag);
      expect((await abgerufenBis()) <= stand).toBe(true);
      beimAnbieter.push(bewegung("txn_2", "2026-11-30", 7_000));
      expect(await abrufen(await id(), "2026-12-01")).toMatchObject({ added: 1, complete: false });
      expect((await abgerufenBis()) <= stand).toBe(true);
    });
  });

  it("die erste Lieferung überspringt nach leeren Abrufen und späterem ersten Tag keine Lücke", async () => {
    const { id, eingabe } = await verbunden("stripe");
    await abrufen(id, "2026-11-10");
    await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-11-25" });
    beimAnbieter = [bewegung("txn_1", "2026-11-27", 5_000)];
    expect(await abrufen(id, "2026-11-28")).toMatchObject({ added: 1, complete: false });
    expect(await abgerufenBis()).toBe("2026-11-09");
  });

  it("ein Abruf, währenddessen der erste Tag geändert wird, überschreibt den neuen Start nicht", async () => {
    const { id, eingabe } = await verbunden("stripe");
    const waehrenddessen = async () => {
      await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-10-01" });
      return [];
    };
    psp.setStripeClientFactory(() => ({ accountId: async () => "acct_beispiel", balanceTransactions: waehrenddessen }) as unknown as StripeClient);
    await abrufen(id, "2026-11-25");
    psp.setStripeClientFactory(() => ({ accountId: async () => "acct_beispiel", balanceTransactions: liefern }) as unknown as StripeClient);
    expect(await sql`select fetch_from::text as ab, covered_to::text as bis from psp_connections`).toEqual([{ ab: "2026-10-01", bis: null }]);
  });

  it("kurz nach Mitternacht zählt der Vortag noch nicht: PayPal zeigt Umsätze bis zu drei Stunden später", async () => {
    const { id } = await verbunden("paypal");
    await psp.abrufen(ACTOR, id, new Date("2026-12-01T00:30:00Z"));
    expect(await abgerufenBis()).toBe("2026-11-29");
    await psp.abrufen(ACTOR, id, new Date("2026-12-01T03:00:00Z"));
    expect(await abgerufenBis()).toBe("2026-11-30");
  });

  it("ein abgerufenes Konto mit Anfangsbestand, aber ohne Umsätze, gilt als bekannt", async () => {
    const { id } = await verbunden("paypal", 30_000);
    await aufnahme();
    await abrufen(id, "2026-12-01");
    expect(await blick()).toEqual({ bekanntBis: "2026-11-30", hinweise: [] });
  });

  it("Tage zwischen dem letzten Datei-Import und dem ersten Tag des Abrufs gelten nicht als bekannt", async () => {
    const { id, kontoId, eingabe } = await verbunden("stripe");
    await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-11-25" });
    await auszug(kontoId, "2026-11-17", null);
    await aufnahme();
    await abrufen(id, "2026-12-01");
    expect((await blick()).bekanntBis).toBe("2026-11-17");
    // Ein früherer erster Tag schließt an, aber erst, wenn der Abruf gelingt
    await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-11-18" });
    beimAnbieter = new Error("503");
    await abrufen(id, "2026-12-01");
    expect((await blick()).bekanntBis).toBe("2026-11-17");
    beimAnbieter = [];
    await abrufen(id, "2026-12-01");
    expect((await blick()).bekanntBis).toBe("2026-11-30");
  });

  it("ein späterer erster Tag, der an leere Abrufe anschließt, hält den Vergleich nicht an", async () => {
    const { id, eingabe } = await verbunden("stripe");
    beimAnbieter = [bewegung("txn_1", "2026-11-17", 5_000)];
    for (const tag of ["2026-11-18", "2026-11-24"]) await abrufen(id, tag);
    await aufnahme();
    await abrufen(id, "2026-11-28");
    await psp.speichereVerbindung(ACTOR, { ...eingabe, fetchFrom: "2026-11-25" });
    await abrufen(id, "2026-12-01");
    expect((await blick()).bekanntBis).toBe("2026-11-30");
  });

  it.each([null, new Error("503")])("ein anderes Konto beim Anbieter, während abgerufen wird, erbt keinen Stand (Fehler: %s)", async (fehler) => {
    const { id, eingabe } = await verbunden("stripe");
    const waehrenddessen = async () => {
      await mitKennung("acct_anderes", () => psp.speichereVerbindung(ACTOR, { ...eingabe, bankAccountId: null, eingabe: zugaenge.stripe }));
      if (fehler) throw fehler;
      return [];
    };
    psp.setStripeClientFactory(() => ({ accountId: async () => "acct_beispiel", balanceTransactions: waehrenddessen }) as unknown as StripeClient);
    await abrufen(id, "2026-11-25");
    await mitKennung("acct_beispiel", async () => {});
    expect(await sql`select fetch_from::text as ab, covered_to::text as bis, last_error as fehler from psp_connections`).toEqual([
      { ab: "2026-11-01", bis: null, fehler: null },
    ]);
  });

  it("Bankkonto: ein Abruf ohne Umsätze hält den Vergleich nicht an, ein gescheiterter verschiebt nichts", async () => {
    const { id: kontoId } = await bank.createAccount(ACTOR, { name: "Tagesgeld", iban: IBAN, purpose: "geschaeft" });
    await auszug(kontoId, "2026-11-10", 200_000);
    const { encrypt } = await import("../../crypto.ts");
    const konten = [{ uid: "a", iban: IBAN, name: "Tagesgeld", bankAccountId: kontoId, syncedTo: "2026-11-10", identificationHash: "hash-a" }];
    const [zeile] = await sql<{ id: string }[]>`insert into bank_connections (aspsp_name, aspsp_country, psu_type, status, ciphertext, accounts, valid_until)
      values ('Testbank', 'DE', 'business', 'aktiv', ${encrypt(Buffer.from("sitzung"))}, ${JSON.stringify(konten)}::jsonb, '2027-06-30') returning id`;
    await aufnahme();
    expect((await bank.syncConnection(ACTOR, zeile!.id, "2026-11-25")).error).toBeNull();
    beimAnbieter = new Error("503");
    expect((await bank.syncConnection(ACTOR, zeile!.id, "2026-12-01")).error).toContain("503");
    expect(await blick()).toEqual({ bekanntBis: "2026-11-25", hinweise: ["Der Vergleich reicht bis 25.11.2026, so weit gehen die Umsätze von Tagesgeld."] });
    beimAnbieter = [];
    expect((await bank.syncConnection(ACTOR, zeile!.id, "2026-12-01")).error).toBeNull();
    expect(await blick()).toEqual({ bekanntBis: "2026-11-30", hinweise: [] });
  });

  it("neuer Zugang mit leerem Abruf am Starttag: ohne vollständigen Tag zählt der Vortag nicht als bekannt (#4137)", async () => {
    const konto = await bank.createProviderAccount(ACTOR, { name: "Shop", provider: "stripe" });
    await sql`insert into bank_opening_balances (bank_account_id, cutoff, amount, kind, source, decided_by)
      values (${konto.id}, '2026-10-31', 0, 'set', 'eingabe', 'test')`;
    const { id } = await psp.speichereVerbindung(ACTOR, {
      provider: "stripe",
      name: "Shop",
      bankAccountId: konto.id,
      fetchFrom: "2026-11-20",
      eingabe: zugaenge.stripe,
    });
    await aufnahme();
    const vorher = await blick();
    expect(await abrufen(id, "2026-11-20")).toMatchObject({ error: null, added: 0 });
    expect(await blick()).toEqual(vorher);
  });
});
