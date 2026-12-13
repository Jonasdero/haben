import { listBlocks } from "@haben/core";
import { describe, expect, it } from "vitest";
import {
  alternativenImBlock,
  einheitenAus,
  gruppenLagen,
  linesAusZeilen,
  setztBlockFort,
  tauscheUntereinander,
  verschiebeZeilen,
  type Zeile,
  zeilenAus,
} from "./positionszeilen.ts";

type L = { name: string; heading: string | null; subtotalAfter: boolean };
const pos = (name: string, heading: string | null = null, subtotalAfter = false): L => ({ name, heading, subtotalAfter });

// Anfahrt | Website: Konzept, Design + Zwischensumme | Reisekosten | Hosting: Server, Wartung
const beispiel = [pos("Anfahrt"), pos("Konzept", "Website"), pos("Design", null, true), pos("Reisekosten"), pos("Server", "Hosting"), pos("Wartung")];

/** Namen nach dem Verschieben, Überschrift als „#Name“, Zwischensumme als „=“; null, wenn es nicht geht */
function nach(lines: L[], from: number, to: number): string[] | null {
  const zeilen = zeilenAus(lines);
  const blocks = listBlocks(zeilen.length, () => false);
  const neu = linesAusZeilen(lines, verschiebeZeilen(zeilen, blocks, from, to));
  return neu?.flatMap((l) => [...(l.heading !== null ? [`#${l.heading}`] : []), l.name, ...(l.subtotalAfter ? ["="] : [])]) ?? null;
}

