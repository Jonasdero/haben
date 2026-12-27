import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Standardkonto (#3755): höchstens eines je Installation, auch bei Zahlungsdienstleistern; Stilllegen und Ausschließen
 * nehmen die Wahl zurück, und die Datenbank lässt sie dort nicht zu. Jeder Schritt steht im Änderungsprotokoll.
 */

describe.skipIf(!testDatabaseUrl)("Standardkonto (Postgres, #3755)", () => {
  let bank: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate bank_accounts, company cascade`;
    await sql`insert into company (id, name, kontenrahmen) values (1, 'Nordlicht Software', 'SKR03')`;
  });

  const giro = () => bank.createAccount(actor, { name: "Geschäftskonto", iban: "DE89 3704 0044 0532 0130 00" });
  const depot = () => bank.createAccount(actor, { name: "Depot-Verrechnung", iban: "DE45 1203 0000 1234 5678 90" });
  const standard = async () => (await bank.listAccounts()).filter((a) => a.openByDefault).map((a) => a.name);

  it("ist anfangs nicht gesetzt, wechselt zum zuletzt gewählten Konto und lässt sich zurücknehmen", async () => {
    const [a, b] = [await giro(), await depot()];
    expect(await standard()).toEqual([]);

    await bank.setDefaultAccount(actor, { id: a.id, openByDefault: true });
    expect(await standard()).toEqual(["Geschäftskonto"]);
    await bank.setDefaultAccount(actor, { id: b.id, openByDefault: true });
    expect(await standard()).toEqual(["Depot-Verrechnung"]);
    await bank.setDefaultAccount(actor, { id: b.id, openByDefault: false });
    expect(await standard()).toEqual([]);

    const [eintrag] = await sql`select actor, old_value, new_value from audit_log where table_name = 'bank_accounts' order by id desc limit 1`;
    expect(eintrag).toMatchObject({ actor, old_value: { open_by_default: true }, new_value: { open_by_default: false } });
  });

  it("wartet beim Wechsel, ohne das neue Konto schon zu halten, sonst blockierte es sich mit der Automatik gegenseitig (#4057)", async () => {
    const [altes, neues] = [await giro(), await depot()].map((k) => k.id).toSorted();
    await bank.setDefaultAccount(actor, { id: altes!, openByDefault: true });
    const { wechsel } = await sql.begin(async (tx) => {
      const [sperre] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid from bank_accounts where id = ${altes!} for share`;
      const wechsel = bank.setDefaultAccount(actor, { id: neues!, openByDefault: true });
      const wartende = () => sql`select pid from pg_stat_activity where ${sperre!.pid} = any(pg_blocking_pids(pid))`;
      await expect.poll(wartende, { timeout: 10_000 }).toHaveLength(1);
      expect(await tx`select id from bank_accounts where id = ${neues!} for share nowait`).toHaveLength(1);
      return { wechsel };
    });
    await wechsel;
    expect((await bank.listAccounts()).find((k) => k.openByDefault)?.id).toBe(neues);
  }, 30_000);

  it("nimmt beim Zurücknehmen eines anderen Kontos die Wahl nicht weg", async () => {
    const [a, b] = [await giro(), await depot()];
    await bank.setDefaultAccount(actor, { id: a.id, openByDefault: true });
    await bank.setDefaultAccount(actor, { id: b.id, openByDefault: false });
    expect(await standard()).toEqual(["Geschäftskonto"]);
  });

  it("gilt auch für einen Zahlungsdienstleister", async () => {
    const paypal = await bank.createProviderAccount(actor, { name: "PayPal", provider: "paypal" });
    await bank.setDefaultAccount(actor, { id: paypal.id, openByDefault: true });
    expect(await standard()).toEqual(["PayPal"]);
  });

  it("entfällt beim Stilllegen und kommt beim Wiederaufnehmen nicht zurück", async () => {
    const { id } = await giro();
    await bank.setDefaultAccount(actor, { id, openByDefault: true });
    await bank.closeAccount(actor, { id, closedOn: "2026-09-30" });
    expect(await standard()).toEqual([]);
    await expect(bank.setDefaultAccount(actor, { id, openByDefault: true })).rejects.toThrow("Geschäftskonto ist stillgelegt");
    await bank.reopenAccount(actor, id);
    expect(await standard()).toEqual([]);
  });

  it("entfällt beim Ausschließen", async () => {
    const { id } = await giro();
    await bank.setDefaultAccount(actor, { id, openByDefault: true });
    await bank.excludeAccount(actor, id);
    await expect(bank.setDefaultAccount(actor, { id, openByDefault: true })).rejects.toThrow("Geschäftskonto ist ausgeschlossen");
    await bank.includeAccount(actor, id);
    expect(await standard()).toEqual([]);
  });

  it("lässt die Datenbank kein zweites und kein stillgelegtes Standardkonto zu", async () => {
    const [a, b] = [await giro(), await depot()];
    await bank.setDefaultAccount(actor, { id: a.id, openByDefault: true });
    const direkt = (query: postgres.PendingQuery<postgres.Row[]>) =>
      query.then(
        () => "erlaubt",
        (error: Error) => error.message,
      );
    expect(await direkt(sql`update bank_accounts set open_by_default = true where id = ${b.id}`)).toContain("bank_accounts_one_default");
    expect(await direkt(sql`update bank_accounts set closed_on = '2026-09-30' where id = ${a.id}`)).toContain("bank_accounts_open_by_default");
  });

  it("meldet ein unbekanntes Konto", async () => {
    await expect(bank.setDefaultAccount(actor, { id: crypto.randomUUID(), openByDefault: true })).rejects.toThrow("Konto nicht gefunden.");
  });
});
