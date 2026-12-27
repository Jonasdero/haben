import {
  ACCOUNTS,
  carriesForward,
  isSaldenvortrag,
  istDatevSteuerkonto,
  istOffenerPostenKonto,
  mitFaelligerUst,
  ustVerrechnungskonten,
  type EuerAusJournal,
  type EuerJournalZeile,
  type Kontenrahmen,
  type TaxShare,
  resolveOwnAccount,
  zeilenImKontenrahmen,
} from "@haben/core";
import { and, asc, type Column, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";

/*
 * Buchungen aus dem Journal für die EÜR (euer-journal.ts, euer-formel.ts), gesammelt geladen: Was die EÜR je Rechnung
 * bzw. Beleg braucht, kommt für alle Posten des Jahres in wenigen Abfragen statt in einigen je Posten (#542, Schritt 9).
 */

export type Zeile = EuerJournalZeile;

export interface Buchung {
  id: string;
  date: string;
  reversesId: string | null;
  kontenrahmen: Kontenrahmen;
  sourceType: string;
  sourceId: string;
  beschreibung?: string;
  zeilen: Zeile[];
  /** Position der Buchung im Audit-Log: daran richtet sich die Reihenfolge von Zahlungen und Verrechnungen (#877) */
  position?: number;
  /** Ausgleich einer Rechnung: sein gespeicherter Anteil (tax_shares); fehlt ohne Anteil zu dieser Rechnung */
  anteile?: readonly TaxShare[];
  /** Ausgleich einer Rechnung: der Zeitpunkt seines Schritts; eine Zahlung und der mit ihr ausgebuchte Rest haben denselben */
  schritt?: string;
  /** Datum im Journal, wenn die EÜR die Buchung an einem anderen Tag zählt (verschobeneBuchungen); sonst gleich `date` */
  buchungsdatum?: string;
}

/**
 * Dieselben Zeilen mit den Konten des Kontenrahmens `kr`: Nach einem Wechsel zum Jahreswechsel buchen Korrektur, Aufhebung und
 * Storno zu einer alten Rechnung im neuen Rahmen. Lässt sich ein Konto nicht eindeutig übertragen, bleibt alles, wie es ist.
 */
export function imKontenrahmen<T extends { kontenrahmen: Kontenrahmen; zeilen: Zeile[] }>(kr: Kontenrahmen, von: T): T {
  const zeilen = von.kontenrahmen === kr ? null : zeilenImKontenrahmen(von.kontenrahmen, kr, von.zeilen);
  return zeilen ? { ...von, kontenrahmen: kr, zeilen } : von;
}

/**
 * Empfängt, was eine Buchung bzw. eine Verrechnung (#274, `sourceType` „verrechnung“) in der EÜR bewirkt, mit der Rechnung bzw.
 * dem Beleg, den sie ausgleicht: die Grundlage der BWA nach Zufluss und Abfluss (#1380)
 */
export type EuerBeitraege = (
  buchung: Pick<Buchung, "id" | "date" | "buchungsdatum" | "kontenrahmen" | "sourceType" | "sourceId" | "zeilen" | "beschreibung"> & {
    invoiceId: string | null;
    documentId: string | null;
  },
  beitrag: EuerAusJournal,
) => void;

/**
 * Meldet die Wirkung einer Buchung dem Sammler der BWA, falls es einen gibt, mit ihrem Ausgleich und der Umsatzsteuer auf dem Konto der
 * fälligen Steuer (mitFaelligerUst); gibt sie unverändert zurück
 */
export function melden(
  beitraege: EuerBeitraege | undefined,
  b: Buchung,
  ziel: { invoiceId: string | null; documentId: string | null } | undefined,
  beitrag: EuerAusJournal,
): EuerAusJournal {
  beitraege?.(
    { ...b, invoiceId: ziel?.invoiceId ?? null, documentId: ziel?.documentId ?? null },
    beitrag.konten ? { ...beitrag, konten: mitFaelligerUst(beitrag.konten) } : beitrag,
  );
  return beitrag;
}

/** Wie melden für eine Verrechnung (#274): Sie gleicht den Beleg aus; der Rahmen ist der der Firma */
export function meldenVerrechnung(
  beitraege: EuerBeitraege | undefined,
  v: { id: string; date: string; dokumentId: string },
  kontenrahmen: Kontenrahmen,
  beitrag: EuerAusJournal,
): EuerAusJournal {
  // Ohne eigene Zeilen: Die Verrechnung führt über ihren Beleg, nicht ins Kontenblatt
  beitraege?.(
    { id: v.id, date: v.date, kontenrahmen, sourceType: "verrechnung", sourceId: v.id, zeilen: [], invoiceId: null, documentId: v.dokumentId },
    beitrag,
  );
  return beitrag;
}

/** Höchstzahl der IDs je Abfrage mit inArray; PostgreSQL nimmt höchstens 65 535 Parameter je Abfrage */
export const BLOCK = 5000;

/** Teilt `ids` in Blöcke von höchstens BLOCK */
export function bloecke<T>(ids: T[]): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < ids.length; i += BLOCK) result.push(ids.slice(i, i + BLOCK));
  return result;
}

