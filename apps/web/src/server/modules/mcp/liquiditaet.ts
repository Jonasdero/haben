import {
  ALLE_KUNDEN,
  ALLE_PLANPOSTEN,
  HORIZONT_KEYS,
  HORIZONTE,
  LIQUIDITAET_QUELLEN,
  SICHERHEITEN,
  STANDARD_HORIZONT,
  SZENARIO_TAGE_MAX,
  SZENARIO_TAGE_STANDARD,
  planpostenAbgelaufenText,
  quellePfad,
  unterschreitungText,
  type Horizont,
  type LiquiditaetsPosten,
  type Stand,
  type Szenario,
  type Unterschreitung,
  type Vorschau,
} from "@haben/core";
import { z } from "zod";
import { ALTER_KONTOSTAND_TAGE, berichtUnterschreitung, liquiditaetsvorschau, type Kontostand, type LiquiditaetsBericht } from "../liquiditaet/index.ts";
import { limitSchema, offsetSchema, seite } from "./seite.ts";
import { euro } from "./werkzeug.ts";

/*
 * Werkzeug liquiditaet (#1381): die Liquiditätsvorschau der Seite Auswertungen › Liquidität mit denselben Schaltern, dazu
 * die Warnung vor dem Mindestbestand im gewählten Horizont wie der Hinweis der Seite. Ein Szenario (#2539) steht als eigener
 * Block daneben, ebenso die Vorschau ohne einen oder alle Planposten (#2760); alle übrigen Angaben bleiben ohne Szenario. Je Konto nur Name, Stand und Tag des
 * Stands, keine IBAN; Lohn steht ohne Namen als Summe je Zahltag (core/liquiditaet-lohn.ts). Jeder Posten verlinkt seine
 * Quelle wie die Seite (`quellePfad`).
 */

export const liquiditaetInput = {
  horizont: z
    .enum(HORIZONT_KEYS)
    .default(STANDARD_HORIZONT)
    .describe(`Wie weit voraus: ${HORIZONT_KEYS.map((h) => `${h} = ${HORIZONTE[h].label}`).join(", ")} (Standard ${STANDARD_HORIZONT})`),
  ueberfaellige: z.boolean().default(true).describe("Überfällige Forderungen einrechnen (Standard true), wie der Schalter der Seite"),
  skonto: z
    .boolean()
    .default(false)
    .describe("Verbindlichkeiten zum Skonto-Termin, um das Skonto gekürzt (Standard false), wie der Schalter der Seite; Skonto nur aus E-Rechnungen"),
  szenario: z
    .union([z.literal(ALLE_KUNDEN), z.uuid()])
    .optional()
    .describe(
      `Szenario „Kunde zahlt später“: ID des Kontakts (steht im Link von „kontakte“) oder „${ALLE_KUNDEN}“ für alle Kunden. Das Ergebnis steht unter „szenario“, alle übrigen Angaben bleiben ohne Szenario`,
    ),
  tage: z
    .number()
    .int()
    .min(1)
    .max(SZENARIO_TAGE_MAX)
    .default(SZENARIO_TAGE_STANDARD)
    .describe(
      `Um wie viele Tage der Kunde im Szenario später zahlt (1 bis ${SZENARIO_TAGE_MAX}, Standard ${SZENARIO_TAGE_STANDARD}); ohne „szenario“ ohne Wirkung`,
    ),
  ohnePlanposten: z
    .union([z.literal(ALLE_PLANPOSTEN), z.uuid()])
    .optional()
    .describe(
      `Szenario ohne einen von Hand eingetragenen Planposten (seine ID steht an der Quelle „Von Hand“) oder mit „${ALLE_PLANPOSTEN}“ ohne alle; auch zusammen mit „szenario“. Das Ergebnis steht unter „szenario“`,
    ),
  limit: limitSchema,
  offset: offsetSchema,
};

