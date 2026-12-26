import {
  arbeitszimmerAufstellung,
  aufwendungenKennzahl,
  belegReferenz,
  formatEuro,
  type ArbeitszimmerAufstellung,
  type AufstellungBelegQuelle,
  type AufstellungPauschale,
  type AufstellungZeile,
  type Cents,
} from "@haben/core";
import { buildArbeitszimmerAufstellungPdf, companyFilename } from "@haben/dokumente";
import { euerFigurenFuerXml } from "@haben/elster";
import { db, type Db, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { pauschaleImJahr } from "./arbeitszimmer-aufstellung-abfragen.ts";
import { kostenzeilen } from "./arbeitszimmer-aufstellung-kostenzeilen.ts";
import { quelleOhneDokument } from "./arbeitszimmer-aufstellung-zeilen.ts";
import { euerYear } from "./annual.ts";
import type { EuerYear } from "./typen.ts";

/*
 * Jahresaufstellung des häuslichen Arbeitszimmers (#2934, #3538): der Abruf an der Anlage EÜR.
 *
 * Bezugsbasis der Zeilen ist das wirksame Zahlungsdatum nach § 11 Abs. 2 EStG (#3525): Die Ereignisse kommen aus demselben
 * EÜR-Lauf (`euerAusJournal` mit dem Callback `beitraege`), der auch die Anlage EÜR rechnet. Ein Beleg auf Ziel erzeugt je
 * Zahlung, Bareinnahme oder Verrechnung eine Zeile am Tag des Ereignisses; ein Beleg ohne Zahlung steht ohne Datum im Block
 * „Ohne Zahlung“. Direkt gebuchte Zeilen (privat bezahlt, Kasse, manuell, Import) stehen an ihrem Buchungstag. Die Beträge
 * der Anzeige teilen sich bei Teilzahlungen kumulativ im Verhältnis der gebuchten Anteile (Blocker 2.3), der betriebliche
 * Anteil einer Zahlung ist auf den Cent der ihre in der Anlage EÜR, die Vorsteuer kommt
 * aus den gebuchten Vorsteuerzeilen derselben Buchungen (Blocker 3). Die Fläche steht an der Entnahme (`allocation`), je Beleg
 * eine; die Bezeichnung je Zeile kommt aus der Positionsbeschreibung der Gruppe, sonst Dauerbeleg, sonst Lieferant, sonst
 * fester Ersatztext (#3519). Nachgerechnet wird nichts: Die Zeilen sind die gebuchten Beträge, die Pauschale ist die
 * gebuchte, und der Abgleich gegen die Anlage EÜR (`euerAufwendungen`) steht als Hinweis auf dem
 * Blatt, wenn er nicht aufgeht.
 */

/** Eine Zeile als „Referenz vom Datum über Betrag“, wie die Hinweise sie nennen; ohne Datum steht es dabei */
function zeilenStellen(
  zeilen: readonly AufstellungZeile[],
  quellen: ReadonlyMap<string, AufstellungBelegQuelle>,
  ersteDaten: ReadonlyMap<string, string | null>,
): string[] {
  const betrag = (cents: number) => formatEuro(Math.abs(cents));
  const datum = (tag: string) => tag.split("-").reverse().join(".");
  const stelle = (z: AufstellungZeile) => {
    const quelle = quellen.get(z.beleg) ?? quelleOhneDokument(z.beleg);
    const referenz = belegReferenz(quelle, ersteDaten.get(z.beleg) ?? null);
    const tag = z.datum ? `vom ${datum(z.datum)}` : "ohne Datum";
    return `${referenz} ${tag} über ${betrag(z.betrieblich)}`;
  };
  // Ein Beleg kann mehrere solcher Zeilen haben; genannt wird er einmal
  return [...new Set(zeilen.map(stelle))];
}

/**
 * Hinweis auf dem Blatt, wenn der Betrag einer Zeile zu keiner Position eindeutig gehört (#3000): Ohne Satz im Schlüssel
 * tragen dort zwei Positionen denselben Betrag. Betr. netto und USt betr. stehen dann mit 0,00 € in der Zeile; Betr. brutto
 * trägt den gebuchten Betrag, der betriebliche Anteil steht unverändert in der Zeile der Anlage EÜR.
 */
function offeneZeilenHinweis(
  zeilen: readonly AufstellungZeile[],
  quellen: ReadonlyMap<string, AufstellungBelegQuelle>,
  ersteDaten: ReadonlyMap<string, string | null>,
  kennzahl: string,
): string | null {
  if (zeilen.length === 0) return null;
  const stellen = zeilenStellen(zeilen, quellen, ersteDaten);
  return (
    `Bei ${zeilen.length === 1 ? "einer Zeile" : `${zeilen.length} Zeilen`} dieses Blattes steht nicht fest, welche Position des Belegs den Betrag trägt (${stellen.join(", ")}): ` +
    "Ohne Steuersatz im Schlüssel (keineVSt) ergeben dort mehrere Positionen denselben Betrag, und die Buchungszeile allein belegt keine davon. " +
    `Betr. netto und USt betr. stehen in diesen Zeilen mit 0,00 €, der Betrag unter Betr. brutto; der betriebliche Anteil steht unverändert in der Zeile ${kennzahl}. ` +
    "Die Summe privat auf diesem Blatt kann deshalb zu niedrig sein, denn diese Zeilen tragen keinen Privatanteil."
  );
}

/**
 * Hinweis, wenn eine Buchungszeile gar keinen Betrag einer Position trägt (#3000, #3538): Unter keineVSt bucht das Journal
 * Beträge, die kein Netto einer Position sind — bei teilweisem Vorsteuerabzug die nicht abziehbare Vorsteuer (§ 15 Abs. 4
 * UStG). Betr. netto, USt betr. und Betr. brutto stehen mit 0,00 €, der gebuchte Betrag nur in der Zeile der Anlage EÜR; so bleibt
 * er aus den Positionen heraus und zählt nicht doppelt in Betr. brutto/Gesamt.
 */
function ohnePositionHinweis(
  zeilen: readonly AufstellungZeile[],
  quellen: ReadonlyMap<string, AufstellungBelegQuelle>,
  ersteDaten: ReadonlyMap<string, string | null>,
  kennzahl: string,
): string | null {
  if (zeilen.length === 0) return null;
  return (
    `Bei ${zeilen.length === 1 ? "einer Zeile" : `${zeilen.length} Zeilen`} dieses Blattes stammt der Betrag aus keiner Position des Belegs (${zeilenStellen(zeilen, quellen, ersteDaten).join(", ")}): ` +
    "Ohne Steuersatz im Schlüssel (keineVSt) bucht das Journal Beträge, die kein Netto einer Position sind — bei teilweisem " +
    "Vorsteuerabzug die nicht abziehbare Vorsteuer (§ 15 Abs. 4 UStG). " +
    `Betr. netto, USt betr. und Betr. brutto stehen in diesen Zeilen mit 0,00 €; der gebuchte Betrag steht nur in der Zeile ${kennzahl}. ` +
    "Die Summe privat auf diesem Blatt kann deshalb zu niedrig sein, denn diese Zeilen tragen keinen Privatanteil."
  );
}

/**
 * Die tatsächlichen Aufwendungen laut Anlage EÜR: neben der Jahrespauschale `arbeitszimmerNichtAbziehbar` (E6005102, #2944), sonst
 * E6003101, für 2023 samt der verbleibenden Tagespauschale, weil es dafür noch kein eigenes Feld gab (`euerFigurenFuerXml`).
 */
function euerAufwendungen(euer: EuerYear): Cents {
  if (euer.jahrespauschale > 0) return euer.figures.arbeitszimmerNichtAbziehbar ?? 0;
  return euerFigurenFuerXml(euer.figures, euer.tagespauschaleAusschluss.betrag, euer.year).arbeitszimmer ?? 0;
}

/**
 * Hinweis, wenn die Zeilen des Blattes und die Anlage EÜR auseinanderliegen. Rundung ist nie der Grund: Jede Zahlung trägt
 * auf dem Blatt den Betrag aus der Anlage EÜR. Für 2023 faltet die Anlage EÜR die verbleibende Tagespauschale in E6003101;
 * der Hinweis nennt sie (die Differenz zur rohen Figur). Weicht nur die Jahrespauschale ab, nennt der Hinweis sie — der
 * Differenzsatz gilt allein der Kostensumme, sonst stünden dort zwei gleiche Zahlen.
 */
function abgleichHinweis(euer: EuerYear, kosten: readonly AufstellungZeile[], pauschale: AufstellungPauschale | null): string | null {
  const kostenSumme = kosten.reduce((summe, z) => summe + z.betrieblich, 0);
  const erwartet = euerAufwendungen(euer);
  // Für 2023 faltet `euerFigurenFuerXml` die verbleibende Tagespauschale in E6003101; die Differenz zur rohen Figur ist sie.
  // Neben der Jahrespauschale steht sie bei der Pauschale und nicht bei den Aufwendungen dieses Blattes.
  const tagesRest = euer.jahrespauschale > 0 ? 0 : erwartet - (euer.figures.arbeitszimmer ?? 0);
  const pauschaleBetrag = pauschale?.betrag ?? 0;
  const kostenWeichenAb = kostenSumme !== erwartet;
  if (!kostenWeichenAb && pauschaleBetrag === euer.jahrespauschale) return null;
  const text = (cents: number) => formatEuro(cents);
  const teile = [
    `Abgleich mit der Anlage EÜR: Die Zeilen dieses Blattes ergeben ${text(kostenSumme)}, die ${euer.jahrespauschale > 0 ? "Kennzahl E6005102" : "Zeile E6003101 ohne Jahrespauschale"} ${text(erwartet)}.`,
  ];
  if (kostenWeichenAb) {
    if (tagesRest > 0)
      teile.push(
        `Darin steckt die verbleibende Tagespauschale von ${text(tagesRest)}: Für ${euer.year} führt die Anlage EÜR sie in derselben Zeile E6003101, weil es dafür noch kein eigenes Feld gab.`,
      );
    if (kostenSumme !== erwartet - tagesRest) {
      const rest = kostenSumme - (erwartet - tagesRest);
      teile.push(
        `${tagesRest > 0 ? "Der Rest" : "Die Differenz"} beträgt ${text(Math.abs(rest))}, die Ursache ist zu prüfen.`,
        "Beide Werte stammen aus demselben EÜR-Lauf.",
      );
    }
  }
  if (pauschaleBetrag !== euer.jahrespauschale)
    teile.push(`Die Jahrespauschale dieses Blattes beträgt ${text(pauschaleBetrag)}, die Anlage EÜR rechnet mit ${text(euer.jahrespauschale)}.`);
  return teile.join(" ");
}

/** Das Tor beider Funktionen: Aufwendungen auf dem Konto (bezahlt oder ohne Zahlung) oder eine gebuchte Jahrespauschale */
const aufwendungenVorhanden = (
  kosten: readonly AufstellungZeile[],
  ohneZahlung: readonly AufstellungZeile[],
  pauschale: AufstellungPauschale | null,
): boolean => kosten.length + ohneZahlung.length > 0 || pauschale !== null;

/** Die erste Datenangabe je Beleg für den Referenz-Fallback „Beleg vom …“ der Hinweise */
function ersteDatenJeBeleg(kosten: readonly AufstellungZeile[], ohneZahlung: readonly AufstellungZeile[]): Map<string, string | null> {
  const result = new Map<string, string | null>();
  for (const z of [...kosten, ...ohneZahlung]) {
    if (z.datum === null) {
      if (!result.has(z.beleg)) result.set(z.beleg, null);
      continue;
    }
    const bisher = result.get(z.beleg);
    if (bisher == null || z.datum.localeCompare(bisher) < 0) result.set(z.beleg, z.datum);
  }
  return result;
}

/**
 * Die Aufstellung eines Jahres, oder null, wenn das Jahr weder Aufwendungen noch eine Jahrespauschale auf dem Arbeitszimmer
 * hat. Das Tor ist die Datenlage, nicht die Rechtsform: Belege mit Fläche gibt es auch in der GbR.
 */
export async function arbeitszimmerAufstellungJahr(year: number, q: Db | Tx = db): Promise<ArbeitszimmerAufstellung | null> {
  const [{ kosten, ohneZahlung, quellen, offen, ohnePosition, vorsteuerAbziehbar }, pauschale] = await Promise.all([
    kostenzeilen(year, q),
    pauschaleImJahr(year, q),
  ]);
  if (!aufwendungenVorhanden(kosten, ohneZahlung, pauschale)) return null;
  // #3591: Der Hinweis zur Geschäftsraummiete hängt an den Buchungen der Zeile E6003201 (Figur `miete` der Anlage EÜR)
  const euer = await euerYear(year);
  const aufstellung = arbeitszimmerAufstellung({
    jahr: year,
    kosten,
    ohneZahlung,
    belege: quellen,
    pauschale,
    vorsteuerAbziehbar,
    geschaeftsraummiete: (euer.figures.miete ?? 0) !== 0,
    euerAufwendungen: euerAufwendungen(euer),
  });
  const kennzahl = aufwendungenKennzahl(pauschale);
  const quellenVon = new Map(quellen.map((quelle) => [quelle.id, quelle]));
  const ersteDaten = ersteDatenJeBeleg(kosten, ohneZahlung);
  const offenHinweis = offeneZeilenHinweis(offen, quellenVon, ersteDaten, kennzahl);
  if (offenHinweis) aufstellung.hinweise.push(offenHinweis);
  const ohneHinweis = ohnePositionHinweis(ohnePosition, quellenVon, ersteDaten, kennzahl);
  if (ohneHinweis) aufstellung.hinweise.push(ohneHinweis);
  const hinweis = abgleichHinweis(euer, kosten, pauschale);
  if (hinweis) aufstellung.hinweise.push(hinweis);
  return aufstellung;
}

/**
 * Ob das Jahr ein Blatt hat, ohne es zu bauen: dieselbe Entscheidung wie `arbeitszimmerAufstellungJahr`. Das Tor ist die
 * Datenlage und nicht die Zahl der Anlage EÜR: Ein Beleg auf Ziel zählt hier mit, in `figures.arbeitszimmer` erst mit der
 * Zahlung (§ 11 EStG). Ohne diese Abfrage bliebe der Abruf an der Anlage EÜR aus.
 */
export async function arbeitszimmerAufstellungVorhanden(year: number, q: Db | Tx = db): Promise<boolean> {
  const [{ kosten, ohneZahlung }, pauschale] = await Promise.all([kostenzeilen(year, q), pauschaleImJahr(year, q)]);
  return aufwendungenVorhanden(kosten, ohneZahlung, pauschale);
}

export interface ArbeitszimmerAufstellungDatei {
  pdf: Uint8Array;
  filename: string;
}

/** Die Aufstellung als PDF/A-3b; `stand` ist das Datum der Fußzeile und des Zeitstempels. PDF und Dateiname nennen den heutigen Betrieb (#2535) */
export async function arbeitszimmerAufstellungDatei(year: number, stand: string, q: Db | Tx = db): Promise<ArbeitszimmerAufstellungDatei | null> {
  const aufstellung = await arbeitszimmerAufstellungJahr(year, q);
  if (!aufstellung) return null;
  const firma = await loadCompany(q);
  const ansprechpartner = {
    name: firma.name,
    strasse: firma.strasse ?? "",
    plz: firma.plz ?? "",
    ort: firma.ort ?? "",
  };
  return {
    pdf: buildArbeitszimmerAufstellungPdf(aufstellung, ansprechpartner, stand),
    filename: companyFilename(`Jahresaufstellung-Arbeitszimmer-${year}`, firma.name, "pdf"),
  };
}
