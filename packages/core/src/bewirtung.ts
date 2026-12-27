import { belegAnteile } from "./beleg-anteile.ts";
import { formatDecimal, formatEuro, taxOf, type BasisPoints, type Cents, type Prozent } from "./money.ts";

/*
 * Angaben zu einer Bewirtung von Geschäftspartnern (#4055). § 4 Abs. 5 Satz 1 Nr. 2 EStG verlangt Ort, Tag, Teilnehmer,
 * Anlass und Höhe der Aufwendungen, bei einer Gaststätte genügen Anlass und Teilnehmer neben der Rechnung. Wie der
 * Nachweis elektronisch geht, sagt das BMF-Schreiben vom 19.11.2025 (BStBl I S. 1938):
 * https://lsth.bundesfinanzministerium.de/esth/2025/B-Anhaenge/Anhang-16/II/anhang-16-II.html
 *
 * Fehlt etwas, warnt Haben und sperrt nicht. Ob der Nachweis genügt, entscheidet das Finanzamt, nicht Haben.
 */

/** Kategorie „Bewirtung von Geschäftspartnern (70 % abziehbar)“ */
const BEWIRTUNG = "bewirtung";

/** Beschreibung der Position, die das Feld „Trinkgeld“ anlegt; daran erkennt Haben sie wieder (istTrinkgeld) */
export const TRINKGELD = "Trinkgeld";

interface Bewirtungsposition {
  category: string | null;
  taxRate: BasisPoints;
  net: Cents;
  tax: Cents;
  description: string;
  /** Nur bei Fremdwährung: Netto laut Beleg */
  originalNet?: Cents | null;
}

export const hatBewirtung = (positionen: readonly { category: string | null }[]): boolean => positionen.some((p) => p.category === BEWIRTUNG);

/**
 * Trinkgeld ist eine gewöhnliche Position der Bewirtung zu 0 %, kein zweiter Betrag daneben (#1975): Es zählt zur Bewirtung
 * (R 4.10 Abs. 5 Satz 4 EStR) und trägt keine Vorsteuer, weil Trinkgeld an das Personal kein Entgelt ist (Abschn. 10.1
 * Abs. 5 UStAE)
 */
export const istTrinkgeld = (p: Pick<Bewirtungsposition, "category" | "taxRate" | "description">): boolean =>
  p.category === BEWIRTUNG && p.taxRate === 0 && /^trinkgeld\b/i.test(p.description.trim());

/** Höhe der Bewirtung in der Währung des Belegs, darin das Trinkgeld */
export interface Bewirtungsbetraege {
  gross: Cents;
  tip: Cents;
  currency: string;
}

/** „90,00 €, davon 6,00 € Trinkgeld“ */
export function bewirtungshoeheText({ gross, tip, currency }: Bewirtungsbetraege): string {
  const zeige = (cents: Cents) => (currency === "EUR" ? formatEuro(cents) : `${formatDecimal(cents)}\u00a0${currency}`);
  return tip === 0 ? zeige(gross) : `${zeige(gross)}, davon ${zeige(tip)} Trinkgeld`;
}

/** Was der Beleg neben den Positionen zur Höhe sagt */
export interface BelegDerBewirtung {
  currency: string;
  /** § 13b oder Erwerb: Gezahlt wird netto, die selbst berechnete Steuer gehört nicht zur Höhe (wie restLautBeleg) */
  reverseCharge: string | null;
  /** Nur an Belegen aus der Zeit vor den Positionen (#1975); heute ist „davon privat“ eine Entnahme, und Speichern setzt ihn auf 0 */
  privateShare: Prozent;
  /** Beträge je Satz; gebraucht nur bei Fremdwährung */
  amounts: readonly { taxRate: BasisPoints; originalNet?: Cents | null; originalTax?: Cents | null }[];
}

