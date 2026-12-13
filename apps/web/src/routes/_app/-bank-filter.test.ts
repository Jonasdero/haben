import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
 * Am Handy (<= 640px) rollen beide Chip-Reihen der Bank-Filterleiste bis an den Rand der Karte
 * (DESIGN.md › Kartenleiste der Konten, bank.css). Eine Regel höherer Spezifität für `.chip-row + .chip-row`
 * außerhalb einer passenden Medienabfrage überschriebe dort `flex-basis: calc(100% + 2 * var(--card-pad))` mit `100%`.
 */
const css = readFileSync(new URL("../../styles/bank.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Regel = { selektor: string; wert: string; min?: number; max?: number; reihenfolge: number };

/** Alle Regeln in bank.css mit `flex-basis` in Quelltextreihenfolge, samt min-/max-width-Medienabfrage */
function flexBasisRegeln(quelle: string): Regel[] {
  const regeln: Regel[] = [];
  let i = 0;
  const einlesen = (block: string, grenzen: { min?: number; max?: number }) => {
    for (const [, selektoren, inhalt] of block.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      const basis = inhalt!.match(/flex-basis\s*:\s*([^;]+)/);
      if (!basis) continue;
      for (const selektor of selektoren!.split(",")) {
        regeln.push({ selektor: selektor.trim(), wert: basis[1]!.trim(), ...grenzen, reihenfolge: i++ });
      }
    }
  };
  let pos = 0;
  while (pos < quelle.length) {
    const start = quelle.indexOf("@media", pos);
    if (start < 0) {
      einlesen(quelle.slice(pos), {});
      break;
    }
    einlesen(quelle.slice(pos, start), {});
    const offen = quelle.indexOf("{", start);
    const kopf = quelle.slice(start, offen);
    let tiefe = 1;
    let ende = offen + 1;
    while (ende < quelle.length && tiefe > 0) {
      if (quelle[ende] === "{") tiefe++;
      else if (quelle[ende] === "}") tiefe--;
      ende++;
    }
    const min = kopf.match(/min-width\s*:\s*(\d+)px/);
    const max = kopf.match(/max-width\s*:\s*(\d+)px/);
    einlesen(quelle.slice(offen + 1, ende - 1), {
      ...(min ? { min: Number(min[1]) } : {}),
      ...(max ? { max: Number(max[1]) } : {}),
    });
    pos = ende;
  }
  return regeln;
}

const ZWEITE_CHIP_REIHE = new Set([".tx-filter-zeile .filter-leiste > .chip-row", ".tx-filter-zeile .filter-leiste > .chip-row + .chip-row"]);

/** Klassenspezifität (Anzahl Klassenselektoren außerhalb von `:where(...)`) */
function spezifitaet(selektor: string): number {
  return (selektor.replace(/:where\([^)]*\)/g, "").match(/\.[a-z0-9_-]+/gi) ?? []).length;
}

/** Wirksamer `flex-basis`-Wert für die zweite `.chip-row` bei einer Fensterbreite */
function wirksameFlexBasis(breite: number): string | undefined {
  const passend = flexBasisRegeln(css).filter(
    (r) => ZWEITE_CHIP_REIHE.has(r.selektor) && (r.min === undefined || breite >= r.min) && (r.max === undefined || breite <= r.max),
  );
  passend.sort((a, b) => spezifitaet(a.selektor) - spezifitaet(b.selektor) || a.reihenfolge - b.reihenfolge);
  return passend.at(-1)?.wert;
}

describe("Bank-Filterleiste CSS (#2589)", () => {
  it("lässt am Handy (<= 640px) auch die zweite Chip-Reihe bis an den Kartenrand laufen", () => {
    expect(wirksameFlexBasis(375)).toBe("calc(100% + 2 * var(--card-pad))");
  });

  it("stellt die zweite Chip-Reihe ab 641px in eine eigene Zeile, so breit wie die Leiste samt ihrem Rand für den Fokusring", () => {
    expect(wirksameFlexBasis(1024)).toBe("calc(100% + 8px)");
  });
});
