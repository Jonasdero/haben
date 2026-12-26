import { camtBericht, type FintsTestbank, startFintsTestbank } from "@haben/import/fints-testbank";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bankkontoStand } from "../../../lib/kontenkarten.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const PRODUKT = "HABENTESTPRODUKT01";
const ACTOR = "test-user";
const IBAN = "DE02120300000000202051";

const RECHNUNG = { tag: "2026-10-05", betrag: "100,00", name: "Muster GmbH", iban: "DE89370400440532013000", zweck: "Rechnung RE-2026-0042", ref: "A1" };
const TELEFON = { tag: "2026-10-20", betrag: "-49,99", name: "Telekom", zweck: "Telefon 10/2026", ref: "A2" };
const PORTO = { tag: "2026-10-24", betrag: "-5,00", name: "Post", zweck: "Porto", ref: "A3" };
const STROM = { tag: "2026-10-25", betrag: "-30,00", name: "Stadtwerke", zweck: "Strom", ref: "A4" };

const ohneBuchungstag = (xml: string, tag: string) => xml.replace(`<BookgDt><Dt>${tag}</Dt></BookgDt>`, "");

/**
 * Eine Bank, die in CAMT mit Saldo Buchungstage weglässt oder Vorgemerktes mitschickt, gegen die nachgebaute Bank
 * (@haben/import/fints-testbank). Die Fälle bauen aufeinander auf, wie die Abrufe Tag für Tag.
 */
