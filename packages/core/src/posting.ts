import type { BasisPoints, Cents } from "./money.ts";
import { formatRate, type InvoiceTotals, type TaxRate } from "./invoice.ts";
import { invoiceRevenueShares, type Erloeswaehrung, type InvoiceRevenuePosition } from "./invoice-revenue.ts";
import { fixedRate, type TaxTreatment } from "./treatment.ts";
import { anlagenverkaufKonto } from "./anlagenverkauf.ts";
import type { ReverseChargeIn } from "./reverse-charge-in.ts";
import { ACCOUNTS, type Kontenrahmen, type Versteuerung } from "./kontenplan.ts";
import { paidTaxShares, type TaxShare } from "./steueranteile.ts";
import { CUSTOM_RATE_MAX, CUSTOM_RATE_MIN } from "./tax-rate.ts";
import type { TaxCode } from "./posting-tax-code.ts";
import { istZahlungsanteil, mitBetragOderBasis } from "./ist-zahlung.ts";
import {
  korrekturNachKost1,
  kost1AlsGewichte,
  kost1Kennung,
  kost1Teile,
  nachKost1,
  steuerzeilen,
  type Kost1JeSatz,
  type SteuerDerKorrektur,
} from "./steuer-kost1.ts";

export * from "./kontenplan.ts";
export { ownerAccount } from "./inhaberkonto.ts";
export type { TaxCode } from "./posting-tax-code.ts";
export { nullsatzOhneKennzahl } from "./posting-tax-code.ts";
export {
  invoiceRevenueShares,
  schlussErloesPositionen,
  type Erloeswaehrung,
  type InvoiceRevenuePosition,
  type KostenstellenBetrag,
} from "./invoice-revenue.ts";
export * from "./steueranteile.ts";
export * from "./direktbuchung.ts";
export * from "./eroeffnungsbuchung.ts";

export { REVERSE_CHARGE_IN, type ReverseChargeIn } from "./reverse-charge-in.ts";

/**
 * Steuer, die du am Eingangsbeleg selbst schuldest: § 13b (eu, drittland, bau) oder innergemeinschaftlicher Erwerb (§ 1a UStG).
 * Beim Erwerb entsteht die Steuer mit Ausstellung der Rechnung, spätestens mit Ablauf des Folgemonats (§ 13 Abs. 1 Nr. 6
 * UStG), auch bei Ist-Versteuerung; Haben nimmt dafür das Belegdatum.
 */
export type SelfAssessedTax = ReverseChargeIn | "ig_erwerb";

export const SELF_ASSESSED_TAX_KEYS = ["eu", "drittland", "bau", "ig_erwerb"] as const satisfies readonly SelfAssessedTax[];

export const IG_ERWERB = {
  label: "Innergemeinschaftlicher Erwerb (§ 1a UStG): Ware von einem Unternehmer aus dem EU-Ausland",
  code: { 1900: "IGE19", 700: "IGE7" },
  kz: { 1900: "89", 700: "93" },
  taxKz: "61",
} as const;

const TREATMENT_TAX_CODES = {
  regulaer: null,
  reverse_charge: "RC",
  bauleistung_13b: "RC13bBau",
  drittland: "Drittland",
  eu_sonstige: "NichtSteuerbar",
  ig_lieferung: "IGL",
  ausfuhr: "Ausfuhr",
  steuerfrei_vorsteuer: "SteuerfreiVSt",
  steuerfrei: "Steuerfrei",
  kleinunternehmer: "KU",
  nicht_steuerbar: null,
} satisfies Record<TaxTreatment, TaxCode | null>;

export function revenueTaxCode(rate: BasisPoints, treatment: TaxTreatment = "regulaer"): TaxCode | null {
  const fixed = fixedRate(treatment); // fester Satz: Schlüssel der Behandlung, sonst der des Satzes
  if (fixed !== null) {
    if (rate !== fixed) throw new RangeError(`${treatment}: Steuersatz muss ${formatRate(fixed)} sein`);
    return TREATMENT_TAX_CODES[treatment];
  }
  if (rate === 1900) return "USt19";
  if (rate === 700) return "USt7";
  // Regulär zu 0 % ist der Nullsatz für Photovoltaik nach § 12 Abs. 3 UStG, Kz 87 (#3407)
  if (rate === 0) return "USt0";
  throw new RangeError(`Steuersatz ${rate} wird nicht unterstützt`);
}