describe("Zeilen des Editors (#2259)", () => {
  it("kennt Anfang, Mitte und Ende jeder Gruppe für ihren Rahmen (#2343)", () => {
    const zeilen = zeilenAus(beispiel);
    // Anfahrt | #Website Konzept Design = | Reisekosten | #Hosting Server Wartung
    expect(
      gruppenLagen(
        zeilen,
        listBlocks(zeilen.length, () => false),
      ),
    ).toEqual([null, "anfang", "mitte", "mitte", "ende", null, "anfang", "mitte", "ende"]);
  });

  it("schließt den Rahmen auch um eine Gruppe, die beim Ziehen an der Überschrift ein einziger Block ist (#2343)", () => {
    const zeilen = zeilenAus(beispiel);
    // Beim Ziehen an einer Überschrift sind die Blöcke die Einheiten (useSortableList, einheiten): je Gruppe ein Block
    const { einheiten } = einheitenAus(
      zeilen,
      listBlocks(zeilen.length, () => false),
    );
    // Anfahrt | #Website Konzept Design = | Reisekosten | #Hosting Server Wartung: Rahmen oben und unten zu
    expect(gruppenLagen(zeilen, einheiten)).toEqual([null, "ganz", null, "ganz"]);
  });

  it("eine Überschrift an einer Alternative beginnt keine Gruppe, wie bei den Nummern (2.1a)", () => {
    // Website: Konzept, Design (Alternative mit eigener Überschrift) + Zwischensumme | Reisekosten
    const lines = [pos("Konzept", "Website"), { ...pos("Design", "Premium", true), kind: "alternative" }, pos("Reisekosten")];
    const zeilen = zeilenAus(lines);
    const { einheiten } = einheitenAus(
      zeilen,
      listBlocks(zeilen.length, () => false),
    );
    // Eine Einheit für die ganze Gruppe Website bis zur Zwischensumme, dann Reisekosten
    expect(einheiten.map((e) => e.length)).toEqual([5, 1]);
  });

  it("macht Überschrift und Zwischensumme zu eigenen Zeilen und zurück", () => {
    const zeilen = zeilenAus(beispiel);
    expect(zeilen.map((z: Zeile) => z.art[0])).toEqual(["p", "u", "p", "p", "z", "p", "u", "p", "p"]);
    expect(linesAusZeilen(beispiel, zeilen)).toEqual(beispiel);
  });

  it("verschiebt mit der Überschrift die ganze Gruppe, bis zu ihrer Zwischensumme", () => {
    // Zeile 1 ist „Website“, Ziel Zeile 0 (Anfahrt)
    expect(nach(beispiel, 1, 0)).toEqual(["#Website", "Konzept", "Design", "=", "Anfahrt", "Reisekosten", "#Hosting", "Server", "Wartung"]);
  });

  it("verschiebt eine Gruppe mit „Nach unten“ hinter die nächste Einheit, nicht auf sich selbst", () => {
    // „Nach unten“ an „Website“ (Zeile 1) zielt auf den nächsten Block, ihre eigene erste Position Konzept
    expect(nach(beispiel, 1, 2)).toEqual(["Anfahrt", "Reisekosten", "#Website", "Konzept", "Design", "=", "#Hosting", "Server", "Wartung"]);
    // Danach steht Hosting: ein weiteres Mal nach unten springt Website über die ganze Gruppe
    const einmal = [pos("Anfahrt"), pos("Reisekosten"), pos("Konzept", "Website"), pos("Design", null, true), pos("Server", "Hosting"), pos("Wartung")];
    expect(nach(einmal, 2, 3)).toEqual(["Anfahrt", "Reisekosten", "#Hosting", "Server", "Wartung", "#Website", "Konzept", "Design", "="]);
  });

  it("springt mit einer Gruppe über eine ganze andere Gruppe, nie in sie hinein", () => {
    // „Hosting“ (Zeile 6) nach oben auf Reisekosten, dann auf die Zwischensumme der Gruppe Website
    expect(nach(beispiel, 6, 5)).toEqual(["Anfahrt", "#Website", "Konzept", "Design", "=", "#Hosting", "Server", "Wartung", "Reisekosten"]);
    expect(nach(beispiel, 6, 4)).toEqual(["Anfahrt", "#Hosting", "Server", "Wartung", "#Website", "Konzept", "Design", "=", "Reisekosten"]);
  });

  it("lässt die Überschrift stehen, wenn eine Position wandert; die Position landet in der Gruppe, in der sie abgelegt wird", () => {
    // Anfahrt (Zeile 0) hinter Konzept (Zeile 2): erste Position der Gruppe bleibt Konzept
    expect(nach(beispiel, 0, 2)).toEqual(["#Website", "Konzept", "Anfahrt", "Design", "=", "Reisekosten", "#Hosting", "Server", "Wartung"]);
    // Konzept (Zeile 2) nach oben über die Überschrift: Design wird erste Position von Website
    expect(nach(beispiel, 2, 1)).toEqual(["Anfahrt", "Konzept", "#Website", "Design", "=", "Reisekosten", "#Hosting", "Server", "Wartung"]);
  });

  it("hält die Zwischensumme am Ende der Gruppe; dahinter steht eine Position wieder oben", () => {
    // Design (Zeile 3) hinter die Zwischensumme: Konzept trägt sie jetzt
    expect(nach(beispiel, 3, 4)).toEqual(["Anfahrt", "#Website", "Konzept", "=", "Design", "Reisekosten", "#Hosting", "Server", "Wartung"]);
    // Reisekosten (Zeile 5) vor die Zwischensumme: gehört zur Gruppe
    expect(nach(beispiel, 5, 4)).toEqual(["Anfahrt", "#Website", "Konzept", "Design", "Reisekosten", "=", "#Hosting", "Server", "Wartung"]);
  });

  it("verschiebt keine Zwischensumme und leert keine Gruppe", () => {
    expect(nach(beispiel, 4, 3)).toEqual(nach(beispiel, 0, 0));
    const einzeln = [pos("Konzept", "Website", true), pos("Server")];
    // Die einzige Position der Gruppe hinter die Zwischensumme: die Gruppe wäre leer
    expect(nach(einzeln, 1, 3)).toBeNull();
  });

  it("nimmt im Angebot eine Hauptposition mit ihrer Alternative als Block mit, in der Gruppe und allein (#358)", () => {
    // Anfahrt | Website: Konzept, Konzept B (Alternative) + Zwischensumme | Reisekosten
    const lines = [pos("Anfahrt"), pos("Konzept", "Website"), pos("Konzept B", null, true), pos("Reisekosten")];
    const alternative = new Set(["Konzept B"]);
    const zeilen = zeilenAus(lines);
    const blocks = listBlocks(zeilen.length, (i) => zeilen[i]!.art === "position" && alternative.has(lines[zeilen[i]!.line]!.name));
    const namen = (from: number, to: number) =>
      linesAusZeilen(lines, verschiebeZeilen(zeilen, blocks, from, to))?.flatMap((l) => [
        ...(l.heading !== null ? [`#${l.heading}`] : []),
        l.name,
        ...(l.subtotalAfter ? ["="] : []),
      ]);
    // Blöcke: Anfahrt, #Website, Konzept + Konzept B, =, Reisekosten; die Gruppe nach oben
    expect(namen(1, 0)).toEqual(["#Website", "Konzept", "Konzept B", "=", "Anfahrt", "Reisekosten"]);
    // Konzept mit Alternative aus der Gruppe nach unten hinter die Zwischensumme: Die Gruppe wäre leer, es bleibt
    expect(linesAusZeilen(lines, verschiebeZeilen(zeilen, blocks, 2, 3))).toBeNull();
  });

  it("hält im Angebot die Alternative bei ihrer Hauptposition, auch wenn diese eine Zwischensumme hat (#358)", () => {
    // Website + Zwischensumme | Website günstig (Alternative) | Hosting
    const lines = [pos("Website", null, true), pos("Website günstig"), pos("Hosting")];
    const zeilen = zeilenAus(lines);
    const blocks = listBlocks(zeilen.length, (i) => setztBlockFort(zeilen, i, (line) => line === 1));
    // Ein Block aus Website, Zwischensumme und Alternative, dann Hosting
    expect(blocks.map((b) => b.length)).toEqual([3, 1]);
    // Hosting nach oben springt über den ganzen Block
    expect(linesAusZeilen(lines, verschiebeZeilen(zeilen, blocks, 1, 0))?.map((l) => l.name)).toEqual(["Hosting", "Website", "Website günstig"]);
  });

  it("schließt die Gruppe mit einem Block, in dem ihre Zwischensumme steht", () => {
    // #Website: Konzept + Zwischensumme | Konzept B (Alternative) | Reisekosten; Reisekosten steht oben, nicht in der Gruppe
    const lines = [pos("Konzept", "Website", true), pos("Konzept B"), pos("Reisekosten")];
    const zeilen = zeilenAus(lines);
    const blocks = listBlocks(zeilen.length, (i) => setztBlockFort(zeilen, i, (line) => line === 1));
    // Die Gruppe Website nach unten springt über Reisekosten
    expect(linesAusZeilen(lines, verschiebeZeilen(zeilen, blocks, 0, 1))?.map((l) => l.name)).toEqual(["Reisekosten", "Konzept", "Konzept B"]);
  });

  it("macht aus einer Überschrift ohne Text keine Gruppe, wie auf dem Blatt", () => {
    // Überschrift über A noch leer, dann B, dann Hosting: C. Hosting nach oben springt nur über B, nicht über A und B
    const lines = [pos("A", ""), pos("B"), pos("C", "Hosting")];
    expect(nach(lines, 3, 2)).toEqual(["#", "A", "#Hosting", "C", "B"]);
  });

  it("verschiebt eine Gruppe ohne Zwischensumme bis vor die nächste Überschrift", () => {
    const zwei = [pos("A1", "A"), pos("A2"), pos("B1", "B")];
    expect(nach(zwei, 3, 0)).toEqual(["#B", "B1", "#A", "A1", "A2"]);
  });
});

