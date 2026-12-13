import type { Griff, SortableList, SortableListBlock } from "../lib/use-sortable-list.tsx";
import { MoreActionsMenu } from "./MoreActionsMenu.tsx";

/**
 * Griff vorn an einer Position (#358): Ziehen verschiebt die Position, ein Klick, Enter oder Leertaste öffnet „Nach oben“
 * und „Nach unten“. Bei einem Block (Hauptposition mit Alternativen im Angebot) steht er an der ersten Zeile und
 * verschiebt alle; die übrigen Zeilen bekommen einen leeren Platz, damit die Felder bündig bleiben. An der Überschrift
 * einer Gruppe verschiebt er die Gruppe (#2259), das Menü sagt dann „Gruppe nach oben“; `name` sagt, was er verschiebt
 * („Positionen 1 bis 1a“).
 */
export function LineHandle({
  list,
  block,
  griff,
  name,
  ganzUnten = block.index === list.blocks.length - 1,
  gruppe = false,
}: {
  list: SortableList;
  block: SortableListBlock;
  griff: Griff | null;
  name: string;
  /** Nichts mehr darunter, wohin er wandern könnte; eine Gruppe steht mit ihren Positionen ganz unten (#2259) */
  ganzUnten?: boolean;
  /** Griff einer Überschrift: Er nimmt die ganze Gruppe mit, das sagt auch das Menü */
  gruppe?: boolean;
}) {
  if (!griff) return <span aria-hidden="true" />;
  return (
    <MoreActionsMenu
      label={`${name} verschieben`}
      icon="grip"
      ghost
      schwebend
      griff={griff}
      items={[
        {
          key: "hoch",
          label: gruppe ? "Gruppe nach oben" : "Nach oben",
          icon: "arrow-up",
          disabled: block.index === 0,
          onSelect: () => list.move(block.index, block.index - 1),
        },
        {
          key: "runter",
          label: gruppe ? "Gruppe nach unten" : "Nach unten",
          icon: "arrow-down",
          disabled: ganzUnten,
          onSelect: () => list.move(block.index, block.index + 1),
        },
      ]}
    />
  );
}
