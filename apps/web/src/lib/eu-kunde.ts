import {
  euEinordnung,
  type EuKunde,
  euKundenland,
  type EuSchwellenStand,
  EU_SCHWELLE,
  formatEuro,
  kleinunternehmerRegelnGelten,
  landName,
  type OutgoingTaxDetails,
  type TaxTreatment,
} from "@haben/core";
import { land } from "./land.ts";

/*
 * Frage nach Privatkunde und Art der Leistung bei Kunden im EU-Ausland und das Ergebnis dazu in einem Satz (#3656). Die
 * Regeln und ihre Quellen stehen in packages/core/src/eu-schwelle.ts.
 */

/**
 * Land, für das ein Formular fragt, und ob die Antwort noch fehlt; null = keine Frage. `ohneSchwelle`: Live-Angebot an einen
 * Privatkunden, für das am Leistungstag schon ab dem ersten Euro die Umsatzsteuer seines Landes gilt
 */
export type EuFrage = { land: string; offen: boolean; ohneSchwelle: boolean } | null;

export function euFrage(werte: {
  treatment: TaxTreatment;
  details: OutgoingTaxDetails | null;
  kunde: EuKunde | null | undefined;
  kleinunternehmer: boolean;
  kleinunternehmerAmLeistungstag?: boolean | undefined;
  /** Fehlt er, bleibt `ohneSchwelle` false */
  leistungstag?: string | undefined;
}): EuFrage {
  // Kleinunternehmer fragt Haben nicht: Die Regeln unterstützt es noch nicht (docs/rechnungen-umsatzsteuer.md)
  if (kleinunternehmerRegelnGelten(werte.kleinunternehmer, werte.kleinunternehmerAmLeistungstag)) return null;
  const zielland = euKundenland(werte.treatment, werte.details, werte.kunde, land.inland);
  if (!zielland) return null;
  const antwort = werte.details?.euConsumer;
  const ohneSchwelle = werte.leistungstag !== undefined && euEinordnung(werte.treatment, werte.details, werte.leistungstag) === "ohne_schwelle";
  return { land: zielland, offen: !antwort || (antwort.isPrivateCustomer && antwort.supplyKind === null), ohneSchwelle };
}

/** Beim Kundenwechsel: Die Antwort gilt dem bisherigen Kunden, alle anderen Steuerangaben bleiben */
export function ohneEuKunde(details: OutgoingTaxDetails | null): OutgoingTaxDetails | null {
  if (!details?.euConsumer) return details;
  const { euConsumer: _antwort, ...rest } = details;
  return rest;
}

/** Hat sich nur die Antwort geändert? Dann folgt die Umsatzsteuer beim Kundenwechsel weiter der Vorgabe des Kunden (#2512) */
export function nurEuKundeGeaendert(vorher: OutgoingTaxDetails | null, nachher: OutgoingTaxDetails): boolean {
  return (
    vorher?.euConsumer !== nachher.euConsumer &&
    (vorher?.exemption ?? null) === nachher.exemption &&
    (vorher?.ancillary ?? null) === nachher.ancillary &&
    (vorher?.foreignPlace ?? null) === nachher.foreignPlace &&
    (vorher?.assetDisposal ?? false) === nachher.assetDisposal
  );
}

/** „Österreich und Frankreich“ aus den Ländercodes */
export const laenderListe = (codes: readonly string[]): string => new Intl.ListFormat("de").format(codes.map((code) => landName(code)));

/** Länder des laufenden Jahres mit Leistungen, für die es keine Schwelle gibt */
export const laenderOhneSchwelle = (stand: EuSchwellenStand): string[] =>
  stand.laender.filter((l) => l.einordnung === "ohne_schwelle" && l.laufend !== 0).map((l) => l.land);

/** Gibt es etwas zu tun: nahe an der Schwelle, darüber oder Leistungen ohne Schwelle? Dann meldet es die Übersicht */
export const euHinweisNoetig = (stand: EuSchwellenStand): boolean =>
  stand.nahe || stand.stufe === "ueberschritten" || stand.stufe === "vorjahr" || laenderOhneSchwelle(stand).length > 0;

/** Das Ergebnis für die Seite Umsatzsteuer: „Deutsche Umsatzsteuer gilt: 3.420,00 € von 10.000,00 € netto“; `ungeklaert` macht es vorläufig */
export function euErgebnis(stand: EuSchwellenStand, ungeklaert: number): string {
  const ohneSchwelle = laenderOhneSchwelle(stand);
  const teile = [schwellenSatz(stand), ohneSchwelle.length > 0 && `Ausländische Steuer ohne Schwelle: Live-Angebote in ${laenderListe(ohneSchwelle)}`].filter(
    Boolean,
  );
  const offen = `${ungeklaert} ${ungeklaert === 1 ? "Rechnung" : "Rechnungen"} ungeklärt`;
  if (teile.length === 0) return ungeklaert > 0 ? `Vorläufig: ${offen}` : "Betrifft dich nicht";
  return [...teile, ungeklaert > 0 && `vorläufig, ${offen}`].filter(Boolean).join(" · ");
}

function schwellenSatz(stand: EuSchwellenStand): string | null {
  switch (stand.stufe) {
    case "keine":
      return null;
    case "darunter":
      return `Deutsche Umsatzsteuer gilt: ${formatEuro(stand.laufend.schwelle)} von ${formatEuro(EU_SCHWELLE)} netto`;
    case "ueberschritten":
      return `Schwelle mit Rechnung ${stand.ueberschreitend?.nummer ?? ""} überschritten`;
    case "vorjahr":
      return `Schwelle schon ${stand.jahr - 1} überschritten`;
  }
}
