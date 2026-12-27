import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("DATEV-Personenkonten aus Kunden- und Lieferantennummer (Postgres, #4174)", () => {
  let sql: postgres.Sql;
  let contacts: typeof import("./contacts.ts");
  let vergabe: typeof import("./personenkonten-vergabe.ts");
  const actor = "test-user";
  const input = (name: string, extra: Record<string, unknown> = {}) => ({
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
    ...extra,
  });
  const anlegen = async (name: string, extra: Record<string, unknown> = {}) => (await contacts.createContact(actor, input(name, extra))).id;
  const debitor = (contactId: string) => ({ contactId, rolle: "debitor" as const });
  const kreditor = (contactId: string) => ({ contactId, rolle: "kreditor" as const });
  const nummern = async (...wanted: Parameters<typeof vergabe.vergibPersonenkonten>[1]) => {
    const result = await vergabe.vergibPersonenkonten(actor, wanted);
    return wanted.map((w) => result.get(vergabe.personenkontoKey(w.contactId, w.rolle)));
  };
  const schalter = (an: boolean) => sql`update company set datev_personenkonto_aus_nummer = ${an} where id = 1`;

  beforeAll(async () => {
    sql = await setupTestDb();
    contacts = await import("./contacts.ts");
    vergabe = await import("./personenkonten-vergabe.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate datev_personenkonten, reserved_ledger_accounts, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  it("ist ab Werk aus: die Nummern zählen wie bisher", async () => {
    const id = await anlegen("Muster GmbH", { kundennummer: "10023", isSupplier: true, lieferantennummer: "71234" });
    expect(await nummern(debitor(id), kreditor(id))).toEqual([10000, 70000]);
  });

  it("nimmt Kunden- und Lieferantennummer als Debitor und Kreditor", async () => {
    await schalter(true);
    const id = await anlegen("Muster GmbH", { kundennummer: "10023", isSupplier: true, lieferantennummer: "71234" });
    expect(await nummern(debitor(id), kreditor(id))).toEqual([10023, 71234]);
  });

  it("vergibt wie üblich bei Buchstaben, außerhalb des Bereichs und bei vergebener Nummer", async () => {
    await schalter(true);
    await anlegen("Bestand GmbH", { debitorNr: 10023 });
    const text = await anlegen("Text GmbH", { kundennummer: "K-0001" });
    const kurz = await anlegen("Kurz GmbH", { kundennummer: "4711" });
    const belegt = await anlegen("Belegt GmbH", { kundennummer: "10023" });
    expect(await nummern(debitor(text), debitor(kurz), debitor(belegt))).toEqual([10024, 10025, 10026]);
  });

  it("nimmt eine Nummer nicht, die früher an einem Kontakt stand oder Sammelkreditor ist", async () => {
    await schalter(true);
    const alt = await anlegen("Alt GmbH", { debitorNr: 10023 });
    await contacts.updateContact(actor, alt, input("Alt GmbH", { debitorNr: null }));
    await sql`insert into reserved_ledger_accounts (role, number, source) values ('kreditor', 79999, 'sammelkreditor')`;
    const id = await anlegen("Neu GmbH", { kundennummer: "10023", isSupplier: true, lieferantennummer: "79999" });
    expect(await nummern(debitor(id), kreditor(id))).toEqual([10024, 70000]);
  });

  it("nimmt die Kundennummer auch, wenn der Kontakt mit Rechnungen kein Kunde mehr ist", async () => {
    await schalter(true);
    const id = await anlegen("Früher Kunde GmbH", { kundennummer: "10023", isCustomer: false, isSupplier: true });
    expect(await nummern(debitor(id))).toEqual([10023]);
  });

  it("nimmt keine Nummer, die exportiert oder freigehalten ist", async () => {
    await schalter(true);
    await sql`insert into reserved_ledger_accounts (role, number, source) values ('debitor', 10023, 'sevdesk')`;
    const id = await anlegen("Neu GmbH", { kundennummer: "10023" });
    expect(await nummern(debitor(id))).toEqual([10024]);
  });

  it("gibt die Nummer eines anderen Kontakts her, wenn sonst keine mehr frei ist", async () => {
    await schalter(true);
    await sql`insert into reserved_ledger_accounts (role, number, source) select 'kreditor', n, 'sevdesk' from generate_series(70000, 99998) n`;
    await anlegen("Später GmbH", { isSupplier: true, lieferantennummer: "99999" });
    const id = await anlegen("Ohne GmbH", { isSupplier: true });
    expect(await nummern(kreditor(id))).toEqual([99999]);
  });

  it("lässt schon vergebene Nummern stehen", async () => {
    const id = await anlegen("Muster GmbH", { kundennummer: "10023", debitorNr: 10001 });
    await schalter(true);
    expect(await nummern(debitor(id))).toEqual([10001]);
  });

  it("gibt die Nummer eines Kunden keinem anderen, auch nicht im selben Export", async () => {
    await schalter(true);
    const ohne = await anlegen("Ohne GmbH");
    const erste = await anlegen("Erste GmbH", { kundennummer: "10000" });
    await anlegen("Später GmbH", { kundennummer: "10001" });
    expect(await nummern(debitor(ohne), debitor(erste))).toEqual([10002, 10000]);
  });

  it("vergibt bei gleicher Kundennummer und gleichzeitigen Exporten keine Nummer doppelt", async () => {
    await schalter(true);
    const a = await anlegen("A GmbH", { kundennummer: "10023" });
    const b = await anlegen("B GmbH", { kundennummer: "10023" });
    const [eins, zwei] = await Promise.all([nummern(debitor(a)), nummern(debitor(b))]);
    expect(new Set([...eins, ...zwei]).size).toBe(2);
    expect([...eins, ...zwei]).toContain(10023);
  });

  it("nimmt beim „Nummer vergeben“ im Formular auch die eben automatisch vergebene Kundennummer", async () => {
    await schalter(true);
    await sql`update company set customer_number_format = '{NNNNN}', customer_number_next = 10050`;
    const neu = await contacts.createContact(actor, input("Neu GmbH"), undefined, ["debitor"]);
    expect([neu.kundennummer, neu.debitorNr]).toEqual(["10050", 10050]);
    const geaendert = await contacts.updateContact(
      actor,
      await anlegen("L GmbH", { isSupplier: true }),
      input("L GmbH", { isSupplier: true, lieferantennummer: "71234" }),
      undefined,
      ["kreditor"],
    );
    expect(geaendert.kreditorNr).toBe(71234);
  });

  it("schlägt für einen neuen Kunden ohne Kundennummer die vor, die Haben ihm beim Anlegen gibt", async () => {
    await schalter(true);
    await sql`update company set customer_number_format = '{NNNNN}', customer_number_next = 10050`;
    const vorschlag = await vergabe.naechstePersonenkonten({ kundennummer: "", kundennummerVergeben: true });
    const neu = await contacts.createContact(actor, input("Neu GmbH"), undefined, ["debitor"]);
    expect([vorschlag.debitor, neu.debitorNr]).toEqual([10050, 10050]);
    expect((await vergabe.naechstePersonenkonten({ kundennummer: "" })).debitor).toBe(10051);
  });

  it("schlägt im Formular dieselbe Nummer vor, die das Speichern nimmt", async () => {
    await schalter(true);
    await anlegen("Bestand GmbH", { debitorNr: 10005 });
    expect(await vergabe.naechstePersonenkonten({ kundennummer: "10023", lieferantennummer: "71234" })).toEqual({ debitor: 10023, kreditor: 71234 });
    expect(await vergabe.naechstePersonenkonten({ kundennummer: "10005" })).toEqual({ debitor: 10006, kreditor: 70000 });
    await schalter(false);
    expect(await vergabe.naechstePersonenkonten({ kundennummer: "10023" })).toEqual({ debitor: 10006, kreditor: 70000 });
  });
});
