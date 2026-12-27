import { ACCOUNTS, invoicePosting, totalsFromTaxes } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sperrtest } from "../../testdaten/test-banksperren.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Vergabe fehlender DATEV-Personenkonten (Postgres, #327)", () => {
  let sql: postgres.Sql;
  let contacts: typeof import("./contacts.ts");
  let vergabe: typeof import("./personenkonten-vergabe.ts");
  let imports: typeof import("../datenimport/external-import.ts");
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

  beforeAll(async () => {
    sql = await setupTestDb();
    contacts = await import("./contacts.ts");
    vergabe = await import("./personenkonten-vergabe.ts");
    imports = await import("../datenimport/external-import.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate datev_personenkonten, contact_versions, contacts, company, journal_entries, external_imports, lexoffice_imports cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  it("vergibt nur fehlende Nummern, je Rolle im eigenen Bereich, und lässt vorhandene stehen", async () => {
    const neu = await contacts.createContact(actor, input("Neu GmbH", { isSupplier: true }));
    const mit = await contacts.createContact(actor, input("Mit GmbH", { debitorNr: 10042 }));
    const result = await vergabe.vergibPersonenkonten(actor, [
      { contactId: neu.id, rolle: "debitor" },
      { contactId: neu.id, rolle: "kreditor" },
      { contactId: mit.id, rolle: "debitor" },
    ]);
    expect(Object.fromEntries(result)).toEqual({ [`${neu.id}:debitor`]: 10043, [`${neu.id}:kreditor`]: 70000, [`${mit.id}:debitor`]: 10042 });
    expect(await sql`select name, debitor_nr, kreditor_nr from contacts order by name`).toEqual([
      { name: "Mit GmbH", debitor_nr: 10042, kreditor_nr: null },
      { name: "Neu GmbH", debitor_nr: 10043, kreditor_nr: 70000 },
    ]);
    // Steht im Änderungsprotokoll und in den Versionen wie eine Änderung von Hand, je vergebene Nummer eine Version
    expect(await sql`select count(*)::int as n from contact_versions where contact_id = ${neu.id}`).toEqual([{ n: 3 }]);
    expect(await sql`select count(*)::int as n from audit_log where table_name = 'contacts' and actor = ${actor}`).toEqual([{ n: 4 }]);
  });

  // Der Export nennt den Kontakt je Buchung; Postgres nimmt höchstens 65.534 Parameter je Abfrage (#4049)
  it("vergibt eine Nummer, auch wenn sehr viele Buchungen denselben Kontakt nennen", async () => {
    const { id } = await contacts.createContact(actor, input("Viel GmbH"));
    const result = await vergabe.vergibPersonenkonten(actor, Array(70_000).fill({ contactId: id, rolle: "debitor" }));
    expect(Object.fromEntries(result)).toEqual({ [`${id}:debitor`]: 10000 });
  });

  it("verwendet keine Nummer wieder, die einmal an einem Kontakt stand", async () => {
    const alt = await contacts.createContact(actor, input("Alt GmbH", { debitorNr: 10005 }));
    await contacts.updateContact(actor, alt.id, input("Alt GmbH", { debitorNr: null }));
    const neu = await contacts.createContact(actor, input("Neu GmbH"));
    const result = await vergabe.vergibPersonenkonten(actor, [{ contactId: neu.id, rolle: "debitor" }]);
    expect(result.get(`${neu.id}:debitor`)).toBe(10006);
  });

  // Ein Belegimport bucht auf Debitor 10001 und Kreditor 70001 (#2777); bei der Kanzlei steht darunter schon ein Partner
  async function belegimport(kr: "SKR03" | "SKR04") {
    await sql`update company set kontenrahmen = ${kr}, versteuerung = 'soll' where id = 1`;
    const rechnung = invoicePosting(totalsFromTaxes([{ rate: 1900, base: 100000, tax: 19000 }]), kr, "soll").map((line) =>
      line.account === ACCOUNTS[kr].forderungen ? { ...line, account: "10001" } : line,
    );
    const eingang = [
      { account: kr === "SKR03" ? "4964" : "6837", debit: 20000, credit: 0 },
      { account: "70001", debit: 0, credit: 20000 },
    ];
    await imports.runExternalImport(
      actor,
      {
        version: 2,
        source: "vergabe-2777",
        kontenrahmen: kr,
        entries: [
          { kind: "journal", externalId: "ar-1", date: "2026-03-02", description: "Erfundene Ausgangsrechnung", lines: rechnung },
          { kind: "journal", externalId: "er-1", date: "2026-03-03", description: "Erfundene Eingangsrechnung", lines: eingang },
        ],
      },
      async () => new Uint8Array(),
    );
  }

  // Bekäme ein Kontakt die Nummer automatisch, landeten seine Belege im DATEV-Stapel auf dem Konto eines anderen Partners.
  // Die Vergabe hängt nicht vom Kontenrahmen ab: SKR03 hier, SKR04 im nächsten Fall
  it("SKR03: vergibt keine Nummer, auf die Buchungen aus einem Belegimport gehen", async () => {
    await belegimport("SKR03");
    // Ohne das Journal wäre die nächste Nummer nach 10000 und 70000 genau die gebuchte 10001 bzw. 70001
    await contacts.createContact(actor, input("Bestand GmbH", { isSupplier: true, debitorNr: 10000, kreditorNr: 70000 }));
    const neu = await contacts.createContact(actor, input("Neu GmbH", { isSupplier: true }));
    const result = await vergabe.vergibPersonenkonten(actor, [
      { contactId: neu.id, rolle: "debitor" },
      { contactId: neu.id, rolle: "kreditor" },
    ]);
    expect(Object.fromEntries(result)).toEqual({ [`${neu.id}:debitor`]: 10002, [`${neu.id}:kreditor`]: 70002 });
  });

  // Wer die Nummer von Hand einträgt, meint den Partner der importierten Buchungen; seine Belege sollen dorthin
  it("SKR04: nimmt eine Nummer von Hand an, auf die Buchungen aus einem Belegimport gehen", async () => {
    await belegimport("SKR04");
    const kunde = await contacts.createContact(actor, input("Kunde GmbH", { debitorNr: 10001 }));
    const lieferant = await contacts.createContact(actor, input("Lieferant GmbH", { isCustomer: false, isSupplier: true }));
    await contacts.updateContact(actor, lieferant.id, input("Lieferant GmbH", { isCustomer: false, isSupplier: true, kreditorNr: 70001 }));
    const result = await vergabe.vergibPersonenkonten(actor, [
      { contactId: kunde.id, rolle: "debitor" },
      { contactId: lieferant.id, rolle: "kreditor" },
    ]);
    expect(Object.fromEntries(result)).toEqual({ [`${kunde.id}:debitor`]: 10001, [`${lieferant.id}:kreditor`]: 70001 });
  });

  it("vergibt bei gleichzeitigen Vorgängen verschiedene Nummern", async () => {
    const a = await contacts.createContact(actor, input("A GmbH"));
    const b = await contacts.createContact(actor, input("B GmbH"));
    const c = await contacts.createContact(actor, input("C GmbH"));
    const results = await Promise.all([
      vergabe.vergibPersonenkonten(actor, [{ contactId: a.id, rolle: "debitor" }]),
      vergabe.vergibPersonenkonten(actor, [{ contactId: b.id, rolle: "debitor" }]),
      vergabe.vergibPersonenkonten(actor, [
        { contactId: c.id, rolle: "debitor" },
        { contactId: a.id, rolle: "debitor" },
      ]),
    ]);
    const nummern = await sql`select name, debitor_nr from contacts order by name`;
    expect(new Set(nummern.map((r) => r.debitor_nr))).toEqual(new Set([10000, 10001, 10002]));
    // A bekommt genau eine Nummer, auch wenn zwei Vorgänge sie gleichzeitig brauchen
    expect(results[0]!.get(`${a.id}:debitor`)).toBe(results[2]!.get(`${a.id}:debitor`));
  });

  describe("gleichzeitig mit anderen Vorgängen (#4049)", () => {
    const stand = async () =>
      (await sql`select name, debitor_nr, kreditor_nr from contacts order by created_at`).map((c) => [c.name, c.debitor_nr, c.kreditor_nr]);
    const drei = async () => {
      const a = await contacts.createContact(actor, input("A GmbH", { isSupplier: true }));
      const b = await contacts.createContact(actor, input("B GmbH", { isSupplier: true }));
      const mit = await contacts.createContact(actor, input("Mit GmbH", { debitorNr: 10042 }));
      return { a, b, mit };
    };
    const firma = (halter: postgres.TransactionSql) => halter`select id from company where id = 1 for update`;

    // Der Halter gibt Änderungsprotokoll oder Firmenzeile erst frei, wenn beide Vorgänge auf eine Sperre warten
    it.each([
      ["zuerst der Export", true, "protokoll"],
      ["zuerst die Änderung", false, "protokoll"],
      ["zuerst der Export, die Änderung vergibt selbst eine Nummer", true, "firma"],
      ["zuerst die Änderung, sie vergibt selbst eine Nummer", false, "firma"],
    ] as const)("Export und Änderung eines Kontakts werden beide gespeichert, %s", async (_fall, exportZuerst, sperre) => {
      const { a, b, mit } = await drei();
      const { gleichzeitig, protokoll } = sperrtest(sql);
      const vergeben = () =>
        vergabe.vergibPersonenkonten(
          actor,
          [a, b, mit].map((c) => ({ contactId: c.id, rolle: "debitor" as const })),
        );
      const aendern = () => contacts.updateContact(actor, b.id, input("B neu GmbH", { isSupplier: true }), undefined, sperre === "firma" ? ["kreditor"] : []);
      const [erster, zweiter] = exportZuerst ? [vergeben, aendern] : [aendern, vergeben];
      const fehler = await gleichzeitig(sperre === "firma" ? firma : protokoll, erster, zweiter);
      expect(fehler).toEqual([]);
      expect(await stand()).toEqual([
        ["A GmbH", 10043, null],
        ["B neu GmbH", 10044, sperre === "firma" ? 70000 : null],
        ["Mit GmbH", 10042, null],
      ]);
    });

    it("zwei Exporte mit denselben Kontakten in anderer Reihenfolge vergeben jede Nummer einmal", async () => {
      const { a, b, mit } = await drei();
      const { gleichzeitig, protokoll } = sperrtest(sql);
      const ergebnisse: Map<string, number>[] = [];
      const exportiere = (reihenfolge: { id: string }[]) => async () => {
        ergebnisse.push(
          await vergabe.vergibPersonenkonten(
            actor,
            reihenfolge.map((c) => ({ contactId: c.id, rolle: "debitor" as const })),
          ),
        );
      };
      expect(await gleichzeitig(protokoll, exportiere([a, b, mit]), exportiere([mit, b, a]))).toEqual([]);
      const erwartet = { [`${a.id}:debitor`]: 10043, [`${b.id}:debitor`]: 10044, [`${mit.id}:debitor`]: 10042 };
      expect(ergebnisse.map((e) => Object.fromEntries(e))).toEqual([erwartet, erwartet]);
    });
  });

  it("meldet einen vollen Bereich, statt eine Nummer außerhalb zu vergeben", async () => {
    // Alle Kreditornummern standen schon einmal an einem Kontakt (Versionen), das zählt wie vergeben. Über die Versionen
    // statt 30 000 Kontakte, damit der Test ohne Trigger je Zeile auch in der CI schnell bleibt
    const frueher = await contacts.createContact(actor, input("Früherer Lieferant", { isCustomer: false, isSupplier: true }));
    await sql`insert into contact_versions (contact_id, version, data)
      select ${frueher.id}, n - 69998, jsonb_build_object('kreditor_nr', n) from generate_series(70000, 99999) n`;
    const neu = await contacts.createContact(actor, input("Neu GmbH", { isSupplier: true }));
    await expect(vergabe.vergibPersonenkonten(actor, [{ contactId: neu.id, rolle: "kreditor" }])).rejects.toThrow(
      "Keine freie Kreditornummer mehr (70000 bis 99999).",
    );
  }, 30_000);
});
