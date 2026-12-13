import { groupNumber } from "@haben/core";
import { type ReactNode, useState } from "react";
import {
  alternativenImBlock,
  einheitenAus,
  type GliederungsStand,
  gruppenLagen,
  linesAusZeilen,
  setztBlockFort,
  tauscheUntereinander,
  verschiebeZeilen,
  type Zeile,
  zeilenAus,
} from "../lib/positionszeilen.ts";
import { SortableBlock, SortableList, type SortableListBlock, useSortableList } from "../lib/use-sortable-list.tsx";
import { LineHeader, RemoveButton } from "./LineHeader.tsx";
import { LineHeading, LineSubtotal } from "./LineLayout.tsx";
import { LineHandle } from "./LineHandle.tsx";

/*
 * Positionen mit Gruppen (#2259), für Rechnung, Angebot und wiederkehrende Rechnung: Überschrift und Zwischensumme
 * stehen als eigene Zeilen (lib/positionszeilen.ts). Der Griff an der Überschrift verschiebt die ganze Gruppe, der an
 * einer Position nur sie; die Zwischensumme bleibt das Ende ihrer Gruppe.
 */

type Position = GliederungsStand & { key: number };

export function LineRows<L extends Position>(props: {
  lines: L[];
  setLines: (update: (prev: L[]) => L[]) => void;
  /** Nummern wie auf dem Blatt (1, 2.1, im Angebot 2.1a), für Griff und Zeile */
  nummern: readonly string[];
  /** Gegliedert nummeriert: die Nummer der Gruppe vor ihrer Überschrift */
  grouped: boolean;
  /** Zwischensumme je Position wie auf dem Blatt; NaN, solange eine Position davor unvollständig ist */
  subtotals: (number | null)[];
  /** Betrag der Zwischensumme in der Währung des Belegs; ohne Angabe in Euro */
  formatAmount?: (cents: number) => string;
  /** Position i gehört zum Block davor (im Angebot Alternativen unter ihrer Hauptposition) */
  continuesLine?: (lines: L[], index: number) => boolean;
  updateHeading: (key: number, heading: string) => void;
  /** Überschrift oder Zwischensumme einer Position entfernen; der Knopf steht am Ende ihrer Zeile */
  removeLayout: (key: number, was: "ueberschrift" | "zwischensumme") => void;
  /** Eine Position, `griff` vorn in der Zeile */
  renderLine: (line: L, index: number, griff: ReactNode) => ReactNode;
  /** Unter einem Block, der mit Position `index` beginnt (im Angebot „Alternative hinzufügen“) */
  unterBlock?: (index: number) => ReactNode;
}) {
  const { lines, setLines, nummern } = props;
  const zeilen = zeilenAus(lines);
  const sortierung = useSortableList({
    items: zeilen,
    keyOf: (zeile) => `${zeile.art}-${lines[zeile.line]!.key}`,
    setItems: (update) => setLines((prev) => linesAusZeilen(prev, update(zeilenAus(prev))) ?? prev),
    continuesBlock: (list, i) => setztBlockFort(list, i, (line) => props.continuesLine?.(lines, line) ?? false),
    // Was die Gliederung bräche (eine Gruppe ohne Position), bleibt, wie es war
    verschieben: (list, blocks, from, to) => {
      const next = verschiebeZeilen(list, blocks, from, to);
      return linesAusZeilen(lines, next) ? next : list;
    },
    ansageNach: ansage,
    // Am Griff der Überschrift wandert die ganze Gruppe schon beim Ziehen sichtbar mit
    einheiten: (list, blocks) => einheitenAus(list, blocks).einheiten,
  });
  // Mit nur einem Block aus Positionen (im Angebot auch Hauptposition mit Alternativen) gibt es nichts zu verschieben, auch
  // wenn Überschrift und Zwischensumme eigene Zeilen sind
  const mitGriff = lines.filter((_, i) => i === 0 || !props.continuesLine?.(lines, i)).length > 1;
  // Einheit je Block, damit „Nach unten“ an der letzten Gruppe gesperrt ist
  const { einheiten, einheitVon } = einheitenAus(zeilen, sortierung.blocks);
  // Rahmen um eine Gruppe, von der Überschrift bis zur Zwischensumme (#2343): nur um die, auf deren Überschrift gezeigt
  // wird oder in der der Fokus steht, und beim Ziehen (dann ist sie ein Block, „ganz“). Dauernd gezeigt las er sich als
  // Gestaltung, nicht als „zieht mit“ (#355)
  const lagen = gruppenLagen(zeilen, sortierung.blocks);
  const [gezeigt, setGezeigt] = useState<number | null>(null);
  const rahmen = (index: number) => {
    const lage = lagen[index];
    return lage && (lage === "ganz" || einheitVon[index] === gezeigt) ? `gruppe gruppe-${lage}` : undefined;
  };
  return (
    <SortableList list={sortierung}>
      {sortierung.blocks.map((block) => (
        <SortableBlock key={block.id} list={sortierung} block={block} className={rahmen(block.index)}>
          {(griff) => {
            const { vorne, alternativen, danach } = alternativenImBlock(zeilen.slice(block.start, block.start + block.length));
            const zeigen = (zeile: Zeile, griffKnopf: ReactNode) =>
              zeile.art === "position" ? (
                props.renderLine(lines[zeile.line]!, zeile.line, griffKnopf)
              ) : (
                <OutlineRow
                  key={`${zeile.art}${lines[zeile.line]!.key}`}
                  {...props}
                  zeile={zeile}
                  griff={griffKnopf ?? (mitGriff && <span className="griff-platz" aria-hidden="true" />)}
                  zeigen={(an) => setGezeigt(an ? einheitVon[block.index]! : null)}
                />
              );
            // Kein Griff an der Zwischensumme und an einer Überschrift ohne Text, die noch keine Gruppe ist
            const ersterGriff = (zeile: Zeile) =>
              mitGriff && zeile.art !== "zwischensumme" && !zeile.leer ? (
                <LineHandle
                  list={sortierung}
                  block={block}
                  griff={griff}
                  name={griffName(zeilen, block, lines, nummern)}
                  ganzUnten={zeile.art === "ueberschrift" ? einheitVon[block.index] === einheiten.length - 1 : undefined}
                  gruppe={zeile.art === "ueberschrift"}
                />
              ) : null;
            return [
              ...vorne.map((zeile, i) => zeigen(zeile, i === 0 ? ersterGriff(zeile) : null)),
              // Ab zwei Alternativen lassen sie sich untereinander tauschen; eine einzelne steht ohne Griff, „1a“ bündig mit
              // ihren Feldern (#355)
              alternativen.length > 1 ? (
                <Alternativen
                  key="alternativen"
                  lines={lines}
                  setLines={setLines}
                  alternativen={alternativen}
                  nummern={nummern}
                  zeilen={danach}
                  zeigen={zeigen}
                />
              ) : (
                danach.map((zeile) => zeigen(zeile, null))
              ),
              zeilen[block.start]!.art === "position" && props.unterBlock?.(zeilen[block.start]!.line),
            ];
          }}
        </SortableBlock>
      ))}
    </SortableList>
  );
}

