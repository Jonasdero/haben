import { ASSET_ACCOUNTS } from "./afa.ts";
import { istAnlagenabgangKonto, istRechnungsErloesKonto } from "./anlagenverkauf.ts";
import { kostenartOf } from "./bwa-kostenart.ts";
import { DARLEHEN_KONTEN } from "./darlehen.ts";
import { istSphaerenEinnahme, type SphaerenEinnahme } from "./sphaeren-einnahmen.ts";
import { euerKostenanteile, saldierteKostenanteile, type EuerKostenanteil } from "./euer-kostenanteile.ts";
import { istErgebnisverwendung } from "./ergebnisverwendung.ts";
import { EUER_LABELS, type EuerLineKey } from "./euer.ts";
import { GUV_POSTEN, postenForSaldo } from "./hgb.ts";
import type { EuerJournalZeile } from "./journal-euer-zahlung.ts";
import type { JournalZeile } from "./journal-kennzahlen.ts";
import { heutigesKonto } from "./kontenaenderungen.ts";
import { kontoart } from "./ledger.ts";
import { isSachentnahmeKonto } from "./manual.ts";
import { LOHN_KONTEN } from "./lohn-buchung.ts";
import { roundHalfAwayFromZero, type Cents } from "./money.ts";
import { resolveOwnAccount } from "./own-accounts.ts";
import { pauschaleArtDesKontos } from "./pauschalen.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, hatEigenschaft, type ExpenseCategory, type Kontenrahmen } from "./posting.ts";
import { isLegacyLineOnNewInputTaxAccount } from "./legacy-input-tax-lines.ts";
import { PRIVATE_USE_ACCOUNTS } from "./private-use.ts";
import { mitSelbstGeschuldeterSteuer, selbstGeschuldeteSteuerzeilen } from "./selbst-geschuldete-steuer.ts";
import { abziehbareNebenleistungen, nichtAbziehbareNebenleistungen, STEUER_KONTEN } from "./steuerzahlung.ts";
import { DATEV_UST_AUS_UMSAETZEN, importSteuer, istEuUstKonto, ustVerrechnungskonten } from "./ust-verrechnung.ts";

/*
 * EÜR-Zeilen aus Konto und Herkunft der Journalzeilen (#542): die Grundlage der EÜR und der Übersicht nach Zahlung, die
 * aus dem Journal rechnen (docs/adr/journal-als-quelle.md). Sie ordnet nur zu: Wann eine Zeile in die EÜR gehört (Zufluss
 * und Abfluss nach § 11 EStG), entscheidet der Aufrufer, etwa indem er eine Zahlung anteilig auf die Zeilen der Rechnung
 * bzw. des Belegs verteilt, die sie ausgleicht.
 *
 * Wie computeEuer: Die selbst geschuldete Steuer nach § 13b und beim innergemeinschaftlichen Erwerb zählt nicht (sie
 * steht als Umsatz- und Vorsteuer gleich hoch im Journal), die Einfuhrumsatzsteuer ist Vorsteuer, eine Anlage wirkt über
 * die AfA, ein Privatanteil ist Entnahme, die Gewerbesteuer, nicht abziehbare Nebenleistungen und Geschenke über der
 * Freigrenze stehen nur nachrichtlich, von der Bewirtung sind 70 % abziehbar.
 *
 * Die Summe gilt je Buchung (`euerAusZeilen` mit den Zeilen einer Buchung): Eine Ausbuchung (Skonto, Forderungsausfall)
 * wirkt als Ganzes nicht, in der EÜR zählt nur, was gezahlt wird; in einer Buchung mit § 13b oder Erwerb wirkt die nicht
 * abziehbare Steuer (keineVSt) nicht, sie geht mit der Voranmeldung ans Finanzamt.
 *
 * Was die Buchung allein nicht sagt, gibt der Aufrufer als Herkunft mit: Gebühren eines Darlehens stehen auf einem Konto,
 * die EÜR trennt sie nach dem Zweck (Herkunft „darlehenAnlagevermoegen“); das GWG-Konto (SKR03 0480, SKR04 0670) ist bei
 * einem Beleg die Kategorie „Hardware“, bei einer Anlage (Herkunft „anlage“ bzw. „asset“) Anlagevermögen ohne Wirkung; der
 * Erlös einer Rechnung mit „Verkauf aus dem Anlagevermögen“ (Herkunft „anlagenverkauf“) steht in Zeile 19, auch wenn sie
 * vor #2022 auf das normale Erlöskonto gebucht hat.
 *
 * Eine Zahlung auf eine Rechnung oder einen Beleg verteilt `zahlungsAnteil` auf deren Zeilen (journal-euer-zahlung.ts).
 */

