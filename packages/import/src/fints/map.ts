import { type Cents, kalenderjahr } from "@haben/core";
import type { Balance } from "lib-fints";
import type { Umsatz } from "./camt-berichte.ts";
import type { FintsAuszug } from "./sitzung.ts";
import { applyStatedBalance } from "../common.ts";
import { normalizeIban, normalizeText, parseDotAmount } from "../text.ts";
import type { ParsedStatement, ParsedTransaction } from "../types.ts";

/**
 * Betrag aus lib-fints in Cent. Die Bibliothek liest den Dezimaltext aus MT940 (`1234,56`) und CAMT (`1234.56`) mit
 * parseFloat; eine andere Form gibt sie nicht heraus. Ein Betrag mit höchstens zwei Nachkommastellen übersteht das
 * genau: `toFixed(2)` ergibt denselben Text, und der geht wie jeder Dezimaltext über parseDotAmount in Cent. Hat die
 * Zahl mehr Stellen oder ist sie keine endliche Zahl, ist der Betrag nicht sicher: null.
 */
export function fintsCents(value: number): Cents | null {
  const text = value.toFixed(2);
  if (Number(text) !== value) return null;
  return parseDotAmount(text);
}

/**
 * Tag eines Datums aus lib-fints als YYYY-MM-DD. Die Bibliothek legt Tage ohne Uhrzeit (MT940, CAMT, dort
 * kürzt camt-tage.ts vorher Uhrzeit und Offset weg) als lokale Mitternacht oder lokalen Mittag an; die lokalen Felder geben
 * deshalb den Tag der Bank, toISOString könnte je nach Zeitzone einen Tag daneben liegen.
 */
