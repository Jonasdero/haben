import type { Section4Provision, TurnoverClassification } from "./gesamtumsatz.ts";
import type { TaxTreatment } from "./treatment.ts";
import { vatTerritory, type VatTerritory } from "./vat-territories.ts";

/**
 * Was ein Privatkunde im EU-Ausland bekommt (#3656): elektronische Leistung oder Fernverkauf (§ 3a Abs. 5, § 3c Abs. 1 UStG,
 * mit Schwelle), virtuelle Teilnahme an einer Veranstaltung (§ 3a Abs. 3 Nr. 3 Satz 2 UStG, ohne Schwelle), sonst übrig
 */
export const EU_SUPPLY_KINDS = ["electronic_or_distance", "virtual_event", "other_supply"] as const;

/** Angaben für einen Kunden im EU-Ausland ohne Reverse Charge; `supplyKind` nur beim Privatkunden, null = noch nicht geklärt */
export interface EuConsumerDetails {
  isPrivateCustomer: boolean;
  supplyKind: (typeof EU_SUPPLY_KINDS)[number] | null;
}

/** Festgestellte Tatsachen der Ausgangsleistung; null bedeutet ungeklärt, keine Ableitung aus dem Belegfreitext. */
export interface OutgoingTaxDetails {
  exemption: Section4Provision | null;
  ancillary: boolean | null;
  /** Tatsächlicher Leistungsort; noForeignVat bestätigt gesondert, dass keine ausländische Steuer auszuweisen ist. */
  foreignPlace: { country: string; postalCode?: string; vatTerritory?: VatTerritory; noForeignVat: boolean } | null;
  assetDisposal: boolean;
  /** Fehlt es, hat niemand die Frage beantwortet; ältere Belege haben es nie */
  euConsumer?: EuConsumerDetails | undefined;
}

/** Bekannte Vorschriften und Leistungsorte müssen zum Ganzen passen; ungeklärte Altdaten werden nicht ergänzt. */
export function outgoingTaxDetailConflict(
  treatment: TaxTreatment,
  first: OutgoingTaxDetails | null | undefined,
  second: OutgoingTaxDetails | null | undefined,
): "exemption" | "foreignPlace" | null {
  const a = first?.exemption;
  const b = second?.exemption;
  if ((treatment === "steuerfrei" || treatment === "steuerfrei_vorsteuer") && a && b && (a.number !== b.number || (a.letter || "") !== (b.letter || "")))
    return "exemption";
  if (
    (treatment === "reverse_charge" || treatment === "drittland" || treatment === "eu_sonstige") &&
    first?.foreignPlace &&
    second?.foreignPlace &&
    foreignPlacesDiffer(first.foreignPlace, second.foreignPlace)
  )
    return "foreignPlace";
  return null;
}

function foreignPlacesDiffer(first: NonNullable<OutgoingTaxDetails["foreignPlace"]>, second: NonNullable<OutgoingTaxDetails["foreignPlace"]>): boolean {
  if (first.country !== second.country) return true;
  const firstTerritory = vatTerritory(first.country, first.postalCode, first.vatTerritory);
  const secondTerritory = vatTerritory(second.country, second.postalCode, second.vatTerritory);
  if (firstTerritory && secondTerritory && firstTerritory !== secondTerritory) return true;
  return Boolean(first.postalCode && second.postalCode && first.postalCode.replace(/\s/g, "") !== second.postalCode.replace(/\s/g, ""));
}

/**
 * Ordnet festgestellte Tatsachen der Zählgrundlage zu, prüft aber nicht die Voraussetzungen der Befreiung.
 * § 19 Abs. 2 UStG: https://www.gesetze-im-internet.de/ustg_1980/__19.html
 * Die Ausfuhr und innergemeinschaftliche Lieferung sind bereits § 4 Nr. 1 a/b zugeordnet; sonst kein Freitextparsing.
 */
export function outgoingTaxClassification(treatment: TaxTreatment, details: OutgoingTaxDetails | null | undefined): TurnoverClassification {
  if (details?.assetDisposal) return { kind: "asset_disposal" };
  if (treatment === "nicht_steuerbar") return { kind: "not_turnover" };
  switch (treatment) {
    case "steuerfrei":
      return { kind: "section4", provision: details?.exemption ?? null, ancillary: details?.ancillary ?? null };
    case "steuerfrei_vorsteuer":
      // § 4 Nr. 2 bis 7 zieht § 19 Abs. 2 Satz 1 nie ab; auch ohne Zuordnung (eigener Hinweis zu Nr. 3 bis 7) im Gesamtumsatz
      return details?.exemption ? { kind: "section4", provision: details.exemption, ancillary: null } : { kind: "domestic" };
    case "reverse_charge":
    case "drittland":
    case "eu_sonstige": {
      const place = details?.foreignPlace;
      const country = place?.country;
      // Ob eine ausländische Steuer anfällt, ändert nicht den ausländischen Leistungsort (§ 1 Abs. 1 Nr. 1 UStG).
      return {
        kind: "foreign",
        confirmed:
          country?.length === 2 &&
          /^[A-Z]{2}$/.test(country) &&
          (country !== "DE" || (treatment === "drittland" && Boolean(vatTerritory(country, place?.postalCode, place?.vatTerritory)))),
      };
    }
    case "ausfuhr":
      return { kind: "section4", provision: { number: "1", letter: "a" }, ancillary: null };
    case "ig_lieferung":
      return { kind: "section4", provision: { number: "1", letter: "b" }, ancillary: null };
    case "regulaer":
    case "bauleistung_13b":
    case "kleinunternehmer":
      return { kind: "domestic" };
  }
}

/** Text zur ausdrücklich erfassten Vorschrift; alte freie Befreiungstexte werden hier nicht ausgewertet. */
export function section4Note(provision: Section4Provision | null | undefined): string | null {
  if (!provision) return null;
  return `Steuerfreie Leistung nach § 4 Nr. ${provision.number}${provision.letter ? ` Buchst. ${provision.letter}` : ""} UStG.`;
}

/**
 * Befreiungen mit Vorsteuerabzug zur Auswahl (#2883): Vorschrift und Hinweis auf der Rechnung, damit niemand den Text
 * tippt. § 8 UStG: https://www.gesetze-im-internet.de/ustg_1980/__8.html. Weitere Nummern aus § 4 Nr. 3 bis 7 erst bei Bedarf.
 */
export const VORSTEUER_BEFREIUNGEN = [
  {
    key: "luftfahrt",
    label: "Luftfahrt (§ 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG)",
    exemption: { number: "2" },
    note: "Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.",
  },
  {
    key: "seeschifffahrt",
    label: "Seeschifffahrt (§ 4 Nr. 2 i. V. m. § 8 Abs. 1 UStG)",
    exemption: { number: "2" },
    note: "Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 1 UStG.",
  },
] as const satisfies readonly { key: string; label: string; exemption: Section4Provision; note: string }[];
