import {
  EXPENSE_CATEGORIES,
  kalenderjahr,
  kalenderjahrZeitraum,
  postenOf,
  resolveOwnAccount,
  type KostenstellenBetraege,
  type KostenstellenDatum,
  type Kontenrahmen,
} from "@haben/core";
import { and, asc, desc, eq, gte, inArray, isNull, lte, min, ne, not, or, sql, type SQLWrapper } from "drizzle-orm";
import { ERSTES_JAHR, LETZTES_JAHR } from "../../../lib/jahre.ts";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { today } from "../../today.ts";
import { listCostCenters } from "../kostenstellen/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { datumsbezug, zurBuchung, ZIELE, type Datumsbezug } from "./kostenstellen-datum.ts";
import { kostenstellenEuer } from "./kostenstellen-euer.ts";
import { reportYears } from "./reports.ts";

const KOSTEN_POSTEN = new Set(["materialaufwand", "personalaufwand", "abschreibungen", "sonstigeAufwendungen"]);
const ERTRAGS_POSTEN = new Set(["umsatzerloese", "sonstigeErtraege"]);
const EINTRAEGE_JE_SEITE = 50;

export interface KostenstellenZeitraum {
  /** Ohne Grenze zählt alles davor bzw. danach */
  von?: string | undefined;
  bis?: string | undefined;
  /** Filter: undefined heißt alle, "" ohne Kostenstelle */
  kost1?: string | undefined;
  kost2?: string | undefined;
  /** „alle“ für den Export: jede Buchung, auch ohne Filter */
  seite: number | "alle";
  /** Welches Datum über den Zeitraum entscheidet; ohne Angabe das Buchungsdatum */
  modus?: KostenstellenDatum;
}

type Filter = Pick<KostenstellenZeitraum, "kost1" | "kost2">;
type Stellen = Pick<KostenstellenBetraege, "kost1" | "kost2">;

const passt = (filter: string | undefined, code: string | null) => filter === undefined || code === (filter || null);
const gefiltert = <T extends Stellen>(zeilen: T[], { kost1, kost2 }: Filter) => zeilen.filter((z) => passt(kost1, z.kost1) && passt(kost2, z.kost2));
const vergleiche = (a: string | null, b: string | null) => (a ?? "").localeCompare(b ?? "", "de");

/** Eine Zeile je Kombination aus KOST1 und KOST2, „ohne“ zuerst */
function gruppen(werte: KostenstellenBetraege[]): KostenstellenBetraege[] {
  const summen = new Map<string, KostenstellenBetraege>();
  for (const { kost1, kost2, betrag, ertrag } of werte) {
    const key = JSON.stringify([kost1, kost2]);
    const gruppe = summen.get(key) ?? { kost1, kost2, betrag: 0, ertrag: 0 };
    gruppe.betrag += betrag;
    gruppe.ertrag += ertrag;
    summen.set(key, gruppe);
  }
  return [...summen.values()].sort((a, b) => vergleiche(a.kost1, b.kost1) || vergleiche(a.kost2, b.kost2));
}

/** Je Filter die Kostenstellen mit Beträgen (DESIGN.md), mit Namen aus den Stammdaten, ohne Stammsatz nur die Kennung */
function auswahl(stammdaten: Awaited<ReturnType<typeof listCostCenters>>, zeilen: Stellen[], gewaehlt: Filter) {
  const liste = (dimension: "kost1" | "kost2") => {
    // Eine gewählte Kennung bleibt mit Namen wählbar, auch ohne Beträge im Zeitraum
    const belegt = new Set([...zeilen.flatMap((z) => z[dimension] ?? []), ...(gewaehlt[dimension] ? [gewaehlt[dimension]] : [])]);
    const stamm = stammdaten.filter((k) => k.dimension === dimension && belegt.has(k.code));
    for (const k of stamm) belegt.delete(k.code);
    return [
      ...stamm.map((k) => ({ code: k.code, name: k.name, archiviert: Boolean(k.archivedAt) })),
      ...[...belegt].map((code) => ({ code, name: code, archiviert: false })),
    ].sort((a, b) => vergleiche(a.code, b.code));
  };
  return { kost1: liste("kost1"), kost2: liste("kost2") };
}

const zeigtBuchungen = ({ kost1, kost2, seite }: KostenstellenZeitraum) => seite === "alle" || kost1 !== undefined || kost2 !== undefined;

