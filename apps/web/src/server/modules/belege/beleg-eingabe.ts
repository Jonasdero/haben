import {
  betraegeAusPositionen,
  steuerDerBelegpositionen,
  positionenInEuro,
  privatanteilDerPositionen,
  type BasisPoints,
  type Cents,
  type ExpenseCategory,
  PRIVATENTNAHME,
  type Prozent,
} from "@haben/core";
import { UserError } from "../../errors.ts";
import { einzigePosition, ohnePlatz, positionenAusBeleg, type Belegposition, type NeuePosition } from "./positionen.ts";
import type { PositionInput, SplitInput } from "./splits.ts";

/*
 * Eingabe eines Belegs in Positionen (#1975, docs/adr/belege-positionen.md). Gespeichert werden nur Positionen; drei
 * Formen der Eingabe führen dorthin:
 *
 * - `positions`: Positionen mit Netto in Belegwährung. Die Beträge je Satz folgen daraus (betraegeAusPositionen); die
 *   Steuer je Satz bleibt laut Rechnung korrigierbar (§ 14 Abs. 4 Nr. 8 UStG) und steht dann in `amounts`.
 * - `splits`: die Aufteilung des bisherigen Formulars, mit Beträgen je Satz daneben.
 * - sonst Kategorie, eigenes Konto und Privatanteil am Beleg mit Beträgen je Satz (bisheriges Formular, Übergang). Daraus
 *   wird je Satz eine Position und für den Privatanteil eine Entnahme, vom Brutto gerundet (positionenAusBeleg).
 *
 * Kategorie, eigenes Konto und Privatanteil am Beleg speichert Haben danach nicht mehr; für das bisherige Formular stellt
 * `formularansicht` die Positionen wieder in dieser Form dar, solange sie sich so darstellen lassen.
 */

type Satzzeile = {
  taxRate: BasisPoints;
  net: Cents;
  tax: Cents;
  vorsteuerAnteil: BasisPoints | null;
  originalNet: Cents | null;
  originalTax: Cents | null;
};

/** Die Eingabe, soweit sie die Kontierung betrifft */
export interface Kontierungseingabe {
  category: ExpenseCategory | null;
  ownAccountId: string | null;
  kost1Id?: string | null;
  kost2Id?: string | null;
  privateShare: Prozent;
  currency: string;
  amounts: Satzzeile[];
  splits: SplitInput[];
  positions: PositionInput[];
}

const fremd = (eingabe: { currency: string }) => eingabe.currency !== "EUR";

/**
 * Beträge je Satz der Eingabe: mit `positions` aus ihnen summiert, die Steuer je Satz aus `amounts`, wenn sie dort für den
 * Satz steht, sonst kaufmännisch aus dem Netto; Vorsteueranteil je Satz aus `amounts`. Bei Fremdwährung gilt das für die
 * Beträge laut Beleg, Euro rechnet euroAmounts mit dem Kurs. Ohne `positions` die Beträge wie eingegeben.
 */
export function betraegeDerEingabe(eingabe: Kontierungseingabe): Satzzeile[] {
  if (eingabe.positions.length === 0) return eingabe.amounts;
  const korrektur = (rate: BasisPoints) => eingabe.amounts.find((a) => a.taxRate === rate);
  const steuer = eingabe.amounts.flatMap((a) => {
    const tax = fremd(eingabe) ? a.originalTax : a.tax;
    return tax === null ? [] : [{ taxRate: a.taxRate, tax }];
  });
  return betraegeAusPositionen(eingabe.positions, steuer).map(({ taxRate, net, tax }) => {
    const vorsteuerAnteil = korrektur(taxRate)?.vorsteuerAnteil ?? null;
    return fremd(eingabe)
      ? { taxRate, net: 0, tax: 0, vorsteuerAnteil, originalNet: net, originalTax: tax }
      : { taxRate, net, tax, vorsteuerAnteil, originalNet: null, originalTax: null };
  });
}

/** Eine mitgeschickte Steuer in Euro ist nur an der Privatentnahme erlaubt. */
function mitSteuer(
  positionen: readonly (Omit<NeuePosition, "tax"> & { tax?: Cents | null; rundungscent?: number })[],
  euro: readonly Satzzeile[],
): NeuePosition[] {
  if (positionen.some((p) => p.tax != null && p.category !== PRIVATENTNAHME)) {
    throw new UserError("Eine eigene Steuer gibt es nur an einer Privatentnahme; die Steuer der übrigen Positionen verteilt Haben.");
  }
  const steuern = steuerDerBelegpositionen(positionen, euro);
  return positionen.map(({ rundungscent: _rundungscent, ...p }, i) => ({ ...p, tax: steuern[i]! }));
}

