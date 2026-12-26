import type { InvoiceTotals } from "./invoice.ts";
import type { Cents } from "./money.ts";
import { ACCOUNTS, type Kontenrahmen, type Versteuerung } from "./kontenplan.ts";
import { paidTaxShares, type TaxShare } from "./steueranteile.ts";
import { STEUERFREI_NACH_LEISTUNG, type TaxTreatment } from "./treatment.ts";
import { revenueTaxCode, side, vatRate, type PostingLine } from "./posting.ts";
import { kost1Kennung, kost1Teile, type Kost1JeSatz } from "./steuer-kost1.ts";

/** Zeilen ohne Betrag fallen weg, außer sie tragen eine Bemessungsgrundlage (Anteil ohne Steuer bei Ist) */
export const mitBetragOderBasis = (line: PostingLine) => line.debit !== 0 || line.credit !== 0 || (line.basis ?? 0) !== 0;

/** Steuerbehandlungen, deren Bemessungsgrundlage bei Ist-Versteuerung mit der Zahlung gemeldet wird (DATEV-Dok. 1080673) */
const IST_MIT_ZAHLUNG: readonly TaxTreatment[] = ["regulaer", ...STEUERFREI_NACH_LEISTUNG];

/**
 * Bei Ist-Versteuerung der Teil einer Zahlung (oder Kursdifferenz) für die Voranmeldung: je Satz die Umbuchung von
 * „Umsatzsteuer nicht fällig“ auf „Umsatzsteuer“ mit der Bemessungsgrundlage an der Umsatzsteuerzeile; den Anteil zu 0 %
 * trägt die Forderungszeile mit Steuerschlüssel und Bemessungsgrundlage (#542).
 */
export function istZahlungsanteil(lines: PostingLine[], shares: TaxShare[], kontenrahmen: Kontenrahmen, treatment: TaxTreatment, kost1?: Kost1JeSatz): void {
  const accounts = ACCOUNTS[kontenrahmen];
  const meldet = IST_MIT_ZAHLUNG.includes(treatment);
  for (const [index, share] of shares.entries()) {
    const { rate } = share;
    const teile = kost1Teile(kost1, share);
    if (rate === 0) {
      const forderung = lines.find((l) => l.account === accounts.forderungen);
      if (!meldet || !forderung || teile.every((teil) => teil.base === 0)) continue;
      const code = revenueTaxCode(0, treatment);
      // Die Forderungszeile behält Schlüssel und Bemessungsgrundlage des Teils ohne KOST1; jeder Teil mit KOST1 trägt seine
      // eigene Zeile ohne Betrag. So bleiben die Summen je Konto und Schlüssel dieselben wie ohne Kostenstelle.
      Object.assign(forderung, { taxCode: code, basis: teile.filter((t) => !t.kost1).reduce((s, t) => s + t.base, 0) });
      for (const teil of teile.filter((t) => t.kost1 && t.base !== 0)) {
        lines.push({ account: accounts.forderungen, debit: 0, credit: 0, taxCode: code, basis: teil.base, kost1: teil.kost1 });
      }
      continue;
    }
    const code = revenueTaxCode(rate);
    for (const teil of teile) {
      const kennung = kost1Kennung(teil, teile.length, index);
      if (teil.tax !== 0) lines.push({ ...side(accounts.ustNichtFaellig[vatRate(rate)], teil.tax, true, code), ...kennung });
      // Gerundet ohne Steuer: eine Umsatzsteuerzeile ohne Betrag, nur mit Steuerschlüssel und Bemessungsgrundlage
      if (teil.tax !== 0 || (meldet && teil.base !== 0)) {
        lines.push({ ...side(accounts.ust[vatRate(rate)], teil.tax, false, code), ...(meldet ? { basis: teil.base } : {}), ...kennung });
      }
    }
  }
}

/**
 * Zahlungseingang auf eine Rechnung: Bank an Forderungen. Bei Ist-Versteuerung wird der
 * Steueranteil der Zahlung von „Umsatzsteuer nicht fällig“ auf „Umsatzsteuer“ umgebucht; die Zahlung trägt dabei die
 * Bemessungsgrundlage des bezahlten Anteils (istZahlungsanteil).
 */
export function invoicePaymentPosting(
  totals: InvoiceTotals,
  paid: Cents,
  kontenrahmen: Kontenrahmen,
  versteuerung: Versteuerung,
  shares: TaxShare[] = paidTaxShares(totals, paid),
  treatment: TaxTreatment = "regulaer",
  kost1?: Kost1JeSatz,
): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  const lines: PostingLine[] = [side(accounts.bank, paid, true, null), side(accounts.forderungen, paid, false, null)];
  if (versteuerung === "ist") istZahlungsanteil(lines, shares, kontenrahmen, treatment, kost1);
  return lines.filter(mitBetragOderBasis);
}

/**
 * Bareinnahme auf eine Rechnung im Kassenbuch: wie der Zahlungseingang über die Bank, nur Kasse an Forderungen. Bei
 * Ist-Versteuerung wird die Umsatzsteuer so mit der Bareinnahme fällig (§ 13 Abs. 1 Nr. 1 Buchst. b UStG: mit Ablauf des
 * Voranmeldungszeitraums, in dem das Entgelt vereinnahmt ist). Negativ: Storno der Bareinnahme.
 */
export function invoiceCashPaymentPosting(
  totals: InvoiceTotals,
  paid: Cents,
  kontenrahmen: Kontenrahmen,
  versteuerung: Versteuerung,
  shares: TaxShare[] = paidTaxShares(totals, paid),
  treatment: TaxTreatment = "regulaer",
  kost1?: Kost1JeSatz,
): PostingLine[] {
  const { bank, kasse } = ACCOUNTS[kontenrahmen];
  return invoicePaymentPosting(totals, paid, kontenrahmen, versteuerung, shares, treatment, kost1).map((l) =>
    l.account === bank ? { ...l, account: kasse } : l,
  );
}
