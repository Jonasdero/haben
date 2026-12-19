/**
 * Schneidet die Ende-zu-Ende-Tests nach den gemessenen Laufzeiten (e2e/laufzeiten.json, `bun scripts/ci/laufzeiten.ts`)
 * in die Teile der CI (E2E_TEIL=<k>/<n>, Matrix in .github/workflows/ci.yml), statt sie von Hand zu verteilen. Jeder
 * Job rechnet dasselbe aus denselben Zahlen.
 *
 * Wie Playwright einen Teil ausführt (playwright/lib/runner, createPhasesTask und Dispatcher): erst alle Projekte ohne
 * Abhängigkeit, dann, wenn die alle fertig sind, die mit einer (Abschnitte nach ABZUG_AUS, „mit-daten“ nach
 * „grundbestand“). In jeder Phase nimmt der nächste freie der vier Worker die nächste Testgruppe, in der Reihenfolge
 * der Projekte in playwright.config.ts (reihenfolge) und darin der Dateien. Ein Durchlauf läuft nacheinander in einer
 * Gruppe, die Dateien von „mit-daten“ verteilen sich je nach Datei. Vor dem ersten Test startet Playwright die Server
 * des Teils nacheinander.
 */
import { readFileSync } from "node:fs";
import { ABZUG_AUS, DURCHLAEUFE, type Durchlauf, MIT_DATEN, MIT_DATEN_DATEIEN, NACHTLAUF_TEILE, type NachtlaufTeil, type Projekt } from "./durchlaeufe.ts";

export interface Messwert {
  /** Summe der Testdauern in Sekunden */
  arbeit: number;
  /** Vom Beginn des ersten bis zum Ende des letzten Tests; bei Tests nacheinander so groß wie arbeit */
  spanne: number;
}

export interface Laufzeiten {
  projekte: Readonly<Record<string, Messwert>>;
  mitDaten: Readonly<Record<string, Messwert>>;
}

export type Gruppe = (typeof MIT_DATEN)[number];

export const WORKER = 4;
/** Sekunden bis zum ersten Test: Playwright selbst, dazu je Server, gemessen an den CI-Teilen im Dezember 2026 */
export const SERVERSTART = { basis: 10, jeServer: 3 };
/** Budget eines Teils in Sekunden ab dem Start von Playwright (ci.yml, „Dauer des Teils“) */
export const BUDGET_TEIL = 300;
/** Für ein Projekt oder eine Datei ohne Messung, bis der nächste Stand der Laufzeiten sie kennt */
const UNGEMESSEN = { projekt: { arbeit: 60, spanne: 60 }, datei: { arbeit: 30, spanne: 15 } } satisfies Record<string, Messwert>;
/**
 * Müssen in der Gruppe „mit-daten“ liegen: E2E_TEIL=barrierefreiheit-voll und docs:screenshots starten nur sie,
 * csp.spec.ts meldet sich nur in „mit-daten“ an
 */
const FEST_IN_MIT_DATEN = ["barrierefreiheit.spec.ts", "csp.spec.ts", "zz-doku-screenshots.spec.ts"];

export function ladeLaufzeiten(): Laufzeiten {
  return JSON.parse(readFileSync(new URL("./laufzeiten.json", import.meta.url), "utf8")) as Laufzeiten;
}

const messung = (laufzeiten: Laufzeiten, projekt: string) => laufzeiten.projekte[projekt] ?? UNGEMESSEN.projekt;
const messungDatei = (laufzeiten: Laufzeiten, datei: string) => laufzeiten.mitDaten[datei] ?? UNGEMESSEN.datei;

/** Teilt eine Messung in so viele gleich lange Stränge, wie Tests gleichzeitig liefen (höchstens WORKER) */
export function straenge({ arbeit, spanne }: Messwert): number[] {
  const anzahl = Math.max(1, Math.min(WORKER, Math.round(arbeit / Math.max(spanne, 0.1))));
  return Array.from({ length: anzahl }, () => arbeit / anzahl);
}

/** Dauer einer Phase: jede Testgruppe der Reihe nach auf den Worker, der als erster frei wird */
export function phasendauer(gruppen: readonly number[]): number {
  const frei = new Array<number>(WORKER).fill(0);
  for (const dauer of gruppen) {
    const naechster = frei.indexOf(Math.min(...frei));
    frei[naechster]! += dauer;
  }
  return Math.max(...frei);
}

const istGruppe = (projekt: string): projekt is Gruppe => (MIT_DATEN as readonly string[]).includes(projekt);
const zweitePhase = (projekt: string) => istGruppe(projekt) || projekt in ABZUG_AUS;
const mitServer = (projekt: string) => projekt in DURCHLAEUFE;
const QUELLEN: ReadonlySet<string> = new Set(Object.values(ABZUG_AUS));
/**
 * Die Abschnitte von gmbh und ablauf sind zu wenige für einen eigenen Teil; sie laufen bei den Durchläufen ohne
 * Abschnitte wie in den Teilen, an denen sie gemessen sind (neben denen von belege-steuern 249 statt 99 s, Lauf 50460620687)
 */
