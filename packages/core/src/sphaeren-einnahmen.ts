/*
 * Spende und Zuschuss ohne Gegenleistung (#3769), in der Bank als Kategorie (direkt-kategorie.ts), in der Kasse als
 * Behandlung (bareinnahme.ts): echter Zuschuss, kein Leistungsaustausch (UStAE 10.2 Abs. 7). Nur mit eingeschalteten
 * Sphären. SKR03 8603 bzw. SKR04 4830 ist eine Vorgabe von Haben, beide Kontenrahmen haben dafür kein eigenes Ertragskonto.
 */

export const SPHAEREN_EINNAHMEN = {
  spendeErhalten: {
    label: "Spende (erhalten)",
    hint: "Geldspende ohne Gegenleistung. Sponsoring mit Gegenleistung, etwa Werbung, gehört zu den Erlösen.",
  },
  zuschuss: {
    label: "Zuschuss (ohne Gegenleistung)",
    hint: "Geld für die laufende Arbeit, etwa von der Gemeinde. Nicht für Investitionszuschüsse, rückzahlbare Mittel und Zahlungen für eine Leistung.",
  },
} as const;

export type SphaerenEinnahme = keyof typeof SPHAEREN_EINNAHMEN;

export function istSphaerenEinnahme(kategorie: string | null | undefined): kategorie is SphaerenEinnahme {
  return kategorie != null && Object.hasOwn(SPHAEREN_EINNAHMEN, kategorie);
}

/** Was eine Spende oder einen Zuschuss ohne Sphären verhindert; null = buchbar. mitSphaeren: sphaerenAktiv(firma) */
export function sphaerenEinnahmeFehler(kategorie: string, mitSphaeren: boolean): string | null {
  if (mitSphaeren || !istSphaerenEinnahme(kategorie)) return null;
  return `„${SPHAEREN_EINNAHMEN[kategorie].label}“ gibt es nur mit eingeschalteten Sphären.`;
}
