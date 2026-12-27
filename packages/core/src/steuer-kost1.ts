import type { BasisPoints, Cents } from "./money.ts";
import type { TaxShare } from "./steueranteile.ts";
import { euerKostenanteile, kostenstand } from "./euer-kostenanteile.ts";
import type { PostingLine } from "./posting.ts";

/** Ein Betrag je KOST1; `null` ist die Gruppe ohne Kostenstelle */
export interface Kost1Betrag {
  kost1: string | null;
  betrag: Cents;
}

/**
 * Teilt `betrag` nach `gewichte` (je KOST1 zusammengefasst, null ist eine eigene Gruppe, #484). Dieselbe Rechnung wie bei
 * den EÜR-Kostenanteilen (euerKostenanteile): kaufmännisch auf den kumulierten Stand gerundet, die Schlüssel sortiert, die
 * Summe exakt. Die Reihenfolge der Gewichte spielt keine Rolle, einen festen Empfänger des Rests gibt es nicht.
 *
 * Gibt es keine Gewichte oder ergeben sie zusammen 0, bleibt der Betrag ohne Kostenstelle, wie ohne diese Teilung.
 */
export function nachKost1(betrag: Cents, gewichte: readonly Kost1Betrag[]): Kost1Betrag[] {
  const teile = euerKostenanteile(
    gewichte.map(({ kost1, betrag: gewicht }) => ({ kost1, kost2: null, betrag: gewicht })),
    betrag,
  );
  if (!teile) return [{ kost1: null, betrag }];
  return teile.map(({ kost1, betrag: anteil }) => ({ kost1, betrag: anteil }));
}

/** Wie invoicePosting die Steuer einer Korrektur (aus dem Erlös je KOST1) oder ihres Stornos (fertig geteilt) bucht */
export type SteuerDerKorrektur = "jeErloes" | Kost1JeSatz;

/**
 * Wie nachKost1 für den Teil `zaehler / nenner` einer Korrektur. Hängt sie Umsatz eines Satzes auf eine andere KOST1 um, heben sich
 * ihre Erlöse dort ganz oder fast auf: Ihre Summe gibt dann kein brauchbares Verhältnis vor, darum bekommt jede KOST1 den Teil ihres
 * eigenen Erlöses (#3909). Was `betrag` durch Rundung davon abweicht, trägt der größte Teil.
 */
export function korrekturNachKost1(betrag: Cents, gewichte: readonly Kost1Betrag[], zaehler: number, nenner: number): Kost1Betrag[] {
  const erloese = summeJeKost1(
    gewichte,
    gewichte.reduce((summe, g) => summe + g.betrag, 0),
  );
  const gegenlaeufig = erloese.some((g) => g.betrag > 0) && erloese.some((g) => g.betrag < 0);
  if (!gegenlaeufig) return nachKost1(betrag, gewichte);
  const teile = kostenstand(
    erloese.map((g) => ({ ...g, kost2: null })),
    BigInt(nenner),
    zaehler,
  );
  const rest = betrag - teile.reduce((summe, teil) => summe + teil.betrag, 0);
  const [groesster] = teile.toSorted((a, b) => Math.abs(b.betrag) - Math.abs(a.betrag));
  return teile.map((teil) => ({ kost1: teil.kost1, betrag: teil === groesster ? teil.betrag + rest : teil.betrag }));
}

/**
 * Teil einer Folgebuchung (Zahlung, Ausbuchung): `nachKost1(nachher) − nachKost1(vorher)` je KOST1. `vorher` und `nachher`
 * sind der kumulierte Stand vor und nach der Buchung. Über alle Teilzahlungen aufaddiert ergibt das genau
 * `nachKost1(gesamt)`; ist alles erledigt, steht je KOST1 genau der Betrag aus der ursprünglichen Buchung.
 */