const GEMEINSAM: Readonly<Record<string, string>> = { gmbh: "", ablauf: "" };
/** Familie eines Projekts: der Durchlauf, aus dessen Abzug es als Abschnitt beginnt, oder es selbst; sonst leer */
const familie = (projekt: string): string => {
  const quelle = ABZUG_AUS[projekt as Durchlauf] ?? (QUELLEN.has(projekt) ? projekt : "");
  return GEMEINSAM[quelle] ?? quelle;
};

/**
 * Reihenfolge der Projekte in playwright.config.ts: das längste zuerst, damit es nicht als letztes beginnt und den Teil
 * verlängert. Eine Gruppe von „mit-daten“ zählt mit ihrer längsten Datei.
 */
export function rang(laufzeiten: Laufzeiten, gruppen: Readonly<Record<Gruppe, readonly string[]>>, projekt: string): number {
  if (istGruppe(projekt)) return -Math.max(0, ...gruppen[projekt].map((datei) => messungDatei(laufzeiten, datei).spanne));
  return -messung(laufzeiten, projekt).spanne;
}

/** Geschätzte Sekunden eines Teils ab dem Start von Playwright */
export function schaetzeTeil(laufzeiten: Laufzeiten, gruppen: Readonly<Record<Gruppe, readonly string[]>>, projekte: readonly string[]): number {
  const geordnet = [...projekte].sort((a, b) => rang(laufzeiten, gruppen, a) - rang(laufzeiten, gruppen, b) || a.localeCompare(b));
  const testgruppen = (projekt: string) =>
    istGruppe(projekt) ? [...gruppen[projekt]].sort().flatMap((datei) => straenge(messungDatei(laufzeiten, datei))) : straenge(messung(laufzeiten, projekt));
  const erste = geordnet.filter((projekt) => !zweitePhase(projekt)).flatMap(testgruppen);
  const zweite = geordnet.filter(zweitePhase).flatMap(testgruppen);
  const server = projekte.filter(mitServer).length + (projekte.some((projekt) => !mitServer(projekt)) ? 1 : 0);
  return SERVERSTART.basis + SERVERSTART.jeServer * server + phasendauer(erste) + phasendauer(zweite);
}

/** Verteilt die Dateien von „mit-daten“ auf die Gruppen: die längste zuerst in die Gruppe, die dadurch am kürzesten bleibt */
export function gruppiere(laufzeiten: Laufzeiten, dateien: readonly string[] = MIT_DATEN_DATEIEN): Record<Gruppe, string[]> {
  const gruppen = Object.fromEntries(MIT_DATEN.map((gruppe) => [gruppe, [] as string[]])) as Record<Gruppe, string[]>;
  for (const datei of FEST_IN_MIT_DATEN) if (dateien.includes(datei)) gruppen["mit-daten"].push(datei);
  const dauer = (gruppe: Gruppe) => schaetzeTeil(laufzeiten, gruppen, ["grundbestand", gruppe]);
  const offen = dateien
    .filter((datei) => !FEST_IN_MIT_DATEN.includes(datei))
    .sort((a, b) => messungDatei(laufzeiten, b).arbeit - messungDatei(laufzeiten, a).arbeit || a.localeCompare(b));
  for (const datei of offen) {
    let beste: { gruppe: Gruppe; sekunden: number } | undefined;
    for (const gruppe of MIT_DATEN) {
      gruppen[gruppe].push(datei);
      const sekunden = dauer(gruppe);
      gruppen[gruppe].pop();
      if (!beste || sekunden < beste.sekunden) beste = { gruppe, sekunden };
    }
    gruppen[beste!.gruppe].push(datei);
  }
  return gruppen;
}

/** Die Projekte eines Teils: seine Einheiten, dazu der Durchlauf jedes Abschnitts, den der Teil nicht selbst hat */
function mitQuellen(einheiten: readonly Projekt[]): Projekt[] {
  const quellen = einheiten.flatMap((einheit) => {
    const quelle = ABZUG_AUS[einheit as Durchlauf];
    return quelle && !einheiten.includes(quelle) ? [quelle] : [];
  });
  return [...einheiten, ...new Set(quellen)];
}

/**
 * Die kürzeste Dauer, die ein Teil haben kann: die der längsten Einheit allein, ein Abschnitt mit seinem Durchlauf, eine
 * Gruppe von „mit-daten“ mit „grundbestand“. Die Tests eines Abschnitts laufen nacheinander; liegt sie über dem Budget,
 * hilft kein weiterer Teil, nur ein neuer Abschnitt (docs/entwicklung.md, Laufzeiten der Tests).
 */
