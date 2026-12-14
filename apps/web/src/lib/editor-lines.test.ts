import { describe, expect, it } from "vitest";
import {
  articleDiscount,
  articleTexts,
  insertCatalogLine,
  updateEditorLine,
  emptyLine,
  linesInLanguage,
  nullPosition,
  parseLine,
  positionenFehler,
  positionsFehler,
  toLineState,
} from "./editor-lines.ts";

const zeile = (patch: Partial<ReturnType<typeof emptyLine>>) => ({ ...emptyLine("Std.", 1900), ...patch });
const gueltig = { description: "Beratung", quantity: "2", unitPrice: "95,00" };
const ohneFehler = { bezeichnung: null, menge: null, einzelpreis: null, rabatt: null };

it("rechnet den Betrag je Einheit in die Preisart des Belegs um und lässt einen bearbeiteten Rabatt stehen", () => {
  const artikel = {
    taxRate: 1900,
    priceIncludesTax: true,
    discounts: [{ contactId: "a", discount: { kind: "betrag" as const, value: 595 } }],
  };
  const zeileA = { ...zeile(gueltig), ...articleDiscount(artikel, "a", "2", "netto") };
  expect(zeileA.discount).toBe("10,00");
  expect(articleDiscount(artikel, "b", "2", "netto").discount).toBe("");
  expect(articleDiscount(artikel, "a", "2", "brutto").discount).toBe("11,90");
  expect(updateEditorLine(zeileA, { quantity: "1,5" }).discount).toBe("7,50");
  for (const discount of ["", "3,00", "10 %"]) {
    expect(updateEditorLine(updateEditorLine(zeileA, { discount }), { quantity: "3" }).discount).toBe(discount);
  }
});

it("behält beim Einfügen aus dem Katalog die Gliederung der leeren Position und hängt bei eigenen Eingaben an", () => {
  const artikel = zeile(gueltig);
  const gliederung = { heading: "Montagekosten", subtotalAfter: true, hidePrice: true };
  expect(insertCatalogLine([zeile({})], artikel)).toEqual([artikel]);
  expect(insertCatalogLine([zeile(gliederung)], artikel)).toEqual([{ ...artikel, ...gliederung }]);
  for (const eingabe of [{ quantity: "3" }, { detail: "Anfahrt" }, { itemNumber: "A1" }, { discount: "5 %" }]) {
    const erste = zeile(eingabe);
    expect(insertCatalogLine([erste], artikel)).toEqual([erste, artikel]);
  }
});

