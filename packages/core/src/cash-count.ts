import type { Cents } from "./money.ts";

/* Kasse zählen (#3364): Scheine und Münzen in Euro, ihre Summe und die Differenz zum Bestand laut Kassenbuch. */

/** Werte in Cent, vom größten zum kleinsten */
export const CASH_NOTES: readonly Cents[] = [50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500];
export const CASH_COINS: readonly Cents[] = [200, 100, 50, 20, 10, 5, 2, 1];
export const CASH_VALUES: readonly Cents[] = [...CASH_NOTES, ...CASH_COINS];

/** Höchste Anzahl je Schein oder Münze */
export const MAX_CASH_PIECES = 99_999;

/** Wie oft ein Schein oder eine Münze in der Kasse liegt */
export interface CashPieces {
  value: Cents;
  count: number;
}

export const cashPiecesTotal = (pieces: readonly CashPieces[]): Cents => pieces.reduce((sum, p) => sum + p.value * p.count, 0);

export const cashDenominationText = (value: Cents): string => (value >= 100 ? `${value / 100} €` : `${value} ct`);

/** Differenz: gezählt minus Bestand laut Kassenbuch */
export const cashDifferenceText = (difference: Cents): "Fehlbetrag" | "stimmt" | "Überschuss" =>
  difference === 0 ? "stimmt" : difference < 0 ? "Fehlbetrag" : "Überschuss";
