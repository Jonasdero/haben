/**
 * Steuernummer: Bescheid-Format und bundeseinheitliches 13-stelliges ELSTER-Format (FFFF0BBBUUUUP, in NRW FFFF0BBBBUUUP),
 * formale Prüfung, Prüfziffer und Finanzamt. Die ersten vier Stellen des ELSTER-Formats sind die Bundesfinanzamtsnummer.
 *
 * Quelle: ELSTER, „Prüfung der Steuer- und Steueridentifikationsnummer“ (Stand 16.11.2026), Abschnitte 3 bis 7
 * (https://download.elster.de/download/schnittstellen/Pruefung_der_Steuer_und_Steueridentifikatsnummer.pdf), und
 * BZSt, „Aufbau Steuernummer im Bundesschema“. Die Finanzämter kommen aus `finanzaemter.json` (scripts/finanzaemter/auszug.ts).
 */
import liste from "./finanzaemter.json" with { type: "json" };

export const BUNDESLAENDER = {
  BW: "Baden-Württemberg",
  BY: "Bayern",
  BE: "Berlin",
  BB: "Brandenburg",
  HB: "Bremen",
  HH: "Hamburg",
  HE: "Hessen",
  MV: "Mecklenburg-Vorpommern",
  NI: "Niedersachsen",
  NW: "Nordrhein-Westfalen",
  RP: "Rheinland-Pfalz",
  SL: "Saarland",
  SN: "Sachsen",
  ST: "Sachsen-Anhalt",
  SH: "Schleswig-Holstein",
  TH: "Thüringen",
} as const;

export type Bundesland = keyof typeof BUNDESLAENDER;

const LAENDER = Object.keys(BUNDESLAENDER) as Bundesland[];

/**
 * Länderpräfix der Bundesfinanzamtsnummer (ELSTER Abschnitt 4, Tabelle 4-1: 9198 Bayern, 3098 Brandenburg, 3248 Sachsen) und
 * Aufbau auf dem Bescheid (F Finanzamt, B Bezirk, U Unterscheidungsnummer, P Prüfziffer). Hessen schreibt 0FF für 26FF.
 */
const FORMAT: Record<Bundesland, { prefix: string; bescheid: string }> = {
  BW: { prefix: "28", bescheid: "FFBBB/UUUUP" },
  BY: { prefix: "9", bescheid: "FFF/BBB/UUUUP" },
  BE: { prefix: "11", bescheid: "FF/BBB/UUUUP" },
  BB: { prefix: "30", bescheid: "FFF/BBB/UUUUP" },
  HB: { prefix: "24", bescheid: "FF BBB UUUUP" },
  HH: { prefix: "22", bescheid: "FF/BBB/UUUUP" },
  HE: { prefix: "26", bescheid: "0FF BBB UUUUP" },
  MV: { prefix: "40", bescheid: "FFF/BBB/UUUUP" },
  NI: { prefix: "23", bescheid: "FF/BBB/UUUUP" },
  NW: { prefix: "5", bescheid: "FFF/BBBB/UUUP" },
  RP: { prefix: "27", bescheid: "FF/BBB/UUUUP" },
  SL: { prefix: "10", bescheid: "FFF/BBB/UUUUP" },
  SN: { prefix: "32", bescheid: "FFF/BBB/UUUUP" },
  ST: { prefix: "31", bescheid: "FFF/BBB/UUUUP" },
  SH: { prefix: "21", bescheid: "FF/BBB/UUUUP" },
  TH: { prefix: "41", bescheid: "FFF/BBB/UUUUP" },
};

/** Ziffern im Bescheid-Format: 10 bei zweistelligem, 11 bei dreistelligem Finanzamt */
const laenge = (land: Bundesland) => FORMAT[land].bescheid.replace(/[^0-9A-Z]/g, "").length;
/** Stellen der Bundesfinanzamtsnummer, die der Bescheid druckt: 2 bei FF und 0FF, sonst 3 */
const finanzamtStellen = (land: Bundesland) => (laenge(land) === 10 || land === "HE" ? 2 : 3);

const landVonFinanzamt = (bufa: string): Bundesland | undefined => LAENDER.find((land) => bufa.startsWith(FORMAT[land].prefix));

const FINANZAEMTER: Record<string, string> = liste.finanzaemter;

