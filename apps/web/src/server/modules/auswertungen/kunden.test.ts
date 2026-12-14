import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  return new TextEncoder().encode(`${header + columns + rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n")}\n`);
}
const row = (date: string, purpose: string, amount: string) => [
  date,
  date,
  "Gebucht",
  "Nordwerk",
  "Testfirma",
  purpose,
  "Eingang",
  "DE02100100100006820101",
  amount,
  "",
  "",
  "",
];

describe.skipIf(!testDatabaseUrl)("Auswertungen › Kunden (Postgres)", () => {
  let sql: postgres.Sql;
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let bank: typeof import("../bank/index.ts");
  let dunning: typeof import("../rechnungen/dunning.ts");
  let kunden: typeof import("./kunden.ts");
  const actor = "test-user";
  const heute = "2026-12-31";
  const jahr2026 = { von: "2026-01-01", bis: "2026-12-31" };
  let a: string;
  let b: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    bank = await import("../bank/index.ts");
    dunning = await import("../rechnungen/dunning.ts");
    kunden = await import("./kunden.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  const neuerKontakt = async (kundennummer: string, name: string) =>
    (
      await contacts.createContact(actor, {
        kundennummer,
        name,
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate allocations, write_offs, dunnings, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    a = await neuerKontakt("10001", "Nordwerk Software GmbH");
    b = await neuerKontakt("10002", "Bergmann KG");
  });

  async function rechnung(contactId: string, net: number, issueDate: string) {
    const draft = await invoices.createDraft(actor, {
      contactId,
      issueDate,
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Std." as const, unitPrice: net, taxRate: 1900 as const }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  async function zahle(invoiceId: string, amount: number, date: string) {
    const label = `Zahlung ${invoiceId.slice(0, 8)} ${date}`;
    const euros = (amount / 100).toFixed(2).replace(".", ",");
    const [tag, monat, jahr] = date.split("-").reverse() as [string, string, string];
    await bank.importStatement(actor, { bytes: dkbCsv([row(`${tag}.${monat}.${jahr.slice(2)}`, label, euros)]), filename: `${label}.csv` }, null);
    const [tx] = await sql`select id from bank_transactions where purpose = ${label}`;
    await bank.allocate(actor, { kind: "invoice", transactionId: tx!.id, invoiceId, amount });
  }

  it("Bei gleich datiertem Ersatz gilt die Fälligkeit des Originals", async () => {
    const original = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const ersatz = "00000000-0000-4000-8000-000000000001";
    await sql`insert into invoices (id, status, number, locked_at, issue_date, due_date) values (${original}, 'final', 'R1', now(), '2026-03-01', '2026-03-16')`;
    await sql`insert into invoices (id, status, number, locked_at, issue_date, due_date, replaces_invoice_id)
      values (${ersatz}, 'final', 'R2', now(), '2026-03-01', '2026-04-30', ${original})`;
    expect((await invoices.invoicePaymentDates([ersatz])).get(ersatz)).toMatchObject({ issueDate: "2026-03-01", dueDate: "2026-03-16" });
  });

  it("Rangliste: Summe, Anteile, Top-N, Vorjahr; Stornos verrechnet", async () => {
    await rechnung(a, 600_00, "2026-02-01");
    const storniert = await rechnung(a, 400_00, "2026-03-01");
    await invoices.cancelInvoice(actor, storniert.id, "2026-03-05");
    await rechnung(b, 300_00, "2026-04-01");
    await rechnung(b, 100_00, "2025-04-01");

    const bericht = await kunden.kundenBericht(jahr2026, heute);
    const [zeileA, zeileB] = bericht.zeilen;
    expect(bericht.zeilen.map((z) => z.name)).toEqual(["Nordwerk Software GmbH", "Bergmann KG"]);
    // Original und Storno heben sich auf
    expect(zeileA).toMatchObject({ netto: 600_00, anteilBp: 6_667, vorjahrNetto: 0, anzahlRechnungen: 2 });
    expect(zeileB).toMatchObject({ netto: 300_00, anteilBp: 3_333, vorjahrNetto: 100_00, anzahlRechnungen: 1 });
    expect(bericht.netto).toBe(900_00);
    expect(bericht.abhaengigkeit).toEqual({ top1Bp: 6_667, top3Bp: 10_000, top5Bp: 10_000 });
    // Dieselbe Summe wie der Umsatz aus den festgeschriebenen Rechnungen des Jahres
    const [umsatz] = await sql`select sum(net)::int as summe from invoices where status = 'final' and issue_date between '2026-01-01' and '2026-12-31'`;
    expect(bericht.netto).toBe(umsatz!.summe);
  }, 60_000);

  it("Zahlungsdauer je Kunde: Teilzahlungen nach Betrag gewichtet; Stornierte und unbezahlte Rechnungen zählen nicht", async () => {
    const r1 = await rechnung(a, 100_00, "2026-03-01"); // Frist 14 Tage: fällig 16.03., bezahlt nach 24 Tagen, 9 über Fälligkeit
    await zahle(r1.id, 119_00, "2026-03-25");
    const r2 = await rechnung(a, 100_00, "2026-03-01"); // je 59,50 € nach 9 und nach 29 Tagen über Fälligkeit: 19
    await zahle(r2.id, 59_50, "2026-03-25");
    await zahle(r2.id, 59_50, "2026-04-14");
    const bezahltUndStorniert = await rechnung(a, 100_00, "2026-03-01");
    await zahle(bezahltUndStorniert.id, 119_00, "2026-09-01");
    await invoices.cancelInvoice(actor, bezahltUndStorniert.id, "2026-09-02");
    await rechnung(a, 100_00, "2026-03-01"); // unbezahlt

    const zeile = (await kunden.kundenBericht(jahr2026, heute)).zeilen[0]!;
    expect(zeile.dauer).toEqual({ anzahl: 2, durchschnittBisZahlung: 29, durchschnittUeberFaelligkeit: 14, medianUeberFaelligkeit: 14, puenktlichBp: 0 });
  }, 120_000);

  it("Skonto in der Frist zählt als pünktlich; Forderungsausfall steht gesondert und nicht in der Dauer; Mahnungen werden gezählt", async () => {
    const skonto = await rechnung(b, 100_00, "2026-05-01"); // fällig 16.05.
    await zahle(skonto.id, 115_43, "2026-05-08");
    await bank.writeOff(actor, { kind: "skonto", invoiceId: skonto.id, date: "2026-05-08" });
    const ausfall = await rechnung(b, 200_00, "2026-05-01");
    await dunning.createDunning(
      actor,
      { invoiceId: ausfall.id, level: 1, dueDate: "2026-06-30", fee: 0, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" },
      "2026-06-20",
    );
    await bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: ausfall.id, date: "2026-08-01" });

    const zeile = (await kunden.kundenBericht(jahr2026, heute)).zeilen[0]!;
    expect(zeile.dauer).toMatchObject({ anzahl: 1, durchschnittBisZahlung: 7, durchschnittUeberFaelligkeit: -7, puenktlichBp: 10_000 });
    expect(zeile.mahnungen).toBe(1);
    expect(zeile.ausgebucht).toEqual({ anzahl: 1, betrag: 238_00 });
  }, 120_000);

  it("Forderungsausfall zählt nur den ausgebuchten Rest und Teilausbuchungen; Aufhebungen fallen wieder weg", async () => {
    const rest = await rechnung(a, 100_00, "2026-05-01");
    await zahle(rest.id, 100_00, "2026-05-08");
    await bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: rest.id, date: "2026-08-01" });
    expect((await kunden.kundenBericht(jahr2026, heute)).zeilen[0]!.ausgebucht).toEqual({ anzahl: 1, betrag: 19_00 });

    const teilweise = await rechnung(a, 200_00, "2026-05-02");
    await bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: teilweise.id, date: "2026-08-02", amount: 30_00 });
    expect((await kunden.kundenBericht(jahr2026, heute)).zeilen[0]!.ausgebucht).toEqual({ anzahl: 2, betrag: 49_00 });

    const [ausbuchung] = await sql`select id from write_offs where invoice_id = ${teilweise.id} and kind = 'forderungsausfall'`;
    await bank.reverseWriteOff(actor, ausbuchung!.id, "2026-08-03");
    expect((await kunden.kundenBericht(jahr2026, heute)).zeilen[0]!.ausgebucht).toEqual({ anzahl: 1, betrag: 19_00 });
  }, 120_000);

  it("Rechnungen ohne Kontakt fehlen in der Rangliste und stehen als Summe darunter", async () => {
    await rechnung(a, 100_00, "2026-02-01");
    const ohne = await rechnung(b, 50_00, "2026-02-01");
    await sql`alter table invoices disable trigger user`;
    await sql`update invoices set contact_id = null where id = ${ohne.id}`;
    await sql`alter table invoices enable trigger user`;

    const bericht = await kunden.kundenBericht(jahr2026, heute);
    expect(bericht.zeilen.map((z) => z.name)).toEqual(["Nordwerk Software GmbH"]);
    expect(bericht.ohneKontakt).toEqual({ netto: 50_00, anzahlRechnungen: 1 });
    expect(bericht.netto).toBe(150_00);
  }, 60_000);
});