describe.skipIf(!testDatabaseUrl)("Kontoabruf über FinTS mit CAMT und Saldo (Postgres)", () => {
  let abruf: typeof import("./fints-abruf.ts");
  let konten: typeof import("./accounts.ts");
  let sql: postgres.Sql;
  let bank: FintsTestbank;

  const umsaetze = async () =>
    (await sql`select booking_date::text as tag, amount::int as betrag from bank_transactions order by booking_date`).map((u) => [u.tag, u.betrag]);
  const kontostand = async () => bankkontoStand((await konten.listAccounts())[0]!);

  /** Abruf an diesem Tag; die Bank schickt einen Bericht mit Saldo zu diesem Tag */
  async function abrufen(today: string, buchungen: (typeof PORTO)[], aendern: (xml: string) => string = (xml) => xml) {
    bank.zustand.camtXml = { [IBAN]: [aendern(camtBericht(IBAN, { saldo: "100,00", tag: today, buchungen }))] };
    const [verbindung] = await sql`select id from fints_connections`;
    const schritt = await abruf.fintsAbrufen(ACTOR, verbindung!.id, today);
    if (schritt.art !== "fertig") throw new Error("Abruf ohne TAN erwartet");
    return schritt;
  }

  beforeAll(async () => {
    sql = await setupTestDb();
    process.env.FINTS_PRODUKT_ID = PRODUKT;
    bank = await startFintsTestbank({ produktId: PRODUKT, bankname: "Testbank", konten: [{ iban: IBAN, nummer: "0000202051", name: "Girokonto" }] });
    bank.zustand.camt = true;
    abruf = await import("./fints-abruf.ts");
    konten = await import("./accounts.ts");
  });

  afterAll(async () => {
    await bank?.schliessen();
    await sql?.end();
  });

  it("holt beim Verbinden Umsätze und Kontostand", async () => {
    const fints = await import("./fints.ts");
    const vorgang = await import("./fints-vorgang.ts");
    bank.zustand.camtXml = { [IBAN]: [camtBericht(IBAN, { saldo: true, tag: "2026-10-19", buchungen: [RECHNUNG] })] };
    const wahl = await fints.fintsVerbinden(ACTOR, { blz: "12030000", url: bank.url, benutzer: "max", pin: "12345" }, "2026-10-19");
    if (wahl.art !== "verfahren") throw new Error("Verfahren erwartet");
    expect(await vorgang.vorgangFortsetzen(ACTOR, wahl.vorgang, { verfahren: 921 })).toMatchObject({ art: "fertig", ok: true, neu: 1 });
    expect(await kontostand()).toBe(10000);
  });

  it("legt einen Umsatz ohne Buchungstag über mehrere Abruftage nur einmal an, mit der Wertstellung als Tag", async () => {
    const ohneTag = (xml: string) => ohneBuchungstag(xml, TELEFON.tag);
    expect(await abrufen("2026-10-20", [TELEFON], ohneTag)).toMatchObject({ ok: true, neu: 1 });
    expect(await abrufen("2026-10-21", [TELEFON], ohneTag)).toMatchObject({ ok: true, neu: 0 });
    // Auch wenn die Bank den Buchungstag nachreicht, solange er der Wertstellung entspricht
    expect(await abrufen("2026-10-23", [TELEFON])).toMatchObject({ ok: true, neu: 0 });
    expect(await umsaetze()).toEqual([
      ["2026-10-05", 10000],
      ["2026-10-20", -4999],
    ]);
  });

  it("holt die übrigen Umsätze, wenn einem beide Tage fehlen, und meldet ihn beim Abruf", async () => {
    const ohneTage = (xml: string) => ohneBuchungstag(xml, PORTO.tag).replace(`<ValDt><Dt>${PORTO.tag}</Dt></ValDt>`, "");
    expect(await abrufen("2026-10-25", [TELEFON, PORTO, STROM], ohneTage)).toMatchObject({
      ok: true,
      neu: 1,
      hinweise: ["Umsatz A3 ohne gültiges Datum oder Betrag übersprungen."],
    });
    expect((await umsaetze()).at(-1)).toEqual(["2026-10-25", -3000]);
    const [lauf] = await sql`select ergebnis, meldung from abruf_laeufe order by id desc limit 1`;
    expect(lauf).toEqual({ ergebnis: "teilweise", meldung: "Umsatz A3 ohne gültiges Datum oder Betrag übersprungen." });

    // Nennt die Bank die Tage, kommt er mit dem nächsten Abruf
    expect(await abrufen("2026-10-26", [TELEFON, PORTO, STROM])).toMatchObject({ ok: true, neu: 1, hinweise: [] });
    expect(await kontostand()).toBe(1501);
  });

  it("macht einen Abruf nicht unvollständig, wenn nur der Kontostand nicht passt", async () => {
    const alterSaldo = (xml: string) => xml.replace(/<Dt>2026-10-26<\/Dt>(?=<\/Dt><\/Bal>)/g, "<Dt>2026-10-01</Dt>");
    expect(await abrufen("2026-10-26", [TELEFON, PORTO, STROM], alterSaldo)).toMatchObject({ ok: true, neu: 0, hinweise: [] });
    const [letzter] = await sql`select warnings from bank_imports order by created_at desc limit 1`;
    expect(letzter!.warnings).toEqual([expect.stringContaining("Der Kontostand vom 2026-10-01 passt nicht")]);
  });

  it("legt einen vorgemerkten Umsatz erst an, wenn er gebucht ist, mit Tag und Text der Buchung", async () => {
    const bisher = [TELEFON, PORTO, STROM];
    const vorgemerkt = { ...STROM, tag: "2026-10-27", betrag: "-1,00", zweck: "Vormerkung", ref: "A5" };
    // Der letzte Umsatz ist vorgemerkt, und nur der verfügbare Saldo enthält ihn
    const mitVormerkung = (xml: string) => {
      const ab = xml.lastIndexOf("<Cd>BOOK</Cd>");
      return (xml.slice(0, ab) + xml.slice(ab).replace("BOOK", "PDNG")).replace("<Cd>CLBD</Cd>", "<Cd>CLAV</Cd>");
    };
    expect(await abrufen("2026-10-27", [...bisher, vorgemerkt], mitVormerkung)).toMatchObject({ ok: true, neu: 0 });
    expect(await umsaetze()).toHaveLength(4);
    const vormerkungen = () => sql`select booking_date::text as tag, amount::int as betrag, pending_purpose as purpose from bank_pending_transactions`;
    const gesehen = [{ tag: "2026-10-27", betrag: -100, purpose: "Vormerkung" }];
    expect(await vormerkungen()).toEqual(gesehen);

    // Verlangt die Bank nachts eine TAN, gleicht kein Abruf mehr ab: Die Vormerkung geht, bis einer wieder gelingt
    bank.zustand.scaBeiUmsaetzen = true;
    await abruf.runDueFintsSyncs(new Date(Date.now() + 2 * 86_400_000));
    bank.zustand.scaBeiUmsaetzen = false;
    expect(await sql`select status from fints_connections`).toEqual([{ status: "tan" }]);
    expect(await vormerkungen()).toEqual([]);
    expect(await abrufen("2026-10-28", [...bisher, vorgemerkt], mitVormerkung)).toMatchObject({ ok: true, neu: 0 });
    expect(await vormerkungen()).toEqual(gesehen);
    // Unverändert beim nächsten Abruf: Die Zeile bleibt, der Stand ist der des Abrufs
    const [angelegt] = await sql`select id, extract(epoch from created_at)::float * 1000 as zeit from bank_pending_transactions`;
    await abrufen("2026-10-28", [...bisher, vorgemerkt], mitVormerkung);
    const [gelistet] = await (await import("./vormerkungen.ts")).listVormerkungen([(await konten.listAccounts())[0]!.id], "alle", "");
    expect(gelistet!.id).toBe(angelegt!.id);
    expect(new Date(gelistet!.stand).getTime()).toBeGreaterThan(angelegt!.zeit);

    const gebucht = { ...vorgemerkt, tag: "2026-10-29", zweck: "Entgelt" };
    expect(await abrufen("2026-10-29", [...bisher, gebucht])).toMatchObject({ ok: true, neu: 1 });
    expect((await umsaetze()).slice(4)).toEqual([["2026-10-29", -100]]);
    expect(await vormerkungen()).toEqual([]);
    expect(await kontostand()).toBe(1401);
  });

  it("löscht Vormerkungen beim abgelehnten Zugang und meldet ein unlesbares Feld (#1394)", async () => {
    const vormerken = () => sql`insert into bank_pending_transactions (bank_account_id, amount) select id, -100 from bank_accounts where iban = ${IBAN}`;
    const status = async () => [(await sql`select status from fints_connections`)[0]!.status, (await sql`select id from bank_pending_transactions`).length];
    await vormerken();
    bank.zustand.pins = ["54321"];
    await abrufen("2026-10-30", [TELEFON]);
    expect(await status()).toEqual(["fehler", 0]);
    bank.zustand.pins = ["12345"];
    bank.zustand.camtNichtGebucht = { [IBAN]: ["<Document>"] };
    const schritt = await abrufen("2026-10-30", [TELEFON]);
    expect(schritt.hinweise).toEqual([expect.stringContaining("Vorgemerkte Umsätze der Bank konnte Haben nicht lesen")]);
    bank.zustand.camtNichtGebucht = {};
  });

  it("löscht die Vormerkungen beim Trennen (#1394)", async () => {
    await sql`insert into bank_pending_transactions (bank_account_id, amount) select id, -100 from bank_accounts where iban = ${IBAN}`;
    const [verbindung] = await sql`select id from fints_connections`;
    await (await import("./fints.ts")).removeFintsConnection(ACTOR, verbindung!.id);
    expect(await sql`select id from bank_pending_transactions`).toHaveLength(0);
  });
});
