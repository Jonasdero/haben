import type { EbilanzZiel } from "./ebilanz-kategorien.ts";
import type { ACCOUNTS, Kontenrahmen } from "./posting.ts";

/** Erlöskonten nach Umsatzsteuertatbestand (Umsatzerlöse der E-Bilanz unter `gs`, den grossSales) */
export function erloesZiele(a: (typeof ACCOUNTS)[Kontenrahmen], gs: string): [string, EbilanzZiel][] {
  return [
    [a.erloese[1900], [`${gs}.generalRateVAT`]],
    [a.erloese[700], [`${gs}.reducedRateVAT`]],
    [a.erloese[0], [`${gs}.unknownVAT`]],
    // Leistungsort im Ausland: in Deutschland nicht steuerbar; Bauleistung im Inland, der Kunde schuldet die Steuer (§ 13b UStG)
    ...(["reverse_charge", "drittland", "eu_sonstige"] as const).map((k): [string, EbilanzZiel] => [a.erloeseSonder[k], [`${gs}.untaxable`]]),
    [a.erloeseSonder.bauleistung_13b, [`${gs}.UStG13b`]],
    // Steuerfreie Umsätze mit Vorsteuerabzug: innergemeinschaftlich an Abnehmer mit USt-IdNr., Ausfuhr, § 4 Nr. 2 bis 7
    [a.erloeseSonder.ig_lieferung, [`${gs}.taxExemptUStG4_1b.VIES_ID`]],
    [a.erloeseSonder.ausfuhr, [`${gs}.taxExemptUStG4_1a`]],
    [a.erloeseSonder.steuerfrei_vorsteuer, [`${gs}.taxExemptUStG4_2til7`]],
    [a.erloeseSonder.steuerfrei, [`${gs}.taxExemptUStG4_8.other`]],
    [a.erloeseSonder.kleinunternehmer, [`${gs}.taxExemptUStG19_1`]],
  ];
}
