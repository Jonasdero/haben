/**
 * Schreibt packages/core/src/finanzaemter.json aus der Finanzamtsliste von ELSTER neu (liste.ts):
 *   curl -fsS --create-dirs -o .cache/Finanzamtsdaten.xlsx https://download.elster.de/download/schnittstellen/Finanzamtsdaten.xlsx
 *   bun scripts/finanzaemter/auszug.ts .cache/Finanzamtsdaten.xlsx packages/core/src/finanzaemter.json
 * Ob die Datei noch zum Stand bei ELSTER passt, prüft der Workflow „Jahreswerte prüfen“ (scripts/jahreswerte/finanzaemter.ts).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { finanzamtslisteJson, leseFinanzamtsliste } from "./liste.ts";

const [xlsx, out] = process.argv.slice(2);
if (!xlsx || !out) throw new Error("Aufruf: bun scripts/finanzaemter/auszug.ts <Finanzamtsdaten.xlsx> <Ausgabe.json>");
const liste = leseFinanzamtsliste(new Uint8Array(readFileSync(xlsx)));
writeFileSync(out, finanzamtslisteJson(liste));
console.log(`${Object.keys(liste.finanzaemter).length} Finanzämter, Stand ${liste.stand}`);