function zusammenfassen(erste: Zeile, weitere: Zeile) {
  const teile = (z: Zeile) => z.kostenanteile ?? [{ kost1: null, kost2: null, betrag: z.debit - z.credit }];
  if (erste.kostenanteile || weitere.kostenanteile) erste.kostenanteile = [...teile(erste), ...teile(weitere)];
  erste.debit += weitere.debit;
  erste.credit += weitere.credit;
}

/** Text nach Zeichencode, damit die Reihenfolge nicht von der Sortierregel der Datenbank abhängt */
const nachCode = (spalte: Column) => sql`${spalte} collate "C"`;

/**
 * Feste Reihenfolge der Zeilen einer Buchung, nach ihrem Inhalt (#3437): Die Zeilen tragen keine Nummer, nur eine zufällige ID.
 * An der Reihenfolge hängt, welche von gleich hohen Zeilen den Rundungscent einer Teilzahlung bekommt (zahlungsStand) und auf
 * welche von mehreren Zeilen desselben Kontos eine Verrechnung geht (restNachVerrechnungen).
 *
 * Haben vor Soll: Eine Umbuchung zwischen „Umsatzsteuer“ und „nicht fällig“ hat zwei gleich hohe Zeilen, deren Konten in SKR03
 * und SKR04 umgekehrt liegen. Danach das höhere Konto: Bei Erlösen und Steuer gehört es in beiden Rahmen zum höheren Satz, der
 * auch in den Nebenbüchern vorn steht (paidTaxShares). Zeilen, die in allen Spalten gleich sind, sind austauschbar, ohne die ID.
 * Wer Journalzeilen selbst lädt und mit zahlungsAnteil aufteilt, sortiert ebenso, sonst liegt der Cent woanders als in der EÜR.
 */
export const zeilenfolge = (l: typeof schema.journalLines) => [
  asc(sql`${l.debit} > 0`),
  desc(nachCode(l.account)),
  asc(nachCode(l.taxCode)),
  asc(l.euerGruppierung),
  asc(nachCode(l.kost1)),
  asc(nachCode(l.kost2)),
  asc(l.debit),
  asc(l.credit),
];

/** Buchungen mit ihren Zeilen: nach Datum, Anlage und ID, darin die Zeilen nach `zeilenfolge` */
export async function buchungen(q: Db | Tx, where: SQL | undefined, mitKostenstellen = false): Promise<Buchung[]> {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const rows = await q
    .select({
      id: e.id,
      date: e.date,
      reversesId: e.reversesId,
      kontenrahmen: e.kontenrahmen,
      sourceType: e.sourceType,
      sourceId: e.sourceId,
      beschreibung: e.description,
      account: l.account,
      debit: l.debit,
      credit: l.credit,
      taxCode: l.taxCode,
      euerGruppierung: l.euerGruppierung,
      kost1: l.kost1,
      kost2: l.kost2,
    })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(where)
    .orderBy(asc(e.date), asc(e.createdAt), asc(e.id), ...zeilenfolge(l));
  const byId = new Map<string, Buchung>();
  const kontenDerGegenbuchung = new Map<string, string[]>();
  // Kostenstellen teilen Buchungszeilen für Journal und DATEV. Für die EÜR bleiben diese Centbeträge vor der Rundung
  // einer Teilzahlung oder der 70-%-Grenze der Bewirtung in derselben ursprünglichen Zeile.
  const gruppen = new Map<string, Zeile>();
  for (const r of rows) {
    // Beim Vergleich mit dem ursprünglichen Kontenrahmen zählt jede tatsächlich gebuchte Zeile.
    if (r.reversesId) {
      const konten = kontenDerGegenbuchung.get(r.id) ?? [];
      konten.push(r.account);
      kontenDerGegenbuchung.set(r.id, konten);
    }
    let b = byId.get(r.id);
    if (!b) {
      b = {
        id: r.id,
        date: r.date,
        reversesId: r.reversesId,
        kontenrahmen: r.kontenrahmen as Kontenrahmen,
        sourceType: r.sourceType,
        sourceId: r.sourceId,
        ...(mitKostenstellen ? { beschreibung: r.beschreibung } : {}),
        zeilen: [],
      };
      byId.set(r.id, b);
    }
    const z: Zeile = { account: r.account, debit: r.debit, credit: r.credit, taxCode: r.taxCode };
    if (mitKostenstellen && (r.kost1 !== null || r.kost2 !== null)) {
      z.kostenanteile = [{ kost1: r.kost1, kost2: r.kost2, betrag: r.debit - r.credit }];
    }
    if (r.euerGruppierung !== null) {
      const key = JSON.stringify([r.id, r.euerGruppierung, r.account, r.taxCode]);
      const erste = gruppen.get(key);
      if (erste) {
        zusammenfassen(erste, z);
        continue;
      }
      gruppen.set(key, z);
    }
    b.zeilen.push(z);
  }
  await gleicheAlteGegenbuchungenAb(q, byId, kontenDerGegenbuchung);
  // Eigene Sachkonten (#270): Die EÜR rechnet nach Kontonummer, ein eigenes Konto zählt dort wie das seiner Elternkategorie
  const eigene = new Map<Kontenrahmen, Awaited<ReturnType<typeof loadOwnAccountParents>>>();
  for (const b of byId.values()) {
    if (!eigene.has(b.kontenrahmen)) eigene.set(b.kontenrahmen, await loadOwnAccountParents(b.kontenrahmen, q));
    const parents = eigene.get(b.kontenrahmen)!;
    if (parents.size > 0) b.zeilen = b.zeilen.map((z) => ({ ...z, account: resolveOwnAccount(b.kontenrahmen, z.account, parents) }));
  }
  return [...byId.values()];
}

