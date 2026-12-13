import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseSync, Visitor } from "oxc-parser";

/*
 * Cent-Spalten sind bigint mit mode: "number" (#2587): integer endet bei 2.147.483.647 Cent, also bei rund 21,4 Mio. € je
 * Wert, und ohne mode: "number" gäbe Drizzle den bigint als Text zurück. Geprüft wird die Spaltendefinition in schema.ts:
 * Eine Kette, die mit `.$type<Cents>()` endet, muss bei `bigint` beginnen und in dessen Optionsobjekt `mode: "number"`
 * tragen, gleich welche Aufrufe dazwischen stehen (`integer("x").notNull().$type<Cents>()` fällt auf). Läuft mit
 * `bun run lint`.
 */

const SCHEMA = fileURLToPath(new URL("../../apps/web/src/server/db/schema.ts", import.meta.url));

type Knoten = {
  type: string;
  start: number;
  end: number;
  name?: string;
  /** Bei einer Eigenschaft der Knoten des Werts, bei einem Literal der Wert selbst */
  value?: Knoten | string | number | boolean | null;
  callee?: Knoten;
  object?: Knoten;
  property?: Knoten;
  key?: Knoten;
  arguments?: Knoten[];
  properties?: Knoten[];
  typeArguments?: Knoten | null;
};

/** Der Aufruf, mit dem die Kette beginnt: `integer("x").notNull().$type<Cents>()` → `integer("x")` */
function wurzelAufruf(knoten: Knoten): Knoten | null {
  if (knoten.type !== "CallExpression") return null;
  const callee = knoten.callee;
  if (callee?.type === "Identifier") return knoten;
  if (callee?.type !== "MemberExpression" || !callee.object) return null;
  return wurzelAufruf(callee.object);
}

/** `{ mode: "number" }` im Optionsobjekt des Spaltenaufrufs? */
function hatModeNumber(wurzel: Knoten): boolean {
  return (
    wurzel.arguments?.some(
      (argument) =>
        argument.type === "ObjectExpression" &&
        argument.properties?.some((p) => p.key?.name === "mode" && typeof p.value === "object" && p.value?.value === "number"),
    ) ?? false
  );
}

export type CentSpaltenBefund = { start: number; wurzel: string; mode: boolean };

/** Zeichenposition, Wurzelfunktion und ob `mode: "number"` steht, für Cent-Spalten, die keine bigint-Zahl sind */
export function centSpaltenOhneBigint(code: string): CentSpaltenBefund[] {
  const befunde: CentSpaltenBefund[] = [];
  new Visitor({
    CallExpression: (node) => {
      const knoten = node as unknown as Knoten;
      if (knoten.callee?.type !== "MemberExpression" || knoten.callee.property?.name !== "$type" || !knoten.typeArguments) return;
      // Nur eine Spalte, deren eigener Typ Cents ist; ein jsonb mit Cents darin bleibt JSON
      const typ = code.slice(knoten.typeArguments.start + 1, knoten.typeArguments.end - 1);
      if (!/^\s*Cents(\s*\[\s*\])?(\s*\|\s*(null|undefined))*\s*$/.test(typ)) return;
      const wurzel = wurzelAufruf(knoten);
      const name = wurzel?.callee?.name;
      if (!wurzel || !name) return;
      const mode = hatModeNumber(wurzel);
      if (name !== "bigint" || !mode) befunde.push({ start: knoten.start, wurzel: name, mode });
    },
  }).visit(parseSync("schema.ts", code).program);
  return befunde;
}

if (import.meta.main) {
  const code = readFileSync(SCHEMA, "utf8");
  const befunde = centSpaltenOhneBigint(code);
  for (const befund of befunde) {
    const zeile = code.slice(0, befund.start).split("\n").length;
    const art = befund.wurzel === "bigint" ? 'als bigint ohne mode: "number"' : `als ${befund.wurzel}`;
    console.error(
      `apps/web/src/server/db/schema.ts:${zeile}  Cent-Spalte ${art}: Cent-Beträge sind bigint mit mode: "number", damit ein Wert nicht bei 21,4 Mio. € endet und als Zahl ankommt (#2587).`,
    );
  }
  if (befunde.length > 0) {
    console.error(`\nCent-Spalten: ${befunde.length} ${befunde.length === 1 ? "Verstoß" : "Verstöße"}`);
    process.exit(1);
  }
}