export function kost1Zuwachs(gewichte: readonly Kost1Betrag[], vorher: Cents, nachher: Cents): Kost1Betrag[] {
  const betraege = new Map<string | null, number>();
  for (const { kost1, betrag } of nachKost1(nachher, gewichte)) betraege.set(kost1, (betraege.get(kost1) ?? 0) + betrag);
  for (const { kost1, betrag } of nachKost1(vorher, gewichte)) betraege.set(kost1, (betraege.get(kost1) ?? 0) - betrag);
  return [...betraege].map(([kost1, betrag]) => ({ kost1, betrag })).filter(({ betrag }) => betrag !== 0);
}

/**
 * Fasst Beträge je KOST1 zusammen (Reihenfolge des ersten Auftretens). Was `summe` über die Beträge hinaus fehlt oder
 * zu viel ist, geht auf die Gruppe ohne Kostenstelle, damit die Summe der Zeilen immer `summe` bleibt.
 */
export function summeJeKost1(beitraege: readonly Kost1Betrag[], summe: Cents): Kost1Betrag[] {
  const betraege = new Map<string | null, number>();
  for (const { kost1, betrag } of beitraege) betraege.set(kost1 ?? null, (betraege.get(kost1 ?? null) ?? 0) + betrag);
  const rest = summe - [...betraege.values()].reduce((s, b) => s + b, 0);
  if (rest !== 0) betraege.set(null, (betraege.get(null) ?? 0) + rest);
  return [...betraege].map(([kost1, betrag]) => ({ kost1, betrag })).filter(({ betrag }) => betrag !== 0);
}

/**
 * Die Zeilen einer Steuer, eine je KOST1-Teil (ohne die Teile mit 0). KOST1 steht nur an Teilen mit Kostenstelle, KOST2
 * bleibt leer. Mehrere Teile tragen den Index ihres Satzes als `euerGruppierung`, damit die EÜR die Steuer weiter als eine
 * Zeile rundet; ein einzelner Teil bleibt eine Zeile wie ohne Kostenstelle.
 */
export function steuerzeilen(teile: readonly Kost1Betrag[], satzIndex: number, zeile: (betrag: Cents) => PostingLine): PostingLine[] {
  const nichtLeer = teile.filter(({ betrag }) => betrag !== 0);
  return nichtLeer.map(({ kost1, betrag }) => ({
    ...zeile(betrag),
    ...(kost1 ? { kost1 } : {}),
    ...(nichtLeer.length > 1 ? { euerGruppierung: satzIndex } : {}),
  }));
}

/** Der Teil einer Zahlung oder Ausbuchung, der auf eine KOST1 entfällt: Bemessungsgrundlage und Steuer */
export interface Kost1Teil {
  kost1: string | null;
  base: Cents;
  tax: Cents;
}

/** Teile je Steuersatz, wie die Folgebuchung sie je KOST1 bucht (#484); ohne Eintrag bucht ein Satz wie ohne Kostenstelle */
export type Kost1JeSatz = ReadonlyMap<BasisPoints, readonly Kost1Teil[]>;

/**
 * Die Teile, in die der Anteil eines Satzes zerfällt. Ohne Angabe, ohne eine KOST1 oder wenn die Teile nicht auf den Anteil
 * aufgehen, ein Teil ohne Kostenstelle: Die Summen der Zeilen bleiben dann in jedem Fall die des Anteils.
 */
export function kost1Teile(kost1: Kost1JeSatz | undefined, anteil: Pick<TaxShare, "rate" | "base" | "tax">): Kost1Teil[] {
  const teile = kost1?.get(anteil.rate);
  const geht = teile?.reduce((s, t) => s + t.base, 0) === anteil.base && teile.reduce((s, t) => s + t.tax, 0) === anteil.tax;
  if (!teile || !geht || !teile.some((t) => t.kost1)) return [{ kost1: null, base: anteil.base, tax: anteil.tax }];
  return [...teile];
}