export function untergrenze(laufzeiten: Laufzeiten, gruppen: Readonly<Record<Gruppe, readonly string[]>>): number {
  const einheiten: Projekt[][] = [
    ...(Object.keys(DURCHLAEUFE) as Durchlauf[]).map((durchlauf) => mitQuellen([durchlauf])),
    ...MIT_DATEN.map((gruppe): Projekt[] => ["grundbestand", gruppe]),
  ];
  return Math.max(...einheiten.map((einheit) => schaetzeTeil(laufzeiten, gruppen, einheit)));
}

type Dauer = (einheiten: readonly Projekt[]) => number;
/** Ob eine Einheit in den Teil mit dem Index darf */
type Erlaubt = (einheit: Projekt, index: number) => boolean;

/** Jede Einheit, die längste zuerst, in den erlaubten Teil, der dadurch am kürzesten bleibt */
function ersteVerteilung(teile: Projekt[][], offen: readonly Projekt[], dauer: Dauer, erlaubt: Erlaubt): boolean {
  for (const einheit of offen) {
    let beste: { index: number; sekunden: number } | undefined;
    teile.forEach((teil, index) => {
      if (!erlaubt(einheit, index)) return;
      const sekunden = dauer([...teil, einheit]);
      if (!beste || sekunden < beste.sekunden) beste = { index, sekunden };
    });
    if (!beste) return false;
    teile[beste.index]!.push(einheit);
  }
  return true;
}

/** Einheiten aus dem längsten Teil wandern in einen anderen oder tauschen mit einer dort, solange der längere der beiden kürzer wird */
function verbessere(teile: Projekt[][], fest: ReadonlySet<Projekt>, dauer: Dauer, erlaubt: Erlaubt) {
  const dauern = teile.map(dauer);
  for (let runde = 0; runde < 1000; runde++) {
    const laengster = dauern.indexOf(Math.max(...dauern));
    const von = teile[laengster]!;
    let besser: { nach: number; neuVon: Projekt[]; neuNach: Projekt[]; max: number } | undefined;
    for (const einheit of von.filter((einheit) => !fest.has(einheit))) {
      const ohne = von.filter((andere) => andere !== einheit);
      teile.forEach((ziel, nach) => {
        if (nach === laengster || !erlaubt(einheit, nach)) return;
        const kandidaten: [Projekt[], Projekt[]][] = [[ohne, [...ziel, einheit]]];
        for (const tausch of ziel.filter((andere) => !fest.has(andere) && erlaubt(andere, laengster)))
          kandidaten.push([
            [...ohne, tausch],
            [...ziel.filter((andere) => andere !== tausch), einheit],
          ]);
        for (const [neuVon, neuNach] of kandidaten) {
          const max = Math.max(dauer(neuVon), dauer(neuNach));
          if (max < dauern[laengster]! - 0.5 && (!besser || max < besser.max)) besser = { nach, neuVon, neuNach, max };
        }
      });
    }
    if (!besser) return;
    teile[laengster] = besser.neuVon;
    teile[besser.nach] = besser.neuNach;
    dauern[laengster] = dauer(besser.neuVon);
    dauern[besser.nach] = dauer(besser.neuNach);
  }
}

export const FAMILIEN = [...new Set([...QUELLEN].map(familie))].filter(Boolean).sort();

/**
 * Ein Abschnitt eines Durchlaufs aus GEMEINSAM nur in den Teil, in dem schon die anderen Abschnitte liegen: Jeder Teil mit
 * einem von ihnen führt den Durchlauf aus (mitQuellen), verteilt liefe dessen Einrichtung mehrmals
 */
function beiGeschwistern(teile: readonly Projekt[][], einheit: Projekt, index: number): boolean {
  const quelle = ABZUG_AUS[einheit as Durchlauf];
  if (!quelle || !Object.hasOwn(GEMEINSAM, quelle)) return true;
  return teile.every((teil, andere) => andere === index || !teil.some((projekt) => projekt !== einheit && ABZUG_AUS[projekt as Durchlauf] === quelle));
}

/** Jede Aufteilung von `frei` Teilen auf die Familien (je mindestens einer) und Teile ohne Abschnitte */
function artenDerTeile(frei: number): string[][] {
  const ergebnis: string[][] = [];
  const weiter = (index: number, bisher: string[]) => {
    if (index === FAMILIEN.length) {
      if (bisher.length <= frei) ergebnis.push([...new Array<string>(frei - bisher.length).fill(""), ...bisher]);
      return;
    }
    for (let k = 1; bisher.length + k <= frei; k++) weiter(index + 1, [...bisher, ...new Array<string>(k).fill(FAMILIEN[index]!)]);
  };
  weiter(0, []);
  return ergebnis;
}