/** Zeilen der EÜR, deren Betrag eine Einnahme ist (Haben − Soll); alle übrigen sind Ausgaben (Soll − Haben) */
const EINNAHMEN: ReadonlySet<EuerLineKey> = new Set<EuerLineKey>([
  "einnahmenKleinunternehmer",
  "einnahmenSteuerpflichtig",
  "einnahmenSteuerfrei",
  "anlagenabgang",
  "privateKfz",
  "sachentnahmen",
  "ustEntnahmen",
  "vereinnahmteUst",
  "kursgewinne",
  "sonstigeEinnahmen",
]);

/** Ob eine Zeile der EÜR eine Einnahme ist */
export const istEuerEinnahme = (key: EuerLineKey): boolean => EINNAHMEN.has(key);

/** Was eine Zeile in der EÜR bewirkt, außer einer festen Zeile: Umsatzsteuer an das bzw. vom Finanzamt, nachrichtlich */
export type EuerZuordnung = EuerLineKey | "ustZahlung" | "nichtAbziehbar";

/**
 * Herkunft der Buchung, soweit sie die Zuordnung ändert: „anlage“ ist ein Beleg der Kategorie Anlage, „asset“ eine Buchung
 * des Anlagenverzeichnisses, „darlehenAnlagevermoegen“ eine Zahlung auf ein Darlehen für Anlagevermögen, „anlagenverkauf“
 * eine Rechnung mit „Verkauf aus dem Anlagevermögen“ (#2022)
 */
export type EuerHerkunft =
  | "pauschale"
  | "pauschaleArbeitszimmer"
  | "asset"
  | "anlage"
  | "darlehenAnlagevermoegen"
  | "anlagenverkauf"
  | "importZahlung"
  | "kartenCashback"
  | "sonstigeErtraege"
  | SphaerenEinnahme
  | "sonst";

/**
 * Die EÜR-Zeile eines Kontos, oder null, wenn es in der EÜR nicht wirkt (Bank, Kasse, Forderungen, Verbindlichkeiten,
 * Privatkonten, Anlagekonten, Darlehen, Steuer nach § 13b und Erwerb). Die Pauschale „Fahrt“ teilt ihr Konto mit den
 * Fahrtkosten; die Herkunft unterscheidet sie. Die Umsatzsteuer auf die Privatnutzung (Herkunft „asset“) ist eine eigene Zeile.
 */
export function euerZuordnung(
  kontenrahmen: Kontenrahmen,
  konto: string,
  herkunft: EuerHerkunft = "sonst",
  kleinunternehmer = false,
  /** Schlüssel der Zeile: Auf den Konten, die #696 neu bebucht, ist nur eine Zeile mit ihrem Schlüssel Vorsteuer */
  taxCode?: string | null,
): EuerZuordnung | null {
  return zuordnungMitHinweis(kontenrahmen, konto, herkunft, kleinunternehmer, taxCode).zuordnung;
}

