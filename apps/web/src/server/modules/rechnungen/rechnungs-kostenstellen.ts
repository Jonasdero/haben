import { foreignToEuro, type Erloeswaehrung, type InvoiceRevenuePosition, type InvoiceTotals } from "@haben/core";
import { asc, eq, inArray } from "drizzle-orm";
import { istAnzahlung } from "../../../lib/marken-kostenstellen.ts";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { prepareCostCenterCodes, type CostCenterAssignment } from "../kostenstellen/index.ts";
import type { DraftInput, LineInput } from "./draft-schema.ts";
import { erloesKennung, erloesPositionen, fruehereVerteilung, gebuchteErloese, stornoWieGebucht } from "./erloese-wie-gebucht.ts";
import {
  belegpositionen,
  belegrabatt,
  kostenstellenErloesPositionen,
  mitKostenstellen,
  traegtKostenstelle,
  type Belegpositionen,
} from "./erloes-positionen.ts";
import { InvoiceError } from "./invoice-error.ts";
import { invoiceDocumentTotals, invoiceTotalsById } from "./invoice-taxes.ts";
import type { CorrectionRecalculation } from "./korrektur-neuberechnung.ts";
import type { Invoice, InvoiceLine } from "./invoices.ts";
import { folgebelegErloese, schlussVerteilung } from "./schluss-verteilung.ts";

const zeilen = schema.invoiceLines;

export async function kostenstellenFuerBuchung(
  tx: Tx,
  invoice: Invoice,
  lines: readonly InvoiceLine[],
  totals: InvoiceTotals,
  replacement: Invoice | null | undefined,
  corrects: Invoice | undefined,
  recalculated: CorrectionRecalculation | null,
) {
  const rabatt = belegrabatt(invoice, lines);
  const eingegeben = await mitKostenstellen(tx, lines, rabatt, recalculated?.lineNets);
  const waehrung =
    invoice.currency !== "EUR" && invoice.exchangeRate
      ? { kurs: invoice.exchangeRate, original: (recalculated?.documentTotals ?? (await invoiceDocumentTotals(invoice.id, tx))).taxes }
      : undefined;
  const folgebeleg = await folgebelegErloese(tx, invoice, { positionen: eingegeben, lines, taxes: totals.taxes, waehrung });
  if (folgebeleg) return { positionen: folgebeleg.erloese, waehrung };
  const positionen = traegtKostenstelle(eingegeben) ? eingegeben : undefined;
  const [ersetzt] = replacement
    ? [replacement]
    : invoice.variant === "schluss" && invoice.replacesInvoiceId
      ? await tx.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.replacesInvoiceId))
      : [];
  if (ersetzt) await pruefeErsatzKostenstellen(tx, ersetzt, positionen, totals, waehrung);
  if (invoice.variant === "schluss") {
    const rest = (await schlussVerteilung(tx, invoice)).verteilung.get(null)!;
    return { positionen: traegtKostenstelle(rest) ? rest : undefined, waehrung };
  }
  if (!positionen || invoice.kind !== "storno" || !corrects || !rabatt) return { positionen, waehrung };
  const frueher = fruehereVerteilung(positionen);
  return { positionen: await stornoWieGebucht(tx, corrects.id, { heute: positionen, frueher }, totals.taxes, waehrung), waehrung };
}

/**
 * Kostenstellenanteile einer abgezogenen Anzahlung aus ihrer Schlussrechnung, immer in EUR für die Bilanzauflösung.
 * Bei Fremdwährung wird erst in der Belegwährung aufgeteilt (ohne die Kursdifferenz als Rabatt zu verzerren) und
 * danach mit dem Kurs der Anzahlung umgerechnet.
 *
 * Zusammen ergeben die Anteile den ursprünglichen Betrag der Anzahlung, denn ihre Korrekturen zieht der Plan selbst ab,
 * ohne Kostenstelle (advanceBalancePlan). Was die Schlussrechnung ihretwegen weniger abzieht, steht deshalb ohne
 * Kostenstelle dabei (#3861).
 */