/**
 * Die Projekte je Teil. Jede Gruppe von „mit-daten“ bekommt einen eigenen Teil mit „grundbestand“. Die übrigen Teile
 * nehmen entweder die Abschnitte einer Familie (eines Durchlaufs samt diesem) oder die anderen Durchläufe (mit `GEMEINSAM`) und
 * „ohne-daten“: Neben anderen Servern oder Abschnitten anderer Familien brauchten die langen Abschnitte in der CI bis zum
 * Vierfachen (Läufe 50455369663, 50457068140 und 50458997146), unter sich so lange wie gemessen. Gewählt wird die
 * Zahl der Teile je Familie, bei der der längste Teil am kürzesten ist. Ein Abschnitt bringt seinen Durchlauf mit, wenn der Teil ihn noch nicht hat: Der läuft dann in
 * mehreren Teilen. Nach der ersten Verteilung wandern oder tauschen Einheiten (verbessere); die erste Verteilung sieht
 * nicht, dass eine spät gelegte Einheit ohne Abhängigkeit die Abschnitte im Teil warten lässt.
 */
export function zuschneiden(anzahl: number, laufzeiten: Laufzeiten = ladeLaufzeiten()): { teile: Projekt[][]; gruppen: Record<Gruppe, string[]> } {
  // Je Gruppe von „mit-daten“, je Familie und für die übrigen Durchläufe mit „ohne-daten“ ein Teil
  const mindestens = MIT_DATEN.length + FAMILIEN.length + 1;
  if (!Number.isInteger(anzahl) || anzahl < mindestens) throw new Error(`Mindestens ${mindestens} E2E-Teile, nicht ${anzahl}`);
  const gruppen = gruppiere(laufzeiten);
  const dauer: Dauer = (einheiten) => schaetzeTeil(laufzeiten, gruppen, mitQuellen(einheiten));
  const fest = new Set<Projekt>(["grundbestand", ...MIT_DATEN]);
  // Ein Durchlauf aus GEMEINSAM kommt nur mit seinen Abschnitten (mitQuellen, beiGeschwistern), nicht als eigene Einheit
  const offen: Projekt[] = [...(Object.keys(DURCHLAEUFE) as Durchlauf[]).filter((durchlauf) => !Object.hasOwn(GEMEINSAM, durchlauf)), "ohne-daten"];
  offen.sort((a, b) => messung(laufzeiten, b).arbeit - messung(laufzeiten, a).arbeit || a.localeCompare(b));

  let beste: { teile: Projekt[][]; max: number } | undefined;
  for (const arten of artenDerTeile(anzahl - MIT_DATEN.length)) {
    // Je Teil nach denen für „mit-daten“ eine Familie (Abschnitte eines Durchlaufs) oder keine; „ohne-daten“ nie zu
    // „grundbestand“, das auf dem gemeinsamen Hauptserver das Konto anlegt
    const art = (index: number) => (index < MIT_DATEN.length ? "" : arten[index - MIT_DATEN.length]!);
    const teile: Projekt[][] = Array.from({ length: anzahl }, (_, index) => (index < MIT_DATEN.length ? ["grundbestand", MIT_DATEN[index]!] : []));
    const erlaubt: Erlaubt = (einheit, index) =>
      art(index) === familie(einheit) && !(einheit === "ohne-daten" && index < MIT_DATEN.length) && beiGeschwistern(teile, einheit, index);
    if (!ersteVerteilung(teile, offen, dauer, erlaubt)) continue;
    verbessere(teile, fest, dauer, erlaubt);
    const max = Math.max(...teile.map(dauer));
    if (!beste || max < beste.max - 0.5) beste = { teile, max };
  }
  return { teile: beste!.teile.map(mitQuellen), gruppen };
}

/** Projekte des Teils aus E2E_TEIL: `<k>/<n>` (der k-te von n zugeschnittenen) oder ein Name aus NACHTLAUF_TEILE; ohne Angabe alle */
export function projekteFuerTeil(teil = process.env.E2E_TEIL): readonly Projekt[] | undefined {
  if (!teil) return undefined;
  const nummer = /^(\d+)\/(\d+)$/.exec(teil);
  if (nummer) {
    const [k, n] = [Number(nummer[1]), Number(nummer[2])];
    if (k < 1 || k > n) throw new Error(`E2E_TEIL „${teil}“: Teil ${k} außerhalb von 1..${n}`);
    return zuschneiden(n).teile[k - 1];
  }
  if (Object.hasOwn(NACHTLAUF_TEILE, teil)) return NACHTLAUF_TEILE[teil as NachtlaufTeil];
  throw new Error(`E2E_TEIL „${teil}“ unbekannt, erlaubt: <k>/<n> oder ${Object.keys(NACHTLAUF_TEILE).join(", ")}`);
}
