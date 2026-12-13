import { leistungsdatum, type Leistungsangabe } from "./leistungsdatum.ts";

/*
 * Kleinunternehmer (§ 19 UStG) an einem Tag, aus den Änderungen im Protokoll der Firmendaten. Als Daten, damit Server
 * und Formulare denselben Stand lesen: Der Server prüft eine Bareinnahme gegen den Stand am Ende ihres Monats
 * (kleinunternehmerForMonth), das Formular bietet dafür die passende Steuerbehandlung an (#276).
 *
 * Ein Wechsel zählt ab dem Tag der Umstellung, es sei denn, er nennt den Tag, ab dem er gilt („Regelbesteuerung ab“,
 * #2772). Ein solcher Eintrag sagt zugleich, dass bis zum Vortag der andere Stand galt.
 */

export interface KleinunternehmerAenderung {
  /** JJJJ-MM-TT, deutsche Zeit: Tag der Umstellung oder, mit `ab`, der angegebene Tag */
  date: string;
  value: boolean;
  /** Der Tag ist angegeben, nicht der Zeitpunkt der Umstellung: bis zum Vortag galt `!value` */
  ab?: boolean;
}

export interface KleinunternehmerStand {
  /** Änderungen in der Reihenfolge des Protokolls */
  aenderungen: KleinunternehmerAenderung[];
  /** Stand der Firmendaten heute; gilt, wenn das Protokoll nichts enthält */
  aktuell: boolean;
}

/** Ein Abschnitt gleichen Stands ab `von` (null: ohne Anfang) bis zum Beginn des nächsten */
export interface KleinunternehmerAbschnitt {
  von: string | null;
  value: boolean;
}

