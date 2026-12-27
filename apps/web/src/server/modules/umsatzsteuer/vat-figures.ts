import {
  lastMonthOfPeriod,
  periodRange,
  type Cents,
  type Kost1Betrag,
  type ReverseChargeIn,
  type Section4Provision,
  type TaxTreatment,
  type VatPeriod,
} from "@haben/core";
import { kleinunternehmerForMonth } from "../stammdaten/index.ts";
import { entnahmeQuellen } from "./entnahme-quellen.ts";
import { vorsteuerAusBelegen } from "./vorsteuer-belege.ts";
import { kennzahlenDerVoranmeldung } from "./umsaetze-nach-leistung.ts";
import { ausbuchungsQuellen, rechnungsQuellen } from "./umsatz-quellen-rechnungen.ts";
import { bareinnahmeQuellen, direktKategorieQuellen } from "./umsatz-quellen-ohne-rechnung.ts";
import { anzahlungsQuellen, zahlungsQuellenBeiIst } from "./umsatz-quellen-zahlungen.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { offeneVorgaenge } from "../vollstaendigkeit/index.ts";
import { wartendeBelegeText } from "./wartende-belege.ts";
import { advanceVatPlans, invoiceTaxReader } from "../rechnungen/index.ts";

export interface RevenueSource {
  /**
   * payment = Zahlungseingang (Ist), invoice = Rechnung (Soll), entnahme = private Kfz-Nutzung oder Entnahme einer Anlage, ausbuchung = Skonto oder
   * Forderungsausfall (§ 17), direkt = Bankumsatz direkt auf eine Einnahmekategorie gebucht (Ist und Soll), kasse =
   * Bareinnahme ohne Rechnung im Kassenbuch (Ist und Soll)
   */
  type: "payment" | "invoice" | "entnahme" | "ausbuchung" | "direkt" | "kasse";
  /** Bei Entnahmen: das Fahrzeug bzw. die entnommene Anlage */
  assetId?: string;
  /** Bei der Privatnutzung eines gemieteten oder geleasten Fahrzeugs (#3085): das Fahrzeug */
  vehicleId?: string;
  /** Bei Ausbuchungen: Skonto gewährt oder Forderungsausfall (dieser zählt bei 19 %, 7 % und 0 % zusätzlich in Kz 50) */
  writeOffKind?: "skonto" | "forderungsausfall";
  /** Bei Direktbuchungen: der Bankumsatz */
  transactionId?: string;
  /** Bei Bareinnahmen ohne Rechnung: die Zeile im Kassenbuch */
  cashEntryId?: string;
  date: string;
  invoiceId: string;
  number: string;
  customer: string;
  treatment: TaxTreatment;
  /** Befreiungsgrund der Rechnung, bei „steuerfrei“ die Quelle der Nummer in § 4 UStG für die Jahreserklärung */
  exemptionReason?: string;
  /** Strukturierte Vorschrift bei direkt gebuchten steuerfreien Erlösen */
  exemptionProvision?: Section4Provision;
  /** Ausdrückliche Antwort zur Hilfsumsatzfrage (§ 19 Abs. 2 UStG), auch bei der Aufhebung */
  ancillary?: boolean | null;
  rate: number;
  base: Cents;
  tax: Cents;
  /**
   * Zu 0 %: Die Buchungen der Rechnung im Zeitraum tragen nur den Schlüssel „frei“, nichts in Kz 87 (übernommene oder vor #3407
   * gebuchte Rechnung). Die Quelle steht dann weder unter Kz 87 noch unter Kz 50.
   */
  ohneKennzahl?: boolean;
  /**
   * Im Bericht je Betrieb `base` je KOST1 geteilt (Summe gleich `base`). Eine bis zur Rückzahlung gehaltene Minderung folgt den Stornos
   * und Korrekturen der Kette, die mindern, nicht der Rechnung (`invoiceId`, der Anfang der Kette); bei Soll sind es die Teile der
   * Anzahlungen, die eine Schlussrechnung abzieht.
   */
  kost1Teile?: Kost1Betrag[];
}

