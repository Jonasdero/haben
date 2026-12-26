import { DEFAULT_OPTIONS, inkOnAccent } from "@haben/core";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BEISPIEL_PNG, layoutBeispiele } from "./layout-beispiele.ts";
import { layoutTemplate, templateInputs } from "./pdf.ts";
import { createRenderClient } from "./render-client.ts";
import { PACKAGE_DIR } from "./typst-compiler.ts";

/*
 * Ideen aus den Entwürfen von #1674 als Optionen der vorhandenen Layouts (#1953), gemessen am gesetzten Blatt (SVG). Die
 * Pflichtangaben prüft layout-pflicht.test.ts, den Platz der Kerndaten infoblock-platz.test.ts, beide für jede Variante.
 */

const templates = join(PACKAGE_DIR, "templates");
const client = createRenderClient({ timeoutMs: 20_000 });
afterAll(() => client.close());

// Die Beispiele nennen Logo und Briefpapier, das Logo steht für beides
const files = ["logo.png", "briefpapier.png"].map((name) => ({ name, base64: Buffer.from(BEISPIEL_PNG).toString("base64") }));

type Art = "beleg" | "mahnung";
type Daten = Record<string, unknown> & {
  meta: { label: string; value: string }[];
  totals?: { gross: { value: string } } | null;
  total?: { value: string };
  lines?: Record<string, unknown>[];
};

const beispiel = (name: string) => structuredClone(layoutBeispiele().find((b) => b.name === name)!.data) as unknown as Daten;
const blatt: Record<Art, () => Daten> = { beleg: () => beispiel("Rechnung"), mahnung: () => beispiel("Mahnung") };

async function setzen(art: Art, id: string, optionen: Record<string, string>, data = blatt[art](), accent = "#1F6F5C") {
  const letterhead = { options: { ...DEFAULT_OPTIONS, foldMarks: false, accentFromLayout: false }, accent, layout: { id, optionen } };
  const { svg } = await client.render({
    workspace: templates,
    main: join(templates, layoutTemplate(art, letterhead)),
    data: templateInputs(data, letterhead),
    files,
  });
  return svg;
}

/** Waagerechte Linien mit ihrer Länge in pt, in der Reihenfolge des Blatts */
const linien = (svg: string) => [...svg.matchAll(/d="M 0 0 L ([\d.]+) 0 "/g)].map((m) => Number(m[1]));
/** Gefüllte Flächen, ohne Schriftzeichen, je Farbe gezählt */
const flaechen = (svg: string, farbe: string) =>
  [...svg.matchAll(/<path class="typst-shape"[^>]* fill="(#[0-9a-f]{6})"/g)].filter((m) => m[1] === farbe).length;
/** Typst kürzt Weiß und Schwarz auf drei Stellen */
const farbeLang = (farbe: string) => (farbe.length === 4 ? `#${[...farbe.slice(1)].map((stelle) => stelle + stelle).join("")}` : farbe);
/** Texte in der Reihenfolge des Blatts mit Schriftgrad in pt und Farbe */
const texte = (svg: string) =>
  [...svg.matchAll(/class="typst-text" fill="(#[0-9a-f]{3,6})" transform="scale\(([\d.]+),[\s\S]*?<h5:div[^>]*>([^<]*)</g)].map((m) => ({
    farbe: farbeLang(m[1]!),
    grad: Math.round(Number(m[2]) * 1000),
    text: m[3]!,
  }));
/** Zwei gleich lange Linien direkt nacheinander, nicht länger als ein Betrag */
const doppelstriche = (svg: string) => linien(svg).filter((laenge, i, alle) => laenge < 100 && laenge === alle[i + 1]).length;

const KOPF = ["Pos.", "Art.-Nr.", "Beschreibung", "Menge", "Einzelpreis", "USt", "Netto"];

describe("Elegant: Gesamtbetrag doppelt unterstrichen", () => {
  it.each([
    ["beleg", "unten"],
    ["beleg", "rechts"],
    ["mahnung", "unten"],
    ["mahnung", "rechts"],
  ] as const)("%s, Fuß %s", async (art, fuss) => {
    expect(doppelstriche(await setzen(art, "elegant", { fuss, gesamtbetrag: "schlicht" }))).toBe(0);
    expect(doppelstriche(await setzen(art, "elegant", { fuss, gesamtbetrag: "doppelt" }))).toBe(1);
  });
});

