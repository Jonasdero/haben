import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "..");

/**
 * Einstieg je Editor (DESIGN.md, Beleg-Editoren, dazu die Mahnung) als Route, damit auch zählt, was sie in den Editor reicht;
 * der Test folgt von dort allen Bauteilen, die sie einbinden
 */
const EDITOREN = [
  "routes/_app/rechnungen/$id.tsx",
  "routes/_app/rechnungen/neu.tsx",
  "routes/_app/angebote/$id.tsx",
  "routes/_app/angebote/neu.tsx",
  "routes/_app/rechnungen/mahnwesen/$id.tsx",
  "routes/_app/auftragsbestaetigungen/$id.tsx",
  "routes/_app/auftragsbestaetigungen/neu.tsx",
  "routes/_app/lieferscheine/$id.tsx",
  "routes/_app/rechnungen/wiederkehrend/$id.tsx",
  "routes/_app/rechnungen/wiederkehrend/neu.tsx",
  "routes/_app/dauerbelege/$id.tsx",
  "routes/_app/dauerbelege/neu.tsx",
  "routes/_app/belege/$id.tsx",
];

/** Size-Container in den Editoren, die (noch) bleiben dürfen, mit Grund */
const AUSNAHMEN = new Map([
  ["delivery-address", "Lieferanschrift, in DESIGN.md unter „Bekannte Abweichungen“"],
  [
    "preview-dialog-body",
    "Size-Container nur mit .dokument-fenster darin (Fenster der Beleg- und Rechnungsliste, #2253); im Dialog „Vergrößern“ des Editors steht die Seitenansicht direkt darin",
  ],
]);

describe("Editoren statt CSS-Size-Container (#2611, #2991, #3008)", () => {
  it("nutzen keinen Size-Container, auch nicht in den Bauteilen, die sie einbinden: Chromium 159 ließ Felder darin weg", () => {
    const klassen = klassenInEditoren();
    // Der Test findet die Karten wirklich, auch Klassen, die erst ein Ausdruck zusammensetzt
    for (const klasse of ["editor-kopf-grid", "positionen-beleg-rahmen", "belegdaten-grid", "positionen", "seitenansicht"]) expect(klassen).toContain(klasse);
    const verboten = [...klassenMitSizeContainer()].filter((klasse) => klassen.has(klasse) && !AUSNAHMEN.has(klasse));
    expect(verboten).toEqual([]);
  });
});

/** Wörter aus allen Zeichenketten der Editoren und der Bauteile, die sie (auch über Umwege) einbinden: darunter jede Klasse */
function klassenInEditoren(): Set<string> {
  const dateien = new Set<string>();
  const offen = EDITOREN.map((datei) => resolve(SRC, datei));
  for (const datei of offen) {
    if (dateien.has(datei)) continue;
    dateien.add(datei);
    const quelle = readFileSync(datei, "utf8");
    for (const [, pfad] of quelle.matchAll(/^import (?!type )[^;]*? from "(\.{1,2}\/[^"]+\.tsx)";$/gm)) offen.push(resolve(dirname(datei), pfad!));
  }
  const klassen = new Set<string>();
  for (const datei of dateien) {
    for (const [, text, vorlage] of readFileSync(datei, "utf8").matchAll(/"([^"\n]*)"|`([^`]*)`/g)) {
      // In einer Vorlage nur der feste Text, nicht der Code in ${…}
      for (const [wort] of (text ?? vorlage!.replace(/\$\{[^}]*\}/g, " ")).matchAll(/[a-z][a-z0-9-]*/g)) klassen.add(wort);
    }
  }
  return klassen;
}

/**
 * Klassen im Selektor jeder Regel einer CSS-Datei der App, die einen Size-Container setzt (`container-type`, `container: … / …`),
 * außer in `:has(…)`
 */
function klassenMitSizeContainer(): Set<string> {
  const dateien = readdirSync(SRC, { recursive: true, encoding: "utf8" }).flatMap((name) => (name.endsWith(".css") ? [resolve(SRC, name)] : []));
  const klassen = new Set<string>();
  for (const datei of dateien) {
    const css = readFileSync(datei, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selektor, deklarationen] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/container-type\s*:\s*(inline-)?size\b|(^|[;\s])container\s*:[^;]*\/\s*(inline-)?size\b/.test(deklarationen ?? "")) continue;
      // Was in :has(…) steht, bedingt die Regel nur; Container ist das Element davor
      for (const [, klasse] of (selektor ?? "").replace(/:has\([^)]*\)/g, "").matchAll(/\.([\w-]+)/g)) klassen.add(klasse!);
    }
  }
  return klassen;
}
