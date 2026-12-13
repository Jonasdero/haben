import { mehrereTeilleistungsmonate, normalizeUstId, ustIdAufbauProblem, ustIdProblem } from "@haben/core";
import type { ReactNode } from "react";
import type { BookingIssue } from "../server/modules/belege/index.ts";

export interface WeitereAngabenWerte {
  currency: string;
  ustId: string;
  /** Häkchen „Teilleistungen je Monat“ (#2182), nur wenn es gilt */
  teilleistungen?: boolean;
}

/**
 * Die Felder in „Steuer und Währung“ am Beleg (#355), benannt wie dort (`documentInputSchema`). Meldet die Prüfung im Browser
 * oder der Server einen Fehler an einem davon, klappt die Seite den Abschnitt auf. Fälligkeit und Leistung stehen in den
 * Belegdaten, die Notiz in einem eigenen Abschnitt.
 */
const STEUER_UND_WAEHRUNG_FELDER = [
  "supplierUstId",
  "teilleistungen13b",
  "currency",
  "exchangeRate",
  "exchangeRateDate",
  "vorsteuerAnteil",
] as const satisfies readonly NonNullable<BookingIssue["feld"]>[];
/** Der Vorsteueranteil des Belegs und je Satz, wie die Prüfung im Browser sie nennt (`documentFieldErrors`) */
const VORSTEUER_FELD = /^vorsteuer(-\d+)?$/;
export const inSteuerUndWaehrung = (feld: string | undefined): boolean =>
  (STEUER_UND_WAEHRUNG_FELDER as readonly string[]).includes(feld ?? "") || VORSTEUER_FELD.test(feld ?? "");

/**
 * USt-IdNr. aus einem anderen EU-Land, wie der Server sie beim Erwerb annimmt (`ustIdProblem`, Aufbau je Mitgliedstaat);
 * ohne Nordirland (XI), dessen Nummern nur für Waren gelten, nicht für den Hinweis auf § 13b
 */
export const isEuVatId = (text: string) => {
  const ustId = normalizeUstId(text);
  return !ustId.startsWith("XI") && (ustIdProblem(ustId, "L") ?? ustIdAufbauProblem(ustId)) === null;
};

/** Wie das Schema des Servers (`documentInputSchema`): ein Leistungsende vor dem Beginn lehnt er ab */
export const leistungsendeFehler = (serviceFrom: string, serviceTo: string) =>
  serviceFrom && serviceTo && serviceFrom > serviceTo ? "Das Ende der Leistung liegt vor dem Beginn." : null;

/**
 * Das Häkchen „Teilleistungen je Monat“ (#2182) steht nur dort, wo es etwas ändert und gebucht werden kann: § 13b mit
 * EU-Leistung, in Euro, keine Gutschrift (Brutto nicht negativ) und ein Leistungszeitraum, dessen Teilleistungen in mehr
 * als einem Monat enden; sonst schickt das Formular „nein“. Fremdwährung und Gutschrift lehnt sonst erst die Prüfung vor
 * dem Buchen ab, nicht am Feld.
 */
export const teilleistungenWaehlbar = (reverseCharge: string | null, serviceFrom: string, serviceTo: string, foreign = false, gross: number | null = null) =>
  reverseCharge === "eu" && !foreign && !(gross !== null && gross < 0) && mehrereTeilleistungsmonate(serviceFrom, serviceTo);

/** Was in „Steuer und Währung“ am Beleg gesetzt ist, für die Überschrift des zugeklappten Abschnitts: „USD, Teilleistungen je Monat“ */
export function weitereAngabenKurz(werte: WeitereAngabenWerte): string {
  return [werte.currency.trim().toUpperCase(), werte.ustId.trim() && `USt-IdNr. ${werte.ustId.trim()}`, werte.teilleistungen && "Teilleistungen je Monat"]
    .filter(Boolean)
    .join(", ");
}

/**
 * Aufklappbarer Bereich für Seltenes am Kontakt (#1253). `offen` und `onOffen` hält die Seite selbst, damit sie den Bereich
 * aufklappen kann, wenn ein Feld darin einen Fehler hat oder gebraucht wird: Ein Fehler im zugeklappten Bereich fände
 * weder Fokus noch Auge. Die gesetzten Werte stehen in der Überschrift, nichts fällt weg.
 */
export function WeitereAngaben({ kurz, offen, onOffen, children }: { kurz: string; offen: boolean; onOffen: (offen: boolean) => void; children?: ReactNode }) {
  return (
    <details className="weitere-angaben" open={offen} onToggle={(event) => onOffen(event.currentTarget.open)} style={{ gridColumn: "1 / -1" }}>
      <summary
        onClick={(event) => {
          // Der Zustand gehört der Seite: Der Browser meldet das Umschalten erst im nächsten Bild, bis dahin hinkte `offen` hinterher
          event.preventDefault();
          onOffen(!offen);
        }}
      >
        <strong>Weitere Angaben</strong>
        {kurz && <span className="muted">: {kurz}</span>}
      </summary>
      <div className="form-grid" style={{ marginTop: 12 }}>
        {children}
      </div>
    </details>
  );
}