/** Name des Finanzamts im Wortlaut der ELSTER-Liste, mit „Finanzamt“ davor, wo er es nicht schon nennt */
function finanzamtName(bufa: string): string | null {
  const name = FINANZAEMTER[bufa];
  if (!name) return null;
  return /finanzamt/i.test(name) ? name : `Finanzamt ${name}`;
}

export class SteuernummerError extends Error {}

export interface Steuernummer {
  land: Bundesland;
  /** 13-stellig für ELSTER */
  elster: string;
  /** Wie auf dem Bescheid, mit den Trennzeichen des Landes */
  bescheid: string;
  /** Name des Finanzamts */
  finanzamt: string;
}

/** Ziffern in den Aufbau des Bescheids setzen; ein Trennzeichen erst, wenn eine Ziffer folgt (beim Tippen) */
function setzeTrennzeichen(ziffern: string, land: Bundesland): string {
  const { text } = [...FORMAT[land].bescheid].reduce(
    (stand, zeichen) => {
      if (stand.i >= ziffern.length) return stand;
      return /[0-9A-Z]/.test(zeichen) ? { text: stand.text + ziffern[stand.i], i: stand.i + 1 } : { text: stand.text + zeichen, i: stand.i };
    },
    { text: "", i: 0 },
  );
  return text;
}

function zuElster(ziffern: string, land: Bundesland): string {
  const stellen = finanzamtStellen(land);
  return `${FORMAT[land].prefix.slice(0, 4 - stellen)}${ziffern.slice(-8 - stellen, -8)}0${ziffern.slice(-8)}`;
}

function zuBescheid(elster: string, land: Bundesland): string {
  return setzeTrennzeichen(`${land === "HE" ? "0" : ""}${elster.slice(4 - finanzamtStellen(land), 4)}${elster.slice(5)}`, land);
}

const BAYERISCH: readonly Bundesland[] = ["BY", "BB", "MV", "SL", "SN", "ST", "TH"];

/** Faktoren des 11er-Verfahrens für die Stellen 1 bis 12 (ELSTER 6.6.3) */
const ELFER: Partial<Record<Bundesland | "BE-A" | "BE-B", number[]>> = {
  BY: [0, 5, 4, 3, 0, 2, 7, 6, 5, 4, 3, 2],
  "BE-A": [0, 0, 0, 0, 0, 7, 6, 5, 8, 4, 3, 2],
  "BE-B": [0, 0, 2, 9, 0, 8, 7, 6, 5, 4, 3, 2],
  HB: [0, 0, 4, 3, 0, 2, 7, 6, 5, 4, 3, 2],
  HH: [0, 0, 4, 3, 0, 2, 7, 6, 5, 4, 3, 2],
  NI: [0, 0, 2, 9, 0, 8, 7, 6, 5, 4, 3, 2],
  NW: [0, 3, 2, 1, 0, 7, 6, 5, 4, 3, 2, 1],
};

/** Berlin-A oder Berlin-B je Finanzamt und Bezirk (ELSTER 7.2) */
function berlinVerfahren(bufa: string, bezirk: number): "BE-A" | "BE-B" {
  const zwischen = (von: number, bis: number) => bezirk >= von && bezirk <= bis;
  if (["1113", "1114", "1117", "1120", "1121", "1123", "1124", "1125"].includes(bufa)) return zwischen(201, 693) ? "BE-B" : "BE-A";
  if (bufa === "1116") return zwischen(1, 29) || zwischen(201, 693) || zwischen(875, 899) ? "BE-B" : "BE-A";
  if (bufa === "1119") return zwischen(201, 639) || bezirk === 680 || bezirk === 684 ? "BE-B" : "BE-A";
  return ["1127", "1129", "1130"].includes(bufa) ? "BE-A" : "BE-B";
}