/** Steuersatz mit eigenem Umsatzsteuer- und Vorsteuerkonto */
export function vatRate(rate: BasisPoints): Exclude<TaxRate, 0> {
  if (rate === 1900) return 1900;
  if (rate === 700) return 700;
  throw new RangeError(`Steuersatz ${rate} wird nicht unterstützt`);
}

export interface PostingLine {
  account: string;
  debit: Cents;
  credit: Cents;
  taxCode: TaxCode | null;
  /**
   * Bemessungsgrundlage zum Steuerschlüssel, wenn sie nicht der Betrag der Zeile ist, in Cent mit Vorzeichen: positiv
   * erhöht die Kennzahl, negativ (Rücklastschrift, Storno) mindert sie. Bei Ist-Versteuerung an der Zahlung: an der
   * Umbuchung der Steuer, für den Anteil zu 0 % an der Forderung, für einen Anteil ohne Steuer (gerundet 0,00 €) an einer
   * Umsatzsteuerzeile ohne Betrag (#542; DATEV: Steuerschlüssel am Zahlungseingang, Dok. 1080673)
   */
  basis?: Cents | null;
  kost1?: string | null;
  kost2?: string | null;
  euerGruppierung?: number | null;
}

/** Buchungszeile: positiv auf die gewünschte Seite, negativ (Gutschrift, Storno) auf die andere */
export function side(account: string, amount: Cents, debitIfPositive: boolean, taxCode: TaxCode | null): PostingLine {
  const debit = debitIfPositive ? amount > 0 : amount < 0;
  return { account, debit: debit ? Math.abs(amount) : 0, credit: debit ? 0 : Math.abs(amount), taxCode };
}

/** Erlöskonto je Behandlung (eine neue bekommt ein eigenes, #2557) und Satz; bei „Verkauf aus dem Anlagevermögen“ das Verkaufskonto, wo es eins gibt (#2022) */
function revenueAccount(kontenrahmen: Kontenrahmen, treatment: TaxTreatment, rate: BasisPoints, assetDisposal: boolean): string {
  const verkauf = assetDisposal ? anlagenverkaufKonto(kontenrahmen, treatment, rate) : null;
  if (verkauf) return verkauf;
  const accounts = ACCOUNTS[kontenrahmen];
  if (treatment === "nicht_steuerbar") return accounts.schadenersatz;
  if (treatment !== "regulaer") return accounts.erloeseSonder[treatment];
  return rate === 0 ? accounts.erloeseNullsatz : accounts.erloese[vatRate(rate)];
}

/**
 * Buchung einer festgeschriebenen Ausgangsrechnung: Forderung an Erlöse und Umsatzsteuer.
 * Bei Ist-Versteuerung auf „Umsatzsteuer nicht fällig“; fällig wird sie mit dem Zahlungseingang.
 * Negative Summen (Storno, Korrektur) drehen die Seiten. Reverse Charge, Drittland, steuerfreie
 * und Kleinunternehmer-Umsätze gehen auf eigene Erlöskonten, der Verkauf einer Anlage (`assetDisposal`) auf die
 * Verkaufskonten, soweit es sie bei DATEV gibt (anlagenverkauf.ts).
 * Die Steuer trägt die KOST1 ihrer Erlöse (#484), KOST2 bleibt an ihr leer. `steuer`: bei einer Korrektur „jeErloes“, denn hängt
 * sie Umsatz auf eine andere KOST1 um, trägt jede die Steuer auf ihren Erlös, auch wenn sie zusammen null ist (korrekturNachKost1);
 * beim Storno einer Korrektur die Teile, die deren Buchung ausgleichen.
 */