async function gleicheAlteGegenbuchungenAb(q: Db | Tx, byId: ReadonlyMap<string, Buchung>, kontenDerGegenbuchung: ReadonlyMap<string, string[]>) {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  // Bis #570 übernahm das Storno einer Bareinnahme bzw. das Aufheben einer Ausbuchung nach einem Wechsel des Kontenrahmens
  // die Kontonummern der aufgehobenen Buchung unverändert; solche Gegenbuchungen gehören zum Kontenrahmen der aufgehobenen.
  // Seitdem bucht die Gegenbuchung mit den Konten des neuen Rahmens und bleibt, wie sie ist.
  const aufgehoben = [...new Set([...byId.values()].flatMap((b) => (b.reversesId ? [b.reversesId] : [])))];
  if (aufgehoben.length > 0) {
    const original = new Map<string, { kontenrahmen: Kontenrahmen; konten: string[] }>();
    for (const block of bloecke(aufgehoben)) {
      for (const r of await q
        .select({ id: e.id, kontenrahmen: e.kontenrahmen, account: l.account })
        .from(l)
        .innerJoin(e, eq(e.id, l.entryId))
        .where(inArray(e.id, block))) {
        const o = original.get(r.id) ?? { kontenrahmen: r.kontenrahmen as Kontenrahmen, konten: [] };
        o.konten.push(r.account);
        original.set(r.id, o);
      }
    }
    const gleich = (x: string[], y: string[]) => x.length === y.length && [...x].sort().join() === [...y].sort().join();
    for (const b of byId.values()) {
      const o = b.reversesId ? original.get(b.reversesId) : undefined;
      if (o && o.kontenrahmen !== b.kontenrahmen && gleich(o.konten, kontenDerGegenbuchung.get(b.id) ?? [])) b.kontenrahmen = o.kontenrahmen;
    }
  }
}

/** Importierte Buchung, die nur Bestände vorträgt: gegen ein Saldenvortragskonto (9000 bis 9009) und ohne Erfolgskonto */
export const istImportVortrag = (b: Buchung): boolean =>
  b.sourceType === "import" && b.zeilen.some((z) => isSaldenvortrag(z.account)) && b.zeilen.every((z) => carriesForward(b.kontenrahmen, z.account));

/** Vorgetragene Umsatzsteuersalden sind keine Zahlung. Ein offener Posten derselben Buchung bleibt für seinen Ausgleich erhalten. */
export function ohneVorgetrageneUst(b: Buchung): Zeile[] {
  if (!istImportVortrag(b)) return b.zeilen;
  const abrechnung = ustVerrechnungskonten(b.kontenrahmen);
  return b.zeilen.filter((z) => !abrechnung.includes(z.account) && !istDatevSteuerkonto(b.kontenrahmen, z.account));
}

/** Zeile auf Forderungen, Verbindlichkeiten oder einem Personenkonto aus einem Belegimport (#2777): wirkt erst mit der Zahlung */
export const offenerPosten = (kr: Kontenrahmen, z: Zeile) => istOffenerPostenKonto(kr, z.account);