function zuordnungMitHinweis(
  kr: Kontenrahmen,
  konto: string,
  herkunft: EuerHerkunft,
  kleinunternehmer: boolean,
  taxCode?: string | null,
): { zuordnung: EuerZuordnung | null; hinweis?: string; euUst?: boolean } {
  if (herkunft === "importZahlung") {
    const steuer = importSteuer(kr, konto, kleinunternehmer);
    if (steuer) return steuer;
  }
  return { zuordnung: kontoZuordnung(kr, konto, herkunft, kleinunternehmer, taxCode) };
}

/** Für Teilzahlungen auch ausländische Umsatzsteuer getrennt vom Nettoerlös runden. */
export function istEuerSteueranteil(kr: Kontenrahmen, zeile: Pick<JournalZeile, "account" | "taxCode">, herkunft: EuerHerkunft): boolean {
  const { zuordnung, euUst } = zuordnungMitHinweis(kr, zeile.account, herkunft, false, zeile.taxCode);
  return zuordnung === "vereinnahmteUst" || zuordnung === "vorsteuer" || euUst === true;
}

function kontoZuordnung(
  kontenrahmen: Kontenrahmen,
  konto: string,
  herkunft: EuerHerkunft,
  kleinunternehmer: boolean,
  taxCode?: string | null,
): EuerZuordnung | null {
  const a = ACCOUNTS[kontenrahmen];
  // Ein früheres Konto zählt wie sein heutiges (kontenaenderungen.ts); das Arbeitszimmer nur für eine Pauschale (#2015),
  // andere Buchungen dort zählen nach dem Konto
  const account = heutigesKonto(kontenrahmen, konto, herkunft);
  const pauschale = herkunft === "pauschale" ? pauschaleArtDesKontos(kontenrahmen, account) : null;
  if (pauschale) return `pauschale:${pauschale}`;
  // Umsatzsteuer: vereinnahmt, auch noch nicht fällig (sie wird es mit der Zahlung); auf die Privatnutzung eigene Zeile
  if (account === a.ust[1900] || account === a.ust[700]) return herkunft === "asset" ? "ustEntnahmen" : "vereinnahmteUst";
  if (herkunft === "importZahlung" && DATEV_UST_AUS_UMSAETZEN[kontenrahmen].has(account)) return "vereinnahmteUst";
  if (account === a.ustNichtFaellig[1900] || account === a.ustNichtFaellig[700]) return "vereinnahmteUst";
  if (Object.values(a.vorsteuer).includes(account as never) && !isLegacyLineOnNewInputTaxAccount(kontenrahmen, { account, taxCode })) return "vorsteuer";
  if (account === EXPENSE_CATEGORIES.einfuhrumsatzsteuer[kontenrahmen]) return "vorsteuer";
  // Vorauszahlungen und Abschlusszahlungen, auch über „Umsatzsteuer laufendes Jahr“ (#2647): vom bzw. an das Finanzamt
  // gezahlte und ggf. verrechnete Umsatzsteuer (Anleitung EÜR 2025, Zeilen 18 und 58)
  if (ustVerrechnungskonten(kontenrahmen).includes(account)) return "ustZahlung";
  // Anleitung EÜR 2025, Zeile 12: auch eigene Befreiungen und nicht steuerbare Leistungen sind KU-Einnahmen.
  // https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2025
  const steuerfrei = kleinunternehmer ? "einnahmenKleinunternehmer" : "einnahmenSteuerfrei";
  // Verkauf einer Anlage (#2022): Zeile 19 „Veräußerung oder Entnahme von Anlagevermögen“ (Anleitung zur EÜR 2025), auf den
  // Verkaufskonten bei jeder Herkunft, auf den Erlöskonten bei einer Rechnung mit dem Kennzeichen von vor #2022
  if (istAnlagenabgangKonto(kontenrahmen, account)) return "anlagenabgang";
  if (herkunft === "anlagenverkauf" && istRechnungsErloesKonto(kontenrahmen, account)) return "anlagenabgang";
  // Erlöse
  if (account === a.erloese[1900] || account === a.erloese[700]) return "einnahmenSteuerpflichtig";
  if (account === a.erloeseSonder.kleinunternehmer) return "einnahmenKleinunternehmer";
  // 0 % nach § 12 Abs. 3 UStG (#3407): Zeile 16 wie steuerfreie Umsätze, Zeile 15 nimmt diese Umsätze laut Anleitung zur EÜR aus
  if (account === a.erloese[0] || account === a.erloeseNullsatz || Object.values(a.erloeseSonder).includes(account as never)) return steuerfrei;
  if (account === a.mahnerloes) return steuerfrei;
  // Echter Schadenersatz, nicht steuerbar (UStAE 1.3 Abs. 1): Anleitung EÜR 2025, Zeile 16 „nicht umsatzsteuerbare
  // Betriebseinnahmen (zum Beispiel Entschädigungen …)“, bei KU Zeile 12
  if (account === a.schadenersatz) return steuerfrei;
  // Direkt als sonstiger betrieblicher Ertrag mit Umsatzsteuer gebucht (#2347); andere Buchungen auf dem Konto bleiben
  if (account === a.sonstigeErtraege && herkunft === "sonstigeErtraege") return "einnahmenSteuerpflichtig";
  // Das Konto für sonstige betriebliche Erträge allein belegt keine nicht steuerbare Einnahme (Cashback, Spende, Zuschuss).
  if (account === a.sonstigeErtraege && (herkunft === "kartenCashback" || istSphaerenEinnahme(herkunft))) return steuerfrei;
  const steuer = STEUER_KONTEN[kontenrahmen];
  if (account === a.zinsertraege || account === steuer.erstattungszinsen) return steuerfrei;
  if (account === a.kursErtrag) return "kursgewinne";
  if (account === a.kursAufwand) return "kursverluste";
  // Privatnutzung von Fahrzeugen
  const privat = PRIVATE_USE_ACCOUNTS[kontenrahmen];
  if (account === privat.mitUst || account === privat.ohneUst) return "privateKfz";
  if (isSachentnahmeKonto(kontenrahmen, account)) return "sachentnahmen";
  // Anlagen: AfA, GWG, Sammelposten, Restbuchwert; die Anschaffung selbst wirkt nicht
  const anlage = ASSET_ACCOUNTS[kontenrahmen];
  // Das GWG-Konto ist bei einer Anlage Anlagevermögen, bei einem Beleg die Kategorie „Hardware“ (unten)
  if ((herkunft === "asset" || herkunft === "anlage") && account === anlage.gwg) return null;
  if (account === anlage.afa || account === anlage.afaKfz) return "afa";
  if (account === anlage.sonderAfa || account === anlage.sonderAfaKfz) return "sonderAfa";
  if (account === anlage.afaGwg) return "gwg";
  if (account === anlage.afaSammelposten) return "sammelposten";
  if (account === anlage.restbuchwert || account === anlage.restbuchwertGewinn) return "restbuchwert";
  // Steuerzahlungen und Nebenleistungen
  if (abziehbareNebenleistungen(kontenrahmen).includes(account)) return "steuerNebenleistungen";
  if (account === steuer.gewst || account === steuer.gewstVorjahre || nichtAbziehbareNebenleistungen(kontenrahmen).includes(account)) return "nichtAbziehbar";
  // Darlehen: Zinsen und Gebühren
  const darlehen = DARLEHEN_KONTEN[kontenrahmen];
  if (account === darlehen.zinsenAnlagevermoegen) return "schuldzinsenAnlage";
  if (account === darlehen.gebuehren) return herkunft === "darlehenAnlagevermoegen" ? "schuldzinsenAnlage" : "schuldzinsen";
  if (account === darlehen.zinsenKurzfristig || account === darlehen.zinsenLangfristig) return "schuldzinsen";
  // Personal: Aufwand der Lohnabrechnung und, bei der Zahlung, die Verbindlichkeiten daraus
  const lohn = LOHN_KONTEN[kontenrahmen];
  if (Object.values(lohn).includes(account as never)) return "personal";
  // Aufwand je Kategorie; Anlagegut und Einfuhrumsatzsteuer oben bzw. ohne Wirkung
  for (const [kategorie, konten] of Object.entries(EXPENSE_CATEGORIES) as [ExpenseCategory, (typeof EXPENSE_CATEGORIES)[ExpenseCategory]][]) {
    if (!hatEigenschaft(kategorie, "aufwand")) continue;
    if (konten[kontenrahmen] === account) return `ausgabe:${kategorie}`;
  }
  return null;
}

