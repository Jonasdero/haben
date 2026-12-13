import { roundHalfAwayFromZero, type Cents } from "./money.ts";
import { anteil13b, type Steuer13b } from "./steuer13b-anteile.ts";

/*
 * Teilleistungen je Monat bei § 13b Abs. 1 UStG (#2182). Ist eine EU-Leistung über mehrere Monate in monatliche
 * Teilleistungen aufgeteilt (Abo, Wartung, Miete von Software), entsteht die Steuer je Teilleistung mit Ablauf des Monats,
 * in dem sie endet (§ 13b Abs. 4 Satz 1 mit § 13 Abs. 1 Nr. 1 Buchst. a Satz 2 und 3 UStG, UStAE 13.4); wird vorher
 * gezahlt, insoweit mit Ablauf des Monats der Zahlung (§ 13b Abs. 4 Satz 2 UStG).
 *
 * Haben kennt die Preise der einzelnen Teilleistungen nicht und verteilt deshalb gleichmäßig (Entscheidung des
 * Maintainers): je Satz Netto und Steuer durch die Zahl der Teilleistungen, abgeschnitten, der Rest auf die letzte. Hier
 * stehen die Monate, der Plan und was bis zum Ende eines Monats entstanden ist; gebucht wird in der App.
 */

/** Höchstens so viele Teilleistungen; mehr hält die Prüfung am Beleg auf (fünf Jahre in Monaten) */
export const MAX_TEILLEISTUNGEN_13B = 60;

const tage = (jahr: number, monat: number) => new Date(Date.UTC(jahr, monat, 0)).getUTCDate();
const iso = (jahr: number, monat: number, tag: number) => new Date(Date.UTC(jahr, monat - 1, tag)).toISOString().slice(0, 10);

/** Letzter Tag des Monats von `datum` (JJJJ-MM-TT); bis dahin vergleicht § 13b Zahlungen und Teilleistungen */
export const monatsendeVon = (datum: string) => {
  const jahr = Number(datum.slice(0, 4));
  const monat = Number(datum.slice(5, 7));
  return iso(jahr, monat, tage(jahr, monat));
};

/**
 * Letzter Tag des k-ten Monatsabschnitts ab `von`: der Tag vor dem k-ten Monatstag nach `von`; fehlt dieser Tag im Monat
 * (Beginn am 31.), der letzte Tag des Monats (§ 188 Abs. 2 und 3 BGB).
 */
function abschnittsende(von: string, k: number): string {
  const jahr = Number(von.slice(0, 4));
  const monat = Number(von.slice(5, 7)) + k;
  const tag = Number(von.slice(8, 10));
  const ziel = new Date(Date.UTC(jahr, monat - 1, 1));
  const zielJahr = ziel.getUTCFullYear();
  const zielMonat = ziel.getUTCMonth() + 1;
  if (tag > tage(zielJahr, zielMonat)) return iso(zielJahr, zielMonat, tage(zielJahr, zielMonat));
  return iso(zielJahr, zielMonat, tag - 1);
}

/**
 * Enden der Monatsabschnitte bis zum ersten, der `bis` erreicht, höchstens MAX_TEILLEISTUNGEN_13B + 1: Mehr braucht keine
 * Prüfung, eine längere Liste heißt schon „zu viele“.
 */
function abschnittsendenBis(von: string, bis: string): string[] {
  const enden: string[] = [];
  for (let k = 1; ; k += 1) {
    const ende = abschnittsende(von, k);
    enden.push(ende);
    // Vergleich der Schreibweise JJJJ-MM-TT
    if (ende >= bis || k > MAX_TEILLEISTUNGEN_13B) return enden;
  }
}