const OHNE_KONTOSTAND = "Für kein Konto im Startwert ist ein Kontostand bekannt: Die Vorschau beginnt bei 0 € und warnt nicht vor dem Mindestbestand.";

const stand = (s: Stand) => ({ datum: s.datum, stand: euro(s.stand) });

/** Posten mit lesbarer Quelle, Link und Sicherheit; exportiert für den Test des Vermerks „privat“ */
export function postenAusgabe(p: LiquiditaetsPosten, link: (path: string) => string) {
  return {
    datum: p.datum,
    betrag: euro(p.betrag),
    richtung: p.richtung === "ein" ? "eingang" : "ausgang",
    text: p.text,
    quelle: { art: LIQUIDITAET_QUELLEN[p.quelle.art], id: p.quelle.id || null },
    sicherheit: SICHERHEITEN[p.sicherheit],
    ueberfaellig: p.ueberfaellig === true,
    ...(p.faellig ? { faellig: p.faellig } : {}),
    // Der Termin „datum“ ist der erwartete Zahltag; hier steht dazu die Fälligkeit und was der Kunde im Schnitt später zahlt (#2759)
    ...(p.zahlungsverhalten ? { zahlungsverhalten: { faelligkeit: p.zahlungsverhalten.faellig, tageNachFaelligkeit: p.zahlungsverhalten.tage } } : {}),
    // Zum Skonto-Termin: „betrag“ ist schon um den Abzug gekürzt
    ...(p.skonto ? { skonto: { faelligkeit: p.skonto.faellig, prozent: p.skonto.prozent / 100, abzug: euro(p.skonto.abzug) } } : {}),
    privat: p.privat === true,
    link: link(quellePfad(p.quelle)),
  };
}

/**
 * Warnung zum Konto, wie der Hinweis oben auf der Seite: ohne Stand fehlt es im Startwert (eine Rücklage in der Rücklage),
 * ein alter Stand macht ihn unsicher
 */
function kontoWarnung(k: Kontostand): string | null {
  if (k.stand === null) return `Kein Kontostand bekannt; das Konto fehlt ${k.zweck === "ruecklage" ? "in der Rücklage" : "im Startwert"}.`;
  if (k.alt && k.datum) return `Kontostand vom ${k.datum}, älter als ${ALTER_KONTOSTAND_TAGE} Tage.`;
  return null;
}

function konto(k: Kontostand) {
  const warnung = kontoWarnung(k);
  return {
    name: k.name,
    zweck: k.zweck,
    imStartwert: k.zweck !== "ruecklage",
    stand: k.stand === null ? null : euro(k.stand),
    datum: k.datum,
    offeneUmsaetze: k.offeneUmsaetze,
    ...(warnung ? { warnung } : {}),
  };
}

interface Ansicht {
  horizont: Horizont;
  ueberfaellige: boolean;
  skonto: boolean;
  szenario?: Szenario | undefined;
  ohnePlanposten?: string | undefined;
}

/** Pfad der Seite mit denselben Schaltern; Standardwerte bleiben aus der Adresse wie auf der Seite */
function pfad({ horizont, ueberfaellige, skonto, szenario, ohnePlanposten }: Ansicht): string {
  const suche = new URLSearchParams();
  if (horizont !== STANDARD_HORIZONT) suche.set("horizont", horizont);
  if (!ueberfaellige) suche.set("ueberfaellige", "false");
  if (skonto) suche.set("skonto", "true");
  if (szenario) {
    suche.set("szenario", szenario.kunde);
    suche.set("tage", String(szenario.tage));
  }
  if (ohnePlanposten) suche.set("ohnePlanposten", ohnePlanposten);
  const query = suche.toString();
  return `/auswertungen/liquiditaet${query ? `?${query}` : ""}`;
}

const summen = (v: Vorschau) => ({ ende: euro(v.ende), tiefpunkt: stand(v.tiefpunkt), eingaenge: euro(v.eingaenge), ausgaenge: euro(v.ausgaenge) });