const jahreVonBis = (erstes: number, letztes: number) => Array.from({ length: letztes - erstes + 1 }, (_, i) => erstes + i);

/**
 * Die Kalenderjahre, deren EÜR der Zeitraum berührt. Ohne Grenzen („Alle“) ab dem Jahr vor den ersten Daten, denn eine
 * Zahlung bis 10. Januar kann dorthin gehören (§ 11 Abs. 2 Satz 2 EStG), ab der ältesten Anschaffung wegen der AfA und ab
 * dem ältesten Leasingwagen wegen der Privatnutzung.
 */
export async function euerJahre(von?: string, bis?: string, q: Db | Tx = db): Promise<number[]> {
  if (von && bis) return jahreVonBis(kalenderjahr(von), kalenderjahr(bis));
  const [anlage] = await q.select({ erste: min(schema.assets.acquisitionDate) }).from(schema.assets);
  const l = schema.leasedVehicles;
  const [wagen] = await q.select({ erste: min(sql<string>`coalesce(${l.openingDate}, ${l.leaseStart})`) }).from(l);
  const mitDaten = [...(await reportYears()), kalenderjahr(today())];
  const bestand = [anlage?.erste, wagen?.erste].flatMap((tag) => (tag ? kalenderjahr(tag) : []));
  const erstes = Math.min(Math.min(...mitDaten) - 1, ...bestand);
  return jahreVonBis(Math.max(erstes, ERSTES_JAHR), Math.min(Math.max(...mitDaten), LETZTES_JAHR));
}

/** Die EÜR-Zeilen je Jahr, neuestes zuerst: So stehen die Jahreswerte ohne Datum in dieser Reihenfolge am Ende */
async function euerZeilenDerJahre(von: string | undefined, bis: string | undefined, q: Db | Tx) {
  const jahre = (await euerJahre(von, bis, q)).reverse();
  const zeilen: Awaited<ReturnType<typeof kostenstellenEuer>> = [];
  for (const jahr of jahre) {
    const ganz = kalenderjahrZeitraum(jahr);
    const teil = await kostenstellenEuer(von && von > ganz.von ? von : ganz.von, bis && bis < ganz.bis ? bis : ganz.bis, q);
    zeilen.push(...teil.map((z) => (jahre.length > 1 && z.datum === null ? { ...z, text: `${z.text} ${jahr}` } : z)));
  }
  return zeilen;
}

async function nachEuer(zeitraum: KostenstellenZeitraum, q: Db | Tx) {
  const [roh, stammdaten] = await Promise.all([euerZeilenDerJahre(zeitraum.von, zeitraum.bis, q), listCostCenters(q)]);
  const zeilen = gefiltert(roh, zeitraum).map(({ art, betrag, ...z }) => ({
    ...z,
    betrag: art === "ausgabe" ? betrag : 0,
    ertrag: art === "einnahme" ? betrag : 0,
  }));
  const alle = roh.map(({ kost1, kost2 }) => ({ kost1, kost2, betrag: 0, ertrag: 0 }));
  const ergebnis = { gruppen: gruppen(zeilen), kombinationen: gruppen(alle).length, auswahl: auswahl(stammdaten, roh, zeitraum) };
  if (!zeigtBuchungen(zeitraum)) return { ...ergebnis, buchungen: [], weitere: false };
  const { seite } = zeitraum;
  const sortiert = zeilen.sort((a, b) => (b.datum ?? "").localeCompare(a.datum ?? "")).map((z, i) => ({ ...z, id: `euer-${i}` }));
  if (seite === "alle") return { ...ergebnis, buchungen: sortiert, weitere: false };
  const offset = (seite - 1) * EINTRAEGE_JE_SEITE;
  return { ...ergebnis, buchungen: sortiert.slice(offset, offset + EINTRAEGE_JE_SEITE), weitere: sortiert.length > offset + EINTRAEGE_JE_SEITE };
}