export function invoicePosting(
  totals: InvoiceTotals,
  kontenrahmen: Kontenrahmen,
  versteuerung: Versteuerung,
  treatment: TaxTreatment = "regulaer",
  assetDisposal = false,
  positionen?: readonly InvoiceRevenuePosition[],
  waehrung?: Erloeswaehrung,
  steuer?: SteuerDerKorrektur,
): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  const taxAccounts = versteuerung === "ist" ? accounts.ustNichtFaellig : accounts.ust;
  const lines: PostingLine[] = [side(accounts.forderungen, totals.gross, true, null)];
  const kostenstellen = positionen?.some(({ kost1, kost2 }) => kost1 || kost2) ? invoiceRevenueShares(positionen, totals.taxes, waehrung) : undefined;
  for (const [index, { rate, base, tax }] of totals.taxes.entries()) {
    const code = revenueTaxCode(rate, treatment);
    const revenue = revenueAccount(kontenrahmen, treatment, rate, assetDisposal);
    const erloese = kostenstellen?.get(rate) ?? [{ betrag: base }];
    for (const { betrag, ...kennung } of erloese) {
      if (betrag !== 0) lines.push({ ...side(revenue, betrag, false, code), ...kennung, ...(erloese.length > 1 ? { euerGruppierung: index } : {}) });
    }
    const gewichte = erloese.map((teil) => ({ kost1: teil.kost1 ?? null, betrag: teil.betrag }));
    const vorgabe = typeof steuer === "object" ? kost1AlsGewichte(steuer).steuer.get(rate) : undefined;
    const teile = vorgabe ?? (steuer === "jeErloes" ? korrekturNachKost1(tax, gewichte, rate, 10_000) : nachKost1(tax, gewichte));
    lines.push(...steuerzeilen(teile, index, (betrag) => side(taxAccounts[vatRate(rate)], betrag, false, code)));
  }
  return lines.filter((line) => line.debit !== 0 || line.credit !== 0);
}

/** Steuerschlüssel der Vorsteuer je Satz; ein eigener Satz am Eingangsbeleg (#696, 0,01 bis 25 %) trägt VStAndere */
export function inputTaxCode(rate: BasisPoints): TaxCode {
  if (rate === 1900) return "VSt19";
  if (rate === 700) return "VSt7";
  if (rate === 0) return "keineVSt";
  if (rate === 1600) return "VSt16";
  if (rate === 500) return "VSt5";
  if (Number.isInteger(rate) && rate >= CUSTOM_RATE_MIN && rate <= CUSTOM_RATE_MAX) return "VStAndere";
  throw new RangeError(`Steuersatz ${rate} wird nicht unterstützt`);
}

/**
 * Vorsteuerkonto je Satz in der heutigen Ausgabe des Kontenrahmens: 19 % und 7 % haben ihr eigenes. 16 % und 5 %
 * (2. Halbjahr 2020) und ein eigener Satz (#696) gehen auf „Abziehbare Vorsteuer“; für ein Buchungsjahr bis 2023 setzt
 * das Journal 16 % und 5 % auf die damaligen Konten (input-tax-2020.ts).
 */
export function inputTaxAccount(kontenrahmen: Kontenrahmen, rate: BasisPoints): string {
  const konten = ACCOUNTS[kontenrahmen].vorsteuer;
  const code = inputTaxCode(rate);
  return code === "VSt16" || code === "VSt5" || code === "VStAndere" ? konten.custom : konten[vatRate(rate)];
}

/** Wie ein Beleg bezahlt wird: offen über die Bank (Abgleich in Phase 4) oder privat ausgelegt. */
export type DocumentPayment = "bank" | "privat" | "kasse";

export {
  belegZahlungPosting,
  documentPosting,
  einfuhrumsatzsteuerIssues,
  einfuhrumsatzsteuerPositionenIssues,
  hatPrivatteil,
  type Privatteil,
} from "./document-posting.ts";
export { invoiceCashPaymentPosting, invoicePaymentPosting } from "./ist-zahlung.ts";

/**
 * Verrechnungskonto eines Zahlungsdienstleisters (Guthaben bei PayPal, Stripe …): SKR03 1361–1369, SKR04 1461–1469,
 * neben dem Geldtransitkonto. Nummer 1 bis 9 je Dienstleister.
 */
export function paymentProviderAccount(kontenrahmen: Kontenrahmen, index: number): string {
  if (!Number.isInteger(index) || index < 1 || index > 9) throw new RangeError(`Verrechnungskonto ${index} gibt es nicht`);
  return `${kontenrahmen === "SKR03" ? "136" : "146"}${index}`;
}

/**
 * Ausbuchung des Rests einer Rechnung oder eines Belegs: § 17 UStG (Entgelt hat sich geändert bzw. ist uneinbringlich)
 * oder die Kursdifferenz einer Zahlung auf eine Rechnung bzw. einen Beleg in Fremdwährung (ohne Umsatzsteuer)
 */
export const WRITE_OFF_KINDS = {
  skonto: "Skonto gewährt",
  forderungsausfall: "Forderungsausfall",
  skontoErhalten: "Skonto erhalten",
  kursdifferenz: "Kursdifferenz",
} as const;

export type WriteOffKind = keyof typeof WRITE_OFF_KINDS;