/**
 * Monatsenden der Teilleistungen von `von` bis `bis`, je Monatsabschnitt eines (auch doppelt, wenn zwei Abschnitte im
 * selben Monat enden): Beispiel 15.01.–14.04. ergibt Februar, März, April, Beginn am Monatsersten wie Kalendermonate.
 * Die Zählung bricht nach MAX_TEILLEISTUNGEN_13B + 1 Abschnitten ab; mehr als die Grenze heißt dann „zu viele“.
 */
export function teilleistungsmonate(von: string, bis: string): string[] {
  return abschnittsendenBis(von, bis).map((ende) => monatsendeVon(ende < bis ? ende : bis));
}

/**
 * Ganze Monatsabschnitte von `von` bis `bis`: null, wenn `bis` das Ende eines Abschnitts ist; sonst die Enden davor
 * (nur ab zwei Abschnitten, sonst null) und danach, für die Meldung. Höchstens MAX_TEILLEISTUNGEN_13B + 1 Abschnitte.
 */
function naechsteAbschnittsenden(von: string, bis: string): { vorher: string | null; nachher: string } | null {
  const enden = abschnittsendenBis(von, bis);
  const nachher = enden.at(-1)!;
  if (nachher === bis) return null;
  return { vorher: enden.length > 2 ? enden.at(-2)! : null, nachher };
}

const deutsch = (datum: string) => `${datum.slice(8, 10)}.${datum.slice(5, 7)}.${datum.slice(0, 4)}`;

/** Enden die Teilleistungen in mehr als einem Monat? Nur dann ändert das Häkchen etwas */
export function mehrereTeilleistungsmonate(von: string | null | undefined, bis: string | null | undefined): boolean {
  if (!von || !bis || von > bis) return false;
  return new Set(teilleistungsmonate(von, bis)).size > 1;
}

/** Ein Tag des Plans: bis hierhin sind `teile` Teilleistungen ausgeführt, kumuliert mit diesen Beträgen */
export interface Teilleistung13b {
  tag: string;
  teile: number;
  kumuliert: Steuer13b;
}

/** Plan der Teilleistungen eines Belegs: Zahl der Teilleistungen und je Tag der Stand, aufsteigend */
export interface Plan13b {
  teile: number;
  eintraege: Teilleistung13b[];
}

/** Teil k von n eines Betrags, kumuliert: k gleiche, abgeschnittene Teile, der letzte nimmt den Rest */
const kumuliertBis = (wert: Cents, k: number, n: number): Cents => (k >= n ? wert : k * Math.trunc(wert / n));

/**
 * Plan der Teilleistungen: je Satz (`saetze`, Netto und Steuer wie auf dem Beleg) gleichmäßig verteilt, der Rest auf die
 * letzte; der abziehbare Teil (Privatanteil und Teilabzug schon abgezogen) kumuliert gerundet nach dem Anteil an der
 * Steuer. Abschnitte, die im selben Monat enden, stehen als ein Eintrag. `fruehestens` (Tag der Belegbuchung): frühere
 * Tage rücken auf ihn, vor der Buchung des Belegs wird nichts freigegeben.
 */
export function teilleistungsplan13b(
  saetze: readonly { base: Cents; tax: Cents }[],
  abziehbar: Cents,
  von: string,
  bis: string,
  fruehestens?: string,
): Plan13b {
  const monate = teilleistungsmonate(von, bis);
  const n = monate.length;
  const steuer = saetze.reduce((s, a) => s + a.tax, 0);
  const eintraege: Teilleistung13b[] = [];
  monate.forEach((ende, i) => {
    const k = i + 1;
    const base = saetze.reduce((s, a) => s + kumuliertBis(a.base, k, n), 0);
    const tax = saetze.reduce((s, a) => s + kumuliertBis(a.tax, k, n), 0);
    const kumuliert = { base, tax, abziehbar: steuer === 0 ? 0 : roundHalfAwayFromZero((abziehbar * tax) / steuer) };
    const tag = fruehestens && fruehestens > ende ? fruehestens : ende;
    const letzter = eintraege.at(-1);
    if (letzter?.tag === tag) eintraege[eintraege.length - 1] = { tag, teile: k, kumuliert };
    else eintraege.push({ tag, teile: k, kumuliert });
  });
  return { teile: n, eintraege };
}

