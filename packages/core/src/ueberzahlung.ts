import { ACCOUNTS, type Kontenrahmen } from "./kontenplan.ts";
import { formatEuro, type Cents } from "./money.ts";
import { side, type PostingLine } from "./posting.ts";

/*
 * Überzahlung eines Kunden (#2333): Überweist ein Kunde mehr, als auf der Rechnung steht, und bekommt den Rest zurück,
 * steht der Rest bis zur Rückzahlung auf Durchlaufende Posten (DATEV-Kontenrahmen 2026, SKR03 1590, SKR04 1370; in
 * Haben das Verrechnungskonto). Er ist kein Entgelt, weil der Kunde ihn nicht „für die Leistung“ zahlt, sondern
 * zurückbekommt (§ 10 Abs. 1 Satz 2 UStG, https://www.gesetze-im-internet.de/ustg_1980/__10.html): keine Umsatzsteuer,
 * in der EÜR keine Einnahme, die Rückzahlung keine Ausgabe. Die Rückzahlung verweist auf genau eine Überzahlung und
 * gleicht deren offenen Betrag ganz oder zum Teil aus.
 */

/** Bezeichnung der Zuordnungsart in Auswahl und Liste */
export const UEBERZAHLUNG = {
  eingang: "Überzahlung eines Kunden",
  ausgang: "Rückzahlung einer Überzahlung",
  kurz: "Überzahlung",
  rueckzahlung: "Rückzahlung Überzahlung",
} as const;

/** Bezeichnung einer Zuordnung dieser Art: Rückzahlung ist, was auf eine Überzahlung verweist, auch die Gegenzeile einer aufgehobenen */
export const ueberzahlungLabel = (overpaymentId: string | null) => (overpaymentId ? UEBERZAHLUNG.rueckzahlung : UEBERZAHLUNG.kurz);

/** Bank an Durchlaufende Posten bei der Überzahlung (Eingang, positiv), umgekehrt bei der Rückzahlung (Ausgang, negativ) */
export function ueberzahlungPosting(amount: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  return [side(accounts.bank, amount, true, null), side(accounts.verrechnung, amount, false, null)].filter((l) => l.debit !== 0 || l.credit !== 0);
}

/** Buchungstext, etwa „Nordwerk GmbH · Überzahlung“ bzw. „Nordwerk GmbH · Rückzahlung Überzahlung“ */
export function ueberzahlungText(amount: Cents, counterparty: string): string {
  return `${counterparty || "Bankumsatz"} · ${amount > 0 ? "Überzahlung" : "Rückzahlung Überzahlung"}`;
}

/**
 * Fehler einer Zuordnung als Überzahlung oder Rückzahlung, sonst null. `offen` ist der noch nicht zurückgezahlte Betrag
 * der gewählten Überzahlung (positiv), nur bei einer Rückzahlung.
 */
export function ueberzahlungFehler(amount: Cents, overpaymentId: string | null | undefined, offen: Cents | null): string | null {
  if (amount > 0) return overpaymentId ? "Ein Eingang ist selbst die Überzahlung; eine Rückzahlung ist ein Ausgang." : null;
  if (!overpaymentId || offen === null) return "Wähle die Überzahlung, die zurückgezahlt wird.";
  if (offen <= 0) return "Diese Überzahlung ist schon ganz zurückgezahlt.";
  if (-amount > offen) return `Von dieser Überzahlung sind nur noch ${formatEuro(offen)} offen; mehr kann eine Rückzahlung nicht ausgleichen.`;
  return null;
}
