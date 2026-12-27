import type { ElsterClient } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { EricGeprueftClient } from "../../test-eric.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { jahrLaeuftNoch } from "./zm-jahr.ts";

describe("Kalenderjahr noch nicht vorbei", () => {
  it("warnt bis zum 31. Dezember", () => {
    expect(jahrLaeuftNoch(2025, "2025-12-31")).toMatch(/Kalenderjahr 2025 läuft noch/);
    expect(jahrLaeuftNoch(2025, "2026-01-01")).toBeNull();
  });
});

/** Zusammenfassende Meldung einmal im Jahr bei Befreiung von der Voranmeldung (§ 18a Abs. 9 UStG, #2717) */
describe.skipIf(!testDatabaseUrl)("Zusammenfassende Meldung für das Kalenderjahr (Postgres)", () => {
  let zm: typeof import("./zm.ts");
  let vermerk: typeof import("./zm-vermerk.ts");
  let pruefen: typeof import("./zm-pruefen.ts");
  let zeitraum: typeof import("./zeitraum.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let crypto: typeof import("../../crypto.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const jahr = { year: 2025, month: 45 };
  const q1 = { year: 2025, month: 41 };

  beforeAll(async () => {
    process.env.HABEN_EVATR = "off";
    sql = await setupTestDb();
    zm = await import("./zm.ts");
    vermerk = await import("./zm-vermerk.ts");
    pruefen = await import("./zm-pruefen.ts");
    zeitraum = await import("./zeitraum.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    fristen = await import("../finanzamt/fristen.ts");
    crypto = await import("../../crypto.ts");
  }, 30_000);

  afterAll(async () => {
    delete process.env.HABEN_EVATR;
    await sql?.end();
  });

  afterEach(() => vi.useRealTimers());

  const kunden = new Map<string, string>();
  async function firma(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist") {
    await leeren(sql)`truncate vat_frequencies, annual_submissions, zm_filings, zm_submissions, vat_return_submissions, vat_returns, elster_certificates,
      write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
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

  const befreit = (zmJaehrlich?: boolean, year = 2025) =>
    zeitraum.saveFrequency(actor, { year, fromMonth: 1, frequency: "keine", ...(zmJaehrlich !== undefined && { zmJaehrlich }) });
  const zmFristen = async () => (await fristen.listFristen("2025-12-01")).filter((f) => f.art === "zm");
  const texte = async (period = jahr) => (await zm.zmOverview(period)).issues.map((i) => i.text).join("\n");

  let lastXml = "";
  function senden(period = jahr) {
    // Wie ERiC: kein simulierter Client, damit die Echtübermittlung durchgeht (wie in zm.test.ts)
    const fake = new EricGeprueftClient();
    const client: ElsterClient = {
      validate: (...args) => fake.validate(...args),
      send: (xml, ...rest) => {
        lastXml = xml;
        return fake.send(xml, ...rest);
      },
      fetchPostfach: (...args) => fake.fetchPostfach(...args),
    };
    return zm.submitZm(actor, client, { kind: "send", period, pin: "1234", herstellerId: "12345" });
  }

  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)(
    "%s, %s: eine Frist und eine Meldung mit den Jahressummen je USt-IdNr. und Umsatzart",
    async (kontenrahmen, versteuerung) => {
      await firma(kontenrahmen, versteuerung);
      await rechnung("2025-02-10", 240_150);
      await rechnung("2025-06-15", 120_075);
      await rechnung("2025-08-20", 310_000, "reverse_charge", "FR83404833048");
      await rechnung("2025-11-05", 90_000, "ig_lieferung", "FR83404833048");

      await befreit();
      expect((await zmFristen()).map((f) => f.id)).toEqual(["zm-2025-Q1", "zm-2025-Q2", "zm-2025-Q3", "zm-2025-Q4"]);

      await befreit(true);
      expect(await zm.zmZeitraeume()).toEqual([{ ...jahr, sent: false }]);
      expect(await zmFristen()).toEqual([
        expect.objectContaining({
          id: "zm-2025",
          datum: "2026-01-26", // 25.01.2026 ist ein Sonntag
          titel: "Zusammenfassende Meldung Kalenderjahr 2025",
          status: "offen",
          link: "/umsatzsteuer/zm/2025",
        }),
      ]);

      const overview = await zm.zmOverview(jahr);
      expect(overview.frist).toBe("2026-01-26");
      expect(overview.zeilen).toEqual([
        { ustId: "FR83404833048", art: "L", betrag: 90_000 },
        { ustId: "ATU12345678", art: "S", betrag: 360_225 },
        { ustId: "FR83404833048", art: "S", betrag: 310_000 },
      ]);
      // Keine Voranmeldungen, auf die der Abgleich wartet, und keine Grenze für Monatsmeldungen
      expect(overview.issues).toEqual([{ tone: "info", text: expect.stringContaining("Gelangensnachweis") }]);

      expect((await senden()).ok).toBe(true);
      expect(lastXml).toContain("<mzr><quart>5</quart><jahr>2025</jahr></mzr>");
      expect(lastXml).toContain(`<zeile umsatzart="S"><knre>ATU12345678</knre><betrag>3602</betrag></zeile>`);
      expect((await zmFristen()).map((f) => f.status)).toEqual(["erledigt"]);
      expect(await pruefen.zmAbweichungenImJahr(2025)).toEqual([]);
    },
    60_000,
  );

  it("Umsätze, die sich im Jahr aufheben, ergeben keine Meldung, auch wenn sie in verschiedenen Quartalen liegen", async () => {
    await firma();
    await befreit(true);
    const { id } = await rechnung("2025-02-10", 100_000);
    await invoices.cancelInvoice(actor, id, "2025-05-05");
    expect(await zm.zmZeitraeume()).toEqual([]);
  });

  it("nach der Abgabe geht nur noch eine Berichtigung für das Jahr, und der Meldezeitraum bleibt", async () => {
    await firma();
    await befreit(true, 2024);
    await rechnung("2025-02-10", 100_000);
    await senden();

    await rechnung("2025-12-10", 50_000);
    expect(await pruefen.zmAbweichungenImJahr(2025)).toEqual([{ period: jahr, art: "S", gemeldet: 1000, journal: 1500 }]);
    await senden();
    expect(lastXml).toContain(`<zm-zeilen meldeart="11"`);
    expect(lastXml).toContain("<betrag>1500</betrag>");

    await expect(senden(q1)).rejects.toThrow(/jährliche Zusammenfassende Meldung eingestellt/);
    // Direkt für 2025 und über das Vorjahr, von dem 2025 die Einstellung übernimmt
    for (const year of [2024, 2025]) await expect(befreit(false, year)).rejects.toThrow(/Kalenderjahr 2025 ist schon eine Zusammenfassende Meldung abgegeben/);
    await expect(zeitraum.saveFrequency(actor, { year: 2025, fromMonth: 7, frequency: "vierteljaehrlich" })).rejects.toThrow(/schon eine Zusammenfassende/);
    await zeitraum.saveFrequency(actor, { year: 2026, fromMonth: 1, frequency: "vierteljaehrlich" });
  }, 60_000);

  it("ein gemeldetes Quartal schließt die jährliche Meldung für das Jahr aus, erst ab dem nächsten geht sie", async () => {
    await firma();
    await befreit();
    await rechnung("2025-02-10", 100_000);
    await senden(q1);
    await expect(befreit(true)).rejects.toThrow(/1\. Quartal 2025 ist schon eine Zusammenfassende Meldung abgegeben/);
    await befreit(true, 2026);
  }, 60_000);

  it("nimmt nur den eingestellten Meldezeitraum an, auch beim Vermerk", async () => {
    await firma();
    await rechnung("2025-02-10", 100_000);
    await befreit();
    const angaben = async (period: typeof jahr) => ({
      filedOn: "2026-01-10",
      kennung: "et9k3m2x7q4w8z1a",
      zeilen: (await zm.zmOverview(period)).zeilen,
      file: { bytes: new TextEncoder().encode("%PDF-1.4\n% ZM\n%%EOF\n"), filename: "ZM.pdf" },
    });
    expect((await zm.zmOverview(jahr)).issues).toContainEqual(expect.objectContaining({ tone: "error", zeitraum: q1 }));
    await expect(vermerk.vermerkeZmAbgabe(actor, jahr, await angaben(jahr), "2026-01-20")).rejects.toThrow(/je Quartal eingestellt/);

    await befreit(true);
    expect((await zm.zmOverview(q1)).issues).toContainEqual(expect.objectContaining({ tone: "error", zeitraum: jahr }));
    await expect(vermerk.vermerkeZmAbgabe(actor, q1, await angaben(q1), "2026-01-20")).rejects.toThrow(/jährliche Zusammenfassende Meldung/);
    await vermerk.vermerkeZmAbgabe(actor, jahr, await angaben(jahr), "2026-01-20");
    expect(await zm.zmZeitraeume()).toEqual([{ ...jahr, sent: true }]);
  }, 60_000);

  it("befreit ohne jährliche Meldung: Quartale wie bisher, ohne Hinweis auf fehlende Voranmeldungen", async () => {
    await firma();
    await rechnung("2025-02-10", 100_000);
    expect(await texte(q1)).toMatch(/Voranmeldungen des Quartals sind noch nicht alle gesendet/);
    // Die Seite des Kalenderjahrs verweist auf die Quartale, von deren Voranmeldungen sagt sie nichts
    expect(await texte(jahr)).not.toMatch(/Voranmeldungen des Quartals/);
    await befreit();
    expect(await texte(q1)).toBe("");
  });

  it("gleicht mit der gesendeten Umsatzsteuererklärung ab", async () => {
    await firma();
    await befreit(true);
    await rechnung("2025-02-10", 100_000);
    await rechnung("2025-08-10", 200_000, "ig_lieferung");
    const erklaerung = (kz21: number, kz41: number, createdAt: string) =>
      sql`insert into annual_submissions (form, year, kind, ok, code, message, corrects_id, figures, request_xml, response_xml, server_response_xml, created_at)
        values ('ust', 2025, 'send', true, 0, '', (select id from annual_submissions order by created_at desc limit 1),
                ${JSON.stringify({ kz21, kz41 })}::text::jsonb, '', '', '', ${createdAt})`;

    await erklaerung(70_000, 150_000, "2026-05-01");
    expect(await texte()).toMatch(/Sonstige Leistungen in der Meldung 1000 € weichen von der gesendeten Umsatzsteuererklärung \(700 €\) ab/);
    expect(await texte()).toMatch(/Lieferungen in der Meldung 2000 € weichen von der gesendeten Umsatzsteuererklärung \(1500 €\) ab/);
    // Die Berichtigung zählt
    await erklaerung(100_000, 200_000, "2026-06-01");
    expect(await texte()).not.toMatch(/weichen/);
  });

  it("warnt über den Grenzen, Lieferungen und Leistungen zusammen gerechnet, im Vorjahr und im Jahr", async () => {
    await firma();
    await rechnung("2024-03-10", 800_000);
    await rechnung("2024-09-10", 700_000, "ig_lieferung");
    expect((await befreit(true)).zmGrenzen).toEqual([]);

    await rechnung("2024-10-10", 1);
    expect((await befreit(true)).zmGrenzen).toEqual([expect.stringMatching(/2024 laut Buchungen 15\.000,01.*Dann ist für 2025 je Quartal zu melden/)]);

    await rechnung("2025-03-10", 20_000_001);
    const { issues } = await zm.zmOverview(jahr);
    expect(issues.filter((i) => i.tone === "warn").map((i) => i.text)).toEqual([
      expect.stringMatching(/EU-Ausland 2024/),
      expect.stringMatching(/EU-Ausland 2025/),
      expect.stringMatching(/Umsätze 2025 laut Buchungen 200\.000,01.*mehr als 200\.000/),
    ]);
  }, 60_000);

  it("gibt es nur befreit und für ein ganzes Jahr; ohne Angabe bleibt die Wahl", async () => {
    await firma();
    await expect(zeitraum.saveFrequency(actor, { year: 2025, fromMonth: 1, frequency: "vierteljaehrlich", zmJaehrlich: true })).rejects.toThrow(/befreit/);
    await expect(zeitraum.saveFrequency(actor, { year: 2025, fromMonth: 4, frequency: "keine", zmJaehrlich: true })).rejects.toThrow(/Januar/);

    await befreit(true);
    await befreit();
    expect(await zeitraum.loadFrequencies()).toEqual([{ year: 2025, fromMonth: 1, frequency: "keine", zmJaehrlich: true }]);
    await befreit(false);
    expect(await zeitraum.loadFrequencies()).toEqual([{ year: 2025, fromMonth: 1, frequency: "keine" }]);
  });

  // § 18a Abs. 9 Satz 1 Nr. 1 UStG: Summe aller Lieferungen und sonstigen Leistungen. Freie Buchungen mit Steuerschlüssel sind
  // Umsätze (docs/umsatzsteuer.md, „Umsatzsteuer (Kz 81, 86 und 87)“): 297.500 € brutto zu 19 % sind 250.000 € netto
  it("zählt freie Buchungen mit Steuerschlüssel bei der Grenze von 200.000 € mit", async () => {
    await firma();
    const { createManualEntry } = await import("../buchhaltung/index.ts");
    const { computeVatFigures } = await import("./vat-figures.ts");
    await createManualEntry(
      actor,
      {
        date: "2024-05-10",
        description: "Tageseinnahmen laut Kassensystem",
        lines: [
          { account: "1800", debit: 29_750_000, credit: 0 },
          { account: "8400", debit: 0, credit: 29_750_000, taxCode: "USt19" },
        ],
      },
      "2025-01-10",
    );
    expect((await computeVatFigures({ year: 2024, month: 42 })).kz81).toBe(25_000_000);
    expect((await befreit(true)).zmGrenzen).toEqual([expect.stringMatching(/Umsätze 2024 .*250\.000,00.*mehr als 200\.000/)]);
  });

  it("sagt auf der Seite der Meldung, dass das Kalenderjahr noch läuft, nach dem 31. Dezember nicht mehr", async () => {
    await firma();
    await befreit(true);
    await rechnung("2025-02-10", 100_000);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2025-12-31T12:00:00Z") });
    expect((await zm.zmOverview(jahr)).issues).toContainEqual({ tone: "info", text: expect.stringMatching(/Kalenderjahr 2025 läuft noch/) });
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    expect(await texte()).not.toMatch(/läuft noch/);
  });

  // Eine Zeile und eine Erklärung: je höchstens 1 € Rundung (docs/umsatzsteuer.md, Vorprüfung), 3 € sind keine
  it("Abgleich mit der Umsatzsteuererklärung: 2 € sind Rundung, 3 € eine Abweichung", async () => {
    await firma();
    await befreit(true);
    await rechnung("2025-02-10", 100_000);
    const erklaerung = (kz21: number, createdAt: string) =>
      sql`insert into annual_submissions (form, year, kind, ok, code, message, corrects_id, figures, request_xml, response_xml, server_response_xml, created_at)
        values ('ust', 2025, 'send', true, 0, '', (select id from annual_submissions order by created_at desc limit 1),
                ${JSON.stringify({ kz21, kz41: 0 })}::text::jsonb, '', '', '', ${createdAt})`;
    await erklaerung(100_200, "2026-05-01");
    expect(await texte()).not.toMatch(/weichen/);
    await erklaerung(100_300, "2026-06-01");
    expect(await texte()).toMatch(/1000 € weichen von der gesendeten Umsatzsteuererklärung \(1003 €\) ab/);
  });

  // Geprüft oder abgewiesen heißt nicht abgegeben; der Vermerk trägt die Zeilenwerte nur freiwillig (hier keine)
  it.each([
    ["send", false],
    ["test", true],
    ["validate", true],
    ["vermerk", true],
  ] as const)("Abgleich mit der Umsatzsteuererklärung: %s mit ok = %s zählt nicht", async (kind, ok) => {
    await firma();
    await befreit(true);
    await rechnung("2025-02-10", 100_000);
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, transfer_ticket, filed_on, note, figures, request_xml, response_xml, server_response_xml)
      values ('ust', 2025, ${kind}, ${ok}, 0, '', 'et9k3m2x7q4w8z1a', '2026-05-01', 'Mein ELSTER', ${JSON.stringify(kind === "vermerk" ? {} : { kz21: 50_000 })}::text::jsonb, '', '', '')`;
    expect(await zm.zmOverview(jahr)).toMatchObject({ kz21: null, kz41: null });
    expect(await texte()).not.toMatch(/weichen/);
  });

  const meldung = (ok: boolean, betrag: number) =>
    sql`insert into zm_submissions (year, month, zeilen, kind, ok, code, message, request_xml, response_xml, server_response_xml)
      values (2025, 45, ${JSON.stringify([{ ustId: "ATU12345678", art: "S", betrag }])}::text::jsonb, 'send', ${ok}, ${ok ? 0 : 610}, '', '', '', '')`;

  it("eine abgewiesene Meldung lässt die Frist offen und den Wechsel zurück zum Quartal zu", async () => {
    await firma();
    await befreit(true);
    await rechnung("2025-02-10", 100_000);
    await meldung(false, 100_000);
    expect((await zmFristen()).map((f) => [f.id, f.status])).toEqual([["zm-2025", "offen"]]);
    await befreit(false);
    expect((await zmFristen()).map((f) => f.id)).toEqual(["zm-2025-Q1"]);
  });

  it.each([
    [100_200, []],
    [100_300, [{ period: jahr, art: "S", gemeldet: 1003, journal: 1000 }]],
  ])("Abgleich im Journal: gemeldet %i Cent statt 100000", async (betrag, abweichungen) => {
    await firma();
    await befreit(true);
    await rechnung("2025-02-10", 100_000);
    await meldung(true, betrag);
    expect(await pruefen.zmAbweichungenImJahr(2025)).toEqual(abweichungen);
  });
});
