import { germanDay, kalenderjahr } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

vi.mock("@haben/dokumente", async (original) => ({
  ...(await original<typeof import("@haben/dokumente")>()),
  buildCashBookPdf: () => {
    throw new Error("Schrift fehlt");
  },
  buildCashCountPdf: () => {
    throw new Error("Schrift fehlt");
  },
}));

describe.skipIf(!testDatabaseUrl)("Jahresarchiv: PDF der Kasse nicht erstellbar (Postgres, #3363, #3364)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("das Archiv enthält die CSV und nennt die fehlenden PDFs", async () => {
    const { createCashCount, createCashEntry } = await import("../bank/index.ts");
    const { bookingFiles } = await import("./export-bookings.ts");
    await createCashEntry("test-user", { kind: "einlage", date: "2026-03-01", amount: 10_000 }, "2026-03-01");
    await createCashCount("test-user", { pieces: [], expected: 10_000 });
    // Die Zählung trägt die Uhrzeit der Datenbank
    const year = kalenderjahr(germanDay());
    const problems: string[] = [];
    const paths: string[] = [];
    for await (const file of bookingFiles(year, false, problems, `${year}-12-31`)) paths.push(file.path);
    expect(paths.filter((path) => path.startsWith("kasse/"))).toEqual(["kasse/kassenbuch.csv"]);
    expect(problems).toEqual([`Kassenbuch ${year}: PDF nicht erstellt – Schrift fehlt`, `Zählprotokolle ${year}: PDF nicht erstellt – Schrift fehlt`]);
  });
});
