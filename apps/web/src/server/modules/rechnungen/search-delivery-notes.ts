import { parseDateSearch } from "@haben/core";
import { desc, eq, or, sql } from "drizzle-orm";
import { likePattern, numberRank, unaccentIlike } from "../../../lib/search.ts";
import { db, schema } from "../../db/index.ts";
import { firstHits, searchPart } from "../../db/search-parts.ts";

export interface DeliveryNoteHit {
  id: string;
  number: string;
  issueDate: string;
  customer: string;
  /** null beim freien Lieferschein ohne Auftragsbestätigung (#390) */
  confirmationNumber: string | null;
}

/**
 * Festgeschriebene Lieferscheine für die Befehlspalette (#2479): Nummer, Kunde, Nummer der Auftragsbestätigung und Datum.
 * Entwürfe haben noch keine Nummer und bleiben draußen.
 */
export function deliveryNotesPart(query: string, limit: number) {
  const notes = schema.deliveryNotes;
  const pattern = likePattern(query);
  const queryDate = parseDateSearch(query);
  // Dieselben Ausdrücke wie die Indizes im Schema
  const customer = sql<string>`${notes.document} #>> '{buyer,name}'`;
  const confirmation = sql<string | null>`${notes.document} #>> '{reference,number}'`;
  return searchPart(
    { id: notes.id, number: notes.number, issueDate: notes.issueDate, customer, confirmationNumber: confirmation },
    (fields) =>
      db
        .select(fields)
        .from(notes)
        .where(
          or(
            unaccentIlike(notes.number, pattern),
            unaccentIlike(customer, pattern),
            unaccentIlike(confirmation, pattern),
            queryDate !== null ? eq(notes.issueDate, queryDate) : undefined,
          ),
        )
        .orderBy(numberRank(notes.number, query), desc(notes.issueDate), desc(notes.numberCounter))
        .limit(limit + 1),
    (rows): { hits: DeliveryNoteHit[]; more: boolean } => firstHits(rows, limit),
  );
}
