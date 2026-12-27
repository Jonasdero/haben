import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Ansprechpartner aus Papierkram mit Abteilung (Postgres, #3958)", () => {
  let sql: postgres.Sql;
  beforeAll(async () => {
    sql = await setupTestDb();
  }, 30_000);
  afterAll(async () => sql?.end());

  it("position wird die Funktion, department die Abteilung", async () => {
    const { savePapierkramPerson } = await import("./papierkram-kontakte.ts");
    const [kontakt] = await sql`insert into contacts(name) values ('Nordwerk GmbH') returning id`;
    const person = (id: number, last_name: string, position: string) => ({ id, first_name: "Mara", last_name, position, department: "Einkauf" });
    await savePapierkramPerson("test-user", kontakt!.id, person(1, "Beispiel", "Leitung"));
    await savePapierkramPerson("test-user", kontakt!.id, person(2, "Muster", ""));
    expect(await sql`select name, funktion, abteilung from contact_persons where contact_id = ${kontakt!.id} order by name`).toEqual([
      { name: "Mara Beispiel", funktion: "Leitung", abteilung: "Einkauf" },
      { name: "Mara Muster", funktion: "", abteilung: "Einkauf" },
    ]);
  });
});
