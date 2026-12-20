import { type Allocation, type AufstellungKostenzeile, einzigeKontierung, flaechenSatz } from "@haben/core";
import { asc, inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { abrechnungPrivatteil } from "../belege/index.ts";

/*
 * Die Belege eines Jahres für die Jahresaufstellung des Arbeitszimmers (#2934, #3369, #3538): je Beleg eine Gruppe pro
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

/** Eine Aufwandszeile, wie das Journal sie bildet: Steuersatz (Basispunkte) und Kostenstelle, mit ihrer Beschreibung */
export interface Gruppe extends Betraege {
  satz: number;
  kost1: string | null;
  kost2: string | null;
  /** erste nicht-leere Beschreibung der Positionen dieser Gruppe (#3519); bei einem Abrechnungsbeleg der Buchungstext (#3577) */
  beschreibung: string;
}

export interface Beleg {
  supplierName: string;
  invoiceNumber: string;
  /** Dateiname des Belegs; Referenz-Fallback, wenn keine Rechnungsnummer hinterlegt ist (#3485) */
  dateiname: string;
  /** Belegdatum aus `documents.document_date`; Fallback der Referenz „Beleg vom …“ (#3538) */
  documentDate: string | null;
  /** Name des Dauerbelegs, aus dem der Beleg stammt; null bei einem gewöhnlichen Beleg (#3485) */
  dauerbelegName: string | null;
  /**
   * Schlüssel des Quelldokuments (#3579): Belege derselben Datei tragen denselben `sha256` in `documents` und damit
   * denselben Schlüssel, unabhängig von Rolle, Periode, Kostenart und Rechnungsnummer. `quelleFuerDokument` setzt ihn als
   * `quelldokument`.
   */
  quelldokument: string;
  /** Bezeichnung aus der ersten Position mit Text; bei einem Abrechnungsbeleg der Buchungstext nach Saldo und Art (#3577) */
  beschreibung: string;
  flaeche: AufstellungKostenzeile["flaeche"];
  /** Eine Gruppe je Aufwandszeile: Satz und Kostenstelle mit Netto, Steuer und Entnahme */
  gruppen: Gruppe[];
  /** Alle Gruppen zusammen: Die Beträge eines Belegs, der in einer einzigen Buchungszeile steht */
  ganz: Betraege & { beschreibung: string };
}

type Splitzeile = Pick<
  typeof schema.documentSplits.$inferSelect,
  "id" | "documentId" | "category" | "description" | "ownAccountId" | "kost1Id" | "kost2Id" | "taxRate" | "net" | "tax" | "parentId" | "allocation"
>;

/** Tausendstel (Fläche wie gespeichert) in Quadratmetern, zwei Nachkommastellen */
const quadratmeter = (milli: number) => Math.round(milli / 10) / 100;

/** Erste nicht-leere Beschreibung einer Liste, sonst leer */
const ersteBeschreibung = (texte: readonly (string | null | undefined)[]): string => texte.find((text) => (text ?? "").trim() !== "") ?? "";

/**
 * Die Arten, die eine Abrechnung über eine einzelne Leistung nennt (#3577): Enthält jede nicht-leere Beschreibung der
 * Kostenpositionen dasselbe Wort `wasser` oder `strom` (auch in Zusammensetzungen wie „Abwasser“ oder „Strom Grundpreis“),
 * trägt der Buchungstext die Art; sonst sind es verschiedene Kostenarten (Nebenkosten). Ein Posten, der nur „Grundpreis“
 * heißt, trägt das Wort nicht und macht aus der Abrechnung keine Stromabrechnung.
 */
const EINZELNE_ARTEN: readonly (readonly [string, string])[] = [
  ["wasser", "Wasser"],
  ["strom", "Strom"],
];

/**
 * Der Buchungstext eines Abrechnungsbelegs (#3577): Gebucht wird der Saldo aus Aufwand und Zahlungen, nicht eine
 * Kostenaufstellung. Der Text nennt deshalb die Richtung und die Art des Belegs, nicht die erste Kostenposition — deren
 * Reihenfolge stammt aus der Auslesung („Hausmeister“ bei einer Gutschrift über dreizehn Posten). Negativ ist eine
 * Gutschrift („Ihr Guthaben“), positiv eine Nachzahlung; die Art kommt aus den Beschreibungen der Kostenpositionen.
 * Ohne Saldo entscheidet das Vorzeichen des Betrags; bei Null bleibt die erste Positionsbeschreibung, denn dann trägt
 * der Beleg keine Buchung, die den Text braucht.
 */
function abrechnungsText(abrechnung: { saldo: number | null; betrag: number }, positionen: readonly Splitzeile[]): string {
  const saldo = abrechnung.saldo ?? abrechnung.betrag;
  if (saldo === 0) return ersteBeschreibung(positionen.map((p) => p.description));
  const texte = positionen.map((p) => p.description.trim().toLowerCase()).filter((text) => text !== "");
  const art = texte.length > 0 ? EINZELNE_ARTEN.find(([wort]) => texte.every((text) => text.includes(wort))) : undefined;
  return `${saldo < 0 ? "Gutschrift" : "Nachzahlung"} ${art?.[1] ?? "Nebenkosten"}`;
}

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
    const neu: Gruppe = { satz, kost1, kost2, beschreibung: "", netto: 0, steuer: 0, privat: 0 };
    gruppen.set(key, neu);
    return neu;
  };
  for (const p of positionen) {
    const g = gruppe(p.taxRate, p.kost1Id, p.kost2Id);
    g.netto += p.net;
    // Die Steuer der Position, nicht der abziehbare Teil; die Spalte „USt betr.“ nennt die USt auf den betrieblichen Anteil
    g.steuer += p.tax;
    if (g.beschreibung === "") g.beschreibung = ersteBeschreibung([p.description]);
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
  beschreibung: string,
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
    gruppen.push({ satz: a.taxRate, kost1, kost2, beschreibung, netto, steuer, privat: privatNetto + privatSteuer });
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

/**
 * Schlüssel des Quelldokuments (#3579): Alle Belege derselben Datei tragen in `documents` denselben `sha256` — auch wenn
 * sie als Vorlage, Abschlagsperiode, Abrechnung mit Rechnungsnummer oder eigener Beleg auftreten. Die Spalte ist `notNull`,
 * ein Fallback auf Dateiname oder Beleg-ID gibt es nicht (firsttris Punkt 6). Rollen, Perioden und
 * Rechnungsnummern gehen nicht ein.
 */
export const quellSchluessel = (doc: { sha256: string }): string => `sha256:${doc.sha256.trim().toLowerCase()}`;

/** Bezeichnung, Beträge und Fläche der Belege dieses Jahres; ein Eintrag je Beleg, die Beträge je Aufwandszeile */
export async function belege(ids: readonly string[], q: Db | Tx): Promise<Map<string, Beleg>> {
  const result = new Map<string, Beleg>();
  if (ids.length === 0) return result;
  const d = schema.documents;
  const s = schema.documentSplits;
  const docs = await q
    .select({
      id: d.id,
      sha256: d.sha256,
      supplierName: d.supplierName,
      invoiceNumber: d.invoiceNumber,
      filename: d.filename,
      documentDate: d.documentDate,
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
    // Der Buchungstext: bei einem gewöhnlichen Beleg die erste Positionsbeschreibung, beim Abrechnungsbeleg Saldo und Art
    const beschreibung = doc.abrechnung === null ? ersteBeschreibung(positionen.map((z) => z.description)) : abrechnungsText(doc.abrechnung, positionen);
    const gruppen =
      doc.abrechnung === null
        ? gruppenAusPositionen(positionen, entnahmen, kennungen)
        : gruppenAusAbrechnung(eigeneZeilen, salden.get(doc.id) ?? [], kennungen, beschreibung);
    const ganz = { netto: 0, steuer: 0, privat: 0, beschreibung: ersteBeschreibung(gruppen.map((g) => g.beschreibung)) };
    for (const g of gruppen) {
      ganz.netto += g.netto;
      ganz.steuer += g.steuer;
      ganz.privat += g.privat;
    }
    result.set(doc.id, {
      supplierName: doc.supplierName,
      invoiceNumber: doc.invoiceNumber,
      dateiname: doc.filename,
      documentDate: doc.documentDate,
      dauerbelegName: doc.recurringDocumentId === null ? null : (vorlagen.get(doc.recurringDocumentId) ?? null),
      quelldokument: quellSchluessel(doc),
      beschreibung,
      flaeche: flaechen.length === 1 ? flaecheAus(mitFlaeche[0]!.allocation) : null,
      gruppen,
      ganz,
    });
  }
  return result;
}