describe("positionsFehler", () => {
  it("ist ohne Fehler für eine vollständige Position", () => {
    expect(positionsFehler(zeile(gueltig))).toEqual(ohneFehler);
  });

  it("nennt je Feld nur dessen Fehler", () => {
    expect(positionsFehler(zeile({ quantity: "0" }))).toEqual({
      bezeichnung: "Bezeichnung fehlt.",
      menge: "Menge muss eine Zahl über 0 sein.",
      einzelpreis: "Einzelpreis fehlt.",
      rabatt: null,
    });
    expect(positionsFehler(zeile({ ...gueltig, unitPrice: "" }))).toEqual({ ...ohneFehler, einzelpreis: "Einzelpreis fehlt." });
  });

  it("Bezeichnung: Pflicht und höchstens 500 Zeichen wie der Server", () => {
    expect(positionsFehler(zeile({ ...gueltig, description: "   " })).bezeichnung).toBe("Bezeichnung fehlt.");
    expect(positionsFehler(zeile({ ...gueltig, description: ` ${"x".repeat(500)} ` })).bezeichnung).toBeNull();
    expect(positionsFehler(zeile({ ...gueltig, description: "x".repeat(501) })).bezeichnung).toBe("Bezeichnung darf höchstens 500 Zeichen lang sein.");
  });

  it("Menge: über 0, höchstens drei Nachkommastellen und bis 1.000.000 wie der Server", () => {
    const menge = (quantity: string) => positionsFehler(zeile({ ...gueltig, quantity })).menge;
    expect(menge("0,001")).toBeNull();
    expect(menge("1.000.000")).toBeNull();
    expect(menge("")).toBe("Menge fehlt.");
    for (const falsch of ["0", "abc", "-1", "1,0005"]) expect(menge(falsch)).toBe("Menge muss eine Zahl über 0 sein.");
    expect(menge("1.000.000,001")).toBe("Menge darf höchstens 1.000.000 sein.");
  });

  it("Einzelpreis: als Betrag lesbar, auch negativ, bis 100.000.000,00 wie der Server", () => {
    const preis = (unitPrice: string) => positionsFehler(zeile({ ...gueltig, unitPrice })).einzelpreis;
    expect(preis("0")).toBeNull();
    expect(preis("-50,00")).toBeNull();
    expect(preis("100.000.000,00")).toBeNull();
    expect(preis("-100.000.000,00")).toBeNull();
    expect(preis("12€50")).toBe("Einzelpreis ist kein gültiger Betrag.");
    const grenze = "Einzelpreis muss zwischen -100.000.000,00 und 100.000.000,00 liegen.";
    expect(preis("100.000.000,01")).toBe(grenze);
    expect(preis("-100.000.000,01")).toBe(grenze);
  });

  it("Rabatt: lesbar, nicht höher als die Position und als Betrag bis 100.000.000,00 wie der Server", () => {
    const rabatt = (patch: Partial<ReturnType<typeof emptyLine>>) => positionsFehler(zeile({ ...gueltig, ...patch })).rabatt;
    expect(rabatt({ discount: "10 %" })).toBeNull();
    expect(rabatt({ discount: "190,00" })).toBeNull();
    expect(rabatt({ discount: "abc" })).toBe("Rabatt muss ein Prozentsatz bis 100 % oder ein Betrag sein.");
    expect(rabatt({ discount: "101 %" })).toBe("Rabatt muss ein Prozentsatz bis 100 % oder ein Betrag sein.");
    expect(rabatt({ discount: "190,01" })).toBe("Der Rabatt ist höher als die Position.");
    expect(rabatt({ quantity: "2", unitPrice: "100.000.000,00", discount: "100.000.000,01" })).toBe("Rabatt darf als Betrag höchstens 100.000.000,00 sein.");
  });

  it("Rabatt bleibt ohne Fehler, wo die Position keinen hat (Serienrechnung)", () => {
    expect(positionsFehler({ description: "Wartung {monat}", quantity: "1", unitPrice: "abc" })).toEqual({
      ...ohneFehler,
      einzelpreis: "Einzelpreis ist kein gültiger Betrag.",
    });
    expect(positionsFehler({ description: "Wartung {monat}", quantity: "1", unitPrice: "120,00" })).toEqual(ohneFehler);
  });
});

describe("positionenFehler", () => {
  it("gibt je Position und Feld einen eigenen Schlüssel für useSubmitCheck", () => {
    const erste = zeile({ ...gueltig, unitPrice: "" });
    const zweite = zeile({ quantity: "0", unitPrice: "10" });
    expect(positionenFehler([erste, zweite])).toEqual({
      [`pos-${erste.key}-bezeichnung`]: null,
      [`pos-${erste.key}-menge`]: null,
      [`pos-${erste.key}-einzelpreis`]: "Einzelpreis fehlt.",
      [`pos-${erste.key}-rabatt`]: null,
      [`pos-${zweite.key}-bezeichnung`]: "Bezeichnung fehlt.",
      [`pos-${zweite.key}-menge`]: "Menge muss eine Zahl über 0 sein.",
      [`pos-${zweite.key}-einzelpreis`]: null,
      [`pos-${zweite.key}-rabatt`]: null,
    });
  });
});

describe("Artikeltexte nach der Sprache des Belegs (#2150)", () => {
  const artikel = { description: "Beratung", detail: "Konzeption", descriptionEn: "Consulting", detailEn: "Concept" };

  it("nimmt im englischen Beleg die englischen Texte, im deutschen die deutschen", () => {
    expect(articleTexts(artikel, "en")).toEqual({ description: "Consulting", detail: "Concept" });
    expect(articleTexts(artikel, "de")).toEqual({ description: "Beratung", detail: "Konzeption" });
  });

  it("nimmt je Feld den deutschen Text, wenn der englische leer ist", () => {
    expect(articleTexts({ ...artikel, descriptionEn: "", detailEn: "" }, "en")).toEqual({ description: "Beratung", detail: "Konzeption" });
    expect(articleTexts({ ...artikel, detailEn: "" }, "en")).toEqual({ description: "Consulting", detail: "Konzeption" });
  });
});