export interface InputTaxSource {
  documentId: string;
  date: string;
  supplier: string;
  number: string;
  rate: number;
  base: Cents;
  tax: Cents;
}

/** Beleg, bei dem du die Steuer als Leistungsempfänger schuldest (§ 13b UStG) */
export interface ReverseChargeSource extends InputTaxSource {
  reverseCharge: ReverseChargeIn;
  /** Davon als Vorsteuer abziehbar (Kz 67): betrieblicher Teil, bei Kleinunternehmern 0 */
  deductible: Cents;
}

/** Beleg über einen innergemeinschaftlichen Erwerb (§ 1a UStG): Erwerbsteuer (Kz 89/93) und Vorsteuer daraus (Kz 61) */
export interface IgErwerbSource extends InputTaxSource {
  /** Davon als Vorsteuer abziehbar (Kz 61): betrieblicher Teil */
  deductible: Cents;
}

/**
 * Kennzahlen der Voranmeldung aus dem Journal (#542, #1116, docs/adr/journal-als-quelle.md). Die Listen (revenue,
 * inputTax, …) kommen aus den Nebenbüchern; sie erläutern die Kennzahlen in Oberfläche und Vorprüfung und tragen die ZM,
 * gerechnet wird aus ihnen nicht.
 */
export interface VatFigures {
  versteuerung: "ist" | "soll";
  /** Kleinunternehmer geben keine Voranmeldung ab */
  kleinunternehmer: boolean;
  /** Bemessungsgrundlagen und Steuer, wie gebucht (noch nicht auf volle Euro abgeschnitten) */
  kz81: Cents;
  tax81: Cents;
  kz86: Cents;
  tax86: Cents;
  /** Umsätze zu 0 % nach § 12 Abs. 3 UStG (Photovoltaik, #3407), ohne Steuer */
  kz87: Cents;
  /** Reverse Charge im EU-Ausland, nicht steuerbar (Drittland), steuerfrei ohne Vorsteuerabzug */
  kz21: Cents;
  kz45: Cents;
  /** Bauleistungen, für die der Kunde die Steuer schuldet (§ 13b Abs. 5 UStG, Kz 60) */
  kz60: Cents;
  kz48: Cents;
  kz66: Cents;
  /** § 13b als Leistungsempfänger: EU (46/47), Drittland (84/85), Vorsteuer daraus (67) */
  kz46: Cents;
  kz47: Cents;
  kz84: Cents;
  kz85: Cents;
  kz67: Cents;
  /** Steuerfreie Umsätze mit Vorsteuerabzug: innergemeinschaftlich (41), Ausfuhr und § 4 Nr. 2 bis 7 (43) */
  kz41: Cents;
  kz43: Cents;
  /** Innergemeinschaftlicher Erwerb: Bemessungsgrundlagen 19 % (89) und 7 % (93) mit der Erwerbsteuer laut Beleg, Vorsteuer (61) */
  kz89: Cents;
  tax89: Cents;
  kz93: Cents;
  tax93: Cents;
  kz61: Cents;
  /** Entstandene Einfuhrumsatzsteuer laut Bescheid des Zolls (Beleg der Kategorie „Einfuhrumsatzsteuer“), nach Belegdatum */
  kz62: Cents;
  /**
   * Darin in Kz 48: Umsätze als Kleinunternehmer (§ 19 Abs. 1 UStG) im Monat der Leistung (#1268), aus den Rechnungen,
   * Bareinnahmen und direkt gebuchten Erlösen, nicht aus dem Journal; je Quelle in `kleinunternehmerUmsaetze`
   */
  kz48Kleinunternehmer: Cents;
  kleinunternehmerUmsaetze: RevenueSource[];
  /** Minderung der Bemessungsgrundlage bei Uneinbringlichkeit (Forderungsausfall bei Soll), in Kz 81, 86 und 87 schon enthalten */
  kz50: Cents;
  /**
   * Umsätze zu 0 % ohne Kennzahl, die diese Voranmeldung nicht meldet: freie Buchungen mit Schlüssel „frei“, Rechnungen aus
   * der Vorgänger-Buchhaltung und Rechnungen, die vor #3407 festgeschrieben wurden
   */
  steuerfrei: Cents;
  revenue: RevenueSource[];
  inputTax: InputTaxSource[];
  reverseCharge: ReverseChargeSource[];
  igErwerb: IgErwerbSource[];
  /** Belege zur Einfuhrumsatzsteuer: der ganze Betrag als Steuer */
  einfuhr: InputTaxSource[];
}

