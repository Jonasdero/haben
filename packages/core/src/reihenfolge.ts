/*
 * Reihenfolge einer Liste, die sich in Blöcken verschieben lässt (#358): Positionen eines Belegs, im Angebot eine
 * Hauptposition mit ihren Alternativen als ein Block. Ein Block wandert immer ganz, nichts landet in seiner Mitte.
 */

export interface ListBlock {
  /** Index des ersten Elements */
  start: number;
  length: number;
}

/** Blöcke einer Liste mit `count` Elementen; `continuesBlock(i)`: Element i gehört zum Block davor */
export function listBlocks(count: number, continuesBlock: (index: number) => boolean): ListBlock[] {
  const starts = Array.from({ length: count }, (_, i) => i).filter((i) => i === 0 || !continuesBlock(i));
  return starts.map((start, k) => ({ start, length: (starts[k + 1] ?? count) - start }));
}

/** Block `from` so verschieben, dass er danach der Block `to` ist; dieselbe Liste, wenn sich nichts ändert */
export function moveBlock<T>(items: T[], blocks: ListBlock[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= blocks.length || to >= blocks.length) return items;
  const groups = blocks.map((b) => items.slice(b.start, b.start + b.length));
  const [moved] = groups.splice(from, 1);
  groups.splice(to, 0, moved!);
  return groups.flat();
}
