import { parseDateSearch } from "@haben/core";
import { and, desc, eq, isNotNull, or, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { inEinerVon, likePattern, numberRank, unaccentIlike } from "../../../lib/search.ts";
import { parseSuchbetrag } from "../../../lib/suchbetrag.ts";
import { type Fundstelle, fundstelleText } from "../../../lib/volltext.ts";
import { db, schema } from "../../db/index.ts";
import { firstHits, partsFor, runSearchParts, searchPart } from "../../db/search-parts.ts";
import { belegGrossPasst, belegZweitbetragPasst } from "../../db/suchbetraege.ts";
import {
  fundstelleFeld,
  fundstelleSql,
  suchformIlike,
  suchformMuster,
  textebeneAnfrage,
  textebeneFund,
  textebeneTrifft,
  volltextMuster,
} from "../../db/volltext.ts";
import { HERKUNFT_API_OCR } from "../textebene/index.ts";
import { keinBelegSql } from "./kein-beleg.ts";
import { inVorlageSql, vorlagegrundlageSql, vorlagegrundlageText } from "./vorlagegrundlage.ts";
import { recurringDocumentsPart } from "./search-recurring.ts";

export type { RecurringDocumentHit } from "./search-recurring.ts";

export interface DocumentHit {
  id: string;
  supplierName: string;
  invoiceNumber: string;
  filename: string;
  documentDate: string | null;
  gross: number | null;
  currency: string;
  status: typeof schema.documents.$inferSelect.status;
  cancelled: boolean;
  cancelledOn: string | null;
  lockedAt: Date | null;
  uploadedAt: Date;
  /** Aus einem Dauerbeleg angelegt (#3399) */
  recurringDocumentId: string | null;
  extractionStatus: typeof schema.documents.$inferSelect.extractionStatus;
  /** Laut KI gar kein Beleg, wie in der Liste „Kein Beleg?“ (#2353) */
  keinBeleg?: boolean;
  /** Vorlagegrundlage (#3298): abgelegt gespeichert, in Vorlage übernommen abgeleitet */
  abgelegtAm?: Date | null;
  abgelegtGrund?: string | null;
  inVorlage?: boolean;
  /** Wo der Treffer passt, wenn nur über Positionsbeschreibung, Notiz oder PDF, etwa „Position: Farbe für Objekt Nord“ */
  fundstelle: string | null;
}

const d = schema.documents;
const splits = schema.documentSplits;
const texte = schema.fileTexts;

/**
 * Ids der Belege nach Notiz und Positionsbeschreibung (#2075), jede Abfrage über ihren Trigramm-Index (schema.ts), und
 * nach der Textebene des PDFs über deren `tsvector`-Index (#2160)
 */
function documentTextIds(query: string, pattern: string) {
  const anfrage = textebeneAnfrage(query);
  return [
    db.select({ id: d.id }).from(d).where(unaccentIlike(d.note, pattern)),
    // Positionen einer Vorlagegrundlage sind ausgeblendet und werden nicht durchsucht (#3298)
    db
      .select({ id: splits.documentId })
      .from(splits)
      .where(
        and(
          unaccentIlike(splits.description, pattern),
          sql`not exists (select 1 from documents v where v.id = ${splits.documentId} and ${sql.raw(vorlagegrundlageText("v"))})`,
        ),
      ),
    ...(anfrage === null
      ? []
      : [
          db
            .select({ id: sql<string>`${texte.documentId}` })
            .from(texte)
            .where(textebeneTrifft(texte.text, anfrage)),
        ]),
  ];
}

/** Wo ein Beleg passt: erste passende Position, sonst die Notiz, sonst das PDF */
function documentFundstelle(query: string) {
  return (pattern: string) => {
    const position = db
      .select({ fund: sql`json_build_object('art', 'position', 'text', ${splits.description})` })
      .from(splits)
      // Der Query-Builder rendert `documents` unbenannt; `vorlagegrundlageSql` setzt den Tabellennamen ein
      .where(and(eq(splits.documentId, d.id), unaccentIlike(splits.description, pattern), sql`not ${vorlagegrundlageSql(d)}`))
      .orderBy(splits.position)
      .limit(1);
    const fund = fundstelleSql(pattern, position, [["notiz", d.note]]);
    const anfrage = textebeneAnfrage(query);
    if (anfrage === null) return fund;
    const pdf = db
      .select({ fund: textebeneFund(texte.text, query, sql`case when ${texte.source} = ${HERKUNFT_API_OCR} then 'ocr' else 'pdf' end`) })
      .from(texte)
      .where(and(eq(texte.documentId, d.id), textebeneTrifft(texte.text, anfrage)));
    return sql<Fundstelle | null>`coalesce(${fund}, (${pdf}))`;
  };
}

/** Belege, die über Positionsbeschreibung, Notiz oder die Textebene des PDFs passen, für die Belegliste */
export async function documentIdsByText(query: string): Promise<string[]> {
  const pattern = volltextMuster(query);
  if (pattern === null) return [];
  const rows = await db
    .select({ id: d.id })
    .from(d)
    .where(inEinerVon(d.id, documentTextIds(query, pattern)));
  return rows.map((row) => row.id);
}

/**
 * Bedingung der Belegsuche. Der Zweitbetrag rechnet je Beleg und steht deshalb als eigener Teil der Union neben den
 * Feldern. Texttreffer nur, wenn Lieferant, Nummer, Dateiname oder Betrag nichts treffen (#3360).
 */
function belegFilter(query: string, feld: SQL | undefined, zweitbetrag: SQL | undefined, muster: string | null) {
  const ids = (filter: SQL | undefined) => db.select({ id: d.id }).from(d).where(filter);
  const direkt = zweitbetrag ? [ids(feld), ids(zweitbetrag)] : [ids(feld)];
  if (muster === null) return zweitbetrag ? inEinerVon(d.id, direkt) : feld;
  const union = (abfragen: readonly SQLWrapper[]) =>
    sql.join(
      abfragen.map((abfrage) => sql`(${abfrage})`),
      sql` union `,
    );
  // CTE wertet die Felder einmal statt viermal aus
  return sql`${d.id} in (with direkt as materialized (${union(direkt)}) select id from direkt union all select id from (${union(documentTextIds(query, muster))}) text_treffer where not exists (select 1 from direkt))`;
}

/**
 * Belege für die Befehlspalette (#617): Lieferant, Belegnummer, Dateiname und Betrag; ab drei Zeichen Text auch
 * Positionsbeschreibung und Notiz (#2075) und die Textebene des PDFs (#2160)
 */
function documentsPart(query: string | { id: string }, limit: number) {
  const pattern = typeof query === "string" ? likePattern(query) : "";
  const queryRange = typeof query === "string" ? parseSuchbetrag(query) : null;
  const queryDate = typeof query === "string" ? parseDateSearch(query) : null;
  const muster = typeof query === "string" ? volltextMuster(query) : null;
  // Feldsuche ohne Punkt, Bindestrich und Leerzeichen („EON“ findet „E.ON“, #3360); bei Datum und Betrag bleibt sie wörtlich
  const suchMuster = typeof query === "string" ? suchformMuster(query) : null;
  const feld =
    typeof query === "string"
      ? or(
          ...(suchMuster !== null
            ? [suchformIlike(d.supplierName, suchMuster), suchformIlike(d.invoiceNumber, suchMuster), suchformIlike(d.filename, suchMuster)]
            : [unaccentIlike(d.supplierName, pattern), unaccentIlike(d.invoiceNumber, pattern), unaccentIlike(d.filename, pattern)]),
          queryRange !== null ? belegGrossPasst(queryRange) : undefined,
          ...(queryDate !== null ? [eq(d.documentDate, queryDate)] : []),
        )
      : undefined;
  const zweitbetrag = queryRange !== null ? belegZweitbetragPasst(queryRange) : undefined;
  const kurz = or(feld, zweitbetrag);
  return searchPart(
    {
      id: d.id,
      supplierName: d.supplierName,
      invoiceNumber: d.invoiceNumber,
      filename: d.filename,
      documentDate: d.documentDate,
      gross: d.gross,
      currency: d.currency,
      status: d.status,
      cancelled: isNotNull(schema.documentCancellations.documentId).mapWith(Boolean),
      extractionStatus: d.extractionStatus,
      /** Wie in der Liste „Kein Beleg?“ (#2353) */
      keinBeleg: keinBelegSql(d),
      abgelegtAm: d.abgelegtAm,
      abgelegtGrund: d.abgelegtGrund,
      inVorlage: inVorlageSql(d),
      cancelledOn: schema.documentCancellations.date,
      lockedAt: d.lockedAt,
      uploadedAt: d.uploadedAt,
      recurringDocumentId: d.recurringDocumentId,
      fundstelle: fundstelleFeld(kurz, muster, documentFundstelle(typeof query === "string" ? query : "")),
    },
    (fields) =>
      db
        .select(fields)
        .from(d)
        .leftJoin(schema.documentCancellations, eq(schema.documentCancellations.documentId, d.id))
        .where(typeof query === "string" ? belegFilter(query, feld, zweitbetrag, muster) : eq(d.id, query.id))
        .orderBy(...(typeof query === "string" ? [numberRank(d.invoiceNumber, query)] : []), desc(d.documentDate), desc(d.uploadedAt))
        .limit(limit + 1),
    (rows): { hits: DocumentHit[]; more: boolean } =>
      firstHits(
        rows.map(({ fundstelle, ...row }) => ({ ...row, fundstelle: fundstelle && typeof query === "string" ? fundstelleText(fundstelle, query) : null })),
        limit,
      ),
  );
}

/** Teile der gemeinsamen Abfrage der Belege, nur die gefragten Gruppen; eigene Funktion, damit ein Test ihren Plan prüft */
export function belegeSearchParts(query: string, groups: readonly string[], limit = 5) {
  return partsFor(groups, {
    documents: () => documentsPart(query, limit),
    recurringDocuments: () => recurringDocumentsPart(query, limit),
  });
}

/** Belege und Dauerbelege für die Befehlspalette in einer Abfrage, nur die gefragten Gruppen */
export function searchBelege(query: string, groups: readonly string[], limit = 5) {
  return runSearchParts(belegeSearchParts(query, groups, limit));
}

/** Ein Beleg für „Zuletzt angesehen“ in der Befehlspalette */
export async function searchDocuments(query: { id: string }, limit = 1): Promise<{ hits: DocumentHit[]; more: boolean }> {
  return (await runSearchParts({ documents: documentsPart(query, limit) })).documents;
}
