import type { ElsterClient } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { EricGeprueftClient } from "../../test-eric.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** Zusammenfassende Meldung, außerhalb von Haben abgegeben und hier vermerkt (#2727) */
describe.skipIf(!testDatabaseUrl)("Zusammenfassende Meldung: Abgabe vermerken (Postgres)", () => {
  let zm: typeof import("./zm.ts");
  let vermerk: typeof import("./zm-vermerk.ts");
  let pruefen: typeof import("./zm-pruefen.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let crypto: typeof import("../../crypto.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const q3 = { year: 2026, month: 43 };
  const q4 = { year: 2026, month: 44 };
  const heute = "2026-10-20";

  beforeAll(async () => {
    process.env.HABEN_EVATR = "off";
    sql = await setupTestDb();
    zm = await import("./zm.ts");
    vermerk = await import("./zm-vermerk.ts");
    pruefen = await import("./zm-pruefen.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    fristen = await import("../finanzamt/fristen.ts");
    crypto = await import("../../crypto.ts");
  }, 30_000);

  afterAll(async () => {
    delete process.env.HABEN_EVATR;
    await sql?.end();
  });

  const kunden = new Map<string, string>();
  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    await leeren(sql)`truncate zm_filings, zm_submissions, vat_return_submissions, vat_returns, elster_certificates, write_offs, allocations,
      bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters,
      contact_versions, contacts, company cascade`;
    kunden.clear();
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE136695976', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen})`;
    await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${crypto.encrypt(Buffer.from("pfx"))})`;
  }

  async function rechnung(issueDate: string, net: number, treatment: "reverse_charge" | "ig_lieferung" = "reverse_charge", ustId = "ATU12345678") {
    let contactId = kunden.get(ustId);
    if (!contactId) {
      const contact = await contacts.createContact(actor, {
        kundennummer: "",
        name: `Kunde ${ustId}`,
        strasse: "Ring 1",
        plz: "1010",
        ort: "Wien",
        land: ustId.slice(0, 2),
        email: "a@b.example",
        ustId,
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      });
      contactId = contact.id;
      kunden.set(ustId, contactId);
    }
    const draft = await invoices.createDraft(actor, {
      contactId,
      issueDate,
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      taxTreatment: treatment,
      exemptionReason: "",
      lines: [{ description: "Leistung", quantity: 1000, unit: "Psch." as const, unitPrice: net, taxRate: 0 }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  const eingabe = async (period = q3) => ({
    filedOn: "2026-10-19",
    kennung: "et9k3m2x7q4w8z1a",
    zeilen: (await zm.zmOverview(period)).zeilen,
    file: { bytes: pdf("Übermittlungsprotokoll ZM"), filename: "ZM_2026_Q3_Protokoll.pdf" },
  });
  const vermerken = async (aenderung: Partial<Awaited<ReturnType<typeof eingabe>>> = {}, period = q3) =>
    vermerk.vermerkeZmAbgabe(actor, period, { ...(await eingabe(period)), ...aenderung }, heute);
  const frist = async () => (await fristen.listFristen("2026-10-01")).find((f) => f.id === "zm-2026-Q3")?.status;
  const senden = () => {
    // Wie ERiC: kein simulierter Client, damit die Echtübermittlung durchgeht (wie in zm.test.ts)
    const fake = new EricGeprueftClient();
    const client: ElsterClient = {
      validate: (...args) => fake.validate(...args),
      send: (...args) => fake.send(...args),
      fetchPostfach: (...args) => fake.fetchPostfach(...args),
    };
    return zm.submitZm(actor, client, { kind: "send", period: q3, pin: "1234", herstellerId: "12345" });
  };

  it.each([
    ["SKR03", "soll"],
    ["SKR04", "ist"],
  ] as const)(
    "%s, %s: der Vermerk erledigt die Frist, steht im Audit-Log und zählt wie die erste Übermittlung",
    async (kontenrahmen, versteuerung) => {
      await firma(kontenrahmen, versteuerung);
      await rechnung("2026-07-10", 100_000);
      await rechnung("2026-08-10", 50_000, "reverse_charge", "FR12345678901");
      expect(await frist()).toBe("offen");

      const { id } = await vermerken({ kennung: "  et9k3m2x7q4w8z1a " });
      expect(await frist()).toBe("erledigt");
      const overview = await zm.zmOverview(q3);
      expect(overview).toMatchObject({ sent: true, naechste: { berichtigt: true, zeilen: [] } });
      expect(overview.gemeldet).toEqual(overview.zeilen);
      expect(await vermerk.zmVermerk(q3)).toMatchObject({
        id,
        filedOn: "2026-10-19",
        kennung: "et9k3m2x7q4w8z1a",
        filename: "ZM_2026_Q3_Protokoll.pdf",
        zeilen: overview.zeilen,
      });
      expect(new TextDecoder().decode((await vermerk.loadZmVermerkProtocol(id))!.pdf)).toContain("Übermittlungsprotokoll ZM");
      expect((await zm.zmZeitraeume()).find((q) => q.month === 43)).toMatchObject({ sent: true });

      const audit = await sql`select actor from audit_log where table_name = 'zm_filings' and new_value ->> 'id' = ${id}`;
      expect(audit).toEqual([expect.objectContaining({ actor })]);
      await expect(sql`update zm_filings set kennung = 'anders'`).rejects.toThrow(/nur ergänzt/);
      await expect(sql`delete from zm_filings`).rejects.toThrow(/nur ergänzt/);

      // Eine spätere Rechnung mit Datum im Quartal: Berichtigung nur mit der geänderten Zeile, wie nach einer Übermittlung
      await rechnung("2026-09-20", 25_000, "reverse_charge", "FR12345678901");
      expect((await zm.zmOverview(q3)).naechste).toEqual({ berichtigt: true, zeilen: [{ ustId: "FR12345678901", art: "S", betrag: 75_000 }] });
      // Der Jahres-Abgleich mit dem Journal sieht das vermerkte Quartal wie ein gesendetes: gemeldet 1.500 €, Kz 21 jetzt 1.750 €
      expect(await pruefen.zmAbweichungenImJahr(2026)).toEqual([{ period: q3, art: "S", gemeldet: 1_500, journal: 1_750 }]);
      const berichtigt = await senden();
      expect(berichtigt.ok, berichtigt.message).toBe(true);
      expect((await zm.zmOverview(q3)).naechste.zeilen).toEqual([]);
    },
    60_000,
  );

  it("lehnt einen zweiten Vermerk, einen Vermerk nach der Echtübermittlung und eine schon benutzte Kennung ab", async () => {
    await firma("SKR03", "soll");
    await rechnung("2026-07-10", 100_000);
    await rechnung("2026-10-10", 100_000);
    await vermerken();
    await expect(vermerken({ kennung: "etANDERES" })).rejects.toThrow("Für 3. Quartal 2026 ist schon eine Abgabe vermerkt.");
    // Dieselbe Kennung an einem anderen Quartal
    await expect(vermerken({}, q4)).rejects.toThrow("Diese Kennung gehört schon zur Zusammenfassenden Meldung 3. Quartal 2026.");
    expect(await sql`select 1 from zm_filings`).toHaveLength(1);

    await firma("SKR03", "soll");
    await rechnung("2026-07-10", 100_000);
    await rechnung("2026-10-10", 100_000);
    const gesendet = await senden();
    expect(gesendet.ok, gesendet.message).toBe(true);
    await expect(vermerken()).rejects.toThrow("schon aus Haben übermittelt");
    // Das Transferticket der Übermittlung aus Haben taugt nicht als Kennung eines anderen Quartals
    await expect(vermerken({ kennung: gesendet.transferTicket! }, q4)).rejects.toThrow(
      "Diese Kennung gehört schon zur Zusammenfassenden Meldung 3. Quartal 2026.",
    );
    // Auch an der Anwendung vorbei: der Trigger prüft dasselbe
    await expect(
      sql`insert into zm_filings (year, month, filed_on, kennung, zeilen, filename, sha256, size) values (2026, 43, '2026-10-19', 'etVORBEI', '[]', 'p.pdf', 'abc', 1)`,
    ).rejects.toThrow("schon aus Haben übermittelt");
    expect(await sql`select 1 from zm_filings`).toHaveLength(0);
  }, 60_000);

  it("lehnt unvollständige Angaben, andere Zeilen als die bestätigten und ein Quartal ohne Meldezeilen ab", async () => {
    await firma("SKR04", "soll");
    await rechnung("2026-07-10", 100_000);
    await expect(vermerken({ filedOn: "2026-10-21" })).rejects.toThrow("Der Tag der Abgabe liegt in der Zukunft.");
    await expect(vermerken({ filedOn: "2026-06-30" })).rejects.toThrow("Der Tag der Abgabe liegt vor Beginn des Zeitraums.");
    await expect(vermerken({ kennung: "  " })).rejects.toThrow("Bitte das Transferticket oder die Vorgangsnummer angeben.");
    await expect(vermerken({ kennung: "x".repeat(65) })).rejects.toThrow("höchstens 64 Zeichen");
    await expect(vermerken({ file: { bytes: new Uint8Array([0xff, 0xd8, 0xff]), filename: "foto.jpg" } })).rejects.toThrow(/PDF/);
    // Bestätigt wurde ein Stand, den die Rechnungen nicht mehr hergeben
    await expect(vermerken({ zeilen: [{ ustId: "ATU12345678", art: "S", betrag: 90_000 }] })).rejects.toThrow("Die Meldezeilen haben sich geändert.");
    await expect(vermerken({ zeilen: [] })).rejects.toThrow("Die Meldezeilen haben sich geändert.");
    await expect(vermerken({ zeilen: [] }, q4)).rejects.toThrow("ohne Meldezeilen ist nichts zu vermerken");
    expect(await sql`select 1 from zm_filings`).toHaveLength(0);
    expect(await frist()).toBe("offen");
  }, 60_000);

  it("geht auch, wenn Haben das Senden sperrt: mehr als 50.000 € Lieferungen im Quartal, Vorgangsnummer des BZStOnline-Portals", async () => {
    await firma("SKR04", "ist");
    await rechnung("2026-08-12", 6_000_000, "ig_lieferung", "FR12345678901");
    expect((await zm.zmOverview(q3)).issues).toContainEqual(expect.objectContaining({ tone: "error", text: expect.stringContaining("monatlich abzugeben") }));
    await expect(senden()).rejects.toThrow("monatlich abzugeben");

    await vermerken({ kennung: "BZSt 2026/0815-4711" });
    expect(await frist()).toBe("erledigt");
    expect(await vermerk.zmVermerk(q3)).toMatchObject({ kennung: "BZSt 2026/0815-4711", zeilen: [{ ustId: "FR12345678901", art: "L", betrag: 6_000_000 }] });
  }, 60_000);
});
