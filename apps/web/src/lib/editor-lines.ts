// Positionen im Editor von Rechnung und Angebot: Eingabestand je Zeile und seine Prüfung (InvoiceEditor.tsx)
import {
  convertPrice,
  DISCOUNT_AMOUNT_MAX,
  type Cents,
  type PriceMode,
  discountInput,
  formatDecimal,
  formatQuantity,
  LINE_DESCRIPTION_MAX,
  lineAmount,
  LINE_QUANTITY_MAX,
  LINE_UNIT_PRICE_MAX,
  lineDiscountProblem,
  parseDiscount,
  parseEuro,
  parseQuantity,
  type Discount,
  type InvoiceLineInput,
  type QuoteLineKind,
} from "@haben/core";
import type { ArticleOption } from "../components/ArticleCombobox.tsx";
import type { DraftInput } from "../server/modules/rechnungen/index.ts";

export interface LineState {
  key: number;
  description: string;
  /** Mehrzeilige Beschreibung unter der Bezeichnung */
  detail: string;
  /** Artikelnummer (BT-155), aus dem Artikel kopiert und änderbar */
  itemNumber: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  taxRate: 1900 | 700 | 0;
  /** Positionsrabatt wie eingegeben, „10 %“ oder „50,00“ */
  discount: string;
  /** Beim Einfügen übernommener Betrag je Einheit, bis der Rabatt von Hand geändert wird. */
  discountPerUnit?: Cents | undefined;
  /** Nur im Angebot: optional oder Alternative zur Hauptposition davor */
  kind: QuoteLineKind | null;
  /** Arbeits-, Maschinen- und Fahrtkosten (§ 35a EStG, #712), aus dem Artikel vorbelegt */
  arbeitskosten: boolean;
  /** Überschrift über der Position (#2084); null = keine, "" = Feld offen und noch leer */
  heading: string | null;
  /** Zwischensumme nach der Position (#2084) */
  subtotalAfter: boolean;
  /** Einzelpreis, Betrag und Rabatt auf dem Blatt leer (#2084) */
  hidePrice: boolean;
}

/** Ein fester Positionsrabatt gilt für die ganze Zeile. Der Katalog nennt den Betrag je Einheit. */
function discountForQuantity(quantity: string, unitPrice: Cents): string {
  const value = lineAmount(parseQuantity(quantity) ?? 0, unitPrice);
  return value > 0 ? discountInput({ kind: "betrag", value }) : "";
}

export function articleDiscount(
  article: { priceIncludesTax: boolean; taxRate: number; discounts?: { contactId: string; discount: Discount }[] },
  contactId: string,
  quantity: string,
  mode: PriceMode | null,
): Pick<LineState, "discount" | "discountPerUnit"> {
  const discount = article.discounts?.find((d) => d.contactId === contactId)?.discount;
  if (discount?.kind !== "betrag") return { discount: discountInput(discount), discountPerUnit: undefined };
  const from = article.priceIncludesTax ? "brutto" : "netto";
  const discountPerUnit = convertPrice(discount.value, article.taxRate, from, mode ?? from);
  return { discountPerUnit, discount: discountForQuantity(quantity, discountPerUnit) };
}

/** Beide Wege in den Katalog übernehmen die Werte nur beim Einfügen. Ohne Umsatzsteuer bleibt die Preisart des Artikels. */
export function lineWithArticle(
  line: LineState,
  article: ArticleOption,
  contactId: string,
  language: "de" | "en",
  mode: PriceMode | null,
  fixedRate: LineState["taxRate"] | null,
): LineState {
  const { description, detail } = articleTexts(article, language);
  const from = article.priceIncludesTax ? "brutto" : "netto";
  return {
    ...line,
    description,
    detail: detail || line.detail,
    itemNumber: article.number,
    unit: article.unit,
    unitPrice: formatDecimal(convertPrice(article.unitPrice, article.taxRate, from, mode ?? from)),
    taxRate: fixedRate ?? (article.taxRate as LineState["taxRate"]),
    arbeitskosten: article.arbeitskosten,
    ...articleDiscount(article, contactId, line.quantity, mode),
  };
}

/** In der einzigen leeren Position bleibt die Gliederung stehen. Bei eigenen Eingaben kommt der Artikel dahinter. */
export function insertCatalogLine(lines: LineState[], line: LineState): LineState[] {
  const first = lines[0];
  if (lines.length !== 1 || !first) return [...lines, line];
  const hasText = [first.description, first.detail, first.itemNumber, first.unitPrice, first.discount].some((value) => value.trim());
  if (hasText || first.quantity !== "1" || first.arbeitskosten || first.kind) return [...lines, line];
  return [{ ...line, heading: first.heading, subtotalAfter: first.subtotalAfter, hidePrice: first.hidePrice }];
}