/** Ausbuchung (Skonto, Forderungsausfall): Sie wirkt als Ganzes nicht, in der EÜR zählt nur, was gezahlt wird */
export function istAusbuchung(kontenrahmen: Kontenrahmen, zeilen: readonly { account: string }[]): boolean {
  const a = ACCOUNTS[kontenrahmen];
  return zeilen.some((z) => z.account === a.skontiGewaehrt || z.account === a.skontiErhalten || z.account === a.forderungsverluste);
}

/**
 * Ob ein Erfolgskonto keine Zeile der EÜR hat: Eine Buchung darauf fiele aus der EÜR. Die freie Buchung und der Import lehnen
 * es deshalb im Einzelunternehmen und in der GbR ab (#2650). Ein eigenes Konto (#270) hat die Zeile seiner Elternkategorie.
 */
export function ohneEuerZeile(kontenrahmen: Kontenrahmen, account: string, eigene: ReadonlyMap<string, ExpenseCategory> = new Map()): boolean {
  return erfolgskonto(kontenrahmen, account) && euerZuordnung(kontenrahmen, resolveOwnAccount(kontenrahmen, account, eigene)) === null;
}

/**
 * Ein Sachkonto in einer Klasse für Aufwand oder Ertrag. Nur vierstellige Konten haben eine Kontenklasse wie in hgb.ts und
 * bwa-form01.ts; ein Personenkonto ist fünfstellig (DATEV-Kontenrahmen 2026, S. 36, personenkonten.ts) und eine Forderung
 * bzw. Verbindlichkeit.
 */
