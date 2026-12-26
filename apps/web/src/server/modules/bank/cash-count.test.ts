import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Kasse zählen (#3364) */

/** Angaben, aus denen zuletzt ein Protokoll entstand; das PDF selbst baut weiter die echte Funktion */
const pdf = vi.hoisted(() => ({ notes: [] as string[] }));
vi.mock("@haben/dokumente", async (original) => {
  const echt = await original<typeof import("@haben/dokumente")>();
  return {
    ...echt,
    buildCashCountPdf: (report: Parameters<typeof echt.buildCashCountPdf>[0]) => {
      pdf.notes = report.counts.map((row) => row.note);
      return echt.buildCashCountPdf(report);
    },
  };
});

describe.skipIf(!testDatabaseUrl)("Kasse zählen (Postgres, #3364)", () => {
  let cash: typeof import("./index.ts");
  let count: typeof import("./cash-count.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const today = "2026-10-04";
  const jahr = { von: "2026-01-01", bis: "2026-12-31" };
  /** 100 € und drei Münzen zu 10 ct */
  const pieces = [
    { value: 10_000, count: 1 },
    { value: 10, count: 3 },
  ];

  const einlage = (amount: number) => cash.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount }, today);
  /** Eine Zählung zu einem bestimmten Zeitpunkt; über createCashCount zählt immer die Uhr der Datenbank */
  async function zaehlungAm(countedAt: string, note = "") {
    const [row] = await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', ${actor}, true)`;
      return tx`insert into cash_counts (counted_at, created_by, pieces, counted, expected, note) values (${countedAt}, ${actor}, '[]', 0, 0, ${note}) returning id`;
    });
    return row!.id as string;
  }

  /** Eröffnung im SKR03 mit 70 € in der Kasse */
  const eroeffnung = (date: string) =>
    sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', ${actor}, true)`;
      const [entry] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values (${date}, 'Eröffnung', 'eroeffnung', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${entry!.id}, '1000', 7000, 0), (${entry!.id}, '9000', 0, 7000)`;
      await tx`update journal_entries set locked_at = now() where id = ${entry!.id}`;
    });

  beforeAll(async () => {
    sql = await setupTestDb();
    cash = await import("./index.ts");
    count = await import("./cash-count.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate cash_counts, cash_entries, journal_lines, journal_entries, company, "user" cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'SKR03')`;
    await sql`insert into "user" (id, name, email, email_verified) values (${actor}, 'Max Mustermann', 'max@example.com', true)`;
  });

  it("speichert Stückelung, Summe, Bestand laut Kassenbuch, Zeitpunkt und Person, ohne etwas zu buchen", async () => {
    await einlage(12_000);
    const vorher = await sql`select (select count(*) from cash_entries) as kasse, (select count(*) from journal_entries) as journal`;
    const start = Date.now();
    const { id } = await cash.createCashCount(actor, { pieces, expected: 12_000, note: " Beleg fehlt noch " });
    const [zeile] = await cash.cashCounts({ von: "2000-01-01", bis: "2099-12-31" });
    expect(await cash.latestCashCount()).toEqual(zeile);
    expect(zeile).toMatchObject({ id, countedBy: "Max Mustermann", pieces, counted: 10_030, expected: 12_000, lastCashNumber: 1, note: "Beleg fehlt noch" });
    expect(Math.abs(zeile!.countedAt.getTime() - start)).toBeLessThan(60_000);
    expect(await sql`select (select count(*) from cash_entries) as kasse, (select count(*) from journal_entries) as journal`).toEqual(vorher);
  });

  it("eine leere Kasse ohne Kassenbuch lässt sich zählen", async () => {
    await cash.createCashCount(actor, { pieces: [], expected: 0 });
    expect(await cash.latestCashCount()).toMatchObject({ counted: 0, expected: 0, lastCashNumber: null, note: "" });
  });

  it("lehnt ab, wenn sich der Bestand seit dem Öffnen der Seite geändert hat", async () => {
    await einlage(12_000);
    await einlage(500);
    await expect(cash.createCashCount(actor, { pieces, expected: 12_000 })).rejects.toThrow(/Bestand laut Kassenbuch.*125,00/);
    expect(await cash.latestCashCount()).toBeNull();
  });

  it("zählt den Kassenbestand aus einer Eröffnung mit", async () => {
    await eroeffnung("2026-01-01");
    await einlage(3_000);
    expect((await cash.cashBook(2026)).current).toBe(10_000);
    await cash.createCashCount(actor, { pieces, expected: 10_000 });
    expect(await cash.latestCashCount()).toMatchObject({ expected: 10_000 });
  });

  it.each([
    ["einen Wert, den es nicht gibt", [{ value: 300, count: 1 }]],
    ["eine negative Anzahl", [{ value: 100, count: -1 }]],
    ["eine halbe Münze", [{ value: 100, count: 1.5 }]],
    ["eine zu große Anzahl", [{ value: 100, count: 100_000 }]],
    [
      "denselben Schein zweimal",
      [
        { value: 500, count: 1 },
        { value: 500, count: 2 },
      ],
    ],
  ])("lehnt %s ab", async (_, falsch) => {
    await expect(cash.createCashCount(actor, { pieces: falsch, expected: 0 })).rejects.toThrow();
    expect(await cash.latestCashCount()).toBeNull();
  });

  it("lässt sich auch in der Datenbank nicht ändern oder löschen und steht im Änderungsprotokoll", async () => {
    const { id } = await cash.createCashCount(actor, { pieces, expected: 0 });
    expect(await sql`select actor, action from audit_log where table_name = 'cash_counts' and row_id = ${id}`).toEqual([{ actor, action: "INSERT" }]);
    await expect(sql`update cash_counts set note = 'anders'`).rejects.toThrow();
    await expect(sql`delete from cash_counts`).rejects.toThrow();
    await expect(sql`truncate cash_counts`).rejects.toThrow();
  });

  it("wartet auf die Sperre der Kasse, die jede Kassenzeile nimmt", async () => {
    let ergebnis: Promise<unknown> = Promise.resolve();
    const wartet = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('haben.kasse'))`;
      ergebnis = cash.createCashCount(actor, { pieces, expected: 0 });
      return Promise.race([ergebnis.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), 500))]);
    });
    await ergebnis;
    expect(wartet).toBe(true);
  });

  it("ordnet nach dem Tag in Deutschland, die neueste zuerst", async () => {
    await zaehlungAm("2025-12-31T22:59:00Z", "Silvester 23:59");
    await zaehlungAm("2025-12-31T23:01:00Z", "Neujahr 00:01");
    await zaehlungAm("2026-06-01T10:00:00Z", "Juni");
    expect((await cash.cashCounts(jahr)).map((z) => z.note)).toEqual(["Juni", "Neujahr 00:01"]);
    expect((await cash.cashCounts({ von: "2025-01-01", bis: "2025-12-31" })).map((z) => z.note)).toEqual(["Silvester 23:59"]);
    expect(await cash.latestCashCount()).toMatchObject({ note: "Juni" });
  });

  it("Jahresarchiv: eine Datei mit allen Zählungen des Kalenderjahres, auch ohne Kassenbuch", async () => {
    const { bookingFiles } = await import("../archiv/export-bookings.ts");
    const pfade = async (year: number) => {
      const paths: string[] = [];
      for await (const f of bookingFiles(year, false, [], today)) paths.push(f.path);
      return paths.filter((path) => path.startsWith("kasse/"));
    };
    await zaehlungAm("2026-03-01T10:00:00Z");
    await zaehlungAm("2026-06-01T10:00:00Z");
    expect(await pfade(2026)).toEqual(["kasse/zaehlprotokolle.pdf"]);
    expect(await pfade(2025)).toEqual([]);
  });

  it("Jahresarchiv: die Protokolle in der Reihenfolge der Zählung, das älteste zuerst", async () => {
    await zaehlungAm("2026-06-01T10:00:00Z", "Juni");
    await zaehlungAm("2026-03-01T10:00:00Z", "März");
    (await count.cashCountsPdf(2026, "2026-12-31"))!();
    expect(pdf.notes).toEqual(["März", "Juni"]);
  });

  it("nennt nach einem Wechsel des Kontenrahmens das Kassenkonto, mit dem das Jahr gebucht ist", async () => {
    await eroeffnung("2025-01-01");
    await sql`update company set kontenrahmen = 'SKR04'`;
    await zaehlungAm("2025-06-01T10:00:00Z");
    const report = await count.cashCountReport(await cash.cashCounts({ von: "2025-01-01", bis: "2025-12-31" }), "2026-01-10");
    expect(report.counts.map((row) => row.account)).toEqual(["1000 (SKR03)"]);
  });

  it.each([
    ["SKR03", "1000"],
    ["SKR04", "1600"],
  ])("Protokoll als PDF: Kassenkonto aus dem %s", async (kontenrahmen, konto) => {
    await sql`update company set kontenrahmen = ${kontenrahmen}`;
    const { id } = await cash.createCashCount(actor, { pieces, expected: 0 });
    const report = await count.cashCountReport(await cash.cashCounts({ von: "2000-01-01", bis: "2099-12-31" }), today);
    expect(report).toMatchObject({
      firma: "Testfirma",
      stand: today,
      counts: [{ countedBy: "Max Mustermann", counted: 10_030, account: `${konto} (${kontenrahmen})` }],
    });
    const file = await cash.cashCountFile(id, today);
    expect(file!.filename).toMatch(/^Zaehlprotokoll-Kasse-\d{4}-\d{2}-\d{2}-Testfirma\.pdf$/);
    expect(await cash.cashCountFile(crypto.randomUUID(), today)).toBeNull();
  });
});