/** KOST1 und, bei mehreren Teilen, der Index des Satzes als `euerGruppierung` für die Zeile eines Teils */
export const kost1Kennung = (teil: Kost1Teil, anzahlTeile: number, satzIndex: number): Pick<PostingLine, "kost1" | "euerGruppierung"> => ({
  ...(teil.kost1 ? { kost1: teil.kost1 } : {}),
  ...(anzahlTeile > 1 ? { euerGruppierung: satzIndex } : {}),
});

/**
 * Die Teile einer Folgebuchung je Satz (Zahlung, Ausbuchung, Kursdifferenz): Bemessungsgrundlage und Steuer des Anteils
 * werden je KOST1 aus dem Zuwachs des kumulierten Stands geteilt (kost1Zuwachs). `gewichte` sind die Erlöse je Satz und KOST1
 * der Rechnung, `vorher` die bis dahin erfassten Anteile. Sätze ohne Gewichte oder ohne jede KOST1 fehlen im Ergebnis und
 * buchen wie ohne Kostenstelle. Über alle Folgebuchungen ergibt das je KOST1 genau die Steuer der ursprünglichen Buchung.
 * `steuerGewichte`: die Steuer je Satz und KOST1, wenn sie schon gebucht ist und auf den Cent zurückgeht (Erstattung nach einem
 * Storno, #3862); aus dem gerundeten Entgelt gerechnet läge sie einen Cent daneben.
 * `gebucht`: was von `vorher` je KOST1 im Journal steht. Haben sich die Gewichte seitdem geändert (verrechnete Korrektur einer
 * Kostenstelle), trägt die Buchung je KOST1 den Unterschied; nach den heutigen Gewichten gerechnet bliebe er stehen (#3909).
 * Was `gebucht` nicht nennt, zählt nach den Gewichten, auch Gebuchtes ohne KOST1, wenn jeder Erlös eine trägt: Das gibt
 * es nur aus der Zeit auf `main` zwischen #2826 und #3380, in keinem Release.
 */
export function folgeKost1(
  gewichte: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>,
  vorher: readonly TaxShare[],
  anteile: readonly TaxShare[],
  { steuerGewichte = gewichte, gebucht }: { steuerGewichte?: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>; gebucht?: Kost1JeSatz } = {},
): Map<BasisPoints, Kost1Teil[]> {
  const ergebnis = new Map<BasisPoints, Kost1Teil[]>();
  for (const { rate, base, tax } of anteile) {
    const g = gewichte.get(rate);
    if (!g?.some(({ kost1 }) => kost1)) continue;
    const ohneKost1 = g.some(({ kost1 }) => !kost1);
    const schon = (gebucht?.get(rate) ?? []).filter(({ kost1 }) => kost1 || ohneKost1);
    const zuwachs = (feld: "base" | "tax", betrag: Cents): Kost1Teil[] => {
      const vor = vorher.filter((v) => v.rate === rate).reduce((s, v) => s + v[feld], 0);
      const offen = vor - schon.reduce((s, t) => s + t[feld], 0);
      const jeKost1 = feld === "base" ? g : (steuerGewichte.get(rate) ?? g);
      return kost1Zuwachs(jeKost1, offen, vor + betrag).map((z) => ({ kost1: z.kost1, base: 0, tax: 0, [feld]: z.betrag }));
    };
    ergebnis.set(rate, teileJeKost1([...zuwachs("base", base), ...zuwachs("tax", tax), ...teileNegiert(schon)]));
  }
  return ergebnis;
}

const teileNegiert = (teile: readonly Kost1Teil[]) => teile.map((t) => ({ kost1: t.kost1, base: -t.base, tax: -t.tax }));

/** Teile je KOST1 zusammengefasst, in der Reihenfolge des ersten Auftretens und ohne die leeren */
function teileJeKost1(teile: readonly Kost1Teil[]): Kost1Teil[] {
  const jeKost1 = new Map<string | null, Kost1Teil>();
  for (const { kost1, base, tax } of teile) {
    const bisher = jeKost1.get(kost1) ?? { kost1, base: 0, tax: 0 };
    jeKost1.set(kost1, { kost1, base: bisher.base + base, tax: bisher.tax + tax });
  }
  return [...jeKost1.values()].filter((t) => t.base !== 0 || t.tax !== 0);
}

