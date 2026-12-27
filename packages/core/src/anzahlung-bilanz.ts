import { ASSET_ACCOUNTS } from "./afa.ts";
import type { InvoiceRevenuePosition } from "./invoice-revenue.ts";
import type { AdvanceVatEvent } from "./anzahlung-steuer.ts";
import { totalsFromTaxes } from "./invoice.ts";
import { ACCOUNTS, invoicePosting, invoiceWriteOffPosting, revenueTaxCode, side, type Kontenrahmen, type PostingLine, type TaxShare } from "./posting.ts";
import { istSteuerkonto } from "./steuerkonten.ts";
import { kost1Teile, type Kost1JeSatz } from "./steuer-kost1.ts";
import { TAX_TREATMENTS, type TaxTreatment } from "./treatment.ts";
import type { Cents } from "./money.ts";
import type { Versteuerung } from "./posting.ts";

/**
 * Neue Bilanz-Schlussketten unterstützen Zahlungen vor Leistung noch nicht. Eine Anforderung ist dafür
 * der vorgesehene Weg. § 13 Abs. 1 Nr. 1 a Satz 4 UStG und Entscheidung:
 * https://github.com/Speicherstadt/haben/issues/750#issuecomment-6850907108
 */
export function advancePaymentDateProblem(
  invoice: {
    kind: "rechnung" | "storno" | "korrektur";
    variant: "abschlag" | "schluss" | null;
    advanceAccounting: "deferred" | null;
    issueDate: string;
    serviceFrom: string | null;
    serviceTo: string | null;
    currency: string;
    taxTreatment: TaxTreatment;
  },
  date: string,
  amount: Cents,
  /** Verfahren der Rechnung (Versteuerung ihres Jahres) und Rechtsform der Firma */
  procedure: { versteuerung: Versteuerung; kapitalgesellschaft: boolean },
): string | null {
  // Neue Vorauszahlungen auf unmarkierte normale Altbelege brauchen eine datierte Bestandsklärung, keine
  // automatische Differenzbuchung. Nur das dokumentierte Leistungsdatum zählt, nie ersatzweise das Rechnungsdatum.
  // https://github.com/Speicherstadt/haben/issues/853#issuecomment-6910075659
  // Nur wo der alte Weg falsch würde: Soll (Steuer erst mit der Leistung) oder GmbH/UG (Anzahlung statt Forderung).
  // Bei Ist ohne Bilanz stimmt er schon. Entscheidung: https://github.com/Speicherstadt/haben/pull/1228#issuecomment-6925771896
  const performance = invoice.serviceTo ?? invoice.serviceFrom;
  if (
    (procedure.versteuerung === "soll" || procedure.kapitalgesellschaft) &&
    amount > 0 &&
    invoice.kind === "rechnung" &&
    invoice.variant === null &&
    invoice.advanceAccounting === null &&
    invoice.currency === "EUR" &&
    TAX_TREATMENTS[invoice.taxTreatment].vatPayable &&
    performance &&
    date < performance
  ) {
    return "Diese Alt-Rechnung wurde vor der Regel für Vorauszahlungen festgeschrieben; eine Zahlung vor ihrem Leistungsdatum lässt sich ihr nicht zuordnen. Storniere sie, stelle sie mit Leistungszeitraum neu aus und ordne die Zahlung der neuen Rechnung zu.";
  }
  if (
    amount > 0 &&
    invoice.kind === "rechnung" &&
    invoice.advanceAccounting === "deferred" &&
    invoice.variant === "schluss" &&
    date < (invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate)
  ) {
    return "Eine Zahlung vor dem Leistungsdatum lässt sich dieser Schlussrechnung nicht zuordnen. Bitte verwende dafür eine Abschlagsrechnung.";
  }
  return null;
}

export interface AdvanceBalanceEvent extends AdvanceVatEvent {
  /** Bei writtenOff erforderlich: Das normale Ausbuchungskonto wird bis zur Leistung neutralisiert. */
  kind?: "skonto" | "forderungsausfall";
  erloesPositionen?: readonly InvoiceRevenuePosition[];
}

export interface AdvanceBalanceChange {
  date: string;
  lines: PostingLine[];
}

/**
 * EU-/Drittlandumsätze werden unabhängig vom Zufluss gemeldet. Die Nettoabgrenzung bleibt steuerneutral;
 * diese reine Meldebasis verwendet die vorhandenen Schlüssel und gespeicherten Anteile ohne zweite Geldbewegung.
 * EU-Leistungen: Leistungsmonat; IGL: Rechnungsmonat (§ 18b UStG), https://www.gesetze-im-internet.de/ustg_1980/__18b.html
 */