/** Positionen der Eingabe mit den Euro-Beträgen je Satz (euroAmounts) */
export function positionenDerEingabe(eingabe: Kontierungseingabe, euro: readonly Satzzeile[]): NeuePosition[] {
  if (eingabe.positions.length > 0) {
    if (fremd(eingabe))
      return positionenInEuro(
        eingabe.positions.map(({ rundungscent: _rundungscent, ...p }) => ({ ...p, originalNet: p.net })),
        euro,
      );
    return mitSteuer(
      eingabe.positions.map((p) => ({ ...p, originalNet: null })),
      euro,
    );
  }
  if (eingabe.splits.length > 0) {
    // Die Aufteilung kennt keine Ausgangsposition und kein Netto laut Beleg; die Fläche gehört an `positions`
    if (eingabe.splits.some((s) => s.allocation)) throw new UserError("Eine Fläche gibt es nur an einem Privatanteil in den Positionen.");
    return mitSteuer(
      eingabe.splits.map((s) => ({ ...s, originalNet: null })),
      euro,
    );
  }
  return ohnePlatz(positionenAusBeleg({ ...eingabe, fremd: fremd(eingabe) }, euro));
}

/**
 * Die bisherige Form der Positionen: eine Kontierung (Kategorie, eigenes Konto) und ein Privatanteil in Prozent, aus dem
 * die Entnahmen entstanden sein können; null, wenn die Positionen anders aussehen (mehrere Kontierungen, eine Beschreibung,
 * eine Entnahme, die keine Prozentzahl ergibt). Bei Fremdwährung zählt das Netto laut Beleg, weil die Euro-Beträge ohne
 * Kurs 0 sind. `vorgabe` sind Prozentsätze, die bei mehreren passenden zuerst gelten, etwa die der Firmendaten.
 */
export function bisherigeForm(
  positionen: readonly Belegposition[],
  istFremd: boolean,
  vorgabe: (category: string | null) => Prozent | undefined = () => undefined,
): { category: ExpenseCategory | null; ownAccountId: string | null; kost1Id?: string | null; kost2Id?: string | null; privateShare: Prozent } | null {
  const eine = einzigePosition(positionen);
  if (positionen.length > 0 && !eine) return null;
  if (
    positionen.some(
      (p) => p.category !== PRIVATENTNAHME && ((p.kost1Id ?? null) !== (eine?.kost1Id ?? null) || (p.kost2Id ?? null) !== (eine?.kost2Id ?? null)),
    )
  )
    return null;
  if (positionen.some((p) => p.description !== "")) return null;
  // Eine Fläche ist mehr als ihr Prozentsatz: Aus der bisherigen Form neu gerechnet ginge sie verloren (#2721)
  if (positionen.some((p) => p.allocation)) return null;
  // Eine Aufteilung des bisherigen Formulars in Fremdwährung hat kein Netto laut Beleg; daraus ergäbe jede Prozentzahl 0
  if (istFremd && positionen.some((p) => p.originalNet === null)) return null;
  const zeilen = positionen.map((p) => ({ ...p, net: istFremd ? (p.originalNet ?? 0) : p.net, tax: istFremd ? 0 : p.tax }));
  const vorschlag = vorgabe(eine?.category ?? null);
  const privateShare = privatanteilDerPositionen(zeilen, vorschlag === undefined ? [] : [vorschlag]);
  if (privateShare === null) return null;
  return {
    category: (eine?.category as ExpenseCategory | null | undefined) ?? null,
    ownAccountId: eine?.ownAccountId ?? null,
    ...(eine?.kost1Id ? { kost1Id: eine.kost1Id } : {}),
    ...(eine?.kost2Id ? { kost2Id: eine.kost2Id } : {}),
    privateShare,
  };
}

/** Offene Belege mit späterem Kurs verwenden dieselbe Aufteilung wie beim Speichern mit bekanntem Kurs. */
export function positionenZumKurs(positionen: readonly Belegposition[], euro: readonly Satzzeile[]): NeuePosition[] {
  return positionenInEuro(ohnePlatz(positionen), euro);
}

/**
 * Der Beleg, wie ihn das bisherige Formular erwartet (Übergang bis zum Formular mit Positionen, #1975): Kategorie, eigenes
 * Konto und Privatanteil am Beleg aus den Positionen, wenn sie sich so darstellen lassen (bisherigeForm), sonst die
 * Positionen als Aufteilung. Festgeschriebener Altbestand trägt die Angaben noch selbst und bleibt, wie er ist.
 */
export function formularansicht<D extends { category: string | null; ownAccountId: string | null; privateShare: Prozent; currency: string }>(
  doc: D,
  positionen: readonly Belegposition[],
  vorgabe: (category: string | null) => Prozent | undefined = () => undefined,
): { document: D & { kost1Id: string | null; kost2Id: string | null }; splits: Belegposition[] } {
  const ohneKost = { ...doc, kost1Id: null, kost2Id: null };
  // Ein offener Entwurf mit Aufteilung und Privatanteil am Beleg (von 0352 nicht berührt) behält seine Aufteilung
  if (doc.privateShare !== 0 && doc.category === null && doc.ownAccountId === null) return { document: ohneKost, splits: [...positionen] };
  if (doc.category !== null || doc.ownAccountId !== null || doc.privateShare !== 0) return { document: ohneKost, splits: [] };
  const form = bisherigeForm(positionen, fremd(doc), vorgabe);
  if (form) return { document: { ...ohneKost, ...form, kost1Id: form.kost1Id ?? null, kost2Id: form.kost2Id ?? null }, splits: [] };
  return { document: ohneKost, splits: [...positionen] };
}
