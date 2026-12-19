import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

/*
 * Die Regel steht in dateien-ueber-formdateien.grit und läuft mit `bun run lint` (biome.jsonc, plugins). Hier wird sie an
 * kleinen Beispielen geprüft: Biome liest die Datei im Repo, weil es Plugins nur dort mit der Konfiguration lädt.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const probe = fileURLToPath(new URL(`zz-probe-${process.pid}.ts`, import.meta.url));

afterAll(() => rmSync(probe, { force: true }));

/** Meldungen der Regel für diese Anweisung: Zahl der Fehler im Ergebnis von `biome lint` */
function findings(statement: string): number {
  writeFileSync(
    probe,
    `declare const data: FormData;\ndeclare function formDateien(form: FormData, feld: string): File[];\nexport function probe() {\n  ${statement}\n}\n`,
  );
  const result = spawnSync("bun", ["--bun", "biome", "lint", "--only=plugin", probe], { cwd: root, encoding: "utf8", timeout: 60_000 });
  return Number(/Found (\d+) error/.exec(`${result.stdout}${result.stderr}`)?.[1] ?? 0);
}

describe("Dateien aus dem Formular über formDateien", () => {
  it.each([
    ['return data.getAll("files").filter((f): f is File => f instanceof File);', "Typwächter"],
    ['return data.getAll("files").filter((f) => f instanceof File && f.size > 0);', "mit weiterer Bedingung"],
    ["const feld = 'files';\n  return data.getAll(feld).filter(function (f) { return f instanceof File; });", "Funktion, Feld als Variable"],
  ])("meldet %s (%s)", (statement) => {
    expect(findings(statement)).toBe(1);
  });

  it.each([
    ['return formDateien(data, "files");', "über formDateien"],
    ['return data.getAll("scopes").map(String);', "Text aus mehreren Kästchen"],
    ['return data.getAll("events").filter((e) => typeof e === "string");', "Filter auf Text"],
  ])("lässt %s zu (%s)", (statement) => {
    expect(findings(statement)).toBe(0);
  });
});
