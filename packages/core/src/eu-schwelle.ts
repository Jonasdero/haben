import { umsatzgrenzeNahe } from "./kleinunternehmer-umsatz.ts";
import { LAND_DE } from "./laenderpaket.ts";
import type { Cents } from "./money.ts";
import type { OutgoingTaxDetails } from "./outgoing-tax.ts";
import { monthIndex, monthOfDate, monthOfIndex, periodKey } from "./period.ts";
import { inEuVatArea, type TaxTreatment } from "./treatment.ts";
import { vatTerritory, type VatTerritory } from "./vat-territories.ts";
import { kalenderjahr } from "./wirtschaftsjahr.ts";

/*
 * Umsätze an Privatkunden im EU-Ausland (#3656): Bis zur Schwelle bleibt der Leistungsort in Deutschland, darüber liegt er
 * im Land des Kunden. Eine Schwelle für alle Länder zusammen, netto (Entgelte), im vorangegangenen und im laufenden
 * Kalenderjahr: § 3a Abs. 5 Satz 3 und § 3c Abs. 4 Satz 1 UStG, https://www.gesetze-im-internet.de/ustg_1980/__3a.html
 *
 * Zum Jahr gehört, was darin ausgeführt wurde, bei Ist und Soll gleich: So zählt Abschn. 3a.9a Abs. 1 Satz 1 Nr. 1 Satz 2
 * UStAE die Umsätze der Jahre 2020 und 2021. Schon der Umsatz, der zur Überschreitung führt, liegt im Ausland (dort Satz 3).
 */

/** Überschreiten, nicht Erreichen: Genau 10.000,00 € bleiben in Deutschland */
export const EU_SCHWELLE: Cents = 1_000_000;

/**
 * Virtuelle Teilnahme an Veranstaltungen: Ort ohne Schwelle beim Privatkunden, § 3a Abs. 3 Nr. 3 Satz 2 UStG, für
 * Leistungen ab diesem Tag (Art. 25 Nr. 3 Buchst. a JStG 2024, BGBl. 2024 I Nr. 387; Richtlinie (EU) 2022/542). Ebenso
 * BMF 08.08.2025, III C 3 - S 7117-j/00008/006/043, Rn. 17; für Leistungen bis Ende 2025 darf man sich noch auf das
 * Schreiben vom 29.04.2024 berufen (Rn. 18). Eine Aufzeichnung zum Abruf ist eine elektronische Leistung mit Schwelle
 */
const VIRTUELL_AB = "2025-01-01";

/** Behandlungen, bei denen offen ist, ob ein Privatkunde im EU-Ausland dahintersteht */
const MIT_FRAGE: ReadonlySet<TaxTreatment> = new Set(["regulaer", "eu_sonstige", "steuerfrei"]);
export const mitEuFrage = (treatment: TaxTreatment): boolean => MIT_FRAGE.has(treatment);

export interface EuKunde {
  land: string;
  plz?: string | null | undefined;
  vatTerritory?: VatTerritory | null | undefined;
}

/**
 * Land, für das Haben nach Privatkunde und Art der Leistung fragt; null = keine Frage. Umsatzsteuerliche Sondergebiete wie
 * die Kanaren gehören nicht zum Gemeinschaftsgebiet. Kleinunternehmer fragt Haben nicht (docs/rechnungen-umsatzsteuer.md).
 */
export function euKundenland(
  treatment: TaxTreatment,
  details: OutgoingTaxDetails | null | undefined,
  kunde: EuKunde | null | undefined,
  inland: string = LAND_DE.inland,
): string | null {
  return mitEuFrage(treatment) ? euLand(treatment, details, kunde, inland) : null;
}

/** Land des Kunden im übrigen Gemeinschaftsgebiet, bei „EU: Sonstige“ des bestätigten Leistungsorts; sonst null */
export function euLand(
  treatment: TaxTreatment,
  details: OutgoingTaxDetails | null | undefined,
  kunde: EuKunde | null | undefined,
  inland: string = LAND_DE.inland,
): string | null {
  const place = treatment === "eu_sonstige" ? details?.foreignPlace : null;
  const ort = place?.country ? { land: place.country, plz: place.postalCode, vatTerritory: place.vatTerritory } : kunde;
  const code = ort?.land.trim().toUpperCase();
  if (!ort || !code || code === inland || !inEuVatArea(code)) return null;
  return vatTerritory(code, ort.plz, ort.vatTerritory) ? null : code;
}

export type EuEinordnung = "schwelle" | "ohne_schwelle" | "zaehlt_nicht" | "ungeklaert";

/** Wie eine Rechnung an einen Kunden im EU-Ausland zählt; Rechnungen nach § 19 UStG haben die Frage nie gesehen */
export function euEinordnung(treatment: TaxTreatment, details: OutgoingTaxDetails | null | undefined, leistungstag: string): EuEinordnung {
  const angaben = treatment === "kleinunternehmer" ? undefined : details?.euConsumer;
  if (!angaben) return "ungeklaert";
  if (!angaben.isPrivateCustomer) return "zaehlt_nicht";
  switch (angaben.supplyKind) {
    case null:
      return "ungeklaert";
    case "electronic_or_distance":
      return "schwelle";
    case "virtual_event":
      return leistungstag >= VIRTUELL_AB ? "ohne_schwelle" : "zaehlt_nicht";
    // Auch Ware, für die § 3c UStG nicht gilt: abgeholt, montiert, mit Differenzbesteuerung (Abs. 5)
    case "other_supply":
      return "zaehlt_nicht";
  }
}

