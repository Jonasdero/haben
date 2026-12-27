import { EXPENSE_CATEGORIES, hatEigenschaft, type ExpenseCategory } from "@haben/core";
import type { LegacyCategoryRow, LegacySource } from "../../db/schema.ts";

/** „über 50 €“, aber nicht „Übernachtung“ */
export const UEBER = "(?<!\\p{L})über(?!\\p{L})";

/** Kategorie aus Lexoffice grob auf die Ausgabenkategorie von Haben abbilden; sie zählt nur für die EÜR-Aufteilung */
const CATEGORY_HINTS: [RegExp, ExpenseCategory][] = [
  [/bewirtung/i, "bewirtung"],
  // Nur abziehbare Geschenke; „Geschenke über 50 €“ bzw. „nicht abzugsfähig“ sind nicht abziehbar (#2474)
  [new RegExp(`^(?!.*(${UEBER}|nicht abz)).*geschenk`, "iu"), "geschenke"],
  [/geschenk/i, "geschenkeNichtAbziehbar"],
  [/software|lizenz/i, "software"],
  [/hosting|server|cloud|edv|it-/i, "edv"],
  [/hardware|gwg|geringwertig/i, "hardware"],
  [/telefon|mobilfunk/i, "telefon"],
  [/internet/i, "internet"],
  [/büro|buero/i, "buero"],
  [/literatur|zeitschrift|bücher/i, "literatur"],
  [/fortbildung|seminar|weiterbildung/i, "fortbildung"],
  [/übernachtung|hotel/i, "uebernachtung"],
  [/reise|fahrt|bahn|taxi/i, "fahrtkosten"],
  [/porto|versand/i, "porto"],
  [/werbung|marketing/i, "werbung"],
  [/buchführung|buchhaltung|steuerberat/i, "buchfuehrung"],
  [/beratung|rechts/i, "beratung"],
  [/wareneingang|wareneinkauf|handelsware|\bwaren\b/i, "wareneinkauf"],
  [/fremdleistung|subunternehm/i, "fremdleistung"],
  [/kontoführung|gebühr|nebenkosten des geldverkehrs/i, "geldverkehr"],
  [/versicherung/i, "versicherung"],
  [/beitr/i, "beitraege"],
];

const hintedCategory = (text: string): ExpenseCategory => CATEGORY_HINTS.find(([pattern]) => pattern.test(text))?.[1] ?? "sonstiges";

/** Schlüssel einer Ausgabenkategorie von Haben, auch ohne Aufwand (Anlagegut, Privatentnahme); null, wenn die Quelle keine nennt */
export const ownKeyOf = (categoryId: string, source: LegacySource): ExpenseCategory | null =>
  OWN_KEYS.includes(source) && Object.hasOwn(EXPENSE_CATEGORIES, categoryId) ? (categoryId as ExpenseCategory) : null;

/** Accountable (categoryRow) und JSON-Pakete können in `categoryId` den Schlüssel einer Ausgabenkategorie von Haben nennen */
const OWN_KEYS: readonly LegacySource[] = ["accountable", "import"];

/**
 * Ausgabenkategorie einer Position aus der genauesten Angabe: der Schlüssel von Haben, sonst der Name. Die Export-ZIP von
 * Papierkram hat ihren Text nur in `categoryId` (papierkram-kategorie.ts); Kennungen anderer Quellen treffen kein Muster.
 */
export function categoryFor({ categoryId, name }: Pick<LegacyCategoryRow, "categoryId" | "name">, source: LegacySource): ExpenseCategory {
  const key = ownKeyOf(categoryId, source);
  if (key && hatEigenschaft(key, "aufwand")) return key;
  return hintedCategory(name || categoryId);
}

/**
 * Kategorien einer Position als einzelne Texte: Papierkram nennt mehrere mit Komma in einem Text (papierkramCategoryKind), FastBill
 * als Liste am Beleg, von der das Archiv nur den ersten Text führt.
 */
export function categoryTexts(voucher: { source: LegacySource; raw: Record<string, unknown> }, { name, categoryId }: LegacyCategoryRow): string[] {
  const text = name || categoryId;
  if (voucher.source === "papierkram-export")
    return text
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
  if (voucher.source === "fastbill" && Array.isArray(voucher.raw.CATEGORY))
    return voucher.raw.CATEGORY.filter((part) => typeof part === "string" && part.trim() !== "");
  return [text];
}

/**
 * Ob die Quelle zu einem Betrag mehrere verschiedene Kategorien nennt, ohne Betrag je Kategorie (categoryTexts). Ein Komma im
 * Namen („Zeitschriften, Bücher“) ändert nichts, solange beide Teile dieselbe Kategorie ergeben.
 */
export function hasUnsplitCategories(voucher: { source: LegacySource; raw: Record<string, unknown>; positions: readonly LegacyCategoryRow[] }): boolean {
  if (voucher.source !== "papierkram-export" && voucher.source !== "fastbill") return false;
  return new Set(voucher.positions.flatMap((p) => categoryTexts(voucher, p)).map(hintedCategory)).size > 1;
}
