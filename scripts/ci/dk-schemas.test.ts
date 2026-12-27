import { existsSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ZWISCHENSPEICHER } from "../../packages/core/src/sepa-test-schema.ts";

interface Schritt {
  uses?: string;
  run?: string;
  with?: Record<string, string>;
}

const WURZEL = fileURLToPath(new URL("../../", import.meta.url));
const { jobs } = Bun.YAML.parse(readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")) as {
  jobs: Record<string, { steps: Schritt[] }>;
};
const schritte = jobs["test-teil"]?.steps ?? [];

describe("Zwischenspeicher der DK-Schemas in der CI", () => {
  const cache = schritte.findIndex((s) => s.uses?.startsWith("actions/cache@") && s.with?.key?.startsWith("dk-schemas-"));
  const tests = schritte.findIndex((s) => s.run?.startsWith("bun scripts/ci/test-teil.ts"));

  // Passt der Pfad nicht, läuft die CI weiter, holt die Schemas aber wieder bei jedem Lauf aus dem Netz
  it("bewahrt den Ordner auf, in dem die Tests nachsehen", () => {
    expect(schritte[cache]?.with?.path).toBe(relative(WURZEL, ZWISCHENSPEICHER));
  });

  // hashFiles ergibt für eine fehlende Datei eine leere Zeichenkette: Ein neues Schema bekäme dann keinen neuen Schlüssel
  it("nimmt einen neuen Schlüssel, sobald sich Adresse oder Prüfsumme ändert", () => {
    const datei = /hashFiles\('([^']+)'\)/.exec(schritte[cache]?.with?.key ?? "")?.[1];
    expect(datei).toBe("packages/core/src/sepa-test-schema.ts");
    expect(existsSync(new URL(`../../${datei}`, import.meta.url))).toBe(true);
  });

  it("holt den Ordner vor den Tests zurück", () => {
    expect(cache).toBeGreaterThanOrEqual(0);
    expect(tests).toBeGreaterThan(cache);
  });
});