const erfolgskonto = (kontenrahmen: Kontenrahmen, account: string) => /^\d{4}$/.test(account) && kontoart(kontenrahmen, account) !== "bestand";

/** Die Konten einer Buchung, die ohneEuerZeile sind, je einmal; keine bei einer Ausbuchung, die als Ganzes nicht wirkt */
export function kontenOhneEuerZeile(
  kontenrahmen: Kontenrahmen,
  zeilen: readonly { account: string }[],
  eigene: ReadonlyMap<string, ExpenseCategory> = new Map(),
): string[] {
  if (istAusbuchung(kontenrahmen, zeilen)) return [];
  return [...new Set(zeilen.map((z) => z.account).filter((account) => ohneEuerZeile(kontenrahmen, account, eigene)))];
}

/**
 * Zeile der Übersicht nach Zahlung von GmbH und UG für eine Zeile auf einem Erfolgskonto ohne Zeile der EÜR (#2650), etwa
 * aus dem DATEV-Stapel einer Kanzlei: sonstige Einnahmen bzw. Ausgaben nach dem GuV-Posten des Kontos (hgb.ts), auch in den
 * gemischten Klassen (SKR03 2, SKR04 7); eine Erstattung auf ein Aufwandskonto mindert so die Ausgaben. Nur wo der
 * Kontenrahmen zwei Posten nennt („Sonstige Aufwendungen oder Sonstige Erträge“), entscheidet die Seite der Zeile (`soll`:
 * Soll − Haben), ebenso ohne Posten über die Kontoart.
 *
 * Keine Zeile für Bestands- und Personenkonten, für die Steuern vom Einkommen und Ertrag nach der Kostenart wie in BWA
 * Form 01 (bwa-kostenart.ts, mit latenten Steuern und ausländischer Quellensteuer; die Körperschaftsteuer, die Haben selbst
 * bucht, zählt dort auch nicht, die Gewerbesteuer nur nachrichtlich) und für die Ergebnisverwendung wie die Einstellung in
 * die gesetzliche Rücklage einer UG (§ 5a Abs. 3 GmbHG) oder eine Vorabausschüttung: Sie verteilt das Ergebnis.
 */