/** 0480/0670 ist bei Kategorie „Hardware“ direkter GWG-Aufwand, bei einer Anlage dagegen Bestandskonto (wie journal-euer.ts). */
function kostenFilter({ von, bis }: Pick<KostenstellenZeitraum, "von" | "bis">, { datum }: Datumsbezug) {
  const l = schema.journalLines;
  const e = schema.journalEntries;
  const gwgKonto = or(
    and(eq(e.kontenrahmen, "SKR03"), eq(l.account, EXPENSE_CATEGORIES.hardware.SKR03)),
    and(eq(e.kontenrahmen, "SKR04"), eq(l.account, EXPENSE_CATEGORIES.hardware.SKR04)),
  );
  const istAnlageBeleg = sql`exists (select 1 from ${schema.documents} d where d.id = ${e.sourceId} and ${belegKategorieSql(sql`d.id`, sql`d.category`)} = 'anlage')`;
  const ohneAnlageGwg = or(not(gwgKonto!), and(ne(e.sourceType, "asset"), or(ne(e.sourceType, "document"), not(istAnlageBeleg))));
  return and(von ? gte(datum, von) : undefined, bis ? lte(datum, bis) : undefined, ne(e.sourceType, "eroeffnung"), ohneAnlageGwg);
}

function erfolgsart(kontenrahmen: Kontenrahmen, sachkonto: string): "betrag" | "ertrag" | null {
  const posten = postenOf(kontenrahmen, sachkonto) ?? "";
  if (sachkonto === EXPENSE_CATEGORIES.kfzSteuer[kontenrahmen] || sachkonto === EXPENSE_CATEGORIES.hardware[kontenrahmen] || KOSTEN_POSTEN.has(posten)) {
    return "betrag";
  }
  return ERTRAGS_POSTEN.has(posten) ? "ertrag" : null;
}

/** Aufwand steht positiv im Soll, Ertrag positiv im Haben */
const betraege = (art: "betrag" | "ertrag", saldo: number) => ({ betrag: art === "betrag" ? saldo : 0, ertrag: art === "ertrag" ? -saldo : 0 });

const nachStelle = (spalte: SQLWrapper, filter: string | undefined) => (filter === undefined ? undefined : filter === "" ? isNull(spalte) : eq(spalte, filter));

/** Die Summen je Kontenrahmen, Konto, KOST1 und KOST2, nur Aufwands- und Ertragskonten */
async function erfolgsZeilen(zeitraum: Pick<KostenstellenZeitraum, "von" | "bis">, bezug: Datumsbezug, q: Db | Tx, nurFestgeschrieben = false) {
  const l = schema.journalLines;
  const e = schema.journalEntries;
  const abfrage = q
    .select({
      kontenrahmen: e.kontenrahmen,
      konto: l.account,
      kost1: l.kost1,
      kost2: l.kost2,
      saldo: sql<number>`sum(${l.debit} - ${l.credit})`.mapWith(Number),
    })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(and(kostenFilter(zeitraum, bezug), nurFestgeschrieben ? sql`${e.lockedAt} is not null` : undefined))
    .groupBy(e.kontenrahmen, l.account, l.kost1, l.kost2)
    .$dynamic();
  const [roh, skr03, skr04] = await Promise.all([
    bezug.tabelle ? abfrage.innerJoin(bezug.tabelle, zurBuchung) : abfrage,
    loadOwnAccountParents("SKR03", q),
    loadOwnAccountParents("SKR04", q),
  ]);
  const eigeneKonten = { SKR03: skr03, SKR04: skr04 };
  return roh.flatMap(({ saldo, ...zeile }) => {
    const { kontenrahmen, konto } = zeile;
    const art = erfolgsart(kontenrahmen, resolveOwnAccount(kontenrahmen, konto, eigeneKonten[kontenrahmen]));
    return art ? [{ ...zeile, art, ...betraege(art, saldo) }] : [];
  });
}

function passendeKonten(passende: Awaited<ReturnType<typeof erfolgsZeilen>>) {
  const l = schema.journalLines;
  const e = schema.journalEntries;
  return (["SKR03", "SKR04"] as const).flatMap((rahmen) => {
    const nummern = passende.filter((z) => z.kontenrahmen === rahmen).map((z) => z.konto);
    return nummern.length ? [and(eq(e.kontenrahmen, rahmen), inArray(l.account, [...new Set(nummern)]))] : [];
  });
}