function vortag(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

function standIn(abschnitte: readonly KleinunternehmerAbschnitt[], date: string): KleinunternehmerAbschnitt {
  return abschnitte.findLast((a) => a.von === null || a.von <= date) ?? abschnitte[0]!;
}

/** Ab `von` gilt `value`; was vorher galt, bleibt */
function ab(abschnitte: readonly KleinunternehmerAbschnitt[], von: string | null, value: boolean): KleinunternehmerAbschnitt[] {
  const davor = von === null ? [] : abschnitte.filter((a) => a.von === null || a.von < von);
  return [...davor, { von, value }].filter((a, i, alle) => i === 0 || a.value !== alle[i - 1]!.value);
}

/**
 * Der Stand als Abschnitte. Jede Änderung gilt ab ihrem Tag; vor der ersten gilt ihr Wert (Anlegen der Firmendaten),
 * bei einer mit angegebenem Tag der andere. Eine mit angegebenem Tag setzt außerdem den Abschnitt, der vor ihr mit
 * demselben Stand begann, auf den anderen: So verschiebt eine Berichtigung den Wechsel nach vorn wie nach hinten.
 */
export function kleinunternehmerVerlauf(stand: KleinunternehmerStand): KleinunternehmerAbschnitt[] {
  const abschnitte = stand.aenderungen.reduce<KleinunternehmerAbschnitt[]>(mitAenderung, []);
  return abschnitte.length > 0 ? abschnitte : [{ von: null, value: stand.aktuell }];
}

/** Die Abschnitte nach einer weiteren Änderung aus dem Protokoll */
function mitAenderung(abschnitte: KleinunternehmerAbschnitt[], { date, value, ab: angegeben }: KleinunternehmerAenderung): KleinunternehmerAbschnitt[] {
  if (abschnitte.length === 0) return angegeben ? ab([{ von: null, value: !value }], date, value) : [{ von: null, value }];
  const vorher = angegeben ? standIn(abschnitte, vortag(date)) : undefined;
  const berichtigt = vorher && vorher.value === value ? ab(abschnitte, vorher.von, !value) : abschnitte;
  return ab(berichtigt, date, value);
}

/** Status am Ende des Tages */
export function kleinunternehmerAm(stand: KleinunternehmerStand, date: string): boolean {
  return standIn(kleinunternehmerVerlauf(stand), date).value;
}

/**
 * Fällt eine Leistung vom `leistungstag` unter § 19 UStG (#2014)? Ja, wenn die Firma an dem Tag Kleinunternehmer war und es
 * bis zum Ende dieses Kalenderjahres blieb: Umsätze vor dem Übergang zur Regelbesteuerung bleiben nach § 19 (Abschn. 19.7
 * Abs. 1 Satz 1 UStAE), aber nur bei einem Wechsel zum Jahresbeginn. Mitten im Jahr unterliegt auch ein vorher
 * ausgeführter, danach vereinnahmter Umsatz der Regelbesteuerung (Abschn. 19.7 Abs. 1 Satz 2 und 3 UStAE); das bildet Haben nicht
 * ab, § 19 bleibt dann gesperrt (Entscheidung in #2851).
 */
export function kleinunternehmerFuerLeistungstag(stand: KleinunternehmerStand, leistungstag: string): boolean {
  const abschnitte = kleinunternehmerVerlauf(stand);
  const abschnitt = standIn(abschnitte, leistungstag);
  const danach = abschnitte[abschnitte.indexOf(abschnitt) + 1];
  return abschnitt.value && (!danach?.von || danach.von > `${leistungstag.slice(0, 4)}-12-31`);
}

/** `kleinunternehmerFuerLeistungstag` für den Tag, an dem die Leistung einer Rechnung ausgeführt wurde (`leistungsdatum`) */
export function kleinunternehmerBeiLeistung(stand: KleinunternehmerStand, leistung: Leistungsangabe): boolean {
  return kleinunternehmerFuerLeistungstag(stand, leistungsdatum(leistung));
}

/**
 * Für die Formulare: Ist die Firma heute regelbesteuert, ob die Leistung noch unter § 19 fällt; ist sie es heute
 * noch oder fehlt jedes Datum, undefined. Das Ergebnis geht als `kleinunternehmerAmLeistungstag` an outgoingTaxIssues (#2014).
 */
export function kleinunternehmerNachWechsel(stand: KleinunternehmerStand, leistung: Leistungsangabe): boolean | undefined {
  if (stand.aktuell || !leistungsdatum(leistung)) return undefined;
  return kleinunternehmerBeiLeistung(stand, leistung);
}

/** Status am Ende des Monats, in dem `date` liegt, wie die Voranmeldung ihn liest */
export function kleinunternehmerImMonat(stand: KleinunternehmerStand, date: string): boolean {
  const monatsende = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return kleinunternehmerAm(stand, monatsende);
}

/**
 * Beginn des letzten Abschnitts als Kleinunternehmer; null, wenn es keinen gibt oder er ohne Anfang ist. Ein Tag für
 * „Regelbesteuerung ab“ davor beträfe einen früheren Wechsel, nicht den letzten, und wird abgelehnt.
 */
export function letztesEinschalten(stand: KleinunternehmerStand): string | null {
  return kleinunternehmerVerlauf(stand).findLast((a) => a.value)?.von ?? null;
}

/**
 * Die Tage, an denen `neu` einen anderen Stand ergibt als `alt`, zusammenhängend; `von` null ohne Anfang, `bis` null ohne
 * Ende (beide einschließlich). Für die Sperre beim Ändern von „Regelbesteuerung ab“: In diesen Tagen darf nichts
 * festgehalten sein.
 */
export function abweichendeZeitraeume(alt: KleinunternehmerStand, neu: KleinunternehmerStand): { von: string | null; bis: string | null }[] {
  const a = kleinunternehmerVerlauf(alt);
  const n = kleinunternehmerVerlauf(neu);
  const grenzen = [...new Set([...a, ...n].map((x) => x.von).filter((von): von is string => von !== null))].sort();
  const starts: (string | null)[] = [null, ...grenzen];
  const zeitraeume: { von: string | null; bis: string | null }[] = [];
  starts.forEach((von, i) => {
    const next = starts[i + 1];
    const tag = von ?? (next ? vortag(next) : "0001-01-01");
    if (standIn(a, tag).value === standIn(n, tag).value) return;
    const bis = next ? vortag(next) : null;
    const letzter = zeitraeume.at(-1);
    if (letzter && letzter.bis !== null && von !== null && vortag(von) === letzter.bis) letzter.bis = bis;
    else zeitraeume.push({ von, bis });
  });
  return zeitraeume;
}

/**
 * „Regelbesteuerung ab“ nach dem Speichern der Firmendaten oder der Einrichtung. Als Kleinunternehmer keiner (CHECK
 * company_regelbesteuerung_ab). Ohne Angabe beim Ausschalten keiner, dann gilt der Tag der Umstellung wie bisher; ohne
 * Angabe sonst bleibt der bisherige. Ein angegebener Tag lässt sich verschieben, nicht wieder entfernen: Ohne ihn zählte
 * der Wechsel ab dem Tag der Umstellung, und die Zeit dazwischen bekäme still einen anderen Stand.
 */
export function regelbesteuerungAbNach(
  bisher: { kleinunternehmer: boolean; regelbesteuerungAb: string | null },
  next: { kleinunternehmer: boolean; regelbesteuerungAb?: string | null },
): string | null {
  if (next.kleinunternehmer) return null;
  if (next.regelbesteuerungAb) return next.regelbesteuerungAb;
  return bisher.kleinunternehmer ? null : bisher.regelbesteuerungAb;
}