export function advanceReportingPosting(shares: readonly TaxShare[], frame: Kontenrahmen, treatment: TaxTreatment, kost1?: Kost1JeSatz): PostingLine[] {
  if (treatment !== "reverse_charge" && treatment !== "ig_lieferung" && treatment !== "drittland") return [];
  return shares
    .filter((share) => share.base !== 0)
    .flatMap((share) =>
      // Je KOST1 eine Zeile ohne Betrag (#484); die Summe der Bemessungsgrundlage bleibt die des Anteils
      kost1Teile(kost1, share)
        .filter((teil) => teil.base !== 0)
        .map((teil) => ({
          account: ACCOUNTS[frame].forderungen,
          debit: 0,
          credit: 0,
          taxCode: revenueTaxCode(share.rate, treatment),
          basis: teil.base,
          ...(teil.kost1 ? { kost1: teil.kost1 } : {}),
        })),
    );
}

/**
 * Die Zeilen einer Umbuchung oder Ausbuchung neben der Abgrenzung (advanceBalancePlan): „Umsatzsteuer nicht fällig“ steht dort ohne
 * KOST1, darum je Konto eine Zeile ohne sie. Mit KOST1 bliebe je Kostenstelle stehen, was sich nur zusammen aufhebt (#4242).
 */
export function nichtFaelligOhneKost1(lines: readonly PostingLine[], kontenrahmen: Kontenrahmen): PostingLine[] {
  const konten = new Set<string>(Object.values(ACCOUNTS[kontenrahmen].ustNichtFaellig));
  return lines.flatMap((line) => {
    if (!konten.has(line.account)) return [line];
    const gleiche = lines.filter(({ account }) => account === line.account);
    const summe = gleiche.reduce((s, { debit, credit }) => s + debit - credit, 0);
    return line !== gleiche[0] || summe === 0 ? [] : [side(line.account, summe, true, line.taxCode)];
  });
}

type BalanceAccount = Pick<PostingLine, "account" | "kost1" | "kost2"> & { amount: Cents };

/** Datierte Differenz zweier Stände der Abgrenzung: aus dem Plan oder, bei Rechnungen mit Verrechnung, davor aus dem Journal. */
export function advanceBalanceDifference(before: readonly AdvanceBalanceChange[], after: readonly AdvanceBalanceChange[]): AdvanceBalanceChange[] {
  const days = new Map<string, Map<string, BalanceAccount>>();
  for (const [changes, sign] of [
    [before, -1],
    [after, 1],
  ] as const) {
    for (const { date, lines } of changes) {
      const accounts = days.get(date) ?? new Map<string, BalanceAccount>();
      days.set(date, accounts);
      for (const { account, debit, credit, kost1, kost2 } of lines) {
        const key = JSON.stringify([account, kost1 ?? "", kost2 ?? ""]);
        const amount = (accounts.get(key)?.amount ?? 0) + sign * (debit - credit);
        accounts.set(key, { account, amount, ...(kost1 ? { kost1 } : {}), ...(kost2 ? { kost2 } : {}) });
      }
    }
  }
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, accounts]) => ({
      date,
      lines: [...accounts]
        .sort(([a], [b]) => a.localeCompare(b))
        .filter(([, { amount }]) => amount !== 0)
        .map(([, { account, amount, ...kostenstellen }]) => ({ ...side(account, amount, true, null), ...kostenstellen })),
    }))
    .filter((change) => change.lines.length);
}

function addShares(summen: Map<number, TaxShare>, shares: readonly TaxShare[]) {
  for (const { rate, base, tax } of shares) {
    const bisher = summen.get(rate);
    summen.set(rate, { rate, base: (bisher?.base ?? 0) + base, tax: (bisher?.tax ?? 0) + tax });
  }
}

/**
 * § 252 Abs. 1 Nr. 4 HGB: vor Leistung tatsächliche Nettozuflüsse als erhaltene Anzahlungen, danach der volle Erlös.
 * https://www.gesetze-im-internet.de/hgb/__252.html
 * Die normale Zahlung bucht nur Bank/Kasse gegen Forderung; Ausbuchungen verwenden Umsatzsteuer nicht fällig.
 * invoicePosting und invoiceWriteOffPosting liefern dieselben gespeicherten Centanteile wie die normalen Buchungen.
 * Die Fälligkeit und Meldung der Steuer bleibt allein bei #745; hier deshalb keine Steuerschlüssel oder Meldebasis.
 * Eine erbrachte Leistung bleibt auch beim Storno der Schlussrechnung erbracht; der Schlussrest gehört nicht hierher.
 */
