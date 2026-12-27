import { bilanzWechsel, legacyAdvanceBalancePlan } from "./advance-transition-plan.ts";
import {
  advanceBalancePlan,
  advanceUsesPayments,
  gewinnermittlungAmTag,
  kalenderjahrZeitraum,
  isEinzelunternehmen,
  advanceVatSchedule,
  advanceVatDifference,
  type AdvanceBalanceChange,
  type AdvanceBalanceEvent,
  type AdvanceVatEvent,
  type AdvanceVatChange,
  type TaxShare,
} from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { advancePayments } from "./advance-payments.ts";
import { grenztErloeseAb } from "./bilanz-kost1.ts";
import { kettenErloese, schlussAbschlagKostenstellen } from "./rechnungs-kostenstellen.ts";
import { kette, type Kette, type NeuerBeleg } from "./advance-vat-kette.ts";
import { invoiceTaxReader, korrekturVorStart } from "./invoice-tax.ts";
import { UserError } from "../../errors.ts";

type Invoice = typeof schema.invoices.$inferSelect;

export const negate = (shares: readonly TaxShare[]) => shares.map((share) => ({ ...share, base: -share.base, tax: -share.tax }));

/** Korrektur ohne Kennzeichen (vor #853 festgeschrieben): ihre Minderung wirkte schon mit dem Beleg. */
const legacy = (invoice: Invoice) => invoice.kind !== "rechnung" && invoice.reductionRule === null;

export async function paymentEvents(invoices: Invoice[], q: Db | Tx): Promise<AdvanceBalanceEvent[]> {
  const ids = invoices.map((i) => i.id);
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const rows = await advancePayments(ids, q, "plan");
  return rows.flatMap<AdvanceBalanceEvent>(({ invoiceId, date, kind, shares }) => {
    // Rückzahlung oder Verrechnung einer Korrektur ohne Kennzeichen tilgt deren Anspruch; Verrechnen ist kein Zufluss.
    const claim = legacy(byId.get(invoiceId)!) ? { legacyClaim: { id: invoiceId, shares } } : {};
    if (kind === "settlement") return claim.legacyClaim ? [{ date, ...claim }] : [];
    return kind === "payment" ? [{ date, paid: shares, ...claim }] : [{ date, kind, writtenOff: shares, ...claim }];
  });
}

/**
 * Storno und Korrektur der Kette. Gekennzeichnete halten bereits vereinnahmte Steuer bis zur Rückzahlung; ein Storno
 * einer Korrektur ohne Kennzeichen nimmt nur deren Anspruch zurück, nicht die Minderung anderer Korrekturen.
 */
export function correctionEvents(
  original: Invoice,
  invoices: Invoice[],
  totals: Map<string, { taxes: TaxShare[] }>,
): (AdvanceVatEvent & { invoiceId: string })[] {
  const byId = new Map(invoices.map((i) => [i.id, i]));
  return invoices
    .filter((invoice) => invoice.kind !== "rechnung" && !ausAltenBuechern(invoice))
    .map((invoice) => {
      const taxes = totals.get(invoice.id)!.taxes;
      const target = invoice.correctsId === original.id ? undefined : byId.get(invoice.correctsId!);
      const claimOf = legacy(invoice) ? invoice.id : target && legacy(target) ? target.id : null;
      return {
        invoiceId: invoice.id,
        date: invoice.issueDate,
        correction: taxes,
        ...(invoice.reductionRule === "rueckgewaehr" && claimOf === null ? { untilRefund: true } : {}),
        ...(claimOf ? { legacyClaim: { id: claimOf, shares: negate(taxes) } } : {}),
      };
    });
}

interface Schlusslieferung {
  beleg: Pick<Invoice, "id" | "number" | "buyer">;
  leistungen: AdvanceVatEvent[];
}