const zeitraeume = (v: Vorschau) =>
  v.zeitraeume.map((z) => ({
    von: z.von,
    bis: z.bis,
    anfang: euro(z.anfang),
    eingaenge: euro(z.eingaenge),
    ausgaenge: euro(z.ausgaenge),
    ende: euro(z.ende),
    tiefpunkt: stand(z.tiefpunkt),
    anzahlPosten: z.posten.length,
  }));

/** Erster Tag unter dem Mindestbestand; null, wenn der Stand darüber bleibt */
function unterschritten(w: Unterschreitung | null) {
  return w && { datum: w.datum, stand: euro(w.stand), fehlt: euro(w.fehlt), text: `${Object.values(unterschreitungText(w)).join(". ")}.` };
}

/** Das Szenario neben der Vorschau, mit denselben Kennzahlen wie auf der Seite */
function szenarioAusgabe(bericht: LiquiditaetsBericht, gewaehlt: Szenario | undefined, ohnePlanposten: string | undefined) {
  const { szenario, kunden, planposten } = bericht;
  if (!szenario) return null;
  return {
    ...(gewaehlt
      ? { kunde: gewaehlt.kunde === ALLE_KUNDEN ? "Alle Kunden" : (kunden.find((k) => k.id === gewaehlt.kunde)?.name ?? null), tage: gewaehlt.tage }
      : {}),
    ...(ohnePlanposten
      ? { ohnePlanposten: ohnePlanposten === ALLE_PLANPOSTEN ? "Alle Planposten" : (planposten.find((p) => p.id === ohnePlanposten)?.text ?? null) }
      : {}),
    ...summen(szenario.vorschau),
    unterMindestbestand: unterschritten(berichtUnterschreitung({ ...bericht, vorschau: szenario.vorschau })),
    nachDemEnde: { anzahl: szenario.nachDemEnde.anzahl, betrag: euro(szenario.nachDemEnde.betrag) },
    zeitraeume: zeitraeume(szenario.vorschau),
  };
}

export async function liquiditaet(
  { szenario: kunde, tage, ohnePlanposten, limit, offset, ...schalter }: z.infer<z.ZodObject<typeof liquiditaetInput>>,
  today: string,
  link: (path: string) => string,
) {
  const { horizont, ueberfaellige, skonto } = schalter;
  const szenario = kunde ? { kunde, tage } : undefined;
  const bericht = await liquiditaetsvorschau(today, horizont, { ueberfaellige, skonto, szenario, ohnePlanposten });
  const { vorschau, konten, mindestbestand, planposten } = bericht;
  const abgelaufen = planposten.flatMap((p) => (p.abgelaufenAm ? [planpostenAbgelaufenText(p.text, p.abgelaufenAm)] : []));
  const { eintraege, ...blatt } = seite(
    vorschau.zeitraeume.flatMap((z) => z.posten),
    limit,
    offset,
  );
  return {
    heute: vorschau.heute,
    bis: vorschau.bis,
    horizont,
    ueberfaelligeForderungen: ueberfaellige,
    skonto,
    zusammenfassung: { start: euro(vorschau.start), ...summen(vorschau), ruecklage: euro(konten.ruecklage) },
    mindestbestand: mindestbestand === null ? null : { betrag: euro(mindestbestand), unterschritten: unterschritten(berichtUnterschreitung(bericht)) },
    ...(szenario || ohnePlanposten ? { szenario: szenarioAusgabe(bericht, szenario, ohnePlanposten) } : {}),
    hinweise: [...(konten.bekannt ? [] : [OHNE_KONTOSTAND]), ...bericht.hinweise, ...abgelaufen],
    konten: konten.konten.map(konto),
    zeitraeume: zeitraeume(vorschau),
    ...blatt,
    posten: eintraege.map((p) => postenAusgabe(p, link)),
    link: link(pfad({ ...schalter, szenario, ohnePlanposten })),
  };
}
