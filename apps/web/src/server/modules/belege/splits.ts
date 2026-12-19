import {
  allocationSchema,
  CUSTOM_RATE_MAX,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_KEYS,
  MAX_BELEG_POSITIONEN,
  PRIVATENTNAHME,
  privatZulaessig,
  splitIssues,
  type AllocatedSplitLine,
  type ExpenseCategory,
  type Rechtsform,
  inCents,
  inBasisPoints,
  type Prozent,
} from "@haben/core";
import { z } from "zod";
import { einzigePosition, istEntnahme, type Belegposition } from "./positionen.ts";

/*
 * Eingabe und Prüfung der Positionen eines Belegs (#271, #1975). Die Positionen tragen Kategorie, Steuersatz und Netto;
 * die Steuer des Satzes verteilt Haben beim Speichern auf sie (beleg-eingabe.ts). Lesen und Schreiben stehen in
 * positionen.ts.
 *
 * Die freie Beschreibung der Position (#1975) ist Persistenz- und Anzeigesache: Sie wird gespeichert und mit den
 * Positionen ausgeliefert, steckt aber nicht in DocumentSplitLine/AllocatedSplitLine. Gebucht, gerechnet und geprüft wird
 * über Konto, Satz und Betrag; splitLines() lässt sie deshalb weg.
 */
/**
 * Höchstzahl der Positionen eines Belegs samt Entnahmen: 50 Positionen, jede mit ihrem Privatanteil. Die Auslesung gibt
 * jeder erkannten Zeile ihre eigene Entnahme (positionenAusZeilen), ein solcher Beleg muss sich wieder speichern lassen
 */
export const MAX_POSITIONEN = MAX_BELEG_POSITIONEN * 2;

export const splitInputSchema = z.object({
  category: z.enum(EXPENSE_CATEGORY_KEYS),
  /** Eigenes Sachkonto (#270) der Kategorie; fehlt = das Konto der Kategorie */
  ownAccountId: z.uuid().nullable().default(null),
  kost1Id: z.uuid().nullable().optional(),
  kost2Id: z.uuid().nullable().optional(),
  // Wie die Beträge des Belegs: auch ein eigener Satz (#696)
  taxRate: inBasisPoints(z.number().int().min(0).max(CUSTOM_RATE_MAX)),
  net: inCents(z.number().int().min(-100_000_000_00).max(100_000_000_00)),
  /**
   * Nur an einer Entnahme in Euro: ihre Steuer, wenn der Anteil vom Brutto einer Position abgespalten ist
   * (privatanteilAbspalten, #1975). Fehlt sie, verteilt allocateSplitTax die Steuer des Satzes nach Netto.
   */
  tax: inCents(z.number().int().min(-100_000_000_00).max(100_000_000_00)).nullable().default(null),
  /** Freie Beschreibung der Zeile (#1975); nicht angegeben oder leer = keine Beschreibung */
  description: z.string().trim().max(200).default(""),
  /** Nur an einem Privatanteil (#1975): Platz (ab 1) seiner Ausgangsposition in derselben Liste; null = kein Verweis */
  parentId: z.number().int().min(1).max(MAX_POSITIONEN).nullable().default(null),
  /** Nur an einem Privatanteil (#2721): wie sein Betrag entstand, heute die Fläche; null = als Prozentsatz oder Betrag */
  allocation: allocationSchema.nullable().default(null),
});

/**
 * Eine Position des Formulars mit Positionen (#1975): wie eine Zeile der Aufteilung, nur darf die Kategorie im Entwurf
 * noch fehlen. Gebucht wird erst mit Kategorie in jeder Position (splitBookingIssues).
 */
export const positionInputSchema = splitInputSchema.extend({
  category: splitInputSchema.shape.category.nullable(),
  /** Abweichung der eingegebenen Bruttosteuer von der einzeln gerundeten Steuer der ganzen Position. */
  rundungscent: z.number().int().min(-1).max(1).optional(),
});

export type PositionInput = z.output<typeof positionInputSchema>;

/**
 * Zeilen als Kontierungszeilen für Buchung, EÜR und Prüfung. Mit `eigene` (ID → Nummer, loadOwnAccountNumbers) bucht eine
 * Zeile auf ihr eigenes Sachkonto (#270); ohne gilt das Konto der Kategorie.
 */
