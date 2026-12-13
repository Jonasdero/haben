import {
  taxOf,
  toWholeEuros,
  type Cents,
  filingPeriodsOfYear,
  isQuarter,
  monthsOfPeriod,
  periodKey,
  type JournalKennzahl,
  type VatFrequencySetting,
} from "@haben/core";
import { ustErklaerungLeer, ustErklaerungResult, type UstErklaerungFigures } from "@haben/elster";
import { computeVatFigures, loadFrequencies, type VatFigures } from "../umsatzsteuer/index.ts";
import { fehlendeMonate } from "./fehlende-voranmeldungen.ts";
import { kz43Nr2bis7 } from "./kz43.ts";
import { kz48Einordnen, type Kz48Gesperrt } from "./kz48.ts";
import type { Issue, IssueOptions } from "./typen.ts";
import { vorauszahlungssoll, zuletztGesendet } from "./vorauszahlungen.ts";

export interface UstYear {
  figures: UstErklaerungFigures;
  steuer: Cents;
  abschluss: Cents;
  /**
   * Steuerfreie Umsätze ohne Vorsteuerabzug (Kz 48), die Haben keiner Zeile der Erklärung zuordnen kann: keine
   * lesbare Nummer in § 4 UStG oder die Hilfsumsatz-Frage der Nr. 8 a bis h, 9 a und 10 (Zeile 49). Solange
   * welche da sind, sperrt die Erklärung.
   */
  kz48Gesperrt: Kz48Gesperrt[];
  /** Monate ohne gesendete Voranmeldung (Monat oder Quartal), ohne die befreiten */
  missingMonths: number[];
  /** Letzter Voranmeldungszeitraum des Jahres nach der Einstellung: „2025-Q4“ bzw. „2025-12“, null ohne Voranmeldung */
  lastFilingPeriod: string | null;
}

/**
 * Letzter Voranmeldungszeitraum eines Jahres nach der Einstellung. Der Hinweis zu fehlenden Voranmeldungen verlinkt
 * damit einen Zeitraum des betroffenen Jahres statt des laufenden (#869).
 */
export function lastFilingPeriodKey(settings: readonly VatFrequencySetting[], year: number): string | null {
  const last = filingPeriodsOfYear(settings, year).at(-1);
  return last ? periodKey(last) : null;
}

/**
 * Kz 650 (E3106101) in Cent: die Summe der Kz 50 der Voranmeldungszeiträume des Jahres (#1809), je Zeitraum nie negativ.
 * Anders als die übrigen Kennzahlen lässt sich Kz 50 nicht über Monate summieren: Ein Wiedereingang hebt einen
 * Forderungsausfall nur im selben Zeitraum auf (vat-journal.ts), bei vierteljährlicher Abgabe also auch einen aus einem
 * anderen Monat des Quartals. Monate ohne Voranmeldung (befreit) zählen je Monat.
 */
async function kz50DerVoranmeldungen(year: number, months: readonly VatFigures[], frequencies: readonly VatFrequencySetting[]) {
  const quartale = filingPeriodsOfYear(frequencies, year).filter(isQuarter);
  const imQuartal = new Set(quartale.flatMap((q) => monthsOfPeriod(q).map((m) => m.month)));
  const monatlich = months.filter((_, i) => !imQuartal.has(i + 1)).map((m) => m.kz50);
  const vierteljaehrlich = (await Promise.all(quartale.map((q) => computeVatFigures(q)))).map((q) => q.kz50);
  return [...monatlich, ...vierteljaehrlich].reduce((s, kz50) => s + Math.max(0, kz50), 0);
}

