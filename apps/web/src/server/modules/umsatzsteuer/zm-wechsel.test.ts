import type { ElsterClient } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { EricGeprueftClient } from "../../test-eric.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { beimSendenBeendet } from "../elster/test-abbruch.ts";

/** Dieselben Umsätze dürfen nicht für ein Quartal und das Kalenderjahr gemeldet werden (§ 18a Abs. 9 UStG, #2717) */
describe.skipIf(!testDatabaseUrl)("Wechsel des Meldezeitraums, während eine ZM unterwegs ist (Postgres)", () => {
  let zm: typeof import("./zm.ts");
  let zeitraum: typeof import("./zeitraum.ts");
  let gemeldet: typeof import("./zm-gemeldet.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let elster: typeof import("../elster/index.ts");
  let dbm: typeof import("../../db/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const jahr = { year: 2025, month: 45 };
  const q1 = { year: 2025, month: 41 };

  beforeAll(async () => {
    process.env.HABEN_EVATR = "off";
    sql = await setupTestDb();
    zm = await import("./zm.ts");
    zeitraum = await import("./zeitraum.ts");
    gemeldet = await import("./zm-gemeldet.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    elster = await import("../elster/index.ts");
    dbm = await import("../../db/index.ts");
  }, 30_000);

  afterAll(async () => {
    delete process.env.HABEN_EVATR;
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate elster_jobs, vat_frequencies, zm_filings, zm_submissions, vat_return_submissions, vat_returns, elster_certificates,
      write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE136695976', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
    const { encrypt } = await import("../../crypto.ts");
    await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${encrypt(Buffer.from("pfx"))})`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Kunde",
      strasse: "Ring 1",
      plz: "1010",
      ort: "Wien",
      land: "AT",
      email: "a@b.example",
      ustId: "ATU12345678",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const draft = await invoices.createDraft(actor, {
      contactId: contact.id,
      issueDate: "2025-02-10",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      taxTreatment: "reverse_charge",
      exemptionReason: "",
      lines: [{ description: "Leistung", quantity: 1000, unit: "Psch." as const, unitPrice: 100_000, taxRate: 0 }],
    });
    await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  });

  const stelle = (zmJaehrlich: boolean) => zeitraum.saveFrequency(actor, { year: 2025, fromMonth: 1, frequency: "keine", zmJaehrlich });
  const senden = (period: typeof jahr, client: ElsterClient) => zm.submitZm(actor, client, { kind: "send", period, pin: "1", herstellerId: "12345" });
  /** Wie ERiC, nicht als simuliert erkennbar; `unterwegs` läuft, während die Meldung beim BZSt ankommt */
  function eric(unterwegs: () => Promise<unknown> = async () => {}): ElsterClient {
    const fake = new EricGeprueftClient();
    return {
      validate: (...args) => fake.validate(...args),
      fetchPostfach: (...args) => fake.fetchPostfach(...args),
      send: async (...args) => {
        await unterwegs();
        return fake.send(...args);
      },
    };
  }
  const beimBzst = () => gemeldet.gemeldeteZmZeitraeume(dbm.db);

  it.each([
    ["Quartal", false, q1, jahr],
    ["Kalenderjahr", true, jahr, q1],
  ] as const)(
    "meldet nicht doppelt, wenn der Meldezeitraum wechselt, während das %s gesendet wird",
    async (_name, vorher, erst, dann) => {
      await stelle(vorher);
      let wechsel: Promise<unknown> | undefined;
      await senden(
        erst,
        eric(async () => {
          wechsel = stelle(!vorher).catch((error: unknown) => error);
          // Ein Schutz darf ablehnen oder auf das Ende der Übermittlung warten
          await Promise.race([wechsel, new Promise((resolve) => setTimeout(resolve, 1000))]);
        }),
      );
      await wechsel;
      await senden(dann, eric()).catch(() => {});
      expect(await beimBzst()).toEqual([erst]);
    },
    30_000,
  );

  it("meldet nicht doppelt, wenn der Meldezeitraum wechselt, solange die Übermittlung des Quartals unklar ist", async () => {
    await stelle(false);
    const { id } = await beimSendenBeendet(sql, (client) => senden(q1, client));
    expect(await elster.auftragStand(id)).toMatchObject({ status: "unklar" });
    // Dasselbe Quartal sperrt Haben, bis der Nutzer es klärt
    await expect(senden(q1, eric())).rejects.toThrow(/unklar/);

    await stelle(true).catch(() => {});
    await senden(jahr, eric()).catch(() => {});
    const { klaeren } = await import("../finanzamt/test-klaeren.ts");
    await klaeren(id, "angekommen");
    expect(await beimBzst()).toEqual([q1]);
  }, 30_000);

  async function rechnung(issueDate: string, net: number, extra: Record<string, unknown> = {}, land = "AT") {
    const { id } = await contacts.createContact(actor, {
      kundennummer: "",
      name: `Kunde ${land}`,
      strasse: "Ring 1",
      plz: land === "DE" ? "93047" : "1010",
      ort: "Ort",
      land,
      email: "a@b.example",
      ustId: land === "AT" ? "ATU12345678" : land === "DE" ? "DE136695976" : "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const draft = await invoices.createDraft(actor, {
      contactId: id,
      issueDate,
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      taxTreatment: "reverse_charge",
      exemptionReason: "",
      lines: [{ description: "Leistung", quantity: 1000, unit: "Psch." as const, unitPrice: net, taxRate: 0 }],
      ...extra,
    } as Parameters<typeof invoices.createDraft>[1]);
    await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand, { nullsatz: true });
  }

  // Ohne eigene Einstellung übernimmt 2025 die von 2024 (docs/umsatzsteuer.md, „Voranmeldungszeitraum“)
  it("lehnt den Wechsel auch über ein Vorjahr ab, dessen Wahl das Jahr übernimmt, und für ein spätes Quartal", async () => {
    await rechnung("2025-08-10", 100_000);
    await zeitraum.saveFrequency(actor, { year: 2024, fromMonth: 1, frequency: "keine", zmJaehrlich: false });
    const { id } = await beimSendenBeendet(sql, (client) => senden({ year: 2025, month: 43 }, client));
    expect(await elster.auftragStand(id)).toMatchObject({ status: "unklar" });
    await expect(zeitraum.saveFrequency(actor, { year: 2024, fromMonth: 1, frequency: "keine", zmJaehrlich: true })).rejects.toThrow(
      /3\. Quartal 2025.*unklar/,
    );
  }, 30_000);

  it("lehnt den Wechsel ab, solange der Auftrag laut Datenbank noch läuft, die Sendesperre aber frei ist (Server beendet)", async () => {
    await stelle(false);
    await beimSendenBeendet(sql, (client) => senden(q1, client));
    expect(await sql`select status from elster_jobs`).toEqual([{ status: "running" }]);
    await expect(stelle(true)).rejects.toThrow(/1\. Quartal 2025.*unklar/);
  }, 30_000);

  // § 18a Abs. 9 Satz 1 Nr. 1 UStG: Summe aller Lieferungen und sonstigen Leistungen, gleich wie besteuert. Von Hand:
  // 3 × 22.000 + 2 × 7.000 + 3 × 30.000 + 15.000 + 15.001 = 200.001 €; fehlt eine Art, liegt die Summe unter der Grenze
  it("zählt jede Art von Umsatz einmal zur Grenze von 200.000 €", async () => {
    await sql`update company set versteuerung = 'soll'`;
    const { createManualEntry } = await import("../buchhaltung/index.ts");
    const frei = (brutto: number, account: string, taxCode: string) =>
      createManualEntry(
        actor,
        {
          date: "2024-05-10",
          description: "Tageseinnahmen",
          lines: [
            { account: "1800", debit: brutto, credit: 0 },
            { account, debit: 0, credit: brutto, taxCode },
          ],
        } as Parameters<typeof createManualEntry>[1],
        "2025-01-10",
      );
    const { ACCOUNTS } = await import("@haben/core");
    const erloese = ACCOUNTS.SKR03.erloese;
    await frei(2_618_000, erloese[1900], "USt19"); // 22.000 € netto, Kz 81
    await frei(2_354_000, erloese[700], "USt7"); // 22.000 € netto, Kz 86
    await frei(2_200_000, erloese[0], "frei"); // ohne Kennzahl
    await rechnung("2024-03-10", 700_000); // Kz 21
    await rechnung("2024-04-10", 700_000, { taxTreatment: "ig_lieferung" }); // Kz 41
    await rechnung("2024-05-10", 3_000_000, { taxTreatment: "drittland", exemptionReason: "Nicht im Inland steuerbare Leistung" }, "CH"); // Kz 45
    await rechnung(
      "2024-06-10",
      3_000_000,
      { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 21 UStG", taxExemption: { number: "21", letter: null } },
      "DE",
    ); // Kz 48
    await rechnung("2024-07-10", 3_000_000, { taxTreatment: "ausfuhr", exemptionReason: "Ausfuhrlieferung nach § 4 Nr. 1 Buchst. a UStG" }, "CH"); // Kz 43
    await rechnung("2024-08-10", 1_500_000, { taxTreatment: "bauleistung_13b" }, "DE"); // Kz 60
    await rechnung("2024-09-10", 1_500_100, { taxTreatment: "regulaer" }, "DE"); // 0 % (§ 12 Abs. 3 UStG), Kz 87
    const { computeVatFigures } = await import("./vat-figures.ts");
    const summe: Record<string, number> = {};
    for (const month of [41, 42, 43, 44]) {
      const f = (await computeVatFigures({ year: 2024, month })) as unknown as Record<string, number>;
      for (const k of ["kz81", "kz86", "kz87", "kz21", "kz41", "kz43", "kz45", "kz48", "kz60", "steuerfrei"]) summe[k] = (summe[k] ?? 0) + f[k]!;
    }
    expect(summe).toEqual({
      kz81: 2_200_000,
      kz86: 2_200_000,
      steuerfrei: 2_200_000,
      kz21: 700_000,
      kz41: 700_000,
      kz45: 3_000_000,
      kz48: 3_000_000,
      kz43: 3_000_000,
      kz60: 1_500_000,
      kz87: 1_500_100,
    });
    const { zmGrenzen } = await stelle(true);
    expect(zmGrenzen).toEqual([expect.stringMatching(/Umsätze 2024 laut Buchungen 200\.001,00/)]);
  }, 60_000);

  it("lehnt die jährliche Meldung aus einer Einstellungsdatei ohne Befreiung ab", async () => {
    const { withActor } = await import("../../db/actor.ts");
    await expect(
      withActor(actor, (tx) => zeitraum.saveFrequencyIn(tx, { year: 2025, fromMonth: 1, frequency: "monatlich", zmJaehrlich: true })),
    ).rejects.toThrow(/befreit/);
    await expect(sql`insert into vat_frequencies (year, from_month, frequency, zm_jaehrlich) values (2025, 1, 'monatlich', true)`).rejects.toThrow(
      /zm_jaehrlich/,
    );
  });

  it("die Meldung für das Jahr bleibt unveränderlich und auf gültige Zeiträume begrenzt", async () => {
    await stelle(true);
    await senden(jahr, eric());
    await expect(sql`update zm_submissions set zeilen = '[]'::jsonb`).rejects.toThrow();
    await expect(sql`delete from zm_submissions`).rejects.toThrow();
    await expect(
      sql`insert into zm_submissions (year, month, kind, ok, code, message, zeilen, request_xml, response_xml, server_response_xml) values (2025, 46, 'send', true, 0, '', '[]'::jsonb, '', '', '')`,
    ).rejects.toThrow(/zm_submissions_month/);
  });

  it("sendet die Meldung für das Jahr bei gleichzeitigen Aufrufen nur einmal", async () => {
    await stelle(true);
    const ergebnisse = await Promise.allSettled([1, 2, 3].map(() => senden(jahr, eric())));
    expect(ergebnisse.filter((e) => e.status === "fulfilled")).toHaveLength(1);
  }, 30_000);
});