/** Beim neuen Bilanzverfahren bleibt eine tatsächlich erbrachte Leistung auch nach bloßem Rechnungsaustausch bestehen. */
async function performanceEvents(original: Invoice, q: Db | Tx, taxes: ReturnType<typeof invoiceTaxReader>, transition: boolean, bilanz: boolean) {
  const finals = await q
    .selectDistinct({ invoice: schema.invoices })
    .from(schema.invoiceLines)
    .innerJoin(schema.invoices, eq(schema.invoices.id, schema.invoiceLines.invoiceId))
    .where(and(eq(schema.invoiceLines.deductionOf, original.id), eq(schema.invoices.kind, "rechnung"), eq(schema.invoices.status, "final")));
  const events: AdvanceVatEvent[] = [];
  const balanceEvents: AdvanceBalanceEvent[] = [];
  const lieferungen: Schlusslieferung[] = [];
  function melde(invoice: Invoice, leistungen: AdvanceVatEvent[]) {
    if (original.igAdvanceOnDelivery) {
      // Jede Schlussrechnung hat ihren eigenen Meldetag und ihr eigenes Storno. Wird die Lieferung vorab abgesagt,
      // dürfen deren Ereignisse auch eine zwischenzeitlich neu abgerechnete Lieferung nicht verschieben.
      lieferungen.push({ beleg: { id: invoice.id, number: invoice.number, buyer: invoice.buyer }, leistungen });
    } else events.push(...leistungen);
  }
  for (const { invoice } of finals) {
    if (transition && !invoice.replacesInvoiceId) balanceEvents.push({ date: invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate, performance: 1 });
    if (original.advanceAccounting === "deferred" || invoice.advanceAccounting === "deferred") {
      // Ein Ersatz dokumentiert denselben Leistungsstand, nicht eine zweite Ausführung.
      if (invoice.replacesInvoiceId) continue;
      const date = invoice.serviceTo ?? invoice.serviceFrom ?? invoice.issueDate;
      // Die neue Schlussleistung besteht auch für abgezogene Altanzahlungen fort (§ 13 UStG); nur neue Originale
      // benötigen die Nettoabgrenzung. Alte Erlöse und Siegel bleiben erhalten. Entscheidung in #750:
      // https://github.com/Speicherstadt/haben/issues/750#issuecomment-6837873675
      // Steuerzeitpunkt: https://www.gesetze-im-internet.de/ustg_1980/__13.html
      if (original.advanceAccounting === "deferred") {
        const erloesPositionen = bilanz ? await schlussAbschlagKostenstellen(q, invoice, original) : undefined;
        balanceEvents.push({ date, performance: 1, erloesPositionen });
      }
      if (!advanceUsesPayments(original.taxTreatment) || (await taxes.companyMode(invoice)) === "soll") {
        melde(invoice, [{ date: advanceUsesPayments(original.taxTreatment) ? date : await taxes.date(invoice), performance: 1 }]);
      }
      continue;
    }
    if (!original.igAdvanceOnDelivery && (await taxes.companyMode(invoice)) !== "soll") continue;
    const beginn = { date: await taxes.date(invoice), performance: 1 as const };
    const cancellations = await q
      .select()
      .from(schema.invoices)
      .where(and(eq(schema.invoices.correctsId, invoice.id), eq(schema.invoices.kind, "storno"), eq(schema.invoices.status, "final")));
    const leistungen = [beginn, ...cancellations.map((c) => ({ date: c.issueDate, performance: -1 as const }))];
    melde(invoice, leistungen);
  }
  return { vat: events, balance: balanceEvents, lieferungen };
}

