import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

// Kennzeichen „Sammelkontakt“ (#3442): ein Kunde, dem Rechnungen an Privatkunden zugeordnet werden
describe.skipIf(!testDatabaseUrl)("Sammelkontakt (Postgres)", () => {
  let sql: postgres.Sql;
  let contacts: typeof import("./contacts.ts");
  const actor = "test-user";
  const input = (name: string, rest: Record<string, unknown> = {}) => ({
    kundennummer: "",
    name,
    strasse: "",
    plz: "",
    ort: "",
    land: "DE",
    email: "",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
    ...rest,
  });

  beforeAll(async () => {
    sql = await setupTestDb();
    contacts = await import("./contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  it("ist ohne Angabe kein Sammelkontakt", async () => {
    expect(await contacts.createContact(actor, input("Nordwerk"))).toMatchObject({ isSammelkontakt: false });
  });

  it("lässt sich setzen, ändern und steht in den Versionen", async () => {
    const angelegt = await contacts.createContact(actor, input("Webshop-Kunden", { isSammelkontakt: true }));
    expect(angelegt).toMatchObject({ isSammelkontakt: true, version: 1 });
    const geaendert = await contacts.updateContact(actor, angelegt.id, input("Webshop-Kunden", { isSammelkontakt: false }));
    expect(geaendert).toMatchObject({ isSammelkontakt: false, version: 2 });
    const versionen = await sql`select version, data from contact_versions where contact_id = ${angelegt.id} order by version`;
    expect(versionen.map((v) => v.data.is_sammelkontakt)).toEqual([true, false]);
  });

  it("bleibt bei ausgelassener Angabe unverändert", async () => {
    const angelegt = await contacts.createContact(actor, input("Webshop-Kunden", { isSammelkontakt: true }));
    expect(await contacts.updateContact(actor, angelegt.id, input("Webshop-Kunden", { strasse: "Hafenstraße 1" }))).toMatchObject({ isSammelkontakt: true });
  });

  it("gibt es nur für Kunden", async () => {
    await expect(contacts.createContact(actor, input("Hetzner", { isCustomer: false, isSupplier: true, isSammelkontakt: true }))).rejects.toThrow(
      /nur für Kunden/,
    );
    const sammel = await contacts.createContact(actor, input("Webshop-Kunden", { isSammelkontakt: true }));
    // Wird er zum reinen Lieferanten, endet das Kennzeichen mit der Rolle
    expect(await contacts.updateContact(actor, sammel.id, input("Webshop-Kunden", { isCustomer: false, isSupplier: true }))).toMatchObject({
      isCustomer: false,
      isSammelkontakt: false,
    });
  });
});
