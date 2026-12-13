import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { kuerzelText } from "./tastatur.ts";
import * as quelle from "./tastenkuerzel.ts";
import {
  abschnitte,
  angemeldeteKuerzel,
  BANK_MARKIEREN_GRUPPE,
  BANK_WECHSEL_GRUPPE,
  BANK_ZUORDNEN_GRUPPE,
  BELEG_BUCHEN_GRUPPE,
  BELEG_WECHSEL_GRUPPE,
  BUCHEN_KUERZEL,
  EINKLAPP_KUERZEL,
  FETT_KUERZEL,
  GLOBAL,
  imFeldTasten,
  KUERZEL_GRUPPEN,
  type KuerzelGruppe,
  type Lage,
  meldeKuerzelAn,
  PALETTE_KUERZEL,
  passtTaste,
  SEITENLEISTE_GRUPPE,
  SUCHE_GRUPPE,
  TEXTFELD_GRUPPE,
  treffer,
  UEBERSICHT_GRUPPE,
} from "./tastenkuerzel.ts";

const SRC = new URL("../", import.meta.url);
const tasten = (gruppe: { kuerzel: Readonly<Record<string, { tasten: readonly (readonly string[])[] }>> }) =>
  Object.values(gruppe.kuerzel).flatMap((k) => k.tasten);
const druck = (key: string, mehr: Partial<Parameters<typeof passtTaste>[0]> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mehr,
});
const FREI: Lage = { imFeld: false, imDialog: false, imMenue: false, verbraucht: false, rolltQuer: false };
const titel = () => angemeldeteKuerzel.lesen().map((abschnitt) => abschnitt.titel);

/** Alle Quelldateien der App ohne Tests */
function quelldateien(ordner: URL = SRC): { pfad: string; text: string }[] {
  return readdirSync(ordner, { withFileTypes: true }).flatMap((eintrag) => {
    const url = new URL(eintrag.name + (eintrag.isDirectory() ? "/" : ""), ordner);
    if (eintrag.isDirectory()) return quelldateien(url);
    if (!/\.tsx?$/.test(eintrag.name) || /\.test\.tsx?$/.test(eintrag.name)) return [];
    return [{ pfad: url.pathname.slice(SRC.pathname.length), text: readFileSync(url, "utf8") }];
  });
}

