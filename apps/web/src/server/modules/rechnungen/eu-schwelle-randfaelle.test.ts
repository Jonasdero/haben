import type { EuConsumerDetails, TaxTreatment } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { kuerzeKorrektur } from "./test-korrektur.ts";

/*
 * Randfälle der Schwelle für Privatkunden im EU-Ausland (#3656), die erwarteten Werte von Hand gerechnet: Storno mit Korrektur,
 * gleichzeitiges Festschreiben, Leistungstag am Jahreswechsel und Wechsel der Besteuerung. Der Normalfall steht in
 * eu-schwelle.test.ts.
 */
describe.skipIf(!testDatabaseUrl)("Schwelle für Privatkunden im EU-Ausland: Randfälle (Postgres, #3656)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let invoices: typeof import("./index.ts");
  let schwelle: typeof import("./eu-schwelle.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let formats: typeof import("./number-formats.ts");
  const actor = "eu-schwelle-randfaelle";
  const DIGITAL: EuConsumerDetails = { isPrivateCustomer: true, supplyKind: "electronic_or_distance" };

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    schwelle = await import("./eu-schwelle.ts");
    contacts = await import("../stammdaten/contacts.ts");
    formats = await import("./number-formats.ts");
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

  const kunde = async (name: string, land = "AT", plz = "1010", kundennummer = "") =>
    (
      await contacts.createContact(actor, {
        kundennummer,
        name,
        strasse: "Musterring 4",
        plz,
        ort: "Musterstadt",
        land,
        email: "kunde@example.com",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;

  type Angaben = {
    netto: number;
    ausgestellt?: string;
    von?: string | null;
    bis?: string | null;
    antwort?: EuConsumerDetails;
    taxTreatment?: TaxTreatment;
    mehr?: Record<string, unknown>;
  };
  const eingabe = (
    contactId: string,
    { netto, ausgestellt = "2026-09-20", von = ausgestellt, bis = von, antwort = DIGITAL, taxTreatment = "regulaer", mehr = {} }: Angaben,
  ) => ({
    contactId,
    issueDate: ausgestellt,
    serviceFrom: von,
    serviceTo: bis,
    paymentTermDays: 14,
    format: "zugferd" as const,
    note: "",
    taxTreatment,
    taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false, euConsumer: antwort },
    lines: [
      {
        description: "Onlinekurs",
        quantity: 1000,
        unit: "Stk." as const,
        unitPrice: netto,
        taxRate: taxTreatment === "regulaer" ? (1900 as const) : (0 as const),
      },
    ],
    ...mehr,
  });
  const entwurf = async (contactId: string, angaben: Angaben) => (await invoices.createDraft(actor, eingabe(contactId, angaben))).id;
  const festschreiben = (id: string, euSchwelle?: { vorjahr: number; laufend: number; rechnung: number }) =>
    invoices.finalizeInvoice(actor, id, kleinunternehmerStand, { euSchwelle });
  const rechnung = async (contactId: string, angaben: Angaben) => festschreiben(await entwurf(contactId, angaben));
  const stand = (jahr = 2026) => schwelle.euSchwellenStand(jahr);

  it("eine Korrektur mindert den Stand; das Storno der Rechnung nimmt beide heraus, und danach zählt die volle Schwelle", async () => {
    const wien = await kunde("Wien");
    const original = await rechnung(wien, { netto: 600_000 });
    const korrektur = await invoices.createCorrection(actor, original.id, "2026-09-25");
    await kuerzeKorrektur(invoices, actor, korrektur.id);
    await festschreiben(korrektur.id);
    expect((await stand()).laufend.schwelle).toBe(300_000);
    // Das Storno der Korrektur verweist auf die Korrektur, nicht auf die Rechnung
    await invoices.cancelInvoice(actor, original.id, "2026-10-01");
    expect((await stand()).laufend.schwelle).toBe(0);
    await expect(rechnung(wien, { netto: 1_000_001, ausgestellt: "2026-10-02" })).rejects.toThrow(invoices.EuSchwelleError);
  });

  /** Hält die erste Festschreibung vor dem Commit an, bis die zweite wartet; so hängt der Ausgang nicht an der Geschwindigkeit */
  async function ueberlappend(erste: string, zweite: string): Promise<string> {
    const { withActor } = await import("../../db/actor.ts");
    const { finalizeDraft } = await import("./invoice-finalize.ts");
    let ergebnis: Promise<string> | undefined;
    await withActor(actor, async (tx) => {
      await finalizeDraft(tx, erste, kleinunternehmerStand);
      ergebnis = festschreiben(zweite).then(
        (r) => r.status,
        (e: Error) => e.name,
      );
      await expect
        .poll(
          async () =>
            Number(
              (
                await sql`select count(*) as n from pg_locks where not granted and database = (select oid from pg_database where datname = current_database())`
              )[0]!.n,
            ),
          { timeout: 20_000 },
        )
        .toBeGreaterThan(0);
    });
    return ergebnis!;
  }

  it.each(["je Kunde", "monatlich", "gemeinsam"] as const)(
    "zwei gleichzeitige Rechnungen kommen nicht zusammen über die Schwelle, Zähler %s",
    async (zaehler) => {
      const jeKunde = zaehler === "je Kunde";
      if (zaehler !== "gemeinsam")
        await formats.saveNumberFormats(actor, {
          invoice: jeKunde ? "RE-{JJJJ}-{KUNDENNR}-{NNN}" : "RE-{JJJJ}-{MM}-{NNN}",
          quote: "AN-{JJJJ}-{NNN}",
          invoicePerCustomer: jeKunde,
          quotePerCustomer: false,
          invoiceMonthly: !jeKunde,
        });
      const [wien, lyon] = [await kunde("Wien", "AT", "1010", "WIEN"), await kunde("Lyon", "FR", "69002", "LYON")];
      const erste = await entwurf(wien, { netto: 600_000, ausgestellt: "2026-08-31" });
      const zweite = await entwurf(lyon, { netto: 600_000, ausgestellt: "2026-09-01" });
      expect(await ueberlappend(erste, zweite)).toBe("EuSchwelleError");
      expect((await stand()).laufend.schwelle).toBe(600_000);
    },
  );

  it("Kette und Siegel bleiben mit und ohne die Antwort gültig", async () => {
    await leeren(sql)`truncate seals, audit_log, audit_chain cascade`;
    await firma();
    const wien = await kunde("Wien");
    const alt = await invoices.createDraft(actor, { ...eingabe(wien, { netto: 10_000 }), taxDetails: null });
    await festschreiben(alt.id);
    const alt2 = await invoices.createDraft(actor, {
      ...eingabe(wien, { netto: 10_000 }),
      taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false },
    });
    await festschreiben(alt2.id);
    const siegel = async () => [...(await sql`select * from seals order by 1, 2`)].map((z) => JSON.stringify(z));
    const vorher = await siegel();
    await rechnung(wien, { netto: 20_000 });
    await stand();
    const nachher = await siegel();
    expect(vorher.length).toBeGreaterThan(0);
    expect(vorher.every((z) => nachher.includes(z))).toBe(true);
    const { checkIntegrity } = await import("../auswertungen/index.ts");
    const ergebnis = await checkIntegrity();
    expect(ergebnis.seals).toBeGreaterThan(0);
    expect(ergebnis.problems).toEqual([]);
  });

  it("ein Leistungszeitraum über den Jahreswechsel zählt im Jahr des Endes", async () => {
    const wien = await kunde("Wien");
    await rechnung(wien, { netto: 100_000, ausgestellt: "2026-01-20", von: "2025-12-15", bis: "2026-01-15" });
    await rechnung(wien, { netto: 40_000, ausgestellt: "2026-01-20", von: "2025-12-30", bis: null });
    const s = await stand();
    expect([s.vorjahr.schwelle, s.laufend.schwelle]).toEqual([40_000, 100_000]);
  });

  it("Fremdwährung zählt in Euro (2.000,00 USD zu 1,25 = 1.600,00 €)", async () => {
    await firma("soll");
    const wien = await kunde("Wien");
    await rechnung(wien, { netto: 200_000, mehr: { currency: "USD", exchangeRate: "1.25" } });
    expect((await stand()).laufend.schwelle).toBe(160_000);
  });

  it("Abschlag 4.000 € und Schlussrechnung über 11.000 € zählen zusammen 11.000 €, die Schlussrechnung fragt", async () => {
    const wien = await kunde("Wien");
    const abschlag = await rechnung(wien, { netto: 400_000, ausgestellt: "2026-08-01", mehr: { variant: "abschlag", advanceType: "anzahlung" } });
    const schluss = await entwurf(wien, { netto: 1_100_000, ausgestellt: "2026-09-20", mehr: { variant: "schluss", deducts: [abschlag.id] } });
    const fehler = await festschreiben(schluss).catch((e: unknown) => e);
    expect(fehler).toMatchObject({ laufend: 400_000, rechnung: 700_000 });
    await festschreiben(schluss, { vorjahr: 0, laufend: 400_000, rechnung: 700_000 });
    const s = await stand();
    expect(s.laufend.schwelle).toBe(1_100_000);
    // „Ersatzrechnung erstellen“ gibt es für beide nicht
    expect(s.rechnungen.map((r) => r.ohneErsatz)).toEqual(["abschlag", "abschlag"]);
    await expect(invoices.copyInvoice(actor, abschlag.id, "2026-10-01", { replacement: true })).rejects.toThrow("lassen sich nicht kopieren");
  });

  it("eine Ersatzrechnung ohne Leistungszeitraum im neuen Jahr wird am Leistungstag des Originals geprüft", async () => {
    const wien = await kunde("Wien");
    await rechnung(wien, { netto: 800_000, ausgestellt: "2025-11-10" });
    const original = await festschreiben(await entwurf(wien, { netto: 300_000, ausgestellt: "2025-12-20", von: null, bis: null }), {
      vorjahr: 0,
      laufend: 800_000,
      rechnung: 300_000,
    });
    await invoices.cancelInvoice(actor, original.id, "2026-01-10");
    const ersatz = await invoices.copyInvoice(actor, original.id, "2026-01-10", { replacement: true });
    const fehler = await festschreiben(ersatz.id).catch((e: unknown) => e);
    expect(fehler).toMatchObject({ jahr: 2025, vorjahr: 0, laufend: 800_000, rechnung: 300_000 });
  });

  it("„EU: Dienstleistung ohne Reverse Charge“ fragt bei der überschreitenden Rechnung, danach nicht mehr", async () => {
    const wien = await kunde("Wien");
    await rechnung(wien, { netto: 900_000 });
    const mitOrt = (netto: number) => {
      const e = eingabe(wien, { netto, taxTreatment: "eu_sonstige" });
      return { ...e, taxDetails: { ...e.taxDetails, foreignPlace: { country: "AT", noForeignVat: true } } };
    };
    const { id } = await invoices.createDraft(actor, mitOrt(200_000));
    await expect(festschreiben(id)).rejects.toThrow(invoices.EuSchwelleError);
    await festschreiben(id, { vorjahr: 0, laufend: 900_000, rechnung: 200_000 });
    const naechste = await invoices.createDraft(actor, mitOrt(100_000));
    expect((await festschreiben(naechste.id)).status).toBe("final");
  });

  it("fragt nach dem Wechsel zu § 19 noch bei Leistungen aus der Zeit davor", async () => {
    const wien = await kunde("Wien");
    await rechnung(wien, { netto: 900_000, ausgestellt: "2025-11-10" });
    const guard = await import("../auswertungen/settings-guard.ts");
    const company = await import("../stammdaten/company.ts");
    const input = company.companySchema.parse({ ...(await company.loadCompany()) });
    const heute = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    await guard.saveCompany(actor, { ...input, kleinunternehmer: true }, heute);
    const id = await entwurf(wien, { netto: 200_000, ausgestellt: heute, von: "2025-12-15" });
    expect(await invoices.finalizeIssues(id)).toEqual([]);
    const ergebnis = await festschreiben(id).then(
      (r) => r.status,
      (e: Error) => e.name,
    );
    expect(ergebnis).toBe("EuSchwelleError");
  });

  it("eine übernommene fremde Rechnung zählt mit ihrem Leistungstag", async () => {
    const wien = await kunde("Wien");
    const { adoptForeignInvoice } = await import("./fremdrechnung.ts");
    await adoptForeignInvoice(
      actor,
      {
        number: "SHOP-1",
        issueDate: "2026-01-10",
        dueDate: "2026-01-24",
        contactId: wien,
        taxTreatment: "regulaer",
        exemptionReason: "",
        serviceFrom: "2025-12-30",
        serviceTo: "2025-12-30",
        taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false, euConsumer: DIGITAL },
        taxes: [{ rate: 1900, net: 25_000, tax: 4_750 }],
      } as Parameters<typeof adoptForeignInvoice>[1],
      new TextEncoder().encode("%PDF-1.7\n% Testdatei\n%%EOF\n"),
      kleinunternehmerStand,
    );
    const s = await stand();
    expect([s.vorjahr.schwelle, s.laufend.schwelle]).toEqual([25_000, 0]);
  });

  it("Rechnungen aus der Kleinunternehmerzeit stehen nach dem Wechsel als ungeklärt da", async () => {
    await firma("ist", true);
    const wien = await kunde("Wien");
    await sql`update company set founded_on = '2025-01-01'`;
    const id = await entwurf(wien, { netto: 70_000, ausgestellt: "2026-11-10", taxTreatment: "kleinunternehmer" });
    await festschreiben(id);
    await sql`update company set kleinunternehmer = false`;
    expect((await stand()).laufend).toEqual({ schwelle: 0, ohne_schwelle: 0, ungeklaert: 70_000 });
  });

  it("auch die Ersatzrechnung einer Rechnung nach § 19 UStG trägt keine Antwort und bleibt ungeklärt", async () => {
    // Aus der Vorgabe heraus Kleinunternehmer von Anfang an, wie in kleinunternehmer-nach-wechsel.test.ts
    await leeren(sql)`truncate einrichtung, company, seals, audit_log, audit_chain cascade`;
    const guard = await import("../auswertungen/settings-guard.ts");
    const company = await import("../stammdaten/company.ts");
    const anschrift = { name: "Testfirma", strasse: "Musterstraße 1", plz: "93047", ort: "Regensburg", email: "rechnung@example.com" };
    const angaben = { ...anschrift, steuernummer: "198/113/10010", bundesland: "BY", iban: "DE89370400440532013000", kleinunternehmer: true };
    const input = company.companySchema.parse({ ...(await company.loadCompany()), ...angaben });
    await guard.saveCompany(actor, input, "2025-06-01");
    await guard.saveCompany(actor, { ...input, kleinunternehmer: false, regelbesteuerungAb: "2026-01-01" }, "2026-02-01");

    const wien = await kunde("Wien");
    const leistung = { netto: 70_000, von: "2025-11-10", taxTreatment: "kleinunternehmer" } as const;
    const original = await rechnung(wien, { ...leistung, ausgestellt: "2026-02-01" });
    await rechnung(wien, { netto: 20_000, ausgestellt: "2026-02-10", antwort: { isPrivateCustomer: true, supplyKind: null } });
    await invoices.cancelInvoice(actor, original.id, "2026-03-01");
    const ersatz = await invoices.copyInvoice(actor, original.id, "2026-03-01", { replacement: true });
    await invoices.updateDraft(actor, ersatz.id, eingabe(wien, { ...leistung, ausgestellt: "2026-03-01", antwort: DIGITAL }));
    await festschreiben(ersatz.id);

    const s = await stand();
    expect(s.vorjahr).toEqual({ schwelle: 0, ohne_schwelle: 0, ungeklaert: 70_000 });
    // Nur bei der ersten hilft eine Ersatzrechnung
    expect(s.rechnungen.map((r) => [r.netto, r.einordnung, r.ohneErsatz])).toEqual([
      [20_000, "ungeklaert", null],
      [70_000, "ungeklaert", "kleinunternehmer"],
    ]);
  });

  it("nach einer festgeschriebenen Korrektur gibt es keine Ersatzrechnung, die Antwort lässt sich nicht nachholen", async () => {
    const wien = await kunde("Wien");
    const antwort = { isPrivateCustomer: true, supplyKind: null };
    await rechnung(wien, { netto: 10_000, ausgestellt: "2026-09-10", antwort });
    const original = await rechnung(wien, { netto: 80_000, antwort });
    const korrektur = await invoices.createCorrection(actor, original.id, "2026-09-25");
    await kuerzeKorrektur(invoices, actor, korrektur.id);
    const ohneErsatz = async () => (await stand()).rechnungen.map((r) => [r.netto, r.ohneErsatz]);
    const andere = [10_000, null];
    expect(await ohneErsatz()).toEqual([[80_000, null], andere]);
    await festschreiben(korrektur.id);
    expect(await ohneErsatz()).toEqual([[40_000, "korrektur"], andere]);

    await invoices.cancelInvoice(actor, original.id, "2026-10-01");
    const ersetzen = async () => {
      const ersatz = await invoices.copyInvoice(actor, original.id, "2026-10-01", { replacement: true });
      await festschreiben(ersatz.id);
    };
    await expect(ersetzen()).rejects.toThrow("Eine bestehende Rechnungskorrektur muss vor dem Austausch fachlich geklärt werden");
  });

  it("ein Korrekturentwurf mindert den Stand noch nicht", async () => {
    const original = await rechnung(await kunde("Wien"), { netto: 800_000 });
    const korrektur = await invoices.createCorrection(actor, original.id, "2026-09-25");
    await kuerzeKorrektur(invoices, actor, korrektur.id);
    expect((await stand()).laufend.schwelle).toBe(800_000);
    await festschreiben(korrektur.id);
    expect((await stand()).laufend.schwelle).toBe(400_000);
  });

  it("fragt Kleinunternehmer auch bei einer Behandlung ohne § 19 nicht", async () => {
    await firma("ist", true);
    await sql`update company set founded_on = '2020-01-01'`;
    const e = eingabe(await kunde("Wien"), { netto: 1_100_000, taxTreatment: "eu_sonstige" });
    const { id } = await invoices.createDraft(actor, { ...e, taxDetails: { ...e.taxDetails, foreignPlace: { country: "AT", noForeignVat: true } } });
    expect((await festschreiben(id)).status).toBe("final");
  });
});
