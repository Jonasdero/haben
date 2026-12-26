/*
 * Liest die Laufzeiten der Tests aus den Job-Logs grüner CI-Läufe auf main und schreibt sie in die Dateien, nach
 * denen die CI ihre Teile zuschneidet: apps/web/e2e/laufzeiten.json (E2E-Projekte und Dateien von „mit-daten“, für
 * e2e/zuschnitt.ts) und scripts/ci/vitest-laufzeiten.json (Vitest-Dateien, für test-teil.ts).
 *
 *   bun scripts/ci/laufzeiten.ts               die letzten drei grünen Läufe von ci.yml auf main
 *   bun scripts/ci/laufzeiten.ts <run-id> …    bestimmte Läufe
 *
 * Über mehrere Läufe zählt je Projekt und Datei der höchste Wert, damit ein Teil auch auf einem langsamen Runner im
 * Budget bleibt. Nur Läufe mit dem Zuschnitt von main nehmen: Ein Lauf, in dem Abschnitte neben anderen Servern liefen,
 * misst sie zu langsam (e2e/zuschnitt.ts).
 *
 * Braucht `gh` ab 2.97 mit Lesezugriff auf das Repository: Ohne `--allow-escape-sequences` bricht es bei den Farbcodes
 * der Logs ab. Die Logs reichen: Playwright (Reporter „list“) schreibt jede Zeile mit Projekt, Datei und Dauer, GitHub
 * stellt jeder Zeile die Uhrzeit voran; Vitest schreibt je Datei die Dauer.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

/** Sekunden: Summe der Testdauern und Zeit vom ersten Beginn bis zum letzten Ende (bei Tests nacheinander gleich) */
export interface Messwert {
  arbeit: number;
  spanne: number;
}

export interface E2eLaufzeiten {
  quelle: string;
  projekte: Record<string, Messwert>;
  /** Dateien der Gruppen von „mit-daten“, die zuschnitt.ts neu auf die Gruppen verteilt */
  mitDaten: Record<string, Messwert>;
}

export interface VitestLaufzeiten {
  quelle: string;
  /** Millisekunden je Datei, Pfad vom Wurzelordner des Repositorys */
  dateien: Record<string, number>;
}

