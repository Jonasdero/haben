import type { InvoiceTotals } from "./invoice.ts";
import { belegAnteile } from "./beleg-anteile.ts";
import type { BasisPoints, Cents, Prozent } from "./money.ts";
import type { TaxShare } from "./steueranteile.ts";
import { privatZulaessig, type Rechtsform } from "./rechtsform.ts";
import { abziehbareSteuer, buchungsAnteil } from "./vorsteuerabzug.ts";
import {
  ACCOUNTS,
  EXPENSE_CATEGORIES,
  inputTaxCode,
  ownerAccount,
  REVERSE_CHARGE_IN,
  IG_ERWERB,
  side,
  vatRate,
  inputTaxAccount,
  type DocumentPayment,
  type ExpenseCategory,
  type Kontenrahmen,
  type PostingLine,
  type SelfAssessedTax,
} from "./posting.ts";

/**
 * Kommt die Vorsteuer des Belegs auf das Zwischenkonto (SKR03 1548, SKR04 1434)? Bei der Gutschrift, die bereits
 * Bezahltes erstattet (#786), und bei der Leistung, die beim Buchen noch nicht ausgeführt ist (#693): Nach § 15 Abs. 1
 * Satz 1 Nr. 1 UStG ist die Vorsteuer erst abziehbar, wenn die Leistung ausgeführt ist und die Rechnung vorliegt. Bei
 * § 13b Abs. 1 (reverseCharge „eu“) wartet mit ihr die selbst geschuldete Steuer (#2181, steuerWartetAufAusfuehrung).
 * Lehnt ab, was dazu nicht passt; § 13b aus dem Drittland, Erwerb und Einfuhrumsatzsteuer haben ihren eigenen Zeitpunkt.
 * Geparkt wird nur der abziehbare Teil (§ 15 Abs. 4 UStG); der übrige ist sofort Aufwand.
 */
function vorsteuerParken(
  totals: InvoiceTotals,
  category: ExpenseCategory,
  reverseCharge: SelfAssessedTax | null,
  erstattetBezahltes: boolean,
  vorsteuerNochNichtAbziehbar: boolean,
): boolean {
  if (erstattetBezahltes) {
    if (totals.gross >= 0) throw new RangeError("„Erstattet bereits Bezahltes“ gibt es nur an einer Gutschrift, also an einem negativen Beleg");
    if (reverseCharge) throw new RangeError("„Erstattet bereits Bezahltes“ gibt es nicht bei § 13b oder innergemeinschaftlichem Erwerb");
    if (category === "einfuhrumsatzsteuer") throw new RangeError("„Erstattet bereits Bezahltes“ gibt es nicht beim Bescheid des Zolls");
  }
  if (vorsteuerNochNichtAbziehbar && ((reverseCharge && reverseCharge !== "eu") || category === "einfuhrumsatzsteuer"))
    throw new RangeError(
      "Noch nicht abziehbare Vorsteuer gibt es nicht bei § 13b aus dem Drittland, beim Erwerb oder bei Einfuhrumsatzsteuer; sie haben ihren eigenen Zeitpunkt",
    );
  return erstattetBezahltes || vorsteuerNochNichtAbziehbar;
}

/**
 * Der private Teil eines Belegs: der Privatanteil in Prozent (Altbestand, documents.private_share) oder Netto und Steuer
 * seiner Positionen `privatentnahme` je Satz (#1975, belegPrivat). Beide buchen gleich: privat auf das Entnahmekonto,
 * der Rest ist Aufwand und Vorsteuer.
 */
export type Privatteil = Prozent | readonly TaxShare[];

/** Ob der Beleg überhaupt einen privaten Teil trägt */
export function hatPrivatteil(privat: Privatteil): boolean {
  return typeof privat === "number" ? privat !== 0 : privat.some((satz) => satz.base !== 0 || satz.tax !== 0);
}

/** Betrieblicher und privater Teil eines Satzbetrags: nach Prozent gerundet wie belegAnteile, sonst laut Entnahme des Satzes */
function satzAnteile(betrag: Cents, privat: Privatteil, rate: BasisPoints, feld: "base" | "tax"): { business: Cents; private: Cents } {
  if (typeof privat === "number") return belegAnteile(betrag, privat);
  const entnahme = privat.find((satz) => satz.rate === rate)?.[feld] ?? 0;
  return { business: betrag - entnahme, private: entnahme };
}