/** Gemeinsame, auf diesen Leseaufruf begrenzte Caches, etwa für die Quartale einer ZM-Auswahl. */
export function vatFiguresContext(q: Db | Tx = db) {
  const taxes = invoiceTaxReader(q);
  const advances = new Map<number, ReturnType<typeof advanceVatPlans>>();
  return {
    taxes,
    advancePlans(year: number) {
      let plans = advances.get(year);
      if (!plans) {
        plans = advanceVatPlans(q, year, taxes);
        advances.set(year, plans);
      }
      return plans;
    },
  };
}

/**
 * Voranmeldung eines Monats oder Quartals: Kennzahlen aus den Buchungen des Zeitraums, Erläuterungen aus den Nebenbüchern.
 * Ist-Versteuerung: Umsatzsteuer nach Datum des zugeordneten Zahlungseingangs, bei Teilzahlungen anteilig. Soll: nach
 * Rechnungsdatum. Vorsteuer in beiden Fällen nach Belegdatum.
 */
export async function computeVatFigures(period: VatPeriod, q: Db | Tx = db, context = vatFiguresContext(q)): Promise<VatFigures> {
  const { start, end } = periodRange(period);
  const versteuerung = await context.taxes.modeForYear(period.year);
  const advances = await context.advancePlans(period.year);
  const advanceIds = new Set(advances.flatMap((p) => [...p.invoiceIds]));
  // Die Reihenfolge der Quellen wirkt auf die Kennzahlen und die Anzeige; jede Abfrage läuft nach der vorigen
  const revenue: RevenueSource[] = [
    ...anzahlungsQuellen(advances, start, end),
    ...(await zahlungsQuellenBeiIst(q, context, start, end, advanceIds)),
    ...(await rechnungsQuellen(q, context, start, end, advanceIds)),
    ...(await ausbuchungsQuellen(q, context, start, end, advanceIds)),
    ...(await direktKategorieQuellen(q, start, end)),
    ...(await bareinnahmeQuellen(q, start, end)),
  ];

  // Private Kfz-Nutzung und entnommene Anlagen: unentgeltliche Wertabgaben im Monat der Leistung, auch bei Ist-Versteuerung
  revenue.push(...(await entnahmeQuellen(period, q)));

  // Vorsteuer, § 13b, Erwerb und Einfuhrumsatzsteuer als Erläuterung aus den Belegen (vorsteuer-belege.ts)
  const { inputTax, reverseCharge, igErwerb, einfuhr } = await vorsteuerAusBelegen(period, q);
  // Aus dem Journal, dazu Privatnutzung, Umsätze als Kleinunternehmer und bei Ist Kz 43 und 48 nach dem Leistungstag; die
  // Quellen (revenue) passend dazu (umsaetze-nach-leistung.ts)
  const kennzahlen = await kennzahlenDerVoranmeldung(period, versteuerung, revenue, q);
  return {
    versteuerung,
    // Stand am Ende des Zeitraums der Voranmeldung, nicht der heutige
    kleinunternehmer: await kleinunternehmerForMonth(lastMonthOfPeriod(period).year, lastMonthOfPeriod(period).month, q),
    ...kennzahlen,
    inputTax,
    reverseCharge,
    igErwerb,
    einfuhr,
  };
}

