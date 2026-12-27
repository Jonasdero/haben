import type { Kontenrahmen } from "@haben/core";
import { and, desc, eq, sql } from "drizzle-orm";
import { belegAufteilungSql, belegKategorieSql, belegKontoSql } from "../../db/beleg-kategorie.ts";
import { db, schema } from "../../db/index.ts";
import { belegSuchbetraege } from "../../db/suchbetraege.ts";
import { belegeImZeitraum, filterBelege, offeneBelegeImZeitraum, sortiere, sucheBelege, type BelegAuswahl } from "../../../lib/belegliste.ts";
import { rechnungsReferenzSql } from "./e-rechnung-referenzen.ts";
import { moeglicheDubletten } from "./gleiche-nummer.ts";
import { keinBelegSql } from "./kein-beleg.ts";
import { belegKursMonat } from "./kurs.ts";
import { documentIdsByText } from "./search.ts";
import { angekuendigterAbschlagSql, inVorlageSql } from "./vorlagegrundlage.ts";
import { mitZahlungsstand } from "./zahlungsstand-liste.ts";

/** Höchstens so viele Zeilen schickt die Belegliste an den Browser, wie die Umsatzliste der Bank (#2118) */
export const BELEGLISTE_GRENZE = 500;

/** Auswahl der REST-API und des KI-Assistenten; jede Angabe muss genau passen */
export interface DocumentListFilter {
  status?: "neu" | "gebucht" | "wartend";
  /** Bezahlung am Beleg, für den Hinweis der Kasse auf ungebuchte Barbelege (#3363) */
  payment?: "kasse";
  externalSource?: string;
  externalId?: string;
  /** Bestellnummer (BT-13) und Lieferscheinnummer (BT-16), nur an E-Rechnungen (#3498) */
  buyerOrderReference?: string;
  despatchAdviceReference?: string;
}

const listFilter = ({ status, payment, externalSource, externalId, buyerOrderReference, despatchAdviceReference }: DocumentListFilter) =>
  and(
    // Unter `neu` („Zu prüfen“) stehen keine Vorlagegrundlagen: abgelegt oder in Vorlage übernommen (#3298)
    status
      ? and(
          eq(schema.documents.status, status),
          status === "neu" ? sql`${schema.documents.abgelegtAm} is null and not ${inVorlageSql(schema.documents)}` : undefined,
        )
      : undefined,
    payment ? eq(schema.documents.payment, payment) : undefined,
    externalSource ? eq(schema.documents.externalSource, externalSource) : undefined,
    externalId ? eq(schema.documents.externalId, externalId) : undefined,
    buyerOrderReference ? eq(rechnungsReferenzSql("buyerOrderReference"), buyerOrderReference) : undefined,
    despatchAdviceReference ? eq(rechnungsReferenzSql("despatchAdviceReference"), despatchAdviceReference) : undefined,
  );

/** Belege in der Reihenfolge der Liste, auf Wunsch nur eine Seite davon (REST-API, KI-Assistent: `limit` und `offset` in SQL) */
export async function listDocuments(filter: DocumentListFilter = {}, seite?: { limit: number; offset: number }) {
  const query = db
    .select({
      id: schema.documents.id,
      filename: schema.documents.filename,
      mimeType: schema.documents.mimeType,
      sha256: schema.documents.sha256,
      status: schema.documents.status,
      /** Vorlagegrundlage (#3298): abgelegt gespeichert, in Vorlage übernommen abgeleitet */
      abgelegtAm: schema.documents.abgelegtAm,
      abgelegtGrund: schema.documents.abgelegtGrund,
      inVorlage: inVorlageSql(schema.documents),
      extractedBy: schema.documents.extractedBy,
      extractionStatus: schema.documents.extractionStatus,
      keinBeleg: keinBelegSql(schema.documents),
      /** Hinweis „angekündigter Abschlag“ für „Abschlag“ in der Betragsspalte (#3398); wie „In Vorlage“ auch bei laufender Neuauslesung (#3386) */
      angekuendigterAbschlag: angekuendigterAbschlagSql(schema.documents, true),
      supplierName: schema.documents.supplierName,
      invoiceNumber: schema.documents.invoiceNumber,
      documentDate: schema.documents.documentDate,
      /** Die eine Kategorie der Positionen (#1975), beim Altbestand die am Beleg; null bei mehreren */
      category: belegKategorieSql(schema.documents.id, schema.documents.category),
      /** Eigenes Sachkonto (#270): Nummer und Name statt des Kontos der Kategorie; null ohne eigenes Konto */
      ownAccount: belegKontoSql(schema.documents.id, schema.documents.ownAccountId),
      /** Zahl der Positionen bei mehreren Kategorien (#271); 0 = eine Kategorie gilt für den ganzen Beleg */
      splitCount: belegAufteilungSql(schema.documents.id),
      gross: schema.documents.gross,
      ...belegSuchbetraege,
      currency: schema.documents.currency,
      externalSource: schema.documents.externalSource,
      externalId: schema.documents.externalId,
      lockedAt: schema.documents.lockedAt,
      uploadedAt: schema.documents.uploadedAt,
      /** Aus einem Dauerbeleg angelegt */
      recurringDocumentId: schema.documents.recurringDocumentId,
      /** Storniert am (#237); der Beleg bleibt gebucht */
      cancelledOn: schema.documentCancellations.date,
      /** Was den Monat des Kurses bestimmt, für den Status „wartend“ */
      serviceFrom: schema.documents.serviceFrom,
      serviceTo: schema.documents.serviceTo,
      reverseCharge: schema.documents.reverseCharge,
    })
    .from(schema.documents)
    .leftJoin(schema.documentCancellations, eq(schema.documentCancellations.documentId, schema.documents.id))
    .where(listFilter(filter))
    // Nur nach dem Hochladen, der neueste oben: Ändert sich der Status (ausgelesen, gebucht), bleibt die Zeile, wo sie ist (#1735)
    .orderBy(desc(schema.documents.uploadedAt), desc(schema.documents.id))
    .$dynamic();
  const rows = await (seite ? query.limit(seite.limit).offset(seite.offset) : query);
  // Wartend: der Monat, auf dessen Kurs der Beleg wartet, für den Hinweis am Status
  return rows.map(({ serviceFrom, serviceTo, reverseCharge, ...row }) => ({
    ...row,
    kursMonat: row.status === "wartend" ? belegKursMonat({ documentDate: row.documentDate, serviceFrom, serviceTo, reverseCharge }) : null,
  }));
}