/**
 * Buchung eines Belegs: Aufwand und Vorsteuer an Verbindlichkeiten
 * (oder Privateinlage bzw. Gesellschafter-Verrechnungskonto, wenn privat bezahlt). Gutschriften (negativ) drehen die Seiten.
 * Ohne Vorsteuerabzug (Kleinunternehmer) ist die Steuer Teil des Aufwands.
 */
export function documentPosting(
  totals: InvoiceTotals,
  category: ExpenseCategory,
  kontenrahmen: Kontenrahmen,
  rechtsform: Rechtsform,
  payment: DocumentPayment,
  vorsteuerAbzug: boolean | BasisPoints = true,
  /** Abweichendes Konto statt des Kategoriekontos, z. B. das Anlagekonto einer Anlage */
  account?: string,
  /**
   * Privater Teil, z. B. beim Handyvertrag: nur der betriebliche Teil ist Aufwand und Vorsteuer. In Prozent (Altbestand)
   * oder je Satz aus den Positionen `privatentnahme` (#1975)
   */
  privateShare: Privatteil = 0,
  /**
   * § 13b: Die Steuer in totals schuldest du selbst, gezahlt wird nur netto (totals.gross = Netto).
   * Gebucht wird die Steuer als Umsatzsteuer und, mit Vorsteuerabzug, im selben Betrag als Vorsteuer.
   * Beim innergemeinschaftlichen Erwerb (ig_erwerb) ebenso, auf die Konten der Erwerbsteuer und Erwerbsvorsteuer.
   */
  reverseCharge: SelfAssessedTax | null = null,
  /**
   * Gutschrift erstattet bereits Bezahltes (#786): Die Vorsteuerminderung wird nicht im Belegmonat gezogen, sondern erst
   * mit der Erstattung, Verrechnung oder Ausbuchung (§ 17 Abs. 1 Satz 2 und 8 UStG), und steht bis dahin auf dem
   * Zwischenkonto. Nur an Gutschriften (negativer Beleg); ohne die Angabe bleibt alles wie bisher.
   */
  erstattetBezahltes = false,
  /** Leistung beim Buchen noch nicht ausgeführt (#693, bei § 13b Abs. 1 #2181): Steuer auf die Parkkonten, siehe vorsteuerParken */
  vorsteuerNochNichtAbziehbar = false,
  /** Interne Kostenstellen der Aufwands- oder Anlagenzeile */
  kostenstellen: Pick<PostingLine, "kost1" | "kost2"> = {},
): PostingLine[] {
  // Privat genutzt ist bei einer GmbH keine Entnahme, sondern Arbeitslohn oder verdeckte Gewinnausschüttung
  if (hatPrivatteil(privateShare) && !privatZulaessig(rechtsform)) throw new RangeError("Privatanteil gibt es nur im Einzelunternehmen");
  const accounts = ACCOUNTS[kontenrahmen];
  const parken = vorsteuerParken(totals, category, reverseCharge, erstattetBezahltes, vorsteuerNochNichtAbziehbar);
  if (category === "einfuhrumsatzsteuer")
    return einfuhrumsatzsteuerPosting(
      totals,
      kontenrahmen,
      rechtsform,
      payment,
      buchungsAnteil(vorsteuerAbzug, totals.taxes[0]?.vorsteuerAnteil) === 10_000,
      privateShare,
      reverseCharge,
    );
  const expense = account ?? EXPENSE_CATEGORIES[category][kontenrahmen];
  const rates = totals.taxes.map((row) => documentRatePosting(row, { expense, kontenrahmen, vorsteuerAbzug, privateShare, reverseCharge, parken }));
  const lines: PostingLine[] = rates.flatMap((result) => result.lines.map((line) => (line.account === expense ? { ...line, ...kostenstellen } : line)));
  const privatePart = rates.reduce((sum, result) => sum + result.privatePart, 0);
  // Der private Teil ist eine Entnahme; privat bezahlt heben sich Einlage und Entnahme insoweit auf
  if (privatePart !== 0) lines.push(side(accounts.privatentnahmen, privatePart, true, null));
  const counter = gegenkonto(payment, kontenrahmen, rechtsform);
  lines.push(side(counter, totals.gross, false, null));
  return lines.filter((line) => line.debit !== 0 || line.credit !== 0);
}

