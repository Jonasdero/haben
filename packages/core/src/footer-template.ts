import type { LegalInfo } from "./geschaeftsbrief.ts";
import type { PlaceholderCatalog } from "./placeholders.ts";
import { type FormattedTextRun, literalSpans, parseTextFormatting } from "./text-format.ts";

/** Eigene Fußzeile der Belege (#113): Spalten als Text mit Platzhaltern und Auszeichnungen, gleich für PDF und Vorschau */

const CONTACT_PLACEHOLDERS = [
  "firma",
  "adresszusatz",
  "strasse",
  "plz",
  "ort",
  "email",
  "telefon",
  "bank",
  "kontoinhaber",
  "iban",
  "bic",
  "steuernummer",
  "ustid",
  "weee",
] as const;

/** Pflichtangaben einer GmbH oder UG nach § 35a Abs. 1 GmbHG, je Angabe ein Platzhalter (#1651); Regeln in footer-legal.ts */
export const LEGAL_PLACEHOLDERS = ["rechtsform", "sitz", "registergericht", "registernummer", "geschaeftsfuehrung", "aufsichtsratsvorsitz"] as const;
export type LegalPlaceholder = (typeof LEGAL_PLACEHOLDERS)[number];

export const FOOTER_PLACEHOLDERS = [...CONTACT_PLACEHOLDERS, ...LEGAL_PLACEHOLDERS] as const;
export type FooterPlaceholder = (typeof FOOTER_PLACEHOLDERS)[number];
export type FooterValues = Record<FooterPlaceholder, string>;

/** Die Platzhalter am Feld jeder Spalte (PlaceholderField), die Registerangaben nur bei GmbH und UG */
export const FOOTER_PLACEHOLDER_SPECS = {
  firma: { label: "Firmenname", group: "Anschrift und Kontakt" },
  adresszusatz: { label: "Adresszusatz", group: "Anschrift und Kontakt" },
  strasse: { label: "Straße und Hausnummer", group: "Anschrift und Kontakt" },
  plz: { label: "PLZ", group: "Anschrift und Kontakt" },
  ort: { label: "Ort", group: "Anschrift und Kontakt" },
  email: { label: "E-Mail", group: "Anschrift und Kontakt" },
  telefon: { label: "Telefon", group: "Anschrift und Kontakt" },
  bank: { label: "Name der Bank", group: "Bankverbindung" },
  kontoinhaber: { label: "Kontoinhaber", group: "Bankverbindung", description: "ohne Angabe der Firmenname" },
  iban: { label: "IBAN", group: "Bankverbindung" },
  bic: { label: "BIC", group: "Bankverbindung" },
  steuernummer: { label: "Steuernummer", group: "Steuer" },
  ustid: { label: "USt-IdNr.", group: "Steuer" },
  weee: { label: "WEEE-Reg.-Nr.", group: "Steuer" },
  rechtsform: { label: "Rechtsform", group: "Registerangaben" },
  sitz: { label: "Sitz", group: "Registerangaben" },
  registergericht: { label: "Registergericht", group: "Registerangaben" },
  registernummer: { label: "Registernummer", group: "Registerangaben" },
  geschaeftsfuehrung: { label: "Geschäftsführung", group: "Registerangaben" },
  aufsichtsratsvorsitz: { label: "Vorsitz des Aufsichtsrats", group: "Registerangaben" },
} as const satisfies PlaceholderCatalog<FooterPlaceholder>;

export const MIN_FOOTER_COLUMNS = 2;
export const MAX_FOOTER_COLUMNS = 4;
/** Mehr passt nicht in den unteren Rand von 34 mm (templates/rechnung.typ) */
export const MAX_FOOTER_LINES = 5;
export const MAX_FOOTER_TEXT = 400;

export const DEFAULT_FOOTER_COLUMNS: readonly string[] = [
  "{firma}\n{adresszusatz}\n{strasse}\n{plz} {ort}\n{email}",
  "{bank}\nIBAN {iban}\nBIC {bic}",
  "Steuernummer {steuernummer}\nUSt-IdNr. {ustid}",
];

interface FooterSeller {
  name: string;
  /** Adresszusatz der Firma (c/o), leer = keiner; ohne ihn fällt die Zeile weg (#923) */
  adresszusatz?: string;
  strasse: string;
  plz: string;
  ort: string;
  email: string;
  telefon?: string;
  bank?: string;
  kontoinhaber?: string;
  iban?: string;
  bic?: string;
  steuernummer?: string;
  ustId?: string;
  weeeNummer?: string;
  /** Nur bei GmbH und UG */
  legalInfo?: LegalInfo;
}

