import { csvDecimal, type UstvaFigures } from "@haben/core";
import { ustvaKennzahlen } from "@haben/elster";

/*
 * Ausfüllliste für die Umsatzsteuer-Voranmeldung in Mein ELSTER (#124): die Kennzahlen in der Reihenfolge des
 * Formulars, mit Bezeichnung und dem Wert so, wie man ihn eintippt. Maßgeblich ist die Kennzahl; Abschnitte und
 * Bezeichnungen folgen dem amtlichen Vordruck und können in Mein ELSTER leicht anders lauten.
 */

type Feld = keyof Omit<UstvaFigures, "tax81" | "tax86" | "tax89" | "tax93" | "kz83">;

const FELDER: { kz: Feld; abschnitt: string; bezeichnung: string; volleEuro: boolean }[] = [
  {
    kz: "kz81",
    abschnitt: "Lieferungen und sonstige Leistungen",
    bezeichnung: "Steuerpflichtige Umsätze zum Steuersatz von 19 Prozent, Bemessungsgrundlage",
    volleEuro: true,
  },
  {
    kz: "kz86",
    abschnitt: "Lieferungen und sonstige Leistungen",
    bezeichnung: "Steuerpflichtige Umsätze zum Steuersatz von 7 Prozent, Bemessungsgrundlage",
    volleEuro: true,
  },
  {
    kz: "kz41",
    abschnitt: "Steuerfreie Lieferungen und sonstige Leistungen",
    bezeichnung: "Innergemeinschaftliche Lieferungen (§ 4 Nr. 1 Buchst. b UStG) an Abnehmer mit USt-IdNr.",
    volleEuro: true,
  },
  {
    kz: "kz43",
    abschnitt: "Steuerfreie Lieferungen und sonstige Leistungen",
    bezeichnung: "Weitere steuerfreie Umsätze mit Vorsteuerabzug (z. B. Ausfuhr, § 4 Nr. 2 bis 7)",
    volleEuro: true,
  },
  {
    kz: "kz48",
    abschnitt: "Steuerfreie Lieferungen und sonstige Leistungen",
    bezeichnung: "Steuerfreie Umsätze ohne Vorsteuerabzug (§ 4 Nr. 8 bis 29 oder § 19 Abs. 1 UStG)",
    volleEuro: true,
  },
  {
    kz: "kz89",
    abschnitt: "Innergemeinschaftliche Erwerbe",
    bezeichnung: "Steuerpflichtige innergemeinschaftliche Erwerbe zum Steuersatz von 19 Prozent, Bemessungsgrundlage",
    volleEuro: true,
  },
  {
    kz: "kz93",
    abschnitt: "Innergemeinschaftliche Erwerbe",
    bezeichnung: "Steuerpflichtige innergemeinschaftliche Erwerbe zum Steuersatz von 7 Prozent, Bemessungsgrundlage",
    volleEuro: true,
  },
  {
    kz: "kz46",
    abschnitt: "Leistungsempfänger als Steuerschuldner (§ 13b UStG)",
    bezeichnung: "Sonstige Leistungen eines im übrigen Gemeinschaftsgebiet ansässigen Unternehmers (§ 13b Abs. 1 UStG), Bemessungsgrundlage",
    volleEuro: true,
  },
  { kz: "kz47", abschnitt: "Leistungsempfänger als Steuerschuldner (§ 13b UStG)", bezeichnung: "Steuer zu Kz 46", volleEuro: false },
  {
    kz: "kz84",
    abschnitt: "Leistungsempfänger als Steuerschuldner (§ 13b UStG)",
    bezeichnung: "Andere Leistungen (§ 13b Abs. 2 UStG), Bemessungsgrundlage",
    volleEuro: true,
  },
  { kz: "kz85", abschnitt: "Leistungsempfänger als Steuerschuldner (§ 13b UStG)", bezeichnung: "Steuer zu Kz 84", volleEuro: false },
  {
    kz: "kz21",
    abschnitt: "Ergänzende Angaben zu Umsätzen",
    bezeichnung: "Nicht steuerbare sonstige Leistungen an Unternehmer im übrigen Gemeinschaftsgebiet (§ 18b Satz 1 Nr. 2 UStG)",
    volleEuro: true,
  },
  {
    kz: "kz60",
    abschnitt: "Ergänzende Angaben zu Umsätzen",
    bezeichnung: "Steuerpflichtige Umsätze, für die der Leistungsempfänger die Steuer nach § 13b Abs. 5 UStG schuldet",
    volleEuro: true,
  },
  { kz: "kz45", abschnitt: "Ergänzende Angaben zu Umsätzen", bezeichnung: "Übrige nicht steuerbare Umsätze (Leistungsort nicht im Inland)", volleEuro: true },
  {
    kz: "kz50",
    abschnitt: "Ergänzende Angaben zu Umsätzen",
    bezeichnung: "Minderung der Bemessungsgrundlage nach § 17 Abs. 1 Satz 1 i. V. m. Abs. 2 Nr. 1 Satz 1 UStG (in Kz 81 und 86 enthalten)",
    volleEuro: true,
  },
  {
    kz: "kz66",
    abschnitt: "Abziehbare Vorsteuerbeträge",
    bezeichnung: "Vorsteuerbeträge aus Rechnungen von anderen Unternehmern (§ 15 Abs. 1 Satz 1 Nr. 1 UStG)",
    volleEuro: false,
  },
  {
    kz: "kz61",
    abschnitt: "Abziehbare Vorsteuerbeträge",
    bezeichnung: "Vorsteuerbeträge aus dem innergemeinschaftlichen Erwerb von Gegenständen (§ 15 Abs. 1 Satz 1 Nr. 3 UStG)",
    volleEuro: false,
  },
  {
    kz: "kz62",
    abschnitt: "Abziehbare Vorsteuerbeträge",
    bezeichnung: "Entstandene Einfuhrumsatzsteuer (§ 15 Abs. 1 Satz 1 Nr. 2 UStG)",
    volleEuro: false,
  },
  {
    kz: "kz67",
    abschnitt: "Abziehbare Vorsteuerbeträge",
    bezeichnung: "Vorsteuerbeträge aus Leistungen im Sinne des § 13b UStG (§ 15 Abs. 1 Satz 1 Nr. 4 UStG)",
    volleEuro: false,
  },
  {
    kz: "kz39",
    abschnitt: "Steuerberechnung",
    // Wortlaut wie im ERiC-Plugin checkUStVA_2026
    bezeichnung:
      "Abzug der festgesetzten Sondervorauszahlung für Dauerfristverlängerung (in der Regel nur in der letzten Voranmeldung des Besteuerungszeitraums)",
    volleEuro: false,
  },
];

