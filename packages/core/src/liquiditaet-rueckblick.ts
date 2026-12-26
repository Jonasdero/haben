import { addDays } from "./holidays.ts";
import { type LiquiditaetsQuelle, type Raster, zeitraeumeZwischen } from "./liquiditaet.ts";
import type { Momentaufnahme } from "./liquiditaet-momentaufnahme.ts";
import type { Cents } from "./money.ts";

/*
 * Rückblick der Liquiditätsvorschau (#2539): was eine Momentaufnahme vorhersagte, gegen den tatsächlichen Kontostand je
 * Tag und Zeitraum, dazu je Gruppe, woher die Abweichung kommt. Eine Gruppe fasst Quellen zusammen, die sich an der Zahlung
 * nicht mehr trennen lassen: Eine wiederkehrende Rechnung ist beim Zahlungseingang eine Rechnung wie jede andere.
 */

export const RUECKBLICK_GRUPPEN = {
  rechnungen: "Rechnungen",
  belege: "Belege",
  steuern: "Steuern",
  lohn: "Lohn und Beiträge",
  darlehen: "Darlehen",
  /** Planposten stehen hier, weil eine geplante Privatentnahme bei der Zahlung wie jede andere aussieht (#2760) */
  andere: "Planposten und Sonstiges",
  offen: "Noch nicht zugeordnet",
} as const;
export type RueckblickGruppe = keyof typeof RUECKBLICK_GRUPPEN;

const GRUPPE_JE_QUELLE: Record<LiquiditaetsQuelle, RueckblickGruppe> = {
  rechnung: "rechnungen",
  wiederkehrend: "rechnungen",
  abschlag: "rechnungen",
  beleg: "belege",
  dauerbeleg: "belege",
  voranmeldung: "steuern",
  umsatzsteuer: "steuern",
  sondervorauszahlung: "steuern",
  vorauszahlung: "steuern",
  nachzahlung: "steuern",
  lohn: "lohn",
  lohnsteuer: "lohn",
  sozialversicherung: "lohn",
  darlehen: "darlehen",
  planposten: "andere",
};

/** Was an einem Tag auf den Konten der Aufnahme tatsächlich floss, Eingänge positiv */
export interface Bewegung {
  datum: string;
  gruppe: RueckblickGruppe;
  betrag: Cents;
}

export interface RueckblickZeitraum {
  von: string;
  bis: string;
  /** Tag, für den die Stände gelten: der letzte des Zeitraums, im angefangenen der letzte bekannte */
  stichtag: string;
  erwartet: Cents;
  /** null: noch nicht bekannt */
  tatsaechlich: Cents | null;
  /** Tatsächlich minus erwartet; negativ heißt weniger Geld als vorhergesagt */
  abweichung: Cents | null;
}

export interface RueckblickGrund {
  gruppe: RueckblickGruppe;
  erwartet: Cents;
  tatsaechlich: Cents;
  abweichung: Cents;
}

export interface Rueckblick {
  datum: string;
  /** Letzter Tag der Aufnahme */
  bis: string;
  /** Bis zu diesem Tag ist der tatsächliche Stand bekannt; null: noch für keinen Tag */
  bekanntBis: string | null;
  start: { erwartet: Cents; tatsaechlich: Cents | null };
  /** Stände am Ende jedes bekannten Tages, für die Kurve */
  tage: { datum: string; erwartet: Cents; tatsaechlich: Cents }[];
  zeitraeume: RueckblickZeitraum[];
  /** Woher die Abweichung am Ende der letzten ganz bekannten Woche kommt; null vor dem Ende der ersten */
  gruende: {
    bis: string;
    /** So weit lag schon der Startstand daneben */
    start: Cents;
    /** Größte Abweichung zuerst */
    zeilen: RueckblickGrund[];
    /** Startstand und alle Zeilen, gleich der Abweichung des Kontostands an diesem Tag */
    abweichung: Cents;
  } | null;
}

export interface RueckblickEingabe {
  aufnahme: Momentaufnahme;
  /** Tatsächlicher Stand vor den `bewegungen`; null, wenn er nicht bekannt ist */
  start: Cents | null;
  /** Alles, was ab dem Tag der Aufnahme floss; Tage nach `bekanntBis` zählen nicht */
  bewegungen: readonly Bewegung[];
  bekanntBis: string | null;
  raster: Raster;
}