export function sonstigeNachKontoart(kontenrahmen: Kontenrahmen, account: string, soll: Cents): "sonstigeEinnahmen" | "sonstigeAusgaben" | null {
  if (!erfolgskonto(kontenrahmen, account) || kostenartOf(kontenrahmen, account) === "ertragsteuern" || istErgebnisverwendung(kontenrahmen, account))
    return null;
  const posten = postenForSaldo(kontenrahmen, account, soll);
  if (posten === "umsatzerloese" || posten === "sonstigeErtraege") return "sonstigeEinnahmen";
  if (posten !== null && posten in GUV_POSTEN) return "sonstigeAusgaben";
  const art = kontoart(kontenrahmen, account, soll);
  return art === "ertrag" ? "sonstigeEinnahmen" : art === "aufwand" ? "sonstigeAusgaben" : null;
}

export interface EuerAusJournal {
  zeilen: Partial<Record<EuerLineKey, Cents>>;
  /** Je Konto und betroffener Zeile ein Hinweis, auch bei mehreren Zahlungen. */
  importHinweise?: Map<string, EuerLineKey>;
  /**
   * Was die Gegenprobe nach der DATEV-Formel bei vorgetragenen Rechnungen weglässt: gegen den Saldenvortrag nachgebuchte
   * Erlöse und durchlaufende Posten (euer-vortrag.ts). Dort zählt nur das Geld, das für die Rechnung eingeht.
   */
  importOhneGegenprobe?: Cents;
  /** Erlöse aus dem Import vom Tag des Saldenvortrags, die eine vorgetragene Rechnung doppelt zählen können */
  importVomVortragstag?: Cents;
  /** Gesondert gebuchte EU-Umsatzsteuer in den Einnahmen, die in den monatlichen Nettowerten entfällt. */
  importEuUst?: Cents;
  /** Im Inland nicht steuerbarer Anteil aus Importen, in Zeile 12 enthalten und in Zeile 13 nachrichtlich. */
  importKuAbzuege?: Cents;
  /**
   * Teil von Zeile 19, der nicht aus dem Anlagenverzeichnis kommt: Verkaufserlöse (#2022). Fehlt, solange es keinen gibt.
   * Die EÜR braucht ihn getrennt, solange Anlagen des Jahres noch nicht gebucht sind (euer-quelle.ts).
   */
  anlagenverkauf?: Cents;
  /** Nicht abziehbarer Teil der Bewirtung (30 %), wie EuerResult.bewirtungNichtAbziehbar */
  bewirtungNichtAbziehbar: Cents;
  /** Nicht abziehbare Geschenke, wie EuerResult.geschenkeNichtAbziehbar */
  geschenkeNichtAbziehbar: Cents;
  /** Gewerbesteuer und nicht abziehbare Nebenleistungen, wie EuerResult.gewerbesteuerNichtAbziehbar */
  gewerbesteuerNichtAbziehbar: Cents;
  /**
   * Nur wenn angefordert (leereEuerAusJournal(true)): woher die Beträge in `zeilen` und die beiden nicht abziehbaren Teile
   * kommen, je Konto der Buchungszeile, für den Kontennachweis der BWA (#1635). Was ohne eine Zeile entsteht (privater Teil
   * selbst geschuldeter Steuer, Nebenbuch), fehlt hier; die Summe je Zeile der EÜR ist deshalb höchstens so groß wie dort.
   */
  konten?: EuerKontoBetrag[];
}