/**
 * Die Alternativen einer Hauptposition im Angebot als eigene Liste im Block: Ihr Griff tauscht sie untereinander (Ziehen
 * oder „Nach oben“/„Nach unten“), die Hauptposition und andere Blöcke erreichen sie nicht. Die Nummern (1a, 1b) folgen
 * der Reihenfolge; eine Zwischensumme wandert mit ihrer Position (#355)
 */
function Alternativen<L extends Position>(props: {
  lines: L[];
  setLines: (update: (prev: L[]) => L[]) => void;
  /** Indizes der Alternativen in `lines`, in ihrer Reihenfolge */
  alternativen: number[];
  nummern: readonly string[];
  /** Zeilen der Alternativen im Block, je Alternative ihre Position und ihre Zwischensumme */
  zeilen: Zeile[];
  zeigen: (zeile: Zeile, griff: ReactNode) => ReactNode;
}) {
  const { lines, alternativen, nummern } = props;
  const keys = alternativen.map((i) => lines[i]!.key);
  const sortierung = useSortableList({
    items: keys,
    keyOf: (key) => key,
    setItems: (update) => props.setLines((prev) => tauscheUntereinander(prev, new Set(keys), update)),
    ansageNach: (next, moved) => `Verschoben, jetzt Alternative ${next.indexOf(moved) + 1} von ${next.length}`,
  });
  return (
    <SortableList list={sortierung}>
      {sortierung.blocks.map((block) => {
        const line = alternativen[block.start]!;
        return (
          <SortableBlock key={block.id} list={sortierung} block={block}>
            {(griff) =>
              props.zeilen
                .filter((zeile) => zeile.line === line)
                .map((zeile) =>
                  props.zeigen(
                    zeile,
                    zeile.art === "position" ? <LineHandle list={sortierung} block={block} griff={griff} name={`Alternative ${nummern[line]}`} /> : null,
                  ),
                )
            }
          </SortableBlock>
        );
      })}
    </SortableList>
  );
}