/** Zahlen der Umsatzsteuererklärung: Summe der zwölf Monate aus den Buchungen, Vorauszahlungen aus den gesendeten Voranmeldungen */
export async function ustYear(year: number): Promise<UstYear> {
  const months = await Promise.all(Array.from({ length: 12 }, (_, i) => computeVatFigures({ year, month: i + 1 })));
  const total = (key: JournalKennzahl) => months.reduce((s, m) => s + m[key], 0);
  // Wie in der Voranmeldung: Bemessungsgrundlage in vollen Euro, Steuer daraus
  const base19 = toWholeEuros(total("kz81"));
  const base7 = toWholeEuros(total("kz86"));
  const base89 = toWholeEuros(total("kz89"));
  const base93 = toWholeEuros(total("kz93"));

  // Steuerfreie Umsätze ohne Vorsteuerabzug (Kz 48) aus den Befreiungsgründen aller Monatsquellen
  const kz48 = kz48Einordnen(months, year);
  const nr2bis7 = kz43Nr2bis7(months);

  // Je Monat zählt die zuletzt gesendete Anmeldung (bei Berichtigungen die berichtigte)
  const latest = await zuletztGesendet(year);
  // Ein gesendetes Quartal deckt seine drei Monate; befreite Monate fehlen nicht
  const covered = new Set([...latest.keys()].flatMap((month) => monthsOfPeriod({ year, month }).map((m) => m.month)));
  const frequencies = await loadFrequencies();

  const figures: UstErklaerungFigures = {
    base19,
    tax19: taxOf(base19, 1900),
    base7,
    tax7: taxOf(base7, 700),
    vorsteuer: total("kz66"),
    vorauszahlungen: await vorauszahlungssoll(year, latest),
    // Auch hier Bemessungsgrundlagen in vollen Euro; die Steuerbeträge bleiben centgenau
    kz21: toWholeEuros(total("kz21")),
    kz45: toWholeEuros(total("kz45")),
    kz60: toWholeEuros(total("kz60")),
    // Kz 650 (E3106101): die Kz 50 der Voranmeldungen aus denselben Journalzeilen, in Kz 81/86 schon enthalten
    kz50: toWholeEuros(await kz50DerVoranmeldungen(year, months, frequencies)),
    kz41: toWholeEuros(total("kz41")),
    kz43: toWholeEuros(total("kz43")),
    kz43Nr2bis7: toWholeEuros(nr2bis7.betrag),
    kz43Nr2bis7Vorschrift: nr2bis7.vorschrift,
    kz89: base89,
    // Erwerbsteuer wie Kz 81 aus der vollen Bemessungsgrundlage, nicht als Summe der Belegsteuern
    tax89: taxOf(base89, 1900),
    kz93: base93,
    tax93: taxOf(base93, 700),
    kz46: toWholeEuros(total("kz46")),
    kz47: total("kz47"),
    kz84: toWholeEuros(total("kz84")),
    kz85: total("kz85"),
    kz61: total("kz61"),
    kz62: total("kz62"),
    kz67: total("kz67"),
    // Auch hier je Zeile die Jahressumme in vollen Euro
    kz48Zeile46: toWholeEuros(kz48.zeile46),
    kz48Zeile47: toWholeEuros(kz48.zeile47),
    kz48Zeile47Nummern: kz48.nummern,
  };
  return {
    figures,
    ...ustErklaerungResult(figures),
    kz48Gesperrt: kz48.gesperrt,
    missingMonths: fehlendeMonate(frequencies, year, covered),
    lastFilingPeriod: lastFilingPeriodKey(frequencies, year),
  };
}

/** `kleinunternehmer`: Status im Jahr der Erklärung (kleinunternehmerForYear), nicht der heutige */
export function ustIssues(kleinunternehmer: boolean, data: UstYear, year: number, { vermerkt = false }: IssueOptions = {}): Issue[] {
  const issues: Issue[] = [];
  if (kleinunternehmer) {
    issues.push({
      tone: "fehler",
      text:
        year >= 2024
          ? "Als Kleinunternehmer gibst du ab 2024 keine Umsatzsteuererklärung mehr ab, außer das Finanzamt fordert dazu auf."
          : `Für ${year} gibst du auch als Kleinunternehmer noch eine Umsatzsteuererklärung ab (erst ab 2024 nicht mehr). Die Angaben für Kleinunternehmer kann Haben nicht übermitteln; gib sie im ELSTER-Portal ab.`,
    });
  }
  // Steuerfreie Umsätze ohne Vorsteuerabzug, die Haben keiner Zeile zuordnen kann, sperren die Übermittlung
  const eintrag = (e: Kz48Gesperrt) => (e.text ? `${e.quelle} („${e.text}“)` : e.quelle);
  const ohneNummer = data.kz48Gesperrt.filter((e) => e.grund === "nummer");
  if (ohneNummer.length > 0) {
    issues.push({
      tone: "fehler",
      text: `Steuerfreie Umsätze ohne Vorsteuerabzug ohne lesbare Nummer in § 4 UStG: ${ohneNummer.map(eintrag).join(", ")}. Gib bei künftigen Rechnungen den Befreiungsgrund mit der Nummer an, z. B. „Steuerfrei nach § 4 Nr. 21 UStG“; dieses Jahr gibst du im ELSTER-Portal ab.`,
    });
  }
  const hilfsumsaetze = data.kz48Gesperrt.filter((e) => e.grund === "hilfsumsatz");
  if (hilfsumsaetze.length > 0) {
    issues.push({
      tone: "fehler",
      text: `Steuerfreie Umsätze nach § 4 Nr. 8 a bis h, 9 a oder 10 UStG (${hilfsumsaetze.map(eintrag).join(", ")}): Ob sie zum Gesamtumsatz gehören (Hilfsumsatz, UStAE 19.3 Abs. 2), kann Haben nicht entscheiden; dieses Jahr gibst du im ELSTER-Portal ab.`,
    });
  }
  // Mit Vermerk hat das Finanzamt die Erklärung längst; Habens leere Daten sagen dazu nichts mehr
  if (!vermerkt && ustErklaerungLeer(data.figures) && data.kz48Gesperrt.length === 0) {
    issues.push({ tone: "fehler", text: "Keine Umsätze und keine Vorsteuer: eine Nullerklärung geht über das ELSTER-Portal." });
  }
  if (data.missingMonths.length > 0 && !kleinunternehmer && !vermerkt) {
    issues.push({
      tone: "hinweis",
      text: `${data.missingMonths.length === 12 ? "Für keinen Monat gibt es" : `Für ${data.missingMonths.length} Monat${data.missingMonths.length === 1 ? "" : "e"} fehlt`} eine in Haben gesendete Voranmeldung. Als Vorauszahlungssoll zählen nur diese; Voranmeldungen aus einem anderen Programm fehlen darin.`,
      link: "/umsatzsteuer",
      ...(data.lastFilingPeriod ? { zeitraum: data.lastFilingPeriod } : {}),
    });
  }
  return issues;
}
