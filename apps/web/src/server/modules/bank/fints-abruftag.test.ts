import { type FintsTestbank, startFintsTestbank } from "@haben/import/fints-testbank";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fetchFromFields, storedFetchFrom } from "../../../lib/bank-connect.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const PRODUKT = "HABENTESTPRODUKT01";
const ACTOR = "test-user";
const BLZ = "12030000";
const GIRO = "DE02120300000000202051";
const RUECKLAGE = "DE12500105170648489890";
const STEUER = "DE91100000000123456789";
/** Umzug zum 1. Juli: Was davor liegt, steht in der alten Buchhaltung */
const UMZUG = "2026-07-01";
const HEUTE = "2026-10-21";

/** „Zugang ändern“ bei FinTS behält den Tag aus „Umsätze abrufen ab“ (#4211) */
describe.skipIf(!testDatabaseUrl)("„Zugang ändern“ mit gewähltem Abruftag (Postgres)", () => {
  let fints: typeof import("./fints.ts");
  let vorgang: typeof import("./fints-vorgang.ts");
  let sql: postgres.Sql;
  let bank: FintsTestbank;

  beforeAll(async () => {
    sql = await setupTestDb();
    process.env.FINTS_PRODUKT_ID = PRODUKT;
    fints = await import("./fints.ts");
    vorgang = await import("./fints-vorgang.ts");
  });

  beforeEach(async () => {
    await leeren(sql)`truncate fints_connections, import_sources, bank_transactions, bank_imports, bank_accounts cascade`;
    bank = await startFintsTestbank({
      produktId: PRODUKT,
      blz: BLZ,
      bankname: "Umzugsbank",
      konten: [
        { iban: GIRO, nummer: "0000202051", name: "Girokonto" },
        { iban: RUECKLAGE, nummer: "0648489890", name: "Rücklage" },
        { iban: STEUER, nummer: "0123456789", name: "Steuerkonto" },
      ],
      umsaetze: {
        [GIRO]: [
          { tag: "2026-03-31", betrag: "12,00", name: "Bank", zweck: "Zinsen", ref: "G1" },
          { tag: "2026-08-03", betrag: "100,00", name: "Kunde AG", zweck: "RE-2026-0101", ref: "G2" },
        ],
      },
    });
  });

  afterEach(() => bank.schliessen());
  afterAll(() => sql?.end());

  /** Der Tag, mit dem „Zugang ändern“ das Formular öffnet; null ohne Verbindung */
  async function imFormular(heute = HEUTE) {
    const [verbindung] = await fints.listFintsConnections();
    return verbindung ? storedFetchFrom(verbindung.accounts, heute) : null;
  }
  /** Schickt das Formular bis zum ersten Abruf der gewählten Konten ab; ohne gewaehlt bleibt der Tag darin stehen */
  async function absenden(konten: string[], gewaehlt?: string, hinzufuegen = false) {
    const vorbelegt = hinzufuegen ? null : await imFormular();
    const tag = gewaehlt ?? vorbelegt ?? "2026-01-01";
    const zugang = { blz: BLZ, url: bank.url, benutzer: "max", pin: "12345", ...fetchFromFields(tag, vorbelegt, HEUTE) };
    const wahl = await fints.fintsVerbinden(ACTOR, zugang, HEUTE);
    if (wahl.art !== "verfahren") throw new Error(`Verfahren erwartet, nicht ${wahl.art}`);
    const schritt = await vorgang.vorgangFortsetzen(ACTOR, wahl.vorgang, { verfahren: 921 });
    if (schritt.art !== "konten") throw new Error(`Kontenwahl erwartet, nicht ${schritt.art}`);
    return vorgang.vorgangFortsetzen(ACTOR, schritt.vorgang, { konten });
  }
  /** Verbinden, bei der TAN für die Umsätze abgebrochen: Der Zugang ist gespeichert, abgerufen ist noch nichts */
  async function abgebrochen(konten: string[], gewaehlt?: string) {
    bank.zustand.scaBeiUmsaetzen = true;
    const tan = await absenden(konten, gewaehlt);
    bank.zustand.scaBeiUmsaetzen = false;
    if (tan.art !== "tan") throw new Error(`TAN erwartet, nicht ${tan.art}`);
    vorgang.vorgangVerwerfen(ACTOR, tan.vorgang);
  }
  /** Erster Tag der Abrufe je Konto */
  async function abrufTage(arbeit: () => Promise<unknown>) {
    const vorher = bank.zustand.anfragen.length;
    await arbeit();
    return Object.fromEntries(bank.zustand.anfragen.slice(vorher).flatMap((a) => (a.segmente.includes("HKKAZ") ? [[a.iban, a.von]] : [])));
  }
  const buchungstage = async () => (await sql`select booking_date::text as tag from bank_transactions order by 1`).map((r) => r.tag);
  /** Umsätze aus einer Datei, der letzte am Tag bis */
  async function datei(iban: string, bis: string) {
    await sql`insert into bank_accounts (name, iban) values ('Aus Datei', ${iban}) on conflict do nothing`;
    await sql`
      with datei as (
        insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped)
        select id, 'umsaetze.csv', 'datei', 'csv', ${bis}, ${bis}, 1, 0 from bank_accounts where iban = ${iban} returning id, bank_account_id)
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, purpose, dedup_hash)
      select bank_account_id, id, ${bis}, 500, 'Aus einer Datei', 'datei' from datei`;
  }

  it("beginnt nach abgebrochenem erstem Abruf am 1. Juli statt am 1. Januar, auch nach mehreren Versuchen", async () => {
    await abgebrochen([GIRO], UMZUG);
    await abgebrochen([GIRO]);
    expect(await abrufTage(() => absenden([GIRO]))).toEqual({ [GIRO]: UMZUG });
    expect(await buchungstage()).toEqual(["2026-08-03"]);
  });

  it("zeigt bei einem schon abgerufenen Konto dessen Tag und nimmt ihn für ein Konto, das dazukommt", async () => {
    await absenden([GIRO], UMZUG);
    expect(await imFormular()).toBe(UMZUG);
    expect(await abrufTage(() => absenden([GIRO, RUECKLAGE]))).toEqual({ [GIRO]: "2026-10-14", [RUECKLAGE]: UMZUG });
    expect(await buchungstage()).toEqual(["2026-08-03"]);
  });

  it.each([
    ["ein anderer Tag", "2026-09-01"],
    ["der Jahresbeginn", "2026-01-01"],
  ])("nimmt den Tag, den die Person dort neu wählt: %s", async (_fall, gewaehlt) => {
    await abgebrochen([GIRO], UMZUG);
    await abgebrochen([GIRO], gewaehlt);
    expect(await imFormular()).toBe(gewaehlt);
    expect(await abrufTage(() => absenden([GIRO]))).toEqual({ [GIRO]: gewaehlt });
  });

  it("behält den Tag, wenn die Person das Feld leert, auch bei einem wieder angehakten Konto", async () => {
    await abgebrochen([RUECKLAGE], UMZUG);
    expect(await abrufTage(() => absenden([RUECKLAGE], ""))).toEqual({ [RUECKLAGE]: UMZUG });
    await absenden([STEUER], "2026-09-01");
    expect(await abrufTage(() => absenden([STEUER, RUECKLAGE], ""))).toMatchObject({ [RUECKLAGE]: UMZUG });
  });

  it("schließt ohne gewählten Tag weiter an Umsätze aus einer Datei an", async () => {
    await abgebrochen([GIRO]);
    await datei(GIRO, "2025-12-10");
    expect(await imFormular()).toBe("2026-01-01");
    expect(await abrufTage(() => absenden([GIRO]))).toEqual({ [GIRO]: "2025-12-11" });
  });

  describe("mehrere Konten mit verschiedenen Tagen", () => {
    it("schließt bei einem Konto, das dazukommt, an dessen Datei an, und jedes behält nach einem Abbruch seinen Tag", async () => {
      await absenden([GIRO], "2026-09-01");
      await datei(RUECKLAGE, "2026-06-30");
      await abgebrochen([GIRO, RUECKLAGE, STEUER]);
      expect(await imFormular()).toBe("2026-09-01");
      expect(await abrufTage(() => absenden([GIRO, RUECKLAGE, STEUER]))).toMatchObject({ [RUECKLAGE]: "2026-07-01", [STEUER]: "2026-09-01" });
      expect(await imFormular()).toBe("2026-09-01");
      // Auch nach einem weiteren „Zugang ändern“ und wieder angehakt gilt der Tag nach der Datei nicht als gewählt
      await absenden([GIRO, RUECKLAGE]);
      expect(await imFormular()).toBe("2026-09-01");
      await absenden([GIRO]);
      await absenden([GIRO, RUECKLAGE]);
      expect(await imFormular()).toBe("2026-09-01");
    });

    it("merkt sich den Tag im Formular, wenn die Datei des Kontos darüber hinausreicht", async () => {
      await absenden([GIRO], UMZUG);
      await datei(RUECKLAGE, "2026-08-31");
      expect(await abrufTage(() => absenden([GIRO, RUECKLAGE]))).toMatchObject({ [RUECKLAGE]: "2026-09-01" });
      await absenden([RUECKLAGE]);
      expect(await imFormular()).toBe(UMZUG);
    });

    it("beginnt auch bei einer Datei am Tag, den die Person dafür wählt", async () => {
      await absenden([GIRO], "2026-09-01");
      await datei(RUECKLAGE, "2026-06-30");
      expect(await abrufTage(() => absenden([GIRO, RUECKLAGE], "2026-08-01"))).toMatchObject({ [RUECKLAGE]: "2026-08-01" });
    });

    it.each([
      ["am gewählten Tag", UMZUG],
      ["am Jahresbeginn", "2026-01-01"],
    ])("lässt bei einem wieder angehakten Konto ohne Umsätze keine Lücke, wenn es %s begann, auch nach einem Abbruch", async (_fall, begann) => {
      await absenden([RUECKLAGE], begann);
      await absenden([STEUER], "2026-09-01");
      await abgebrochen([STEUER, RUECKLAGE]);
      expect(await imFormular()).toBe("2026-09-01");
      expect(await abrufTage(() => absenden([STEUER, RUECKLAGE]))).toMatchObject({ [RUECKLAGE]: begann });
    });

    it("nimmt den neu gewählten Jahresbeginn auch für ein wieder angehaktes Konto, auch nach einem Abbruch", async () => {
      await absenden([GIRO, RUECKLAGE], UMZUG);
      await absenden([GIRO]);
      await abgebrochen([GIRO, RUECKLAGE], "2026-01-01");
      expect(await imFormular()).toBe("2026-01-01");
      expect(await abrufTage(() => absenden([GIRO, RUECKLAGE]))).toMatchObject({ [RUECKLAGE]: "2026-01-01" });
    });

    it("zeigt im neuen Jahr dessen Beginn, wenn nie jemand einen Tag gewählt hat", async () => {
      await absenden([GIRO]);
      await absenden([RUECKLAGE]);
      await absenden([GIRO]);
      expect(await imFormular("2027-02-01")).toBe("2027-01-01");
    });

    it("lässt den Tag eines schon abgerufenen Kontos, wenn ein anderes auf seinen ersten Abruf wartet", async () => {
      await absenden([GIRO]);
      await abgebrochen([GIRO, STEUER], "2026-09-01");
      expect(await imFormular()).toBe("2026-09-01");
      await absenden([GIRO, STEUER]);
      expect(await imFormular()).toBe("2026-01-01");
    });

    it("kennt den gewählten Tag eines wieder angehakten Kontos weiter, auch wenn davor eine Datei endet", async () => {
      await datei(RUECKLAGE, "2026-06-15");
      await absenden([GIRO, RUECKLAGE], UMZUG);
      await absenden([GIRO]);
      expect(await abrufTage(() => absenden([GIRO, RUECKLAGE]))).toMatchObject({ [RUECKLAGE]: UMZUG });
      await absenden([RUECKLAGE]);
      expect(await imFormular()).toBe(UMZUG);
    });

    it("hält nach „Trennen“ und neuem Verbinden den Tag nach einer Datei nicht für gewählt", async () => {
      await datei(GIRO, "2026-06-30");
      await absenden([GIRO]);
      await fints.removeFintsConnection(ACTOR, (await fints.listFintsConnections())[0]!.id);
      await absenden([GIRO]);
      expect(await imFormular()).toBe("2026-01-01");
      expect(await abrufTage(() => absenden([GIRO, STEUER]))).toMatchObject({ [STEUER]: "2026-01-01" });
    });

    it("holt bei einem wieder angehakten Konto nichts vor dem früheren Abruf, auch wenn seitdem eine ältere Datei dazukam", async () => {
      await absenden([RUECKLAGE]);
      await datei(RUECKLAGE, "2025-05-01");
      await absenden([GIRO]);
      expect(await abrufTage(() => absenden([GIRO, RUECKLAGE]))).toMatchObject({ [RUECKLAGE]: "2026-01-01" });
    });

    it("nimmt bei „Bank hinzufügen“ den Tag aus dem Formular, auch bei einer Datei und einem bekannten Zugang", async () => {
      await datei(RUECKLAGE, "2026-06-30");
      expect(await abrufTage(() => absenden([RUECKLAGE], "2026-09-01", true))).toEqual({ [RUECKLAGE]: "2026-09-01" });
      await abgebrochen([GIRO], UMZUG);
      expect(await abrufTage(() => absenden([GIRO], undefined, true))).toEqual({ [GIRO]: "2026-01-01" });
    });

    it("nimmt den Tag im Formular auch für ein Konto, das ohne gewählten Tag bei einem anderen Zugang wartet", async () => {
      await abgebrochen([STEUER]);
      await sql`update fints_connections set login = 'erika'`;
      await absenden([GIRO], UMZUG, true);
      expect(await abrufTage(() => absenden([GIRO, STEUER]))).toMatchObject({ [STEUER]: UMZUG });
    });

    it("übergeht ein ausgeschlossenes Konto, das noch nie abgerufen wurde", async () => {
      await absenden([GIRO], UMZUG);
      await abgebrochen([GIRO, STEUER], "2026-10-01");
      expect(await imFormular()).toBe("2026-10-01");
      await sql`update bank_accounts set excluded_at = now() where iban = ${STEUER}`;
      expect(await imFormular()).toBe(UMZUG);
    });
  });
});
