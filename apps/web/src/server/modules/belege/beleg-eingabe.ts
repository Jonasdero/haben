import {
  betraegeAusPositionen,
  steuerDerBelegpositionen,
  positionenInEuro,
  entnahmePasstZuProzent,
  prozentAusNetto,
  taxOf,
  type BasisPoints,
  type Cents,
  PRIVATENTNAHME,
} from "@haben/core";
import { UserError } from "../../errors.ts";
import { saetzeGegenlaeufig } from "./abrechnung-rundung.ts";
import { abrechnungBetraege, type AbrechnungMerker, type Betragszeile } from "./extraction-abrechnung.ts";
import { istVorgabePosition } from "./kostenstellen-vorgabe.ts";
import { anteileJeZeile, ohnePlatz, positionenAusBeleg, type Belegposition, type NeuePosition } from "./positionen.ts";
import type { PositionInput } from "./splits.ts";

/*
 * Eingabe eines Belegs in Positionen (#1975, docs/adr/belege-positionen.md). Gespeichert werden nur Positionen:
 *
 * - `positions`: Positionen mit Netto in Belegwährung. Die Beträge je Satz folgen daraus (betraegeAusPositionen); die
 *   Steuer je Satz bleibt laut Rechnung korrigierbar (§ 14 Abs. 4 Nr. 8 UStG) und steht dann in `amounts`.
 * - ohne `positions` die Beträge je Satz, wie eingegeben, mit einer Position je Satz ohne Kategorie, etwa im Entwurf.
 *
 * Kategorie, eigenes Konto und Privatanteil am ganzen Beleg nimmt die Eingabe nicht an. Am Beleg stehen sie nur noch bei
 * festgeschriebenem Altbestand, den positionen.ts liest.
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
  currency: string;
  amounts: Satzzeile[];
  positions: PositionInput[];
}

const fremd = (eingabe: { currency: string }) => eingabe.currency !== "EUR";

/**
 * Beträge je Satz der Eingabe: mit `positions` aus ihnen summiert, die Steuer je Satz aus `amounts`, wenn sie dort für den
 * Satz steht, sonst kaufmännisch aus dem Netto; Vorsteueranteil je Satz aus `amounts`. Bei Fremdwährung gilt das für die
 * Beträge laut Beleg, Euro rechnet euroAmounts mit dem Kurs. Ohne `positions` die Beträge wie eingegeben. Die leere
 * Position mit der Kostenstelle vom Hochladen (#3501) ergibt keinen Satz zu 0,00 €, außer die Steuer laut Beleg steht schon da.
 */
export function betraegeDerEingabe(eingabe: Kontierungseingabe): Satzzeile[] {
  if (eingabe.positions.length === 0) return eingabe.amounts;
  const korrektur = (rate: BasisPoints) => eingabe.amounts.find((a) => a.taxRate === rate);
  const steuer = eingabe.amounts.flatMap((a) => {
    const tax = fremd(eingabe) ? a.originalTax : a.tax;
    return tax === null ? [] : [{ taxRate: a.taxRate, tax }];
  });
  const mitBetrag = eingabe.positions.filter((p) => !istVorgabePosition(p) || steuer.some((s) => s.taxRate === p.taxRate && s.tax !== 0));
  return betraegeAusPositionen(mitBetrag, steuer).map(({ taxRate, net, tax }) => {
    const vorsteuerAnteil = korrektur(taxRate)?.vorsteuerAnteil ?? null;
    return fremd(eingabe)
      ? { taxRate, net: 0, tax: 0, vorsteuerAnteil, originalNet: net, originalTax: tax }
      : { taxRate, net, tax, vorsteuerAnteil, originalNet: null, originalTax: null };
  });
}

/**
 * Eine Abrechnung über einen Zeitraum gibt es nur in Euro (#3005): Die Differenz wird im Verhältnis der Kosten auf die
 * Steuersätze verteilt, für eine Fremdwährung gäbe es keinen Kurs je Kostenzeile. Beim Speichern und in der Vorschau
 * dieselbe Meldung.
 */
