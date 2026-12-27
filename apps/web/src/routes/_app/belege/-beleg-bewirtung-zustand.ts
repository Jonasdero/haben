import { bewirtungsbetraege, bewirtungsstand, hatBewirtung } from "@haben/core";
import { useState } from "react";
import {
  type Bewirtungsdaten,
  type BewirtungFelder,
  bewirtungFelder,
  bewirtungFuerSpeichern,
  bewirtungOhneBetrag,
  bewirtungsangaben,
  hinweisImFormular,
  hinweisVorBuchen,
  hoehenstand,
} from "./-beleg-bewirtung.ts";
import type { DocumentFields, DocumentRows } from "./-beleg-felder.ts";
import type { Detail } from "./-beleg-vorschau.tsx";

/** Höhe laut Server und ob dieser Stand bestätigt ist */
export function gespeicherteBewirtung({ bewirtung, positionen, document, amounts }: Pick<Detail, "bewirtung" | "positionen" | "document" | "amounts">) {
  const betraege = bewirtungsbetraege(positionen, { ...document, amounts });
  return { betraege, stand: bewirtungsstand(bewirtung.fassungen, betraege) };
}

/** Eingaben zur Bewirtung (#4055) neben den Feldern des Belegs; ohne Position der Bewirtung ruhen sie */
export function useBewirtung(
  data: Detail,
  fields: Pick<DocumentFields, "supplierName" | "documentDate" | "serviceFrom" | "currency" | "reverseCharge">,
  { positionen, steuerLautBeleg }: Pick<DocumentRows, "positionen" | "steuerLautBeleg">,
) {
  const daten: Bewirtungsdaten = data.bewirtung;
  const [felder, setFelder] = useState<BewirtungFelder>(() => bewirtungFelder(data.document, daten));
  const hoehe = hoehenstand({ positionen, steuerLautBeleg, currency: fields.currency, reverseCharge: fields.reverseCharge });
  const [geladen] = useState(hoehe);
  const hinweis = hinweisImFormular(felder, fields, daten, { positionen, hoeheGleich: hoehe === geladen, betraege: gespeicherteBewirtung(data).betraege });
  return {
    felder,
    /** Trägt der Beleg eine Position der Bewirtung? Sonst fehlt der Abschnitt */
    vorhanden: hatBewirtung(positionen.map((p) => ({ category: p.category || null }))),
    angaben: bewirtungsangaben(felder, fields),
    /** Was vor dem Buchen noch fehlt; sperrt nichts */
    hinweis,
    hinweisVorBuchen: hinweisVorBuchen(hinweis, positionen),
    feldfehler: bewirtungOhneBetrag(felder, fields, daten, positionen),
    fuerSpeichern: bewirtungFuerSpeichern(felder, fields, daten, positionen),
    aendern: (patch: Partial<BewirtungFelder>) => setFelder((prev) => ({ ...prev, ...patch })),
    zuruecksetzen: () => setFelder(bewirtungFelder(data.document, daten)),
  };
}