/**
 * Rest einer Rechnung ausbuchen, amount mit dem Vorzeichen einer Zahlung (Rechnung positiv): Erlösschmälerung
 * bzw. Forderungsverlust und Umsatzsteuer an Forderungen, je Steuersatz anteilig wie bei einer Teilzahlung.
 * Die Umsatzsteuer mindert sich bei Soll-Versteuerung auf dem Umsatzsteuerkonto, bei Ist auf „nicht fällig“,
 * denn fällig wird dort nur, was bezahlt wird.
 */
export function invoiceWriteOffPosting(
  kind: "skonto" | "forderungsausfall",
  totals: InvoiceTotals,
  amount: Cents,
  kontenrahmen: Kontenrahmen,
  versteuerung: Versteuerung,
  treatment: TaxTreatment = "regulaer",
  shares: TaxShare[] = paidTaxShares(totals, amount),
  /** Steuer je KOST1 (#484), die Erlösschmälerung bleibt ohne KOST1; ohne Angabe eine Zeile je Satz */
  kost1?: Kost1JeSatz,
): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  const expense = kind === "skonto" ? accounts.skontiGewaehrt : accounts.forderungsverluste;
  const lines: PostingLine[] = [side(accounts.forderungen, amount, false, null)];
  for (const [index, share] of shares.entries()) {
    const code = revenueTaxCode(share.rate, treatment);
    if (share.base !== 0) lines.push(side(expense, share.base, true, code));
    const teile = kost1Teile(kost1, share);
    for (const teil of teile) {
      if (teil.tax !== 0) {
        const konto = (versteuerung === "ist" ? accounts.ustNichtFaellig : accounts.ust)[vatRate(share.rate)];
        lines.push({ ...side(konto, teil.tax, true, code), ...kost1Kennung(teil, teile.length, index) });
      }
    }
  }
  return lines.filter((line) => line.debit !== 0 || line.credit !== 0);
}

export { documentWriteOffPosting } from "./document-write-off.ts";

/**
 * Eine Seite einer Verrechnung zweier Belege ohne Zahlung (#274, #786): Die Seite bucht ihren Anteil aus dem offenen
 * Posten aus, Verbindlichkeiten gegen das Verrechnungskonto (SKR03 1590, SKR04 1370). `amount` trägt das Vorzeichen der
 * Zeile in `document_settlements`: negativ bei der Rechnung, deren Verbindlichkeit sinkt (Soll Verbindlichkeiten), positiv
 * bei der Gutschrift, deren Soll-Saldo sinkt (Haben Verbindlichkeiten). Zusammen mit der Buchung der anderen Seite steht
 * das Verrechnungskonto auf null. Ohne Steuerzeile: Die Vorsteuer einer Gutschrift „erstattet bereits Bezahltes“ zieht
 * erst die Umbuchung beim Ausgleich um (vorsteuerAusgleichPosting). Gebucht wird je Belegseite, damit jeder Vorgang seinen
 * Beleg trägt und der DATEV-Export das Personenkonto bilden kann.
 */
export function verrechnungPosting(amount: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  return [side(accounts.verbindlichkeiten, -amount, true, null), side(accounts.verrechnung, amount, true, null)].filter(
    (line) => line.debit !== 0 || line.credit !== 0,
  );
}

/**
 * Eine Seite einer Verrechnung zwischen Ausgangsrechnung und Kundenkorrektur (#877): Die Seite bucht ihren Anteil aus dem
 * offenen Posten aus, Forderungen gegen das Verrechnungskonto (SKR03 1590, SKR04 1370). `amount` trägt das Vorzeichen der
 * Zeile in `invoice_settlements`: positiv bei der Rechnung, deren Forderung sinkt (Haben Forderungen), negativ bei der
 * Korrektur. Zusammen mit der Buchung der anderen Seite steht das Verrechnungskonto auf null. Ohne Steuerzeile: Die
 * Aufrechnung ist umsatzsteuerlich neutral, die Minderung nach § 17 Abs. 1 UStG hängt an der Korrektur selbst.
 */
export function invoiceVerrechnungPosting(amount: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  return [side(accounts.forderungen, amount, false, null), side(accounts.verrechnung, -amount, false, null)].filter(
    (line) => line.debit !== 0 || line.credit !== 0,
  );
}

