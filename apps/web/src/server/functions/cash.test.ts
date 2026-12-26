import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../test-db.ts";

// Die Server-Funktion ohne Middleware: ruft den Handler direkt auf
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));

describe.skipIf(!testDatabaseUrl)("Kasse zählen: Barbelege, die im Kassenbuch fehlen (Postgres, #3364)", () => {
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("nennt auch einen Beleg, der auf den Umrechnungskurs wartet, aber keinen von der Bank", async () => {
    await leeren(sql)`truncate documents, cash_entries cascade`;
    await sql`insert into documents (filename, mime_type, size, sha256, supplier_name, payment, status, currency)
      values ('a.pdf', 'application/pdf', 1, 'zaehlen-wartend', 'Hotel Zürich', 'kasse', 'wartend', 'CHF'),
             ('b.pdf', 'application/pdf', 1, 'zaehlen-bank', 'Bank GmbH', 'bank', 'neu', 'EUR')`;
    const { getCashCountForm } = await import("./cash.ts");
    const form = await getCashCountForm();
    expect(form.missingCount).toBe(1);
    expect(form.missingDocuments.map((d) => d.supplierName)).toEqual(["Hotel Zürich"]);
  });
});