/** Werte der Pflichtangaben; ohne Angaben (Einzelunternehmen) leer, dann fallen ihre Zeilen weg */
export function legalFooterValues(info: LegalInfo | undefined): Record<LegalPlaceholder, string> {
  return {
    // Nur, wenn der Firmenname die Rechtsform nicht schon nennt (legalInfo in geschaeftsbrief.ts)
    rechtsform: info?.legalForm ?? "",
    sitz: info?.seat ?? "",
    registergericht: info?.registerCourt ?? "",
    registernummer: info?.registerNumber ?? "",
    geschaeftsfuehrung: info?.managingDirectors.join(", ") ?? "",
    aufsichtsratsvorsitz: info?.supervisoryBoardChair ?? "",
  };
}

export function footerValues(seller: FooterSeller): FooterValues {
  return {
    firma: seller.name,
    adresszusatz: seller.adresszusatz ?? "",
    strasse: seller.strasse,
    plz: seller.plz,
    ort: seller.ort,
    email: seller.email,
    telefon: seller.telefon ?? "",
    bank: seller.bank ?? "",
    kontoinhaber: seller.kontoinhaber?.trim() || seller.name,
    iban: seller.iban ?? "",
    bic: seller.bic ?? "",
    steuernummer: seller.steuernummer ?? "",
    ustid: seller.ustId ?? "",
    weee: seller.weeeNummer ?? "",
    ...legalFooterValues(seller.legalInfo),
  };
}

/**
 * Was alle Installationen setzen können, gegen die Zeichentabellen der Schriften in packages/dokumente/fonts geprüft. Für alles
 * andere bräche Typst unter PDF/A ab, sobald keine Systemschrift aushilft; ☎ ginge sonst nur auf manchen Servern.
 */
const WITHOUT_FONT = /[^\n\t -~ -ɏΆΈ-ΊΌΎ-ΡΣ-ώЀ-ѹҀ-ӿḀ-ẛẝ-ỿ‐-‧‰-⁕⁗₠-₯₱-₵₸-₺₼-₿№™←-↓−≈≠≤≥]/gu;

/** Zeichen, die keine Belegschrift enthält, je einmal; leer = alles setzbar */
export const charactersWithoutFont = (text: string): string[] => [...new Set(text.match(WITHOUT_FONT) ?? [])];

const TAX_PLACEHOLDER = /\{(steuernummer|ustid)\}/;

const placeholdersIn = (text: string): string[] => [...text.matchAll(/\{([^{}\s]*)\}/g)].map((match) => match[1]!);

const isPlaceholder = (name: string): name is FooterPlaceholder => (FOOTER_PLACEHOLDERS as readonly string[]).includes(name);

/** Warum sich die Spalten nicht speichern lassen; leer = in Ordnung */
export function footerIssues(columns: readonly string[]): string[] {
  const issues: string[] = [];
  // Sonst nennt sie auf der Rechnung niemand: § 14 Abs. 4 Nr. 2 UStG verlangt eine von beiden
  if (!columns.some((column) => TAX_PLACEHOLDER.test(column))) issues.push("Steuernummer oder USt-IdNr. fehlt: Bitte {steuernummer} oder {ustid} einfügen");
  const unknown = [...new Set(columns.flatMap(placeholdersIn).filter((name) => !isPlaceholder(name)))];
  if (unknown.length > 0) issues.push(`Unbekannte Platzhalter: ${unknown.map((name) => `{${name}}`).join(", ")}`);
  if (columns.some((column) => column.split("\n").length > MAX_FOOTER_LINES)) issues.push(`Höchstens ${MAX_FOOTER_LINES} Zeilen je Spalte`);
  if (columns.some((column) => column.length > MAX_FOOTER_TEXT)) issues.push(`Höchstens ${MAX_FOOTER_TEXT} Zeichen je Spalte`);
  const foreign = [...new Set(columns.join("").match(WITHOUT_FONT) ?? [])];
  if (foreign.length > 0) issues.push(`Diese Zeichen enthält keine Belegschrift, das PDF ließe sich nicht erzeugen: ${foreign.slice(0, 10).join(" ")}`);
  return issues;
}

const PLACEHOLDER = /\{([^{}\s]*)\}/g;

const plainRun = (text: string): FormattedTextRun => ({ text, bold: false, italic: false, underline: false });

/** Eine absichtlich leere Zeile (#2046): ein Abschnitt ohne Text, so kommen auch Layouts zurecht, die jeden Abschnitt setzen */
const emptyLine = (): FormattedTextRun[] => [plainRun("")];

const isEmptyLine = (runs: readonly FormattedTextRun[]): boolean => runs.every((run) => !run.text);