/** Plan ohne Teilleistungen: die ganze Steuer an einem Tag, dem Ablauf des Monats der Leistung (#2181) */
export function einmalplan13b(gesamt: Steuer13b, tag: string): Plan13b {
  return { teile: 1, eintraege: [{ tag, teile: 1, kumuliert: gesamt }] };
}

/**
 * Steuer, die bis zum Tag `bis` entstanden ist (für eine Zahlung das Ende ihres Monats, monatsendeVon): der größere Anteil
 * aus „gezahlt“ (`erledigt` von `gross`, anteil13b) und „ausgeführt“ (die Teilleistungen des Plans bis zu diesem Tag).
 * Je Wert der größere Betrag: Der gezahlte Anteil ist kaufmännisch gerundet, der Plan abgeschnitten. Sonst fiele bei
 * Gleichstand der Brüche (die Hälfte bezahlt, sechs von zwölf Monaten ausgeführt) der Stand um ein paar Cent hinter den
 * Vormonat zurück, und ein Monat ohne Ereignis bekäme negative Kennzahlen.
 */
export function entstanden13b(plan: Plan13b, gesamt: Steuer13b, gross: Cents, erledigt: Cents, bis: string): Steuer13b {
  const ausgefuehrt = plan.eintraege.filter((e) => e.tag <= bis).at(-1);
  const nachPlan = ausgefuehrt?.kumuliert ?? { base: 0, tax: 0, abziehbar: 0 };
  if (gross <= 0) return nachPlan;
  const gezahlt = anteil13b(gesamt, gross, erledigt);
  return { base: Math.max(gezahlt.base, nachPlan.base), tax: Math.max(gezahlt.tax, nachPlan.tax), abziehbar: Math.max(gezahlt.abziehbar, nachPlan.abziehbar) };
}

/**
 * Warum das Häkchen „Teilleistungen je Monat“ an diesem Beleg nicht geht; null = in Ordnung. Für Schema, Prüfung vor dem
 * Buchen und Formular dieselbe Regel: EU-Leistung nach § 13b Abs. 1, Leistungszeitraum mit Teilleistungen in mehr als
 * einem Monat, höchstens MAX_TEILLEISTUNGEN_13B, und nur ganze Monatsabschnitte ab „von“.
 */
export function teilleistungenProblem(angabe: { reverseCharge: string | null; von: string | null | undefined; bis: string | null | undefined }): string | null {
  if (angabe.reverseCharge !== "eu") return "Teilleistungen je Monat gibt es nur bei § 13b mit EU-Leistung";
  if (!angabe.von || !angabe.bis) return "Für Teilleistungen je Monat fehlt der Leistungszeitraum (von und bis)";
  if (!mehrereTeilleistungsmonate(angabe.von, angabe.bis)) return "Teilleistungen je Monat brauchen einen Leistungszeitraum über mehrere Monate";
  if (teilleistungsmonate(angabe.von, angabe.bis).length > MAX_TEILLEISTUNGEN_13B)
    return `Mehr als ${MAX_TEILLEISTUNGEN_13B} Teilleistungen gehen nicht. Erfass einen längeren Zeitraum als einzelne Belege.`;
  // Gleichmäßig verteilt bekäme ein angebrochener letzter Monat einen vollen Teil (Entscheidung des Maintainers)
  const enden = naechsteAbschnittsenden(angabe.von, angabe.bis);
  if (enden) {
    const tage = [enden.vorher, enden.nachher].flatMap((t) => (t ? [`am ${deutsch(t)}`] : [])).join(" oder ");
    return `Teilleistungen je Monat brauchen ganze Monate ab „Leistung von“: „Leistung bis“ ${tage}.`;
  }
  return null;
}