/** Gegenkonto eines Belegs: Verbindlichkeiten (über die Bank), Kasse oder Privateinlage bzw. Gesellschafter-Verrechnungskonto */
export function gegenkonto(payment: DocumentPayment, kontenrahmen: Kontenrahmen, rechtsform: Rechtsform): string {
  if (payment === "privat") return ownerAccount(kontenrahmen, rechtsform, "einlage");
  return payment === "kasse" ? ACCOUNTS[kontenrahmen].kasse : ACCOUNTS[kontenrahmen].verbindlichkeiten;
}

/**
 * Zahlung eines bar oder privat bezahlten Belegs, der zum Tag der Steuerentstehung gegen Verbindlichkeiten gebucht ist
 * (#2147): Verbindlichkeiten an Kasse bzw. Privateinlage, zum Belegdatum. Beide Buchungen zusammen ergeben die Buchung
 * „an Kasse“ bzw. „an Privateinlage“ eines Tages.
 */
export function belegZahlungPosting(betrag: Cents, payment: "privat" | "kasse", kontenrahmen: Kontenrahmen, rechtsform: Rechtsform): PostingLine[] {
  return [side(ACCOUNTS[kontenrahmen].verbindlichkeiten, betrag, true, null), side(gegenkonto(payment, kontenrahmen, rechtsform), betrag, false, null)].filter(
    (line) => line.debit !== 0 || line.credit !== 0,
  );
}

/** Eine Satzzeile: Privatnutzung, wirtschaftlicher Abzug und selbst geschuldete Steuer bleiben getrennt. */
function documentRatePosting(
  row: InvoiceTotals["taxes"][number],
  options: {
    expense: string;
    kontenrahmen: Kontenrahmen;
    vorsteuerAbzug: boolean | BasisPoints;
    privateShare: Privatteil;
    reverseCharge: SelfAssessedTax | null;
    /** Vorsteuer auf das Zwischenkonto, siehe vorsteuerParken */
    parken: boolean;
  },
) {
  const { expense, kontenrahmen, vorsteuerAbzug, privateShare, reverseCharge, parken } = options;
  const accounts = ACCOUNTS[kontenrahmen];
  const lines: PostingLine[] = [];
  const baseSplit = satzAnteile(row.base, privateShare, row.rate, "base");
  const taxSplit = satzAnteile(row.tax, privateShare, row.rate, "tax");
  const selbstGeschuldet = reverseCharge && row.rate !== 0;
  if (selbstGeschuldet) {
    // § 13b und Erwerb: Die Bemessungsgrundlage zählt in Kz 46/84 bzw. 89/93 voll, auch der private Teil. Er steht
    // deshalb mit dem Steuerschlüssel auf den Entnahmen, damit das Journal die ganze Bemessungsgrundlage trägt (#542).
    // Geparkt (#2181) ohne: Die Bemessungsgrundlage trägt dann die Umbuchung (steuer13bUmbuchung).
    const code = reverseCharge === "ig_erwerb" ? IG_ERWERB.code[vatRate(row.rate)] : REVERSE_CHARGE_IN[reverseCharge].code;
    if (baseSplit.private !== 0) lines.push(side(accounts.privatentnahmen, baseSplit.private, true, parken ? null : code));
  }
  // Was nicht mit dem Steuerschlüssel auf den Entnahmen steht, bucht documentPosting in einer Summe darauf
  const privatePart = selbstGeschuldet ? taxSplit.private : baseSplit.private + taxSplit.private;
  const { rate } = row;
  const base = baseSplit.business;
  const tax = taxSplit.business;
  const anteil = buchungsAnteil(vorsteuerAbzug, row.vorsteuerAnteil);
  const deductible = abziehbareSteuer(tax, anteil);
  if (reverseCharge) {
    const ige = reverseCharge === "ig_erwerb";
    // Auch kein eigener Satz (#696): Die selbst geschuldete Steuer kennt nur 19 % und 7 %
    if (rate !== 1900 && rate !== 700) throw new RangeError(`${ige ? "Innergemeinschaftlicher Erwerb" : "§ 13b"}: Steuersatz muss 19 % oder 7 % sein`);
    const code = ige ? IG_ERWERB.code[vatRate(rate)] : REVERSE_CHARGE_IN[reverseCharge].code;
    // Geparkt bis zur Ausführung (§ 13b Abs. 1, #2181): Aufwand ohne Steuerschlüssel, sonst zählte Kz 46 schon jetzt; die
    // Steuer auf „Umsatzsteuer in Folgeperiode fällig“, die Vorsteuer daraus auf dem Zwischenkonto mit VSt13b
    if (base !== 0) lines.push(side(expense, base, true, parken ? null : code));
    if (tax - deductible !== 0) lines.push(side(expense, tax - deductible, true, "keineVSt"));
    const vorsteuerRc = parken ? accounts.vorsteuerNochNichtAbziehbar : accounts.vorsteuerRc;
    if (deductible !== 0)
      lines.push(ige ? side(accounts.vorsteuerIge[vatRate(rate)], deductible, true, "VStIGE") : side(vorsteuerRc, deductible, true, "VSt13b"));
    const ustRc = parken ? accounts.ustRcNochNichtEntstanden : accounts.ustRc;
    if (row.tax !== 0) lines.push(side(ige ? accounts.ustIge[vatRate(rate)] : ustRc, row.tax, false, code));
    return { lines, privatePart };
  }
  if (anteil === 0) {
    if (base + tax !== 0) lines.push(side(expense, base + tax, true, "keineVSt"));
    return { lines, privatePart };
  }
  const code = inputTaxCode(rate);
  if (base !== 0) lines.push(side(expense, base, true, code));
  if (tax - deductible !== 0) lines.push(side(expense, tax - deductible, true, "keineVSt"));
  if (deductible !== 0) {
    // Geparkt (vorsteuerParken) steht die Vorsteuer bzw. ihre Minderung auf dem Zwischenkonto, mit Steuerschlüssel und
    // Bemessungsgrundlage
    const konto = parken ? accounts.vorsteuerNochNichtAbziehbar : inputTaxAccount(kontenrahmen, rate);
    lines.push(side(konto, deductible, true, code));
  }
  return { lines, privatePart };
}