/** Prüfziffer nach dem Verfahren des Landes (ELSTER Abschnitt 6); null, wo sie zweistellig wäre (solche Nummern vergibt niemand) */
function pruefziffer(elster: string, land: Bundesland): number | null {
  const z = [...elster.slice(0, 12)].map(Number);
  const summe = (faktoren: number[], produkt = (d: number, f: number) => d * f) => z.reduce((s, d, i) => s + produkt(d, faktoren[i]!), 0);
  if (land === "BW" || land === "HE" || land === "SH") {
    // 2er-Verfahren: Summand addieren (letzte Stelle), mit Faktor multiplizieren, Quersumme bis einstellig
    const summanden = [0, 0, 9, 8, 0, 7, 6, 5, 4, 3, 2, 1];
    const faktoren = [0, 0, 512, 256, 0, 128, 64, 32, 16, 8, 4, 2];
    const s = z.reduce((s, d, i) => {
      const p = ((d + summanden[i]!) % 10) * faktoren[i]!;
      return s + (p === 0 ? 0 : 1 + ((p - 1) % 9));
    }, 0);
    return (10 - (s % 10)) % 10;
  }
  if (land === "RP") {
    // Modifiziertes 11er-Verfahren: zweistellige Produkte als letzte Stelle plus eins
    const s = summe([0, 0, 1, 2, 0, 1, 2, 1, 2, 1, 2, 1], (d, f) => (d * f >= 10 ? ((d * f) % 10) + 1 : d * f));
    return (10 - (s % 10)) % 10;
  }
  const verfahren = land === "BE" ? berlinVerfahren(elster.slice(0, 4), Number(elster.slice(5, 8))) : BAYERISCH.includes(land) ? "BY" : land;
  const s = summe(ELFER[verfahren]!);
  // NRW: der Rest ist die Prüfziffer; sonst die Differenz zur nächsten durch 11 teilbaren Zahl
  const p = land === "NW" ? s % 11 : (11 - (s % 11)) % 11;
  return p === 10 ? null : p;
}

/** Rechnet ins ELSTER-Format um und prüft nur Länge, Präfix und die 0 an fünfter Stelle (ELSTER Abschnitt 5); sonst SteuernummerError */
function umrechnen(eingabe: string, land: Bundesland): string {
  const nurZiffern = eingabe.replace(/\D/g, "");
  const name = BUNDESLAENDER[land];
  // Die führende 0 des hessischen Finanzamts lassen viele weg (ELSTER Abschnitt 4)
  const ziffern = land === "HE" && nurZiffern.length === 10 ? `0${nurZiffern}` : nurZiffern;
  // Hessen druckt das Finanzamt als 0FF; zuElster nimmt nur FF, eine andere erste Ziffer fiele sonst still weg
  if (land === "HE" && ziffern.length === 11 && !ziffern.startsWith("0")) {
    throw new SteuernummerError(`Steuernummer für ${name} beginnt mit 0 (${FORMAT[land].bescheid}); stimmt die erste Ziffer?`);
  }
  // Bayern verzichtet zunehmend auf die Finanzamtsnummer auf dem Bescheid (ELSTER Abschnitt 4); ohne sie gibt es kein Finanzamt
  if (land === "BY" && ziffern.length === 8) {
    throw new SteuernummerError("In Bayern gehört die dreistellige Nummer des Finanzamts davor (FFF/BBB/UUUUP); sie steht im Kopf des Bescheids.");
  }
  if (ziffern.length !== 13 && ziffern.length !== laenge(land)) {
    throw new SteuernummerError(
      `Steuernummer für ${name} hat ${laenge(land)} Ziffern (${FORMAT[land].bescheid}) oder 13 wie in ELSTER, nicht ${ziffern.length}.`,
    );
  }
  if (ziffern.length === 13 && landVonFinanzamt(ziffern.slice(0, 4)) !== land) {
    throw new SteuernummerError(`Die 13-stellige Steuernummer passt nicht zum ELSTER-Format für ${name}.`);
  }
  const elster = ziffern.length === 13 ? ziffern : zuElster(ziffern, land);
  if (elster[4] !== "0") throw new SteuernummerError("Die 13-stellige Steuernummer hat an fünfter Stelle eine 0.");
  return elster;
}

/** Prüft dazu Finanzamt, Bezirk und Prüfziffer und gibt die Nummer in beiden Formaten mit dem Finanzamt zurück */
function pruefe(eingabe: string, land: Bundesland): Steuernummer {
  const elster = umrechnen(eingabe, land);
  const name = BUNDESLAENDER[land];
  const bufa = elster.slice(0, 4);
  const finanzamt = finanzamtName(bufa);
  if (!finanzamt || landVonFinanzamt(bufa) !== land) throw new SteuernummerError(`Ein Finanzamt ${bufa} gibt es in ${name} nicht; stimmen die ersten Ziffern?`);
  const bezirk = Number(land === "NW" ? elster.slice(5, 9) : elster.slice(5, 8));
  if (bezirk === 0 || bezirk === 998 || bezirk === 999 || (BAYERISCH.includes(land) && bezirk < 100) || (land === "NW" && Number(elster.slice(9)) <= 9)) {
    throw new SteuernummerError("Diese Steuernummer vergibt kein Finanzamt; stimmen die Ziffern?");
  }
  if (pruefziffer(elster, land) !== Number(elster[12]))
    throw new SteuernummerError("Die Prüfziffer (letzte Ziffer) passt nicht; ist eine Ziffer vertauscht oder vertippt?");
  return { land, elster, bescheid: zuBescheid(elster, land), finanzamt };
}