describe("Sprache wechseln: Positionen aus dem Katalog nehmen die Texte der neuen Sprache (#2150)", () => {
  const artikel = { number: "B-01", description: "Beratung", detail: "Konzeption", descriptionEn: "Consulting", detailEn: "Concept" };
  const position = (patch: Partial<ReturnType<typeof emptyLine>>) => zeile({ itemNumber: "B-01", description: "Beratung", detail: "Konzeption", ...patch });

  it("tauscht unveränderte Positionen hin und zurück, Menge und Preis bleiben", () => {
    const [en] = linesInLanguage([position({ quantity: "3", unitPrice: "80,00" })], [artikel], "de", "en");
    expect(en).toMatchObject({ description: "Consulting", detail: "Concept", quantity: "3", unitPrice: "80,00" });
    expect(linesInLanguage([en!], [artikel], "en", "de")[0]).toMatchObject({ description: "Beratung", detail: "Konzeption" });
  });

  it("lässt geänderte Texte, andere Artikelnummern und freie Positionen stehen", () => {
    const lines = [
      position({ description: "Beratung vor Ort" }),
      position({ detail: "laut Bestellung 4711" }),
      position({ itemNumber: "B-02" }),
      zeile({ description: "Fahrtkosten" }),
    ];
    expect(linesInLanguage(lines, [artikel], "de", "en")).toEqual(lines);
  });

  it("nimmt bei leerem englischem Text den deutschen", () => {
    const ohne = { ...artikel, detailEn: "" };
    expect(linesInLanguage([position({})], [ohne], "de", "en")[0]).toMatchObject({ description: "Consulting", detail: "Konzeption" });
  });
});

describe("Positionen zu 0,00 € (#2430)", () => {
  const gespeichert = { description: "Anfahrt", quantity: 1000, unit: "Psch.", unitPrice: 0, taxRate: 1900 as const };

  it("eine gespeicherte Position zu 0,00 € steht nach dem Öffnen mit 0,00 da und bleibt vollständig", () => {
    const zeile = toLineState(gespeichert);
    expect(zeile.unitPrice).toBe("0,00");
    expect(positionsFehler(zeile).einzelpreis).toBeNull();
    // Unvollständige Positionen fielen beim Speichern weg (keepLayout); diese bleibt
    expect(parseLine(zeile)).toMatchObject({ valid: true, unitPrice: 0, description: "Anfahrt" });
  });

  it("die leere Zeile eines neuen Entwurfs bleibt leer, andere Preise wie bisher", () => {
    expect(toLineState({ ...gespeichert, description: "" }).unitPrice).toBe("");
    expect(toLineState({ ...gespeichert, description: "  " }).unitPrice).toBe("");
    expect(toLineState({ ...gespeichert, unitPrice: 9500 }).unitPrice).toBe("95,00");
    expect(toLineState({ ...gespeichert, unitPrice: -1250 }).unitPrice).toBe("-12,50");
  });

  it("nullPosition: nur eine vollständige Position, deren Betrag 0,00 € ist", () => {
    const geparst = (patch: Partial<ReturnType<typeof emptyLine>>) => parseLine(zeile({ description: "Anfahrt", ...patch }));
    expect(nullPosition(geparst({ unitPrice: "0,00" }))).toBe(true);
    expect(nullPosition(geparst({ unitPrice: "0" }))).toBe(true);
    // Menge × Preis rundet auf 0 Cent wie beim Festschreiben (lineAmount)
    expect(nullPosition(geparst({ quantity: "0,001", unitPrice: "1,00" }))).toBe(true);
    expect(nullPosition(geparst({ unitPrice: "0,01" }))).toBe(false);
    expect(nullPosition(geparst({ unitPrice: "-5,00" }))).toBe(false);
    // Unvollständig: Der Fehler am Feld genügt, ein Hinweis käme doppelt
    expect(nullPosition(geparst({ unitPrice: "" }))).toBe(false);
    expect(nullPosition(geparst({ unitPrice: "0,00", description: "" }))).toBe(false);
  });

  it("nullPosition: ab einem halben Cent zählt die Position wie beim Festschreiben (lineAmount rundet kaufmännisch)", () => {
    const geparst = (quantity: string, unitPrice: string) => parseLine(zeile({ description: "Anfahrt", quantity, unitPrice }));
    expect(nullPosition(geparst("0,001", "4,99"))).toBe(true); // 0,499 Cent → 0
    expect(nullPosition(geparst("0,001", "5,00"))).toBe(false); // 0,5 Cent → 1 Cent
    expect(nullPosition(geparst("0,001", "-5,00"))).toBe(false); // −0,5 Cent → −1 Cent
  });
});