const E2E_ZEILE = /^(\S+Z)\s+[✓✘]\s+\d+\s+\[([^\]]+)\] › e2e\/(\S+?):\d+:\d+ .*\((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/;
const VITEST_ZEILE = /^\S+Z\s+[✓×↓]\s+(\S+\.test\.tsx?)\s+\(\d+ tests?[^)]*\)(?:\s+(\d+)ms)?/;
const EINHEIT = { ms: 0.001, s: 1, m: 60 } as const;

const gerundet = (sekunden: number) => Math.round(sekunden * 10) / 10;

interface Spanne {
  von: number;
  bis: number;
  arbeit: number;
}

function merke(spannen: Map<string, Spanne>, name: string, ende: number, dauer: number) {
  const beginn = ende - dauer * 1000;
  const bisher = spannen.get(name);
  if (!bisher) spannen.set(name, { von: beginn, bis: ende, arbeit: dauer });
  else spannen.set(name, { von: Math.min(bisher.von, beginn), bis: Math.max(bisher.bis, ende), arbeit: bisher.arbeit + dauer });
}

const alsMesswerte = (spannen: Map<string, Spanne>) =>
  new Map([...spannen].map(([name, { von, bis, arbeit }]) => [name, { arbeit: gerundet(arbeit), spanne: gerundet((bis - von) / 1000) }]));

/** Messwerte je Projekt und je Datei der Projekte, deren Name mit „mit-daten“ beginnt, aus dem Log eines E2E-Jobs */
export function e2eAusLog(log: string): { projekte: Map<string, Messwert>; mitDaten: Map<string, Messwert> } {
  const projekte = new Map<string, Spanne>();
  const dateien = new Map<string, Spanne>();
  for (const roh of log.split("\n")) {
    const treffer = E2E_ZEILE.exec(stripVTControlCharacters(roh).trim());
    if (!treffer) continue;
    const [, zeit, projekt, datei, wert, einheit] = treffer;
    const ende = Date.parse(zeit!);
    const dauer = Number(wert) * EINHEIT[einheit as keyof typeof EINHEIT];
    merke(projekte, projekt!, ende, dauer);
    if (projekt!.startsWith("mit-daten")) merke(dateien, datei!, ende, dauer);
  }
  return { projekte: alsMesswerte(projekte), mitDaten: alsMesswerte(dateien) };
}

/** Millisekunden je Vitest-Datei aus dem Log eines Vitest-Jobs */
export function vitestAusLog(log: string): Map<string, number> {
  const dateien = new Map<string, number>();
  for (const roh of log.split("\n")) {
    const treffer = VITEST_ZEILE.exec(stripVTControlCharacters(roh).trim());
    if (!treffer) continue;
    const [, datei, ms] = treffer;
    // Eine Datei kann in einem Job zweimal laufen (Teil 1 prüft PDF-Funktionen auch ohne Poppler): die längere zählt
    dateien.set(datei!, Math.max(dateien.get(datei!) ?? 0, Number(ms ?? 0)));
  }
  return dateien;
}

/**
 * Führt die Werte mehrerer Jobs zusammen. Ein Projekt läuft in mehreren Teilen (der Grundbestand in jedem mit
 * „mit-daten“, ein Durchlauf vor seinen Abschnitten in jedem Teil mit einem davon): der höchste Wert zählt.
 */
export function zusammen<T>(karten: readonly Map<string, T>[], groesser: (a: T, b: T) => boolean): Record<string, T> {
  const ergebnis = new Map<string, T>();
  for (const karte of karten)
    for (const [name, wert] of karte) {
      const bisher = ergebnis.get(name);
      if (bisher === undefined || groesser(wert, bisher)) ergebnis.set(name, wert);
    }
  return Object.fromEntries([...ergebnis].sort(([a], [b]) => a.localeCompare(b)));
}

/** JSON mit einem Eintrag je Zeile, damit ein neuer Stand im Diff lesbar bleibt (so lässt Biome es stehen) */
export function alsJson(daten: object): string {
  const zeilen = Object.entries(daten).map(([schluessel, wert]) => {
    if (typeof wert !== "object" || wert === null) return `  ${JSON.stringify(schluessel)}: ${JSON.stringify(wert)}`;
    const eintraege = Object.entries(wert).map(
      ([name, messung]) =>
        `    ${JSON.stringify(name)}: ${JSON.stringify(messung)
          .replace(/([:,])/g, "$1 ")
          .replace(/^\{/, "{ ")
          .replace(/\}$/, " }")}`,
    );
    return `  ${JSON.stringify(schluessel)}: {\n${eintraege.join(",\n")}\n  }`;
  });
  return `{\n${zeilen.join(",\n")}\n}\n`;
}

const REPO = "Speicherstadt/haben";
const gh = (pfad: string, ...optionen: string[]) => execFileSync("gh", ["api", pfad, ...optionen], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

if (import.meta.main) {
  const laeufe = process.argv.slice(2);
  if (laeufe.length === 0)
    for (const { id } of JSON.parse(gh(`repos/${REPO}/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=3`)).workflow_runs)
      laeufe.push(String(id));
  if (laeufe.length === 0) throw new Error("Kein grüner Lauf von ci.yml auf main gefunden");
  const jobs = laeufe.flatMap(
    (lauf) => (JSON.parse(gh(`repos/${REPO}/actions/runs/${lauf}/jobs?per_page=100`)) as { jobs: { id: number; name: string; conclusion: string }[] }).jobs,
  );
  // Ein übersprungener Job (Lauf nur mit Doku) hat kein Log
  const logs = (praefix: string) =>
    jobs
      .filter((job) => job.name.startsWith(praefix) && job.conclusion === "success")
      .map((job) => gh(`repos/${REPO}/actions/jobs/${job.id}/logs`, "--allow-escape-sequences"));
  const e2e = logs("e2e-teil").map(e2eAusLog);
  const vitest = logs("test-teil").map(vitestAusLog);
  if (e2e.length === 0 || vitest.length === 0) throw new Error(`Läufe ${laeufe.join(", ")}: keine Jobs e2e-teil oder test-teil`);
  const quelle = `CI-Läufe ${laeufe.join(", ")} (https://github.com/${REPO}/actions)`;
  const mehrArbeit = (a: Messwert, b: Messwert) => a.arbeit > b.arbeit;
  const e2eDaten: E2eLaufzeiten = {
    quelle,
    projekte: zusammen(
      e2e.map(({ projekte }) => projekte),
      mehrArbeit,
    ),
    mitDaten: zusammen(
      e2e.map(({ mitDaten }) => mitDaten),
      mehrArbeit,
    ),
  };
  const vitestDaten: VitestLaufzeiten = { quelle, dateien: zusammen(vitest, (a, b) => a > b) };
  const ziel = (pfad: string) => new URL(pfad, import.meta.url);
  writeFileSync(ziel("../../apps/web/e2e/laufzeiten.json"), alsJson(e2eDaten));
  writeFileSync(ziel("./vitest-laufzeiten.json"), alsJson(vitestDaten));
  console.log(
    `${quelle}: ${Object.keys(e2eDaten.projekte).length} E2E-Projekte, ${Object.keys(e2eDaten.mitDaten).length} Dateien von „mit-daten“, ${Object.keys(vitestDaten.dateien).length} Vitest-Dateien`,
  );
}
