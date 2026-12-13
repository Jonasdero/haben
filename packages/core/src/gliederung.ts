// Gliederung der Positionen auf dem Blatt (#2084): Überschrift über einer Position, Zwischensumme danach
import { alternativeMain, chosenLines, type QuoteLineKind } from "./angebotspositionen.ts";
import { listBlocks } from "./reihenfolge.ts";

/** Was eine Position zur Gliederung trägt; ausgeblendete Preise brauchen hier nichts */
export interface LineLayout {
  /** Überschrift über der Position; leer oder fehlend = keine */
  heading?: string;
  /** Zwischensumme nach der Position */
  subtotalAfter?: boolean;
  /** Art im Angebot; die Überschrift einer Alternative beginnt keine Gruppe, sie gehört zu ihrer Hauptposition (2.1a) */
  kind?: string | null;
}

/** Eine Überschrift beginnt eine Gruppe, die einer Alternative nicht: Die gehört zur Gruppe ihrer Hauptposition (2.1a) */
const startsGroup = (line: LineLayout): boolean => Boolean(line.heading?.trim()) && line.kind !== "alternative";

/**
 * Zwischensummen: nach jeder Position mit subtotalAfter die Summe ihrer Beträge seit der vorigen Zwischensumme, sonst
 * seit der ersten Position, auch ausgeblendeter. amount nennt den Betrag, wie ihn die Spalte zeigt; counts lässt
 * Positionen aus, die nicht zur Summe gehören (im Angebot optionale und alternative). null, wo keine steht. Gegliedert
 * nummeriert (#2259) beginnt eine Überschrift von vorn: Die Zwischensumme einer Gruppe zählt ab ihrer Überschrift.
 */
export function lineSubtotals<L extends LineLayout>(
  lines: readonly L[],
  amount: (line: L) => number,
  counts: (line: L) => boolean = () => true,
  grouped = false,
): (number | null)[] {
  // Ein Block endet mit seiner Zwischensumme, gegliedert beginnt auch eine Überschrift einen neuen
  const blocks = listBlocks(lines.length, (i) => !lines[i - 1]!.subtotalAfter && !(grouped && startsGroup(lines[i]!)));
  return blocks.flatMap(({ start, length }) => {
    const block = lines.slice(start, start + length);
    const sum = block.reduce((total, line) => (counts(line) ? total + amount(line) : total), 0);
    return block.map((line) => (line.subtotalAfter ? sum : null));
  });
}

/** Paket der E-Rechnung aus Positionen ohne Preis */
export interface PriceBundle {
  /** Indizes der Positionen, aufsteigend */
  lines: number[];
  /** Im selben Block steht ein Paket zu einem anderen Steuersatz; der Name nennt dann den Satz */
  sharesBlock: boolean;
}

/**
 * Pakete der E-Rechnung: Eine Position nach EN 16931 hat eine Steuerkategorie mit Satz, einen Einzelpreis und einen
 * Betrag (BT-151 und BT-152, BT-146, BT-131; Regeln BR-CO-04, BR-26, BR-24) und ist entweder berechnet oder
 * gutgeschrieben; Positionen ohne Preis stehen dort deshalb gebündelt als Pauschale. Ein Paket sind die Positionen, die
 * bundled nennt, mit demselben Steuersatz und derselben Richtung (Einzelpreis negativ = Gutschrift, etwa in einer
 * Rechnungskorrektur) in einem Block: Er endet mit der Position mit Zwischensumme, eine Überschrift beginnt einen neuen,
 * damit jedes Paket unter genau einer steht. Geordnet nach ihrer ersten Position. Steht eine Position allein in ihrem
 * Paket, nennt die E-Rechnung ihren Betrag.
 */
