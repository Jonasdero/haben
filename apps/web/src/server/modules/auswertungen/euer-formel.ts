import {
  ACCOUNTS,
  ASSET_ACCOUNTS,
  datevFormelKonto,
  istEuerEinnahme,
  istOffenerPostenKonto,
  kumulierteWirkungen,
  zahlungsStand,
  type Cents,
  type EuerLineKey,
  type Kontenrahmen,
  kalenderjahrZeitraum,
  kalenderjahr,
} from "@haben/core";
import { and, eq, gte, inArray, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { belegZahlungsHistorie } from "./euer-belegzahlungen.ts";
import { imEuerJahr } from "./euer-jahreswechsel.ts";
import { buchungen, istImportVortrag, offenerPosten, ohneVorgetrageneUst, type Buchung } from "./euer-journal-buchungen.ts";
import { belegNebenbuecher, belegTeilzahlung, type BelegNebenbuch } from "./euer-journal-nebenbuch.ts";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";

/*
 * Gewinn der EÜR nach der DATEV-Formel (#542, Schritt 5c), als Gegenprobe zum Gewinn aus den Zeilen: der negative Saldo
 * der Erfolgs- und Steuerkonten, der Forderungen und der Verbindlichkeiten im Jahr (datevFormelKonto). Erlöse und Aufwand
 * stehen dort nach Rechnungs- bzw. Belegdatum; die Veränderung von Forderungen und Verbindlichkeiten macht daraus den
 * Gewinn nach Zahlung (DATEV-Hilfe-Center, Dok.-Nr. 1036819).
 *
 * Eine Korrektur braucht die Formel bei offenen Posten, deren Buchung Zeilen außerhalb dieser Konten hat: der Privatanteil
 * eines Belegs (Entnahme), eine Anlage (wirkt über die AfA) oder bei aus Lexoffice übernommenen Rechnungen und Belegen der
 * Saldenvortrag. Solange der Posten offen ist, steckt ihr Anteil in der Veränderung von Forderungen bzw. Verbindlichkeiten,
 * ohne Einnahme oder Ausgabe zu sein. Abgezogen wird deshalb der noch offene Anteil dieser Zeilen am Jahresende,
 * hinzugerechnet der am Ende des Vorjahres.
 */

const ohneEroeffnung = (where: SQL | undefined) => and(where, ne(schema.journalEntries.sourceType, "eroeffnung"));

/**
 * Ob eine Zeile zur Formel gehört. Das Zwischenkonto der noch nicht abziehbaren Vorsteuer (#693, #786) zählt wie die
 * Vorsteuer und die Umsatzsteuer „nicht fällig“: Die Freigabe zur Ausführung bucht nur auf die Vorsteuer um und ändert den
 * Gewinn nicht, abgeflossen ist die Steuer mit der Zahlung (§ 11 Abs. 2 EStG). Ebenso die geparkte Umsatzsteuer nach
 * § 13b (#2181, SKR03 1725 / SKR04 3865) wie die Umsatzsteuer § 13b, auf die sie umgebucht wird. Bei Rechnungen und Belegen außerdem: der
 * Saldenvortrag einer aus Lexoffice übernommenen Rechnung bzw. eines Belegs (er steht für Erlös bzw. Aufwand, der erst mit
 * der Zahlung zufließt bzw. abfließt) und das GWG-Konto, auf das die Kategorie „Hardware“ bucht (bei einer Anlage ist es
 * Anlagevermögen, Herkunft „anlage“). Nicht dazu gehört eine Forderung bzw. Verbindlichkeit, die ein übernommenes Journal
 * vorträgt: Sie ist der Anfangsbestand, erst ihre Zahlung verändert ihn. Eigene Eröffnungen fehlen schon in den Buchungen.
 */
function zaehlt(b: Buchung, account: string, anlagen: ReadonlySet<string>): boolean {
  const kr = b.kontenrahmen;
  if (istImportVortrag(b) && istOffenerPostenKonto(kr, account)) return false;
  if (datevFormelKonto(kr, account) || account === ACCOUNTS[kr].vorsteuerNochNichtAbziehbar || account === ACCOUNTS[kr].ustRcNochNichtEntstanden) return true;
  if (b.sourceType !== "invoice" && b.sourceType !== "document") return false;
  if (account === ACCOUNTS[kr].saldenvortrag) return true;
  return b.sourceType === "document" && account === ASSET_ACCOUNTS[kr].gwg && !anlagen.has(b.sourceId);
}

interface Posten {
  gebucht: Buchung[];
  /** Beleg mit Privatanteil oder ohne Vorsteuerabzug: Anteil einer Zahlung wie computeEuer (euer-journal.ts) */
  beleg?: BelegNebenbuch;
}

/**
 * Was einen offenen Posten ausgleicht: eine Zahlung, Ausbuchung oder Bareinnahme nach ihrer Buchung oder eine Verrechnung
 * eines Belegs (#274, #1908) nach ihrer Zeile in `document_settlements`. `betrag` trägt das Vorzeichen wie die Buchung bzw.
 * die gespeicherte Zeile: negativ beim Beleg, positiv bei der Gutschrift. Ausgeglichen ist damit `-betrag`, gerundet wie
 * eine Zahlung.
 */
interface Ausgleich {
  id: string;
  datum: string;
  betrag: Cents;
  /** Aufgehobener Ausgleich eines Belegs; er nimmt genau dessen Anteil zurück, wie in der EÜR */
  reversesId: string | null;
}

/** Was eine Zahlung nicht als Ausgabe oder Vorsteuer wirkt: der private Teil bzw. der nicht wirkende Rest */
function ohneAusgabe(jahr: number, beleg: BelegNebenbuch, bezahlt: Cents, id?: string): Cents {
  const wirkung = belegTeilzahlung(jahr, beleg, bezahlt, undefined, id);
  // Eine Einnahme (§ 13b: privater Teil der Steuer in Zeile 17) mindert die Wirkung
  const ausgabe = (Object.entries(wirkung.zeilen) as [EuerLineKey, Cents | undefined][]).reduce(
    (x, [key, v]) => x + (istEuerEinnahme(key) ? -(v ?? 0) : (v ?? 0)),
    wirkung.bewirtungNichtAbziehbar + wirkung.geschenkeNichtAbziehbar,
  );
  return bezahlt - ausgabe;
}

/** Noch offener Anteil der Zeilen außerhalb der Formel, über alle offenen Posten bis zum Stichtag (einschließlich) */
function offenerAnteil(
  posten: Map<string, Posten>,
  ausgleiche: Map<string, Ausgleich[]>,
  datum: Map<string, string>,
  stichtag: string,
  anlagen: ReadonlySet<string>,
): Cents {
  let summe = 0;
  for (const [key, p] of posten) {
    const bis = p.gebucht.filter((b) => datum.get(b.id)! <= stichtag);
    const zahlungen = (ausgleiche.get(key) ?? []).filter((a) => a.datum <= stichtag);
    // Im Voraus bezahlt (Zahlung vor dem Belegdatum): verteilt wird auf die spätere Buchung, gebucht ist noch nichts
    if (bis.length === 0 && zahlungen.length === 0) continue;
    const verteilt = bis.length > 0 ? bis : p.gebucht;
    const kr: Kontenrahmen = verteilt[0]!.kontenrahmen;
    const zeilen = verteilt.flatMap((b) =>
      b.zeilen.filter((z) => !offenerPosten(b.kontenrahmen, z)).map((z) => ({ ...z, ausserhalb: !zaehlt(b, z.account, anlagen) })),
    );
    const gesamt = verteilt.flatMap((b) => b.zeilen.filter((z) => offenerPosten(b.kontenrahmen, z))).reduce((s, z) => s + z.debit - z.credit, 0);
    const ausserhalbVerteilt = zeilen.filter((z) => z.ausserhalb).reduce((s, z) => s + z.debit - z.credit, 0);
    if (gesamt === 0 || ausserhalbVerteilt === 0) continue;
    // Was davon schon gebucht ist; im Voraus bezahlt noch nichts
    const ausserhalb = bis.length > 0 ? ausserhalbVerteilt : 0;
    // Der Anteil außerhalb der Formel, wenn `betrag` ausgeglichen ist, gerundet wie in der EÜR
    const stand = (betrag: Cents): Cents =>
      p.beleg
        ? ohneAusgabe(kalenderjahr(stichtag), p.beleg, -betrag)
        : zahlungsStand(kr, zeilen, gesamt, betrag).reduce((s, anteil, i) => (zeilen[i]!.ausserhalb ? s + anteil : s), 0);
    const kumuliert = kumulierteWirkungen(
      zahlungen.map((z) => ({ id: z.id, paid: z.betrag, reversesId: z.reversesId })),
      stand,
      0,
      (x, y, vorzeichen) => x + vorzeichen * y,
    );
    const bezahlt = zahlungen.reduce(
      (s, z) => s + (p.beleg?.effects?.has(z.id) ? ohneAusgabe(kalenderjahr(stichtag), p.beleg, -z.betrag, z.id) : kumuliert.get(z.id)!),
      0,
    );
    summe += ausserhalb - bezahlt;
  }
  return summe;
}

/** Datum je Buchung */
async function daten(q: Db | Tx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const e = schema.journalEntries;
  return new Map((await q.select({ id: e.id, date: e.date }).from(e).where(inArray(e.id, ids))).map((r) => [r.id, r.date]));
}

/** Belege der Kategorie Anlage unter den genannten */
async function anlageBelege(q: Db | Tx, belegIds: string[]): Promise<Set<string>> {
  if (belegIds.length === 0) return new Set();
  const d = schema.documents;
  const rows = await q
    .select({ id: d.id })
    .from(d)
    .where(and(inArray(d.id, belegIds), sql`${belegKategorieSql(d.id, d.category)} = 'anlage'`));
  return new Set(rows.map((r) => r.id));
}

/**
 * Gewinn eines Jahres nach der DATEV-Formel, ohne die nicht abziehbaren Beträge (`nichtAbziehbar`: der nicht abziehbare
 * Teil der Bewirtung und die Gewerbesteuer samt Nebenleistungen, die auf Erfolgskonten stehen, den Gewinn der EÜR aber
 * nicht mindern)
 */
export async function gewinnNachDatevFormel(year: number, nichtAbziehbar: Cents, q: Db | Tx = db): Promise<Cents> {
  const e = schema.journalEntries;
  const ende = kalenderjahrZeitraum(year).bis;
  const vorjahr = kalenderjahrZeitraum(year - 1).bis;
  // Wie die EÜR: Vorauszahlung für Dezember bzw. das vierte Quartal vom 1. bis 10. Januar im Vorjahr (euer-jahreswechsel.ts)
  const jahr = await imEuerJahr(
    year,
    await buchungen(q, ohneEroeffnung(and(gte(e.date, kalenderjahrZeitraum(year).von), lt(e.date, kalenderjahrZeitraum(year + 1).von)))),
    q,
  );
  // Rechnungen und Belege auf Ziel, auch mit späterem Datum: eine Zahlung kann vor dem Belegdatum liegen (Vorkasse)
  const aufZiel = (await buchungen(q, ohneEroeffnung(inArray(e.sourceType, ["invoice", "document"])))).filter((b) =>
    b.zeilen.some((z) => offenerPosten(b.kontenrahmen, z)),
  );
  // Belege der Kategorie Anlage: das GWG-Konto ist dort Anlagevermögen
  const anlagen = await anlageBelege(q, [...new Set([...jahr, ...aufZiel].filter((b) => b.sourceType === "document").map((b) => b.sourceId))]);
  let formel = 0;
  for (const b of jahr) for (const z of ohneVorgetrageneUst(b)) if (zaehlt(b, z.account, anlagen)) formel -= z.debit - z.credit;

  // Offene Posten mit Zeilen außerhalb der Formel
  const ursprung = aufZiel.filter((b) => b.zeilen.some((z) => !zaehlt(b, z.account, anlagen)));
  const posten = new Map<string, Posten>();
  for (const b of ursprung) {
    const key = `${b.sourceType}|${b.sourceId}`;
    const p = posten.get(key) ?? { gebucht: [] };
    p.gebucht.push(b);
    posten.set(key, p);
  }
  // Auch die übrigen Buchungen derselben Rechnung bzw. desselben Belegs (Storno): sie gehören zum selben Posten
  const ids = [...new Set(ursprung.map((b) => b.sourceId))];
  if (ids.length > 0) {
    for (const b of await buchungen(q, ohneEroeffnung(and(inArray(e.sourceId, ids), inArray(e.sourceType, ["invoice", "document"]))))) {
      const key = `${b.sourceType}|${b.sourceId}`;
      const vorhanden = posten.get(key);
      if (vorhanden && !vorhanden.gebucht.some((x) => x.id === b.id)) vorhanden.gebucht.push(b);
    }
  }
  // Zahlungen, Ausbuchungen und Bareinnahmen auf diese Posten
  const rechnungen = ursprung.filter((b) => b.sourceType === "invoice").map((b) => b.sourceId);
  const belege = ursprung.filter((b) => b.sourceType === "document").map((b) => b.sourceId);
  // Reihenfolge und Aufhebungen der Zahlungen eines Belegs wie in der EÜR; Skonto, Kasse und #2147 stehen nicht darin
  const historie = await belegZahlungsHistorie(q, belege);
  const inHistorie = new Map([...historie.values()].flat().map((z, rang) => [z.id, { rang, reversesId: z.reversesId }]));
  const ausgleiche = new Map<string, Ausgleich[]>();
  const ausgleich = (key: string, a: Omit<Ausgleich, "reversesId">) =>
    ausgleiche.set(key, [...(ausgleiche.get(key) ?? []), { ...a, reversesId: inHistorie.get(a.id)?.reversesId ?? null }]);
  const quelle = new Map<string, string>();
  for (const t of [schema.allocations, schema.writeOffs, schema.cashEntries] as const) {
    const where = [...(rechnungen.length > 0 ? [inArray(t.invoiceId, rechnungen)] : []), ...(belege.length > 0 ? [inArray(t.documentId, belege)] : [])];
    if (where.length === 0) continue;
    const rows = await q
      .select({ id: t.id, invoiceId: t.invoiceId, documentId: t.documentId })
      .from(t)
      .where(or(...where));
    for (const r of rows) quelle.set(r.id, r.invoiceId ? `invoice|${r.invoiceId}` : `document|${r.documentId}`);
  }
  if (quelle.size > 0) {
    for (const b of await buchungen(q, ohneEroeffnung(and(lt(e.date, kalenderjahrZeitraum(year + 1).von), inArray(e.sourceId, [...quelle.keys()]))))) {
      if (b.sourceType === "invoice" || b.sourceType === "document") continue;
      // Wie computeEuer: ausgeglichen ist der Soll-Saldo der Verbindlichkeiten- bzw. Forderungszeilen, negativ
      ausgleich(quelle.get(b.sourceId)!, {
        id: b.sourceId,
        datum: b.date,
        betrag: -b.zeilen.filter((z) => offenerPosten(b.kontenrahmen, z)).reduce((s, z) => s + z.debit - z.credit, 0),
      });
    }
  }
  // Getrennt gebuchte Zahlung eines bar oder privat bezahlten Belegs (#2147): Quelle ist der Beleg selbst
  if (belege.length > 0) {
    for (const b of await buchungen(
      q,
      ohneEroeffnung(and(lt(e.date, kalenderjahrZeitraum(year + 1).von), eq(e.sourceType, "belegzahlung"), inArray(e.sourceId, belege))),
    ))
      ausgleich(`document|${b.sourceId}`, {
        id: b.id,
        datum: b.date,
        betrag: -b.zeilen.filter((z) => offenerPosten(b.kontenrahmen, z)).reduce((s, z) => s + z.debit - z.credit, 0),
      });
  }
  // Verrechnungen mit einem Beleg (#274) oder einer Aufladung (#1908): jede Zeile der Tabelle gleicht ihren Beleg aus. Das
  // Vorzeichen bringt sie auf die richtige Seite; eine aufgehobene Verrechnung ist eine Gegenzeile mit umgekehrtem Betrag.
  if (belege.length > 0) {
    const s = schema.documentSettlements;
    for (const r of await q
      .select({ id: s.id, documentId: s.documentId, date: s.date, amount: s.amount })
      .from(s)
      .where(and(inArray(s.documentId, belege), lte(s.date, ende))))
      ausgleich(`document|${r.documentId}`, { id: r.id, datum: r.date, betrag: r.amount });
  }
  const rang = (a: Ausgleich) => inHistorie.get(a.id)?.rang ?? inHistorie.size;
  for (const liste of ausgleiche.values()) liste.sort((a, b) => a.datum.localeCompare(b.datum) || rang(a) - rang(b));
  const nebenbuch = await belegNebenbuecher(q, belege, historie);
  for (const [key, p] of posten) if (key.startsWith("document|")) p.beleg = nebenbuch.get(key.slice(9));
  const datum = await daten(
    q,
    [...posten.values()].flatMap((p) => p.gebucht).map((b) => b.id),
  );
  const korrektur = offenerAnteil(posten, ausgleiche, datum, ende, anlagen) - offenerAnteil(posten, ausgleiche, datum, vorjahr, anlagen);
  return formel - korrektur + nichtAbziehbar;
}
