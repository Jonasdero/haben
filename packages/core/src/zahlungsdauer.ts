import { roundHalfAwayFromZero, type BasisPoints } from "./money.ts";

/*
 * Zahlungsdauer: wie lange ein Kunde für eine Rechnung braucht (Auswertungen › Kunden, #1384). Rechnet nur aus
 * Rechnungsdatum, Fälligkeit und den Zahlungen mit Tag und Betrag; bucht nichts.
 */

export interface Zahlung {
  /** JJJJ-MM-TT */
  datum: string;
  /** Eingang positiv, Rückzahlung negativ; sie mindert die jüngsten vorherigen Eingänge zuerst */
  betrag: number;
}

export interface RechnungsDauer {
  /** Tage vom Rechnungsdatum bis zur Zahlung, bei Teilzahlungen nach Betrag gewichtet und gerundet */
  tageBisZahlung: number;
  /** Tage nach der Fälligkeit, gewichtet und gerundet; vor der Fälligkeit (Skonto) negativ */
  tageUeberFaelligkeit: number;
  /** Alles war am Fälligkeitstag oder früher bezahlt */
  puenktlich: boolean;
  /** Tag der letzten Zahlung */
  bezahltAm: string;
}

export interface KundenDauer {
  anzahl: number;
  durchschnittBisZahlung: number;
  durchschnittUeberFaelligkeit: number;
  medianUeberFaelligkeit: number;
  puenktlichBp: BasisPoints;
}

function tageZwischen(von: string, bis: string): number {
  return Math.round((Date.parse(`${bis}T00:00:00Z`) - Date.parse(`${von}T00:00:00Z`)) / 86_400_000);
}

function wirksameEingaenge(zahlungen: Zahlung[]): Zahlung[] {
  const eingaenge: Zahlung[] = [];
  for (const z of [...zahlungen].sort((a, b) => a.datum.localeCompare(b.datum))) {
    if (z.betrag >= 0) eingaenge.push({ ...z });
    else {
      eingaenge.reduceRight((rest, eingang) => {
        const abzug = Math.min(eingang.betrag, rest);
        eingang.betrag -= abzug;
        return rest - abzug;
      }, -z.betrag);
    }
  }
  return eingaenge.filter((z) => z.betrag > 0);
}

/**
 * Dauer einer bezahlten Rechnung. Skonto ist keine Zahlung: der abgezogene Betrag fehlt in `zahlungen`, die Zahlung selbst
 * kommt in der Frist und zählt als pünktlich. Ohne Eingang (nur Ausbuchung, nur Rückzahlung) gibt es keine Dauer.
 */
export function zahlungsdauerRechnung(rechnung: { issueDate: string; dueDate: string; zahlungen: Zahlung[] }): RechnungsDauer | null {
  const eingaenge = wirksameEingaenge(rechnung.zahlungen);
  const summe = eingaenge.reduce((s, z) => s + z.betrag, 0);
  if (summe === 0) return null;
  const gewichtet = (von: string) => eingaenge.reduce((s, z) => s + tageZwischen(von, z.datum) * z.betrag, 0) / summe;
  const bezahltAm = eingaenge
    .map((z) => z.datum)
    .sort()
    .at(-1)!;
  return {
    tageBisZahlung: roundHalfAwayFromZero(gewichtet(rechnung.issueDate)),
    tageUeberFaelligkeit: roundHalfAwayFromZero(gewichtet(rechnung.dueDate)),
    puenktlich: bezahltAm <= rechnung.dueDate,
    bezahltAm,
  };
}

function median(werte: number[]): number {
  const sortiert = [...werte].sort((a, b) => a - b);
  const mitte = sortiert.length >> 1;
  return sortiert.length % 2 === 1 ? sortiert[mitte]! : roundHalfAwayFromZero((sortiert[mitte - 1]! + sortiert[mitte]!) / 2);
}

/** Durchschnitt, Median und Anteil pünktlich über die bezahlten Rechnungen eines Kunden; null ohne Rechnung */
export function zahlungsdauerKunde(rechnungen: RechnungsDauer[]): KundenDauer | null {
  if (rechnungen.length === 0) return null;
  const mittel = (f: (r: RechnungsDauer) => number) => roundHalfAwayFromZero(rechnungen.reduce((s, r) => s + f(r), 0) / rechnungen.length);
  return {
    anzahl: rechnungen.length,
    durchschnittBisZahlung: mittel((r) => r.tageBisZahlung),
    durchschnittUeberFaelligkeit: mittel((r) => r.tageUeberFaelligkeit),
    medianUeberFaelligkeit: median(rechnungen.map((r) => r.tageUeberFaelligkeit)),
    puenktlichBp: roundHalfAwayFromZero((rechnungen.filter((r) => r.puenktlich).length * 10_000) / rechnungen.length),
  };
}