export async function schlussAbschlagKostenstellen(q: Db | Tx, schlussrechnung: Invoice, abschlag: Invoice): Promise<InvoiceRevenuePosition[] | undefined> {
  const { verteilung, abzuege, waehrung } = await schlussVerteilung(q, schlussrechnung);
  const anteile = verteilung.get(abschlag.id) ?? [];
  if (!traegtKostenstelle([...verteilung.values()].flat())) return;
  const abzug = abzuege.get(abschlag.id) ?? [];
  const kurs = waehrung && (abschlag.exchangeRate ?? waehrung.kurs);
  const abzugEur = kurs ? abzug.map((t) => ({ ...t, base: foreignToEuro(t.base, kurs) })) : abzug;
  const berichtigt = new Map((await invoiceTotalsById([abschlag.id], q)).get(abschlag.id)!.taxes.map((t) => [t.rate, t.base]));
  for (const { rate, base } of abzugEur) berichtigt.set(rate, (berichtigt.get(rate) ?? 0) - base);
  return [
    ...(kurs ? erloesPositionen(anteile, abzugEur, { kurs, original: abzug }) : anteile),
    ...[...berichtigt].flatMap(([taxRate, net]) => (net === 0 ? [] : [{ taxRate, net }])),
  ];
}

/** `neu`: Positionen eines Belegs, der noch nicht gespeichert ist (Buchungsvorschau, #3743) */
export async function rechnungskostenstellenAusBestand(
  q: Db | Tx,
  rechnung: Invoice,
  summen: InvoiceTotals,
  neu?: InvoiceLine[],
): Promise<Belegpositionen | undefined> {
  const daten = await belegpositionen(q, rechnung, summen.taxes, neu);
  const folgebeleg = await folgebelegErloese(q, rechnung, daten);
  const positionen = folgebeleg ? folgebeleg.erloese : daten.positionen;
  return positionen && traegtKostenstelle(positionen) ? { ...daten, positionen } : undefined;
}

export async function nettoErloesPositionen(
  q: Db | Tx,
  rechnung: Invoice,
  summen: InvoiceTotals,
  neu?: InvoiceLine[],
  verteilung = (positionen: InvoiceRevenuePosition[]) => positionen,
): Promise<InvoiceRevenuePosition[] | undefined> {
  const daten = await rechnungskostenstellenAusBestand(q, rechnung, summen, neu);
  return daten && erloesPositionen(verteilung(daten.positionen), summen.taxes, daten.waehrung);
}

/**
 * Erlöse je Kostenstelle für jeden Beleg einer Kette mit eigener Erlösabgrenzung (advance-vat-plan.ts), wie sie gebucht
 * sind: Ihr Plan bucht nur die Differenz zum bisherigen Stand. Alle Buchungen der Kette hängen am Original; jede trägt
 * die Erlöse genau eines Belegs. `neu`: der noch nicht gespeicherte Beleg der Buchungsvorschau.
 */