export function fintsDay(date: Date | undefined): string | undefined {
  if (!date || Number.isNaN(date.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  // Kein Buchungsjahr: Datum aus Date-Teilen
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Gibt es den Tag im Kalender (der 29.02. nur in Schaltjahren)? */
const gibtEs = (day: string) => new Date(Date.UTC(kalenderjahr(day), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))).toISOString().slice(0, 10) === day;

/** Zeitraum eines MT940-Auszugs: Stichtag des Anfangssaldos (:60F:) bis Stichtag des Endsaldos (:62F:), beide mit Jahr */
export interface AuszugZeitraum {
  von: string;
  bis: string;
}

/**
 * Buchungstag eines Umsatzes. MT940 nennt in :61: die Wertstellung mit Jahr (JJMMTT), den Buchungstag nur als MMTT
 * (SWIFT MT940, Feld 61, Unterfeld 2). lib-fints ergänzt das Jahr vor, gleich oder nach der Wertstellung, in dem der Tag
 * ihr am nächsten liegt (ab 1.5.4, dist/mt940parser.js), einen 29.02. außerhalb von Schaltjahren als 01.03. Liegt die
 * Wertstellung über ein halbes Jahr zurück, kommt die Buchung so ein Jahr daneben an: etwa die Erstattung einer nicht
 * autorisierten Lastschrift, bis 13 Monate nach der Belastung, wertgestellt zum Tag der Belastung (Richtlinie (EU)
 * 2015/2366, Art. 71 Abs. 1 und Art. 73 Abs. 1).
 *
 * Haben nimmt deshalb das Jahr aus dem Auszug, wenn es kann (zeitraum, nur MT940): Anfangs- und Endsaldo (:60F:, :62F:,
 * Feld 60a und 62a, JJMMTT) nennen das Jahr, und ein gebuchter Umsatz liegt zwischen ihnen. Passt genau ein Jahr hinein,
 * gilt es; ein 01.03. kann dabei auch ein 29.02. sein. Sonst bleibt der Tag von lib-fints. Bei CAMT nennt die Bank das
 * Jahr selbst (BookgDt), es bleibt. Lässt sie den Buchungstag weg (Anlage 3 der DK, Kap. 7.2.6: nicht verpflichtend), gilt die
 * Wertstellung, wie bei Enable Banking.
 */
export function fintsBookingDay(
  entryDate: Date | undefined,
  valueDate: Date | undefined,
  quelle: { format?: "MT940" | "CAMT"; zeitraum?: AuszugZeitraum } = {},
): string | undefined {
  const entry = fintsDay(entryDate);
  const value = fintsDay(valueDate);
  const { zeitraum } = quelle;
  if (!entry || !value || quelle.format === "CAMT" || !zeitraum) return entry ?? value;
  // Kein Buchungsjahr: Jahr des Buchungstags aus den Bankdaten
  const year = Number(value.slice(0, 4));
  const tage = entry.slice(5) === "03-01" ? ["03-01", "02-29"] : [entry.slice(5)];
  const passend = [year - 1, year, year + 1]
    .flatMap((y) => tage.map((t) => `${y}-${t}`))
    .filter((day) => gibtEs(day) && day >= zeitraum.von && day <= zeitraum.bis);
  return passend.length === 1 ? passend[0] : entry;
}

/** Zeitraum eines MT940-Auszugs aus Anfangs- und Endsaldo; ohne beide Stichtage keiner */
function auszugZeitraum(s: FintsAuszug): AuszugZeitraum | undefined {
  const von = fintsDay(s.openingBalance?.date);
  const bis = fintsDay(s.closingBalance?.date);
  return s.format === "MT940" && von && bis && von <= bis ? { von, bis } : undefined;
}

/** „NOTPROVIDED“ steht in SEPA-Feldern, die der Auftraggeber leer gelassen hat */
const reference = (value: string | undefined) => {
  const text = normalizeText(value);
  return text && text.toUpperCase() !== "NOTPROVIDED" ? text : undefined;
};

/** Betrag, Gegenseite und Text eines Umsatzes, gebucht oder vorgemerkt; null ohne sicheren Betrag */
export function fintsInhalt(t: Umsatz): Pick<ParsedTransaction, "amount" | "purpose" | "type" | "counterpartyName" | "counterpartyIban"> | null {
  const amount = fintsCents(t.amount);
  if (amount === null) return null;
  return {
    amount,
    counterpartyName: normalizeText(t.remoteName),
    // MT940 ?31 trägt bei SEPA die IBAN, bei alten Inlandszahlungen die Kontonummer; die fällt hier heraus
    counterpartyIban: normalizeIban(t.remoteAccountNumber),
    purpose: normalizeText(t.purpose),
    type: normalizeText(t.bookingText) || undefined,
  };
}

/** Ein gebuchter Umsatz aus MT940 oder CAMT; null ohne gültigen Buchungstag oder Betrag */
export function mapFintsTransaction(t: Umsatz, currency: string, index: number, quelle: Parameters<typeof fintsBookingDay>[2] = {}): ParsedTransaction | null {
  const bookingDate = fintsBookingDay(t.entryDate, t.valueDate, quelle);
  const inhalt = fintsInhalt(t);
  if (!bookingDate || !inhalt) return null;
  const mandateReference = reference(t.mandateReference);
  return {
    bookingDate,
    valueDate: fintsDay(t.valueDate),
    currency,
    ...inhalt,
    bankReference: reference(t.bankReference) ?? reference(t.e2eReference),
    endToEndId: reference(t.e2eReference),
    // CRED+ nennt bei einer Lastschrift die Gläubiger-ID; lib-fints legt CRED+ und DEBT+ in dasselbe Feld
    creditorId: mandateReference ? reference(t.remoteIdentifier) : undefined,
    mandateReference,
    index,
  };
}

/**
 * Tage mit Umsätzen aus CAMT ohne Saldo: Ob ein Saldo dieses Tages aus einem anderen Bericht sie enthält, sagt die Bank nicht. Nennt
 * ein Bericht nur den Anfangssaldo, folgt der Endsaldo in einem weiteren: Bei einem geteilten Auszug steht CLBD im letzten Teil
 * (DK, Anlage 3 V26.11, Kap. 7.1.5, für camt.053).
 */
const tageOhneSaldo = (statements: FintsAuszug[]) =>
  new Set(
    statements
      .filter((s) => s.format === "CAMT" && !s.openingBalance && !s.closingBalance)
      .flatMap((s) => s.transactions.map((t) => fintsBookingDay(t.entryDate, t.valueDate, { format: s.format }))),
  );

/**
 * Gebuchter Kontostand aus den Auszügen: der Endsaldo mit dem spätesten Stichtag, der zum Abruf passt (fits); passt
 * keiner, der späteste, damit applyStatedBalance den unpassenden Stichtag meldet. Den verfügbaren Saldo (MT940 :64:, CAMT
 * CLAV) mit Kreditlinie übernimmt Haben nie; bei CAMT nimmt camtAuszuege ihn vorher heraus (camt-berichte.ts).
 */
export function fintsClosingBalance(statements: FintsAuszug[], fits: (date: string) => boolean): { amount: Cents; date: string } | null {
  const unsicher = tageOhneSaldo(statements);
  const ranked = statements
    .flatMap((s) => (s.closingBalance ? [s.closingBalance] : []))
    .flatMap((b: Balance) => {
      const date = fintsDay(b.date);
      const amount = fintsCents(b.value);
      return date && amount !== null && (!b.currency || b.currency === "EUR") && !unsicher.has(date) ? [{ amount, date }] : [];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  return ranked.find((b) => fits(b.date)) ?? ranked[0] ?? null;
}

/**
 * Baut aus einem FinTS-Abruf (HKKAZ mit MT940 oder HKCAZ mit CAMT.052) einen Kontoauszug wie aus einer Datei.
 * Er enthält nur gebuchte Umsätze, weil Umsätze ab Import unveränderlich sind; vorgemerkte aus CAMT stehen daneben in
 * `vorgemerkt` (camt-berichte.ts, fintsVormerkungen). Sortiert nach Buchungstag, bei gleichem Tag in der Reihenfolge der Bank: So
 * bekommen gleiche Umsätze an einem Tag bei jedem Abruf dieselbe laufende Nummer und damit denselben Hash.
 */
export function fintsStatement(input: {
  iban: string;
  accountName?: string;
  currency?: string;
  statements: FintsAuszug[];
  dateFrom: string;
  dateTo: string;
}): ParsedStatement {
  const currency = input.currency || "EUR";
  const warnings: string[] = [];
  const mapped: ParsedTransaction[] = [];
  input.statements
    .flatMap((s) => (s.transactions ?? []).map((t) => ({ t, quelle: { format: s.format, zeitraum: auszugZeitraum(s) } })))
    .forEach(({ t, quelle }, i) => {
      const tx = t.statusUnbekannt ? null : mapFintsTransaction(t, currency, i, quelle);
      const grund = t.statusUnbekannt ? "mit unbekanntem Status" : "ohne gültiges Datum oder Betrag";
      if (tx) mapped.push(tx);
      else warnings.push(`Umsatz ${reference(t.bankReference) ?? i + 1} ${grund} übersprungen.`);
    });
  const transactions = mapped
    .map((t, order) => ({ t, order }))
    .sort((a, b) => a.t.bookingDate.localeCompare(b.t.bookingDate) || a.order - b.order)
    .map(({ t }, index) => ({ ...t, index }));
  const lastBooking = transactions.at(-1)?.bookingDate;
  const balance = fintsClosingBalance(input.statements, (date) => (!lastBooking || date >= lastBooking) && date <= input.dateTo);
  const statement: ParsedStatement = {
    format: "fints",
    accountIban: normalizeIban(input.iban),
    accountName: normalizeText(input.accountName) || undefined,
    currency,
    periodFrom: input.dateFrom,
    periodTo: input.dateTo,
    transactions,
    warnings,
  };
  applyStatedBalance(statement, balance ?? undefined);
  return statement;
}