/**
 * Eine Zeile ohne Wert fällt weg: Ohne Telefon erscheint nicht „Telefon “. Eine Zeile ohne Platzhalter und ohne Text bleibt als
 * leere Zeile stehen. Ausgezeichnet wird der eingegebene Text, die Werte kommen erst danach dazu: Ein Unterstrich in einer
 * E-Mail-Adresse bleibt ein Unterstrich.
 */
function filledRuns(line: readonly FormattedTextRun[], values: FooterValues, omitUnfilled = true): FormattedTextRun[] | null {
  const names = line.flatMap((run) => placeholdersIn(run.text)).filter(isPlaceholder);
  if (omitUnfilled && names.length > 0 && names.every((name) => !values[name])) return null;
  const runs = line.map((run) => ({
    ...run,
    text: run.text.replace(PLACEHOLDER, (whole, name: string) => (isPlaceholder(name) ? values[name] : whole)),
  }));
  const last = runs.length - 1;
  const trimmed = runs.map((run, index) => {
    const start = index === 0 ? run.text.trimStart() : run.text;
    return { ...run, text: index === last ? start.trimEnd() : start };
  });
  const filled = trimmed.filter((run) => run.text);
  if (filled.length > 0) return filled;
  return names.length === 0 ? emptyLine() : null;
}

const plainLine = (runs: readonly FormattedTextRun[]): string => runs.map((run) => run.text).join("");

export interface FooterLine {
  runs: FormattedTextRun[];
  label?: FormattedTextRun[];
}

/** Lesbare Zeile für Vorlagen, die nur die bisherigen Felder kennen. */
export function flattenFooterLine({ runs, label }: FooterLine): FormattedTextRun[] {
  return label && !isEmptyLine(label) ? [...label, plainRun(" "), ...runs] : runs;
}

/** Erst lesen, dann in Zeilen teilen: Wie in den Belegtexten gilt eine Auszeichnung auch über mehrere Zeilen. */
function columnLines(text: string, alignValues: boolean): FormattedTextRun[][] {
  const lines: FormattedTextRun[][] = [[]];
  for (const run of alignValues
    ? parseTextFormatting(protectEscapedPipes(text), { separator: VALUE_SEPARATOR, literalSeparator: ESCAPED_PIPE })
    : parseTextFormatting(text)) {
    run.text.split("\n").forEach((piece, index) => {
      if (index > 0) lines.push([]);
      lines[lines.length - 1]!.push({ ...run, text: piece });
    });
  }
  return lines;
}

function sliceRuns(line: readonly FormattedTextRun[], start: number, end = Infinity): FormattedTextRun[] {
  let offset = 0;
  return line.flatMap((run) => {
    const text = run.text.slice(Math.max(0, start - offset), Math.max(0, end - offset));
    offset += run.text.length;
    return text ? [{ ...run, text }] : [];
  });
}

/** Trennt Beschriftung und Wert, wenn die Werte bündig stehen */
const VALUE_SEPARATOR = "|";
/** Platzhalter für `\|` und für einen Strich in Backticks (#2102) zwischen Lesen der Auszeichnung und Trennen; ein Zeichen aus dem privaten Bereich, das niemand tippt */
const ESCAPED_PIPE = "\uE000";

/**
 * `\|` ist der Strich als Text, wie `\*` der Stern; vor dem Lesen der Auszeichnung geschützt, die einen Rückstrich davor
 * als Pfad behielte. In Backticks bleibt `\|` wörtlich (#2102), dort setzt parseTextFormatting den Strich selbst als Text.
 */
function protectEscapedPipes(text: string): string {
  let protectedText = "";
  let from = 0;
  for (const [start, end] of literalSpans(text, { separator: VALUE_SEPARATOR })) {
    protectedText += text.slice(from, start).replaceAll("\\|", ESCAPED_PIPE) + text.slice(start, end);
    from = end;
  }
  return protectedText + text.slice(from).replaceAll("\\|", ESCAPED_PIPE);
}

const restorePipes = (runs: readonly FormattedTextRun[]): FormattedTextRun[] => runs.map((run) => ({ ...run, text: run.text.replaceAll(ESCAPED_PIPE, "|") }));