export interface ManagedAdvancePlan {
  original: Invoice;
  /**
   * „advance“: neue Anzahlung oder Vorauszahlung, deren Steuer allein dieser Plan bucht. „refund“: Rechnung mit
   * normalen Soll-Buchungen; der Plan ergänzt nur die bis zur Rückzahlung gehaltene Steuer gekennzeichneter Korrekturen.
   */
  kind: "advance" | "refund";
  /** Belege, deren normale Zahlungs- und Rechnungszeilen der Plan ersetzt; bei „refund“ keine */
  invoiceIds: Set<string>;
  changes: (AdvanceVatChange & { lieferbeleg?: Schlusslieferung["beleg"] })[];
  /** Sonderumsätze: normale Ausbuchungsbasis abziehen, damit deren Neutralisierung nicht doppelt gemeldet wird. */
  postingChanges: AdvanceVatChange[];
  balanceChanges: AdvanceBalanceChange[];
  /** Bilanzierung mit Leistungsdatum: Erlöse und „Umsatzsteuer nicht fällig“ stehen nur in der Abgrenzung (grenztErloeseAb) */
  abgegrenzt?: boolean;
  /** Die Leistung zählt, auch vordatiert; ein Storno vor der Leistung hebt das auf (planPerformance) */
  mitLeistung?: boolean;
  /** Bei Alt-EÜR-Ketten nur Differenzen ab diesem Jahr buchen; frühere Werte stecken in der geprüften Eröffnung. */
  transitionYear?: number;
  /** Erster Tag des Wirtschaftsjahres `transitionYear` */
  transitionStart?: string;
  /** Fehlt bei einem Beleg aus den alten Büchern: Er hat keinen Plan */
  kette?: Kette;
}

/**
 * Korrektur aus den alten Büchern, die in keinen Plan der Rückgewähr gehört: eine aus dem Altprogramm übernommene Gutschrift
 * an einen Kunden (#472), mit oder ohne Rechnung in Haben, oder ein Storno bzw. eine Korrektur aus dem Fremdsystem zu einer
 * Rechnung vor dem Start in Haben (#2911, ohne Original). Bei Soll hat das Altprogramm die Minderung einer Gutschrift schon
 * gemeldet; sonst bucht die Rückzahlung die Steuer (istZahlungsanteil, korrekturVorStart in invoice-tax.ts).
 */
export const ausAltenBuechern = (invoice: Pick<Invoice, "kind" | "lexofficeVoucherId" | "correctsId">) =>
  invoice.kind !== "rechnung" && (invoice.lexofficeVoucherId !== null || invoice.correctsId === null);

/**
 * Rechnung mit normalen Buchungen, auch ein Teilleistungs-Abschlag: Erstattungsregel nur als Ergänzung
 * (ManagedAdvancePlan, „refund“). Anzahlungen versteuert ihr eigener Plan.
 */
export const refundOnly = (original: Pick<Invoice, "advanceType" | "advanceAccounting" | "variant">) =>
  original.advanceType !== "anzahlung" && (original.advanceAccounting === null || original.variant === "schluss");

/**
 * Bis zur Rückzahlung gehaltener Teil der Minderungen (advanceVatSchedule, „held“). Eine Korrektur zu einer Rechnung vor
 * dem Start (#2911) ist selbst der Anfang ihrer Kette: Die Rechnung ist im alten Programm bezahlt, ihr Betrag hebt sich im
 * Plan auf. Es bleibt die Minderung mit Kennzeichen, die bis zur Rückzahlung hält.
 */
export const heldUntilRefund = (original: Invoice, invoices: Invoice[], totals: Map<string, { taxes: TaxShare[] }>, events: AdvanceBalanceEvent[]) =>
  korrekturVorStart(original)
    ? advanceVatSchedule([], [...events, { date: original.issueDate, correction: totals.get(original.id)!.taxes, untilRefund: true }], "held")
    : advanceVatSchedule(totals.get(original.id)!.taxes, [...events, ...correctionEvents(original, invoices, totals)], "held");

// Sonderumsätze verwenden denselben Plan, aber keine Zahlungsereignisse (§ 18b UStG).
const sonderumsatzNachLeistung = (original: Invoice) =>
  original.igAdvanceOnDelivery ||
  (original.advanceAccounting === "deferred" && ["reverse_charge", "ig_lieferung", "drittland"].includes(original.taxTreatment));

/** ZM: Die gesamte Lieferung zählt zur USt-IdNr. des Erwerbers bei Ausführung (§ 18a Abs. 7 Satz 1 Nr. 1 UStG),
 * auch wenn sich die USt-IdNr. seit der Anforderung geändert hat. https://www.gesetze-im-internet.de/ustg_1980/__18a.html */
