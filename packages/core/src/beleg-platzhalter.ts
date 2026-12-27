/*
 * Platzhalter in Einleitung und Hinweis von Rechnung und Angebot (#1334), auch aus Textbausteinen; aufgelöst werden sie
 * in Vorschau und beim Festschreiben (apps/web, rechnungen/beleg-platzhalter.ts). Die Namen sind die der E-Mail-Vorlagen.
 */

import { pickPlaceholders, type PlaceholderCatalog } from "./placeholders.ts";

/** Anrede, wenn an der gewählten Person oder ohne Person am Kunden keine hinterlegt ist (#3129): neutral, nicht aus dem Namen abgeleitet */
export const ANREDE_STANDARD = "Guten Tag";

interface MitAnrede {
  readonly name?: string;
  readonly anrede?: string;
}

/**
 * Die Anrede für {anrede} (#3129): was an der Person am Beleg hinterlegt ist, ohne gewählte Person am Kunden (#3847), sonst
 * ANREDE_STANDARD. Eine Person ohne Anrede bekommt nicht die des Kunden, die kann jemand anderen meinen. Der Name zählt nie;
 * „Frau“ oder „Herr“ im Namen sagen nichts über die gewünschte Anrede. Editor und Server setzen denselben Wert ein.
 */
export function anredeVon(ansprechpartner: MitAnrede | null | undefined, kunde?: MitAnrede | null): string {
  return (ansprechpartner ?? kunde)?.anrede?.trim() || ANREDE_STANDARD;
}

/** Platzhalter für die Oberfläche (PlaceholderField), in der Reihenfolge der Anzeige */
export const BELEG_PLATZHALTER = {
  art: { label: "Art des Belegs", group: "Beleg", description: "Rechnung, Schlussrechnung …, Angebot" },
  nummer: { label: "Nummer", group: "Beleg", description: "im Entwurf die voraussichtliche" },
  datum: { label: "Rechnungs- bzw. Angebotsdatum", group: "Beleg" },
  betrag: { label: "Gesamtbetrag brutto", group: "Beleg", description: "wie in der E-Mail, bei der Schlussrechnung nach Abzug der Abschläge" },
  faellig: { label: "Fälligkeit", group: "Beleg", description: "nur in der Rechnung" },
  gueltig: { label: "Gültig bis", group: "Beleg", description: "nur im Angebot" },
  leistungszeitraum: { label: "Leistungszeitraum", group: "Beleg", description: "oder Leistungsdatum, leer ohne Angabe" },
  kunde: { label: "Name des Kunden", group: "Kunde und Firma" },
  kundennummer: { label: "Kundennummer", group: "Kunde und Firma", description: "aus dem Beleg, leer ohne Angabe" },
  ansprechpartner: { label: "Ansprechpartner beim Kunden", group: "Kunde und Firma", description: "leer ohne gewählte Person" },
  anrede: {
    label: "Persönliche Anrede",
    group: "Kunde und Firma",
    description: `etwa „Sehr geehrte Frau Muster“; ohne Angabe „${ANREDE_STANDARD}“`,
  },
  firma: { label: "Dein Firmenname", group: "Kunde und Firma" },
  // Das Zahlungskonto des Belegs (#1888), ohne Auswahl der Standard aus den Firmendaten (rechnungen/beleg-platzhalter.ts, doc.seller)
  iban: { label: "IBAN", group: "Bankverbindung", description: "des gewählten Zahlungskontos, sonst aus den Firmendaten" },
  bic: { label: "BIC", group: "Bankverbindung", description: "des gewählten Zahlungskontos, sonst aus den Firmendaten" },
} as const satisfies PlaceholderCatalog;

export type BelegPlatzhalter = keyof typeof BELEG_PLATZHALTER;

/** Platzhalter für die Mahnung, mit Werten aus der festgeschriebenen Rechnung. */
export const MAHNUNG_PLATZHALTER = {
  ansprechpartner: BELEG_PLATZHALTER.ansprechpartner,
  kundennummer: BELEG_PLATZHALTER.kundennummer,
} as const;

type MahnPlatzhalter = keyof typeof MAHNUNG_PLATZHALTER;

export function mahnText(text: string, werte: Record<MahnPlatzhalter, string>): string {
  return text.replace(/\{(ansprechpartner|kundennummer)\}/g, (_treffer, name: MahnPlatzhalter) => werte[name]);
}

/** Was in einer Rechnung gilt: alles außer {gueltig}, das dort leer bliebe */
export const RECHNUNG_PLATZHALTER = pickPlaceholders(
  BELEG_PLATZHALTER,
  (Object.keys(BELEG_PLATZHALTER) as BelegPlatzhalter[]).filter((key) => key !== "gueltig"),
);

/** Was in einem Angebot gilt: alles außer {faellig} */
export const ANGEBOT_PLATZHALTER = pickPlaceholders(
  BELEG_PLATZHALTER,
  (Object.keys(BELEG_PLATZHALTER) as BelegPlatzhalter[]).filter((key) => key !== "faellig"),
);

/**
 * Satz unter der Summe (#1211): Zahlungssatz der Rechnung und Schlusssatz des Angebots, mit denselben Platzhaltern. Ein
 * eigener steht in den Firmendaten; leer gilt diese Vorgabe, auf Belegen in Englisch immer der Satz aus i18n.ts.
 */
export const SATZ_VORGABE = {
  rechnung: "Bitte überweisen Sie den Betrag bis zum {faellig} unter Angabe der Rechnungsnummer.",
  angebot: "Dieses Angebot gilt bis zum {gueltig}. Wir freuen uns auf Ihren Auftrag.",
} as const;

/** Längster eigener Satz; er steht als ein Absatz ohne Seitenumbruch unter der Summe, auf Rechnungen mit GiroCode daneben (layout-basis.typ) */
export const MAX_SATZ = 300;

/** Was gespeichert wird: in einer Zeile ohne doppelte Leerzeichen, die Vorgabe selbst als leer, damit eine spätere ankommt */
export function eigenerSatz(text: string, art: keyof typeof SATZ_VORGABE): string {
  const satz = text.replace(/\s+/g, " ").trim();
  return satz === SATZ_VORGABE[art] ? "" : satz;
}
