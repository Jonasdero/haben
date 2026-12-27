import { type AnyColumn, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { likePattern, unaccentIlike } from "../../lib/search.ts";
import { type FundArt, type Fundstelle, istVolltextSuche, suchformNadel } from "../../lib/volltext.ts";

/*
 * Ausdrücke der Suche in Positionen und Texten (#2075). Schema und Suche nehmen dieselben, denn PostgreSQL nutzt einen
 * Ausdrucksindex nur, wenn die Abfrage genau den Ausdruck des Index vergleicht.
 */

/** LIKE-Muster für Positionen und Texte; null, wenn die Eingabe dort nicht sucht (`istVolltextSuche`) */
export const volltextMuster = (query: string) => (istVolltextSuche(query) ? likePattern(query) : null);

/** Text einer Position: Bezeichnung, Beschreibung und Artikelnummer in einem Trigramm-Index */
export const positionsText = (t: { description: AnyColumn; detail: AnyColumn; itemNumber: AnyColumn }) =>
  sql`${t.description} || ' ' || ${t.detail} || ' ' || ${t.itemNumber}`;

/** Freitexte eines Belegs in einem Trigramm-Index, etwa Einleitung und Hinweis */
export const freitexte = (...spalten: AnyColumn[]) => sql.join(spalten, sql` || ' ' || `);

/**
 * Wo ein Treffer passt, als JSON `{ art, text }` (`Fundstelle`): zuerst die erste passende Position aus `position`
 * (eine Abfrage mit einer Spalte, die schon so ein Objekt liefert), dann die Felder in ihrer Reihenfolge. Läuft nur für
 * die wenigen Zeilen, die die Suche zurückgibt.
 */
export function fundstelleSql(pattern: string, position: SQLWrapper, felder: readonly (readonly [FundArt, AnyColumn])[]): SQL<Fundstelle | null> {
  const teile = [
    sql`(${position})`,
    ...felder.map(([art, spalte]) => sql`case when ${unaccentIlike(spalte, pattern)} then json_build_object('art', ${art}::text, 'text', ${spalte}) end`),
  ];
  return sql<Fundstelle | null>`coalesce(${sql.join(teile, sql`, `)})`;
}

/**
 * Spalte mit der Fundstelle, nur wenn die kurzen Felder (Nummer, Kunde, Betrag …) nicht passen: Sonst wiederholte sie,
 * was der Treffer schon zeigt.
 */
export function fundstelleFeld(kurz: SQL | undefined, muster: string | null, fund: (pattern: string) => SQL<Fundstelle | null>): SQL<Fundstelle | null> {
  return muster === null || kurz === undefined ? sql<Fundstelle | null>`null` : sql<Fundstelle | null>`case when ${kurz} then null else ${fund(muster)} end`;
}

/**
 * Spalte in der Vergleichsform der Feldsuche: ohne Akzent, ohne alles außer Buchstaben und Ziffern („E.ON“ wird „eon“), wie
 * `suchform` in `lib/volltext.ts`. Passt zum Ausdrucksindex in `schema.ts` (#3360).
 */
export const suchformSpalte = (spalte: AnyColumn) => sql`haben_unaccent(regexp_replace(${spalte}, '[^[:alnum:]]+', '', 'g'))`;

/** Feldsuche in der Vergleichsform: `muster` ist `likePattern` der Vergleichsform der Eingabe */
export const suchformIlike = (spalte: AnyColumn, muster: string) => sql`${suchformSpalte(spalte)} ilike ${muster}`;

/**
 * LIKE-Muster der Feldsuche in der Vergleichsform (#3360, #3447); null bei Datum, Betrag und einer Eingabe ohne
 * Buchstaben und Ziffern, damit kein `LIKE '%%'` jede Zeile trifft.
 */
export function suchformMuster(query: string): string | null {
  const nadel = suchformNadel(query);
  return nadel === null ? null : likePattern(nadel);
}

/** JSON einer Position als Fundstelle */
export const positionsFund = (t: { description: AnyColumn; detail: AnyColumn; itemNumber: AnyColumn }) =>
  sql`json_build_object('art', 'position', 'text', concat_ws(' · ', ${t.description}, nullif(${t.detail}, ''), nullif(${t.itemNumber}, '')))`;

/*
 * Textebene der PDFs (#2160, docs/adr/suche-pdf-text.md): Wortanfänge über `tsvector` statt Trigramme, denn bei langen
 * Texten prüfte `ilike` jede Zeile mit einem häufigen Wort nach und brauchte bei 20.000 Belegen Hunderte Millisekunden.
 */

/**
 * Text und Eingabe ohne Akzent, Satzzeichen als Leerzeichen: So zerlegt der Parser „RE-2026-0815“, „4711/2026“ und
 * „info@firma.de“ in dieselben Wörter wie die Eingabe, statt in „-0815“ oder ein einziges Wort
 */
const textebeneWoerter = (text: SQLWrapper | string) => sql`regexp_replace(haben_unaccent(${text}), '[[:punct:]]+', ' ', 'g')`;

/** Wörter der Textebene im GIN-Index; `simple` ohne Stammformen, damit Namen und Nummern bleiben, wie sie stehen */
export const textebeneVektor = (spalte: AnyColumn) => sql`to_tsvector('simple', ${textebeneWoerter(spalte)})`;

/** Eingabe für die Textebene; null, wenn sie dort nicht sucht (`istVolltextSuche`) oder keine Buchstaben und Ziffern hat */
export function textebeneAnfrage(query: string): string | null {
  return istVolltextSuche(query) && /[\p{L}\p{N}]/u.test(query) ? query.trim() : null;
}

/**
 * Passt die Textebene zur Eingabe aus `textebeneAnfrage`: jedes Wort als Wortanfang, alle müssen vorkommen, in beliebiger
 * Reihenfolge. Ohne Phrase (`<->`), denn die braucht die Lage der Wörter, und die prüft PostgreSQL am Text jeder Zeile
 * nach. Die Wörter setzt `quote_literal` erst nach `haben_unaccent`, das aus „ʼ“ ein Hochkomma macht. Links genau der
 * Ausdruck des Index.
 */
export const textebeneTrifft = (spalte: AnyColumn, anfrage: string) =>
  sql`${textebeneVektor(spalte)} @@ (select to_tsquery('simple', string_agg(quote_literal(wort) || ':*', ' & '))
    from regexp_split_to_table(btrim(${textebeneWoerter(anfrage)}), '\\s+') wort where wort <> '')`;

/**
 * Fundstelle in der Textebene als JSON `{ art, text }`: ein Stück um die ganze Eingabe oder, wo sie so nicht
 * steht, um ihr erstes Wort, dort beginnend, damit der Ausschnitt (`ausschnitt`) es zeigt. Läuft nur für die wenigen
 * Treffer der Suche; der ganze Text bleibt in der Datenbank.
 */
export function textebeneFund(spalte: AnyColumn, query: string, art: SQL = sql`'pdf'`): SQL {
  const erstes = query.match(/[\p{L}\p{N}]+/u)?.[0] ?? query;
  // Ohne Akzent ist der Text oft länger (ß → ss, … → ...): Die Stelle dort rückt um diese Verlängerung davor zurück, höchstens
  // um die der Zeichen bis zur Stelle selbst, also nie hinter den Wortanfang
  const ohneAkzent = sql`nullif(strpos(lower(haben_unaccent(${spalte})), lower(haben_unaccent(${erstes}))), 0)`;
  const imText = sql`(select greatest(u - (length(haben_unaccent(vorn)) - length(vorn)), 1)
    from (select u, left(${spalte}, u - 1) as vorn from (select ${ohneAkzent} as u) ohne_akzent) davor)`;
  const stelle = sql`coalesce(nullif(strpos(lower(${spalte}), lower(${query.trim()})), 0), nullif(strpos(lower(${spalte}), lower(${erstes})), 0),
    ${imText}, 1)`;
  // Ab einem Wortanfang, mit „…“, wenn davor Text steht
  const stueck = sql`(select case when ab > 1 then '… ' || regexp_replace(substring(${spalte} from ab for 200), '^\\S*\\s+', '')
    else substring(${spalte} from 1 for 200) end from (select greatest(${stelle} - 30, 1) as ab) stelle)`;
  return sql`json_build_object('art', ${art}, 'text', ${stueck})`;
}