export function updateEditorLine(line: LineState, patch: Partial<LineState>): LineState {
  const next = { ...line, ...patch };
  if (patch.discount !== undefined) delete next.discountPerUnit;
  else if (patch.quantity !== undefined && line.discountPerUnit !== undefined) next.discount = discountForQuantity(patch.quantity, line.discountPerUnit);
  return next;
}

/** Position im Entwurf; im Angebot zusätzlich die Art */
export type EditorLine = DraftInput["lines"][number] & { kind?: QuoteLineKind | null };

let nextKey = 1;

/** Bezeichnungen vergleichen, ohne dass Zeilenumbrüche und doppelte Leerzeichen zählen */
export const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/** Texte eines Artikels für die Sprache des Belegs (#2150): je Feld der englische, wenn es ihn gibt, sonst der deutsche */
export function articleTexts(
  article: { description: string; detail: string; descriptionEn: string; detailEn: string },
  language: "de" | "en",
): { description: string; detail: string } {
  if (language === "de") return { description: article.description, detail: article.detail };
  return { description: article.descriptionEn || article.description, detail: article.detailEn || article.detail };
}

type ArticleTextSource = Parameters<typeof articleTexts>[0] & { number: string };

/**
 * Sprache des Belegs wechseln (#2150): Eine Position, die noch genau die Nummer und den Text eines Artikels in der alten
 * Sprache trägt, bekommt seinen Text in der neuen. Von Hand geänderte und freie Positionen bleiben, wie sie sind.
 */
export function linesInLanguage<L extends { itemNumber: string; description: string; detail: string }>(
  lines: readonly L[],
  articles: readonly ArticleTextSource[],
  from: "de" | "en",
  to: "de" | "en",
): L[] {
  if (from === to) return [...lines];
  return lines.map((line) => {
    const article = articles.find((a) => {
      const texts = articleTexts(a, from);
      return a.number === line.itemNumber && sameText(texts.description, line.description) && sameText(texts.detail, line.detail);
    });
    return article ? { ...line, ...articleTexts(article, to) } : line;
  });
}

/**
 * Einzelpreis einer gespeicherten Position im Feld. Leer bleibt er nur in der leeren Zeile, mit der ein neuer Entwurf
 * beginnt; eine Position mit Beschreibung zeigt auch 0,00 (#2430). Sonst gälte sie nach dem Öffnen als unvollständig: In
 * Rechnung und Angebot fiele sie beim Speichern weg (keepLayout), die wiederkehrende Rechnung ließe sich nicht speichern
 */
export const preisEingabe = (line: { description: string; unitPrice: number }) =>
  line.unitPrice === 0 && line.description.trim() === "" ? "" : formatDecimal(line.unitPrice);

/**
 * Position zu 0,00 € (#2430): Sie lässt sich festschreiben, ein vergessener Preis soll aber auffallen (Hinweis unter der
 * Position). Nur vollständige Positionen, sonst steht schon ein Fehler am Feld; Menge × Preis gerundet wie beim Buchen
 */
export const nullPosition = (line: { valid: boolean; quantity: number; unitPrice: number }) => line.valid && lineAmount(line.quantity, line.unitPrice) === 0;

export function toLineState(line: EditorLine): LineState {
  return {
    key: nextKey++,
    description: line.description,
    detail: line.detail ?? "",
    itemNumber: line.itemNumber ?? "",
    quantity: formatQuantity(line.quantity),
    unit: line.unit,
    unitPrice: preisEingabe(line),
    taxRate: line.taxRate,
    discount: discountInput(line.discount),
    kind: line.kind ?? null,
    arbeitskosten: line.arbeitskosten ?? false,
    heading: line.heading ? line.heading : null,
    subtotalAfter: line.subtotalAfter ?? false,
    hidePrice: line.hidePrice ?? false,
  };
}

/** Leere Zeile mit Einheit und Satz der letzten */
export const emptyLine = (unit: string, taxRate: 1900 | 700 | 0): LineState => ({
  key: nextKey++,
  description: "",
  detail: "",
  itemNumber: "",
  quantity: "1",
  unit,
  unitPrice: "",
  taxRate,
  discount: "",
  kind: null,
  arbeitskosten: false,
  heading: null,
  subtotalAfter: false,
  hidePrice: false,
});

export type ParsedLine = InvoiceLineInput & {
  detail: string;
  itemNumber: string;
  discount: Discount | null;
  kind: QuoteLineKind | null;
  arbeitskosten: boolean;
  heading: string;
  subtotalAfter: boolean;
  hidePrice: boolean;
  valid: boolean;
  discountError: boolean;
};