const entgeltUndSteuer = (entgelt: readonly Kost1Betrag[], steuer: readonly Kost1Betrag[]) =>
  teileJeKost1([
    ...entgelt.map(({ kost1, betrag }) => ({ kost1, base: betrag, tax: 0 })),
    ...steuer.map(({ kost1, betrag }) => ({ kost1, base: 0, tax: betrag })),
  ]);

/** Stände je Satz und KOST1 zusammengezählt */
export function kost1Summe(...staende: readonly Kost1JeSatz[]): Kost1JeSatz {
  const saetze = new Set(staende.flatMap((stand) => [...stand.keys()]));
  return new Map([...saetze].map((rate) => [rate, teileJeKost1(staende.flatMap((stand) => stand.get(rate) ?? []))]));
}

/** Die Teile mit umgekehrtem Vorzeichen, für die Gegenseite eines Anteils (Minderung statt Zahlung) */
export const kost1Negiert = (kost1: Kost1JeSatz | undefined): Kost1JeSatz | undefined =>
  kost1 && new Map([...kost1].map(([rate, teile]) => [rate, teileNegiert(teile)]));

/**
 * Die Teile einer Folgebuchung auf einen Beleg (Ausgleich, Freigabe, #484): Bemessungsgrundlage und Steuer des Anteils werden
 * im Verhältnis `gewichte` geteilt, das ist der Stand des Zwischenkontos je Satz und KOST1 vor der Buchung. Ein Ausgleich
 * nimmt davon anteilig weg, der letzte genau den Rest: Das Zwischenkonto endet je KOST1 bei null. Sätze ohne Gewichte oder
 * ohne jede KOST1 fehlen im Ergebnis und buchen wie ohne Kostenstelle.
 */
export const teileNachGewichten = (
  gewichte: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>,
  anteile: readonly Pick<TaxShare, "rate" | "base" | "tax">[],
): Kost1JeSatz =>
  kost1Geteilt(
    anteile.filter(({ rate }) => gewichte.get(rate)?.some(({ kost1 }) => kost1)),
    { entgelt: gewichte, steuer: gewichte },
  );

/** Erlöse und Umsatzsteuer je Satz und KOST1 als Gewichte */
export interface Kost1Gewichte {
  entgelt: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>;
  steuer: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>;
}

/** Anteile nach Entgelt und Steuer je KOST1 geteilt, je Satz höchstens einer; ein Satz ohne Gewichte bleibt ganz ohne KOST1 */
export const kost1Geteilt = (anteile: readonly TaxShare[], { entgelt, steuer }: Kost1Gewichte): Kost1JeSatz =>
  new Map(anteile.map(({ rate, base, tax }) => [rate, entgeltUndSteuer(nachKost1(base, entgelt.get(rate) ?? []), nachKost1(tax, steuer.get(rate) ?? []))]));

/**
 * Entgelt und Steuer eines Belegs je Satz und KOST1, nach seinen Erlösen geteilt wie in invoicePosting. Hängt eine Korrektur Umsatz
 * auf eine andere Kostenstelle um, trägt jede KOST1 die Steuer auf ihren Erlös (korrekturNachKost1).
 */
export const kost1DesBelegs = (taxes: readonly TaxShare[], erloese: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>, korrektur: boolean): Kost1JeSatz =>
  new Map(
    taxes.map(({ rate, base, tax }) => {
      const g = erloese.get(rate) ?? [];
      const geteilt = (betrag: Cents, zaehler: number) => (korrektur ? korrekturNachKost1(betrag, g, zaehler, 10_000) : nachKost1(betrag, g));
      return [rate, entgeltUndSteuer(geteilt(base, 10_000), geteilt(tax, rate))];
    }),
  );