/**
 * Ins ELSTER-Format für die Übermittlung. Finanzamt und Prüfziffer prüft hier nicht Haben, sondern ERiC beim Senden;
 * die Firmendaten prüfen sie schon bei der Eingabe (erkenneSteuernummer).
 */
export function toElsterSteuernummer(steuernummer: string, land: Bundesland): string {
  return umrechnen(steuernummer, land);
}

/** Bundesfinanzamtsnummer: die ersten vier Stellen des ELSTER-Formats. */
export function finanzamtsnummer(elsterSteuernummer: string): string {
  return elsterSteuernummer.slice(0, 4);
}

/**
 * Erkennt Land und Finanzamt einer Steuernummer. Zuerst gilt das gewählte Land; ohne eines, oder wenn die Nummer dort
 * nicht gilt, aber vollständig ist, das eine Land, in dem sie gilt. `eindeutig` heißt: Kein anderes Land passt.
 * `fehler` nennt, was für das gewählte Land nicht stimmt, oder dass mehrere Länder passen.
 */
export function erkenneSteuernummer(
  eingabe: string,
  land: Bundesland | null,
): (Steuernummer & { eindeutig: boolean; fehler?: undefined }) | { fehler: string } {
  const ziffern = eingabe.replace(/\D/g, "");
  const passend = (l: Bundesland) => {
    try {
      return pruefe(ziffern, l);
    } catch (error) {
      if (error instanceof SteuernummerError) return null;
      throw error;
    }
  };
  // Die hessische Kurzform ohne führende 0 nur, wenn Hessen gewählt ist: Sonst passte fast jede zehnstellige Nummer auch dorthin
  const kandidaten = land === "HE" || ziffern.length !== 10 ? LAENDER : LAENDER.filter((l) => l !== "HE");
  const treffer = kandidaten.flatMap((l) => passend(l) ?? []);
  const gewaehlt = land ? treffer.find((t) => t.land === land) : undefined;
  if (gewaehlt) return { ...gewaehlt, eindeutig: treffer.length === 1 };
  // Ein gewähltes Land wechselt nur das ELSTER-Format, dessen Finanzamtsnummer das Land nennt. Im Bescheid-Format gilt eine
  // vertippte Nummer oft zufällig in einem anderen Land; dorthin wechselt es nicht still, der Fehler nennt den Treffer.
  if (treffer.length === 1 && (!land || ziffern.length === 13)) return { ...treffer[0]!, eindeutig: true };
  if (land) {
    try {
      pruefe(ziffern, land);
    } catch (error) {
      if (!(error instanceof SteuernummerError)) throw error;
      const anderes = treffer.length === 1 ? ` Sie passt zum ${treffer[0]!.finanzamt} in ${BUNDESLAENDER[treffer[0]!.land]}; ist das Bundesland richtig?` : "";
      return { fehler: `${error.message}${anderes}` };
    }
  }
  if (treffer.length > 1) return { fehler: `Passt zu Finanzämtern in ${treffer.map((t) => BUNDESLAENDER[t.land]).join(", ")}: Bitte das Bundesland wählen.` };
  return { fehler: "Diese Steuernummer passt zu keinem Finanzamt; stimmen die Ziffern?" };
}

/**
 * Setzt beim Tippen die Trennzeichen des Bescheids. Eine gültige Nummer, auch im ELSTER-Format, kommt so, wie sie auf
 * dem Bescheid steht; ohne bekanntes Land bleibt die Eingabe, wie sie ist.
 */
export function formatiereSteuernummer(eingabe: string, land: Bundesland | null): string {
  const erkannt = erkenneSteuernummer(eingabe, land);
  if (erkannt.fehler === undefined) return erkannt.bescheid;
  const ziffern = eingabe.replace(/\D/g, "");
  if (!land || ziffern.length > laenge(land)) return eingabe;
  return setzeTrennzeichen(ziffern, land);
}
