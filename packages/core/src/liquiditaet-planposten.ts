import { vorlagenTermine } from "./bwa-plan-bekannt.ts";
import type { LiquiditaetsPosten, Sicherheit } from "./liquiditaet.ts";
import type { Cents } from "./money.ts";
import { datumDeutsch } from "./period.ts";
import { recurrenceLabel, type Recurrence } from "./recurrence.ts";

/*
 * Planposten der Liquiditätsvorschau (#2760): Zahlungen, die man erwartet, ohne dass es dazu schon Rechnung, Beleg oder
 * Vertrag gibt, etwa Privatentnahmen, eine Kaution oder eine Förderung. Sie buchen nichts und lösen keine Umsatzsteuer aus.
 */

/** Rhythmen der Auswahl; einmalig steht als null */
export const PLANPOSTEN_RHYTHMEN = ["P1M", "P3M", "P1Y"] as const satisfies readonly Recurrence[];
export type PlanpostenRhythmus = (typeof PLANPOSTEN_RHYTHMEN)[number];

/** Grenzen der Termine: fangen ein vertipptes Jahr ab */
export const PLANPOSTEN_DATUM_MIN = "2000-01-01";
export const PLANPOSTEN_DATUM_MAX = "2099-12-31";
export const PLANPOSTEN_TEXT_MAX = 200;
/** 1 Mrd. €, wie der Mindestbestand */
export const PLANPOSTEN_BETRAG_MAX: Cents = 100_000_000_000;

export interface Planposten {
  id: string;
  text: string;
  richtung: LiquiditaetsPosten["richtung"];
  /** Brutto, wie er auf dem Konto steht; immer positiv */
  betrag: Cents;
  ersterTermin: string;
  /** null: einmalig */
  rhythmus: PlanpostenRhythmus | null;
  /** Letzter möglicher Tag, einschließlich; null: ohne Ende */
  ende: string | null;
  sicherheit: Sicherheit;
}

export const planpostenRhythmusText = (rhythmus: PlanpostenRhythmus | null): string => (rhythmus ? recurrenceLabel(rhythmus) : "einmalig");

/** Termine bis einschließlich `bis`, am Wochenende nicht verschoben: Der Tag ist der, den die Person eingetragen hat */
function termine({ ersterTermin, rhythmus, ende }: Pick<Planposten, "ersterTermin" | "rhythmus" | "ende">, bis: string): string[] {
  const letzter = ende !== null && ende < bis ? ende : bis;
  if (ersterTermin > letzter) return [];
  if (rhythmus === null) return [ersterTermin];
  const reihe = { nextDate: ersterTermin, recurrence: rhythmus, anchorDay: Number(ersterTermin.slice(8, 10)) };
  return vorlagenTermine(reihe, ersterTermin, { von: ersterTermin, bis: letzter });
}

/**
 * Posten der Vorschau ab heute. Termine vor heute zählen nicht und werden nicht überfällig: Ob die Zahlung kam, kann Haben
 * nicht wissen.
 */
export function planpostenPosten(planposten: Planposten, { heute, bis }: { heute: string; bis: string }): LiquiditaetsPosten[] {
  const { id, text, richtung, betrag, sicherheit } = planposten;
  return termine(planposten, bis)
    .filter((datum) => datum >= heute)
    .map((datum) => ({ datum, betrag, richtung, text, quelle: { art: "planposten", id }, sicherheit }));
}

/** Tag des letzten Termins, wenn er vor heute lag und keiner mehr kommt; sonst null */
export function planpostenAbgelaufenAm(planposten: Pick<Planposten, "ersterTermin" | "rhythmus" | "ende">, heute: string): string | null {
  const { ersterTermin, rhythmus, ende } = planposten;
  if (rhythmus !== null && ende === null) return null;
  const letzter = termine(planposten, ende ?? ersterTermin).at(-1) ?? ersterTermin;
  return letzter < heute ? letzter : null;
}

/** Hinweis für Seite und MCP-Werkzeug */
export function planpostenAbgelaufenText(text: string, letzter: string): string {
  return `Planposten „${text}“ ist abgelaufen, der letzte Termin war am ${datumDeutsch(letzter)}.`;
}

/** Szenario: alle Planposten weglassen statt eines einzelnen */
export const ALLE_PLANPOSTEN = "alle";

/** Wert in der Adresse für den Dialog „Planposten hinzufügen“; hier statt an der Karte, sonst lüde die Prüfung der Adresse sie beim Start mit */
export const NEUER_PLANPOSTEN = "neu";

/** Die Posten ohne den Planposten mit dieser ID bzw. ohne alle */
export function ohnePlanposten(posten: readonly LiquiditaetsPosten[], id: string): LiquiditaetsPosten[] {
  return posten.filter(({ quelle }) => quelle.art !== "planposten" || (id !== ALLE_PLANPOSTEN && quelle.id !== id));
}
