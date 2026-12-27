// KOST1 der Folgebuchungen auf eine Rechnung mit Leistungsdatum bei Bilanzierung (#4242), der Ausbuchungen zu 0 % auch bei EÜR (#4280)

import {
  type BasisPoints,
  folgeKost1,
  gewinnermittlungAmTag,
  type Kost1Betrag,
  type Kost1JeSatz,
  kost1AlsGewichte,
  kost1Anteile,
  kost1Negiert,
  kost1Summe,
  kost1Teile,
  kost1WieRest,
  type TaxShare,
} from "@haben/core";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type Kette, kette } from "./advance-vat-kette.ts";
import { invoiceTaxReader } from "./invoice-tax.ts";
import { gebuchteUmbuchungen } from "./kost1-gebucht.ts";
import { kettenErloese } from "./rechnungs-kostenstellen.ts";

type Original = Partial<Pick<typeof schema.invoices.$inferSelect, "variant" | "advanceAccounting">> & { issueDate: string };

/**
 * Ob die Kette ihre Erlöse abgrenzt (advanceBalancePlan). Dann bucht keiner ihrer Belege selbst: Die Erlöse stehen ohne
 * Steuerschlüssel in der Abgrenzung am Original, „Umsatzsteuer nicht fällig“ ohne KOST1 (nichtFaelligOhneKost1).
 */
export const grenztErloeseAb = (original: Original, company: Parameters<typeof gewinnermittlungAmTag>[0]) =>
  original.variant === null && original.advanceAccounting === "deferred" && gewinnermittlungAmTag(company, original.issueDate) === "bilanz";

/** Das Original der Kette, wenn sie ihre Erlöse abgrenzt; keins für einen Beleg, den es noch nicht gibt (Buchungsvorschau, #3743) */
export async function abgrenzendesOriginal(q: Db | Tx, invoiceId: string): Promise<string | undefined> {
  const reader = invoiceTaxReader(q);
  const beleg = await reader.snapshotById(invoiceId);
  const original = beleg && (await reader.original(beleg));
  return original && grenztErloeseAb(original, await loadCompany(q)) ? original.id : undefined;
}

/** Die Erlöse des Belegs je Satz und KOST1, wie die Abgrenzung sie trägt; leer, wenn seine Kette keine hat */
export async function abgegrenzteErloese(q: Db | Tx, invoiceId: string): Promise<Map<BasisPoints, Kost1Betrag[]>> {
  const originalId = await abgrenzendesOriginal(q, invoiceId);
  if (!originalId) return new Map();
  const { invoices, totals } = await kette(originalId, q, undefined);
  const positionen =
    (await kettenErloese(q, originalId, invoices, totals)).get(invoiceId) ??
    totals.get(invoiceId)!.taxes.map(({ rate, base }) => ({ taxRate: rate, net: base, kost1: null }));
  const erloese = new Map<BasisPoints, Kost1Betrag[]>();
  for (const { taxRate, net, kost1 } of positionen) erloese.set(taxRate, [...(erloese.get(taxRate) ?? []), { kost1: kost1 ?? null, betrag: net }]);
  return erloese;
}

/**
 * Die Belege als Gewichte, ohne ihre Teile zusammenzuzählen: Nimmt eine Korrektur den Umsatz einer KOST1 oder den ohne KOST1 ganz
 * zurück, gleicht die nächste Ausbuchung noch aus, was eine frühere dort gemindert hat (folgeKost1).
 */
const alsGewichte = (belege: readonly Kost1JeSatz[]) =>
  kost1AlsGewichte(new Map(belege.flatMap((b) => [...b.keys()]).map((rate) => [rate, belege.flatMap((b) => b.get(rate) ?? [])])));

/**
 * Skonto und Forderungsausfall je KOST1. Ihre Buchung nennt sie hier und zu 0 % nicht, darum gerechnet wie ausbuchungKost1 bei
 * EÜR: jede Ausbuchung nach den Erlösen, die ihr die Korrekturen bis dahin lassen, zusammen mit den früheren. `belege`: Erlöse und
 * Steuer von Rechnung und Korrekturen, in der Reihenfolge der Kette. `danach`: eine Ausbuchung, die derselbe Schritt erst noch
 * bucht (#4180). Eine auf der Korrektur selbst teilt nur nach deren Erlösen. `raeumt`: Eine über den ganzen Rest trägt je KOST1,
 * was die Umbuchungen bis dahin offen lassen (ganzerRest).
 */
export async function abgegrenzteAusbuchungen(
  q: Db | Tx,
  { original, korrekturen, invoices }: Kette,
  belege: readonly Kost1JeSatz[],
  { danach = [], raeumt = false }: { danach?: readonly TaxShare[]; raeumt?: boolean } = {},
): Promise<Kost1JeSatz> {
  const w = schema.writeOffs;
  const aufhebung = alias(w, "aufhebung");
  const ausbuchungen = await q
    .select({ id: w.id, invoiceId: w.invoiceId, taxShares: w.taxShares, createdAt: w.createdAt })
    .from(w)
    .leftJoin(aufhebung, eq(aufhebung.reversesId, w.id))
    .where(
      and(
        inArray(
          w.invoiceId,
          invoices.map((i) => i.id),
        ),
        ne(w.kind, "kursdifferenz"),
        isNull(w.reversesId),
        isNull(aufhebung.id),
      ),
    )
    .orderBy(asc(w.createdAt), asc(w.id));
  const gebuchte = ausbuchungen.map(({ id, invoiceId, taxShares, createdAt }) => {
    const korrektur = korrekturen.findIndex((k) => k.id === invoiceId) + 1;
    return {
      id,
      shares: taxShares ?? [],
      bisDahin: belege.filter((_, i) => i === 0 || (korrekturen[i - 1]!.lockedAt ?? createdAt) < createdAt),
      eigene: korrektur > 0 ? [belege[korrektur]!] : undefined,
    };
  });
  const gemindert: Kost1JeSatz[] = [];
  const aufKorrekturen: Kost1JeSatz[] = [];
  for (const { id, shares, bisDahin, eigene } of [...gebuchte, { id: undefined, shares: danach, bisDahin: belege, eigene: undefined }]) {
    const { entgelt, steuer } = alsGewichte(eigene ?? bisDahin);
    const gebucht = kost1Summe(...(eigene ? [] : gemindert));
    const anteil = folgeKost1(entgelt, kost1Anteile(gebucht), shares, { steuerGewichte: steuer, gebucht });
    const erledigt = raeumt && id ? kost1Summe(...gemindert, ...aufKorrekturen, await gebuchteUmbuchungen(q, [original.id], id)) : undefined;
    const ganz = erledigt && kost1WieRest(shares, kost1Summe(...bisDahin, kost1Negiert(erledigt)!), entgelt);
    const teile = new Map([...anteil, ...(ganz ?? [])]);
    (eigene ? aufKorrekturen : gemindert).push(new Map(shares.map((share) => [share.rate, kost1Teile(teile, share)])));
  }
  return kost1Summe(...gemindert, ...aufKorrekturen);
}