/** Wofür ein Konto einen Betrag liefert: eine Zeile der EÜR oder einer der nicht abziehbaren Teile */
export type EuerKontoZeile = EuerLineKey | "bewirtungNichtAbziehbar" | "geschenkeNichtAbziehbar" | "gewerbesteuerNichtAbziehbar";

/** Ein Betrag einer Zeile der EÜR aus einem Konto */
export interface EuerKontoBetrag {
  zeile: EuerKontoZeile;
  kontenrahmen: Kontenrahmen;
  konto: string;
  betrag: Cents;
  kostenanteile?: EuerKostenanteil[];
}

export function leereEuerAusJournal(mitKonten = false): EuerAusJournal {
  return { zeilen: {}, bewirtungNichtAbziehbar: 0, geschenkeNichtAbziehbar: 0, gewerbesteuerNichtAbziehbar: 0, ...(mitKonten ? { konten: [] } : {}) };
}

/**
 * Addiert die EÜR-Wirkung von Journalzeilen zu `summe`; der Aufrufer wählt die Zeilen und, bei einer Zahlung auf eine
 * Rechnung oder einen Beleg, deren anteilige Beträge. Zeilen mit nur einer Bemessungsgrundlage (ohne Betrag) wirken nicht.
 * `nachKontoart`: Erfolgskonten ohne Zeile zählen nach sonstigeNachKontoart (importierte Buchungen bei GmbH und UG, #2650).
 */
