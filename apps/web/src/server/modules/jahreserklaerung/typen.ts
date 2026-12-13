import type { Cents } from "@haben/core";
import type { AveuerAnlage, EuerFigures } from "@haben/elster";
import type { ZehnTageKennzeichen } from "../auswertungen/index.ts";
import type { CompanyField } from "../stammdaten/index.ts";

// Typen, die mehrere Dateien der Jahreserklärung teilen; sie stehen hier, damit keine davon annual.ts importieren muss

export type AnnualForm = "ust" | "euer";
/** Im Verlauf stehen auch Körperschaft- und Gewerbesteuer und die bis #2739 aus Haben gesendeten oder vermerkten Einkommensteuererklärungen */
export type VerlaufForm = AnnualForm | "est" | "kst" | "gewst";

export interface Issue {
  /** fehler: nicht sendbar; hinweis: sendbar, aber prüfen */
  tone: "fehler" | "hinweis";
  text: string;
  link?: "/einstellungen" | "/anlagen" | "/umsatzsteuer" | "/bank" | "/pauschalen";
  /** Bereich der Einstellungen für den Link; am Handy zeigt /einstellungen ohne Bereich nur die Liste */
  bereich?: "firma" | "persoenlich";
  /** Feld der Firmendaten, in das der Link springt */
  feld?: CompanyField;
  /** Zeitraum der Umsatzsteuer für den Link („2025-Q4“); ohne Angabe leitet /umsatzsteuer auf den laufenden Zeitraum um */
  zeitraum?: string;
}

export interface IssueOptions {
  /** Für das Jahr liegt ein Vermerk „außerhalb von Haben abgegeben“ vor; Meldungen aus Habens eigenen (leeren) Daten treten zurück (#869) */
  vermerkt?: boolean;
}

export interface EuerYear {
  /** Jahr der Erklärung; die Zeilen der Anlage EÜR in den Meldungen richten sich danach (euerUstZeilen) */
  year: number;
  figures: EuerFigures;
  einnahmen: Cents;
  ausgaben: Cents;
  gewinn: Cents;
  anlagen: AveuerAnlage[];
  /** Anlagen, deren AfA bzw. Privatnutzung für das Jahr noch nicht gebucht ist */
  pendingAssets: number;
  offeneIabPruefungen: number;
  offeneIabReste: number;
  /** Lohnzahlungen um den Jahreswechsel (§ 11 Abs. 2 Satz 2 EStG), siehe lohnZahlungenUmJahreswechsel */
  lohnUmJahreswechsel: number;
  /** Umsatzsteuer früherer Jahre um den Jahreswechsel, siehe umsatzsteuerVorjahreUmJahreswechsel */
  ustUmJahreswechsel: number;
  /** Vorauszahlungen für das Vorjahr, die hier zählen, weil es gesperrt war (vorauszahlungVorjahrHinweis) */
  vorauszahlungHinweis: string | null;
  /** Welche Vorauszahlungen um den Jahreswechsel diese EÜR verschiebt; wird mit der Übermittlung gespeichert (ZEHN_TAGE_REGEL) */
  zehnTage: ZehnTageKennzeichen;
  /** Umsatzsteuer, die zwischen Zeile 18 und Zeile 58 umgegliedert wurde (#933); leer, wenn nichts umzugliedern war */
  ustUmgliederung: string[];
  /**
   * Tagespauschale, die im Jahr mit dem Arbeitszimmer zusammenfällt (Nr. 6c Satz 3, „soweit“), mit den Monaten, die
   * den Ausschluss tragen. Steht getrennt von `figures`, weil die Anzeige beide Beträge zeigen muss und nur Summe und
   * Übermittlung gekürzt werden.
   */
  tagespauschaleAusschluss: { betrag: Cents; monate: number[] };
  /** Betrag der gebuchten Jahrespauschale des Jahres; `figures.arbeitszimmer` enthält sie zusammen mit den Belegen */
  jahrespauschale: Cents;
}

export interface AnnualSubmitOptions {
  kind: "validate" | "test" | "send";
  pin?: string;
  berichtigung?: boolean;
  herstellerId?: string;
  today: string;
}