/** Zahl der Belege zur Auswahl, wie `listDocuments` ohne Seite sie lieferte */
export async function countDocuments(filter: DocumentListFilter = {}): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.documents).where(listFilter(filter));
  return row?.n ?? 0;
}

/** Alle Belege und davon die nach Status und Zeitraum, noch ohne Suche */
async function gefilterteBelege(auswahl: BelegAuswahl) {
  // Mit Zahlungsstand vor Filter und Sortierung: Die Liste sortiert nach dem Wort, das die Zelle zeigt (#2187)
  const alle = await mitZahlungsstand(await listDocuments());
  const gefiltert = auswahl.status === "unvollstaendig" ? offeneBelegeImZeitraum(alle, auswahl) : belegeImZeitraum(filterBelege(alle, auswahl.status), auswahl);
  return { alle, gefiltert };
}

type Belegzeilen = Awaited<ReturnType<typeof gefilterteBelege>>["gefiltert"];

async function gesuchteBelege(belege: Belegzeilen, suche: string, { sort, dir }: BelegAuswahl, kontenrahmen: Kontenrahmen): Promise<Belegzeilen> {
  const nachText = await documentIdsByText(suche);
  return sortiere(sucheBelege(belege, suche, new Set(nachText)), sort, dir ?? "ab", kontenrahmen);
}

/** Alle Belege, die zur Auswahl der Liste passen, auch jenseits ihrer Grenze, für die ZIP (#4059) */
export async function belegtreffer(auswahl: BelegAuswahl, kontenrahmen: Kontenrahmen): Promise<Belegzeilen> {
  const { gefiltert } = await gefilterteBelege(auswahl);
  return gesuchteBelege(gefiltert, auswahl.suche ?? "", auswahl, kontenrahmen);
}

/**
 * Die Belegliste unter Belege: Filter, Zeitraum (#2330), Suche und Sortierung der Adresse über alle Belege, davon höchstens die Grenze
 * (#2118). Gelesen werden weiter alle Zeilen, denn Suche und Sortierung nach Kategorie und Status nehmen die Texte, die
 * die Liste zeigt (lib/belegliste.ts), seit #2187 auch den Zahlungsstand (mitZahlungsstand, drei Abfragen über alle
 * Bankbelege). Ohne den Zahlungsstand kostete das bei 5.000 Belegen 15 bis 30 ms; teuer war, alle an den Browser zu
 * schicken und dort zu zeichnen.
 *
 * Passen alle Belege des Filters unter die Grenze, schickt der Server sie ohne Suche: Der Browser sucht darin, auch nach
 * einem Link mit Suche, und eine neue Suche braucht keine Anfrage (#2243).
 *
 * Mögliche Dubletten (#1599) sucht eine Abfrage nur zu den Zeilen, die der Browser bekommt, aber unter allen Belegen.
 */
export async function belegliste(auswahl: BelegAuswahl, kontenrahmen: Kontenrahmen) {
  const { alle, gefiltert } = await gefilterteBelege(auswahl);
  const suche = gefiltert.length > BELEGLISTE_GRENZE ? (auswahl.suche ?? "") : "";
  const treffer = await gesuchteBelege(gefiltert, suche, auswahl, kontenrahmen);
  const gezeigt = treffer.slice(0, BELEGLISTE_GRENZE);
  const dubletten = await moeglicheDubletten(gezeigt.map((d) => d.id));
  return {
    // Den SHA-256 braucht nur die REST-API; hier machte er die Antwort bei 500 Zeilen um rund 40 KB größer
    documents: gezeigt.map(({ sha256: _sha256, ...d }) => ({ ...d, dublette: dubletten.get(d.id) ?? null })),
    /** Die Suche, nach der der Server gefiltert hat; leer, wenn er alle Belege des Filters schickt */
    suche,
    anzahl: {
      alle: alle.length,
      /** Ungebuchte für „… zu prüfen“ im Seitenkopf und am Chip, unabhängig von Filter und Suche */
      offen: filterBelege(alle, "pruefen").length,
      /** Davon laut KI kein Beleg (#2353), für den Chip „Kein Beleg“ */
      keinBeleg: filterBelege(alle, "kein-beleg").length,
      /** Vorlagegrundlagen (#3298): Chips „In Vorlage“ und „Abgelegt“ nur mit Treffern */
      inVorlage: filterBelege(alle, "in-vorlage").length,
      abgelegt: filterBelege(alle, "abgelegt").length,
      /** Nach dem Filter, vor der Suche: Ist das 0, sagt die Liste etwas zum Filter statt zur Suche */
      gefiltert: gefiltert.length,
      treffer: treffer.length,
    },
  };
}