export const ABRECHNUNG_NUR_EURO =
  "Eine Abrechnung über einen Zeitraum gibt es nur in Euro: Die Differenz wird im Verhältnis der Kosten auf die Steuersätze verteilt.";

/**
 * Warum sich die Differenz nicht auf die Kostenpositionen aufteilen lässt. Speichern lehnt damit ab, und ein gespeicherter
 * Entwurf nennt denselben Grund vor dem Buchen (abrechnung-buchungsreife.ts)
 */
export const abrechnungNichtTeilbar = (kosten: Parameters<typeof saetzeGegenlaeufig>[0]): string =>
  saetzeGegenlaeufig(kosten)
    ? "Bei einem Steuersatz sind die Kosten zusammen im Minus, bei einem anderen im Plus. Daraus lässt sich die Differenz nicht auf die Steuersätze aufteilen. Bitte Netto und Steuersatz der Positionen prüfen."
    : "Die Differenz der Abrechnung lässt sich nicht auf die Steuersätze der Kostenpositionen aufteilen; bitte Netto und Steuersatz der Positionen prüfen.";

/** Eine Betragszeile, aus der eine Abrechnung ohne Kostenpositionen die Differenz nehmen kann */
export type AbrechnungsSatz = {
  taxRate: BasisPoints;
  net: Cents;
  tax: Cents;
  vorsteuerAnteil: BasisPoints | null;
};

/**
 * Die Beträge je Satz einer Abrechnung über einen Zeitraum (#3005): die Differenz aus Aufwand und Zahlungen, im Verhältnis
 * der Kostenpositionen geteilt, dazu der Vorsteueranteil je Satz aus der Eingabe. Die Positionen selbst bleiben die
 * Aufstellung der Kosten und tragen keine Beträge des Belegs. Ohne Kostenpositionen (der Beleg nennt nur eine Kostensumme,
 * Auslesung oder gespeicherte Betragszeilen) kommt die Differenz aus diesen Betragszeilen; gibt es auch keine, bleibt sie
 * leer, damit sich der Entwurf speichern lässt und Buchen an der fehlenden Kontierung anhält. Lässt sich die Differenz
 * dagegen nicht aufteilen, bleibt der Beleg stehen, statt eine Aufteilung zu raten. Mit `netto` (§ 13b, Erwerb) ist die
 * Differenz netto, wie der Beleg sie nennt.
 */
export function abrechnungAmounts(kosten: readonly NeuePosition[], merker: AbrechnungMerker, gegeben: readonly AbrechnungsSatz[], netto: boolean) {
  const grundlage: readonly Betragszeile[] = kosten.length > 0 ? kosten : gegeben;
  const geteilt =
    grundlage.length === 0
      ? []
      : abrechnungBetraege(
          grundlage.map(({ taxRate, net, tax }) => ({ taxRate, net, tax })),
          merker,
          netto,
        );
  if (geteilt === null)
    throw new UserError(
      kosten.length > 0
        ? abrechnungNichtTeilbar(kosten)
        : "Die Differenz der Abrechnung lässt sich nicht aufteilen: Es gibt weder Kostenpositionen noch Beträge, aus denen sie sich auf die Steuersätze verteilen lässt; bitte Netto und Steuersatz der Beträge prüfen.",
    );
  return geteilt.map((a) => ({
    taxRate: a.taxRate,
    net: a.net,
    tax: a.tax,
    vorsteuerAnteil: gegeben.find((g) => g.taxRate === a.taxRate)?.vorsteuerAnteil ?? null,
    originalNet: null,
    originalTax: null,
  }));
}

/**
 * Gehört die Steuer einer Kostenposition oder Entnahme zu ihrem Netto? Beim Teilen vom Brutto weichen Netto und Steuer der
 * Entnahme um zusammen bis zu 2 Cent ab (docs/adr/privatanteil-rundung.md).
 */
export const steuerPasstZumNetto = ({ net, tax, taxRate }: Betragszeile): boolean => Math.abs(tax - taxOf(net, taxRate)) <= 2;