/** Ist-Kosten und Bericht verwenden dieselben Aufwandskonten, einschließlich eigener Konten und direkter GWG. */
export async function gebuchteIstKosten(
  zeitraum: Pick<KostenstellenZeitraum, "von" | "bis" | "kost1" | "kost2">,
  limit: number,
  danach?: { datum: string; id: string },
  q: Db | Tx = db,
) {
  const l = schema.journalLines;
  const e = schema.journalEntries;
  const d = schema.documents;
  const bezug = datumsbezug("buchung");
  const erfolg = await erfolgsZeilen(zeitraum, bezug, q, true);
  const konten = passendeKonten(erfolg.filter((z) => z.art === "betrag"));
  if (konten.length === 0) return [];
  return q
    .select({
      id: l.id,
      entryId: e.id,
      bookingDate: e.date,
      kost1: l.kost1,
      kost2: l.kost2,
      amount: sql<number>`${l.debit} - ${l.credit}`.mapWith(Number),
      documentId: d.id,
      reversesEntryId: e.reversesId,
      replacesDocumentId: d.replacesDocumentId,
    })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .leftJoin(sql`(${ZIELE}) quelle`, sql`quelle.entry_id = ${e.id}`)
    .leftJoin(schema.assets, and(eq(e.sourceType, "asset"), eq(schema.assets.id, e.sourceId)))
    .leftJoin(d, sql`${d.id} = coalesce(quelle.document_id, ${schema.assets.documentId})`)
    .where(
      and(
        kostenFilter(zeitraum, bezug),
        sql`${e.lockedAt} is not null`,
        nachStelle(l.kost1, zeitraum.kost1),
        nachStelle(l.kost2, zeitraum.kost2),
        or(...konten),
        danach ? sql`(${e.date}, ${l.id}) > (${danach.datum}::date, ${danach.id}::uuid)` : undefined,
      ),
    )
    .orderBy(asc(e.date), asc(l.id))
    .limit(limit);
}

/** Die einzelnen Buchungszeilen der gefilterten Summen, neueste zuerst */
async function buchungszeilen(zeitraum: KostenstellenZeitraum, bezug: Datumsbezug, passende: Awaited<ReturnType<typeof erfolgsZeilen>>, q: Db | Tx) {
  const l = schema.journalLines;
  const e = schema.journalEntries;
  const { kost1, kost2, seite } = zeitraum;
  const arten = new Map(passende.map((z) => [`${z.kontenrahmen} ${z.konto}`, z.art]));
  const konten = passendeKonten(passende);
  if (konten.length === 0) return { buchungen: [], weitere: false };
  const abfrage = q
    .select({
      id: l.id,
      buchungId: e.id,
      datum: sql<string>`${bezug.datum}::text`,
      buchungsdatum: e.date,
      text: e.description,
      kontenrahmen: e.kontenrahmen,
      konto: l.account,
      kost1: l.kost1,
      kost2: l.kost2,
      saldo: sql<number>`${l.debit} - ${l.credit}`.mapWith(Number),
    })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(and(kostenFilter(zeitraum, bezug), nachStelle(l.kost1, kost1), nachStelle(l.kost2, kost2), or(...konten)))
    .orderBy(desc(bezug.datum), desc(e.createdAt), asc(l.id))
    .$dynamic();
  if (bezug.tabelle) abfrage.innerJoin(bezug.tabelle, zurBuchung);
  const zeilen = await (seite === "alle" ? abfrage : abfrage.limit(EINTRAEGE_JE_SEITE + 1).offset((seite - 1) * EINTRAEGE_JE_SEITE));
  const sichtbar = seite === "alle" ? zeilen : zeilen.slice(0, EINTRAEGE_JE_SEITE);
  return {
    buchungen: sichtbar.map(({ saldo, kontenrahmen, ...b }) => ({
      ...b,
      ...betraege(arten.get(`${kontenrahmen} ${b.konto}`)!, saldo),
      belegId: null,
    })),
    weitere: zeilen.length > sichtbar.length,
  };
}

/** Aufwand und Ertrag je Kombination aus KOST1 und KOST2 mit den Buchungen dazu, auch Korrekturen und unzugeordnete Buchungen. */
export async function kostenstellenBericht(zeitraum: KostenstellenZeitraum, q: Db | Tx = db) {
  if (zeitraum.modus === "euer") return nachEuer(zeitraum, q);
  const bezug = datumsbezug(zeitraum.modus ?? "buchung");
  const [erhebliche, stammdaten] = await Promise.all([erfolgsZeilen(zeitraum, bezug, q), listCostCenters(q)]);
  const passende = gefiltert(erhebliche, zeitraum);
  const kombinationen = gruppen(erhebliche).length;
  const ergebnis = { gruppen: gruppen(passende), kombinationen, auswahl: auswahl(stammdaten, erhebliche, zeitraum) };
  if (!zeigtBuchungen(zeitraum)) return { ...ergebnis, buchungen: [], weitere: false };
  return { ...ergebnis, ...(await buchungszeilen(zeitraum, bezug, passende, q)) };
}