export interface PreflightIssue {
  tone: "warn" | "info";
  text: string;
  /** Wohin der Hinweis führt; die gefilterte Liste dazu liefert vorpruefungZiel (lib/vorpruefung-ziel.ts) */
  link: "/bank" | "/belege" | "/rechnungen" | "/rechnungen/wiederkehrend" | "/dauerbelege" | "/konten" | "/buchungen";
  /** Nur bei `/bank`: offene Umsätze dieser Richtung im Zeitraum */
  bewegung?: "zugang" | "abgang";
  /** Nur bei `/bank`: das eine Konto, um das es geht */
  konto?: string;
  /** Nur bei `/konten`: das Sachkonto, um das es geht */
  sachkonto?: string;
  /** Nur bei `/belege`: Filter der Liste. Belege, die auf die Umbuchung warten, zeigt „Gebucht“, nicht „Zu prüfen“ (#2872) */
  belegFilter?: "gebucht";
  /** Nur zur Kenntnis: Zu tun ist womöglich nichts, der Zeitraum gilt trotzdem als erledigt (Monatsansicht) */
  kenntnis?: true;
}

/**
 * Was im Zeitraum noch offen ist und die Zahlen verfälschen könnte; mit dem Rest der Vorprüfung in auswertungen/vorpruefung.ts.
 * `meldung`: Zum Zeitraum gehört eine Voranmeldung, sonst sprechen die Sätze nicht davon.
 */
export async function preflight(period: VatPeriod, figures: VatFigures, meldung = true): Promise<PreflightIssue[]> {
  const { start, end } = periodRange(period);
  const issues: PreflightIssue[] = [];
  // Kleinunternehmer ziehen keine Vorsteuer ab und schulden keine Umsatzsteuer (§ 19 UStG)
  const steuer = !figures.kleinunternehmer;
  const ist = steuer && figures.versteuerung === "ist";
  const offen = await offeneVorgaenge(start, end);
  if (offen.ausgaben > 0) {
    issues.push({
      tone: "warn",
      text: `${offen.ausgaben} ${offen.ausgaben === 1 ? "Ausgabe" : "Ausgaben"} im Zeitraum ohne Beleg oder Zuordnung.${steuer ? " Ohne Beleg wird keine Vorsteuer angesetzt." : ""}`,
      link: "/bank",
      bewegung: "abgang",
    });
  }
  if (offen.eingaenge > 0) {
    issues.push({
      tone: ist ? "warn" : "info",
      text: `${offen.eingaenge} ${offen.eingaenge === 1 ? "Zahlungseingang" : "Zahlungseingänge"} im Zeitraum noch nicht zugeordnet${ist ? "; bei Ist-Versteuerung fehlt sonst Umsatzsteuer" : ""}.`,
      link: "/bank",
      bewegung: "zugang",
    });
  }
  if (offen.belege > 0) {
    issues.push({ tone: "warn", text: `${offen.belege} ${offen.belege === 1 ? "Beleg ist" : "Belege sind"} noch nicht gebucht.`, link: "/belege" });
  }
  const wartend = await wartendeBelegeText(period, db, meldung);
  if (wartend) issues.push({ tone: "warn", text: meldung ? `${wartend} Gesendet wird erst danach.` : wartend, link: "/belege", belegFilter: "gebucht" });
  if (offen.rechnungsentwuerfe > 0) {
    const n = offen.rechnungsentwuerfe;
    issues.push({ tone: "info", text: `${n} ${n === 1 ? "Rechnungsentwurf" : "Rechnungsentwürfe"} mit Datum im Zeitraum.`, link: "/rechnungen" });
  }

  if (meldung && figures.steuerfrei !== 0) {
    issues.push({
      tone: "warn",
      text: "Im Zeitraum gibt es Umsätze zu 0 % ohne Kennzahl: eine freie Buchung mit dem Schlüssel „frei“ oder eine ältere oder übernommene Rechnung. Haben meldet sie nicht; gehören sie in eine Kennzahl, etwa Photovoltaik in Kz 87, trag sie unter „Werte von Hand ändern“ ein.",
      link: "/buchungen",
      kenntnis: true,
    });
  }
  return issues;
}
