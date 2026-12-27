import { isZmJahr, normalizeUstId, type Cents, type TaxTreatment, type VatPeriod, type ZmArt } from "@haben/core";
import { inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { computeVatFigures, vatFiguresContext, type RevenueSource } from "./vat-figures.ts";

/** Ein Umsatz der Meldung mit seiner Rechnung, zum Nachvollziehen in der Oberfläche */
export interface ZmQuelle {
  invoiceId: string;
  number: string;
  customer: string;
  date: string;
  type: "invoice" | "ausbuchung";
  ustId: string;
  /** S für Reverse Charge, L für innergemeinschaftliche Lieferungen */
  art: ZmArt;
  base: Cents;
}

/** Steuerfall der Rechnung → Umsatzart der Meldung */
const ZM_ARTEN: Partial<Record<TaxTreatment, ZmArt>> = { reverse_charge: "S", ig_lieferung: "L" };

/** Ein Quartal oder die vier des Kalenderjahres; die Kennzahlen rechnen je Zeitraum einer Voranmeldung */
export const quartaleVon = (period: VatPeriod): VatPeriod[] => (isZmJahr(period) ? [41, 42, 43, 44].map((month) => ({ year: period.year, month })) : [period]);

/** Alle Umsätze eines Meldezeitraums aus den Nebenbüchern, auch die ohne Meldezeile */
async function umsaetze(period: VatPeriod, q: Db | Tx, context = vatFiguresContext(q)): Promise<RevenueSource[]> {
  const revenue: RevenueSource[] = [];
  for (const quartal of quartaleVon(period)) revenue.push(...(await computeVatFigures(quartal, q, context)).revenue);
  return revenue;
}

/** Gehört der Umsatz in die Zusammenfassende Meldung? */
export const istZmUmsatz = (r: RevenueSource): r is RevenueSource & { type: "invoice" | "ausbuchung" } =>
  r.treatment in ZM_ARTEN && (r.type === "invoice" || r.type === "ausbuchung");

/** Umsätze eines Meldezeitraums; das Kalenderjahr sind seine vier Quartale, damit beides dieselben Umsätze meldet */
export async function zmQuellen(period: VatPeriod, q: Db | Tx, context = vatFiguresContext(q)): Promise<ZmQuelle[]> {
  const revenue = (await umsaetze(period, q, context)).filter(istZmUmsatz);
  const ids = [...new Set(revenue.map((r) => r.invoiceId))];
  const buyers = ids.length
    ? await q.select({ id: schema.invoices.id, buyer: schema.invoices.buyer }).from(schema.invoices).where(inArray(schema.invoices.id, ids))
    : [];
  const ustIdOf = new Map(buyers.map((b) => [b.id, normalizeUstId(b.buyer?.ustId ?? "")]));
  return revenue.map((r) => ({
    invoiceId: r.invoiceId,
    number: r.number,
    customer: r.customer,
    date: r.date,
    type: r.type,
    ustId: ustIdOf.get(r.invoiceId) ?? "",
    art: ZM_ARTEN[r.treatment]!,
    base: r.base,
  }));
}