function sonderumsatzAenderungen(total: TaxShare[], events: AdvanceVatEvent[], performance: Awaited<ReturnType<typeof performanceEvents>>) {
  const minderungen = events.filter((event) => !event.paid);
  if (!performance.lieferungen.length) return advanceVatSchedule(total, [...minderungen, ...performance.vat]);
  return performance.lieferungen.flatMap(({ beleg, leistungen }) =>
    advanceVatSchedule(total, [...minderungen, ...leistungen]).map((change) => ({ ...change, lieferbeleg: beleg })),
  );
}

/** Leistungsdatum und Papierstorno gelten im bisherigen Rechnungsverfahren unverändert. */
async function planPerformance(
  original: Invoice,
  invoices: Invoice[],
  corrections: Invoice[],
  q: Db | Tx,
  taxes: ReturnType<typeof invoiceTaxReader>,
  transition: boolean,
  bilanz: boolean,
) {
  const normal = original.variant === null && original.advanceAccounting === "deferred";
  const originalAndReplacements = new Set(invoices.filter((invoice) => invoice.kind === "rechnung").map((invoice) => invoice.id));
  const cancellation = normal
    ? corrections.find((invoice) => invoice.kind === "storno" && invoice.correctsId && originalAndReplacements.has(invoice.correctsId))
    : undefined;
  // Ein Storno vor der Leistung hebt auch die bereits vordatierte Realisierung durch neue Gegenbuchungen auf.
  // Nach Leistung bleiben echte Entgeltkorrekturen datiert; erhaltene Zahlungen bleiben bis zur Rückzahlung besteuert
  // (advanceVatSchedule). Die Papier-Schlusskette aus #750 behält ihren eigenen bestätigten Ablauf.
  const performed =
    original.status === "final" && original.serviceDate && (!cancellation || cancellation.issueDate > original.serviceDate)
      ? [{ date: original.serviceDate, performance: 1 as const }]
      : [];
  return normal
    ? {
        vat:
          (await taxes.companyMode(original)) === "soll"
            ? [...performed, ...(performed.length && cancellation ? [{ date: cancellation.issueDate, performance: -1 as const }] : [])]
            : [],
        balance: performed,
        lieferungen: [],
      }
    : await performanceEvents(original, q, taxes, transition, bilanz);
}

/** Der Tag der letzten Leistung, wenn sie nicht storniert ist */
function ausgefuehrtAm(leistungen: readonly AdvanceVatEvent[]): string | null {
  if (leistungen.reduce((n, { performance = 0 }) => n + performance, 0) <= 0) return null;
  return leistungen
    .map(({ date }) => date)
    .toSorted()
    .at(-1)!;
}

async function refundPlan(
  { original, korrekturen, totals, ...belege }: Omit<Kette, "ausgefuehrtAm" | "gehalten">,
  events: AdvanceBalanceEvent[],
  taxes: ReturnType<typeof invoiceTaxReader>,
): Promise<ManagedAdvancePlan> {
  // Nur Soll braucht die Ergänzung: Bei Ist bucht schon die Rückzahlung die Steuer zurück (§ 13 Abs. 1 Nr. 1 b UStG).
  // Papierstornos einer Schlusskette (#750) buchen nichts und mindern deshalb auch nichts.
  const posted: Invoice[] = [];
  for (const invoice of korrekturen) if (await taxes.invoicePostingAllowed(invoice)) posted.push(invoice);
  const held =
    original.status === "final" && advanceUsesPayments(original.taxTreatment) && (await taxes.companyMode(original)) === "soll"
      ? heldUntilRefund(original, posted, totals, events)
      : [];
  return {
    original,
    kind: "refund",
    invoiceIds: new Set(),
    changes: held,
    postingChanges: held,
    balanceChanges: [],
    kette: { ...belege, original, korrekturen: posted, totals, ausgefuehrtAm: null, gehalten: held },
  };
}

/**
 * Gegenprobe aus den Nebenbüchern, ausdrücklich ohne Journalzeilen zu lesen. Nur auf welchen Kostenstellen ein Beleg mit
 * Gesamtrabatt steht, sagt seine Buchung (kettenErloese).
 */