/** Eingabe wie in Mein ELSTER: Dezimalkomma, ohne Tausenderpunkt; Bemessungsgrundlagen in vollen Euro */
const eingabe = (cents: number, volleEuro: boolean) => (volleEuro ? String(cents / 100) : csvDecimal(cents));

export function ustvaAusfuellliste(figures: UstvaFigures, berichtigt: boolean) {
  // Dieselben Kennzahlen wie im XML, das ERiC prüft, etwa § 13b nur als Paar (#2456)
  const gemeldet = new Set(ustvaKennzahlen(figures).map((k) => `kz${k.kz}`));
  return {
    felder: [
      ...(berichtigt ? [{ kz: 10, abschnitt: "Allgemeine Angaben", bezeichnung: "Berichtigte Anmeldung", eingabe: "1" }] : []),
      ...FELDER.filter((f) => gemeldet.has(f.kz)).map((f) => ({
        kz: Number(f.kz.slice(2)),
        abschnitt: f.abschnitt,
        bezeichnung: f.bezeichnung,
        eingabe: eingabe(figures[f.kz], f.volleEuro),
      })),
    ],
    /** Rechnet Mein ELSTER selbst; nur vergleichen */
    zumVergleich: [
      ...(figures.kz81 !== 0 ? [{ bezeichnung: "Steuer zu Kz 81", wert: csvDecimal(figures.tax81) }] : []),
      ...(figures.kz86 !== 0 ? [{ bezeichnung: "Steuer zu Kz 86", wert: csvDecimal(figures.tax86) }] : []),
      { bezeichnung: figures.kz83 < 0 ? "Kz 83 Verbleibender Überschuss" : "Kz 83 Verbleibende Umsatzsteuer-Vorauszahlung", wert: csvDecimal(figures.kz83) },
    ],
  };
}