export function splitLines(
  splits: readonly (Pick<Belegposition, "category" | "taxRate" | "net" | "tax"> & { ownAccountId?: string | null; vorsteuerAnteil?: number | null })[],
  eigene: ReadonlyMap<string, string> = new Map(),
): AllocatedSplitLine[] {
  return splits.map(({ category, taxRate, net, tax, ownAccountId, vorsteuerAnteil }) => {
    const account = ownAccountId ? eigene.get(ownAccountId) : undefined;
    return {
      category: category as ExpenseCategory,
      ...(account ? { account } : {}),
      taxRate,
      net,
      tax,
      ...(vorsteuerAnteil !== undefined && vorsteuerAnteil !== null ? { vorsteuerAnteil } : {}),
    };
  });
}

/**
 * Was gegen das Buchen eines aufgeteilten Belegs spricht. Belege mit deutscher Umsatzsteuer in Euro und § 13b (EU und
 * Drittland, #508). Innergemeinschaftlicher Erwerb, Privatanteil und Fremdwährung verteilen Steuer bzw. Beträge anders;
 * sie lehnt Haben mit Aufteilung ab.
 */
export function splitBookingIssues(
  doc: { reverseCharge: string | null; privateShare: Prozent; currency: string },
  amounts: { taxRate: number; net: number; tax: number }[],
  splits: readonly Pick<Belegposition, "category" | "taxRate" | "net" | "tax">[],
  /** Ohne Angabe wird die Rechtsform nicht geprüft; das Buchen prüft sie in jedem Fall */
  rechtsform?: Rechtsform,
): string[] {
  const issues: string[] = [];
  // Eine Entnahme gibt es nur im Einzelunternehmen; in GmbH und UG ist privat Genutztes Arbeitslohn oder verdeckte
  // Gewinnausschüttung (#1975). Dieselbe Regel wie am Beleg und in der Buchung: privatZulaessig
  if (rechtsform && !privatZulaessig(rechtsform) && splits.some((s) => s.category === PRIVATENTNAHME))
    issues.push("Einen Privatanteil gibt es nur im Einzelunternehmen");
  if (doc.reverseCharge === "ig_erwerb") issues.push("Innergemeinschaftlicher Erwerb mit Aufteilung wird nicht unterstützt");
  // § 13b Abs. 1 und Abs. 2 Nr. 1 UStG: nur sonstige Leistungen und Werklieferungen, wie ohne Aufteilung (bookingIssues)
  else if (doc.reverseCharge && splits.some((s) => s.category === "wareneinkauf")) issues.push("Bei Wareneinkäufen gilt § 13b nicht");
  if (doc.privateShare > 0) issues.push("Ein Privatanteil mit Aufteilung wird nicht unterstützt");
  if (doc.currency !== "EUR") issues.push("Fremdwährung mit Aufteilung wird nicht unterstützt");
  return [...issues, ...splitIssues(splitLines(splits), amounts)];
}

/**
 * Kontierung für Auswertungen, die zwischen einer Kategorie und einer Aufteilung rechnen (EÜR-Nebenbücher, #1975): Eine
 * Kategorie mit einer Position je Satz und ohne Entnahme rechnet wie früher ein Beleg ohne Aufteilung, mit dem
 * Privatanteil in Prozent am Beleg (Altbestand); alles andere über die Positionen als Zeilen (`splits`). Ohne Kategorie
 * gilt „sonstiges“ wie bisher.
 */
export function auswertungsKontierung(
  positionen: readonly Belegposition[],
  eigene: ReadonlyMap<string, string> = new Map(),
): { category: ExpenseCategory; splits?: AllocatedSplitLine[] } {
  const eine = einzigePosition(positionen);
  const jeSatzEine = new Set(positionen.map((p) => p.taxRate)).size === positionen.length;
  const kategorie = eine?.category && eine.category in EXPENSE_CATEGORIES ? (eine.category as ExpenseCategory) : "sonstiges";
  if (eine && jeSatzEine && !positionen.some(istEntnahme)) return { category: kategorie };
  return { category: kategorie, splits: splitLines(positionen, eigene) };
}