/**
 * Was einem Beleg „Einfuhrumsatzsteuer“ fehlt: Der Bescheid des Zolls enthält nur die Steuer, als ein Betrag ohne
 * Steuersatz (0 %, ohne Steuer im Betrag), abziehbar nur mit Vorsteuerabzug und ohne Privatanteil oder § 13b. Leer = buchbar.
 */
export function einfuhrumsatzsteuerIssues(
  totals: Pick<InvoiceTotals, "taxes">,
  vorsteuerAbzug: boolean,
  privateShare: Privatteil,
  reverseCharge: SelfAssessedTax | null,
): string[] {
  const issues: string[] = [];
  if (totals.taxes.some((t) => t.rate !== 0 || t.tax !== 0)) issues.push("Die Einfuhrumsatzsteuer steht als ein Betrag zu 0 % im Beleg, ohne Steuer darauf");
  if (!vorsteuerAbzug) issues.push("Ohne Vorsteuerabzug gehört die Einfuhrumsatzsteuer zu den Kosten der Ware; buche sie mit deren Kategorie");
  if (hatPrivatteil(privateShare)) issues.push("Einen Privatanteil gibt es bei der Einfuhrumsatzsteuer nicht");
  if (reverseCharge) issues.push("Einfuhrumsatzsteuer ist weder § 13b noch innergemeinschaftlicher Erwerb");
  return issues;
}

/** Einfuhrumsatzsteuer an Verbindlichkeiten (Bank), Kasse oder Privateinlage; ohne Aufwand, Vorsteuer Kz 62 */
function einfuhrumsatzsteuerPosting(
  totals: InvoiceTotals,
  kontenrahmen: Kontenrahmen,
  rechtsform: Rechtsform,
  payment: DocumentPayment,
  vorsteuerAbzug: boolean,
  privateShare: Privatteil,
  reverseCharge: SelfAssessedTax | null,
): PostingLine[] {
  const issues = einfuhrumsatzsteuerIssues(totals, vorsteuerAbzug, privateShare, reverseCharge);
  if (issues.length > 0) throw new RangeError(issues.join(". "));
  const counter = gegenkonto(payment, kontenrahmen, rechtsform);
  return [side(EXPENSE_CATEGORIES.einfuhrumsatzsteuer[kontenrahmen], totals.gross, true, "EUSt"), side(counter, totals.gross, false, null)].filter(
    (line) => line.debit !== 0 || line.credit !== 0,
  );
}
