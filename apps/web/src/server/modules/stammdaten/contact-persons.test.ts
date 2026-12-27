import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { sperrtest } from "../../testdaten/test-banksperren.ts";

/*
 * Ansprechpartner am Kontakt (#424): mehrere je Kontakt mit Name, E-Mail, Telefon und Funktion. Änderbar; löschbar nur,
 * solange kein Angebot und keine Rechnung sie nennt (#3832), sonst deaktivieren; jede Änderung steht im Audit-Log. Wählbar am Entwurf sind nur aktive
 * Personen des eigenen Kunden, die schon gewählte bleibt auch deaktiviert erhalten. Alle Daten sind erfunden.
 */

describe.skipIf(!testDatabaseUrl)("Ansprechpartner am Kontakt (Postgres, #424)", () => {
  let sql: postgres.Sql;
  let persons: typeof import("./contact-persons.ts");
  const actor = "test-user";
  let contactId: string;
  let otherContactId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    persons = await import("./contact-persons.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate invoices, quotes, contact_persons, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    [{ id: contactId }, { id: otherContactId }] =
      (await sql`insert into contacts (name) values ('Nordwerk Software GmbH'), ('Rheinpixel GmbH') returning id`) as unknown as [
        { id: string },
        { id: string },
      ];
  });

  const person = (overrides: Record<string, unknown> = {}) => ({
    name: "Mara Beispiel",
    email: "mara@nordwerk.example",
    telefon: "+49 40 1234567",
    funktion: "Einkauf",
    anrede: "Sehr geehrte Frau Beispiel",
    ...overrides,
  });

  it("legt Personen an, ändert und deaktiviert sie; die aktiven stehen zuerst, jeder Schritt steht im Audit-Log", async () => {
    const mara = await persons.createContactPerson(actor, contactId, person());
    const jonas = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster", email: "", telefon: "", funktion: "", anrede: "" }));
    expect((await persons.listContactPersons(contactId)).map((p) => p.name)).toEqual(["Jonas Muster", "Mara Beispiel"]);

    await persons.updateContactPerson(actor, mara, person({ name: "Mara Beispielmann" }));
    await persons.setContactPersonActive(actor, jonas, false);
    const liste = await persons.listContactPersons(contactId);
    expect(liste.map((p) => [p.name, p.deactivatedAt !== null])).toEqual([
      ["Mara Beispielmann", false],
      ["Jonas Muster", true],
    ]);
    await persons.setContactPersonActive(actor, jonas, true);
    expect((await persons.listContactPersons(contactId)).every((p) => p.deactivatedAt === null)).toBe(true);

    const audit = await sql`select action, actor from audit_log where table_name = 'contact_persons' order by id`;
    expect(audit.map((a) => a.action)).toEqual(["INSERT", "INSERT", "UPDATE", "UPDATE", "UPDATE"]);
    expect(new Set(audit.map((a) => a.actor))).toEqual(new Set([actor]));
    expect(await persons.listContactPersons(otherContactId)).toEqual([]);
  });

  it("prüft die Eingabe: Name Pflicht, E-Mail eine Adresse, Kontakt muss es geben", async () => {
    await expect(persons.createContactPerson(actor, contactId, person({ name: "   " }))).rejects.toThrow(/Name fehlt/);
    await expect(persons.createContactPerson(actor, contactId, person({ email: "keine-adresse" }))).rejects.toThrow(/E-Mail-Adresse ungültig/);
    await expect(persons.createContactPerson(actor, contactId, person({ email: "a@b.example, c@d.example" }))).rejects.toThrow(/E-Mail-Adresse ungültig/);
    await expect(persons.createContactPerson(actor, "00000000-0000-4000-8000-000000000000", person())).rejects.toThrow(/Kontakt nicht gefunden/);
    await expect(persons.updateContactPerson(actor, "00000000-0000-4000-8000-000000000000", person())).rejects.toThrow(/nicht gefunden/);
    expect(await persons.listContactPersons(contactId)).toEqual([]);
  });

  it("löscht eine Person, die auf keinem Beleg steht, aktiv oder deaktiviert; Stand und Person stehen im Audit-Log (#3832)", async () => {
    const mara = await persons.createContactPerson(actor, contactId, person());
    const jonas = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster" }));
    await persons.setContactPersonActive(actor, jonas, false);
    await persons.deleteContactPerson("wer-loescht", mara);
    expect((await persons.listContactPersons(contactId)).map((p) => p.name)).toEqual(["Jonas Muster"]);
    await persons.deleteContactPerson("wer-loescht", jonas);
    expect(await persons.listContactPersons(contactId)).toEqual([]);

    const audit = await sql`select actor, row_id, old_value->>'name' as name, new_value from audit_log
      where table_name = 'contact_persons' and action = 'DELETE' order by id`;
    expect(audit.map((a) => ({ ...a }))).toEqual([
      { actor: "wer-loescht", row_id: mara, name: "Mara Beispiel", new_value: null },
      { actor: "wer-loescht", row_id: jonas, name: "Jonas Muster", new_value: null },
    ]);
    await expect(persons.deleteContactPerson(actor, mara)).rejects.toThrow("Ansprechpartner nicht gefunden.");
  });

  const belegMit = (tabelle: "invoices" | "quotes" | "recurring_invoices", id: string | null) =>
    ({
      invoices: () => sql`insert into invoices (contact_id, contact_person_id, issue_date, due_date) values (${contactId}, ${id}, '2026-01-10', '2026-01-24')`,
      quotes: () => sql`insert into quotes (contact_id, contact_person_id, issue_date, valid_until) values (${contactId}, ${id}, '2026-01-10', '2026-01-24')`,
      recurring_invoices: () => sql`insert into recurring_invoices (name, contact_id, contact_person_id, lines, recurrence, anchor_day, next_date)
        values ('Wartung', ${contactId}, ${id}, '[]', 'P1M', 1, '2026-01-01')`,
    })[tabelle]();

  it.each(["invoices", "quotes", "recurring_invoices"] as const)(
    "löscht keine Person, die schon ein Entwurf oder eine Vorlage in %s nennt, auch nicht an der Anwendung vorbei (#3832, #3465)",
    async (tabelle) => {
      const mara = await persons.createContactPerson(actor, contactId, person());
      const frei = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster" }));
      await belegMit(tabelle, mara);
      expect(await persons.contactPersonsInUse([mara, frei])).toEqual(new Set([mara]));
      await expect(persons.deleteContactPerson(actor, mara)).rejects.toThrow(
        /steht auf einem Angebot, einer Rechnung oder in der Vorlage einer wiederkehrenden Rechnung.*deaktivieren/,
      );
      await expect(sql`delete from contact_persons where id = ${mara}`).rejects.toThrow(/foreign key/);
      expect(await persons.listContactPersons(contactId)).toHaveLength(2);
    },
  );

  it("wartet beim Löschen auf einen Entwurf, der die Person gerade wählt, und lehnt dann ab (#3832)", async () => {
    const mara = await persons.createContactPerson(actor, contactId, person());
    let loeschen: Promise<unknown> | undefined;
    let fertig = false;
    await sql.begin(async (tx) => {
      await tx`insert into invoices (contact_id, contact_person_id, issue_date, due_date) values (${contactId}, ${mara}, '2026-01-10', '2026-01-24')`;
      loeschen = persons.deleteContactPerson(actor, mara).then(
        () => null,
        (error: unknown) => error,
      );
      void loeschen.then(() => (fertig = true));
      await vi.waitFor(async () => {
        const [wartend] = await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
        expect(wartend!.n).toBe(1);
      });
      expect(fertig).toBe(false);
    });
    expect(String(await loeschen)).toMatch(/steht auf einem Angebot, einer Rechnung/);
    expect(await persons.listContactPersons(contactId)).toHaveLength(1);
  });

  it("contactPersonsInUse: ohne Personen leer", async () => {
    expect(await persons.contactPersonsInUse([])).toEqual(new Set());
  });

  it("leert die Tabelle nie: TRUNCATE lehnt die Datenbank ab", async () => {
    await persons.createContactPerson(actor, contactId, person());
    // Auf die Tabelle zeigen Fremdschlüssel (Rechnungen, Angebote): ohne CASCADE lehnt Postgres schon vor den Triggern ab
    await expect(sql`truncate contact_persons cascade`).rejects.toThrow(/darf nicht geleert werden/);
    expect(await persons.listContactPersons(contactId)).toHaveLength(1);
  });

  it("contactPersonProblem: nur Personen des eigenen Kunden, nur aktive, die gewählte bleibt", async () => {
    const aktiv = await persons.createContactPerson(actor, contactId, person());
    const weg = await persons.createContactPerson(actor, contactId, person({ name: "Ehemals Beispiel" }));
    await persons.setContactPersonActive(actor, weg, false);
    const fremd = await persons.createContactPerson(actor, otherContactId, person({ name: "Fremde Person" }));

    expect(await persons.contactPersonProblem(sql as never, contactId, null)).toBeNull();
    await expectProblem(contactId, aktiv, null, null);
    await expectProblem(contactId, weg, null, "Der Ansprechpartner ist deaktiviert.");
    // schon am Entwurf gewählt: bleibt, auch deaktiviert
    await expectProblem(contactId, weg, weg, null);
    await expectProblem(contactId, fremd, null, "Der Ansprechpartner gehört zu einem anderen Kunden.");
    await expectProblem(null, aktiv, null, "Ansprechpartner brauchen einen Kunden.");
    await expectProblem(contactId, "00000000-0000-4000-8000-000000000000", null, "Ansprechpartner nicht gefunden.");
  });

  async function expectProblem(contact: string | null, personId: string, current: string | null, expected: string | null) {
    const db = (await import("../../db/index.ts")).db;
    expect(await persons.contactPersonProblem(db, contact, personId, current)).toBe(expected);
  }

  it("ansprechpartnerSnapshot: Name und die Angaben, die es gibt", async () => {
    const db = (await import("../../db/index.ts")).db;
    const voll = await persons.createContactPerson(actor, contactId, person());
    const knapp = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster", email: "", telefon: "", funktion: "", anrede: "" }));
    expect(await persons.ansprechpartnerSnapshot(db, voll)).toEqual({
      name: "Mara Beispiel",
      email: "mara@nordwerk.example",
      telefon: "+49 40 1234567",
      funktion: "Einkauf",
      anrede: "Sehr geehrte Frau Beispiel",
    });
    expect(await persons.ansprechpartnerSnapshot(db, knapp)).toEqual({ name: "Jonas Muster" });
    expect(await persons.ansprechpartnerSnapshot(db, null)).toBeUndefined();
  });

  it("Abteilung (#3958): getrimmt, höchstens 100 Zeichen, ohne Angabe leer; die Funktion bleibt daneben, wie sie ist", async () => {
    const db = (await import("../../db/index.ts")).db;
    const mara = await persons.createContactPerson(actor, contactId, person());
    expect((await persons.listContactPersons(contactId)).map((p) => [p.funktion, p.abteilung])).toEqual([["Einkauf", ""]]);
    expect(await persons.ansprechpartnerSnapshot(db, mara)).not.toHaveProperty("abteilung");

    await persons.updateContactPerson(actor, mara, person({ funktion: "Leitung", abteilung: " Einkauf " }));
    expect(await persons.ansprechpartnerSnapshot(db, mara)).toMatchObject({ funktion: "Leitung", abteilung: "Einkauf" });
    await expect(persons.updateContactPerson(actor, mara, person({ abteilung: "x".repeat(101) }))).rejects.toThrow();
  });

  // Persönliche Anrede (#3129): Freitext je Person, leer ohne Angabe, nur im Snapshot, wenn gesetzt
  it("Anrede: speichern, ändern und leeren; getrimmt, höchstens 100 Zeichen, ohne Angabe leer", async () => {
    const db = (await import("../../db/index.ts")).db;
    const ohne = await persons.createContactPerson(actor, contactId, { name: "Jonas Muster" });
    expect((await persons.listContactPersons(contactId)).find((p) => p.id === ohne)?.anrede).toBe("");

    const id = await persons.createContactPerson(actor, contactId, person({ anrede: "  Hallo Frau Beispiel  " }));
    expect((await persons.ansprechpartnerSnapshot(db, id))?.anrede).toBe("Hallo Frau Beispiel");
    await persons.updateContactPerson(actor, id, person({ anrede: "Sehr geehrter Herr Beispiel" }));
    expect((await persons.ansprechpartnerSnapshot(db, id))?.anrede).toBe("Sehr geehrter Herr Beispiel");
    await persons.updateContactPerson(actor, id, person({ anrede: "   " }));
    expect(await persons.ansprechpartnerSnapshot(db, id)).not.toHaveProperty("anrede");
    await expect(persons.createContactPerson(actor, contactId, person({ anrede: "x".repeat(101) }))).rejects.toThrow();
    // Der Audit-Eintrag der Änderung hält die Anrede fest
    const audit = await sql`select new_value from audit_log where table_name = 'contact_persons' and row_id = ${id} and action = 'UPDATE' order by id`;
    expect(JSON.stringify(audit[0]?.new_value)).toContain("Sehr geehrter Herr Beispiel");
  });

  it("contactPersonOptions: reicht die Anrede für den Editor mit", async () => {
    await persons.createContactPerson(actor, contactId, person());
    await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster", anrede: "" }));
    expect((await persons.contactPersonOptions()).map((p) => [p.name, p.anrede])).toEqual([
      ["Jonas Muster", ""],
      ["Mara Beispiel", "Sehr geehrte Frau Beispiel"],
    ]);
  });

  // Standard-Ansprechpartner (#3880): höchstens eine aktive Person je Kontakt, Rechnung und Angebot wählen sie vor
  const standard = async (contact = contactId) => (await persons.listContactPersons(contact)).filter((p) => p.isDefault).map((p) => p.name);

  it("Standard: ab Werk keiner; setzen, auf eine andere Person wechseln und abwählen, jeder Schritt steht im Audit-Log (#3880)", async () => {
    const mara = await persons.createContactPerson(actor, contactId, person());
    expect(await standard()).toEqual([]);
    await persons.updateContactPerson(actor, mara, person({ isDefault: true }));
    expect(await standard()).toEqual(["Mara Beispiel"]);
    const jonas = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster", isDefault: true }));
    expect(await standard()).toEqual(["Jonas Muster"]);
    await persons.updateContactPerson(actor, mara, person({ isDefault: true }));
    expect(await standard()).toEqual(["Mara Beispiel"]);
    // Andere Angabe derselben Person: ein Eintrag, der Standard wechselt dabei nicht hin und her
    await persons.updateContactPerson(actor, mara, person({ isDefault: true, funktion: "Leitung" }));
    expect(await standard()).toEqual(["Mara Beispiel"]);
    await persons.updateContactPerson(actor, mara, person({ isDefault: false }));
    expect(await standard()).toEqual([]);

    const audit = await sql`select action, actor, row_id, new_value->>'is_default' as standard from audit_log
      where table_name = 'contact_persons' and row_id in ${sql([mara, jonas])} order by id`;
    expect(audit.map((a) => [a.row_id === mara ? "mara" : "jonas", a.action, a.standard])).toEqual([
      ["mara", "INSERT", "false"],
      ["mara", "UPDATE", "true"],
      // Der Wechsel nimmt den Standard erst der bisherigen Person ab
      ["mara", "UPDATE", "false"],
      ["jonas", "INSERT", "true"],
      ["jonas", "UPDATE", "false"],
      ["mara", "UPDATE", "true"],
      ["mara", "UPDATE", "true"],
      ["mara", "UPDATE", "false"],
    ]);
    expect(new Set(audit.map((a) => a.actor))).toEqual(new Set([actor]));
  });

  it("Standard: jeder Kontakt hat seinen eigenen (#3880)", async () => {
    await persons.createContactPerson(actor, contactId, person({ isDefault: true }));
    await persons.createContactPerson(actor, otherContactId, person({ name: "Jonas Muster", isDefault: true }));
    expect(await standard()).toEqual(["Mara Beispiel"]);
    expect(await standard(otherContactId)).toEqual(["Jonas Muster"]);
  });

  it("Standard: Deaktivieren nimmt ihn der Person ab, Aktivieren bringt ihn nicht zurück (#3880)", async () => {
    const mara = await persons.createContactPerson(actor, contactId, person({ isDefault: true }));
    await persons.setContactPersonActive(actor, mara, false);
    expect(await standard()).toEqual([]);
    await persons.setContactPersonActive(actor, mara, true);
    expect(await standard()).toEqual([]);
  });

  it("Standard: eine deaktivierte Person wird es nicht, der bisherige bleibt (#3880)", async () => {
    await persons.createContactPerson(actor, contactId, person({ isDefault: true }));
    const jonas = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster" }));
    await persons.setContactPersonActive(actor, jonas, false);
    await expect(persons.updateContactPerson(actor, jonas, person({ name: "Jonas Muster", isDefault: true }))).rejects.toThrow(
      "Jonas Muster ist deaktiviert und kann nicht der Standard sein.",
    );
    expect(await standard()).toEqual(["Mara Beispiel"]);
  });

  it("Standard: die Datenbank lehnt einen zweiten je Kontakt und einen deaktivierten ab, auch an der Anwendung vorbei (#3880)", async () => {
    const mara = await persons.createContactPerson(actor, contactId, person({ isDefault: true }));
    const jonas = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster" }));
    await expect(sql`update contact_persons set is_default = true where id = ${jonas}`).rejects.toThrow(/contact_persons_default"/);
    await expect(sql`update contact_persons set deactivated_at = now() where id = ${mara}`).rejects.toThrow(/contact_persons_default_active/);
    expect(await standard()).toEqual(["Mara Beispiel"]);
  });

  it.each(["createContactPerson", "updateContactPerson"] as const)(
    "Standard: %s wartet auf eine gleichzeitige Wahl am selben Kontakt, danach gilt die letzte (#3880)",
    async (weg) => {
      const mara = await persons.createContactPerson(actor, contactId, person());
      const jonas = await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster" }));
      const zweite = person({ name: "Jonas Muster", isDefault: true });
      let wahl: Promise<unknown> | undefined;
      await sql.begin(async (tx) => {
        // Die andere Wahl, noch nicht abgeschlossen: Sie sperrt den Kontakt und macht Mara zum Standard
        await tx`select id from contacts where id = ${contactId} for no key update`;
        await tx`update contact_persons set is_default = true where id = ${mara}`;
        wahl = weg === "createContactPerson" ? persons.createContactPerson(actor, contactId, zweite) : persons.updateContactPerson(actor, jonas, zweite);
        wahl.catch(() => {});
        await vi.waitFor(async () => {
          const [wartend] = await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
          expect(wartend!.n).toBe(1);
        });
      });
      await wahl;
      expect(await standard()).toEqual(["Jonas Muster"]);
    },
  );

  it("Standard: contactPersonOptions reicht ihn für den Editor mit, der Snapshot im Beleg nennt ihn nicht (#3880)", async () => {
    const db = (await import("../../db/index.ts")).db;
    const mara = await persons.createContactPerson(actor, contactId, person({ isDefault: true }));
    await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster" }));
    expect((await persons.contactPersonOptions()).map((p) => [p.name, p.isDefault])).toEqual([
      ["Jonas Muster", false],
      ["Mara Beispiel", true],
    ]);
    expect(Object.keys((await persons.ansprechpartnerSnapshot(db, mara))!)).toEqual(["name", "email", "telefon", "funktion", "anrede"]);
  });

  it.each(["invoices", "quotes"] as const)("Standard: ein bestehender Entwurf in %s behält seine Person, auch „Keiner“ (#3880)", async (tabelle) => {
    const mara = await persons.createContactPerson(actor, contactId, person());
    await belegMit(tabelle, mara);
    await belegMit(tabelle, null);
    await persons.createContactPerson(actor, contactId, person({ name: "Jonas Muster", isDefault: true }));
    const gewaehlt = await sql`select contact_person_id from ${sql(tabelle)} order by contact_person_id nulls last`;
    expect(gewaehlt.map((zeile) => zeile.contact_person_id)).toEqual([mara, null]);
  });

  // Sperrfolge: Kontakt, Person, dann mit dem ersten Schreiben das Änderungsprotokoll. Gegen Entwürfe: rechnungen/ansprechpartner.test.ts
  it.each(["Ändern", "Deaktivieren"])("Standard: der Wechsel verklemmt sich nicht mit einem gleichzeitigen %s der neuen Person (#3880)", async (art) => {
    await persons.createContactPerson(actor, contactId, person({ isDefault: true }));
    const jonas = await persons.createContactPerson(actor, contactId, { name: "Jonas Muster" });
    const { gleichzeitig, protokoll } = sperrtest(sql);
    const fehler = await gleichzeitig(
      protokoll,
      () => persons.updateContactPerson(actor, jonas, { name: "Jonas Muster", isDefault: true }),
      () =>
        art === "Ändern"
          ? persons.updateContactPerson(actor, jonas, { name: "Jonas Muster", telefon: "+49 40 1234567" })
          : persons.setContactPersonActive(actor, jonas, false),
    );
    expect(fehler).toEqual([]);
    // Der zweite Vorgang kommt danach: Er speichert Jonas ohne Standard, Mara bekommt ihn nicht zurück
    expect(await standard()).toEqual([]);
  });

  it("Standard: eine neue Person verklemmt sich nicht mit einem Export, der dem Kontakt seine Nummer gibt (#4049)", async () => {
    const { vergibPersonenkonten } = await import("./personenkonten-vergabe.ts");
    const fehler = await sperrtest(sql).gleichzeitig(
      (halter) => halter`select id from company where id = 1 for update`,
      () => vergibPersonenkonten(actor, [{ contactId, rolle: "debitor" }]),
      () => persons.createContactPerson(actor, contactId, person({ isDefault: true })),
    );
    expect(fehler).toEqual([]);
    expect((await persons.listContactPersons(contactId)).map((p) => [p.name, p.isDefault])).toEqual([["Mara Beispiel", true]]);
  });
});
