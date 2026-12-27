import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { pdfText } from "./test-pdf-text.ts";

/*
 * Ansprechpartner in der Vorlage einer wiederkehrenden Rechnung (#3465): Der Lauf übernimmt die Person in die Rechnung,
 * damit steht sie im PDF, in der E-Rechnung und in den Platzhaltern. Festgeschriebene Rechnungen behalten ihren Stand.
 * Inzwischen deaktiviert, entsteht die Rechnung ohne sie, wie bei einer Kopie. Keine Buchung ändert sich, SKR03/SKR04
 * und Ist/Soll spielen keine Rolle. Alle Daten sind erfunden.
 */

describe.skipIf(!testDatabaseUrl)("Ansprechpartner in wiederkehrenden Rechnungen (Postgres, #3465)", () => {
  let sql: postgres.Sql;
  let recurring: typeof import("./recurring.ts");
  let persons: typeof import("../stammdaten/contact-persons.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let integrity: typeof import("../auswertungen/integrity.ts");
  const actor = "test-user";
  let contactId: string;
  let otherContactId: string;
  let mara: string;

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    recurring = await import("./recurring.ts");
    persons = await import("../stammdaten/contact-persons.ts");
    contacts = await import("../stammdaten/contacts.ts");
    integrity = await import("../auswertungen/integrity.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate journal_lines, journal_entries, invoice_lines, invoices, recurring_invoices, invoice_number_counters,
      contact_persons, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    const kunde = (name: string) => ({
      kundennummer: "",
      name,
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "buchhaltung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    contactId = (await contacts.createContact(actor, kunde("Nordwerk Software GmbH"))).id;
    otherContactId = (await contacts.createContact(actor, kunde("Rheinpixel GmbH"))).id;
    mara = await persons.createContactPerson(actor, contactId, maraInput);
  });

  const maraInput = {
    name: "Mara Beispiel",
    email: "mara@nordwerk.example",
    telefon: "",
    funktion: "Leitung",
    abteilung: "Einkauf",
    anrede: "Sehr geehrte Frau Beispiel",
  };

  const template = (overrides: Partial<import("./recurring.ts").RecurringInput> = {}) => ({
    name: "Wartung Nordwerk",
    active: true,
    contactId,
    contactPersonId: mara,
    format: "zugferd" as const,
    paymentTermDays: 14,
    note: "",
    taxTreatment: "regulaer" as const,
    exemptionReason: "",
    lines: [{ description: "Wartung {monat} {jahr}", quantity: 1000, unit: "Psch." as const, unitPrice: 50_000, taxRate: 1900 as const }],
    recurrence: "P1M",
    nextDate: "2026-09-30",
    endDate: null,
    servicePeriod: "laufend" as const,
    mode: "entwurf" as const,
    ...overrides,
  });

  const stored = async (id: string) => (await recurring.getRecurring(id))!.recurring;
  const rechnungen = () => sql`select contact_person_id, buyer, intro, xml, pdf_sha256, number from invoices order by issue_date`;

  it("steht nach dem Festschreiben im PDF, in der E-Rechnung und in den Platzhaltern; spätere Änderungen berühren die Rechnung nicht", async () => {
    const { loadFile } = await import("../../storage.ts");
    const vorlage = await recurring.createRecurring(
      actor,
      template({ mode: "festschreiben", intro: "{anrede}, Abrechnung {monat} für {ansprechpartner}.", endDate: "2026-10-30" }),
    );
    expect(vorlage.contactPersonId).toBe(mara);
    expect(await recurring.runDueRecurring("2026-09-30", kleinunternehmerStand)).toMatchObject({ created: 1, finalized: 1, errors: [] });

    const [september] = await rechnungen();
    const { ansprechpartner } = september!.buyer as { ansprechpartner?: unknown };
    expect(ansprechpartner).toEqual({
      name: maraInput.name,
      email: maraInput.email,
      funktion: maraInput.funktion,
      abteilung: maraInput.abteilung,
      anrede: maraInput.anrede,
    });
    expect(september!.intro).toBe("Sehr geehrte Frau Beispiel, Abrechnung September für Mara Beispiel.");
    // BT-56 am Käufer; der Verkäufer hat einen eigenen Ansprechpartner (BT-41)
    expect(september!.xml.match(/<ram:BuyerTradeParty>([\s\S]*?)<\/ram:BuyerTradeParty>/)?.[1]).toContain("<ram:PersonName>Mara Beispiel</ram:PersonName>");
    const pdf = pdfText(await loadFile(september!.pdf_sha256));
    expect(pdf).toMatch(/Einkauf\s+Mara Beispiel/);
    expect(pdf).not.toContain("z. Hd.");

    // Andere Person in der Vorlage, die bisherige heißt anders: nur die nächste Rechnung folgt
    const jonas = await persons.createContactPerson(actor, contactId, { name: "Jonas Muster" });
    await persons.updateContactPerson(actor, mara, { ...maraInput, name: "Mara Beispielmann" });
    await recurring.updateRecurring(
      actor,
      vorlage.id,
      template({ mode: "festschreiben", contactPersonId: jonas, nextDate: "2026-10-30", endDate: "2026-10-30" }),
    );
    expect(await recurring.runDueRecurring("2026-10-30", kleinunternehmerStand)).toMatchObject({ created: 1, finalized: 1, errors: [] });
    const [unveraendert, oktober] = await rechnungen();
    expect(unveraendert).toEqual(september);
    expect(oktober!.buyer).toMatchObject({ ansprechpartner: { name: "Jonas Muster" } });
    expect((await integrity.checkIntegrity("2026-11-10")).problems).toEqual([]);
  }, 60_000);

  it("steht auch am Entwurf; ohne Auswahl bleibt er leer, selbst wenn der Kunde genau eine Person hat", async () => {
    await recurring.createRecurring(actor, template({ name: "A mit Person", endDate: "2026-09-30" }));
    const { contactPersonId: _ohne, ...ohneAngabe } = template({ name: "B ohne Angabe", endDate: "2026-09-30" });
    expect((await recurring.createRecurring(actor, ohneAngabe)).contactPersonId).toBeNull();
    expect(await recurring.runDueRecurring("2026-09-30", kleinunternehmerStand)).toMatchObject({ created: 2, errors: [] });
    const rows = await sql`select r.name, i.contact_person_id from invoices i join recurring_invoices r on r.id = i.recurring_id order by r.name`;
    expect(rows.map((row) => row.contact_person_id)).toEqual([mara, null]);
  });

  it("wählbar sind nur aktive Personen des Kunden; die schon gewählte bleibt beim Speichern auch deaktiviert", async () => {
    const fremd = await persons.createContactPerson(actor, otherContactId, { name: "Fremde Person" });
    const weg = await persons.createContactPerson(actor, contactId, { name: "Ehemals Beispiel" });
    await expect(recurring.createRecurring(actor, template({ contactPersonId: fremd }))).rejects.toMatchObject({
      message: expect.stringMatching(/anderen Kunden/),
      felder: ["contactPersonId"],
    });
    await expect(recurring.createRecurring(actor, template({ contactPersonId: crypto.randomUUID() }))).rejects.toThrow(/nicht gefunden/);
    const { id } = await recurring.createRecurring(actor, template({ contactPersonId: weg }));
    await persons.setContactPersonActive(actor, weg, false);
    await expect(recurring.createRecurring(actor, template({ contactPersonId: weg }))).rejects.toThrow(/deaktiviert/);

    await recurring.updateRecurring(actor, id, template({ contactPersonId: weg, note: "geändert" }));
    expect(await stored(id)).toMatchObject({ contactPersonId: weg, note: "geändert" });
    // Der Kunde wechselt, die Person passt nicht mehr
    await expect(recurring.updateRecurring(actor, id, template({ contactId: otherContactId, contactPersonId: weg }))).rejects.toThrow(/anderen Kunden/);
    await recurring.updateRecurring(actor, id, template({ contactId: otherContactId, contactPersonId: fremd }));
    expect(await stored(id)).toMatchObject({ contactId: otherContactId, contactPersonId: fremd });
    await recurring.updateRecurring(actor, id, template({ contactPersonId: null }));
    expect((await stored(id)).contactPersonId).toBeNull();
  });

  it("inzwischen deaktiviert: Die Rechnung entsteht ohne sie und ohne Fehler, wieder aktiviert steht sie auf der nächsten", async () => {
    const { id } = await recurring.createRecurring(actor, template({ endDate: "2026-10-30" }));
    await persons.setContactPersonActive(actor, mara, false);
    expect(await recurring.runDueRecurring("2026-09-30", kleinunternehmerStand)).toMatchObject({ created: 1, errors: [] });
    expect(await stored(id)).toMatchObject({ contactPersonId: mara, lastError: null });
    await persons.setContactPersonActive(actor, mara, true);
    expect(await recurring.runDueRecurring("2026-10-30", kleinunternehmerStand)).toMatchObject({ created: 1, errors: [] });
    expect((await rechnungen()).map((row) => row.contact_person_id)).toEqual([null, mara]);
  });

  it("REST-API: Ein neuer Kunde nimmt die Person mit, derselbe lässt sie stehen", async () => {
    const { id } = await recurring.createRecurring(actor, template({ active: false }));
    await recurring.patchPausedRecurring(actor, id, { contactId: contactId.toUpperCase() });
    await recurring.patchPausedRecurring(actor, id, { name: "Neuer Name" });
    expect(await stored(id)).toMatchObject({ contactId, contactPersonId: mara, name: "Neuer Name" });
    await recurring.patchPausedRecurring(actor, id, { contactId: otherContactId });
    expect(await stored(id)).toMatchObject({ contactId: otherContactId, contactPersonId: null });
  });

  it("REST-API: Ein neuer Kunde verwirft die Antwort zum Privatkunden im EU-Ausland (#3656), derselbe behält sie", async () => {
    const taxDetails = {
      exemption: null,
      ancillary: null,
      foreignPlace: null,
      assetDisposal: true,
      euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" as const },
    };
    const { id } = await recurring.createRecurring(actor, template({ active: false, taxDetails }));
    await recurring.patchPausedRecurring(actor, id, { contactId });
    expect(await stored(id)).toMatchObject({ taxDetails });
    await recurring.patchPausedRecurring(actor, id, { contactId: otherContactId });
    const { euConsumer: _antwort, ...rest } = taxDetails;
    expect((await stored(id)).taxDetails).toEqual(rest);
    await recurring.patchPausedRecurring(actor, id, { contactId, taxDetails });
    expect(await stored(id)).toMatchObject({ contactId, taxDetails });
  });
});