/** Trenner und Escape gelten nur im eingegebenen Text, bevor die Werte eingesetzt werden: Ein Strich aus den Firmendaten bleibt Text. */
function footerLine(line: FormattedTextRun[], values: FooterValues, alignValues: boolean): FooterLine | null {
  const filled = filledRuns(restorePipes(line), values);
  if (!filled) return null;
  if (!alignValues) return { runs: filled };

  const text = plainLine(line);
  const separator = text.indexOf(VALUE_SEPARATOR);
  if (separator < 0 || !text.slice(0, separator).trim()) return { runs: filled };

  const fillCell = (start: number, end?: number) => {
    const runs = filledRuns(restorePipes(sliceRuns(line, start, end)), values, false) ?? [];
    const text = plainLine(runs);
    return sliceRuns(runs, text.length - text.trimStart().length, text.trimEnd().length);
  };
  const label = fillCell(0, separator);
  const runs = fillCell(separator + VALUE_SEPARATOR.length);
  // Ein Wert links kann eine Pflichtangabe sein. Bei leerer rechter Zelle bleibt er sichtbar.
  if (runs.length === 0) return label.length > 0 ? { runs: label } : null;
  // Fehlt nur die Beschriftung (leerer Platzhalter), bleibt der Wert bündig; ein leerer Abschnitt wie bei einer leeren Zeile
  return { label: label.length > 0 ? label : emptyLine(), runs };
}

/** Leere Zeilen am Ende fallen weg: Zu sehen sind sie nicht, und unten bündig verschöben sie die Spalte nach oben */
function columnRows(text: string, values: FooterValues, alignValues: boolean): FooterLine[] {
  const lines = columnLines(text, alignValues)
    .map((line) => footerLine(line, values, alignValues))
    .filter((line): line is FooterLine => line !== null);
  while (lines.length > 0 && isEmptyLine(lines.at(-1)!.runs)) lines.pop();
  return lines;
}

export function fillFooterColumn(text: string, values: FooterValues): string[] {
  return columnRows(text, values, false).map((line) => plainLine(line.runs));
}

/**
 * Pflichtangabe, die auf dem Blatt noch fehlt: footerIssues sieht beim Speichern nur den Text, ob die Firma die genannte Nummer
 * hat, zeigt sich erst hier. Die USt-IdNr. geht vor; Reverse Charge und innergemeinschaftliche Lieferung verlangen sie (§ 14a UStG).
 */
function missingTaxLine(filled: readonly string[], values: FooterValues, labels: FooterTaxLabels, needsVatId: boolean): string | null {
  const shown = (value: string) => Boolean(value) && filled.some((line) => line.includes(value));
  if (shown(values.ustid) || (!needsVatId && shown(values.steuernummer))) return null;
  if (values.ustid) return `${labels.vatId} ${values.ustid}`;
  return values.steuernummer && !shown(values.steuernummer) ? `${labels.taxNumber} ${values.steuernummer}` : null;
}

/** Die WEEE-Reg.-Nr. ist keine Pflichtangabe des Fußes, steht aber auf dem Blatt, sobald die Firma sie hat */
function missingWeeeLine(filled: readonly string[], values: FooterValues, labels: FooterTaxLabels): string | null {
  return values.weee && !filled.some((line) => line.includes(values.weee)) ? `${labels.weee} ${values.weee}` : null;
}

export interface FooterTaxLabels {
  taxNumber: string;
  vatId: string;
  weee: string;
}

/** Spalten mit eingesetzten Werten. Fehlende Pflichtangaben kommen ans Ende der letzten Spalte. */
export function customFooterRows(
  columns: readonly string[],
  values: FooterValues,
  {
    labels = { taxNumber: "Steuernummer", vatId: "USt-IdNr.", weee: "WEEE-Reg.-Nr." },
    needsVatId = false,
    alignValues = false,
  }: {
    labels?: FooterTaxLabels;
    needsVatId?: boolean;
    alignValues?: boolean;
  } = {},
): FooterLine[][] {
  const filled = columns.map((column) => columnRows(column, values, alignValues));
  // Spalten ganz ohne Platzhalter dafür weist footerIssues schon beim Speichern ab
  if (!columns.some((column) => TAX_PLACEHOLDER.test(column))) return filled;
  const shown = filled.flat().map((row) => plainLine(flattenFooterLine(row)));
  const added = [missingTaxLine(shown, values, labels, needsVatId), missingWeeeLine(shown, values, labels)]
    .filter((line): line is string => line !== null)
    .map((line): FooterLine => ({ runs: [plainRun(line)] }));
  if (added.length === 0) return filled;
  return filled.map((column, index) => (index === filled.length - 1 ? [...column, ...added] : column));
}

export function customFooterRuns(...args: Parameters<typeof customFooterRows>): FormattedTextRun[][][] {
  return customFooterRows(...args).map((column) => column.map(flattenFooterLine));
}

/** Dieselben Spalten als Text, ohne Auszeichnungen */
export function customFooter(...args: Parameters<typeof customFooterRuns>): string[][] {
  return customFooterRuns(...args).map((column) => column.map(plainLine));
}