export async function kettenErloese(
  q: Db | Tx,
  originalId: string,
  belege: readonly Invoice[],
  totals: ReadonlyMap<string, InvoiceTotals>,
  neu?: { invoice: Invoice; lines: InvoiceLine[] },
): Promise<Map<string, InvoiceRevenuePosition[]>> {
  const ergebnis = new Map<string, InvoiceRevenuePosition[]>();
  const abweichend = new Map<string, InvoiceRevenuePosition[]>();
  for (const beleg of belege) {
    const summen = totals.get(beleg.id)!;
    const lines = neu?.invoice.id === beleg.id ? neu.lines : undefined;
    const heute = await nettoErloesPositionen(q, beleg, summen, lines);
    if (!heute) continue;
    ergebnis.set(beleg.id, heute);
    if (beleg.discountPercent === null && beleg.discountAmount === null) continue;
    const frueher = (await nettoErloesPositionen(q, beleg, summen, lines, fruehereVerteilung))!;
    if (erloesKennung(heute) !== erloesKennung(frueher)) abweichend.set(beleg.id, frueher);
  }
  if (!abweichend.size) return ergebnis;
  const buchungen = await gebuchteErloese(q, originalId);
  /**
   * Jede Buchung gehört zu einem Beleg. Auch wer nur eine Verteilung kennt, nimmt seine heraus: Sonst gälte sie als
   * frühere Buchung einer späteren Korrektur, deren Beträge ihr zufällig gleichen.
   */
  const istWieFrueherGebucht = (heute: InvoiceRevenuePosition[], frueher: InvoiceRevenuePosition[] | undefined) => {
    const [heutige, fruehere] = [heute, frueher].map((erloese) => erloese && erloesKennung(erloese));
    const i = buchungen.findIndex((buchung) => buchung === heutige || buchung === fruehere);
    return i !== -1 && buchungen.splice(i, 1)[0] === fruehere;
  };
  const wieFrueher = new Set<string>();
  for (const { id, kind, correctsId } of belege.toSorted((a, b) => Number(a.lockedAt ?? Infinity) - Number(b.lockedAt ?? Infinity))) {
    const heute = ergebnis.get(id);
    const frueher = abweichend.get(id);
    if (!heute || !(kind === "storno" ? wieFrueher.has(correctsId!) : istWieFrueherGebucht(heute, frueher)) || !frueher) continue;
    wieFrueher.add(id);
    ergebnis.set(id, frueher);
  }
  return ergebnis;
}

/** Die Buchung eines reinen Belegaustauschs stellt den aufgehobenen Erlös wieder her. */
export async function pruefeErsatzKostenstellen(
  tx: Tx,
  original: Invoice,
  positionen: readonly InvoiceRevenuePosition[] | undefined,
  summen: InvoiceTotals,
  waehrung?: Erloeswaehrung,
): Promise<void> {
  const alt = await tx.select().from(zeilen).where(eq(zeilen.invoiceId, original.id)).orderBy(asc(zeilen.position));
  const altePositionen = await kostenstellenErloesPositionen(tx, alt, belegrabatt(original, alt));
  if (!altePositionen && !positionen) return;
  const originalSummen = (await invoiceTotalsById([original.id], tx)).get(original.id)!;
  const altWaehrung =
    original.currency !== "EUR" && original.exchangeRate
      ? { kurs: original.exchangeRate, original: (await invoiceDocumentTotals(original.id, tx)).taxes }
      : undefined;
  if (zugeordneteErloese(altePositionen, originalSummen, altWaehrung) !== zugeordneteErloese(positionen, summen, waehrung)) {
    // In einer Ersatzrechnung stehen sie fest; eine neue Schlussrechnung findet die vorige erst beim Festschreiben
    const tun = original.variant === "schluss" ? ` Ordne die Positionen denselben Kostenstellen zu wie in ${original.number}.` : "";
    throw new InvoiceError(`Die Erlöse je Kostenstelle müssen beim Rechnungsaustausch unverändert bleiben.${tun}`);
  }
}

/** Nach heutiger und früherer Verteilung: Das Original kann noch wie früher gebucht sein, und der Ersatz übernimmt seine Buchung. */
function zugeordneteErloese(positionen: readonly InvoiceRevenuePosition[] | undefined, summen: InvoiceTotals, waehrung?: Erloeswaehrung): string {
  const verteilungen = positionen ? [positionen, fruehereVerteilung(positionen)] : [];
  const anteile = verteilungen.flatMap((verteilung, i) =>
    erloesPositionen(verteilung, summen.taxes, waehrung).flatMap(({ taxRate, net, kost1, kost2 }) =>
      kost1 || kost2 ? [JSON.stringify([i, taxRate, kost1 ?? null, kost2 ?? null, net])] : [],
    ),
  );
  return JSON.stringify(anteile.sort());
}