describe("Tastenkürzel an einer Stelle (#2453)", () => {
  it("zeigt nur, was auf der Seite angemeldet ist: erst die Seite, dann die Textfelder, zuletzt „Global“", () => {
    expect(titel()).toEqual([]);
    // Die Reihenfolge des Anmeldens zählt nicht (React meldet Kinder vor den Eltern an)
    const ab = [UEBERSICHT_GRUPPE, TEXTFELD_GRUPPE, BANK_MARKIEREN_GRUPPE, SUCHE_GRUPPE, BANK_WECHSEL_GRUPPE, SEITENLEISTE_GRUPPE].map(meldeKuerzelAn);
    expect(titel()).toEqual(["Bankabgleich", "In Textfeldern mit F, K, U", "Global"]);
    // Gruppen mit demselben Titel stehen in einem Abschnitt, in der Reihenfolge von KUERZEL_GRUPPEN
    expect(angemeldeteKuerzel.lesen()[0]!.kuerzel.map((k) => k.text)).toEqual([
      "nächster Umsatz",
      "voriger Umsatz",
      BANK_MARKIEREN_GRUPPE.kuerzel.markieren.text,
    ]);
    expect(angemeldeteKuerzel.lesen()[2]!.kuerzel.map((k) => k.text)).toEqual([
      "Suche öffnen",
      SEITENLEISTE_GRUPPE.kuerzel.einklappen.text,
      "Tastenkürzel anzeigen",
    ]);
    // Verlässt man die Seite, meldet sie ab: Auf der nächsten stehen ihre Kürzel nicht mehr
    ab[2]!();
    ab[4]!();
    expect(titel()).toEqual(["In Textfeldern mit F, K, U", "Global"]);
    for (const abmelden of [ab[0]!, ab[1]!, ab[3]!, ab[5]!]) abmelden();
    expect(titel()).toEqual([]);
  });

  it("zählt eine Gruppe einmal, auch wenn zwei Textfelder sie anmelden, und hält sie bis zum letzten", () => {
    const eins = meldeKuerzelAn(TEXTFELD_GRUPPE);
    const zwei = meldeKuerzelAn(TEXTFELD_GRUPPE);
    expect(angemeldeteKuerzel.lesen()).toEqual(abschnitte([TEXTFELD_GRUPPE]));
    expect(angemeldeteKuerzel.lesen()[0]!.kuerzel).toHaveLength(3);
    eins();
    expect(titel()).toEqual(["In Textfeldern mit F, K, U"]);
    zwei();
    expect(titel()).toEqual([]);
  });

  it("meldet Abonnenten jede Änderung und gibt bis dahin dieselbe Liste zurück (useSyncExternalStore)", () => {
    let gemeldet = 0;
    const ende = angemeldeteKuerzel.abonnieren(() => gemeldet++);
    const vorher = angemeldeteKuerzel.lesen();
    expect(angemeldeteKuerzel.lesen()).toBe(vorher);
    const ab = meldeKuerzelAn(BELEG_WECHSEL_GRUPPE);
    expect(gemeldet).toBe(1);
    expect(angemeldeteKuerzel.lesen()).not.toBe(vorher);
    ab();
    expect(gemeldet).toBe(2);
    ende();
  });

  it("führt Suche, Seitenleiste und die Übersicht selbst unter „Global“", () => {
    const global = KUERZEL_GRUPPEN.filter((gruppe) => gruppe.titel === GLOBAL);
    expect(global).toEqual([SUCHE_GRUPPE, SEITENLEISTE_GRUPPE, UEBERSICHT_GRUPPE]);
    // Die globalen stehen am Ende der Übersicht
    expect(KUERZEL_GRUPPEN.slice(-global.length)).toEqual(global);
    // Strg+B ist im Textfeld fett, außerhalb die Seitenleiste: zwei Einträge mit denselben Tasten
    expect(FETT_KUERZEL).toEqual(EINKLAPP_KUERZEL);
  });

  it("erkennt Tasten: mod mit Strg oder ⌘, Buchstaben ohne Umschalt, bei ? und / zählt das Zeichen", () => {
    expect(passtTaste(druck("k", { ctrlKey: true }), PALETTE_KUERZEL)).toBe(true);
    expect(passtTaste(druck("K", { metaKey: true }), PALETTE_KUERZEL)).toBe(true);
    expect(passtTaste(druck("k"), PALETTE_KUERZEL)).toBe(false);
    expect(passtTaste(druck("k", { ctrlKey: true, shiftKey: true }), PALETTE_KUERZEL)).toBe(false);
    // AltGr meldet unter Windows Strg und Alt
    expect(passtTaste(druck("k", { ctrlKey: true, altKey: true }), PALETTE_KUERZEL)).toBe(false);
    expect(passtTaste(druck("j"), ["J"])).toBe(true);
    expect(passtTaste(druck("j", { ctrlKey: true }), ["J"])).toBe(false);
    expect(passtTaste(druck("J", { shiftKey: true }), ["J"])).toBe(false);
    expect(passtTaste(druck("Escape"), ["Esc"])).toBe(true);
    expect(passtTaste(druck(" "), ["Leertaste"])).toBe(true);
    expect(passtTaste(druck("ArrowRight"), ["→"])).toBe(true);
    expect(passtTaste(druck("ArrowLeft"), ["←"])).toBe(true);
    expect(passtTaste(druck("Enter", { metaKey: true }), BUCHEN_KUERZEL)).toBe(true);
    expect(passtTaste(druck("Enter"), BUCHEN_KUERZEL)).toBe(false);
    // Umschalt+ß auf ISO-DE, Umschalt+/ auf US: Ausgewertet wird das Zeichen
    expect(passtTaste(druck("?", { shiftKey: true }), ["?"])).toBe(true);
    expect(passtTaste(druck("?", { ctrlKey: true }), ["?"])).toBe(false);
    expect(passtTaste(druck("?", { altKey: true }), ["?"])).toBe(false);
    expect(passtTaste(druck("ß"), ["?"])).toBe(false);
    expect(passtTaste(druck("/", { shiftKey: true }), ["/"])).toBe(true);
  });

  it("lässt Eingabefeldern, Dialogen und Menüs ihre Tasten", () => {
    const imFeld = { ...FREI, imFeld: true };
    const imDialog = { ...FREI, imDialog: true };
    const imMenue = { ...FREI, imMenue: true };
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("j"), FREI)).toBe("naechster");
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("ArrowLeft"), FREI)).toBe("voriger");
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("x"), FREI)).toBeNull();
    // Im Feld tippt J, Esc gehört dem Feld; im Menü wechselt Pfeil rechts nicht den Beleg
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("j"), imFeld)).toBeNull();
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("Escape"), imFeld)).toBeNull();
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("ArrowRight"), imMenue)).toBeNull();
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("j"), imDialog)).toBeNull();
    // In einem Bereich, der waagrecht rollt (vergrößerter Beleg, #2155), rollen Pfeil links und rechts; J und K wechseln weiter
    const rolltQuer = { ...FREI, rolltQuer: true };
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("ArrowRight"), rolltQuer)).toBeNull();
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("ArrowLeft"), rolltQuer)).toBeNull();
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("j"), rolltQuer)).toBe("naechster");
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("Escape"), rolltQuer)).toBe("liste");
    expect(treffer(BELEG_BUCHEN_GRUPPE, druck("Enter", { ctrlKey: true }), rolltQuer)).toBe("buchen");
    // Strg+Enter bucht auch aus einem Eingabefeld und einem Menü, nicht über einem Dialog
    expect(treffer(BELEG_BUCHEN_GRUPPE, druck("Enter", { ctrlKey: true }), imFeld)).toBe("buchen");
    expect(treffer(BELEG_BUCHEN_GRUPPE, druck("Enter", { ctrlKey: true }), imMenue)).toBe("buchen");
    expect(treffer(BELEG_BUCHEN_GRUPPE, druck("Enter", { ctrlKey: true }), imDialog)).toBeNull();
    // Hat Esc schon ein Menü geschlossen, führt es nicht zur Liste; Strg+Enter bucht auch, wenn eine offene Auswahl
    // Enter übernommen hat (Codex und TDD-Review zum Umbau)
    const verbraucht = { ...FREI, verbraucht: true };
    expect(treffer(BELEG_WECHSEL_GRUPPE, druck("Escape"), verbraucht)).toBeNull();
    expect(treffer(BELEG_BUCHEN_GRUPPE, druck("Enter", { ctrlKey: true }), { ...imFeld, verbraucht: true })).toBe("buchen");
    // Strg+B klappt im Feld nicht die Seitenleiste ein, dort ist es fett
    expect(treffer(SEITENLEISTE_GRUPPE, druck("b", { ctrlKey: true }), FREI)).toBe("einklappen");
    expect(treffer(SEITENLEISTE_GRUPPE, druck("b", { ctrlKey: true }), imFeld)).toBeNull();
    // Die Suche: Strg+K auch im Feld und über einem Dialog (dort schließt sie sich), / tippt im Feld
    expect(treffer(SUCHE_GRUPPE, druck("k", { ctrlKey: true }), { ...imFeld, imDialog: true })).toBe("oeffnen");
    expect(treffer(SUCHE_GRUPPE, druck("/"), FREI)).toBe("oeffnen");
    expect(treffer(SUCHE_GRUPPE, druck("/"), imFeld)).toBeNull();
    // ? nicht im Feld und nicht über einem anderen Dialog
    expect(treffer(UEBERSICHT_GRUPPE, druck("?", { shiftKey: true }), FREI)).toBe("zeigen");
    expect(treffer(UEBERSICHT_GRUPPE, druck("?", { shiftKey: true }), imFeld)).toBeNull();
    expect(treffer(UEBERSICHT_GRUPPE, druck("?", { shiftKey: true }), imDialog)).toBeNull();
    // Fett, kursiv, unterstrichen wertet das Textfeld selbst aus
    expect(treffer(TEXTFELD_GRUPPE, druck("b", { ctrlKey: true }), imFeld)).toBeNull();
  });

  it("nennt für den Hinweis, was im Eingabefeld wirkt: nur Varianten mit mod, ohne die der Textfelder", () => {
    expect(imFeldTasten(abschnitte([SUCHE_GRUPPE, SEITENLEISTE_GRUPPE, UEBERSICHT_GRUPPE, TEXTFELD_GRUPPE]))).toEqual([PALETTE_KUERZEL]);
    expect(imFeldTasten(abschnitte([BELEG_WECHSEL_GRUPPE, BELEG_BUCHEN_GRUPPE, SUCHE_GRUPPE]))).toEqual([BUCHEN_KUERZEL, PALETTE_KUERZEL]);
    expect(imFeldTasten(abschnitte([BANK_ZUORDNEN_GRUPPE]))).toEqual([]);
  });

  it("führt jede Gruppe in KUERZEL_GRUPPEN, und jede wird mit useTastenkuerzel angemeldet", () => {
    const definiert = Object.entries(quelle).filter(([name]) => name.endsWith("_GRUPPE"));
    expect(definiert.map(([, gruppe]) => gruppe)).toEqual([...KUERZEL_GRUPPEN]);
    const angemeldet = quelldateien().flatMap(({ text }) => [...text.matchAll(/useTastenkuerzel\(\s*(\w+)/g)].map((treffer) => treffer[1]!));
    expect([...new Set(angemeldet)].sort()).toEqual(definiert.map(([name]) => name).sort());
  });

  it("hängt kein Kürzel an useTastenkuerzel vorbei an keydown", () => {
    // Diese Stellen schließen mit Esc, was sie selbst geöffnet haben (Flyout, Menü, aufgeklappter Name, Hilfe am Fragezeichen); das sind keine
    // Kürzel der Übersicht. Ein neues Kürzel kommt in lib/tastenkuerzel.ts und über useTastenkuerzel (DESIGN.md, Tastenkürzel).
    const erlaubt = ["components/EinklappKarte.tsx", "components/FirmaWechsler.tsx", "components/NavFlyout.tsx", "lib/use-tastenkuerzel.ts", "routes/_app.tsx"];
    const mitKeydown = quelldateien()
      .filter(({ text }) => /addEventListener\(\s*["']key(down|up|press)["']/.test(text))
      .map(({ pfad }) => pfad);
    expect(mitKeydown.sort()).toEqual(erlaubt);
  });

  it("stimmt mit den Tabellen in docs/barrierefreiheit.md überein", () => {
    const doku = readFileSync(new URL("../../../../docs/barrierefreiheit.md", import.meta.url), "utf8").split("\n");
    const tabelle = (kopf: string) => {
      const start = doku.indexOf(kopf);
      expect(start, kopf).toBeGreaterThan(-1);
      const ende = doku.findIndex((zeile, i) => i > start && !zeile.startsWith("|"));
      return doku.slice(start + 2, ende);
    };
    const ersteSpalte = (zeile: string) => zeile.split("|")[1]!;
    const steht = (zeilen: readonly string[], variante: readonly string[], wo: string) => {
      const formen = variante.includes("mod") ? [kuerzelText(variante, false), kuerzelText(variante, true)] : [kuerzelText(variante, false)];
      for (const form of formen)
        expect(
          zeilen.some((z) => z.includes(`\`${form}\``)),
          `${wo}: ${form}`,
        ).toBe(true);
    };
    const gruppenMit = (doku: string | undefined) => KUERZEL_GRUPPEN.filter((gruppe: KuerzelGruppe) => gruppe.doku === doku);
    // Globale Kürzel in der Tabelle „Mit der Tastatur bedienen“, je in der ersten Spalte
    const global = tabelle("| Taste | Wirkung |").map(ersteSpalte);
    for (const gruppe of gruppenMit(undefined)) {
      expect(gruppe.titel).toBe(GLOBAL);
      for (const variante of tasten(gruppe)) steht(global, variante, "Mit der Tastatur bedienen");
    }
    // Kürzel der Seiten und Textfelder: je Zeile mindestens eine Gruppe, und keine Gruppe ohne Zeile
    const seiten = tabelle("| Seite | Kürzel |");
    const zeilen = [...new Set(KUERZEL_GRUPPEN.flatMap((gruppe) => gruppe.doku ?? []))];
    expect(seiten.map((zeile) => zeilen.filter((doku) => ersteSpalte(zeile).includes(doku)).length)).toEqual(zeilen.map(() => 1));
    // Beide Richtungen: Jede Taste der Gruppen steht in der Zeile und jede Taste der Zeile in einer Gruppe (TDD-Review #2495)
    for (const doku of zeilen) {
      const zeile = seiten.find((z) => ersteSpalte(z).includes(doku))!;
      const inDoku = [...zeile.split("|")[2]!.matchAll(/`([^`]+)`/g)].map((treffer) => treffer[1]);
      const formen = gruppenMit(doku)
        .flatMap(tasten)
        .flatMap((v) => (v.includes("mod") ? [kuerzelText(v, false), kuerzelText(v, true)] : [kuerzelText(v, false)]));
      expect(formen.sort(), doku).toEqual(inDoku.sort());
    }
  });
});
