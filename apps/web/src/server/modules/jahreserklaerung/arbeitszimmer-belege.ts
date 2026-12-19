import { type Allocation, type AufstellungKostenzeile, einzigeKontierung, flaechenSatz } from "@haben/core";
import { asc, inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { abrechnungPrivatteil } from "../belege/index.ts";

/*
 * Die Belege eines Jahres für die Jahresaufstellung des Arbeitszimmers (#2934, #3369): je Beleg eine Gruppe pro
 * Aufwandszeile des Journals — Satz und Kostenstelle mit Netto, Steuer und Entnahme. Bei einem gewöhnlichen Beleg kommen
 * sie aus seinen Positionen und den Entnahmen darunter. Bei einer Abrechnung über einen Zeitraum (#3005,
 * docs/adr/abrechnung-privatanteil.md) bucht das Journal nicht die Aufstellung der Kosten, sondern den Saldo je
 * Steuersatz; die Gruppen kommen deshalb aus dem Abrechnungsmodell: den Saldo-Beträgen (`document_amounts`) und dem
 * privaten Anteil aus `abrechnungPrivatteil`. So trägt die Aufstellung dieselben Werte wie das Journal.
 */

/** Netto, Steuer und privater Anteil eines Belegs, getrennt nach Steuersatz */
export interface Betraege {
  netto: number;
  steuer: number;
  privat: number;
}

/** Eine Aufwandszeile, wie das Journal sie bildet: Steuersatz (Basispunkte) und Kostenstelle */
export interface Gruppe extends Betraege {
  satz: number;
  kost1: string | null;
  kost2: string | null;
}

export interface Beleg {
  supplierName: string;
  invoiceNumber: string;
  /** Dateiname des Belegs; steht in der Beleg-Spalte, wenn keine Rechnungsnummer hinterlegt ist (#3485) */
  dateiname: string;
  /** Name des Dauerbelegs, aus dem der Beleg stammt; null bei einem gewöhnlichen Beleg (#3485) */
  dauerbelegName: string | null;
  /** Bezeichnung aus der ersten Position mit Text */
  beschreibung: string;
  flaeche: AufstellungKostenzeile["flaeche"];
  /** Eine Gruppe je Aufwandszeile: Satz und Kostenstelle mit Netto, Steuer und Entnahme */
  gruppen: Gruppe[];
  /** Alle Gruppen zusammen: Die Beträge eines Belegs, der in einer einzigen Buchungszeile steht */
  ganz: Betraege;
}

type Splitzeile = Pick<
  typeof schema.documentSplits.$inferSelect,
  "id" | "documentId" | "category" | "description" | "ownAccountId" | "kost1Id" | "kost2Id" | "taxRate" | "net" | "tax" | "parentId" | "allocation"
>;

/** Tausendstel (Fläche wie gespeichert) in Quadratmetern, zwei Nachkommastellen */
const quadratmeter = (milli: number) => Math.round(milli / 10) / 100;

/** Fläche einer Entnahme in Quadratmetern und Hundertsteln Prozent, wie sie am Beleg steht */
function flaecheAus(allocation: unknown): AufstellungKostenzeile["flaeche"] {
  if (!allocation || typeof allocation !== "object") return null;
  const a = allocation as { kind?: string; business?: number; total?: number };
  if (a.kind !== "area" || typeof a.business !== "number" || typeof a.total !== "number" || a.total <= 0) return null;
  return {
    arbeitszimmer: quadratmeter(a.business),
    wohnung: quadratmeter(a.total),
    prozent: flaechenSatz({ business: a.business, total: a.total }).betrieblich,
  };
}

/** Eine Gruppe je Aufwandszeile: Satz und Kostenstelle mit Netto, Steuer und Entnahme ihrer Positionen */
function gruppenAusPositionen(positionen: readonly Splitzeile[], entnahmen: readonly Splitzeile[], kennungen: ReadonlyMap<string, string>): Gruppe[] {
  const gruppen = new Map<string, Gruppe>();
  const gruppe = (satz: number, kost1Id: string | null, kost2Id: string | null): Gruppe => {
    const kost1 = kost1Id === null ? null : (kennungen.get(kost1Id) ?? null);
    const kost2 = kost2Id === null ? null : (kennungen.get(kost2Id) ?? null);
    const key = JSON.stringify([satz, kost1, kost2]);
    const vorhanden = gruppen.get(key);
    if (vorhanden) return vorhanden;
    const neu = { satz, kost1, kost2, netto: 0, steuer: 0, privat: 0 };
    gruppen.set(key, neu);
    return neu;
  };
  for (const p of positionen) {
    const g = gruppe(p.taxRate, p.kost1Id, p.kost2Id);
    g.netto += p.net;
    // Die Steuer der Position, nicht der abziehbare Teil; die Unterzeile des Blattes nennt sie USt der Position (#3000)
    g.steuer += p.tax;
  }
  // Die Entnahme gehört zu ihrer Ausgangsposition und trägt deren Satz und Kostenstelle (Trigger haben_check_split_parent_id).
  // Das Journal bucht sie brutto auf 1800/2100 (line.net + line.tax, document-split.ts), so steht sie auch in privat
  for (const e of entnahmen) {
    const ausgang = positionen.find((p) => p.id === e.parentId)!;
    gruppe(e.taxRate, ausgang.kost1Id, ausgang.kost2Id).privat += e.net + e.tax;
  }
  return [...gruppen.values()];
}

/**
 * Die Gruppen eines Abrechnungsbelegs (#3005, #3369) aus dem Abrechnungsmodell: Netto und Steuer je Satz sind der Saldo
 * abzüglich seines privaten Anteils, privat ist der private Anteil brutto (Netto und Steuer, wie die Entnahme auf
 * 1800/2100 gebucht ist). Die Kostenstelle ist die der einen betrieblichen Kontierung, wie sie die Aufwandszeile des
 * Journals trägt (`belegbuchung.ts`, `documentPosting`); ein Guthaben dreht die Vorzeichen mit.
 */
function gruppenAusAbrechnung(
  alleZeilen: readonly Splitzeile[],
  amounts: readonly { taxRate: number; net: number; tax: number }[],
  kennungen: ReadonlyMap<string, string>,
): Gruppe[] {
  // Der Verweis der Entnahme zählt den Platz ihrer Ausgangsposition in der Liste, wie in belege/positionen.ts
  const platzDer = new Map(alleZeilen.map((z, i) => [z.id, i + 1]));
  const positionen = alleZeilen.map((z) => ({
    category: z.category,
    taxRate: z.taxRate,
    net: z.net,
    tax: z.tax,
    parentId: z.parentId === null ? null : (platzDer.get(z.parentId) ?? null),
    allocation: z.allocation as Allocation | null,
  }));
  const privat = abrechnungPrivatteil(amounts, positionen);
  if (privat.verschieden) return [];
  const eine = einzigeKontierung(alleZeilen, (p) => JSON.stringify([p.category, p.ownAccountId, p.kost1Id ?? null, p.kost2Id ?? null]));
  const kost1 = eine?.kost1Id ? (kennungen.get(eine.kost1Id) ?? null) : null;
  const kost2 = eine?.kost2Id ? (kennungen.get(eine.kost2Id) ?? null) : null;
  const gruppen: Gruppe[] = [];
  for (const a of amounts) {
    const anteil = privat.privatteil.find((s) => s.rate === a.taxRate);
    const privatNetto = anteil?.base ?? 0;
    const privatSteuer = anteil?.tax ?? 0;
    const netto = a.net - privatNetto;
    const steuer = a.tax - privatSteuer;
    if (netto === 0 && steuer === 0 && privatNetto === 0 && privatSteuer === 0) continue;
    gruppen.push({ satz: a.taxRate, kost1, kost2, netto, steuer, privat: privatNetto + privatSteuer });
  }
  return gruppen;
}

/** Die Saldo-Beträge der Abrechnungsbelege, je Beleg; Belege ohne Abrechnung fehlen in der Map */
async function abrechnungsBetraege(ids: readonly string[], q: Db | Tx): Promise<Map<string, { taxRate: number; net: number; tax: number }[]>> {
  const a = schema.documentAmounts;
  const result = new Map<string, { taxRate: number; net: number; tax: number }[]>();
  if (ids.length === 0) return result;
  const rows = await q
    .select({ documentId: a.documentId, taxRate: a.taxRate, net: a.net, tax: a.tax })
    .from(a)
    .where(inArray(a.documentId, [...ids]));
  for (const row of rows) result.set(row.documentId, [...(result.get(row.documentId) ?? []), row]);
  return result;
}

/** Namen der Dauerbelege zu den Beleg-IDs; ein Beleg ohne Dauerbeleg fehlt in der Map */
async function dauerbelegNamen(ids: readonly string[], q: Db | Tx): Promise<Map<string, string>> {
  const r = schema.recurringDocuments;
  const result = new Map<string, string>();
  if (ids.length === 0) return result;
  const rows = await q
    .select({ id: r.id, name: r.name })
    .from(r)
    .where(inArray(r.id, [...ids]));
  for (const row of rows) result.set(row.id, row.name);
  return result;
}

/** Bezeichnung, Beträge und Fläche der Belege dieses Jahres; ein Eintrag je Beleg, die Beträge je Aufwandszeile */
export async function belege(ids: readonly string[], q: Db | Tx): Promise<Map<string, Beleg>> {
  const result = new Map<string, Beleg>();
  if (ids.length === 0) return result;
  const d = schema.documents;
  const s = schema.documentSplits;
  const docs = await q
    .select({
      id: d.id,
      supplierName: d.supplierName,
      invoiceNumber: d.invoiceNumber,
      filename: d.filename,
      recurringDocumentId: d.recurringDocumentId,
      abrechnung: d.abrechnung,
    })
    .from(d)
    .where(inArray(d.id, [...ids]));
  // Der Name des Dauerbelegs steht nur an der Vorlage; der Beleg trägt den Verweis (#3485)
  const vorlagen = await dauerbelegNamen(
    docs.flatMap((doc) => (doc.recurringDocumentId === null ? [] : [doc.recurringDocumentId])),
    q,
  );
  const zeilen = await q
    .select({
      id: s.id,
      documentId: s.documentId,
      category: s.category,
      description: s.description,
      ownAccountId: s.ownAccountId,
      taxRate: s.taxRate,
      net: s.net,
      tax: s.tax,
      parentId: s.parentId,
      allocation: s.allocation,
      kost1Id: s.kost1Id,
      kost2Id: s.kost2Id,
    })
    .from(s)
    .where(inArray(s.documentId, [...ids]))
    .orderBy(asc(s.documentId), asc(s.position));
  // Die Kostenstelle steht am Journal als Kennung (code), an der Position als Verweis; sie gehört zum Schlüssel der Zeile
  const k = schema.costCenters;
  const stellen = [...new Set(zeilen.flatMap((z) => [z.kost1Id, z.kost2Id].filter((id): id is string => id != null)))];
  const kennungen = new Map(
    (stellen.length === 0 ? [] : await q.select({ id: k.id, code: k.code }).from(k).where(inArray(k.id, stellen))).map((c) => [c.id, c.code]),
  );
  const salden = await abrechnungsBetraege(
    docs.filter((doc) => doc.abrechnung !== null).map((doc) => doc.id),
    q,
  );
  for (const doc of docs) {
    const eigeneZeilen = zeilen.filter((z) => z.documentId === doc.id);
    const positionen = eigeneZeilen.filter((z) => z.category === "arbeitszimmer");
    if (positionen.length === 0) continue;
    // Jede „davon privat“-Entnahme einer Position; sie trägt ihren Betrag in privat, mit oder ohne Fläche
    const entnahmen = eigeneZeilen.filter((z) => z.parentId !== null && positionen.some((p) => p.id === z.parentId));
    // Eine Fläche je Beleg: Zwei Räume an einem Beleg lassen sich nicht auf eine Zeile zurückführen. Eine Entnahme ohne
    // Fläche bestimmt keine Fläche, ihr Betrag zählt aber in privat und Summe privat mit
    const mitFlaeche = entnahmen.filter((z) => z.allocation !== null);
    const flaechen = [...new Set(mitFlaeche.map((z) => JSON.stringify(z.allocation)))];
    const gruppen =
      doc.abrechnung === null
        ? gruppenAusPositionen(positionen, entnahmen, kennungen)
        : gruppenAusAbrechnung(eigeneZeilen, salden.get(doc.id) ?? [], kennungen);
    const ganz = { netto: 0, steuer: 0, privat: 0 };
    for (const g of gruppen) {
      ganz.netto += g.netto;
      ganz.steuer += g.steuer;
      ganz.privat += g.privat;
    }
    result.set(doc.id, {
      supplierName: doc.supplierName,
      invoiceNumber: doc.invoiceNumber,
      dateiname: doc.filename,
      dauerbelegName: doc.recurringDocumentId === null ? null : (vorlagen.get(doc.recurringDocumentId) ?? null),
      beschreibung: positionen.map((z) => z.description).find((text) => text.trim() !== "") ?? "",
      flaeche: flaechen.length === 1 ? flaecheAus(mitFlaeche[0]!.allocation) : null,
      gruppen,
      ganz,
    });
  }
  return result;
}