export function parseLine(line: LineState): ParsedLine {
  const quantity = parseQuantity(line.quantity);
  const unitPrice = parseEuro(line.unitPrice);
  const discount = parseDiscount(line.discount);
  const parsed = {
    description: line.description.trim(),
    detail: line.detail.trim(),
    itemNumber: line.itemNumber.trim(),
    quantity: quantity ?? 0,
    unit: line.unit,
    unitPrice: unitPrice ?? 0,
    taxRate: line.taxRate,
    discount: discount === "ungültig" ? null : discount,
    kind: line.kind,
    arbeitskosten: line.arbeitskosten,
    heading: line.heading?.trim() ?? "",
    subtotalAfter: line.subtotalAfter,
    hidePrice: line.hidePrice,
  };
  const discountError = discount === "ungültig" || lineDiscountProblem(parsed) !== null;
  return {
    ...parsed,
    discountError,
    valid: quantity !== null && quantity > 0 && unitPrice !== null && line.description.trim() !== "" && !discountError,
  };
}

/** Felder einer Position mit eigener Prüfung, in der Reihenfolge der Tabelle */
export const POSITIONS_FELDER = ["bezeichnung", "menge", "einzelpreis", "rabatt"] as const;
export type PositionsFeld = (typeof POSITIONS_FELDER)[number];

/** Schlüssel eines Felds der Position für useSubmitCheck */
export const positionsSchluessel = (key: number, feld: PositionsFeld) => `pos-${key}-${feld}`;

/** Was die Fehler einer Position braucht; ohne Rabatt (Serienrechnung) bleibt sein Fehler null */
type PositionsEingabe = Pick<LineState, "description" | "quantity" | "unitPrice"> & { discount?: string };

// Meldungen nennen das Feld mit dem Namen über ihm und sagen knapp, was fehlt oder nicht stimmt; ohne Anrede und ohne
// Beispiel, die Felder zeigen die Form schon (#355)
const RABATT_UNLESBAR = "Rabatt muss ein Prozentsatz bis 100 % oder ein Betrag sein.";

function bezeichnungFehler(text: string): string | null {
  const bezeichnung = text.trim();
  if (bezeichnung === "") return "Bezeichnung fehlt.";
  return bezeichnung.length > LINE_DESCRIPTION_MAX ? `Bezeichnung darf höchstens ${LINE_DESCRIPTION_MAX} Zeichen lang sein.` : null;
}

function mengeFehler(text: string): string | null {
  if (text.trim() === "") return "Menge fehlt.";
  const menge = parseQuantity(text);
  if (menge === null || menge <= 0) return "Menge muss eine Zahl über 0 sein.";
  return menge > LINE_QUANTITY_MAX ? `Menge darf höchstens ${formatQuantity(LINE_QUANTITY_MAX)} sein.` : null;
}

function einzelpreisFehler(text: string): string | null {
  if (text.trim() === "") return "Einzelpreis fehlt.";
  const preis = parseEuro(text);
  if (preis === null) return "Einzelpreis ist kein gültiger Betrag.";
  return Math.abs(preis) > LINE_UNIT_PRICE_MAX
    ? `Einzelpreis muss zwischen ${formatDecimal(-LINE_UNIT_PRICE_MAX)} und ${formatDecimal(LINE_UNIT_PRICE_MAX)} liegen.`
    : null;
}

function rabattFehler(line: PositionsEingabe & { discount: string }): string | null {
  const discount = parseDiscount(line.discount);
  if (discount === "ungültig") return RABATT_UNLESBAR;
  const problem = lineDiscountProblem({ quantity: parseQuantity(line.quantity) ?? 0, unitPrice: parseEuro(line.unitPrice) ?? 0, discount });
  if (problem) return `${problem}.`;
  return discount?.kind === "betrag" && discount.value > DISCOUNT_AMOUNT_MAX
    ? `Rabatt darf als Betrag höchstens ${formatDecimal(DISCOUNT_AMOUNT_MAX)} sein.`
    : null;
}

/**
 * Je Feld der Position der Fehler, der nur dieses Feld nennt, mit den Grenzen des Servers (invoiceLineInputSchema,
 * discountSchema); null, wo die Angabe stimmt. Die Meldungen stehen untereinander unter der Zeile (DESIGN.md, Gesperrte Knöpfe).
 */
export function positionsFehler(line: PositionsEingabe): Record<PositionsFeld, string | null> {
  return {
    bezeichnung: bezeichnungFehler(line.description),
    menge: mengeFehler(line.quantity),
    einzelpreis: einzelpreisFehler(line.unitPrice),
    rabatt: line.discount === undefined ? null : rabattFehler({ ...line, discount: line.discount }),
  };
}

/** Fehler aller Positionen, je Position und Feld ein Schlüssel (positionsSchluessel) */
export function positionenFehler(lines: readonly (PositionsEingabe & { key: number })[]): Record<string, string | null> {
  return Object.fromEntries(
    lines.flatMap((line) => {
      const fehler = positionsFehler(line);
      return POSITIONS_FELDER.map((feld) => [positionsSchluessel(line.key, feld), fehler[feld]]);
    }),
  );
}