const summe = (werte: readonly Cents[]): Cents => werte.reduce((s, w) => s + w, 0);

export function rueckblick({ aufnahme, start, bewegungen, bekanntBis: bekannt, raster }: RueckblickEingabe): Rueckblick {
  const { datum } = aufnahme;
  const bis = addDays(datum, aufnahme.tage.length - 1);
  const bekanntBis = start === null || bekannt === null || bekannt < datum ? null : bekannt < bis ? bekannt : bis;
  const tage = start === null || bekanntBis === null ? [] : tagesvergleich(aufnahme, start, bewegungen, bekanntBis);
  const jeTag = new Map(tage.map((t) => [t.datum, t]));
  const erwartetAm = new Map(aufnahme.tage.map((stand, i) => [addDays(datum, i), stand]));
  return {
    datum,
    bis,
    bekanntBis,
    start: { erwartet: aufnahme.start, tatsaechlich: start },
    tage,
    zeitraeume: zeitraeumeZwischen(datum, bis, raster).map((z) => {
      const stichtag = bekanntBis !== null && z.von <= bekanntBis && bekanntBis < z.bis ? bekanntBis : z.bis;
      const tag = jeTag.get(stichtag);
      return {
        ...z,
        stichtag,
        erwartet: erwartetAm.get(stichtag)!,
        tatsaechlich: tag?.tatsaechlich ?? null,
        abweichung: tag ? tag.tatsaechlich - tag.erwartet : null,
      };
    }),
    gruende: start === null || bekanntBis === null ? null : gruende(aufnahme, start, bewegungen, bekanntBis),
  };
}

function tagesvergleich(aufnahme: Momentaufnahme, start: Cents, bewegungen: readonly Bewegung[], bekanntBis: string): Rueckblick["tage"] {
  const tage: Rueckblick["tage"] = [];
  for (const [i, erwartet] of aufnahme.tage.entries()) {
    const datum = addDays(aufnahme.datum, i);
    if (datum > bekanntBis) break;
    const bewegt = summe(bewegungen.filter((b) => b.datum === datum).map((b) => b.betrag));
    tage.push({ datum, erwartet, tatsaechlich: (tage.at(-1)?.tatsaechlich ?? start) + bewegt });
  }
  return tage;
}

/** Die Aufnahme kennt die Quellen nur je Woche, deshalb zählen hier nur ganz bekannte Wochen */
function gruende(aufnahme: Momentaufnahme, start: Cents, bewegungen: readonly Bewegung[], bekanntBis: string): Rueckblick["gruende"] {
  const wochen = aufnahme.wochen.filter((w) => w.bis <= bekanntBis);
  const bis = wochen.at(-1)?.bis;
  if (!bis) return null;
  const erwartet = wochen.flatMap((w) =>
    Object.entries(w.quellen).map(([quelle, betrag]) => ({ gruppe: GRUPPE_JE_QUELLE[quelle as LiquiditaetsQuelle], betrag })),
  );
  const geflossen = bewegungen.filter((b) => b.datum <= bis);
  const jeGruppe = (liste: readonly Pick<Bewegung, "gruppe" | "betrag">[], gruppe: RueckblickGruppe) =>
    summe(liste.filter((b) => b.gruppe === gruppe).map((b) => b.betrag));
  const zeilen = (Object.keys(RUECKBLICK_GRUPPEN) as RueckblickGruppe[])
    .map((gruppe) => {
      const vorher = jeGruppe(erwartet, gruppe);
      const ist = jeGruppe(geflossen, gruppe);
      return { gruppe, erwartet: vorher, tatsaechlich: ist, abweichung: ist - vorher };
    })
    .filter((z) => z.erwartet !== 0 || z.tatsaechlich !== 0)
    .toSorted((a, b) => Math.abs(b.abweichung) - Math.abs(a.abweichung));
  const abweichungStart = start - aufnahme.start;
  return { bis, start: abweichungStart, zeilen, abweichung: abweichungStart + summe(zeilen.map((z) => z.abweichung)) };
}