describe("Alternativen im Block (#355)", () => {
  it("teilt einen Block in Hauptposition mit Zwischensumme und die Alternativen mit ihren Zeilen", () => {
    const zeilen: Zeile[] = [
      { art: "ueberschrift", line: 0 },
      { art: "position", line: 0 },
      { art: "zwischensumme", line: 0 },
      { art: "position", line: 1 },
      { art: "ueberschrift", line: 2, leer: true },
      { art: "position", line: 2 },
    ];
    const { vorne, alternativen, danach } = alternativenImBlock(zeilen);
    expect(vorne).toEqual(zeilen.slice(0, 3));
    expect(alternativen).toEqual([1, 2]);
    expect(danach).toEqual(zeilen.slice(3));
  });

  it("lässt einen Block ohne Alternative ganz vorne", () => {
    const zeilen: Zeile[] = [{ art: "position", line: 4 }];
    expect(alternativenImBlock(zeilen)).toEqual({ vorne: zeilen, alternativen: [], danach: [] });
  });

  it("tauscht nur die genannten Positionen, an ihren Stellen; alle anderen bleiben", () => {
    const lines = [{ key: 1 }, { key: 2 }, { key: 3 }, { key: 4 }];
    expect(tauscheUntereinander(lines, new Set([2, 3]), (keys) => [...keys].reverse()).map((l) => l.key)).toEqual([1, 3, 2, 4]);
  });
});