/** Fügt `b` der Liste unter `key` an */
export function anhaengen<T>(map: Map<string, T[]>, key: string, b: T) {
  const liste = map.get(key);
  if (liste) liste.push(b);
  else map.set(key, [b]);
}

/** Position der Buchungen im Audit-Log (ID des INSERT) */
export async function positionen(q: Db | Tx, ids: string[]): Promise<Map<string | null, number>> {
  const log = schema.auditLog;
  const result = new Map<string | null, number>();
  for (const block of bloecke(ids))
    for (const r of await q
      .select({ rowId: log.rowId, id: log.id })
      .from(log)
      .where(and(eq(log.tableName, "journal_entries"), eq(log.action, "INSERT"), inArray(log.rowId, block))))
      result.set(r.rowId, r.id);
  return result;
}

/**
 * Stellt Buchungen vom selben Tag in die Reihenfolge, in der sie entstanden sind: Storno und Aufhebung einer Verrechnung in
 * einer Transaktion haben dasselbe created_at, danach entschiede die zufällige ID der Buchung (#3437).
 */
async function nachEntstehung(q: Db | Tx, listen: Buchung[][]) {
  const amSelbenTag = listen.filter((liste) => liste.some((b, i) => b.date === liste[i - 1]?.date));
  const position = await positionen(
    q,
    amSelbenTag.flatMap((liste) => liste.map((b) => b.id)),
  );
  // Fehlen die Einträge im Audit-Log (nicht vorgesehen), bleibt die Reihenfolge von `buchungen`
  for (const liste of amSelbenTag) liste.sort((a, b) => (a.date === b.date ? (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0) : a.date < b.date ? -1 : 1));
}

/**
 * Buchungen je Rechnung bzw. Beleg (Herkunft `typ`), je ID nach Datum und Entstehung. Alle Buchungen einer ID stehen im
 * selben Block, die Reihenfolge ist deshalb dieselbe wie mit einer Abfrage je ID.
 */
export async function buchungenJe(
  q: Db | Tx,
  typ: "invoice" | "document" | "freigabe",
  ids: string[],
  { mitKostenstellen = false, vorDatum }: { mitKostenstellen?: boolean; vorDatum?: string } = {},
): Promise<Map<string, Buchung[]>> {
  const e = schema.journalEntries;
  const result = new Map<string, Buchung[]>();
  for (const block of bloecke([...new Set(ids)]))
    for (const b of await buchungen(q, and(eq(e.sourceType, typ), inArray(e.sourceId, block), vorDatum ? lt(e.date, vorDatum) : undefined), mitKostenstellen))
      anhaengen(result, b.sourceId, b);
  await nachEntstehung(q, [...result.values()]);
  return result;
}

/**
 * Das Zwischenkonto der noch nicht abziehbaren Vorsteuer (SKR03 1548, SKR04 1434; #693, #786) zählt wie die Vorsteuer: In
 * der EÜR ist gezahlte Vorsteuer Betriebsausgabe im Jahr der Zahlung (§ 11 Abs. 2 EStG), gleich, ob sie bis zur Ausführung
 * geparkt ist. Die Umbuchung vom Zwischenkonto auf die Vorsteuer (Freigabe, Zahlung vor der Ausführung) hebt sich so auf;
 * eine Zahlung zieht ihren Anteil an der geparkten Steuer, gerundet wie die Steuer der Nebenbücher (zahlungsStand).
 * Die geparkte Steuer nach § 13b (#2181) zählt ebenso wie die entstandene: die Vorsteuer § 13b auf dem Zwischenkonto wie
 * SKR03 1577 / SKR04 1407, die Umsatzsteuer „in Folgeperiode fällig“ wie 1787 / 3837. So ist die EÜR dieselbe wie ohne
 * Parken (journal-euer.ts: die Steuer nach § 13b ist keine Ausgabe, nur ihr privater Teil zählt als Umsatzsteuer).
 * Liefert die Zeilen ohne Forderungen und Verbindlichkeiten (offenerPosten).
 */
export function zwischenkontoAlsVorsteuer(kr: Kontenrahmen, zeilen: readonly Zeile[]): Zeile[] {
  const a = ACCOUNTS[kr];
  const konto = (z: Zeile) => {
    if (z.account === a.ustRcNochNichtEntstanden) return a.ustRc;
    if (z.account !== a.vorsteuerNochNichtAbziehbar) return z.account;
    return z.taxCode === "VSt13b" ? a.vorsteuerRc : a.vorsteuer[1900];
  };
  return zeilen.filter((z) => !offenerPosten(kr, z)).map((z) => ({ ...z, account: konto(z) }));
}