export function priceBundles<L extends LineLayout & { taxRate: number; unitPrice: number }>(lines: readonly L[], bundled: (line: L) => boolean): PriceBundle[] {
  // Je Block: Steuersatz und Richtung → Indizes, in der Reihenfolge der ersten Position
  const blocks: Map<string, { rate: number; lines: number[] }>[] = [new Map()];
  lines.forEach((line, i) => {
    if (line.heading?.trim()) blocks.push(new Map());
    const block = blocks.at(-1)!;
    const key = `${line.taxRate}${line.unitPrice < 0 ? "-" : "+"}`;
    if (bundled(line)) block.set(key, { rate: line.taxRate, lines: [...(block.get(key)?.lines ?? []), i] });
    if (line.subtotalAfter) blocks.push(new Map());
  });
  return blocks.flatMap((block) => {
    const bundles = [...block.values()];
    const severalRates = new Set(bundles.map((bundle) => bundle.rate)).size > 1;
    return bundles.map((bundle) => ({ lines: bundle.lines, sharesBlock: severalRates }));
  });
}

/**
 * Positionen nach einer Auswahl, etwa der des Kunden im Angebot: Eine weggefallene Position gibt ihre Überschrift an die
 * nächste bleibende Position ihres Abschnitts weiter (bis zur nächsten Überschrift) und ihre Zwischensumme an die vorige
 * bleibende Position ihres Blocks (seit der vorigen Zwischensumme). Bleibt dort keine, fällt sie mit weg.
 */
export function keepLayout<L extends LineLayout>(lines: readonly L[], kept: (line: L) => boolean): L[] {
  const result: L[] = [];
  let pendingHeading: string | null = null;
  // Letzte bleibende Position des laufenden Blocks; null nach einer Zwischensumme
  let lastInBlock: number | null = null;
  for (const line of lines) {
    const heading = line.heading?.trim() ?? "";
    // Eine neue Überschrift beginnt einen Abschnitt; eine noch nicht vergebene aus dem alten fällt weg
    if (heading) pendingHeading = null;
    if (kept(line)) {
      result.push(!heading && pendingHeading ? { ...line, heading: pendingHeading } : { ...line });
      pendingHeading = null;
      lastInBlock = line.subtotalAfter ? null : result.length - 1;
      continue;
    }
    if (heading) pendingHeading = heading;
    if (line.subtotalAfter) {
      if (lastInBlock !== null) result[lastInBlock] = { ...result[lastInBlock]!, subtotalAfter: true };
      lastInBlock = null;
    }
  }
  return result;
}

/**
 * Positionen des Auftrags nach der Auswahl des Kunden im Angebot, mit ihrer Gliederung: Eine gewählte Alternative tritt
 * mit Überschrift und Zwischensumme an die Stelle ihrer Hauptposition; für die übrigen nicht gewählten Positionen gilt
 * keepLayout. Überall, wo Positionen nach der Auswahl wegfallen (Auftragsbestätigung, Lieferschein, Rechnung).
 */
export function chosenWithLayout<L extends LineLayout & { position: number; kind: QuoteLineKind | null }>(lines: L[], choices: number[]): L[] {
  const chosen = new Set(chosenLines(lines, choices).map((line) => line.position));
  // Hauptposition → die gewählte Alternative, die an ihre Stelle tritt
  const replacedBy = new Map<number, number>();
  for (const line of lines) {
    const main = line.kind === "alternative" && chosen.has(line.position) ? alternativeMain(lines, line.position) : null;
    if (main !== null && !chosen.has(main)) replacedBy.set(main, line.position);
  }
  const mainOf = new Map([...replacedBy].map(([main, alternative]) => [alternative, lines.find((line) => line.position === main)!]));
  const handedOver = lines.map((line) => {
    if (replacedBy.has(line.position)) return { ...line, heading: "", subtotalAfter: false };
    const main = mainOf.get(line.position);
    if (!main) return line;
    return { ...line, heading: line.heading?.trim() ? line.heading : main.heading, subtotalAfter: Boolean(line.subtotalAfter || main.subtotalAfter) };
  });
  return keepLayout(handedOver, (line) => chosen.has(line.position));
}