export function advanceBalancePlan(
  total: readonly TaxShare[],
  events: readonly AdvanceBalanceEvent[],
  kontenrahmen: Kontenrahmen,
  treatment: TaxTreatment = "regulaer",
  assetDisposal = false,
  erloesPositionen?: readonly InvoiceRevenuePosition[],
): AdvanceBalanceChange[] {
  const accounts = ACCOUNTS[kontenrahmen];
  const revenueAccounts = new Set<string>([
    ...Object.values(accounts.erloese),
    accounts.erloeseNullsatz,
    ...Object.values(accounts.erloeseSonder),
    // Verkauf einer Anlage (#2022): vor der Leistung ebenso erhaltene Anzahlung
    ...Object.values(ASSET_ACCOUNTS[kontenrahmen].verkauf),
  ]);
  const byDate = new Map<string, AdvanceBalanceEvent[]>();
  for (const event of events) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);
  const paid: TaxShare[] = [];
  const amount = new Map<number, TaxShare>();
  addShares(amount, total);
  // let: Bei der Leistung ersetzt deren tatsächliche Kostenstellenaufteilung die Basis für alle folgenden Tage.
  let erloesBasis = erloesPositionen ?? total.map(({ rate, base }) => ({ taxRate: rate, net: base }));
  const korrekturPositionen: InvoiceRevenuePosition[] = [];
  const writtenOff: { kind: "skonto" | "forderungsausfall"; shares: TaxShare[] }[] = [];
  const days = [...byDate].sort(([a], [b]) => a.localeCompare(b));
  // Ab dem ersten Tag mit Schlussleistung ist sie erbracht, auch nach einem späteren Storno (s. o.)
  const performedFrom = days.findIndex(([, day]) => day.some((event) => event.performance === 1));
  const targets: AdvanceBalanceChange[] = [];
  for (const [i, [date, day]] of days.entries()) {
    const performed = performedFrom !== -1 && i >= performedFrom;
    for (const event of day) {
      paid.push(...(event.paid ?? []));
      if (event.correction) addShares(amount, event.correction);
      if (event.performance === 1 && event.erloesPositionen) erloesBasis = event.erloesPositionen;
      if (event.correction) korrekturPositionen.push(...(event.erloesPositionen ?? event.correction.map(({ rate, base }) => ({ taxRate: rate, net: base }))));
      if (event.writtenOff?.length) {
        if (event.kind !== "skonto" && event.kind !== "forderungsausfall")
          throw new RangeError("Ausbuchung der Anzahlung benötigt Skonto oder Forderungsausfall.");
        writtenOff.push({ kind: event.kind, shares: event.writtenOff });
      }
    }
    const target = invoicePosting(
      totalsFromTaxes(performed ? [...amount.values()] : paid),
      kontenrahmen,
      "ist",
      treatment,
      assetDisposal,
      // Einen Satz, den erst eine spätere Korrektur einführt, kennt der Stand dieses Tages noch nicht (#3861)
      performed ? [...erloesBasis, ...korrekturPositionen].filter((position) => amount.has(position.taxRate)) : undefined,
    ).map((line) => ({
      ...side(!performed && revenueAccounts.has(line.account) ? accounts.erhalteneAnzahlungen : line.account, line.debit - line.credit, true, null),
      // Die KOST1 an der Steuer gehört zur Entstehung (2a-1); die Abgrenzung der Steuer auf 1766 bleibt je Konto ohne KOST
      // (nichtFaelligOhneKost1 für die Buchungen daneben).
      ...(line.kost1 && !istSteuerkonto(kontenrahmen, line.account) ? { kost1: line.kost1 } : {}),
      ...(line.kost2 && !istSteuerkonto(kontenrahmen, line.account) ? { kost2: line.kost2 } : {}),
    }));
    if (!performed) {
      for (const { kind, shares } of writtenOff) {
        const totals = totalsFromTaxes(shares);
        target.push(
          ...invoiceWriteOffPosting(kind, totals, totals.gross, kontenrahmen, "ist", treatment, shares).map((line) =>
            side(line.account, line.debit - line.credit, false, null),
          ),
        );
      }
    }
    targets.push({ date, lines: target });
  }
  return targets.flatMap((target, i) => advanceBalanceDifference([{ date: target.date, lines: targets[i - 1]?.lines ?? [] }], [target]));
}
