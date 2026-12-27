import type { EuConsumerDetails, TaxTreatment } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/*
 * Schwelle von 10.000 € für Privatkunden im EU-Ausland (#3656): was die Antwort an der Rechnung bewirkt, zu welchem Jahr sie
 * zählt und wann das Festschreiben zurückfragt. Die Rechnung selbst prüft packages/core/src/eu-schwelle.test.ts.
 */
describe.skipIf(!testDatabaseUrl)("Schwelle für Privatkunden im EU-Ausland (Postgres, #3656)", { timeout: 30_000 }, () => {
  let sql: postgres.Sql;
  let invoices: typeof import("./index.ts");
  let schwelle: typeof import("./eu-schwelle.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let bank: typeof import("../bank/index.ts");
  const actor = "eu-schwelle";
  const JAHR = 2026;

  const DIGITAL: EuConsumerDetails = { isPrivateCustomer: true, supplyKind: "electronic_or_distance" };
  const LIVE: EuConsumerDetails = { isPrivateCustomer: true, supplyKind: "virtual_event" };
  const UEBRIG: EuConsumerDetails = { isPrivateCustomer: true, supplyKind: "other_supply" };

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    schwelle = await import("./eu-schwelle.ts");
    contacts = await import("../stammdaten/contacts.ts");
    bank = await import("../bank/index.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(versteuerung: "ist" | "soll" = "ist", kleinunternehmer = false) {
    await leeren(sql)`truncate write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines,
      invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kleinunternehmer})`;
  }
  beforeEach(async () => {
    await firma();
  });

  const kunde = async (land = "AT", plz = "1010") =>
    (
      await contacts.createContact(actor, {
        kundennummer: "",
        name: "Leopold Beispiel",
        strasse: "Musterring 4",
        plz,
        ort: "Musterstadt",
        land,
        email: "leopold@example.com",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;

  type Angaben = { netto?: number; ausgestellt?: string; leistung?: string; antwort?: EuConsumerDetails; taxTreatment?: TaxTreatment };

  const eingabe = (
    contactId: string,
    { netto = 100_000, ausgestellt = "2026-09-20", leistung = ausgestellt, antwort, taxTreatment = "regulaer" }: Angaben,
  ) => ({
    contactId,
    issueDate: ausgestellt,
    serviceFrom: leistung,
    serviceTo: leistung,
    paymentTermDays: 14,
    format: "zugferd" as const,
    note: "",
    taxTreatment,
    taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false, ...(antwort ? { euConsumer: antwort } : {}) },
    lines: [
      {
        description: "Onlinekurs",
        quantity: 1000,
        unit: "Stk." as const,
        unitPrice: netto,
        taxRate: taxTreatment === "regulaer" ? (1900 as const) : (0 as const),
      },
    ],
  });
  const entwurf = async (contactId: string, angaben: Angaben) => (await invoices.createDraft(actor, eingabe(contactId, angaben))).id;
  const festschreiben = (id: string, euSchwelle?: { vorjahr: number; laufend: number; rechnung: number }) =>
    invoices.finalizeInvoice(actor, id, kleinunternehmerStand, { euSchwelle });
  const rechnung = async (contactId: string, angaben: Angaben) => festschreiben(await entwurf(contactId, angaben));
  const stand = () => schwelle.euSchwellenStand(JAHR);

  /** Zahlungseingang aus einem Kontoauszug, der Rechnung zugeordnet: Bei Ist-Versteuerung zählt er für die Voranmeldung */
  async function bezahlen(invoiceId: string, datum: string, betrag: string) {
    const kopf = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
    const zeile = [datum, datum, "Gebucht", "Beispiel", "Testfirma", "Zahlung", "Eingang", "DE02100100100006820101", betrag, "", "", ""];
    const bytes = new TextEncoder().encode(`${kopf}${zeile.map((c) => `"${c}"`).join(";")}\n`);
    await bank.importStatement(actor, { bytes, filename: "umsaetze.csv" }, null);
    const [tx] = await sql`select id, amount from bank_transactions`;
    await bank.allocate(actor, { kind: "invoice", transactionId: tx!.id, invoiceId, amount: Number(tx!.amount) });
  }

  // Abschn. 3a.9a Abs. 1 Satz 1 Nr. 1 Satz 2 UStAE: Es zählen die Umsätze, die im Kalenderjahr ausgeführt wurden
  it.each(["ist", "soll"] as const)("%s: Das Jahr folgt dem Leistungstag, nicht Rechnung und Zahlung", async (versteuerung) => {
    await firma(versteuerung);
    const wien = await kunde();
    const { id } = await rechnung(wien, { netto: 100_000, leistung: "2025-12-30", ausgestellt: "2026-01-10", antwort: DIGITAL });
    await bezahlen(id, "20.01.26", "1.190,00");
    await rechnung(wien, { netto: 30_000, leistung: "2026-01-02", antwort: DIGITAL });
    expect(await stand()).toMatchObject({ vorjahr: { schwelle: 100_000 }, laufend: { schwelle: 30_000 }, stufe: "darunter" });
  });

  it("fragt bei genau 10.000,00 € nicht zurück und einen Cent darüber schon", async () => {
    const wien = await kunde();
    const lyon = await kunde("FR", "69002");
    await rechnung(wien, { netto: 600_000, antwort: DIGITAL });

    const mehr = await entwurf(lyon, { netto: 400_001, antwort: DIGITAL });
    const fehler = await festschreiben(mehr).catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(invoices.EuSchwelleError);
    expect(fehler).toMatchObject({ jahr: JAHR, vorjahr: 0, laufend: 600_000, rechnung: 400_001 });
    // Abgelehnt heißt: weiter Entwurf, ohne Nummer
    expect((await invoices.getInvoice(mehr))!.invoice).toMatchObject({ status: "draft", number: null });

    await rechnung(lyon, { netto: 400_000, antwort: DIGITAL });
    expect(await stand()).toMatchObject({ laufend: { schwelle: 1_000_000 }, stufe: "darunter", nahe: true });
  });

  it("schreibt nach der Bestätigung genau dieser Beträge fest", async () => {
    const wien = await kunde();
    await rechnung(wien, { netto: 900_000, antwort: DIGITAL });
    const id = await entwurf(wien, { netto: 200_000, antwort: DIGITAL });
    await expect(festschreiben(id, { vorjahr: 0, laufend: 800_000, rechnung: 200_000 })).rejects.toThrow(invoices.EuSchwelleError);
    const { number } = await festschreiben(id, { vorjahr: 0, laufend: 900_000, rechnung: 200_000 });
    expect(await stand()).toMatchObject({ stufe: "ueberschritten", ueberschreitend: { id, nummer: number } });
  });

  it("fragt nach dem Vorjahr über der Schwelle schon bei der ersten Rechnung des Jahres", async () => {
    const wien = await kunde();
    await festschreiben(await entwurf(wien, { netto: 1_000_001, ausgestellt: "2025-06-10", antwort: DIGITAL }), {
      vorjahr: 0,
      laufend: 0,
      rechnung: 1_000_001,
    });
    await expect(rechnung(wien, { netto: 100, antwort: DIGITAL })).rejects.toMatchObject({ vorjahr: 1_000_001, laufend: 0, rechnung: 100 });
    // Ist der Leistungsort schon im Ausland bestätigt, ist nichts mehr zu fragen
    const ausland = eingabe(wien, { netto: 100, antwort: DIGITAL, taxTreatment: "eu_sonstige" });
    const { id } = await invoices.createDraft(actor, {
      ...ausland,
      taxDetails: { ...ausland.taxDetails, foreignPlace: { country: "AT", noForeignVat: true } },
    });
    expect((await festschreiben(id)).status).toBe("final");
  });

  // § 3a Abs. 3 Nr. 3 Satz 2 UStG kennt keine Schwelle
  it("führt Streaming und virtuelle Teilnahme getrennt, ab dem ersten Euro und ohne Rückfrage", async () => {
    const wien = await kunde();
    await rechnung(wien, { netto: 2_000_000, antwort: LIVE });
    expect(await stand()).toMatchObject({
      stufe: "keine",
      ueberschreitend: null,
      laufend: { schwelle: 0, ohne_schwelle: 2_000_000 },
      laender: [{ einordnung: "ohne_schwelle", land: "AT", vorjahr: 0, laufend: 2_000_000 }],
    });
  });

  it("zählt weder Unternehmen noch übrige Leistungen noch andere Länder; ohne Antwort bleibt die Rechnung ungeklärt", async () => {
    const wien = await kunde();
    await rechnung(wien, { netto: 2_000_000, antwort: UEBRIG });
    await rechnung(wien, { netto: 2_000_000, antwort: { isPrivateCustomer: false, supplyKind: null } });
    await rechnung(await kunde("DE", "93047"), { netto: 2_000_000 });
    await rechnung(await kunde("CH", "8001"), { netto: 2_000_000 });
    expect(await stand()).toMatchObject({ stufe: "keine", laender: [] });
    const { id } = await rechnung(wien, { netto: 48_000 });
    const mitOffener = await stand();
    expect(mitOffener.laufend).toEqual({ schwelle: 0, ohne_schwelle: 0, ungeklaert: 48_000 });
    expect(mitOffener.rechnungen.filter((r) => r.einordnung === "ungeklaert").map((r) => r.id)).toEqual([id]);
  });

  it("speichert die Antwort an der Rechnung und sperrt sie mit dem Festschreiben", async () => {
    const wien = await kunde();
    const id = await entwurf(wien, { antwort: UEBRIG });
    await invoices.updateDraft(actor, id, eingabe(wien, { antwort: DIGITAL }));
    await festschreiben(id);
    const gespeichert = async () => (await sql`select tax_details -> 'euConsumer' as antwort from invoices where id = ${id}`)[0]!.antwort;
    expect(await gespeichert()).toEqual(DIGITAL);
    await expect(invoices.updateDraft(actor, id, eingabe(wien, { antwort: UEBRIG }))).rejects.toThrow(/festgeschrieben/);
    await expect(sql`update invoices set tax_details = jsonb_set(tax_details, '{euConsumer,supplyKind}', '"other_supply"') where id = ${id}`).rejects.toThrow();
    expect(await gespeichert()).toEqual(DIGITAL);
  });

  it("verwirft die Antwort, wenn die Behandlung sie nicht braucht", async () => {
    const wien = await kunde();
    const id = await entwurf(wien, { antwort: DIGITAL, taxTreatment: "reverse_charge" });
    expect((await invoices.getInvoice(id))!.invoice.taxDetails).not.toHaveProperty("euConsumer");
  });

  it("nimmt ein Storno aus dem Jahr der stornierten Leistung heraus", async () => {
    const wien = await kunde();
    const { id } = await rechnung(wien, { netto: 900_000, ausgestellt: "2025-12-10", antwort: DIGITAL });
    expect(await stand()).toMatchObject({ vorjahr: { schwelle: 900_000 } });
    expect((await invoices.cancelInvoice(actor, id, "2026-03-01")).status).toBe("final");
    expect(await stand()).toMatchObject({ stufe: "keine", vorjahr: { schwelle: 0 }, laufend: { schwelle: 0 }, laender: [] });
  });

  it("lässt den Ersatz einer Rechnung ohne Steuerangaben die Antwort nachholen", async () => {
    const wien = await kunde();
    const original = await invoices.createDraft(actor, { ...eingabe(wien, { netto: 50_000 }), taxDetails: null });
    await festschreiben(original.id);
    await invoices.cancelInvoice(actor, original.id, "2026-10-01");
    const ersatz = await invoices.copyInvoice(actor, original.id, "2026-10-01", { replacement: true });
    await invoices.updateDraft(actor, ersatz.id, { ...eingabe(wien, { netto: 50_000, antwort: DIGITAL }), issueDate: "2026-10-01" });
    await festschreiben(ersatz.id);
    expect((await stand()).laufend).toEqual({ schwelle: 50_000, ohne_schwelle: 0, ungeklaert: 0 });
  });

  it("lässt den Ersatz mit anderen Steuerangaben weiter nicht zu", async () => {
    const e = eingabe(await kunde(), { netto: 50_000 });
    const original = await invoices.createDraft(actor, { ...e, taxDetails: null });
    await festschreiben(original.id);
    await invoices.cancelInvoice(actor, original.id, "2026-10-01");
    const ersatz = await invoices.copyInvoice(actor, original.id, "2026-10-01", { replacement: true });
    const taxDetails = { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: true };
    await invoices.updateDraft(actor, ersatz.id, { ...e, taxDetails, issueDate: "2026-10-01" });
    await expect(festschreiben(ersatz.id)).rejects.toThrow("müssen mit der ersetzten Rechnung übereinstimmen");
  });

  it("lässt Gutschriften außen vor: Die stellt kein Privatkunde aus", async () => {
    const id = await entwurf(await kunde(), { netto: 50_000 });
    await sql`update invoices set document_type = 'gutschrift' where id = ${id}`;
    await festschreiben(id);
    expect((await stand()).rechnungen).toEqual([]);
  });

  it("fragt Kleinunternehmer nicht", async () => {
    await firma("ist", true);
    const wien = await kunde();
    const id = await entwurf(wien, { netto: 2_000_000, antwort: DIGITAL, taxTreatment: "kleinunternehmer" });
    expect((await festschreiben(id)).status).toBe("final");
  });
});
