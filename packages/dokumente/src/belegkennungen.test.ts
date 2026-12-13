import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { buildDunningPdf } from "./dunning.ts";
import { musterMahnung } from "./layout-beispiele.ts";
import { renderInvoicePdf } from "./pdf.ts";
import { sampleDocument, sampleSeller } from "./samples.ts";
import type { Letterhead } from "./types.ts";

function wortkaesten(pdf: Uint8Array) {
  const xml = execFileSync("pdftotext", ["-bbox", "-", "-"], { input: pdf, encoding: "utf8" });
  return xml
    .split("<page ")
    .slice(1)
    .flatMap((seite, index) =>
      [...seite.matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]+)<\/word>/g)].map((m) => ({
        links: Number(m[1]),
        oben: index * 1000 + Number(m[2]),
        rechts: Number(m[3]),
        unten: index * 1000 + Number(m[4]),
        text: m[5]!.replaceAll("\u200b", ""),
      })),
    );
}

type Woerter = ReturnType<typeof wortkaesten>;

function kennung(woerter: Woerter, zeichen: string, anzahl: number, rechts: number) {
  const teile = woerter.filter((w) => w.text.startsWith(zeichen) && [...w.text].every((z) => z === zeichen || z === "."));
  expect(teile.map((w) => w.text.replaceAll(".", "")).join("")).toBe(zeichen.repeat(anzahl));
  for (const w of teile) {
    expect(w.links).toBeGreaterThan(69);
    expect(w.rechts).toBeLessThan(rechts + 0.1);
  }
}

/** Datenzellen derselben Tabellenzeile, in Leserichtung mit freiem Abstand. */
function getrennteSpalten(woerter: Woerter, erstes: Woerter[number], weitere: string[]) {
  let rechts = erstes.rechts;
  for (const text of weitere) {
    const zelle = woerter.find((w) => w.text === text && Math.abs(w.oben - erstes.oben) < 0.5);
    expect(zelle?.links).toBeGreaterThan(rechts);
    rechts = zelle!.rechts;
  }
}

const layouts: [string, Letterhead["layout"]][] = [
  ["Klassisch", undefined],
  ["Klar Karte", { id: "klar", optionen: { kerndaten: "karte" } }],
  ["Atelier unten", { id: "atelier", optionen: { fuss: "unten", kerndaten: "zweispaltig" } }],
  ["Elegant unten", { id: "elegant", optionen: { fuss: "unten", kerndaten: "zweispaltig" } }],
  ["Modern", { id: "modern" }],
  ["Strukturiert", { id: "strukturiert" }],
  ["Atelier rechts", { id: "atelier", optionen: { fuss: "rechts" } }],
  ["Elegant rechts", { id: "elegant", optionen: { fuss: "rechts" } }],
];

