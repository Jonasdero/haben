import type postgres from "postgres";
import { afterAll, beforeAll, expect } from "vitest";
import { leeren, setupTestDb } from "../../test-db.ts";

/*
 * Umgebung der Tests zur Verrechnung mit einer Aufladung (#1908): Firma mit Geschäftskonto, Aufladungen über die Bank und
 * gebuchte Belege. Anbieter, Nummern und Beträge sind erfunden.
 */

export const actor = "test-user";

export interface Umgebung {
  sql: postgres.Sql;
  bank: typeof import("../bank/index.ts");
  documents: typeof import("../belege/index.ts");
  reports: typeof import("./index.ts");
  figures: typeof import("../umsatzsteuer/index.ts");
}

/** Hooks für eine describe-Gruppe: Datenbank und Module; die Firma legt jeder Test mit `firma` selbst an */
export function umgebung(): Umgebung {
  const u = {} as Umgebung;
  beforeAll(async () => {
    u.sql = await setupTestDb();
    u.bank = await import("../bank/index.ts");
    u.documents = await import("../belege/index.ts");
    u.reports = await import("./index.ts");
    u.figures = await import("../umsatzsteuer/index.ts");
  }, 60_000);
  afterAll(async () => {
    await u.sql?.end();
  });
  return u;
}

/** Laufende Nummer, damit sich Umsätze und Dateien unterscheiden */
let laufend = 0;

export async function firma(u: Umgebung, kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist", kleinunternehmer = false) {
  await leeren(u.sql)`truncate document_cancellations, document_settlements, year_closings, write_offs, allocations,
    bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, documents, document_amounts,
    document_splits, contact_versions, contacts, company cascade`;
  await u.sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform,
                                 kleinunternehmer, datev_berater_nr, datev_mandant_nr)
    values (1, 'Nordlicht Software', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB',
            ${kontenrahmen}, ${versteuerung}, 'einzelunternehmen', ${kleinunternehmer}, '29098', '55003')`;
  await u.sql`insert into bank_accounts (id, name, iban, purpose) values ('00000000-0000-4000-8000-000000000001', 'Girokonto', 'DE12120300001234567890', 'geschaeft')`;
}

/** Umsatz auf dem Geschäftskonto; Ausgaben negativ */
export async function umsatz(u: Umgebung, tag: string, betrag: number, zweck: string, name = "Funknetz Mobil", iban: string | null = null) {
  const nr = `t-${laufend++}`;
  const [zeile] = await u.sql<{ id: string }[]>`
    with i as (insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values ('00000000-0000-4000-8000-000000000001', ${nr}, ${nr}, 'dkb', 1, 0) returning id)
    insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
    select '00000000-0000-4000-8000-000000000001', id, ${tag}, ${betrag}, ${name}, ${iban}, ${zweck}, ${nr} from i returning id`;
  return zeile!.id;
}

/** Aufladung über das Bankkonto, gebucht am Tag der Zahlung; gibt die Zuordnung zurück */
export async function aufladung(u: Umgebung, tag: string, betrag: number, kategorie = "telefon", name = "Funknetz Mobil", iban: string | null = null) {
  const transactionId = await umsatz(u, tag, -betrag, "Guthaben aufladen", name, iban);
  await u.bank.allocate(actor, { kind: "aufladung", transactionId, amount: -betrag, kategorie: { kategorie: kategorie as "telefon", steuersatz: 0 } });
  const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
  return zuordnung!.id;
}

/** Angaben einer Rechnung vom Mobilfunkanbieter über die Bank; die Kontierung ergänzt der Test mit mitKontierung */
export const belegangaben = (tag: string, netto: number, steuer: number) => ({
  supplierName: "Funknetz Mobil",
  supplierUstId: "",
  invoiceNumber: `FM-${laufend++}`,
  documentDate: tag,
  dueDate: null,
  category: "telefon" as const,
  payment: "bank" as const,
  note: "",
  amounts: [{ taxRate: 1900, net: netto, tax: steuer }],
});

export async function bucheBeleg(u: Umgebung, eingabe: Parameters<Umgebung["documents"]["updateDocument"]>[2]) {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, laufend % 251, Math.floor(laufend / 251)]);
  const { id } = await u.documents.uploadDocument(actor, { bytes, filename: `rechnung-${laufend++}.jpg` });
  await u.documents.updateDocument(actor, id, eingabe);
  await u.documents.bookDocument(actor, id);
  return id;
}

export const verrechne = (u: Umgebung, documentId: string, allocationId: string, amount: number, date: string) =>
  u.bank.settleWithTopUp(actor, { documentId, allocationId, amount, date });

type Euer = Awaited<ReturnType<Umgebung["reports"]["euerForYear"]>>;

export const ausgabe = (euer: Euer, key: string) => euer.ausgaben.find((l) => l.key === key)?.amount ?? 0;
export const summeAusgaben = (euer: Euer) => euer.ausgaben.reduce((s, l) => s + l.amount, 0);

/** Formel und Journal der EÜR stimmen überein */
export async function euerStimmt(u: Umgebung, year: number) {
  expect(u.reports.abweichungen((await u.reports.euerAbgleich(year)).zeilen)).toEqual([]);
}

/** Voranmeldung und EÜR stimmen mit dem Journal überein */
export async function keineAbweichung(u: Umgebung, year: number, month: number) {
  expect(u.reports.abweichungen((await u.reports.vatAbgleich({ year, month })).zeilen)).toEqual([]);
  await euerStimmt(u, year);
}
