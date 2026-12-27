import { kleinunternehmerForMonth, loadCompany } from "../stammdaten/index.ts";
import { isKapitalgesellschaft, leereEuerAusJournal, type EuerAusJournal, type Kontenrahmen, type Rechtsform, kalenderjahrZeitraum } from "@haben/core";
import { and, asc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { imEuerJahr } from "./euer-jahreswechsel.ts";
import {
  ausgleichsBuchungenJe,
  korrigierteRechnungen,
  rechnungskorrekturen,
  verrechneteRechnungen,
  verrechnungenJeRechnung,
} from "./euer-journal-ausgleiche.ts";
import { bloecke, type Buchung, buchungen, type EuerBeitraege, buchungenJe, melden, meldenVerrechnung } from "./euer-journal-buchungen.ts";
import { belegNebenbuecher } from "./euer-journal-nebenbuch.ts";
import { belegZahlungsHistorie } from "./euer-belegzahlungen.ts";
import { importAnteile } from "./euer-import.ts";
import { umgebuchteVortragssteuer } from "./euer-import-steuer.ts";
import { dazu, type EuerLauf, type Verrechnung, wirkung, wirkungVerrechnung, type Ziel } from "./euer-journal-wirkung.ts";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";
import { rechnungenVorWechsel } from "./regel-vor-wechsel.ts";
import { stornosWieGezahlt } from "../rechnungen/index.ts";

/*
 * EÜR aus dem Journal (#542, Schritt 5b), als Schattenrechnung neben euerForYear. Eine Buchung ohne Forderungen und
 * Verbindlichkeiten (Bank, Kasse, privat bezahlt, Pauschale, AfA) zählt mit ihrem Datum nach ihren Konten. Eine Rechnung
 * bzw. ein Beleg auf Ziel zählt erst mit der Zahlung: Jede Zahlung, Bareinnahme oder Kursdifferenz wird anteilig auf die
 * Zeilen der Buchung verteilt, die sie ausgleicht (zahlungsAnteil). Welche das ist, sagt die Zuordnung im Nebenbuch.
 * Skonto und Forderungsausfall wirken nicht, die EÜR zählt nur, was gezahlt wird. Zu einer Rechnung mit Korrektur
 * berichtigen sie und die Verrechnung nur die Aufteilung auf Entgelt und Umsatzsteuer (rechnungsAnteile, #3907).
 */

/** Rechnung bzw. Beleg, den eine Zahlung, Ausbuchung, Bareinnahme oder Verrechnung mit einer Korrektur ausgleicht, je Herkunft der Buchung */
async function ziele(q: Db | Tx, jahr: readonly Buchung[]): Promise<Map<string, Ziel>> {
  const ids = jahr.filter((b) => ["allocation", "ausbuchung", "kasse", "verrechnung"].includes(b.sourceType)).map((b) => b.sourceId);
  const result = new Map<string, Ziel>();
  if (ids.length === 0) return result;
  const a = schema.allocations;
  const w = schema.writeOffs;
  const c = schema.cashEntries;
  const s = schema.invoiceSettlements;
  for (const block of bloecke(ids)) {
    for (const r of await q
      .select({ id: a.id, invoiceId: a.invoiceId, documentId: a.documentId, loanId: a.loanId, kategorie: a.category })
      .from(a)
      .where(inArray(a.id, block)))
      result.set(r.id, r);
    for (const r of await q.select({ id: w.id, invoiceId: w.invoiceId, documentId: w.documentId }).from(w).where(inArray(w.id, block))) result.set(r.id, r);
    for (const r of await q
      .select({ id: c.id, invoiceId: c.invoiceId, documentId: c.documentId, kategorie: c.taxTreatment })
      .from(c)
      .where(inArray(c.id, block)))
      result.set(r.id, r);
    for (const r of await q.select({ id: s.id, invoiceId: s.invoiceId }).from(s).where(inArray(s.id, block))) result.set(r.id, { ...r, documentId: null });
  }
  return result;
}

/** Verrechnungen des Jahres, älteste zuerst: je Zeile gleicht eine den Beleg aus, eine Gegenzeile hebt sie auf */
async function verrechnungenImJahr(q: Db | Tx, year: number): Promise<Verrechnung[]> {
  const s = schema.documentSettlements;
  return q
    .select({ id: s.id, dokumentId: s.documentId, date: s.date, betrag: s.amount })
    .from(s)
    .where(and(gte(s.date, kalenderjahrZeitraum(year).von), lt(s.date, kalenderjahrZeitraum(year + 1).von)))
    .orderBy(asc(s.date), asc(s.createdAt), asc(s.id));
}

/** Darlehen fürs Anlagevermögen unter dem, was die Zahlungen ausgleichen */
async function darlehenFuerAnlagen(q: Db | Tx, zielVon: ReadonlyMap<string, Ziel>): Promise<Set<string>> {
  const ids = [...new Set([...zielVon.values()].flatMap((z) => (z.loanId ? [z.loanId] : [])))];
  if (ids.length === 0) return new Set();
  const l = schema.loans;
  const rows = await q
    .select({ id: l.id })
    .from(l)
    .where(and(inArray(l.id, ids), eq(l.purpose, "anlagevermoegen")));
  return new Set(rows.map((r) => r.id));
}

/**
 * Rechnungen, die die Zahlungen des Jahres ausgleichen, und je Storno nach einer Verrechnung oder nach Korrektur und Ausbuchung
 * die stornierte: Die Erstattung richtet sich nach deren Zahlungen, auch aus anderen Jahren (#3862, #3907)
 */
async function ausgeglicheneRechnungen(q: Db | Tx, zielVon: ReadonlyMap<string, Ziel>) {
  const ids = [...new Set([...zielVon.values()].flatMap((z) => (z.invoiceId ? [z.invoiceId] : [])))];
  const stornierteVon = new Map([...(await stornosWieGezahlt(ids, q))].map(([storno, { rechnung }]) => [storno, rechnung]));
  const verrechnetMit = await verrechneteRechnungen(q, ids);
  const rechnungIds = [...new Set([...ids, ...stornierteVon.values(), ...[...verrechnetMit.values()].flat()])];
  return { rechnungIds, stornierteVon, verrechnetMit };
}

/**
 * Rechnungen mit „Verkauf aus dem Anlagevermögen“ (#2022): Ihr Erlös zählt in Zeile 19, auch wenn sie vor #2022 auf das
 * normale Erlöskonto gebucht haben (Herkunft „anlagenverkauf“ in journal-euer.ts)
 */
async function anlagenverkaeufe(q: Db | Tx, ids: string[]): Promise<Set<string>> {
  const result = new Set<string>();
  const i = schema.invoices;
  for (const block of bloecke(ids))
    for (const r of await q
      .select({ id: i.id })
      .from(i)
      .where(and(inArray(i.id, block), sql`(${i.taxDetails} ->> 'assetDisposal')::boolean`)))
      result.add(r.id);
  return result;
}

/** Belege der Kategorie Anlage */
async function anlagenBelege(q: Db | Tx, ids: string[]): Promise<Set<string>> {
  const result = new Set<string>();
  const d = schema.documents;
  for (const block of bloecke(ids))
    for (const r of await q
      .select({ id: d.id })
      .from(d)
      .where(and(inArray(d.id, block), sql`${belegKategorieSql(d.id, d.category)} = 'anlage'`)))
      result.add(r.id);
  return result;
}

/**
 * Kontenrahmen und Rechtsform der Firma. Der Kontenrahmen ist für einen Beleg ganz ohne Buchung die einzige Angabe zum
 * Rahmen (aus Lexoffice übernommen), die Rechtsform entscheidet über Erfolgskonten ohne Zeile in Importen (#2650).
 */
async function firma(q: Db | Tx): Promise<{ kontenrahmen: Kontenrahmen; rechtsform: Rechtsform | null }> {
  const [row] = await q.select({ kontenrahmen: schema.company.kontenrahmen, rechtsform: schema.company.rechtsform }).from(schema.company).limit(1);
  return { kontenrahmen: row?.kontenrahmen ?? "SKR03", rechtsform: row?.rechtsform ?? null };
}

export interface EuerJournal {
  summe: EuerAusJournal;
  /** Importierte Ausgleiche ohne eindeutigen Quellbezug; keine geschätzte EÜR-Zuordnung. */
  ungeklaerteImporte: number;
  /** Wirkung je Monat (Index 0 = Januar), für die Grafik nach Monaten */
  monate: EuerAusJournal[];
  /**
   * Wirkung der Buchungen von Anlagenverzeichnis und gemieteten oder geleasten Fahrzeugen (#3085): Solange davon etwas
   * offen ist, ersetzt sie der Plan (euer-quelle.ts); von Hand gebuchte AfA oder Privatnutzung gehört nicht dazu
   */
  ausAnlagen: EuerAusJournal;
}

/** Buchungen des Jahres, ohne Eröffnungen und, wenn verlangt, ohne manuelle Buchungen */
function imZeitraum(year: number, ohneManuelle: boolean) {
  const e = schema.journalEntries;
  return and(
    gte(e.date, kalenderjahrZeitraum(year).von),
    lt(e.date, kalenderjahrZeitraum(year + 1).von),
    ne(e.sourceType, "eroeffnung"),
    ohneManuelle ? ne(e.sourceType, "manuell") : undefined,
  );
}

/**
 * Die EÜR eines Jahres aus dem Journal: Zeilen wie computeEuer, ohne AfA und Privatnutzung, die noch nicht gebucht sind.
 * `ohneManuelle`: ohne manuelle Buchungen (GmbH und UG, dort Abschlussbuchungen, reports.ts); `beitraege` bekommt die Wirkung je Buchung.
 */
export async function euerAusJournal(
  year: number,
  q: Db | Tx = db,
  ohneManuelle = false,
  beitraege?: EuerBeitraege,
  mitKostenstellen = false,
): Promise<EuerJournal> {
  const kuMonate = await Promise.all(Array.from({ length: 12 }, (_, i) => kleinunternehmerForMonth(year, i + 1, q)));
  const { kontenrahmen: belegKontenrahmen, rechtsform } = await firma(q);
  const buchungenImJahr = await buchungen(q, imZeitraum(year, ohneManuelle), mitKostenstellen);
  // Vorauszahlung für Dezember bzw. das vierte Quartal vom 1. bis 10. Januar im Vorjahr (euer-jahreswechsel.ts)
  const jahr = await imEuerJahr(year, buchungenImJahr, q, mitKostenstellen);
  const importiert = await importAnteile(q, jahr, mitKostenstellen);
  const zielVon = await ziele(q, jahr);
  // Getrennt gebuchte Zahlung eines bar oder privat bezahlten Belegs (#2147): Quelle ist der Beleg selbst
  for (const b of jahr) if (b.sourceType === "belegzahlung") zielVon.set(b.sourceId, { invoiceId: null, documentId: b.sourceId });
  const anlageDarlehen = await darlehenFuerAnlagen(q, zielVon);

  // Was die Zahlungen ausgleichen, gesammelt für alle Rechnungen und Belege des Jahres statt je Posten (#542, Schritt 9)
  const { rechnungIds, stornierteVon, verrechnetMit } = await ausgeglicheneRechnungen(q, zielVon);
  // Verrechnungen des Jahres (#274): Sie wirken wie Zahlungen auf beide Belege, auch wenn in dem Jahr keine Zahlung sie ausgleicht
  const verrechnet = await verrechnungenImJahr(q, year);
  const einfacheBelege = [...zielVon.values()].flatMap((z) => (!z.invoiceId && z.documentId ? [z.documentId] : []));
  const belegIds = [...new Set([...einfacheBelege, ...verrechnet.map((v) => v.dokumentId)])];
  // Spätere Bilanzumbuchungen einer Altanzahlung verändern nicht deren bereits abgeschlossene EÜR-Zahlungsgrundlage.
  const beginn = await loadCompany(q);
  const vorBilanz =
    beginn.bilanzEinstieg === "wechsel" && beginn.bilanzAbJahr && year < beginn.bilanzAbJahr ? kalenderjahrZeitraum(beginn.bilanzAbJahr).von : undefined;
  const gebuchtVon = {
    invoice: await buchungenJe(q, "invoice", rechnungIds, { vorDatum: vorBilanz, mitKostenstellen }),
    document: await buchungenJe(q, "document", belegIds, { vorDatum: vorBilanz, mitKostenstellen }),
  };
  const ausgleicheVon = await ausgleichsBuchungenJe(q, rechnungIds, mitKostenstellen);
  // Verrechnungen des Jahres (#274): Sie nehmen das Entgelt der Gegenrechnung aus dem Steuermix, an ihrer Stelle in der
  // Reihenfolge der Buchungen — sonst teilt die EÜR eine Zahlung über die volle Rechnung (#877, Befund 3)
  const verrechnungenVon = await verrechnungenJeRechnung(q, rechnungIds, mitKostenstellen);
  const belegHistorie = await belegZahlungsHistorie(q, belegIds);
  const nebenbuchVon = await belegNebenbuecher(q, belegIds, belegHistorie);
  const korrekturVon = await korrigierteRechnungen(q, ausgleicheVon, verrechnungenVon, mitKostenstellen);
  const lauf: EuerLauf = {
    year,
    q,
    kuMonate,
    importiert,
    vortragssteuer: await umgebuchteVortragssteuer(q, year),
    zielVon,
    anlageDarlehen,
    gebuchtVon,
    ausgleicheVon,
    verrechnungenVon,
    verrechnetMit,
    korrekturVon,
    stornierteVon,
    rechnungskorrekturen: mitKostenstellen ? await rechnungskorrekturen(q, rechnungIds) : new Set(),
    nebenbuchVon,
    // Ausgeglichene und direkt gebuchte (privat oder bar bezahlt)
    anlagen: await anlagenBelege(q, [...new Set([...belegIds, ...jahr.filter((b) => b.sourceType === "document").map((b) => b.sourceId)])]),
    anlagenverkaeufe: await anlagenverkaeufe(q, rechnungIds),
    // Nur in einem Jahr mit Monaten als Kleinunternehmer: Zeilen 15 bis 17 statt 12 (Anleitung zur Anlage EÜR 2026, Zeile 12)
    regelVorWechsel: kuMonate.some(Boolean) ? await rechnungenVorWechsel(rechnungIds, year, q) : new Set(),
    zaehler: { ungeklaerteImporte: 0 },
    nachKontoart: rechtsform !== null && isKapitalgesellschaft(rechtsform),
    ursprung: new Map(),
    mitKonten: beitraege !== undefined,
    mitKostenstellen,
    belegHistorie,
  };
  const summe = leereEuerAusJournal();
  const monate = Array.from({ length: 12 }, () => leereEuerAusJournal());
  const ausAnlagen = leereEuerAusJournal();
  for (const b of jahr) {
    const beitrag = melden(beitraege, b, zielVon.get(b.sourceId), await wirkung(lauf, b));
    dazu(summe, beitrag);
    dazu(monate[Number(b.date.slice(5, 7)) - 1]!, beitrag);
    if (b.sourceType === "asset" || b.sourceType === "fahrzeug") dazu(ausAnlagen, beitrag);
  }
  // Verrechnungen (#274) wie eine Zahlung im Monat der Aufrechnung; der Rahmen dient nur einem Beleg ganz ohne Buchung
  for (const v of verrechnet) {
    const beitrag = meldenVerrechnung(beitraege, v, belegKontenrahmen, await wirkungVerrechnung(lauf, v, belegKontenrahmen));
    dazu(summe, beitrag);
    dazu(monate[Number(v.date.slice(5, 7)) - 1]!, beitrag);
  }
  return { summe, ungeklaerteImporte: lauf.zaehler.ungeklaerteImporte, monate, ausAnlagen };
}
