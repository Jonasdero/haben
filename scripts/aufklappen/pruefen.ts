import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type Allowed, allowedList, excessFindings, removableEntries } from "../altstellen/altstellen.ts";
import { ERLAUBT, nativesAufklappen } from "./regel.ts";

/*
 * Prüft apps/web/src/**\/*.tsx auf natives Aufklappen (regel.ts). Läuft mit `bun run lint`: Fehler für neue Stellen, die nicht in
 * altstellen.json stehen, Hinweise ohne Abbruch für geräumte. `--aufraeumen` nimmt geräumte Stellen aus altstellen.json.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const listFile = fileURLToPath(new URL("altstellen.json", import.meta.url));

function tsxDateien(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxDateien(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

const gefunden = Object.fromEntries(
  tsxDateien(join(root, "apps/web/src"))
    .map((file) => relative(root, file))
    .filter((file) => file !== ERLAUBT)
    .map((file) => [file, nativesAufklappen(readFileSync(join(root, file), "utf8"))]),
);
const erlaubt: Allowed = JSON.parse(readFileSync(listFile, "utf8"));

if (process.argv.includes("--aufraeumen")) {
  writeFileSync(listFile, `${JSON.stringify(allowedList(gefunden, erlaubt), null, 2)}\n`);
} else {
  for (const { file, declaration } of removableEntries(gefunden, erlaubt))
    console.log(`Hinweis: ${file}  ${declaration} ist geräumt, bun scripts/aufklappen/pruefen.ts --aufraeumen`);
  const fehler = excessFindings(gefunden, erlaubt);
  for (const { file, line, declaration } of fehler) console.error(`${file}:${line}  ${declaration}`);
  if (fehler.length > 0) {
    console.error(
      `\nAufklappen: ${fehler.length} ${fehler.length === 1 ? "Stelle" : "Stellen"} mit nativem Aufklappen. Statt <details> oder einem Dreieck: EinklappAbschnitt oder Accordion, Hinweis am Feld, Liste nach Anzahl (DESIGN.md, Aufklappen).`,
    );
    process.exit(1);
  }
}
