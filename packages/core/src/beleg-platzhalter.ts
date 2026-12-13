/*
 * Platzhalter in Einleitung und Hinweis von Rechnung und Angebot (#1334), auch aus Textbausteinen; aufgelöst werden sie
 * in Vorschau und beim Festschreiben (apps/web, rechnungen/beleg-platzhalter.ts). Die Namen sind die der E-Mail-Vorlagen.
 */

import { pickPlaceholders, type PlaceholderCatalog } from "./placeholders.ts";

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
  ansprechpartner: { label: "Ansprechpartner beim Kunden", group: "Kunde und Firma", description: "leer ohne gewählte Person" },
  firma: { label: "Dein Firmenname", group: "Kunde und Firma" },
  // Das Zahlungskonto des Belegs (#1888), ohne Auswahl der Standard aus den Firmendaten (rechnungen/beleg-platzhalter.ts, doc.seller)
  iban: { label: "IBAN", group: "Bankverbindung", description: "des gewählten Zahlungskontos, sonst aus den Firmendaten" },
  bic: { label: "BIC", group: "Bankverbindung", description: "des gewählten Zahlungskontos, sonst aus den Firmendaten" },
} as const satisfies PlaceholderCatalog;

export type BelegPlatzhalter = keyof typeof BELEG_PLATZHALTER;

/** Mahnungen kennen im Belegtext nur den Ansprechpartner der Rechnung. */
export const MAHNUNG_PLATZHALTER = { ansprechpartner: BELEG_PLATZHALTER.ansprechpartner } as const;

export function mahnText(text: string, ansprechpartner: string): string {
  return text.replaceAll("{ansprechpartner}", () => ansprechpartner);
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
