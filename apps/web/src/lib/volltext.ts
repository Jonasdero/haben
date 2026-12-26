import { parseDateSearch, plainFormattedText } from "@haben/core";
import { parseSuchbetrag } from "./suchbetrag.ts";

/*
 * Suche in Positionen und Texten (#2075): Rechnungen und Angebote nach Positionen, Einleitung und Hinweis, Belege nach
 * Positionsbeschreibung und Notiz. Ohne Datenbank, damit auch die Listen im Browser dieselbe Regel nehmen.
 */

/** Ab so vielen Zeichen sucht Haben auch in Positionen und Texten (Entscheidung zu #2075) */
export const VOLLTEXT_AB = 3;

/**
 * Betrag mit Cent oder Währung („1.190,00“, „19.99“, „89 €“, „89 EUR“). Eine reine Ziffernfolge zählt nicht, denn sie
 * kann auch Nummer, Artikelnummer oder IBAN-Ende sein (#617, Entscheidung zu #1038).
 */
export function istBetragseingabe(query: string): boolean {
  const q = query.trim();
  return parseSuchbetrag(q) !== null && /[,€]|EUR|\.\d{1,2}$/i.test(q);
}

/** Ob eine Eingabe auch in Positionen und Texten sucht: Text ab drei Zeichen, kein Datum und kein Betrag */
export function istVolltextSuche(query: string): boolean {
  const q = query.trim();
  return q.length >= VOLLTEXT_AB && parseDateSearch(q) === null && !istBetragseingabe(q);
}

export type FundArt = "position" | "einleitung" | "hinweis" | "lieferschein" | "notiz" | "pdf" | "ocr";

/** Wo eine Eingabe nur in Positionen oder Texten passt; der Text so, wie er gespeichert ist */
export interface Fundstelle {
  art: FundArt;
  text: string;
}

const FUND_ART: Record<FundArt, string> = {
  position: "Position",
  einleitung: "Einleitung",
  hinweis: "Hinweis",
  lieferschein: "Lieferscheinnummer",
  notiz: "Notiz",
  pdf: "PDF",
  ocr: "OCR-Text",
};

/** Zeichen, die `unaccent` in PostgreSQL zu mehreren Buchstaben oder ohne Zerlegung umschreibt */
const UMSCHRIFT: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l" };

/** Kleinbuchstaben ohne Akzent je Zeichen, wie `haben_unaccent` mit `ilike` vergleicht („Straße“ wie „strasse“) */
const vergleichbar = (zeichen: string) => {
  const klein = zeichen.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return UMSCHRIFT[klein] ?? klein;
};

/** Vergleichsform für die Feldsuche: klein, ohne Akzent und ohne alles außer Buchstaben und Ziffern („E.ON“ wird „eon“) */
export function suchform(text: string): string {
  return [...text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()]
    .map((zeichen) => UMSCHRIFT[zeichen] ?? zeichen)
    .join("")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Nadel der Feldsuche in der Vergleichsform `suchform`; null bei Datum, Betrag oder einer Eingabe ohne Buchstaben und
 * Ziffern, damit kein leeres Muster jede Zeile trifft (#3360, #3447). Bei Belegen, Kontakten, Bankumsätzen und
 * Buchungen dieselbe Regel; im Browser (Belegliste, Buchungsliste) wie auf dem Server.
 */
export function suchformNadel(query: string): string | null {
  return parseDateSearch(query) === null && !istBetragseingabe(query) && suchform(query) !== "" ? suchform(query) : null;
}

/** Ausschnitt um die erste Stelle, an der `query` steht; findet sie sich nicht, der Anfang */
export function ausschnitt(text: string, query: string, laenge = 80): string {
  if (text.length <= laenge) return text;
  const zeichen = [...text];
  // Start jedes Zeichens im verglichenen Text, damit die Fundstelle auf den Originaltext zurückführt
  const starts: number[] = [];
  let verglichen = "";
  for (const z of zeichen) {
    starts.push(verglichen.length);
    verglichen += vergleichbar(z);
  }
  const finde = (suche: string) => verglichen.indexOf([...suche.trim()].map(vergleichbar).join(""));
  // Die Datenbank vergleicht den Text samt Auszeichnung, `fundstelleText` zeigt ihn ohne: „*Nord“ steht dort als „Nord“
  const roh = finde(query);
  const ohneAuszeichnung = roh >= 0 ? roh : finde(query.replace(/[*_]/g, ""));
  // In der Textebene der PDFs zählen die Wörter einzeln (#2160): dann um das erste
  const erstes = query.match(/[\p{L}\p{N}]+/u)?.[0];
  const fund = ohneAuszeichnung >= 0 || !erstes ? ohneAuszeichnung : finde(erstes);
  const at = fund < 0 ? 0 : starts.findLastIndex((start) => start <= fund);
  let von = Math.max(0, at - 20);
  // Nicht mitten im Wort beginnen, solange das Wort nicht die Fundstelle ist
  if (von > 0) {
    const leer = zeichen.indexOf(" ", von);
    if (leer >= 0 && leer < at) von = leer + 1;
  }
  const bis = Math.min(zeichen.length, von + laenge);
  return `${von > 0 ? "… " : ""}${zeichen.slice(von, bis).join("").trim()}${bis < zeichen.length ? " …" : ""}`;
}

/** „Position: Wartung Objekt Nord“: wo der Treffer passt, ohne Auszeichnungen und Zeilenumbrüche */
export function fundstelleText(fund: Fundstelle, query: string): string {
  const text = plainFormattedText(fund.text).replace(/\s+/g, " ").trim();
  return `${FUND_ART[fund.art]}: ${ausschnitt(text, query)}`;
}
