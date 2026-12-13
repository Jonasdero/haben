import { describe, expect, it } from "vitest";
import { brauchtIsolation, gewichtFuer, parseTeilAngabe, verteileDateien } from "./test-teil.ts";

describe("Vitest-Teile nach Gewicht (scripts/ci/test-teil.ts)", () => {
  it("ordnet jede Datei genau einem Teil zu und balanciert schwere Dateien aus", () => {
    const dateien = [
      { pfad: "a.test.ts", gewicht: 100 },
      { pfad: "b.test.ts", gewicht: 90 },
      { pfad: "c.test.ts", gewicht: 80 },
      { pfad: "d.test.ts", gewicht: 20 },
      { pfad: "e.test.ts", gewicht: 15 },
      { pfad: "f.test.ts", gewicht: 10 },
    ];
    const teile = verteileDateien(dateien, 3);
    expect(teile).toHaveLength(3);
    // Jede Datei genau einmal, keine Lücke, kein Duplikat
    expect(teile.flat().sort()).toEqual(dateien.map((d) => d.pfad).sort());
    // Die drei schwersten landen in getrennten Teilen
    expect(teile.map((t) => t[0])).toEqual(["a.test.ts", "b.test.ts", "c.test.ts"]);
    // Summen: 100+10=110, 90+15=105, 80+20=100
    const gewichte = Object.fromEntries(dateien.map((d) => [d.pfad, d.gewicht]));
    expect(teile.map((t) => t.reduce((sum, p) => sum + gewichte[p]!, 0))).toEqual([110, 105, 100]);
  });

  it("bewertet DB-Tests, echtePdf, Matrizen und Typst-Layout-Tests deutlich höher als reine Unit-Tests", () => {
    const unit = "import { it, expect } from 'vitest'; it('ok', () => expect(1).toBe(1));";
    const db = `${"it('fall', () => {});\n".repeat(4)}import { setupTestDb } from './test-db.ts';`;
    const dbPdf = `${db}\nsetupTestDb({ echtePdf: true });`;
    const dbMatrix = `${db}\nit.each([1, 2])('fall %s', () => {});`;
    expect(gewichtFuer(db)).toBeGreaterThan(gewichtFuer(unit) * 10);
    expect(gewichtFuer(dbPdf)).toBeGreaterThanOrEqual(gewichtFuer(db) * 2);
    expect(gewichtFuer(dbMatrix)).toBeGreaterThan(gewichtFuer(db));
    expect(gewichtFuer(unit, "packages/dokumente/src/layout-schema.test.ts")).toBeGreaterThan(gewichtFuer(unit) * 5);
  });

  it("erkennt Testdateien mit Mocks, Env-Änderungen oder eigener Umgebung für isolierte Ausführung", () => {
    expect(brauchtIsolation("const sql = await setupTestDb();")).toBe(false);
    expect(brauchtIsolation("vi.mock('./x.ts', () => ({}));")).toBe(true);
    expect(brauchtIsolation("process.env.FOO = 'bar';")).toBe(true);
    expect(brauchtIsolation(`// ${"@vitest-"}environment jsdom`)).toBe(true);
    expect(brauchtIsolation("await setupTestDb({ freshDb: true });")).toBe(true);
    expect(brauchtIsolation("await pruefwertMail.runDuePruefwertMail(now);")).toBe(true);
    expect(brauchtIsolation('const { setEnableBankingClientFactory } = await import("./eb-zugang.ts");')).toBe(true);
  });

  it("parst gültige Teilangaben und lehnt ungültige ab", () => {
    expect(parseTeilAngabe("2/3")).toEqual({ teil: 2, gesamt: 3 });
    expect(() => parseTeilAngabe("0/3")).toThrow();
    expect(() => parseTeilAngabe("4/3")).toThrow();
    expect(() => parseTeilAngabe("abc")).toThrow();
  });
});