export async function loadAdvanceVatPlan(
  reference: Pick<Invoice, "id">,
  q: Db | Tx = db,
  taxes = invoiceTaxReader(q),
  previewYear?: number,
  neu?: NeuerBeleg,
): Promise<ManagedAdvancePlan> {
  // Die Festschreibung kann den Verfahrensmarker gerade erst gesetzt haben; der Vorher-Lader hält noch den Entwurf.
  const [original] = neu?.invoice.id === reference.id ? [neu.invoice] : await q.select().from(schema.invoices).where(eq(schema.invoices.id, reference.id));
  if (!original) throw new UserError("Die ursprüngliche Anzahlungsrechnung fehlt.");
  if (ausAltenBuechern(original)) return { original, kind: "refund", invoiceIds: new Set(), changes: [], postingChanges: [], balanceChanges: [] };
  const { invoices, totals } = await kette(original.id, q, neu);
  const replaced = new Set(invoices.flatMap((invoice) => (invoice.variant === null && invoice.replacesInvoiceId ? [invoice.replacesInvoiceId] : [])));
  const corrections = invoices.filter((invoice) => !(invoice.kind === "storno" && invoice.correctsId && replaced.has(invoice.correctsId)));
  const events = await paymentEvents(invoices, q);
  const total = totals.get(original.id)!.taxes;
  const korrekturen = corrections.filter((invoice) => invoice.kind !== "rechnung" && !ausAltenBuechern(invoice));
  const belege = { original, invoices, totals, korrekturen, neu };
  if (refundOnly(original)) return refundPlan(belege, events, taxes);
  const { company, transitionYear, transitionStart } = await bilanzWechsel(q, previewYear);
  const transition =
    !!transitionYear &&
    isEinzelunternehmen(company!.rechtsform) &&
    original.advanceType === "anzahlung" &&
    original.advanceAccounting === null &&
    original.issueDate < transitionStart;
  const bilanz = original.advanceAccounting === "deferred" && gewinnermittlungAmTag(company!, original.issueDate) === "bilanz";
  const abgegrenzt = grenztErloeseAb(original, company!);
  const performance = await planPerformance(original, invoices, corrections, q, taxes, transition, bilanz);
  const erloese = abgegrenzt ? await kettenErloese(q, original.id, invoices, totals, neu) : undefined;
  for (const { invoiceId, ...event } of correctionEvents(original, corrections, totals)) {
    events.push({ ...event, erloesPositionen: erloese?.get(invoiceId) });
  }
  const special = sonderumsatzNachLeistung(original);
  const changes = advanceUsesPayments(original.taxTreatment)
    ? advanceVatSchedule(total, [...events, ...performance.vat])
    : special
      ? sonderumsatzAenderungen(total, events, performance)
      : [];
  const normalWriteOffs = events.flatMap((event) =>
    event.writtenOff?.length ? [{ date: event.date, shares: event.writtenOff.map((share) => ({ ...share, base: -share.base, tax: -share.tax })) }] : [],
  );
  const abgrenzung = (erloesPositionen?: Parameters<typeof advanceBalancePlan>[5]) =>
    advanceBalancePlan(
      total,
      [...events, ...performance.balance],
      company!.kontenrahmen,
      original.taxTreatment,
      original.taxDetails?.assetDisposal ?? false,
      erloesPositionen,
    );
  return {
    original,
    kind: "advance",
    abgegrenzt,
    mitLeistung: performance.balance.length > 0,
    invoiceIds: new Set(invoices.map((i) => i.id)),
    kette: {
      ...belege,
      ausgefuehrtAm: ausgefuehrtAm(performance.vat),
      gehalten: advanceVatSchedule(total, [...events, ...performance.vat], "held"),
    },
    changes,
    postingChanges: special ? advanceVatDifference(normalWriteOffs, changes) : changes,
    ...(transition ? { transitionYear: transitionYear!, transitionStart } : {}),
    balanceChanges: transition
      ? (await legacyAdvanceBalancePlan(q, original, invoices, totals, company!.kontenrahmen, abgrenzung())).filter(
          (change) => previewYear !== undefined || change.date >= transitionStart,
        )
      : bilanz
        ? abgrenzung(erloese?.get(original.id))
        : [],
  };
}

