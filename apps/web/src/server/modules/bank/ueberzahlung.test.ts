import { ebilanzPosition } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/*
 * Überzahlung eines Kunden im Bankabgleich mit Postgres (#2333): Rechnung über 100,00 €, der Kunde überweist 120,00 €,
 * 20,00 € gehen zurück. Rechnung und Überzahlung als Aufteilung, die Rückzahlung mit Bezug auf die Überzahlung;
 * Voranmeldung und EÜR sehen nur die 100,00 €. SKR03 mit Ist, SKR04 mit Soll und als GmbH, dazu das private Konto.
 */

function dkbCsv(rows: [date: string, purpose: string, amount: string][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  const body = rows
    .map(([date, purpose, amount]) => {
      const ausgang = amount.startsWith("-");
      return [date, date, "Gebucht", ausgang ? "Nordlicht" : "Nordwerk Software GmbH", ausgang ? "Nordwerk Software GmbH" : "Nordlicht", purpose]
        .concat([ausgang ? "Ausgang" : "Eingang", "", amount, "", "", ""])
        .map((c) => `"${c}"`)
        .join(";");
    })
    .join("\n");
  return { bytes: new TextEncoder().encode(`﻿${header}${columns}${body}\n`), filename: "auszug.csv" };
}

const KONTEN = {
  SKR03: { bank: "1200", durchlaufend: "1590", erloese: "8400", ust: "1776" },
  SKR04: { bank: "1800", durchlaufend: "1370", erloese: "4400", ust: "3806" },
} as const;

describe.skipIf(!testDatabaseUrl)("Überzahlung eines Kunden (Postgres)", () => {
  let bank: typeof import("./index.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", rechtsform: "einzelunternehmen" | "gmbh" = "einzelunternehmen") {
    await leeren(sql)`truncate write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, year_closings,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'DE89370400440532013000',
              ${kontenrahmen}, ${versteuerung}, ${rechtsform})`;
  }

  /** Rechnung vom 01.10.2026: 84,03 € netto und 15,97 € Umsatzsteuer, 100,00 € brutto */
  async function rechnung() {
    const kunde = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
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
    const draft = await invoices.createDraft(actor, {
      ...(await invoices.newDraftDefaults("2026-10-01")),
      contactId: kunde.id,
      lines: [{ description: "Wartung September", quantity: 1000, unit: "Psch.", unitPrice: 84_03, taxRate: 1900 }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  const umsatz = async (amount: number) => (await sql<{ id: string }[]>`select id from bank_transactions where amount = ${amount}`)[0]!.id;
  const salden = async () =>
    Object.fromEntries(
      (
        await sql<{ account: string; saldo: number }[]>`select account, sum(debit - credit)::int as saldo from journal_lines
        group by account having sum(debit - credit) <> 0 order by account`
      ).map((r) => [r.account, r.saldo]),
    );
  const zuordnung = async (transactionId: string) => (await sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`)[0]!.id;

  it("SKR03, Ist: Rechnung und Rest als Überzahlung aufgeteilt, Rückzahlung mit Bezug, Voranmeldung und EÜR nur mit der Rechnung", async () => {
    const k = KONTEN.SKR03;
    await firma("SKR03", "ist");
    const re = await rechnung();
    await bank.importStatement(
      actor,
      dkbCsv([
        ["05.10.26", `Rechnung ${re.number}`, "120,00"],
        ["09.10.26", "Rückzahlung zu viel gezahlt", "-20,00"],
        ["12.10.26", "Noch einmal zurück", "-5,00"],
      ]),
      null,
    );
    const eingang = await umsatz(120_00);
    await bank.allocateSplit(actor, {
      transactionId: eingang,
      parts: [
        { kind: "invoice", invoiceId: re.id, amount: 100_00 },
        { kind: "ueberzahlung", amount: 20_00 },
      ],
    });
    expect(await salden()).toEqual({ [k.bank]: 120_00, [k.durchlaufend]: -20_00, [k.erloese]: -84_03, [k.ust]: -15_97 });
    const [ueberzahlung] = await bank.offeneUeberzahlungen();
    expect(ueberzahlung).toMatchObject({ datum: "2026-10-05", gegenpartei: "Nordwerk Software GmbH", betrag: 20_00, offen: 20_00 });
    const buchung = await sql`select e.description, e.locked_at from journal_entries e join allocations a on a.id = e.source_id where a.kind = 'ueberzahlung'`;
    expect(buchung).toMatchObject([{ description: "Nordwerk Software GmbH · Überzahlung" }]);
    expect(buchung[0]!.locked_at).not.toBeNull();

    // Die Rückzahlung braucht die Überzahlung und darf sie nicht übersteigen
    const rueck = await umsatz(-20_00);
    await expect(bank.allocate(actor, { kind: "ueberzahlung", transactionId: rueck, amount: -20_00 })).rejects.toThrow(
      "Wähle die Überzahlung, die zurückgezahlt wird.",
    );
    await bank.allocate(actor, { kind: "ueberzahlung", transactionId: rueck, amount: -20_00, overpaymentId: ueberzahlung!.id });
    expect(await salden()).toEqual({ [k.bank]: 100_00, [k.erloese]: -84_03, [k.ust]: -15_97 });
    expect(await bank.offeneUeberzahlungen()).toEqual([]);
    await expect(
      bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(-5_00), amount: -5_00, overpaymentId: ueberzahlung!.id }),
    ).rejects.toThrow("Diese Überzahlung ist schon ganz zurückgezahlt.");
    const rueckzahlung = (await bank.transactionDetail(rueck))?.allocations[0];
    expect(rueckzahlung).toMatchObject({ kind: "ueberzahlung", amount: -20_00, overpaymentId: ueberzahlung!.id, ueberzahlungVom: "2026-10-05" });
    // Im Jahresexport stehen Überzahlung und Rückzahlung unterscheidbar
    const { bankFiles } = await import("../archiv/export-bank.ts");
    const dateien = new Map<string, Uint8Array | AsyncIterable<Uint8Array>>();
    for await (const datei of bankFiles(2026, new Map(), new Map())) dateien.set(datei.path, datei.content);
    const zuordnungen = new TextDecoder().decode(dateien.get("bank/zuordnungen.csv") as Uint8Array);
    expect(zuordnungen).toContain(";Überzahlung;;;20,00;");
    expect(zuordnungen).toContain(";Rückzahlung Überzahlung;;;-20,00;");

    // Nur die 100,00 € der Rechnung: weder Umsatz noch Einnahme aus Überzahlung und Rückzahlung
    const oktober = await figures.computeVatFigures({ year: 2026, month: 10 });
    expect([oktober.kz81, oktober.tax81]).toEqual([84_03, 15_97]);
    const euer = await reports.euerForYear(2026);
    expect([euer.totalEinnahmen, euer.totalAusgaben]).toEqual([100_00, 0]);
    expect(abgleich.abweichungen((await abgleich.euerAbgleich(2026)).zeilen)).toEqual([]);
  });

  it("SKR04, Soll: Rechnung und Rest als Überzahlung aufgeteilt; die Forderung ist ausgeglichen, Kz 81 bleibt beim Rechnungsmonat", async () => {
    const k = KONTEN.SKR04;
    await firma("SKR04", "soll");
    const re = await rechnung();
    await bank.importStatement(actor, dkbCsv([["05.11.26", `Rechnung ${re.number}`, "120,00"]]), null);
    await bank.allocateSplit(actor, {
      transactionId: await umsatz(120_00),
      parts: [
        { kind: "invoice", invoiceId: re.id, amount: 100_00 },
        { kind: "ueberzahlung", amount: 20_00 },
      ],
    });
    // Forderungen (1200) ausgeglichen, der Rest auf dem Verrechnungskonto
    expect(await salden()).toEqual({ [k.bank]: 120_00, [k.durchlaufend]: -20_00, [k.erloese]: -84_03, [k.ust]: -15_97 });
    const oktober = await figures.computeVatFigures({ year: 2026, month: 10 });
    const november = await figures.computeVatFigures({ year: 2026, month: 11 });
    expect([oktober.kz81, oktober.tax81, november.kz81, november.tax81]).toEqual([84_03, 15_97, 0, 0]);
    expect(await bank.offeneUeberzahlungen()).toMatchObject([{ betrag: 20_00, offen: 20_00 }]);
  });

  it("SKR04, Soll: Teilrückzahlungen bis zum offenen Rest; aufgehoben wird erst die Rückzahlung, dann die Überzahlung", async () => {
    const k = KONTEN.SKR04;
    await firma("SKR04", "soll");
    await bank.importStatement(
      actor,
      dkbCsv([
        ["05.10.26", "Doppelt überwiesen", "50,00"],
        ["09.10.26", "Teil 1", "-30,00"],
        ["10.10.26", "Teil 2", "-25,00"],
      ]),
      null,
    );
    const eingang = await umsatz(50_00);
    await bank.allocate(actor, { kind: "ueberzahlung", transactionId: eingang, amount: 50_00 });
    const offen = await bank.offeneUeberzahlungen();
    expect(offen).toHaveLength(1);
    const id = offen[0]?.id ?? "";
    await bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(-30_00), amount: -30_00, overpaymentId: id });
    expect(await bank.offeneUeberzahlungen()).toMatchObject([{ id, offen: 20_00 }]);
    await expect(bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(-25_00), amount: -25_00, overpaymentId: id })).rejects.toThrow(
      "Von dieser Überzahlung sind nur noch 20,00 € offen; mehr kann eine Rückzahlung nicht ausgleichen.",
    );
    expect(await salden()).toEqual({ [k.bank]: 20_00, [k.durchlaufend]: -20_00 });

    // Ohne die Überzahlung stünde die Rückzahlung im Leeren
    await expect(bank.reverseAllocation(actor, await zuordnung(eingang), "2026-10-20")).rejects.toThrow(
      "Zu dieser Überzahlung ist eine Rückzahlung zugeordnet; hebe zuerst die Rückzahlung auf.",
    );
    await bank.reverseAllocation(actor, await zuordnung(await umsatz(-30_00)), "2026-10-20");
    // Die Gegenzeile trägt denselben Bezug, die Überzahlung ist wieder ganz offen
    expect(await sql`select amount, overpayment_id from allocations where reverses_id is not null`).toEqual([{ amount: 30_00, overpayment_id: id }]);
    expect(await bank.offeneUeberzahlungen()).toMatchObject([{ id, offen: 50_00 }]);
    await bank.reverseAllocation(actor, await zuordnung(eingang), "2026-10-20");
    expect(await bank.offeneUeberzahlungen()).toEqual([]);
    expect(await salden()).toEqual({});
    expect((await figures.computeVatFigures({ year: 2026, month: 10 })).kz81).toBe(0);
  });

  it("GmbH, SKR04: sonstige Verbindlichkeit in der E-Bilanz; die Datenbank lässt keinen Bezug an einer anderen Art zu", async () => {
    await firma("SKR04", "ist", "gmbh");
    await bank.importStatement(actor, dkbCsv([["05.10.26", "Zu viel", "20,00"]]), null);
    const eingang = await umsatz(20_00);
    await bank.allocate(actor, { kind: "ueberzahlung", transactionId: eingang, amount: 20_00 });
    expect(await salden()).toEqual({ "1800": 20_00, "1370": -20_00 });
    expect(ebilanzPosition("SKR04", "1370", -20_00)).toBe("bs.eqLiab.liab.other.other");
    expect(ebilanzPosition("SKR03", "1590", -20_00)).toBe("bs.eqLiab.liab.other.other");
    const id = await zuordnung(eingang);
    await expect(sql`insert into allocations (transaction_id, kind, amount, overpayment_id) values (${eingang}, 'gebuehren', -1, ${id})`).rejects.toThrow(
      "allocations_overpayment",
    );
    await expect(sql`insert into allocations (transaction_id, kind, amount) values (${eingang}, 'ueberzahlung', -1)`).rejects.toThrow(
      "allocations_overpayment",
    );
  });

  it("gibt es auf einem privaten Konto nicht", async () => {
    await firma("SKR03", "ist");
    const { accountId } = await bank.importStatement(actor, dkbCsv([["05.10.26", "Zu viel", "20,00"]]), null);
    await sql`update bank_accounts set purpose = 'privat' where id = ${accountId}`;
    await expect(bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(20_00), amount: 20_00 })).rejects.toThrow(
      /Privat, Geldtransit und Überzahlung keinen Geschäftsvorfall/,
    );
  });

  it("Eine Rückzahlung verweist nur auf eine Überzahlung, nicht auf eine Zahlung oder die Gegenzeile einer Rückzahlung", async () => {
    await firma("SKR03", "ist");
    const re = await rechnung();
    await bank.importStatement(
      actor,
      dkbCsv([
        ["05.10.26", `Rechnung ${re.number}`, "100,00"],
        ["06.10.26", "zu viel", "30,00"],
        ["09.10.26", "Rück 1", "-10,00"],
        ["10.10.26", "Rück 2", "-15,00"],
      ]),
      null,
    );
    await bank.allocate(actor, { kind: "invoice", invoiceId: re.id, transactionId: await umsatz(100_00), amount: 100_00 });
    const zahlung = await zuordnung(await umsatz(100_00));
    await expect(bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(-15_00), amount: -15_00, overpaymentId: zahlung })).rejects.toThrow(
      "Wähle die Überzahlung, die zurückgezahlt wird.",
    );
    await bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(30_00), amount: 30_00 });
    const [u] = await bank.offeneUeberzahlungen();
    const rueck1 = await umsatz(-10_00);
    await bank.allocate(actor, { kind: "ueberzahlung", transactionId: rueck1, amount: -10_00, overpaymentId: u!.id });
    await bank.reverseAllocation(actor, await zuordnung(rueck1), "2026-10-20");
    const [gegenzeile] = await sql<{ id: string }[]>`select id from allocations where reverses_id is not null`;
    await expect(
      bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(-15_00), amount: -15_00, overpaymentId: gegenzeile!.id }),
    ).rejects.toThrow("Wähle die Überzahlung, die zurückgezahlt wird.");
    expect(await sql`select count(*)::int as n from allocations where amount = -1500`).toEqual([{ n: 0 }]);
  });

  it("Zwei Rückzahlungen zugleich überziehen die Überzahlung nicht (Sperre)", async () => {
    await firma("SKR04", "ist");
    await bank.importStatement(
      actor,
      dkbCsv([
        ["05.10.26", "zu viel", "20,00"],
        ["09.10.26", "Rück A", "-10,00"],
        ["10.10.26", "Rück B", "-15,00"],
      ]),
      null,
    );
    await bank.allocate(actor, { kind: "ueberzahlung", transactionId: await umsatz(20_00), amount: 20_00 });
    const [u] = await bank.offeneUeberzahlungen();
    const rueckA = await umsatz(-10_00);
    const rueckB = await umsatz(-15_00);
    let b: Promise<unknown> | undefined;
    await sql.begin(async (t) => {
      await t`select set_config('haben.actor', ${actor}, true)`;
      await t`select id from allocations where id = ${u!.id} for update`;
      // Rückzahlung B startet, während A die Überzahlung hält und erst danach ihre Rückzahlung schreibt
      b = bank.allocate(actor, { kind: "ueberzahlung", transactionId: rueckB, amount: -15_00, overpaymentId: u!.id }).then(
        () => null,
        (e: unknown) => e,
      );
      await new Promise((r) => setTimeout(r, 500));
      await t`insert into allocations (transaction_id, kind, amount, overpayment_id) values (${rueckA}, 'ueberzahlung', ${-10_00}, ${u!.id})`;
    });
    const fehler = await b;
    expect(String(fehler)).toMatch(/Von dieser Überzahlung sind nur noch 10,00\s€ offen/);
    expect(await sql`select coalesce(sum(amount), 0)::int as summe from allocations where overpayment_id = ${u!.id}`).toEqual([{ summe: -10_00 }]);
  });
});