export interface EuRechnung {
  id: string;
  nummer: string;
  kunde: string;
  land: string;
  leistungstag: string;
  /** Netto in Euro nach Storno und Korrekturen */
  netto: Cents;
  einordnung: EuEinordnung;
  /**
   * Warum eine Ersatzrechnung die Antwort nicht nachholt: Nach § 19 UStG fragt Haben auch dort nicht, für Abschlags- und
   * Schlussrechnungen und nach einer Rechnungskorrektur gibt es keine; null = sie hilft
   */
  ohneErsatz: "kleinunternehmer" | "abschlag" | "korrektur" | null;
}

/** Reihenfolge der Summen auf der Seite Umsatzsteuer */
const GEZEIGT = ["schwelle", "ohne_schwelle", "ungeklaert"] as const;
type Gezeigt = (typeof GEZEIGT)[number];
export type EuSummen = Record<Gezeigt, Cents>;

export interface EuSchwellenStand {
  jahr: number;
  vorjahr: EuSummen;
  laufend: EuSummen;
  laender: { einordnung: Gezeigt; land: string; vorjahr: Cents; laufend: Cents }[];
  /**
   * `vorjahr`: schon im Vorjahr über der Schwelle, also das ganze Jahr im Land des Kunden. `ueberschritten`: im laufenden
   * Jahr, ab `ueberschreitend`. `keine`: nichts, was zur Schwelle zählt
   */
  stufe: "keine" | "darunter" | "ueberschritten" | "vorjahr";
  /** Ab vier Fünfteln der Schwelle, 8.000 € */
  nahe: boolean;
  ueberschreitend: EuRechnung | null;
}

const summe = (rechnungen: readonly EuRechnung[]): Cents => rechnungen.reduce((s, r) => s + r.netto, 0);

const nachLeistungstag = (a: EuRechnung, b: EuRechnung) =>
  a.leistungstag.localeCompare(b.leistungstag) || a.nummer.localeCompare(b.nummer, "de", { numeric: true });

/** Stand zur Schwelle im Kalenderjahr `jahr`, aus den Rechnungen dieses und des vorangegangenen Jahres */
export function euSchwelle(rechnungen: readonly EuRechnung[], jahr: number): EuSchwellenStand {
  const im = (einordnung: Gezeigt, imJahr: number) =>
    rechnungen.filter((r) => r.netto !== 0 && r.einordnung === einordnung && kalenderjahr(r.leistungstag) === imJahr);
  const summen = (imJahr: number): EuSummen => ({
    schwelle: summe(im("schwelle", imJahr)),
    ohne_schwelle: summe(im("ohne_schwelle", imJahr)),
    ungeklaert: summe(im("ungeklaert", imJahr)),
  });
  const laender = GEZEIGT.flatMap((einordnung) => {
    const vorjahr = im(einordnung, jahr - 1);
    const laufend = im(einordnung, jahr);
    const codes = [...new Set([...vorjahr, ...laufend].map((r) => r.land))].sort();
    return codes.map((land) => ({
      einordnung,
      land,
      vorjahr: summe(vorjahr.filter((r) => r.land === land)),
      laufend: summe(laufend.filter((r) => r.land === land)),
    }));
  });
  const vorjahr = summen(jahr - 1);
  const laufend = summen(jahr);
  const stufe = stufeVon(
    vorjahr.schwelle,
    laufend.schwelle,
    laender.some((l) => l.einordnung === "schwelle"),
  );
  return {
    jahr,
    vorjahr,
    laufend,
    laender,
    stufe,
    nahe: umsatzgrenzeNahe(laufend.schwelle, EU_SCHWELLE),
    ueberschreitend: stufe === "ueberschritten" ? ersteUeberDerSchwelle(im("schwelle", jahr).toSorted(nachLeistungstag)) : null,
  };
}

function stufeVon(vorjahr: Cents, laufend: Cents, zaehltEtwas: boolean): EuSchwellenStand["stufe"] {
  if (vorjahr > EU_SCHWELLE) return "vorjahr";
  if (laufend > EU_SCHWELLE) return "ueberschritten";
  return zaehltEtwas ? "darunter" : "keine";
}

const ersteUeberDerSchwelle = (sortiert: readonly EuRechnung[]) => sortiert.find((_, i) => summe(sortiert.slice(0, i + 1)) > EU_SCHWELLE) ?? null;

/** Liegt der Stand mit einer weiteren zählenden Rechnung über der Schwelle, oder lag es schon das Vorjahr? */
export const euSchwelleUeberschritten = (stand: { vorjahr: Cents; laufend: Cents }, rechnung: Cents): boolean =>
  stand.vorjahr > EU_SCHWELLE || stand.laufend + rechnung > EU_SCHWELLE;

/**
 * Letzter Tag, um sich beim BZSt noch mit Wirkung ab der überschreitenden Leistung zum One-Stop-Shop anzumelden: der
 * zehnte Tag des Folgemonats, https://www.bzst.de/DE/Unternehmen/Umsatzsteuer/One-Stop-Shop_EU/one_stop_shop_eu_node.html
 */
export function ossFrist(leistungstag: string): string {
  return `${periodKey(monthOfIndex(monthIndex(monthOfDate(leistungstag)) + 1))}-10`;
}