/**
 * Netto und Steuer eines Satzes in Fremdwährung. Die Steuer steht nur je Satz am Beleg: Gehört der ganze Satz zur
 * Bewirtung, ist sie auf den Cent die laut Beleg, sonst der Anteil. Ein gebuchter Beleg aus der Zeit vor den Positionen
 * (#1975) hat das Netto laut Beleg nur in den Beträgen, dafür gilt seine Kategorie für den ganzen Satz
 */
function lautBeleg(positionen: readonly Bewirtungsposition[], taxRate: BasisPoints, amounts: BelegDerBewirtung["amounts"]) {
  const satz = amounts.find((a) => a.taxRate === taxRate);
  const jePosition = positionen.filter((p) => p.taxRate === taxRate).map((p) => p.originalNet ?? null);
  const net = jePosition.includes(null) ? (satz?.originalNet ?? 0) : jePosition.reduce<Cents>((summe, n) => summe + (n ?? 0), 0);
  return { net, tax: satz?.originalNet ? Math.round(((satz.originalTax ?? 0) * net) / satz.originalNet) : taxOf(net, taxRate) };
}

/**
 * Höhe und Trinkgeld aus den Positionen. Bei Fremdwährung laut Beleg: In Euro änderte sie der Kurs, der erst nach dem
 * Bestätigen kommen kann, und die Bestätigung gälte nicht mehr
 */
export function bewirtungsbetraege(positionen: readonly Bewirtungsposition[], beleg: BelegDerBewirtung): Bewirtungsbetraege {
  const { currency, reverseCharge, privateShare, amounts } = beleg;
  // Netto und Steuer je für sich gerundet wie in der Buchung (documentPosting), sonst wiche die Höhe um einen Cent ab
  const betrieblich = (cents: Cents): Cents => belegAnteile(cents, privateShare).business;
  const summe = (liste: readonly Bewirtungsposition[]): Cents => {
    const saetze = [...new Set(liste.map((p) => p.taxRate))];
    const betraege = currency === "EUR" ? liste : saetze.map((satz) => lautBeleg(liste, satz, amounts));
    return betraege.reduce((s, b) => s + betrieblich(b.net) + (reverseCharge ? 0 : betrieblich(b.tax)), 0);
  };
  const bewirtung = positionen.filter((p) => p.category === BEWIRTUNG);
  return { gross: summe(bewirtung), tip: summe(bewirtung.filter(istTrinkgeld)), currency };
}

/**
 * Rest zum Gesamt laut Beleg (restLautBeleg) mit Trinkgeld: Steht es nicht auf der Rechnung, liegen die Positionen genau
 * um das Trinkgeld über dem Gesamt laut Beleg, und nichts ist falsch verteilt. Jede andere Abweichung bleibt, auch ein
 * Trinkgeld ohne Bewirtung daneben oder mit anderem Vorzeichen: Es verdeckte sonst einen Betrag, der fehlt.
 * `uebrige` ist die Bewirtung ohne Trinkgeld
 */
export const restNachTrinkgeld = (rest: Cents | null, tip: Cents, uebrige: Cents): Cents | null =>
  rest !== null && rest === -tip && Math.sign(tip) === Math.sign(uebrige) ? 0 : rest;

/** Was der Mensch angibt; die Höhe folgt aus den Positionen */
export interface Bewirtungsangaben {
  /** Anlass der Bewirtung */
  occasion: string;
  /** Alle Teilnehmer, auch wer bewirtet hat */
  participants: string[];
  place: string;
  /** Tag als YYYY-MM-DD */
  day: string | null;
}

/** Eine gespeicherte Fassung: die Angaben mit den Beträgen, die dabei galten */
export interface Bewirtungsfassung extends Bewirtungsangaben, Bewirtungsbetraege {
  confirmed: boolean;
}

/** Bewirtet wird jemand anderes: Neben der bewirtenden Person gehört mindestens ein Gast in die Liste */
const MINDESTENS_TEILNEHMER = 2;

const eingetragene = (a: Bewirtungsangaben) => a.participants.filter((name) => name.trim() !== "").length;

