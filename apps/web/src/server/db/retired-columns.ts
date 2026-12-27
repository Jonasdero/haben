/*
 * Register der abgelösten Spalten: Sie bleiben für Altbestand stehen, neue Werte lehnt die Datenbank ab
 * (haben_reject_retired_column, je Spalte ein Trigger für INSERT und einer für UPDATE). Wer eine Spalte ablöst, trägt sie hier
 * ein und legt die Trigger in einer Migration an; Vorbild ist 0640_abgeloeste_spalten.sql. retired-columns.test.ts prüft das
 * Verhalten jedes Eintrags und dass Register und Datenbank übereinstimmen.
 */
export const RETIRED_COLUMNS = [
  { table: "documents", column: "category", empty: null, replacement: "document_splits.category", issue: "#1975" },
  { table: "documents", column: "own_account_id", empty: null, replacement: "document_splits.own_account_id", issue: "#1975" },
  { table: "documents", column: "private_share", empty: 0, replacement: "document_splits (Position privatentnahme)", issue: "#1975" },
] as const;
