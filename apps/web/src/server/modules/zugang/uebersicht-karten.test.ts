import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { KARTEN_AB_WERK, type Karte } from "../../../lib/uebersicht-karten.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Karten der Übersicht je Benutzer (#4067): gespeichert am Konto, ohne Wirkung auf andere, leer heißt „ab Werk“. */

const WAHL: Karte[] = [
  { id: "rechnungen", sichtbar: true },
  { id: "kennzahlen", sichtbar: true },
  { id: "voranmeldungen", sichtbar: false },
];

describe.skipIf(!testDatabaseUrl)("Karten der Übersicht (Postgres)", () => {
  let sql: postgres.Sql;
  let zugang: typeof import("./index.ts");
  const gespeichert = async (id: string) => (await sql`select overview_cards from "user" where id = ${id}`)[0]!.overview_cards;

  beforeAll(async () => {
    sql = await setupTestDb();
    zugang = await import("./index.ts");
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate "user" cascade`;
    // Zwei Konten; das zweite ohne Rolle, weil ein weiterer Inhaber eine Einladung braucht
    await sql`insert into "user" (id, name, email, role) values ('erika', 'Erika', 'erika@example.de', 'inhaber'), ('max', 'Max', 'max@example.de', null)`;
  });

  it("gelten ohne Wahl ab Werk, ohne dass etwas gespeichert ist", async () => {
    expect(await zugang.loadOverviewCards("erika")).toEqual(KARTEN_AB_WERK);
    expect(await gespeichert("erika")).toBeNull();
  });

  it("gelten nur für das Konto, das sie gespeichert hat; das Protokoll nennt es", async () => {
    await zugang.saveOverviewCards("erika", WAHL);
    expect(await zugang.loadOverviewCards("erika")).toEqual(WAHL);
    expect(await zugang.loadOverviewCards("max")).toEqual(KARTEN_AB_WERK);
    const [eintrag] = await sql`select actor, row_id from audit_log where table_name = 'user' and action = 'UPDATE' order by seq desc limit 1`;
    expect(eintrag).toEqual({ actor: "erika", row_id: "erika" });
  });

  it("merken sich auch nur ausgeblendete Karten, ohne neue Reihenfolge", async () => {
    const wahl = KARTEN_AB_WERK.map((karte) => ({ ...karte, sichtbar: karte.id !== "voranmeldungen" }));
    await zugang.saveOverviewCards("erika", wahl);
    expect(await zugang.loadOverviewCards("erika")).toEqual(wahl);
  });

  it("wie ab Werk gespeichert heißt zurückgesetzt, damit spätere Vorgaben gelten", async () => {
    await zugang.saveOverviewCards("erika", WAHL);
    await zugang.saveOverviewCards("erika", KARTEN_AB_WERK);
    expect(await gespeichert("erika")).toBeNull();
  });
});

describe("Karten der Übersicht: Eingabe", () => {
  it.each([
    ["eine Karte fehlt", WAHL.slice(1)],
    ["eine Karte steht doppelt", [WAHL[0], WAHL[0], WAHL[1]]],
    ["eine Karte ist unbekannt", [...WAHL.slice(1), { id: "zu-erledigen", sichtbar: false }]],
  ])("lehnt ab, wenn %s", async (_name, eingabe) => {
    const { overviewCardsSchema } = await import("./index.ts");
    expect(overviewCardsSchema.safeParse(eingabe).success).toBe(false);
    expect(overviewCardsSchema.safeParse(WAHL).success).toBe(true);
  });
});
