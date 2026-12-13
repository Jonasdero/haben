import { kontoart } from "./ledger.ts";
import type { Cents } from "./money.ts";
import { isPrivateAccount } from "./manual.ts";
import { ACCOUNTS, paymentProviderAccount, type Kontenrahmen, type PostingLine } from "./posting.ts";

export interface ExternalSettlementJournal {
  externalId: string;
  date: string;
  lines: readonly Pick<PostingLine, "account" | "debit" | "credit">[];
  settles?: string;
}

const saldo = (entry: ExternalSettlementJournal, account: string) =>
  entry.lines.filter((l) => l.account === account).reduce((s, l) => s + l.debit - l.credit, 0);
const success = (kr: Kontenrahmen, lines: ExternalSettlementJournal["lines"]) =>
  lines.some((l) => l.debit !== l.credit && kontoart(kr, l.account) !== "bestand");
const invalid = (id: string) =>
  `Buchung ${id}: Zahlungsbezug ungültig. Eine ursprüngliche OP-Buchung derselben Quelle, passende Konten und Beträge sind erforderlich.`;

/** Kasse, Postbank und Bank im DATEV-Kontenrahmen 2026 (Art. 11174/11175) sowie die Guthaben bei Zahlungsdienstleistern. */
export function istImportGeldkonto(kr: Kontenrahmen, account: string): boolean {
  if (!/^\d{4}$/.test(account)) return false;
  const abstandZurKasse = Number(account) - Number(ACCOUNTS[kr].kasse);
  return (abstandZurKasse >= 0 && abstandZurKasse < 290) || (account >= paymentProviderAccount(kr, 1) && account <= paymentProviderAccount(kr, 9));
}

/** Reine Geldbewegung gegen einen OP; eine Anlagenrechnung ist trotz reiner Bilanzkonten keine Zahlung. */
export function isExternalSettlementPayment(kr: Kontenrahmen, lines: ExternalSettlementJournal["lines"]): boolean {
  const a = ACCOUNTS[kr];
  const money = new Set<string>([a.geldtransit, a.gesellschafter]);
  for (const { account } of lines) {
    if (istImportGeldkonto(kr, account) || isPrivateAccount(kr, account)) money.add(account);
  }
  const open = new Set<string>([a.forderungen, a.verbindlichkeiten]);
  const balance = (accounts: Set<string>) => lines.filter((l) => accounts.has(l.account)).reduce((s, l) => s + l.debit - l.credit, 0);
  const amount = balance(open);
  return amount !== 0 && balance(money) === -amount && !success(kr, lines);
}

/** Ein Zahlungsbezug gilt einer ursprünglichen Buchung derselben Quelle, nicht einem anderen Ausgleich. */
export function externalSettlementProblem(kr: Kontenrahmen, journals: readonly ExternalSettlementJournal[]): string | null {
  const byId = new Map(journals.map((e) => [e.externalId, e]));
  const days = new Map<string, { id: string; gross: Cents; amount: Cents }>();
  for (const payment of [...journals].sort((a, b) => a.date.localeCompare(b.date) || a.externalId.localeCompare(b.externalId))) {
    if (!payment.settles) continue;
    const original = byId.get(payment.settles);
    // Auch ein belegter Zufluss vor dem Rechnungsdatum zählt bei Zahlung (§ 11 EStG).
    if (!original || original.settles || original.externalId === payment.externalId) return invalid(payment.externalId);
    const accounts = [ACCOUNTS[kr].forderungen, ACCOUNTS[kr].verbindlichkeiten];
    const open = accounts.filter((a) => original.lines.some((l) => l.account === a));
    // Eine Anlagenrechnung hat kein Erfolgskonto; ihre gezahlte Vorsteuer wirkt dennoch (§ 11 Abs. 2, § 9b Abs. 1 EStG).
    if (open.length !== 1 || success(kr, payment.lines)) return invalid(payment.externalId);
    const account = open[0]!;
    if (payment.lines.some((l) => accounts.includes(l.account as never) && l.account !== account)) return invalid(payment.externalId);
    const gross = saldo(original, account);
    const amount = -saldo(payment, account);
    if (!gross || !amount) return invalid(payment.externalId);
    // Quellkennungen geben keine Reihenfolge innerhalb eines Tages vor, insbesondere bei Rückzahlungen.
    const key = JSON.stringify([payment.date, original.externalId]);
    const day = days.get(key) ?? { id: original.externalId, gross, amount: 0 };
    day.amount += amount;
    days.set(key, day);
  }
  const paid = new Map<string, number>();
  for (const day of days.values()) {
    const total = (paid.get(day.id) ?? 0) + day.amount;
    if ((total !== 0 && Math.sign(total) !== Math.sign(day.gross)) || Math.abs(total) > Math.abs(day.gross)) return invalid(day.id);
    paid.set(day.id, total);
  }
  return null;
}
