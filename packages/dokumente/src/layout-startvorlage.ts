import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type EingebautesLayout, layoutOptionen, layoutVarianten, layoutVorlagen } from "@haben/core";
import { PACKAGE_DIR } from "./typst-compiler.ts";

/*
 * Startvorlage für eigene Layouts: die eingebaute Vorlage als eine Datei. Ein eigenes Layout liest nichts außerhalb seines
 * Ordners, darum stehen die Hilfen für Entwurf, Fußzeile, Textblöcke, Angebotszeilen, Barrierefreiheit, Ränder und Flächen mit darin
 * statt als Imports.
 */

const HELPERS = /^#import "(entwurf|footer-format|text-bloecke|angebot-zeile|barrierefreiheit|raender|flaechen)\.typ": [^\n]+\n/gm;

const BASIS = /^#import "layout-basis\.typ": \*\n/m;

/** Ein Layout mit Randspalte füllt das Blatt bis zum rechten Rand: Auch als Datei behält es seinen Satzspiegel (#665) */
const MIT_RANDSPALTE = /-rechts(-mahnung)?\.typ$/;

/** raender.typ ohne eigene Ränder. Die Datei nennt deren Felder nicht, so meldet die Gestaltung, dass sie dort nicht wirken */
function festerSatzspiegel(raender: string): string {
  const fest = raender
    .replace(/^(\/\/[^\n]*\n)+/, "// Fester Satzspiegel: Die Randspalte füllt das Blatt bis zum rechten Rand\n")
    .replace(/look\.at\("margin(?:Left|Right)", default: (\d+)\)/g, "$1")
    .replace('"marginLeft" in look or "marginRight" in look', "false");
  if (/margin(Left|Right)/.test(fest)) throw new Error("raender.typ liest die eigenen Ränder nicht mehr wie erwartet.");
  return fest;
}

const lesen = (datei: string) => readFileSync(join(PACKAGE_DIR, "templates", datei), "utf8");

function inlineHelpers(vorlage: string, mitRandspalte: boolean): string {
  return vorlage.replace(HELPERS, (_import, name: string) => {
    const inhalt = lesen(`${name}.typ`);
    return `// Aus ${name}.typ\n${(mitRandspalte && name === "raender" ? festerSatzspiegel(inhalt) : inhalt).trim()}\n`;
  });
}

/**
 * Eine Vorlage aus templates/ als eine einzige Datei: Imports von layout-basis.typ (Unterbau der eingebauten Layouts) und
 * seine Hilfen stehen darin. So taugt jedes eingebaute Layout als Grundlage für ein eigenes.
 */
export function vorlageAlsDatei(datei: string): string {
  const vorlage = lesen(datei).replace(BASIS, () => `// Aus layout-basis.typ: gemeinsamer Unterbau der eingebauten Layouts\n${lesen("layout-basis.typ")}`);
  return inlineHelpers(vorlage, MIT_RANDSPALTE.test(datei));
}

/** Klar in der Fassung „Klassisch“ (rechnung.typ, mahnung.typ) als Startvorlage; bleibt für die Beispiele der Prüfung und für bestehende Links */
export function startvorlage(art: "beleg" | "mahnung"): string {
  return vorlageAlsDatei(art === "beleg" ? "rechnung.typ" : "mahnung.typ");
}

/** In layout-basis.typ: Optionen aus look.options, die ein eigenes Layout leer bekommt (Feldvertrag v1) */
const OPTIONEN = /^\/\/ Optionen des Layouts aus dem Katalog[^\n]*\n#let optionen = look\.at\("options", default: \(:\)\)\n/m;

const typstDict = (werte: Readonly<Record<string, string>>) => {
  const paare = Object.entries(werte).map(([name, wert]) => `${name}: ${JSON.stringify(wert)}`);
  return paare.length === 0 ? "(:)" : `(${paare.join(", ")})`;
};

/** Gewählte Werte als Text, etwa „Fuß: Unten, Kerndaten: Zweispaltig“ */
function varianteName(layout: EingebautesLayout, optionen: Readonly<Record<string, string>>): string {
  return layout.optionen
    .flatMap((option) => {
      const wert = option.werte.find((w) => w.id === optionen[option.id]);
      return wert ? [`${option.name}: ${wert.name}`] : [];
    })
    .join(", ");
}

/**
 * Ein eingebautes Layout in einer Variante als eigenes Layout (#113): die Vorlage als eine Datei, die Optionen fest darin.
 * Ein eigenes Layout bekommt look.options leer; ohne feste Werte setzte es immer die erste Variante.
 */
export function eingebautesLayoutAlsDatei(
  layout: EingebautesLayout,
  gewaehlt: Readonly<Record<string, string>>,
  art: "beleg" | "mahnung",
): { dateiname: string; inhalt: string } {
  const optionen = layoutOptionen(layout, gewaehlt);
  const datei = vorlageAlsDatei(layoutVorlagen(layout, optionen)[art]);
  const variante = varianteName(layout, optionen);
  const kopf = `// Eingebautes Layout „${layout.name}“ aus Haben${variante ? ` (${variante})` : ""}, als Grundlage für ein eigenes Layout\n`;
  const fest = OPTIONEN.test(datei)
    ? datei.replace(
        OPTIONEN,
        `// Optionen des Layouts, fest auf die heruntergeladene Variante; ein eigenes Layout bekommt look.options leer\n#let optionen = ${typstDict(optionen)}\n`,
      )
    : datei;
  if (fest === datei && datei.includes('look.at("options"')) {
    throw new Error("layout-basis.typ liest die Optionen nicht mehr wie erwartet.");
  }
  const name = [layout.id, ...Object.values(optionen), art]
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-");
  return { dateiname: `${name}.typ`, inhalt: kopf + fest };
}

/**
 * Alle Varianten der Layouts für Beleg und Mahnung, für ein ZIP. Bei mehr als einem Layout liegt jedes in seinem Ordner,
 * etwa „atelier/atelier-unten-liste-beleg.typ“.
 */
export function eingebauteLayoutDateien(layouts: readonly EingebautesLayout[]): { pfad: string; inhalt: string }[] {
  return layouts.flatMap((layout) =>
    layoutVarianten(layout).flatMap((optionen) =>
      (["beleg", "mahnung"] as const).map((art) => {
        const { dateiname, inhalt } = eingebautesLayoutAlsDatei(layout, optionen, art);
        return { pfad: layouts.length > 1 ? `${layout.id}/${dateiname}` : dateiname, inhalt };
      }),
    ),
  );
}