/**
 * Positionen einer Abrechnung (#3005): Die Beträge des Belegs sind die Differenz aus Aufwand und Zahlungen, nicht die
 * Aufstellung; aus ihnen ist keine Steuer zu verteilen. Jede Position trägt deshalb die Steuer ihres eigenen Netto, eine
 * Entnahme die von ihr angegebene. Ohne sie stünde die Aufstellung ohne Steuer da: Das Speichern wiese eine Fläche ab
 * (Steuer der Entnahme gegen die der Position) und die Buchung könnte den privaten Teil der Vorsteuer nicht abziehen.
 */
export function positionenDerAbrechnung(eingabe: Kontierungseingabe): NeuePosition[] {
  const positionen = positionenDerEingabe({ ...eingabe, amounts: [] }, []);
  return entnahmenNeuTeilen(positionen.map((p, i) => ({ ...p, tax: eingabe.positions[i]?.tax ?? taxOf(p.net, p.taxRate) })));
}

const steuerFalsch = (p: NeuePosition) => p.category === PRIVATENTNAHME && !steuerPasstZumNetto(p);

/**
 * Entnahmen mit einer Steuer, die nicht zu ihrem Netto passt: Bis v0.19.1 teilte die Auslesung mit der Steuer der Differenz
 * (3,80 € statt 38,00 €), und das Formular schickt die Entnahme so zurück. Die Position daneben trägt schon die eigene
 * Steuer; zusammen ergäben sie einen zu kleinen Anteil. Auch das Netto der Entnahme ist dann um Rundungscents verschoben.
 * Tragen alle Entnahmen einen Prozentsatz, wird deshalb neu geteilt wie bei der Auslesung, außer wo Netto und Steuer schon
 * passen. Sonst bekommt nur die falsche Steuer ihren richtigen Wert.
 */
function entnahmenNeuTeilen(positionen: readonly NeuePosition[]): NeuePosition[] {
  if (!positionen.some(steuerFalsch)) return [...positionen];
  const neu = neuGeteilt(positionen);
  return positionen.map((p, i) => ({ ...p, ...(neu.get(i) ?? (steuerFalsch(p) ? { tax: taxOf(p.net, p.taxRate) } : {})) }));
}

/** Netto und Steuer der neu geteilten Kostenpositionen und Entnahmen nach ihrem Platz; leer ohne gemeinsamen Prozentsatz */
function neuGeteilt(positionen: readonly NeuePosition[]): Map<number, { net: Cents; tax: Cents }> {
  const paare = positionen.flatMap((entnahme, i) => {
    const platz = entnahme.category === PRIVATENTNAHME && !entnahme.allocation && entnahme.parentId ? entnahme.parentId - 1 : -1;
    const kosten = positionen[platz];
    return kosten ? [{ entnahme, i, kosten, platz, taxRate: entnahme.taxRate, gesamt: kosten.net + entnahme.net, privat: entnahme.net }] : [];
  });
  const prozent = prozentAusNetto(paare);
  if (prozent === null) return new Map();
  const falsch = paare.filter(
    (p) => steuerFalsch(p.entnahme) || !entnahmePasstZuProzent({ net: p.gesamt, tax: p.kosten.tax + p.entnahme.tax }, p.entnahme, prozent),
  );
  const privat = anteileJeZeile(
    falsch,
    falsch.map((p) => p.gesamt),
    falsch.map((p) => taxOf(p.gesamt, p.taxRate)),
    falsch.map(() => prozent),
  );
  return new Map(
    falsch.flatMap((p, k) => {
      const net = p.gesamt - privat[k]!.net;
      return [[p.platz, { net, tax: taxOf(net, p.taxRate) }] as const, [p.i, privat[k]!] as const];
    }),
  );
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
  if (eingabe.positions.length === 0) {
    return ohnePlatz(positionenAusBeleg({ category: null, ownAccountId: null, privateShare: 0, fremd: fremd(eingabe) }, euro));
  }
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

/** Offene Belege mit späterem Kurs verwenden dieselbe Aufteilung wie beim Speichern mit bekanntem Kurs. */
export function positionenZumKurs(positionen: readonly Belegposition[], euro: readonly Satzzeile[]): NeuePosition[] {
  return positionenInEuro(ohnePlatz(positionen), euro);
}
