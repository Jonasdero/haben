import { istAusbuchung } from "@haben/core";
import type { Verrechnung } from "./euer-journal-ausgleiche.ts";
import type { Buchung } from "./euer-journal-buchungen.ts";
import { verrechneStand, type Stand } from "./euer-journal-stand.ts";

/*
 * Eine Rechnung Ereignis für Ereignis: was nach jeder Zahlung, Ausbuchung, Verrechnung und Erstattung gilt, für die Berichtigungen
 * und Umhängungen in rechnungsAnteile (euer-journal-anteile.ts).
 */

/** Ein Ausgleich oder eine Verrechnung in der Reihenfolge der Buchungen; `id` ist bei einer Verrechnung ihre Zeile in invoice_settlements */
export interface Ereignis {
  id: string;
  date: string;
  hebtAuf: string | null;
  position: number;
  zahlung?: Buchung;
  verrechnung?: Verrechnung;
  /** Die Gegenrechnung, die verrechnet oder erstattet wird */
  gegen?: string;
  /** Was ihr erstattet wird; es zählt bei ihr und hier nur, wenn sie an dem Tag auch verrechnet ist (jeGegenrechnung) */
  erstattet?: number;
}

/**
 * Mehrere Verrechnungen mit derselben Gegenrechnung als eine: einzeln gerundet wiche ihre Summe um einen Cent ab. Höchstens, was von
 * ihr nicht schon `erstattet` ist: Buchst du eine mit früherem Datum neu oder ordnest eine Erstattung von vor ihrer Aufhebung zu,
 * gibt es nach Datum bis zur Aufhebung beides.
 */
export function jeGegenrechnung(verrechnungen: readonly Verrechnung[], erstattet: ReadonlyMap<string, number>): Verrechnung[] {
  const je = new Map<string, Verrechnung>();
  for (const v of verrechnungen) {
    const gegen = v.gegen ?? v.id;
    const uebrig = Math.max(0, Math.abs(v.gesamt) - (erstattet.get(gegen) ?? 0));
    je.set(gegen, { ...v, betrag: Math.min(uebrig, (je.get(gegen)?.betrag ?? 0) + v.betrag) });
  }
  return [...je.values()];
}

/** Die Verrechnungen, die nach `ereignis` gelten: Eine Aufhebung gibt das Entgelt ab ihrer Stelle zurück */
export const verrechnetNach = (aktiv: Verrechnung[], { hebtAuf, verrechnung }: Ereignis) =>
  verrechnung ? (hebtAuf ? aktiv.filter((a) => a.id !== hebtAuf) : [...aktiv, verrechnung]) : aktiv;

/** Skonto und Forderungsausfall: Von ihnen zählt nur die Berichtigung */
export const bringtNichts = ({ zahlung }: Ereignis) => zahlung !== undefined && istAusbuchung(zahlung.kontenrahmen, zahlung.zeilen);

/** Eine Rechnung nach den Ereignissen bis zu einem Tag */
export interface Zwischenstand {
  erfasst: Stand;
  aktiv: Verrechnung[];
  /** Je Gegenrechnung, was ihr erstattet ist */
  erstattet: ReadonlyMap<string, number>;
  /** Je Gegenrechnung, was dann verrechnet ist */
  verrechnet: Verrechnung[];
  /** Zahlungen, Ausbuchungen und Verrechnungen, die dann gelten */
  gelten: Ereignis[];
}

/**
 * Die letzte geltende Zahlung oder Verrechnung von `gegen`: Nach ihrem offenen Posten misst sich, wie weit bezahlt ist, was `gegen`
 * umhängt, nicht nach dem am Tag. Erlässt danach eine andere Korrektur den Rest, fließt nichts, und nichts zieht um.
 */
export const gemessenAn = ({ gelten }: Zwischenstand, gegen: string): Ereignis =>
  gelten.filter((e) => (e.zahlung && !bringtNichts(e)) || e.gegen === gegen).reduce((a, b) => (b.position > a.position ? b : a));

/** `stand` nach dem Ereignis `e`, das selbst `eigen` ausgleicht */
function standNach(stand: Zwischenstand, e: Ereignis, eigen: Stand): Zwischenstand {
  const aktiv = verrechnetNach(stand.aktiv, e);
  const erstattet = e.gegen && e.erstattet ? new Map(stand.erstattet).set(e.gegen, (stand.erstattet.get(e.gegen) ?? 0) + e.erstattet) : stand.erstattet;
  const gilt = e.zahlung || e.verrechnung ? [e] : [];
  return {
    erfasst: verrechneStand(stand.erfasst, eigen, 1),
    aktiv,
    erstattet,
    verrechnet: jeGegenrechnung(aktiv, erstattet),
    gelten: e.hebtAuf ? stand.gelten.filter((g) => g.id !== e.hebtAuf) : [...stand.gelten, ...gilt],
  };
}

/**
 * Je Buchung, was sich mit ihr an der Berichtigung ändert (rechnungsAnteile). Nach Datum, nicht in der Reihenfolge der Buchungen:
 * Hebst du 2026 eine Zahlung zu ihrem Tag in 2025 auf, fiele sonst 2025 eine Berichtigung weg, die es erst 2026 gab.
 */
export function berichtigungen(
  ereignisse: readonly Ereignis[],
  eigene: ReadonlyMap<string, Stand>,
  leer: Stand,
  noetigNach: (e: Ereignis, stand: Zwischenstand) => Stand,
) {
  const result = new Map<string, Stand>();
  const anfang: Zwischenstand = { erfasst: leer, aktiv: [], erstattet: new Map(), verrechnet: [], gelten: [] };
  // let: der Stand nach jedem Ereignis, und die Berichtigung, die seitdem gilt; das nächste zählt nur den Unterschied dazu.
  let [stand, gilt] = [anfang, leer];
  for (const e of [...ereignisse].sort((a, b) => a.date.localeCompare(b.date))) {
    stand = standNach(stand, e, eigene.get(e.id)!);
    const noetig = noetigNach(e, stand);
    result.set(e.id, verrechneStand(noetig, gilt, -1));
    gilt = noetig;
  }
  return result;
}