describe.skipIf(spawnSync("pdftotext", ["-v"]).status !== 0)("Überbreite Kennungen auf Belegen (#2876)", () => {
  it("lässt kurze Angaben in Klassisch an den bisherigen Wortkoordinaten", () => {
    const intro = "Unsere Leistungen:\n- Prüfung der Anlage\n- Auswertung";
    const note = "Fragen beantworten wir gern.";
    const doc = sampleDocument({ intro, note });
    Object.assign(doc.lines[0]!, { heading: "Wartung am Standort", itemNumber: "ART-123", description: "Beratung" });
    const koordinaten = (pdf: Uint8Array, auswahl: string[]) =>
      wortkaesten(pdf)
        .filter((w) => auswahl.includes(w.text))
        .map((w) => [w.text, Math.round(w.links), Math.round(w.oben)]);
    // Referenz aus dem PDF vor #2876, auf ganze Punkte gerundet.
    expect(koordinaten(renderInvoicePdf(doc), ["Unsere", "Wartung", "ART-123", "Beratung", "Fragen"])).toEqual([
      ["Unsere", 71, 318],
      ["Wartung", 75, 401],
      ["ART-123", 100, 420],
      ["Beratung", 147, 420],
      ["Fragen", 71, 637],
    ]);
    const mahnung = musterMahnung({}, sampleSeller);
    mahnung.invoice.number = "RE-123";
    mahnung.intro = intro;
    mahnung.closing = note;
    expect(koordinaten(buildDunningPdf(mahnung), ["RE-123", "Fragen"])).toEqual([
      ["RE-123", 509, 176],
      ["RE-123", 131, 301],
      ["RE-123", 75, 417],
      ["Fragen", 71, 641],
    ]);
  });

  it.each(layouts)("%s behält Freitext, Überschrift und Artikelnummer im Satzspiegel", (_name, layout) => {
    const doc = sampleDocument({ intro: "W".repeat(100), note: `- **${"Z".repeat(100)}**` });
    doc.lines[0]!.heading = "X".repeat(100);
    doc.lines[0]!.itemNumber = "V".repeat(50);
    doc.lines[0]!.description = "Beratung";
    const woerter = wortkaesten(renderInvoicePdf({ ...doc, layout }));
    const menge = woerter.find((w) => w.text === "152")!;
    const beratung = woerter.find((w) => w.text === "Beratung")!;
    getrennteSpalten(woerter, menge, ["95,00", "19", "14.440,00"]);
    expect(beratung.rechts).toBeLessThan(menge.links);
    const randspalte = layout?.optionen?.fuss === "rechts";
    for (const zeichen of ["W", "X", "Z"]) kennung(woerter, zeichen, 100, ((randspalte ? 150 : 190) * 72) / 25.4);
    kennung(woerter, "V", 50, randspalte ? menge.links : beratung.links);
  });

  // Positionen kurzer Kunden- und Bestellnummern vor #2937, gerundet auf ganze PDF-Punkte.
  const kerndatenPositionen: Record<string, number[][]> = {
    "Atelier rechts": [
      [448, 247],
      [448, 272],
    ],
    "Elegant rechts": [
      [448, 355],
      [448, 378],
    ],
    "Elegant unten": [
      [455, 196],
      [354, 222],
    ],
  };
  it.each(layouts.filter(([name]) => Object.hasOwn(kerndatenPositionen, name)))("%s druckt Kunden- und Bestellnummern im Satzspiegel", (name, layout) => {
    const doc = sampleDocument();
    const mitNummern = (kunde: string, bestellung: string) =>
      wortkaesten(
        renderInvoicePdf({
          ...doc,
          layout,
          buyer: { ...doc.buyer, kundennummer: kunde },
          references: { buyerOrder: bestellung },
        }),
      );
    const kurz = mitNummern("K-1007", "BE-1234").filter((w) => ["K-1007", "BE-1234"].includes(w.text));
    expect(kurz.map((w) => w.text)).toEqual(["K-1007", "BE-1234"]);
    expect(kurz.map((w) => [Math.round(w.links), Math.round(w.oben)])).toEqual(kerndatenPositionen[name]);
    const lang = mitNummern("K".repeat(60), "B".repeat(60));
    const rechts = ((layout?.optionen?.fuss === "rechts" ? 200 : 190) * 72) / 25.4;
    for (const zeichen of ["K", "B"]) kennung(lang, zeichen, 60, rechts);
    if (name === "Elegant unten") {
      const bestellnummer = lang.filter((w) => /^B+$/.test(w.text));
      const betreff = lang.find((w) => w.text === "Rechnung")!;
      expect(Math.max(...bestellnummer.map((w) => w.unten))).toBeLessThan(betreff.oben);
    }
  });

  it("hält im zweispaltigen Mahnkopf von Elegant die Kundennummer frei", () => {
    const doc = musterMahnung({ layout: { id: "elegant", optionen: { fuss: "unten", kerndaten: "zweispaltig" } } }, sampleSeller);
    doc.invoice.number = "W".repeat(100);
    doc.buyer = { ...doc.buyer, kundennummer: "KUNDE-HAMBURG-ACME-104287" };
    const woerter = wortkaesten(buildDunningPdf(doc));
    const kunde = woerter.find((wort) => wort.text === doc.buyer.kundennummer)!;
    const darueberGedruckt = woerter.filter(
      (w) => /^W+$/.test(w.text) && w.links < kunde.rechts && w.rechts > kunde.links && w.oben < kunde.unten && w.unten > kunde.oben,
    );
    expect(darueberGedruckt).toEqual([]);
  });

  it.each(layouts)("%s zeigt die Rechnungsnummer überall vollständig und lässt Platz für das Datum", (_name, layout) => {
    const doc = musterMahnung({ layout }, sampleSeller);
    doc.invoice.number = "M".repeat(100);
    doc.intro = "W".repeat(100);
    doc.closing = `- **${"Z".repeat(100)}**`;
    const woerter = wortkaesten(buildDunningPdf(doc));
    const tabellenkopf = woerter.find((w) => w.text.toLowerCase() === "rechnungsdatum")!;
    const summe = woerter.find((w) => w.text.toLowerCase() === "offener")!;
    const tabelle = woerter.filter((w) => w.oben > tabellenkopf.oben && w.oben < summe.oben);
    const datum = tabelle.find((w) => w.text === "02.09.2026")!;
    getrennteSpalten(tabelle, datum, ["16.09.2026", "17.409,58"]);
    kennung(tabelle, "M", 100, datum.links);
    const randspalte = layout?.optionen?.fuss === "rechts";
    kennung(woerter, "M", layout?.id === "elegant" ? 500 : 400, ((randspalte ? 200 : 190) * 72) / 25.4);
    for (const zeichen of ["W", "Z"]) kennung(woerter, zeichen, 100, ((randspalte ? 150 : 190) * 72) / 25.4);
  });
});