export function euerAusZeilen(
  kontenrahmen: Kontenrahmen,
  zeilen: readonly EuerJournalZeile[],
  herkunft: EuerHerkunft = "sonst",
  summe: EuerAusJournal = leereEuerAusJournal(),
  kleinunternehmer = false,
  nachKontoart = false,
  saldierteKosten = false,
): EuerAusJournal {
  const konto = (zeile: EuerKontoZeile, quelle: EuerJournalZeile, betrag: Cents, faktor?: number) => {
    if (!summe.konten || (betrag === 0 && (!saldierteKosten || faktor === undefined))) return;
    const kostenanteile =
      betrag === 0 && faktor !== undefined ? saldierteKostenanteile(quelle.kostenanteile, faktor) : euerKostenanteile(quelle.kostenanteile, betrag);
    if (!betrag && !kostenanteile?.some((teil) => teil.betrag)) return;
    summe.konten.push({ zeile, kontenrahmen, konto: quelle.account, betrag: betrag || 0, ...(kostenanteile ? { kostenanteile } : {}) });
  };
  const add = (key: EuerLineKey, betrag: Cents, quelle?: EuerJournalZeile, faktor?: number, hinweis?: string) => {
    if (betrag !== 0) summe.zeilen[key] = (summe.zeilen[key] ?? 0) + betrag;
    if (quelle) konto(key, quelle, betrag, faktor);
    if (betrag !== 0 && hinweis && quelle) {
      summe.importHinweise ??= new Map();
      summe.importHinweise.set(`${kontenrahmen} Konto ${quelle.account} – ${hinweis}`, key);
    }
  };
  if (istAusbuchung(kontenrahmen, zeilen)) return summe;
  // § 13b und Erwerb: die nicht abziehbare Steuer geht mit der Voranmeldung ans Finanzamt, sie ist keine Ausgabe des Belegs
  const selbstGeschuldet = mitSelbstGeschuldeterSteuer(zeilen);
  // Der private Teil der selbst geschuldeten Steuer ist keine Vorsteuer, geht aber mit der Voranmeldung ans Finanzamt
  // (gezahlte Umsatzsteuer). Er zählt deshalb als Umsatzsteuer auf die Entnahme, wie bei DATEV, wo die Konten der
  // selbst geschuldeten Steuer in Zeile 17 stehen: Steuer im Haben abzüglich Vorsteuer und nicht abziehbarer Steuer.
  if (selbstGeschuldet) add("vereinnahmteUst", privateSelbstGeschuldeteSteuer(kontenrahmen, zeilen));
  // Anlage EÜR 2026, Zeile 13: Beim EU-Umsatz gehört auch der zugehörige Erlös (DATEV 8339/4339) zum nicht steuerbaren Betrag.
  const euUmsatz = kleinunternehmer && herkunft === "importZahlung" && zeilen.some((z) => istEuUstKonto(kontenrahmen, z.account));
  for (const zeile of zeilen) {
    if (selbstGeschuldet && zeile.taxCode === "keineVSt") continue;
    const soll = zeile.debit - zeile.credit;
    if (soll === 0 && (!saldierteKosten || !zeile.kostenanteile?.some((teil) => teil.betrag !== 0))) continue;
    const { zuordnung: direkt, hinweis, euUst } = zuordnungMitHinweis(kontenrahmen, zeile.account, herkunft, kleinunternehmer, zeile.taxCode);
    const zuordnung = direkt ?? (nachKontoart ? sonstigeNachKontoart(kontenrahmen, zeile.account, soll) : null);
    if (zuordnung === null) continue;
    if (zuordnung === "ustZahlung") {
      // Soll: an das Finanzamt gezahlt, Haben: erstattet.
      const key = soll > 0 ? "gezahlteUst" : "erstatteteUst";
      add(key, Math.abs(soll), zeile, undefined, hinweis && `${EUER_LABELS[key]} – ${hinweis}`);
    } else if (zuordnung === "nichtAbziehbar") {
      summe.gewerbesteuerNichtAbziehbar += soll;
      konto("gewerbesteuerNichtAbziehbar", zeile, soll);
    } else if (zuordnung === "ausgabe:geschenkeNichtAbziehbar") {
      // Über der Freigrenze ganz nicht abziehbar (§ 4 Abs. 5 Satz 1 Nr. 1 EStG), brutto: Der Satz trägt keine Vorsteuer
      summe.geschenkeNichtAbziehbar += soll;
      konto("geschenkeNichtAbziehbar", zeile, soll);
    } else if (zuordnung === "ausgabe:bewirtung") {
      // 30 % sind nicht abziehbar (§ 4 Abs. 5 Nr. 2 EStG), gerundet wie computeEuer
      const abziehbar = roundHalfAwayFromZero((soll * 7) / 10);
      add(zuordnung, abziehbar, zeile, 7);
      summe.bewirtungNichtAbziehbar += soll - abziehbar;
      konto("bewirtungNichtAbziehbar", zeile, soll - abziehbar);
    } else {
      const richtung = EINNAHMEN.has(zuordnung) ? -1 : 1;
      const betrag = richtung * soll;
      add(zuordnung, betrag, zeile, 10 * richtung, hinweis);
      if (betrag !== 0 && euUst) summe.importEuUst = (summe.importEuUst ?? 0) + betrag;
      if (betrag !== 0 && euUmsatz && (euUst || zeile.account === ACCOUNTS[kontenrahmen].erloeseSonder.eu_sonstige))
        summe.importKuAbzuege = (summe.importKuAbzuege ?? 0) + betrag;
      if (zuordnung === "anlagenabgang" && herkunft !== "asset" && soll !== 0) summe.anlagenverkauf = (summe.anlagenverkauf ?? 0) - soll;
    }
  }
  return summe;
}

/** Selbst geschuldete Steuer (§ 13b, Erwerb) einer Buchung, die nicht als Vorsteuer abgezogen ist: der private Teil */
function privateSelbstGeschuldeteSteuer(kontenrahmen: Kontenrahmen, zeilen: readonly EuerJournalZeile[]): Cents {
  const steuerzeile = selbstGeschuldeteSteuerzeilen(kontenrahmen, zeilen);
  return zeilen.reduce((privat, z, i) => (steuerzeile[i] ? privat + z.credit - z.debit : privat), 0);
}

export { datevFormelKonto } from "./journal-euer-formel.ts";
