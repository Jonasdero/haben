import type { Kontenrahmen } from "./posting.ts";

/**
 * Konten der Ergebnisverwendung nach dem Jahresergebnis (§ 158 AktG; § 275 Abs. 4 HGB: Veränderungen der Gewinnrücklagen erst
 * nach dem Posten „Jahresüberschuss/Jahresfehlbetrag“), ohne GuV-Posten (hgb.ts); DATEV-Kontenrahmen 2026.
 * Einstellungen in und Entnahmen aus Rücklagen, Gewinn- und Verlustvortrag, Vorabausschüttung und Ertrag aus der
 * Kapitalherabsetzung ändern das Ergebnis nicht, sie verteilen es.
 */
const ERGEBNISVERWENDUNG: Record<Kontenrahmen, readonly (readonly [von: string, bis: string])[]> = {
  SKR03: [
    ["2480", "2489"], // S. 15, Einstellungen in Rücklagen, Änderung steuerlicher Ausgleichsposten
    ["2495", "2499"], // S. 16, Einstellungen in Kapital- und Gewinnrücklagen
    ["2745", "2745"], // S. 17, „Ertrag aus der Kapitalherabsetzung“
    ["2795", "2799"], // S. 18, Entnahmen aus Kapital- und Gewinnrücklagen
    ["2840", "2870"], // S. 18, Entnahmen aus Rücklagen, Gewinn- und Verlustvortrag, 2870 „Vorabausschüttung“
  ],
  SKR04: [
    ["7700", "7790"], // S. 29, Gewinn- und Verlustvortrag, Entnahmen und Einstellungen, 7790 „Vorabausschüttung“
  ],
};

/** Ob ein Konto die Ergebnisverwendung bucht (BWA Form 01, Übersicht nach Zahlung von GmbH und UG) */
export const istErgebnisverwendung = (kontenrahmen: Kontenrahmen, account: string): boolean =>
  ERGEBNISVERWENDUNG[kontenrahmen].some(([von, bis]) => account >= von && account <= bis);