describe("Strukturiert: Tabelle mit Streifen", () => {
  const streifen = (art: Art, data?: Daten, accent?: string) => setzen(art, "strukturiert", { infoblock: "kasten", tabelle: "streifen" }, data, accent);

  it("setzt Kopf und Gesamtbetrag auf die volle Akzentfarbe und hinterlegt jede zweite Position", async () => {
    const svg = await streifen("beleg");
    expect(flaechen(svg, "#1f6f5c")).toBe(KOPF.length + 1);
    expect(flaechen(svg, "#edf3f2")).toBe(KOPF.length);
    // Nur dort steht helle Schrift
    const hell = texte(svg).filter((t) => t.farbe === "#ffffff");
    expect(hell.map((t) => t.text)).toEqual([...KOPF, "Gesamtbetrag", blatt.beleg().totals!.gross.value]);
  });

  it("der Zahlungsplan sieht aus wie die Positionen", async () => {
    const angebot = beispiel("Angebot") as Daten & { plan: { rows: unknown[] } };
    angebot.plan.rows = [angebot.plan.rows[0], angebot.plan.rows[0]];
    const [mit, ohne] = [await streifen("beleg", angebot), await streifen("beleg", { ...angebot, plan: null })];
    expect(
      texte(mit)
        .filter((t) => t.text === "Fällig bei")
        .map((t) => t.farbe),
    ).toEqual(["#ffffff"]);
    expect(flaechen(mit, "#1f6f5c") - flaechen(ohne, "#1f6f5c")).toBe(4);
    expect(flaechen(mit, "#edf3f2") - flaechen(ohne, "#edf3f2")).toBe(4);
  });

  it.each(["#1F6F5C", "#F2C230", "#777777", "#000000"])("die Schrift auf %s liest sich so gut wie möglich", async (accent) => {
    const kopf = texte(await streifen("beleg", undefined, accent)).find((t) => t.text === "Einzelpreis");
    expect(kopf!.farbe).toBe(inkOnAccent(accent).toLowerCase());
  });

  it("Überschrift, Textzeile und Zwischensumme teilen die Fläche ihrer Position", async () => {
    // Position 1 hat Überschrift, Textzeile und Zwischensumme, Position 2 nur eine Überschrift: hinterlegt sind deren zwei Zeilen
    const data = beispiel("Rechnung mit Überschriften, Zwischensumme und Paketpreis");
    const spalten = KOPF.length - 1;
    expect(flaechen(await streifen("beleg", data), "#edf3f2")).toBe(1 + spalten);
  });

  it("gilt auch für die Mahnung", async () => {
    const data = blatt.mahnung() as Daten & { invoices: unknown[] };
    data.invoices = [data.invoices[0], data.invoices[0], data.invoices[0]];
    const svg = await streifen("mahnung", data);
    expect(flaechen(svg, "#1f6f5c")).toBe(4 + 1);
    expect(flaechen(svg, "#edf3f2")).toBe(4);
  });
});

describe("Modern: Gesamtbetrag neben der Überschrift", () => {
  const grade = (svg: string, betrag: string) => texte(svg).flatMap((t) => (t.text === betrag ? [t.grad] : []));

  it.each(["beleg", "mahnung"] as const)("%s: groß oben, in den Summen weiter vollständig", async (art) => {
    const data = blatt[art]();
    const betrag = (data.totals?.gross ?? data.total)!.value;
    const oben = texte(await setzen(art, "modern", { gesamtbetrag: "oben" }, data));
    expect(oben.filter((t) => t.text === betrag && t.grad === 22)).toHaveLength(1);
    expect(oben.findIndex((t) => t.text === betrag && t.grad === 22)).toBeLessThan(oben.findIndex((t) => t.text === "Netto" || t.text === "Offen"));
    expect(grade(await setzen(art, "modern", { gesamtbetrag: "unten" }, data), betrag)).not.toContain(22);
    expect(oben.filter((t) => t.text === betrag && t.grad < 12).length).toBeGreaterThan(0);
  });

  it("ein Lieferschein hat keinen Betrag und bleibt wie er ist", async () => {
    const lieferschein = () => beispiel("Lieferschein");
    expect(texte(await setzen("beleg", "modern", { gesamtbetrag: "oben" }, lieferschein()))).toEqual(
      texte(await setzen("beleg", "modern", { gesamtbetrag: "unten" }, lieferschein())),
    );
  });
});

describe("Klar: Kerndaten als Kacheln", () => {
  it.each(["beleg", "mahnung"] as const)("%s: je Angabe eine Fläche statt einer Karte", async (art) => {
    const data = blatt[art]();
    expect(flaechen(await setzen(art, "klar", { fassung: "standard", kerndaten: "karte" }, data), "#e9f1ef")).toBe(1);
    expect(flaechen(await setzen(art, "klar", { fassung: "standard", kerndaten: "kacheln" }, data), "#e9f1ef")).toBe(data.meta.length);
  });
});