/** Neue Anzahlungen und gekennzeichnete Korrekturketten: Bestandsbelege laufen unverändert durch ihre bisherigen Nebenbücher. */
export async function advanceVatPlans(q: Db | Tx, year: number, taxes = invoiceTaxReader(q)): Promise<ManagedAdvancePlan[]> {
  // Umsatzsteuer: Kalenderjahr (§ 16 Abs. 1 UStG)
  const start = kalenderjahrZeitraum(year).von;
  const end = kalenderjahrZeitraum(year + 1).von;
  // Vorjahresanzahlungen zählen, wenn im Zieljahr Zahlung, Verrechnung, Korrektur oder Schlussleistung anfällt. Nicht die komplette
  // Historie je Quartal ausrechnen: Nur Kandidaten-IDs ermitteln, dann deren zusammenhängenden Plan laden.
  // Rechnungen mit normalen Buchungen nur, wenn ein Storno oder eine Korrektur das Kennzeichen „rueckgewaehr“ trägt.
  const candidates = await q.execute<{ id: string }>(sql`with recursive up(id, parent) as (
    select id, corrects_id from invoices where reduction_rule is not null and status = 'final' and lexoffice_voucher_id is null
    union select i.id, coalesce(i.corrects_id, case when i.variant is null then i.replaces_invoice_id end) from up join invoices i on i.id = up.parent
  ), family(root_id, id) as (
    select id, id from invoices where status = 'final' and (
      (advance_type = 'anzahlung' and (tax_treatment in ('regulaer', 'steuerfrei', 'ausfuhr', 'steuerfrei_vorsteuer')
        or ig_advance_on_delivery or (advance_accounting = 'deferred' and tax_treatment in ('reverse_charge', 'ig_lieferung', 'drittland'))))
      or (variant is null and corrects_id is null and replaces_invoice_id is null and advance_accounting = 'deferred')
      or (id in (select id from up where parent is null) and advance_type is distinct from 'anzahlung'
        and (advance_accounting is null or variant = 'schluss') and tax_treatment in ('regulaer', 'steuerfrei', 'ausfuhr', 'steuerfrei_vorsteuer'))
    )
    union all select f.root_id, i.id from family f join invoices i on i.corrects_id = f.id or (i.variant is null and i.replaces_invoice_id = f.id)
      where i.status = 'final'
  ), relevant as (
    select f.root_id from family f join invoices i on i.id = f.id
      where (i.issue_date >= ${start} and i.issue_date < ${end}) or (i.service_date >= ${start} and i.service_date < ${end})
    union select f.root_id from family f join allocations a on a.invoice_id = f.id
      join bank_transactions b on b.id = a.transaction_id
      where coalesce(a.date, b.booking_date) >= ${start} and coalesce(a.date, b.booking_date) < ${end}
    union select f.root_id from family f join cash_entries c on c.invoice_id = f.id where c.date >= ${start} and c.date < ${end}
    union select f.root_id from family f join write_offs w on w.invoice_id = f.id where w.date >= ${start} and w.date < ${end}
    union select f.root_id from family f join invoice_settlements s on s.invoice_id = f.id where s.date >= ${start} and s.date < ${end}
    union select f.root_id from family f join invoice_lines l on l.deduction_of = f.id
      join invoices i on i.id = l.invoice_id and i.status = 'final'
      left join invoices c on c.corrects_id = i.id and c.kind = 'storno' and c.status = 'final'
      where (coalesce(i.service_to, i.service_from, i.issue_date) >= ${start} and coalesce(i.service_to, i.service_from, i.issue_date) < ${end})
        or (i.issue_date >= ${start} and i.issue_date < ${end})
        or (i.ig_delivery_report_date >= ${start} and i.ig_delivery_report_date < ${end})
        or (c.issue_date >= ${start} and c.issue_date < ${end})
  ) select distinct root_id as id from relevant`);
  if (!candidates.length) return [];
  const originals = await q
    .select()
    .from(schema.invoices)
    .where(
      inArray(
        schema.invoices.id,
        [...candidates].map((c) => c.id),
      ),
    );
  return Promise.all(originals.map((invoice) => loadAdvanceVatPlan(invoice, q, taxes)));
}