/**
 * Umbuchung beim Ausgleich einer Gutschrift, die bereits Bezahltes erstattet (#786): Der Anteil, der beim Buchen auf dem
 * Zwischenkonto stand, geht auf das Vorsteuerkonto, mit Steuerschlüssel und Bemessungsgrundlage, damit Kz 66 die
 * Minderung genau dann sieht. `shares` sind die Anteile des Ausgleichs in der Richtung der Berichtigung: bei einer
 * Gutschrift positiv, also Soll Zwischenkonto / Haben Vorsteuer; eine Gegenbuchung dreht beide Seiten (reverseLines).
 * Sätze ohne Steuer (0 %) bleiben weg, sie haben nichts auf dem Zwischenkonto.
 */
export function vorsteuerAusgleichPosting(shares: readonly TaxShare[], kontenrahmen: Kontenrahmen, kost1?: Kost1JeSatz): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  const lines: PostingLine[] = [];
  for (const [index, share] of shares.entries()) {
    const { rate, tax } = share;
    // Auch der Rundungsrest einer 0 %-Zeile bleibt weg: Sie hat kein eigenes Konto (vatRate lehnt 0 ab), und die
    // letzte Umbuchung zieht den Rest ohnehin nach, weil sie gegen das Journal fortschreibt
    if (rate === 0 || tax === 0) continue;
    const code = inputTaxCode(rate);
    // Je KOST1 ein Paar Zeilen (#484); die Zeile des Zwischenkontos trägt die Bemessungsgrundlage ihres Teils
    const teile = kost1Teile(kost1, share).filter((t) => t.tax !== 0);
    for (const teil of teile) {
      const kennung = kost1Kennung(teil, teile.length, index);
      lines.push({ ...side(accounts.vorsteuerNochNichtAbziehbar, teil.tax, true, code), basis: teil.base, ...kennung });
      lines.push({ ...side(inputTaxAccount(kontenrahmen, rate), teil.tax, false, code), ...kennung });
    }
  }
  return lines;
}

/**
 * Kursdifferenz beim Ausgleich einer Rechnung bzw. eines Belegs in Fremdwährung: Der Rest (amount mit dem Vorzeichen einer
 * Zahlung, Rechnung positiv, Beleg negativ) wird gegen Aufwand oder Ertrag aus Kursdifferenzen ausgebucht. Die Umsatzsteuer
 * ändert sich nicht, sie bleibt beim Kurs der Rechnung. Bei Ist-Versteuerung wird die Steuer auf den ausgebuchten Teil
 * einer Rechnung trotzdem fällig, sonst bliebe sie auf „nicht fällig“ stehen.
 */
export function exchangeDifferencePosting(
  target:
    | { kind: "invoice"; totals: InvoiceTotals; versteuerung: Versteuerung; shares?: TaxShare[]; treatment?: TaxTreatment; kost1?: Kost1JeSatz }
    | { kind: "document" },
  amount: Cents,
  kontenrahmen: Kontenrahmen,
): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  const lines: PostingLine[] = [];
  if (target.kind === "invoice") {
    // Weniger erhalten als die Forderung in Euro: Aufwand; mehr (negativer Rest): Ertrag
    lines.push(side(accounts.forderungen, amount, false, null), side(amount > 0 ? accounts.kursAufwand : accounts.kursErtrag, amount, true, null));
    if (target.versteuerung === "ist") {
      istZahlungsanteil(lines, target.shares ?? paidTaxShares(target.totals, amount), kontenrahmen, target.treatment ?? "regulaer", target.kost1);
    }
    return lines.filter(mitBetragOderBasis);
  } else {
    // Rest einer Verbindlichkeit (Ausgang negativ): weniger gezahlt ist Ertrag, mehr gezahlt Aufwand
    lines.push(side(accounts.verbindlichkeiten, -amount, true, null), side(amount < 0 ? accounts.kursErtrag : accounts.kursAufwand, -amount, false, null));
  }
  return lines.filter((line) => line.debit !== 0 || line.credit !== 0);
}

/** Kursdifferenz als Teil eines Bankumsatzes (Zahlung über dem offenen Betrag): Bank an Ertrag bzw. Aufwand an Bank */
export function exchangeDifferenceBankPosting(amount: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  return [side(accounts.bank, amount, true, null), side(amount > 0 ? accounts.kursErtrag : accounts.kursAufwand, amount, false, null)].filter(
    (line) => line.debit !== 0 || line.credit !== 0,
  );
}

/** Zahlung eines gebuchten Belegs: Verbindlichkeiten an Bank (amount wie auf dem Konto, Ausgang negativ). */
export function documentPaymentPosting(amount: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  return [side(accounts.verbindlichkeiten, -amount, true, null), side(accounts.bank, amount, true, null)].filter(
    (line) => line.debit !== 0 || line.credit !== 0,
  );
}