/** Überschrift oder Zwischensumme als eigene Zeile; das Zeigen auf eine Überschrift zeigt den Rahmen ihrer Gruppe */
function OutlineRow(props: {
  zeile: Zeile;
  lines: readonly (GliederungsStand & { key: number })[];
  nummern: readonly string[];
  grouped: boolean;
  subtotals: (number | null)[];
  formatAmount?: (cents: number) => string;
  updateHeading: (key: number, heading: string) => void;
  removeLayout: (key: number, was: "ueberschrift" | "zwischensumme") => void;
  /** Griff oder sein freier Platz */
  griff: ReactNode;
  zeigen: (an: boolean) => void;
}) {
  const { zeile, nummern } = props;
  const line = props.lines[zeile.line]!;
  if (zeile.art === "zwischensumme") {
    return (
      <div className="line-row line-subtotal-row">
        <LineSubtotal amount={props.subtotals[zeile.line] ?? null} format={props.formatAmount} />
        <RemoveButton
          name={`Zwischensumme nach Position ${nummern[zeile.line]} entfernen`}
          tip="Zwischensumme entfernen"
          onClick={() => props.removeLayout(line.key, "zwischensumme")}
        />
      </div>
    );
  }
  const nummer = props.grouped && !zeile.leer ? groupNumber(nummern[zeile.line]!) : null;
  return (
    <div
      className="line-row line-group-head"
      onPointerEnter={() => props.zeigen(true)}
      onPointerLeave={() => props.zeigen(false)}
      onFocus={() => props.zeigen(true)}
      onBlur={() => props.zeigen(false)}
    >
      {/* Griff und Nummer: in Rechnung und Angebot in der Linie über dem Feld, sonst vorn in der Reihe; dort bleibt ohne Griff
          sein Platz frei, damit das Feld bündig mit den Positionen steht */}
      <LineHeader griff={props.griff} nummer={props.grouped ? nummer : undefined} />
      <LineHeading nummer={nummern[zeile.line]!} lineKey={line.key} value={line.heading ?? ""} onChange={(heading) => props.updateHeading(line.key, heading)} />
      <RemoveButton
        name={`Überschrift über Position ${nummern[zeile.line]} entfernen`}
        tip="Überschrift entfernen"
        onClick={() => props.removeLayout(line.key, "ueberschrift")}
      />
    </div>
  );
}

/** Name des Griffs: „Gruppe „Website““ an der Überschrift, sonst die Positionen des Blocks */
function griffName(zeilen: Zeile[], block: SortableListBlock, lines: readonly GliederungsStand[], nummern: readonly string[]): string {
  const erste = zeilen[block.start]!;
  if (erste.art === "ueberschrift") {
    const text = lines[erste.line]!.heading?.trim();
    return text ? `Gruppe „${text}“` : "Gruppe";
  }
  const letzte = zeilen[block.start + block.length - 1]!;
  return block.length > 1 ? `Positionen ${nummern[erste.line]} bis ${nummern[letzte.line]}` : `Position ${nummern[erste.line]}`;
}

/** Satz für Screenreader: wo die Position oder Gruppe jetzt steht, gezählt in Positionen */
function ansage(next: Zeile[], moved: Zeile, length: number): string {
  const anzahl = next.filter((z) => z.art === "position").length;
  const start = next.indexOf(moved);
  const von = next.slice(0, start).filter((z) => z.art === "position").length + 1;
  if (moved.art === "ueberschrift") return `Gruppe verschoben, beginnt jetzt bei Position ${von} von ${anzahl}`;
  // Eine Zwischensumme im Block (Hauptposition, Zwischensumme, Alternative) zählt nicht als Position
  const positionen = next.slice(start, start + length).filter((z) => z.art === "position").length;
  return positionen > 1 ? `Verschoben, jetzt Position ${von} bis ${von + positionen - 1} von ${anzahl}` : `Verschoben, jetzt Position ${von} von ${anzahl}`;
}
