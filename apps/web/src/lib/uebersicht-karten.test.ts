import { describe, expect, it } from "vitest";
import { KARTEN_AB_WERK, type Karte, kartenLesen, kartenReihen, karteVerschieben } from "./uebersicht-karten.ts";

const ids = (karten: readonly Karte[]) => karten.map((karte) => karte.id);

describe("Karten der Übersicht (#4067)", () => {
  it("ohne gespeicherte Wahl gilt die Reihenfolge ab Werk, alle sichtbar", () => {
    expect(kartenLesen(null)).toEqual(KARTEN_AB_WERK);
    expect(ids(KARTEN_AB_WERK)).toEqual(["kennzahlen", "voranmeldungen", "rechnungen"]);
    expect(KARTEN_AB_WERK.every((karte) => karte.sichtbar)).toBe(true);
  });

  it("behält gespeicherte Reihenfolge und Ausgeblendetes", () => {
    const wahl: Karte[] = [
      { id: "rechnungen", sichtbar: true },
      { id: "voranmeldungen", sichtbar: false },
      { id: "kennzahlen", sichtbar: true },
    ];
    expect(kartenLesen(wahl)).toEqual(wahl);
  });

  it.each([
    { neu: "mitten drin", gespeichert: ["rechnungen", "kennzahlen"], danach: ["rechnungen", "kennzahlen", "voranmeldungen"] },
    { neu: "ganz vorn", gespeichert: ["rechnungen", "voranmeldungen"], danach: ["kennzahlen", "rechnungen", "voranmeldungen"] },
    { neu: "ganz hinten", gespeichert: ["voranmeldungen", "kennzahlen"], danach: ["voranmeldungen", "rechnungen", "kennzahlen"] },
  ])("eine Karte aus einem Update steht sichtbar hinter der, die ab Werk vor ihr steht ($neu)", ({ gespeichert, danach }) => {
    const karten = kartenLesen(gespeichert.map((id) => ({ id, sichtbar: false })));
    expect(ids(karten)).toEqual(danach);
    expect(karten.filter((karte) => karte.sichtbar)).toHaveLength(1);
  });

  it("vergisst Karten, die es nicht mehr gibt", () => {
    expect(
      ids(
        kartenLesen([
          { id: "wetter", sichtbar: true },
          { id: "rechnungen", sichtbar: true },
        ]),
      ),
    ).toEqual(["kennzahlen", "voranmeldungen", "rechnungen"]);
  });

  it("schiebt eine Karte um einen Platz, am Rand bleibt alles stehen", () => {
    expect(ids(karteVerschieben(KARTEN_AB_WERK, "rechnungen", -1))).toEqual(["kennzahlen", "rechnungen", "voranmeldungen"]);
    expect(ids(karteVerschieben(KARTEN_AB_WERK, "kennzahlen", 1))).toEqual(["voranmeldungen", "kennzahlen", "rechnungen"]);
    expect(karteVerschieben(KARTEN_AB_WERK, "kennzahlen", -1)).toEqual(KARTEN_AB_WERK);
    expect(karteVerschieben(KARTEN_AB_WERK, "rechnungen", 1)).toEqual(KARTEN_AB_WERK);
  });

  it("stellt nur Listen nebeneinander, die aufeinander folgen", () => {
    expect(kartenReihen(["kennzahlen", "voranmeldungen", "rechnungen"])).toEqual([["kennzahlen"], ["voranmeldungen", "rechnungen"]]);
    expect(kartenReihen(["rechnungen", "kennzahlen", "voranmeldungen"])).toEqual([["rechnungen"], ["kennzahlen"], ["voranmeldungen"]]);
    expect(kartenReihen([])).toEqual([]);
  });
});
