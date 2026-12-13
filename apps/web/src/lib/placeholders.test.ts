import { describe, expect, it } from "vitest";
import {
  braceQuery,
  completePlaceholder,
  filterPlaceholders,
  insertPlaceholder,
  type PlaceholderGroup,
  placeholderGroups,
  placeholderKeys,
  unknownPlaceholderHint,
} from "./placeholders.ts";

const GRUPPEN: PlaceholderGroup[] = [
  {
    label: "Beleg",
    items: [
      { key: "nummer", label: "Nummer", value: "2026-001" },
      { key: "betrag", label: "Gesamtbetrag", value: "1.190,00 €" },
      { key: "leistungszeitraum", label: "Leistungszeitraum", value: "" },
    ],
  },
  { label: "Kunde und Firma", items: [{ key: "kunde", label: "Name des Kunden" }] },
];

describe("Gruppen", () => {
  it("ordnet einen Katalog nach Gruppen in seiner Reihenfolge und setzt die Werte ein", () => {
    const groups = placeholderGroups(
      {
        nummer: { label: "Nummer", group: "Beleg" },
        kunde: { label: "Kunde", group: "Parteien" },
        datum: { label: "Datum", group: "Beleg", description: "Rechnungsdatum" },
      },
      { nummer: "2026-001", datum: "" },
    );
    expect(groups.map((g) => g.label)).toEqual(["Beleg", "Parteien"]);
    expect(groups[0]!.items).toEqual([
      { key: "nummer", label: "Nummer", description: undefined, value: "2026-001" },
      { key: "datum", label: "Datum", description: "Rechnungsdatum", value: "" },
    ]);
    expect(groups[1]!.items[0]!.value).toBeUndefined();
  });

  it("kennt die Namen aller Gruppen", () => {
    expect(placeholderKeys(GRUPPEN)).toEqual(["nummer", "betrag", "leistungszeitraum", "kunde"]);
  });
});

describe("Suche nach „{“", () => {
  it("zeigt ohne Text alle mit ihrer Gruppe", () => {
    const hits = filterPlaceholders(GRUPPEN, "");
    expect(hits).toHaveLength(4);
    expect(hits[3]).toMatchObject({ key: "kunde", group: "Kunde und Firma" });
  });

  it("stellt Namen mit dem Anfang vor Namen mit dem Text darin und die vor Treffern in der Bezeichnung", () => {
    expect(filterPlaceholders(GRUPPEN, "betr").map((h) => h.key)).toEqual(["betrag"]);
    expect(filterPlaceholders(GRUPPEN, "n").map((h) => h.key)).toEqual(["nummer", "leistungszeitraum", "kunde"]);
    // „Name des Kunden“: Treffer in der Bezeichnung, nach den Namen
    expect(filterPlaceholders(GRUPPEN, "name").map((h) => h.key)).toEqual(["kunde"]);
  });

  it("achtet nicht auf Groß- und Kleinschreibung", () => {
    expect(filterPlaceholders(GRUPPEN, "NUM").map((h) => h.key)).toEqual(["nummer"]);
  });

  it("findet nichts zu Unbekanntem", () => {
    expect(filterPlaceholders(GRUPPEN, "foo")).toEqual([]);
  });

  it("lässt die Gruppe weg, wenn das Feld nur eine hat", () => {
    const zeitraum: PlaceholderGroup[] = [
      {
        label: "Zeitraum",
        items: [
          { key: "zeitraum", label: "Zeitraum" },
          { key: "monat", label: "Monat" },
        ],
      },
    ];
    const hits = filterPlaceholders(zeitraum, "");
    expect(hits.map((h) => h.key)).toEqual(["zeitraum", "monat"]);
    for (const hit of hits) expect(hit.group).toBeUndefined();
    // Eine leere zweite Gruppe zählt nicht
    expect(filterPlaceholders([...zeitraum, { label: "Leer", items: [] }], "")[0]!.group).toBeUndefined();
  });
});

describe("Klammer vor der Schreibmarke", () => {
  it("liest das seit „{“ Getippte", () => {
    expect(braceQuery("Bitte {be", 9)).toEqual({ start: 6, query: "be" });
    expect(braceQuery("{", 1)).toEqual({ start: 0, query: "" });
  });

  it("endet an Leerzeichen, schließender Klammer und Text ohne Klammer", () => {
    expect(braceQuery("{be ", 4)).toBeNull();
    expect(braceQuery("{betrag}", 8)).toBeNull();
    expect(braceQuery("Bitte", 5)).toBeNull();
  });

  it("schaut nur bis zur Schreibmarke", () => {
    expect(braceQuery("{betrag} {nu und mehr", 12)).toEqual({ start: 9, query: "nu" });
  });
});

describe("Einfügen", () => {
  it("setzt den Platzhalter an die Schreibmarke, die Marke steht dahinter", () => {
    expect(insertPlaceholder("Bitte bis", 6, 6, "faellig")).toEqual({ text: "Bitte {faellig}bis", caret: 15, from: 6, to: 6, insert: "{faellig}" });
  });

  it("ersetzt eine Auswahl", () => {
    expect(insertPlaceholder("Betrag: XX", 8, 10, "betrag").text).toBe("Betrag: {betrag}");
  });

  it("vervollständigt das Angefangene und schließt die Klammer", () => {
    const edit = completePlaceholder("Bitte {be", 6, 9, "betrag");
    expect(edit.text).toBe("Bitte {betrag}");
    expect(edit.caret).toBe(14);
  });

  it("ersetzt mitten im Namen auch den Rest bis zur schließenden Klammer", () => {
    expect(completePlaceholder("{betrag} danach", 0, 4, "betrag").text).toBe("{betrag} danach");
  });

  it("lässt ein Wort hinter der Schreibmarke ohne schließende Klammer stehen", () => {
    expect(completePlaceholder("{nuweiter", 0, 3, "nummer").text).toBe("{nummer}weiter");
  });
});

describe("Unbekannte Platzhalter", () => {
  it("nennt einen oder mehrere in einem Satz", () => {
    expect(unknownPlaceholderHint([])).toBeNull();
    expect(unknownPlaceholderHint(["foo"])).toBe("{foo} kennt Haben hier nicht und lässt ihn als Text stehen.");
    expect(unknownPlaceholderHint(["a", "b", "c"])).toBe("{a}, {b} und {c} kennt Haben hier nicht und lässt sie als Text stehen.");
  });
});