/** Bereits gewählte Kostenstellen bleiben auch nach ihrer Archivierung an der Rechnung oder ihrer Korrektur. */
async function pruefeRechnungskostenstellen(
  tx: Tx,
  positionen: readonly CostCenterAssignment[],
  vorgabe: CostCenterAssignment,
  bisherigeRechnung: string | null,
) {
  const zugeordnet = positionen.filter(({ kost1Id, kost2Id }) => kost1Id || kost2Id);
  if (!zugeordnet.length && !vorgabe.kost1Id && !vorgabe.kost2Id) return;
  const bisher = bisherigeRechnung
    ? await tx.select({ kost1Id: zeilen.kost1Id, kost2Id: zeilen.kost2Id }).from(zeilen).where(eq(zeilen.invoiceId, bisherigeRechnung))
    : [];
  const [alteVorgabe] = bisherigeRechnung
    ? await tx
        .select({ kost1Id: schema.invoices.defaultKost1Id, kost2Id: schema.invoices.defaultKost2Id })
        .from(schema.invoices)
        .where(eq(schema.invoices.id, bisherigeRechnung))
    : [];
  const alteKost1 = new Set(bisher.map(({ kost1Id }) => kost1Id));
  const alteKost2 = new Set(bisher.map(({ kost2Id }) => kost2Id));
  const codes = await prepareCostCenterCodes(tx, [...zugeordnet, vorgabe]);
  codes(vorgabe, { previous: alteVorgabe });
  for (const zeile of zugeordnet) {
    const { kost1Id, kost2Id } = zeile;
    codes(zeile, {
      previous: { kost1Id: alteKost1.has(kost1Id ?? null) ? kost1Id : null, kost2Id: alteKost2.has(kost2Id ?? null) ? kost2Id : null },
    });
  }
}

export async function positionenMitVorgabe(tx: Tx, { lines, defaultKost1Id, defaultKost2Id }: DraftInput): Promise<LineInput[]> {
  if (!defaultKost1Id && !defaultKost2Id) return lines;
  const ids = [defaultKost1Id, defaultKost2Id, ...lines.flatMap(({ kost1Id, kost2Id }) => [kost1Id, kost2Id])].filter((id): id is string => id != null);
  const t = schema.costCenters;
  // Dieselbe Sperrreihenfolge wie bei der folgenden Prüfung schützt die Wahl vor paralleler Archivierung.
  const kostenstellen = await tx.select({ id: t.id, archivedAt: t.archivedAt }).from(t).where(inArray(t.id, ids)).orderBy(asc(t.id)).for("share");
  const aktiv = (vorgabe: string | null | undefined) => (kostenstellen.some(({ id, archivedAt }) => id === vorgabe && !archivedAt) ? vorgabe : null);
  const kost1 = aktiv(defaultKost1Id);
  const kost2 = aktiv(defaultKost2Id);
  return lines.map((line) => ({
    ...line,
    kost1Id: line.kost1Id === undefined ? kost1 : line.kost1Id,
    kost2Id: line.kost2Id === undefined ? kost2 : line.kost2Id,
  }));
}

export async function pruefeKostenstellenDesEntwurfs(tx: Tx, input: DraftInput, lines: LineInput[], bisher: string | null) {
  const vorgabe = { kost1Id: input.defaultKost1Id, kost2Id: input.defaultKost2Id };
  if (istAnzahlung(input) && [...lines, vorgabe].some(({ kost1Id, kost2Id }) => kost1Id || kost2Id)) {
    throw new InvoiceError("Kostenstellen für eine Anzahlung ordnest du den Leistungspositionen der Schlussrechnung zu.");
  }
  await pruefeRechnungskostenstellen(tx, lines, vorgabe, bisher);
}