interface Pflichtangabe {
  feld: keyof Bewirtungsangaben;
  name: string;
  mitArtikel: string;
  mehrzahl?: true;
  fehlt: (a: Bewirtungsangaben) => boolean;
}

const PFLICHT: Pflichtangabe[] = [
  { feld: "occasion", name: "Anlass", mitArtikel: "der Anlass", fehlt: (a) => a.occasion.trim() === "" },
  { feld: "participants", name: "Teilnehmer", mitArtikel: "die Teilnehmer", mehrzahl: true, fehlt: (a) => eingetragene(a) === 0 },
  // Der eigene Name ist vorbelegt: Dann fehlen nicht „die Teilnehmer“
  {
    ...{ feld: "participants", name: "mindestens ein Gast", mitArtikel: "mindestens ein Gast" },
    fehlt: (a) => eingetragene(a) > 0 && eingetragene(a) < MINDESTENS_TEILNEHMER,
  },
  { feld: "place", name: "Ort", mitArtikel: "der Ort", fehlt: (a) => a.place.trim() === "" },
  { feld: "day", name: "Tag", mitArtikel: "der Tag", fehlt: (a) => !a.day },
];

const KEINE_ANGABEN: Bewirtungsangaben = { occasion: "", participants: [], place: "", day: null };

const fehlend = (angaben: Bewirtungsangaben | null) => PFLICHT.filter((p) => p.fehlt(angaben ?? KEINE_ANGABEN));

/** Welche Angaben nach § 4 Abs. 5 Satz 1 Nr. 2 EStG noch fehlen */
export const fehlendeBewirtungsangaben = (angaben: Bewirtungsangaben | null): (keyof Bewirtungsangaben)[] => fehlend(angaben).map((p) => p.feld);

export const gleicheBewirtungsangaben = (a: Bewirtungsangaben, b: Bewirtungsangaben): boolean =>
  a.occasion === b.occasion && a.place === b.place && a.day === b.day && a.participants.join("\n") === b.participants.join("\n");

export type Bewirtungsstand = "fehlt" | "unbestaetigt" | "geaendert" | "bestaetigt";

/**
 * Wo die Angaben stehen; `fassungen` beginnt mit der jüngsten. Bestätigt ist nur der Stand, den jemand gesehen hat: Ändern
 * sich danach Angaben oder Beträge, ist neu zu bestätigen
 */
export function bewirtungsstand(fassungen: readonly Bewirtungsfassung[], betraege: Bewirtungsbetraege): Bewirtungsstand {
  const [jetzt] = fassungen;
  if (!jetzt) return "fehlt";
  if (!fassungen.some((f) => f.confirmed)) return "unbestaetigt";
  const gleicheHoehe = jetzt.gross === betraege.gross && jetzt.tip === betraege.tip && jetzt.currency === betraege.currency;
  return jetzt.confirmed && gleicheHoehe ? "bestaetigt" : "geaendert";
}

/** Hinweis vor dem Buchen, ohne Namen: Er steht auch in Antworten der REST-API; null, wenn alles bestätigt ist */
export function bewirtungHinweis(fassungen: readonly Bewirtungsfassung[], betraege: Bewirtungsbetraege): string | null {
  const fehlt = fehlend(fassungen[0] ?? null);
  if (fehlt.length === 1) return `Zur Bewirtung ${fehlt[0]!.mehrzahl ? "fehlen" : "fehlt"} noch ${fehlt[0]!.mitArtikel}.`;
  if (fehlt.length > 1) {
    const namen = fehlt.map((p) => p.name);
    return `Zur Bewirtung fehlen noch ${namen.slice(0, -1).join(", ")} und ${namen.at(-1)}.`;
  }
  const stand = bewirtungsstand(fassungen, betraege);
  if (stand === "bestaetigt") return null;
  return stand === "geaendert" ? "Die Angaben zur Bewirtung haben sich seit der Bestätigung geändert." : "Die Angaben zur Bewirtung sind noch nicht bestätigt.";
}