/**
 * Die Gewichte, zu jedem Satz mit einem Erlös ohne KOST1 in `belege` um „ohne KOST1“ mit Betrag 0 ergänzt, auch zu einem Satz, den
 * erst die Korrektur einführt (#4223). So halten folgeKost1 und kost1WieRest Beträge ohne KOST1 nicht für Altbestand (folgeKost1),
 * wenn nur die Korrektur eine Position ohne KOST1 hat.
 */
export function mitErloesOhneKost1(
  gewichte: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>,
  belege: readonly Kost1JeSatz[],
): Map<BasisPoints, readonly Kost1Betrag[]> {
  const saetzeOhneKost1 = belege.flatMap((beleg) => [...beleg].filter(([, teile]) => teile.some(({ kost1 }) => !kost1)).map(([rate]) => rate));
  return new Map<BasisPoints, readonly Kost1Betrag[]>([
    ...gewichte,
    ...saetzeOhneKost1.map((rate) => [rate, [...(gewichte.get(rate) ?? []), { kost1: null, betrag: 0 }]] as const),
  ]);
}

/** Ein gebuchter Stand als Gewichte, etwa für die Erstattung nach einem Storno */
export function kost1AlsGewichte(stand: Kost1JeSatz): Kost1Gewichte {
  const feld = (name: "base" | "tax") => new Map([...stand].map(([rate, teile]) => [rate, teile.map((t) => ({ kost1: t.kost1, betrag: t[name] }))]));
  return { entgelt: feld("base"), steuer: feld("tax") };
}

/** Die Anteile eines Stands je Satz, ohne ihre Teilung nach KOST1 */
export const kost1Anteile = (stand: Kost1JeSatz): TaxShare[] =>
  [...stand].map(([rate, teile]) => ({ rate, base: teile.reduce((s, t) => s + t.base, 0), tax: teile.reduce((s, t) => s + t.tax, 0) }));

/** So weit weicht der Rest eines Satzes durch Rundung ab, wenn Skonto, Korrektur und Zahlung je für sich gerundet sind */
const RUNDUNG: Cents = 2;

/**
 * Die Anteile, die je Satz die Summe von `rest` treffen, so geteilt wie dort; die übrigen Sätze fehlen im Ergebnis. Damit trägt
 * die letzte Buchung je KOST1, was dort noch offen ist (#3909). Fehlen durch Rundung ein, zwei Cent, trägt sie der größte Teil,
 * damit ihretwegen nicht der ganze Rest je KOST1 stehen bleibt. Mit `gewichte` fehlt auch ein Satz, dessen Rest Beträge ohne
 * KOST1 nennt, obwohl jeder Erlös eine trägt: Das ist Altbestand, Zahlungen und Ausbuchungen wie bei folgeKost1 und Umbuchungen
 * bis v0.19.1 zu einem Satz, den erst eine Korrektur einführt.
 */
export function kost1WieRest(anteile: readonly TaxShare[], rest: Kost1JeSatz, gewichte?: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>): Kost1JeSatz {
  const summen = new Map(kost1Anteile(rest).map((summe) => [summe.rate, summe]));
  const zuordenbar = (rate: BasisPoints) => !gewichte || rest.get(rate)!.every(({ kost1 }) => kost1) || gewichte.get(rate)?.some(({ kost1 }) => !kost1);
  return new Map(
    anteile.flatMap(({ rate, base, tax }) => {
      const summe = summen.get(rate);
      if (!summe || Math.abs(base - summe.base) > RUNDUNG || Math.abs(tax - summe.tax) > RUNDUNG || !zuordenbar(rate)) return [];
      const teile = rest.get(rate)!;
      const [groesster] = teile.toSorted((a, b) => Math.abs(b.base) - Math.abs(a.base));
      if (!groesster) return base === 0 && tax === 0 ? [[rate, []]] : [];
      return [[rate, teileJeKost1([...teile, { kost1: groesster.kost1, base: base - summe.base, tax: tax - summe.tax }])]];
    }),
  );
}
