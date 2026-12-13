import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

/*
 * Die Regel steht in keine-eigene-breite.grit und läuft mit `bun run lint` (biome.jsonc, plugins). Hier wird sie an kleinen
 * Beispielen geprüft: Biome liest die Datei im Repo, weil es Plugins nur dort mit der Konfiguration lädt.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const probe = fileURLToPath(new URL(`zz-probe-${process.pid}.tsx`, import.meta.url));

afterAll(() => rmSync(probe, { force: true }));

/** Meldungen der Regeln für diesen Quelltext: Zahl der Fehler im Ergebnis von `biome lint` */
function findings(source: string): number {
  writeFileSync(probe, `export const A = () => (\n  <>\n    ${source}\n  </>\n);\n`);
  const result = spawnSync("bun", ["--bun", "biome", "lint", "--only=plugin", probe], { cwd: root, encoding: "utf8", timeout: 60_000 });
  return Number(/Found (\d+) error/.exec(`${result.stdout}${result.stderr}`)?.[1] ?? 0);
}

describe("Karten ohne eigene Breite", () => {
  it.each([
    ['<form noValidate className="card" style={{ maxWidth: 720 }} />', "Formular als Karte"],
    ['<section className="card form-card" aria-label="Import" style={{ maxWidth: 720 }}><p /></section>', "Abschnitt mit weiterer Klasse"],
    ['<div className={offen ? "card stack" : "card"} style={{ gap: 8, width: 600 }} />', "berechnete Klasse, feste Breite"],
  ])("meldet %s (%s)", (source) => {
    expect(findings(source)).toBe(1);
  });

  it.each([
    ['<form noValidate className="card" onSubmit={() => {}} />', "ohne style"],
    ['<div className="card" style={{ gap: 8 }} />', "style ohne Breite"],
    ['<p className="muted small" style={{ margin: 0, maxWidth: 760 }} />', "Fließtext"],
    ['<div className="match-card" style={{ maxWidth: 400 }} />', "andere Klasse mit card im Namen"],
    ['{/* biome-ignore lint/plugin: passt immer */}\n    <div className="card" style={{ maxWidth: 400 }} />', "mit Begründung ausgenommen"],
  ])("lässt %s zu (%s)", (source) => {
    expect(findings(source)).toBe(0);
  });
});
