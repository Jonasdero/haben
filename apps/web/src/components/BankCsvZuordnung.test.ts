import { readFileSync } from "node:fs";
import {
  BANK_CSV_FIELDS,
  type BankCsvField,
  type BankCsvFile,
  type BankCsvMapping,
  bankMappingProblem,
  parseMappedStatement,
  readBankCsv,
  unassignedDirection,
} from "@haben/import/bank-zuordnung";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DublettenHinweis, VorzeichenFeld } from "./BankCsvVorzeichen.tsx";
import {
  hakenSetzen,
  hakenVomVorigenKonto,
  hinweiseZurZuordnung,
  kontoNachladen,
  mitSpalte,
  richtungenText,
  spalteWaehlen,
  vorzeichenZaehlt,
  zeigtZurueckgesetzt,
  type ZuordnungStart,
  zuordnungBeginnen,
  zuordnungFuerKonto,
  zuordnungNachladen,
  zurueckgesetztText,
} from "./bank-csv-zuordnung-start.ts";

const RECORDS = [
  { line: 1, cells: ["Buchungstag", "Gegenpartei", "Text", "Betrag"] },
  { line: 2, cells: ["2026-10-01", "Hafen Immobilien", "Miete Oktober", "-1190,00"] },
];

const STORED: BankCsvMapping = {
  header: ["Buchungstag", "Gegenpartei", "Text", "Betrag"],
  columns: {
    bookingDate: 0,
    amount: 3,
    counterpartyName: 1,
    purpose: 2,
  },
  amountFormat: "de",
};

describe("zuordnungNachladen", () => {
  it("übernimmt eine nachträglich geladene Zuordnung am Konto, solange im Dialog nichts geändert wurde", () => {
    const anfang = zuordnungNachladen(null, RECORDS, null, false);
    expect(anfang.saved).toBe(false);

    const nachgeladen = zuordnungNachladen(anfang, RECORDS, STORED, false);
    expect(nachgeladen.saved).toBe(true);
    expect(nachgeladen.mapping.columns.purpose).toBe(2);
  });

  it("überschreibt Änderungen des Nutzers nicht mehr", () => {
    const anfang = zuordnungNachladen(null, RECORDS, null, false);
    const geaendert = { ...anfang, mapping: { ...anfang.mapping, columns: { ...anfang.mapping.columns, purpose: null } }, saved: false };

    const danach = zuordnungNachladen(geaendert, RECORDS, STORED, true);
    expect(danach).toBe(geaendert);
  });

  it("behält den bisherigen Stand, wenn die nachgeladene Zuordnung nicht zur Kopfzeile passt", () => {
    const anfang = zuordnungNachladen(null, RECORDS, null, false);
    const fremd: BankCsvMapping = { ...STORED, header: ["Datum", "Wert"] };

    const danach = zuordnungNachladen(anfang, RECORDS, fremd, false);
    expect(danach).toBe(anfang);
  });

  it("übernimmt eine aktualisierte gespeicherte Zuordnung, wenn der Dialog vor router.invalidate() noch den alten Stand sah", () => {
    const alt = zuordnungNachladen(null, RECORDS, STORED, false);
    expect(alt.saved).toBe(true);
    expect(alt.mapping.columns.purpose).toBe(2);

    const aktualisiert: BankCsvMapping = {
      ...STORED,
      columns: { ...STORED.columns, purpose: null },
    };
    const danach = zuordnungNachladen(alt, RECORDS, aktualisiert, false);
    expect(danach.saved).toBe(true);
    expect(danach.mapping.columns.purpose).toBeNull();
  });
});

/*
 * Regel: Hat die Person nichts geändert, zeigt der Dialog nach dem Wechsel auf Konto B, was er zeigte, wäre B zuerst gewählt
 * worden. Was sie selbst gewählt hat, bleibt, samt den Feldern, die dazugehören („Zusammengehörige Felder beim
 * Kontowechsel“); der Rest aus der Zuordnung von Konto A geht.
 */
describe("Konto im Dialog wechseln (#521)", () => {
  // Haben schlägt für diese Kopfzeile Buchungstag, Name der Gegenseite, Zweck, Betrag und die Richtung vor
  const DATEI = [
    { line: 1, cells: ["Buchungstag", "Name", "Zweck", "Betrag", "S/H", "Notiz"] },
    { line: 2, cells: ["01.10.2026", "Hafen Immobilien", "Miete Oktober", "1190,00", "S", "privat"] },
  ];
  const HEADER = DATEI[0]!.cells;
  /** Zuordnung von Konto A: ohne Richtung, umgekehrt, der Zweck aus „Notiz“ */
  const KONTO_A: BankCsvMapping = { header: HEADER, columns: { bookingDate: 0, amount: 3, purpose: 5 }, amountFormat: "en", invertSign: true };
  const ANDERE_KOPFZEILE: BankCsvMapping = { ...KONTO_A, header: ["Datum", "Wert"], columns: { bookingDate: 0, amount: 1 } };
  const ohneKonto = () => zuordnungBeginnen(DATEI, null);
  const beiA = () => zuordnungBeginnen(DATEI, KONTO_A);

  it.each([
    ["ohne gespeicherte Zuordnung", null],
    ["mit einer Zuordnung für eine andere Kopfzeile", ANDERE_KOPFZEILE],
  ])("Konto %s: Satz, Haken, Spalten und Zahlenformat von Konto A sind weg", (_fall, stored) => {
    expect(beiA()).toMatchObject({ saved: true, mapping: KONTO_A });
    const danach = zuordnungFuerKonto(beiA(), DATEI, stored);
    expect(danach).toEqual({ ...zuordnungBeginnen(DATEI, stored), zurueckgesetzt: true });
    expect(danach.saved).toBe(false);
    expect(danach.mapping).toMatchObject({ amountFormat: "de", columns: { purpose: 2, direction: 4 } });
    expect(danach.mapping.invertSign ?? false).toBe(false);
  });

  it("Konto mit Zuordnung für dieselbe Kopfzeile: es gilt seine, auch über eigene Änderungen hinweg", () => {
    const kontoB: BankCsvMapping = { ...KONTO_A, columns: { bookingDate: 0, amount: 3, direction: 4 }, amountFormat: "de", invertSign: false };
    for (const bisher of [beiA(), spalteWaehlen(beiA(), "purpose", 2), ohneKonto()]) {
      const danach = zuordnungFuerKonto(bisher, DATEI, kontoB);
      expect(danach).toEqual(zuordnungBeginnen(DATEI, kontoB));
      expect(danach).toMatchObject({ saved: true, mapping: kontoB });
    }
  });

  it("Konto mit Zuordnung für dieselbe Kopfzeile: auch der Hinweis, dass der Haken entfällt, bleibt beim vorigen Konto", () => {
    const kontoB: BankCsvMapping = { ...KONTO_A, columns: { bookingDate: 0, amount: 3 }, amountFormat: "de" };
    const entfallen = spalteWaehlen(beiA(), "direction", 4);
    expect(entfallen.umkehrenEntfallen).toBe(true);
    expect(zuordnungFuerKonto(entfallen, DATEI, kontoB)).toEqual(zuordnungBeginnen(DATEI, kontoB));
  });

  it("gewechselt, während die Datei noch gelesen wird: es gilt die Zuordnung des neuen Kontos", () => {
    const kontoB: BankCsvMapping = { ...KONTO_A, columns: { bookingDate: 0, amount: 3, direction: 4 }, amountFormat: "de", invertSign: false };
    expect(zuordnungNachladen(null, DATEI, kontoB, true)).toMatchObject({ saved: true, mapping: kontoB });
    expect(zuordnungNachladen(null, DATEI, null, true)).toEqual(ohneKonto());
  });

  describe.each([
    ["Betrag und Richtung", ["debit", "credit"]],
    ["Soll und Haben", ["amount", "direction"]],
  ])("Konto A mit einer eigenen Spalte für jedes Feld, %s", (_fall, ohne) => {
    // Vorn je Feld eine Spalte mit bekanntem Namen, dahinter die von Konto A, zuletzt die, die man selbst wählt
    const bekannt = ["Buchungstag", "Wertstellung", "Betrag", "S/H", "Soll", "Haben", "Währung", "Name", "IBAN", "Zweck", "Umsatzart", "Referenz"];
    const datei = [
      { line: 1, cells: [...bekannt, ...bekannt.map((name) => `${name} von A`), "Selbst gewählt"] },
      { line: 2, cells: ["01.10.2026", "01.10.2026", "5,00", "S", ...Array.from({ length: 21 }, () => "x")] },
    ];
    const felder = BANK_CSV_FIELDS.map(({ key }) => key).filter((key) => !ohne.includes(key));
    const kontoA: BankCsvMapping = {
      header: datei[0]!.cells,
      columns: Object.fromEntries(felder.map((key, i) => [key, bekannt.length + i])),
      amountFormat: "de",
    };
    const vorschlag = {
      bookingDate: 0,
      valueDate: 1,
      amount: 2,
      direction: 3,
      debit: null,
      credit: null,
      currency: 6,
      counterpartyName: 7,
      counterpartyIban: 8,
      purpose: 9,
      type: 10,
      bankReference: 11,
    };

    it("nimmt keine davon mit", () => {
      expect(zuordnungFuerKonto(zuordnungBeginnen(datei, kontoA), datei, null).mapping.columns).toEqual(vorschlag);
    });

    it.each(felder)("behält nur die selbst gewählte für %s, beim Betrag samt den Feldern, die dazugehören", (key) => {
      const { mapping } = zuordnungFuerKonto(spalteWaehlen(zuordnungBeginnen(datei, kontoA), key, 24), datei, null);
      const betrag = ["amount", "direction", "debit", "credit"] as const;
      const dazu = betrag.some((k) => k === key) ? Object.fromEntries(betrag.map((k) => [k, kontoA.columns[k] ?? null])) : {};
      expect(mapping.columns).toEqual({ ...vorschlag, ...dazu, [key]: 24 });
    });
  });

  it("zählt ein zurückgestelltes Feld nicht als eigene Änderung, auch wenn es in der Zuordnung von Konto A fehlt", () => {
    const zurueck = spalteWaehlen(spalteWaehlen(beiA(), "counterpartyName", 5), "counterpartyName", null);
    const danach = zuordnungFuerKonto(spalteWaehlen(zurueck, "purpose", null), DATEI, null);
    expect(danach.mapping.columns).toMatchObject({ counterpartyName: 1, purpose: null });
  });

  describe("sagt, dass die vorige Zuordnung weg ist", () => {
    it("nach dem Wechsel auf ein Konto ohne passende Zuordnung, auch mit eigenen Änderungen", () => {
      expect(zuordnungFuerKonto(beiA(), DATEI, null).zurueckgesetzt).toBe(true);
      const geaendert = zuordnungFuerKonto(spalteWaehlen(beiA(), "purpose", null), DATEI, null);
      expect(geaendert.zurueckgesetzt).toBe(true);
      // Es gilt auch für das nächste Konto ohne Zuordnung und nach einer weiteren Änderung
      expect(zuordnungFuerKonto(spalteWaehlen(geaendert, "purpose", 5), DATEI, ANDERE_KOPFZEILE).zurueckgesetzt).toBe(true);
    });

    it("nicht, wenn sich nichts geändert hat: Zuordnung des neuen Kontos, nur Vorschlag und eigene Wahl, oder der Vorschlag ist gleich", () => {
      expect(zuordnungFuerKonto(zuordnungFuerKonto(beiA(), DATEI, null), DATEI, KONTO_A).zurueckgesetzt ?? false).toBe(false);
      expect(zuordnungFuerKonto(spalteWaehlen(ohneKonto(), "purpose", 5), DATEI, null).zurueckgesetzt ?? false).toBe(false);
      const wieVorschlag = zuordnungBeginnen(DATEI, ohneKonto().mapping);
      expect(wieVorschlag.saved).toBe(true);
      const danach = zuordnungFuerKonto(wieVorschlag, DATEI, null);
      expect({ saved: danach.saved, zurueckgesetzt: danach.zurueckgesetzt ?? false }).toEqual({ saved: false, zurueckgesetzt: false });
      // Auch nicht, wenn man daran etwas geändert hat: Die Änderung bleibt, der Rest war schon der Vorschlag
      const eigene = zuordnungFuerKonto(spalteWaehlen(wieVorschlag, "purpose", 5), DATEI, null);
      expect({ purpose: eigene.mapping.columns.purpose, zurueckgesetzt: eigene.zurueckgesetzt ?? false }).toEqual({ purpose: 5, zurueckgesetzt: false });
    });
  });

  describe("Hinweis am Konto: „keine Zuordnung gespeichert“", () => {
    const zurueckgesetzt = zuordnungFuerKonto(beiA(), DATEI, null);

    it("steht da, solange das gewählte Konto keine für diese Datei hat, auch nach einer eigenen Änderung", () => {
      for (const start of [zurueckgesetzt, spalteWaehlen(zurueckgesetzt, "purpose", null)]) {
        expect(zeigtZurueckgesetzt(start, "konto-b", DATEI, null)).toBe(true);
        expect(zeigtZurueckgesetzt(start, "konto-b", DATEI, ANDERE_KOPFZEILE)).toBe(true);
      }
    });

    it("verschwindet, sobald die Kontenliste doch eine für diese Datei bringt", () => {
      // Gewechselt, bevor die Liste nach dem Import neu geladen war: Der Dialog lädt nichts nach, der Satz wäre aber falsch
      const bleibt = zuordnungNachladen(zurueckgesetzt, DATEI, KONTO_A, true);
      expect(bleibt.zurueckgesetzt).toBe(true);
      expect(zeigtZurueckgesetzt(bleibt, "konto-a", DATEI, KONTO_A)).toBe(false);
    });

    it("fehlt ohne Konto und wenn sich nichts geändert hat", () => {
      expect(zeigtZurueckgesetzt(zurueckgesetzt, "", DATEI, null)).toBe(false);
      expect(zeigtZurueckgesetzt(ohneKonto(), "konto-b", DATEI, null)).toBe(false);
      expect(zeigtZurueckgesetzt(null, "konto-b", null, null)).toBe(false);
    });
  });

  it("zurück auf Konto A: wieder dessen Zuordnung", () => {
    expect(zuordnungFuerKonto(zuordnungFuerKonto(beiA(), DATEI, null), DATEI, KONTO_A)).toEqual(beiA());
  });

  it("behält, was man ohne gespeicherte Zuordnung selbst gewählt hat, auch den Haken", () => {
    const vonHand = spalteWaehlen(spalteWaehlen(ohneKonto(), "direction", null), "purpose", 5);
    const mitHaken = { ...vonHand, mapping: { ...vonHand.mapping, invertSign: true } };
    expect(zuordnungFuerKonto(mitHaken, DATEI, null)).toBe(mitHaken);
    expect(zuordnungFuerKonto(mitHaken, DATEI, ANDERE_KOPFZEILE)).toBe(mitHaken);
  });

  it("behält eigene Änderungen an der Zuordnung von Konto A, aber nicht deren Rest", () => {
    const geaendert = spalteWaehlen(beiA(), "counterpartyName", 5);
    const danach = zuordnungFuerKonto(spalteWaehlen(geaendert, "purpose", null), DATEI, null);
    // Wie Konto B zuerst gewählt und dort dieselben Felder geändert
    const erwartet = spalteWaehlen(spalteWaehlen(ohneKonto(), "counterpartyName", 5), "purpose", null);
    expect(danach.mapping).toEqual(erwartet.mapping);
    expect(danach.mapping).toMatchObject({ amountFormat: "de", columns: { counterpartyName: 5, purpose: null, direction: 4 } });
    expect(danach.mapping.invertSign ?? false).toBe(false);
  });

  it("behält ein selbst gewähltes Zahlenformat", () => {
    const deutsch: BankCsvMapping = { ...KONTO_A, amountFormat: "de" };
    const start = zuordnungBeginnen(DATEI, deutsch);
    const danach = zuordnungFuerKonto({ ...start, saved: false, mapping: { ...start.mapping, amountFormat: "en" } }, DATEI, null);
    // Das Zahlenformat gehört zur Spalte für den Betrag und dem, was sein Vorzeichen bestimmt
    expect(danach.mapping).toMatchObject({ amountFormat: "en", invertSign: true, columns: { purpose: 2, amount: 3, direction: null } });
  });

  it("behält einen selbst gesetzten Haken, auch wenn der Vorschlag eine Richtung mitbrächte", () => {
    const ohneHaken: BankCsvMapping = { ...KONTO_A, invertSign: false };
    const ohneRichtung = DATEI.map(({ line, cells }) => ({ line, cells: cells.map((cell, i) => (i === 4 ? "" : cell)) }));
    for (const datei of [DATEI, ohneRichtung]) {
      const start = zuordnungBeginnen(datei, { ...ohneHaken, header: datei[0]!.cells });
      const danach = zuordnungFuerKonto({ ...start, saved: false, mapping: { ...start.mapping, invertSign: true } }, datei, null);
      expect(danach.mapping).toMatchObject({ invertSign: true, columns: { amount: 3, direction: null, purpose: 2 } });
      expect(danach.umkehrenEntfallen ?? false).toBe(false);
    }
  });

  it("behält den selbst gesetzten Haken, wenn man dafür die Richtung selbst weggenommen hat", () => {
    // Auch Haben schlägt die Richtung vor; dass sie hier nicht gilt, hat die Person entschieden
    const ohneRichtung = spalteWaehlen(
      zuordnungBeginnen(DATEI, { ...KONTO_A, columns: { ...KONTO_A.columns, direction: 4 }, invertSign: false }),
      "direction",
      null,
    );
    const danach = zuordnungFuerKonto({ ...ohneRichtung, mapping: { ...ohneRichtung.mapping, invertSign: true } }, DATEI, null);
    expect(danach.mapping).toMatchObject({ invertSign: true, columns: { direction: null } });
    expect(danach.umkehrenEntfallen ?? false).toBe(false);
  });

  it("setzt keinen Haken und nennt keinen, den niemand gesetzt hat", () => {
    const ohneHaken: BankCsvMapping = { ...KONTO_A, invertSign: false };
    const ohneRichtung = DATEI.map(({ line, cells }) => ({ line, cells: cells.map((cell, i) => (i === 4 ? "" : cell)) }));
    for (const datei of [DATEI, ohneRichtung]) {
      const start = zuordnungBeginnen(datei, { ...ohneHaken, header: datei[0]!.cells });
      const danach = zuordnungFuerKonto(spalteWaehlen(start, "purpose", null), datei, null);
      expect(danach.mapping.columns.purpose).toBeNull();
      expect({ haken: danach.mapping.invertSign ?? false, entfallen: danach.umkehrenEntfallen ?? false }).toEqual({ haken: false, entfallen: false });
    }
  });

  it("behält den selbst gesetzten Haken mit seinem Betrag, wenn der Vorschlag Soll und Haben mitbrächte", () => {
    const datei = [
      { line: 1, cells: ["Buchungstag", "Soll", "Haben"] },
      { line: 2, cells: ["01.10.2026", "5,00", ""] },
    ];
    const start = zuordnungBeginnen(datei, { header: datei[0]!.cells, columns: { bookingDate: 0, amount: 1 }, amountFormat: "de" });
    const danach = zuordnungFuerKonto({ ...start, saved: false, mapping: { ...start.mapping, invertSign: true } }, datei, null);
    expect(danach.mapping).toMatchObject({ invertSign: true, columns: { amount: 1, debit: null, credit: null } });
    expect(danach.umkehrenEntfallen ?? false).toBe(false);
  });

  it("nimmt den Haken von Konto A auch dann nicht mit, wenn man dort schon etwas anderes geändert hat", () => {
    const ohneRichtung = DATEI.map(({ line, cells }) => ({ line, cells: cells.map((cell, i) => (i === 4 ? "" : cell)) }));
    const start = zuordnungBeginnen(ohneRichtung, { ...KONTO_A, header: ohneRichtung[0]!.cells });
    const danach = zuordnungFuerKonto(spalteWaehlen(start, "purpose", 2), ohneRichtung, null);
    expect(danach.mapping.columns).toMatchObject({ purpose: 2, direction: null });
    expect(danach.mapping.invertSign ?? false).toBe(false);
  });

  it("sagt nach dem Wechsel nicht mehr, dass der Haken von Konto A entfällt", () => {
    const mitRichtung = spalteWaehlen(beiA(), "direction", 4);
    expect(mitRichtung.umkehrenEntfallen).toBe(true);
    const danach = zuordnungFuerKonto(mitRichtung, DATEI, null);
    expect(danach.umkehrenEntfallen ?? false).toBe(false);
    expect(danach.mapping.columns.direction).toBe(4);
  });

  describe("steht die Kopfzeile von Konto A in einer anderen Zeile als der Vorschlag", () => {
    // Haben schlägt Zeile 1 vor (mehr gefüllte Zellen), Konto A hat Zeile 2 gespeichert
    const zeilen = [
      { line: 1, cells: ["Auszug", "Musterbank", "Girokonto", "EUR"] },
      { line: 2, cells: ["Buchungstag", "Zweck", "Betrag"] },
      { line: 3, cells: ["01.10.2026", "Miete", "-5,00"] },
    ];
    const stored: BankCsvMapping = { header: zeilen[1]!.cells, columns: { bookingDate: 0, amount: 2 }, amountFormat: "de" };

    it("gilt ohne eigene Änderung die vorgeschlagene Zeile", () => {
      expect(zuordnungBeginnen(zeilen, null).headerRow).toBe(0);
      expect(zuordnungFuerKonto(zuordnungBeginnen(zeilen, stored), zeilen, null)).toEqual({ ...zuordnungBeginnen(zeilen, null), zurueckgesetzt: true });
    });

    it("heißt es nicht „keine Zuordnung gespeichert“, wenn die nachgeladene des Kontos für eine andere Zeile der Datei gilt als die gezeigte", () => {
      const start = zuordnungFuerKonto(zuordnungBeginnen(zeilen, stored), zeilen, null);
      expect(start).toMatchObject({ headerRow: 0, zurueckgesetzt: true });
      expect(zeigtZurueckgesetzt(start, "konto-b", zeilen, null)).toBe(true);
      expect(zeigtZurueckgesetzt(start, "konto-b", zeilen, stored)).toBe(false);
    });

    it("gilt bei einem Konto mit eigener Zuordnung dessen Zeile", () => {
      const kontoB: BankCsvMapping = { header: zeilen[0]!.cells, columns: { bookingDate: 0, amount: 2 }, amountFormat: "de" };
      expect(zuordnungFuerKonto(zuordnungBeginnen(zeilen, stored), zeilen, kontoB)).toMatchObject({ headerRow: 0, saved: true, mapping: kontoB });
    });

    it("bleibt auch die erste Zeile der Datei, wenn man sie selbst gewählt hat", () => {
      // Hier steht die Tabelle oben, und Haben schlägt die breitere Zeile darunter vor
      const datei = [
        zeilen[1]!,
        zeilen[2]!,
        { line: 4, cells: ["Kontostand", "alt", "neu", "EUR"] },
        { line: 5, cells: ["31.10.2026", "5,00", "0,00", "EUR"] },
      ];
      expect(zuordnungBeginnen(datei, null).headerRow).toBe(2);
      expect(zuordnungFuerKonto(zuordnungBeginnen(datei, stored, 0), datei, null)).toMatchObject({ headerRow: 0, saved: false });
    });

    it("bleibt die Zeile, wenn man sie selbst gewählt oder an ihren Spalten etwas geändert hat", () => {
      const gewaehlt = zuordnungFuerKonto(zuordnungBeginnen(zeilen, stored, 1), zeilen, null);
      expect(gewaehlt).toMatchObject({ headerRow: 1, saved: false, mapping: { columns: { purpose: 1 } } });
      const geaendert = zuordnungFuerKonto(spalteWaehlen(zuordnungBeginnen(zeilen, stored), "valueDate", 0), zeilen, null);
      expect(geaendert).toMatchObject({ headerRow: 1, saved: false, mapping: { columns: { valueDate: 0, purpose: 1 } } });
    });
  });

  it("lässt die frühere Zuordnung des Kontos nicht stehen, wenn erst nach dem Öffnen eine für eine andere Kopfzeile eintrifft", () => {
    // Das Konto merkt sich nur eine Zuordnung; inzwischen gilt sie für eine andere Kopfzeile
    expect(zuordnungNachladen(beiA(), DATEI, ANDERE_KOPFZEILE, false)).toEqual({ ...ohneKonto(), zurueckgesetzt: true });
    const bearbeitet = spalteWaehlen(beiA(), "purpose", null);
    expect(zuordnungNachladen(bearbeitet, DATEI, ANDERE_KOPFZEILE, true)).toBe(bearbeitet);
  });
});

/*
 * Betrag, Richtung, Soll, Haben, „Vorzeichen umkehren“ und Zahlenformat gelten nur zusammen, ebenso der Verwendungszweck und
 * seine weiteren Spalten. Hat die Person daran etwas geändert, bleibt die ganze Gruppe wie vor dem Wechsel. Will der
 * Vorschlag eine Spalte, die schon vergeben ist, bleibt auch das Feld wie vorher. So lehnt der Server nichts ab, was vorher ging.
 */
describe("Zusammengehörige Felder beim Kontowechsel (#521)", () => {
  type Spalten = Partial<Record<BankCsvField, number | null>>;
  function lies(text: string | Uint8Array): BankCsvFile["records"] {
    const file = readBankCsv(typeof text === "string" ? new TextEncoder().encode(text) : text);
    if ("error" in file) throw new Error(file.error);
    return file.records;
  }
  /** Dialog bei Konto A, dann die Änderungen der Person, dann der Wechsel auf ein Konto ohne Zuordnung */
  function wechsel(datei: BankCsvFile["records"], kontoA: Spalten, selbst: Spalten, extra: Partial<BankCsvMapping> = {}) {
    const stored: BankCsvMapping = { header: datei[0]!.cells, columns: { bookingDate: 0, ...kontoA }, amountFormat: "de", ...extra };
    const vorher = (Object.entries(selbst) as [BankCsvField, number | null][]).reduce<ZuordnungStart>(
      (start, [key, index]) => spalteWaehlen(start, key, index),
      zuordnungBeginnen(datei, stored),
    );
    return { vorher, danach: zuordnungFuerKonto(vorher, datei, null) };
  }
  /** Beträge wie in der Vorschau und beim Import, oder was daran nicht stimmt */
  function betraege(datei: BankCsvFile["records"], { headerRow, mapping }: ZuordnungStart) {
    const { problem, rows, statement } = parseMappedStatement(datei, headerRow, mapping);
    return problem ?? (rows.some((r) => r.errors.length > 0) ? rows.flatMap((r) => r.errors) : statement!.transactions.map((t) => t.amount));
  }

  it("Soll selbst geändert: Soll und Haben bleiben zusammen, der vorgeschlagene Betrag kommt nicht dazu", () => {
    const datei = lies(
      "Buchungstag;Betrag;Abbuchung laut Bank;Gutschrift laut Bank;Abbuchung korrigiert\n01.10.2026;-50,00;50,00;;49,00\n02.10.2026;80,00;;80,00;\n",
    );
    for (const selbst of [{ debit: 4 }, { credit: 3, debit: 4 }]) {
      const { vorher, danach } = wechsel(datei, { debit: 2, credit: 3 }, selbst);
      expect(betraege(datei, vorher)).toEqual([-4900, 8000]);
      expect(betraege(datei, danach)).toEqual([-4900, 8000]);
      expect(danach.mapping.columns).toMatchObject({ amount: null, direction: null, debit: 4, credit: 3 });
    }
    // Ohne eigene Änderung gilt weiter der Vorschlag mit dem Betrag
    const { danach } = wechsel(datei, { debit: 2, credit: 3 }, {});
    expect(danach).toEqual({ ...zuordnungBeginnen(datei, null), zurueckgesetzt: true });
    expect(betraege(datei, danach)).toEqual([-5000, 8000]);
  });

  it.each<[string, string, Spalten, Spalten, Partial<BankCsvMapping>, number[]]>([
    [
      "Betrag geändert, Vorschlag Soll und Haben",
      "Buchungstag;Soll;Haben;Umsatz alt;Umsatz neu\n01.10.2026;5,00;;-5,00;-4,00\n02.10.2026;;8,00;8,00;7,00\n",
      { amount: 3 },
      { amount: 4 },
      {},
      [-400, 700],
    ],
    [
      "Richtung dazugenommen, Vorschlag Soll und Haben",
      "Buchungstag;Soll;Haben;Umsatz alt;Art\n01.10.2026;5,00;;4,00;S\n02.10.2026;;8,00;7,00;H\n",
      { amount: 3 },
      { direction: 4 },
      {},
      [-400, 700],
    ],
    [
      "Betrag mit Vorzeichen geändert, Vorschlag mit Richtung",
      "Buchungstag;Betrag;S/H;Umsatz alt;Umsatz neu\n01.10.2026;5,00;S;-5,00;-4,00\n02.10.2026;8,00;H;8,00;7,00\n",
      { amount: 3 },
      { amount: 4 },
      {},
      [-400, 700],
    ],
    [
      "Betrag geändert, die Richtung von Konto A schlägt Haben nicht vor",
      "Buchungstag;Betrag;Soll/Haben-Kennzeichen;Umsatz neu\n01.10.2026;5,00;S;4,00\n02.10.2026;8,00;H;7,00\n",
      { amount: 1, direction: 2 },
      { amount: 3 },
      {},
      [-400, 700],
    ],
    [
      "Betrag geändert, sein Vorzeichen ist umgekehrt",
      "Buchungstag;Betrag;Umsatz neu\n01.10.2026;5,00;4,00\n02.10.2026;-8,00;-7,00\n",
      { amount: 1 },
      { amount: 2 },
      { invertSign: true },
      [-400, 700],
    ],
    [
      "Betrag geändert, seine Spalte ist englisch geschrieben",
      "Buchungstag;Betrag;Umsatz alt;Umsatz neu\n01.10.2026;-5,00;-5.00;-1,234.50\n02.10.2026;8,00;8.00;7.50\n",
      { amount: 2 },
      { amount: 3 },
      { amountFormat: "en" },
      [-123450, 750],
    ],
    [
      "Spalte der vorgeschlagenen Richtung ist als Buchungsart vergeben",
      "Buchungstag;Betrag;S/H;Umsatz alt\n01.10.2026;5,00;S;-4,00\n02.10.2026;8,00;H;7,00\n",
      { amount: 3 },
      { type: 2 },
      {},
      [-400, 700],
    ],
  ])("%s: Die Beträge bleiben, wie die Vorschau sie zeigte", (_fall, text, kontoA, selbst, extra, erwartet) => {
    const datei = lies(text);
    const { vorher, danach } = wechsel(datei, kontoA, selbst, extra);
    expect(betraege(datei, vorher)).toEqual(erwartet);
    expect(betraege(datei, danach)).toEqual(erwartet);
  });

  it("Zahlenformat geändert: Es gilt nicht für eine andere, vorgeschlagene Spalte", () => {
    // „Betrag“ ist deutsch geschrieben, „Umsatz alt“ englisch: Mit dem Format der anderen Spalte wäre jede Zeile ein Fehler
    const datei = lies("Buchungstag;Betrag;Umsatz alt\n01.10.2026;1.234,00;1,200.00\n02.10.2026;8,00;7.50\n");
    const start = zuordnungBeginnen(datei, { header: datei[0]!.cells, columns: { bookingDate: 0, amount: 2 }, amountFormat: "de" });
    const vorher = { ...start, saved: false, mapping: { ...start.mapping, amountFormat: "en" as const } };
    expect(betraege(datei, vorher)).toEqual([120000, 750]);
    expect(betraege(datei, zuordnungFuerKonto(vorher, datei, null))).toEqual([120000, 750]);
  });

  it("nimmt eine schon vergebene Spalte nicht noch einmal: Das Feld bleibt wie vorher", () => {
    const datei = lies("Buchungstag;Betrag;Zweck;Notiz;Valuta alt\n01.10.2026;-5,00;Miete;privat;02.10.2026\n");
    // Vorgeschlagen wäre „Zweck“ auch für den Verwendungszweck
    const name = wechsel(datei, { amount: 1, purpose: 3 }, { counterpartyName: 2 }).danach;
    expect(name.mapping.columns).toMatchObject({ counterpartyName: 2, purpose: 3 });
    expect(bankMappingProblem(name.mapping)).toBeNull();
    // Der Buchungstag ist Pflicht und darf dabei nicht verloren gehen
    const tag = wechsel(datei, { bookingDate: 4, amount: 1 }, { valueDate: 0 }).danach;
    expect(tag.mapping.columns).toMatchObject({ bookingDate: 4, valueDate: 0, purpose: 2 });
    expect(betraege(datei, tag)).toEqual([-500]);
    // Bleibt ein Feld, kann es dem nächsten Vorschlag im Weg sein; auch der weicht dann
    const kette = wechsel(datei, { amount: 1, purpose: 3, counterpartyName: 2 }, { counterpartyName: null, type: 2 }).danach;
    expect(kette.mapping.columns).toMatchObject({ type: 2, purpose: 3, counterpartyName: null });
  });

  it("nimmt ein Feld von Konto A, für das Haben nichts vorschlägt, auch neben einer eigenen Änderung nicht mit", () => {
    const datei = lies("Buchungstag;Betrag;Zweck;Notiz;Kürzel\n01.10.2026;-5,00;Miete;privat;M1\n");
    const { danach } = wechsel(datei, { amount: 1, type: 3, bankReference: 4 }, { purpose: 4, bankReference: null });
    expect(danach.mapping.columns).toMatchObject({ amount: 1, purpose: 4, type: null, bankReference: null });
  });

  it("Verwendungszweck und seine weiteren Spalten aus einer Vorlage bleiben zusammen", () => {
    const datei = lies(new Uint8Array(readFileSync(new URL("../../../../packages/import/test-fixtures/ing-business/datev.csv", import.meta.url))));
    const vorschlag = zuordnungBeginnen(datei, null).mapping;
    expect(vorschlag.extraPurposeColumns).toHaveLength(13);
    const spalte = (name: string) => vorschlag.header.indexOf(name);
    const kontoA = { bookingDate: spalte("Buchungsdatum"), amount: spalte("Umsatz"), purpose: spalte("Verwendungszweck 1") };
    // „Verwendungszweck 2“ gehört im Vorschlag zum Zweck
    const name = wechsel(datei, kontoA, { counterpartyName: spalte("Verwendungszweck 2") }).danach.mapping;
    expect(bankMappingProblem(name)).toBeNull();
    expect(name).toMatchObject({ columns: { purpose: kontoA.purpose, counterpartyName: spalte("Verwendungszweck 2"), type: spalte("Buchungstext") } });
    expect(name.extraPurposeColumns ?? []).toEqual([]);
    // Selbst gewählter Zweck: ohne die 13 Spalten des Vorschlags. Unberührt gilt der Vorschlag ganz
    const zweck = wechsel(datei, kontoA, { purpose: spalte("Auftraggebername 1") }).danach.mapping;
    expect(zweck.extraPurposeColumns ?? []).toEqual([]);
    // Hatte schon Konto A weitere Spalten, bleiben sie beim selbst gewählten Zweck: Er steht da wie in der Vorschau davor
    const weitere = [spalte("Verwendungszweck 3"), spalte("Verwendungszweck 4")];
    const mitWeiteren = wechsel(datei, kontoA, { purpose: spalte("Verwendungszweck 2") }, { extraPurposeColumns: weitere }).danach.mapping;
    expect(mitWeiteren).toMatchObject({ columns: { purpose: spalte("Verwendungszweck 2") }, extraPurposeColumns: weitere });
    expect(wechsel(datei, kontoA, { counterpartyName: spalte("Auftraggebername 1") }).danach.mapping.extraPurposeColumns).toEqual(
      vorschlag.extraPurposeColumns,
    );
  });

  it("die Warnung zu „Soll/Haben-Kennzeichen“ folgt der behaltenen Gruppe", () => {
    const datei = lies("Buchungstag;Betrag;Soll/Haben-Kennzeichen;Umsatz neu\n01.10.2026;5,00;S;4,00\n02.10.2026;8,00;H;7,00\n");
    const warnt = ({ headerRow, mapping }: ZuordnungStart) => unassignedDirection(datei, headerRow, mapping) !== null;
    expect(warnt(wechsel(datei, { amount: 1, direction: 2 }, { amount: 3 }).danach)).toBe(false);
    expect(warnt(wechsel(datei, { amount: 1 }, { amount: 3 }).danach)).toBe(true);
    // Ohne eigene Änderung am Betrag gilt der Vorschlag, also ohne Richtung und mit Warnung
    expect(warnt(wechsel(datei, { amount: 1, direction: 2 }, { purpose: null, type: 3 }).danach)).toBe(true);
  });

  it("macht aus einer gültigen Zuordnung nie eine, die der Server ablehnt, und ändert dabei selbst gewählte Beträge nicht", () => {
    const datei = lies("Buchungstag;Betrag;S/H;Soll;Haben;Zweck;Umsatz alt\n01.10.2026;5,00;S;5,00;;Miete;-4,00\n02.10.2026;8,00;H;;8,00;Pacht;7,00\n");
    const spalten = [null, 0, 1, 2, 3, 4, 5, 6];
    const schritte = BANK_CSV_FIELDS.flatMap(({ key }) => spalten.map((index) => ({ key, index })));
    const konten: [Spalten, Partial<BankCsvMapping>][] = [
      [{ amount: 6 }, {}],
      [{ amount: 1 }, { invertSign: true }],
      [{ amount: 1, direction: 2, purpose: 5 }, {}],
      [{ debit: 3, credit: 4, counterpartyName: 5 }, {}],
    ];
    const gruppe: readonly BankCsvField[] = ["amount", "direction", "debit", "credit"];
    const vorschlag = zuordnungBeginnen(datei, null);
    expect(bankMappingProblem(vorschlag.mapping)).toBeNull();
    let gueltig = 0;
    const falsch: unknown[] = [];
    for (const [columns, extra] of konten) {
      const stored: BankCsvMapping = { header: datei[0]!.cells, columns: { bookingDate: 0, ...columns }, amountFormat: "de", ...extra };
      const start = zuordnungBeginnen(datei, stored);
      for (const a of schritte) {
        const eins = spalteWaehlen(start, a.key, a.index);
        for (const b of schritte) {
          const vorher = spalteWaehlen(eins, b.key, b.index);
          if (bankMappingProblem(vorher.mapping)) continue;
          gueltig++;
          const danach = zuordnungFuerKonto(vorher, datei, null);
          const geaendert = gruppe.some((key) => (vorher.mapping.columns[key] ?? null) !== (stored.columns[key] ?? null));
          const gleich = !geaendert || JSON.stringify(betraege(datei, danach)) === JSON.stringify(betraege(datei, vorher));
          if (bankMappingProblem(danach.mapping) || !gleich) falsch.push({ columns, a, b, danach: danach.mapping.columns });
        }
      }
    }
    expect(gueltig).toBeGreaterThan(5000);
    expect({ anzahl: falsch.length, beispiel: falsch[0] }).toEqual({ anzahl: 0, beispiel: undefined });
  });
});

/*
 * Bleibt „Vorzeichen umkehren“ aus der Zuordnung des vorigen Kontos nach dem Wechsel gesetzt, sagt es ein Satz am Haken. Ein
 * selbst gesetzter Haken und einer aus der Zuordnung des gewählten Kontos brauchen ihn nicht.
 */
describe("Haken aus der Zuordnung des vorigen Kontos (#521)", () => {
  const DATEI = [
    { line: 1, cells: ["Buchungstag", "Betrag", "Betrag gebucht", "Zweck"] },
    { line: 2, cells: ["01.10.2026", "5,00", "4,00", "Miete"] },
    { line: 3, cells: ["02.10.2026", "-8,00", "-7,00", "Pfand"] },
  ];
  const KARTE: BankCsvMapping = { header: DATEI[0]!.cells, columns: { bookingDate: 0, amount: 1, purpose: 3 }, amountFormat: "de", invertSign: true };
  const FREMD: BankCsvMapping = { ...KARTE, header: ["Datum", "Wert"], columns: { bookingDate: 0, amount: 1 } };
  const OHNE_HAKEN: BankCsvMapping = { ...KARTE, invertSign: false };
  const beiKarte = () => zuordnungBeginnen(DATEI, KARTE);
  const wechseln = (start: ZuordnungStart, stored: BankCsvMapping | null = null) => zuordnungFuerKonto(start, DATEI, stored);
  const steht = (start: ZuordnungStart, stored: BankCsvMapping | null = null) => hakenVomVorigenKonto(start, stored);

  it("steht nach einer anderen Spalte für den Betrag, auch wenn der Wechsel sonst nichts ändert", () => {
    const danach = wechseln(spalteWaehlen(beiKarte(), "amount", 2));
    expect(danach).toMatchObject({ mapping: { invertSign: true, columns: { amount: 2 } } });
    // Am Konto steht nichts, dort hat sich nichts geändert
    expect(danach.zurueckgesetzt ?? false).toBe(false);
    expect(steht(danach)).toBe(true);
    expect(steht(wechseln(danach, FREMD), FREMD)).toBe(true);
  });

  it("steht auch, wenn niemand den Betrag angefasst hat: Seine vorgeschlagene Spalte ist vergeben", () => {
    const start = zuordnungBeginnen(DATEI, { ...KARTE, columns: { bookingDate: 0, amount: 2, purpose: 3 } });
    const danach = wechseln(spalteWaehlen(start, "counterpartyName", 1));
    expect(danach.mapping).toMatchObject({ invertSign: true, columns: { amount: 2, counterpartyName: 1 } });
    expect(steht(danach)).toBe(true);
  });

  it("steht neben dem Hinweis am Konto, wenn der Wechsel auch sonst etwas ändert", () => {
    const start = zuordnungBeginnen(DATEI, { ...KARTE, columns: { bookingDate: 0, amount: 1 } });
    const danach = wechseln(spalteWaehlen(start, "amount", 2));
    expect(danach.mapping.columns).toMatchObject({ amount: 2, purpose: 3 });
    expect([steht(danach), zeigtZurueckgesetzt(danach, "konto-b", DATEI, null)]).toEqual([true, true]);
  });

  it("geht weg, wenn man den Haken wegnimmt, und kommt mit dem eigenen Haken nicht wieder", () => {
    const danach = wechseln(spalteWaehlen(beiKarte(), "amount", 2));
    const ohne = hakenSetzen(danach, false);
    expect(steht(ohne)).toBe(false);
    const selbst = hakenSetzen(ohne, true);
    expect(selbst.mapping.invertSign).toBe(true);
    expect(steht(selbst)).toBe(false);
    expect(steht(wechseln(selbst, FREMD), FREMD)).toBe(false);
    // Eine andere Spalte ändert nichts daran, woher der Haken kommt
    expect(steht(spalteWaehlen(danach, "amount", 1))).toBe(true);
    // Mit Richtung gibt es keinen Haken; nimmt man sie weg, bleibt er weg
    const richtung = spalteWaehlen(danach, "direction", 3);
    expect([steht(richtung), steht(spalteWaehlen(richtung, "direction", null))]).toEqual([false, false]);
  });

  it("fehlt vor dem Wechsel, ohne Haken und beim eigenen Haken", () => {
    expect(steht(beiKarte(), KARTE)).toBe(false);
    expect(steht(spalteWaehlen(beiKarte(), "amount", 2), KARTE)).toBe(false);
    expect(steht(wechseln(beiKarte()))).toBe(false);
    expect(hakenVomVorigenKonto(null, null)).toBe(false);
    const ohneHaken = spalteWaehlen(zuordnungBeginnen(DATEI, OHNE_HAKEN), "amount", 2);
    expect(steht(wechseln(hakenSetzen(ohneHaken, true)))).toBe(false);
    // Weggenommen und selbst wieder gesetzt: Die Person hat entschieden
    expect(steht(wechseln(hakenSetzen(hakenSetzen(spalteWaehlen(beiKarte(), "amount", 2), false), true)))).toBe(false);
  });

  it("fehlt, wenn der Haken in der Zuordnung des gewählten Kontos steht, auch wenn die erst später eintrifft", () => {
    const danach = wechseln(spalteWaehlen(beiKarte(), "amount", 2));
    const eigene = wechseln(danach, KARTE);
    expect([eigene.mapping.invertSign, steht(eigene, KARTE)]).toEqual([true, false]);
    const nachgeladen = zuordnungNachladen(danach, DATEI, KARTE, true);
    expect(steht(nachgeladen, KARTE)).toBe(false);
    // Ohne Haken in der eigenen Zuordnung stimmt der Satz weiter
    expect(steht(zuordnungNachladen(danach, DATEI, OHNE_HAKEN, true), OHNE_HAKEN)).toBe(true);
  });

  it("steht in jeder Folge von Schritten genau dann, wenn der Haken von einem vorigen Konto kommt", () => {
    type Stand = { start: ZuordnungStart; stored: BankCsvMapping | null; herkunft: "eigenes Konto" | "voriges Konto" | "Person" };
    const ruhend = (s: Stand, start: ZuordnungStart): Stand => ({ ...s, start });
    const spalte = (key: BankCsvField, index: number | null) => (s: Stand) => ruhend(s, spalteWaehlen(s.start, key, index));
    const konto =
      (stored: BankCsvMapping | null) =>
      (s: Stand): Stand => ({
        start: wechseln(s.start, stored),
        stored,
        herkunft: stored && stored !== FREMD ? "eigenes Konto" : s.herkunft === "eigenes Konto" ? "voriges Konto" : s.herkunft,
      });
    const schritte: ((s: Stand) => Stand)[] = [
      spalte("amount", 2),
      spalte("amount", 1),
      spalte("counterpartyName", 1),
      spalte("counterpartyName", null),
      spalte("direction", 3),
      spalte("direction", null),
      (s) => ({ ...s, start: hakenSetzen(s.start, !s.start.mapping.invertSign), herkunft: "Person" }),
      (s) => ruhend(s, { ...s.start, saved: false, mapping: { ...s.start.mapping, amountFormat: s.start.mapping.amountFormat === "de" ? "en" : "de" } }),
      konto(null),
      konto(FREMD),
      konto(KARTE),
      konto(OHNE_HAKEN),
    ];
    const zahl = { gesamt: 0, steht: 0, falsch: 0 };
    const gehe = (stand: Stand, tiefe: number) => {
      const soll = Boolean(stand.start.mapping.invertSign) && stand.herkunft === "voriges Konto";
      const ist = steht(stand.start, stand.stored);
      zahl.gesamt++;
      if (ist) zahl.steht++;
      if (ist !== soll) zahl.falsch++;
      if (tiefe > 0) for (const schritt of schritte) gehe(schritt(stand), tiefe - 1);
    };
    for (const stored of [KARTE, { ...KARTE, columns: { bookingDate: 0, amount: 2 } }, OHNE_HAKEN, null]) {
      gehe({ start: zuordnungBeginnen(DATEI, stored), stored, herkunft: "eigenes Konto" }, 4);
    }
    expect(zahl.gesamt).toBeGreaterThan(80_000);
    expect(zahl.steht).toBeGreaterThan(1000);
    expect(zahl.falsch).toBe(0);
  });

  describe("Darstellung", () => {
    const html = (props: { vomVorigenKonto?: boolean; offen?: string; geaendert?: boolean; mapping?: BankCsvMapping }) =>
      renderToStaticMarkup(
        createElement(VorzeichenFeld, {
          mapping: KARTE,
          geaendert: false,
          entfallen: false,
          offen: null,
          onInvertSign: () => {},
          vomVorigenKonto: true,
          ...props,
        }),
      );
    const satz = "„Vorzeichen umkehren“ kommt noch aus der Zuordnung des vorigen Kontos.";
    const pruefe = "Prüfe in der Vorschau, ob Ausgänge ein Minus tragen.";

    it("steht in der Live-Region und beschreibt den Haken", () => {
      expect(html({})).toContain(`aria-live="polite"><span id="csv-zuordnung-haken-herkunft">${satz} ${pruefe}</span></div>`);
      expect(html({})).toMatch(/<input[^>]* aria-describedby="csv-zuordnung-haken-herkunft csv-zuordnung-vorzeichen-hint"/);
      expect(html({ vomVorigenKonto: false })).not.toContain(satz);
      expect(html({ vomVorigenKonto: false })).toMatch(/<input[^>]* aria-describedby="csv-zuordnung-vorzeichen-hint"/);
    });

    it("bittet nur einmal, die Vorschau zu prüfen", () => {
      for (const props of [{ offen: "Soll/Haben-Kennzeichen" }, { geaendert: true }]) {
        expect(html(props)).toContain(satz);
        expect(html(props)).not.toContain(pruefe);
        expect(html(props)).toContain("Prüfe die Vorschau: ");
      }
    });
  });
});

/*
 * Unter „Konto“ steht, dass Haben den Vorschlag zeigt. Hat der Wechsel die Felder zum Betrag behalten, gehören sie nicht zum
 * Vorschlag; das sagt der Text, bis man daran wieder etwas ändert. Er bittet auch um die Prüfung der
 * Vorschau, außer der Satz am Haken oder die Warnung zu „Soll/Haben-Kennzeichen“ tut es schon.
 */
describe("Text am Konto nach dem Wechsel (#521)", () => {
  // Haben schlägt Buchungstag, Betrag, Richtung und Verwendungszweck vor
  const DATEI = [
    { line: 1, cells: ["Buchungstag", "Betrag", "S/H", "Zweck", "Umsatz alt", "Umsatz neu"] },
    { line: 2, cells: ["01.10.2026", "5,00", "S", "Miete", "-4,00", "-3,00"] },
    { line: 3, cells: ["02.10.2026", "8,00", "H", "Pacht", "7,00", "6,00"] },
  ];
  const mit = (columns: BankCsvMapping["columns"], extra: Partial<BankCsvMapping> = {}): BankCsvMapping => ({
    header: DATEI[0]!.cells,
    columns: { bookingDate: 0, ...columns },
    amountFormat: "de",
    ...extra,
  });
  const FREMD: BankCsvMapping = { ...mit({ amount: 1 }), header: ["Datum", "Wert"] };
  const wechseln = (start: ZuordnungStart, stored: BankCsvMapping | null = null) => zuordnungFuerKonto(start, DATEI, stored);
  const text = (start: ZuordnungStart, offen: string | null = null) => zurueckgesetztText(start, hakenVomVorigenKonto(start, null), offen);
  const vorschlag = "Zu diesem Konto ist für diese Datei keine Zuordnung gespeichert, Haben zeigt deshalb den Vorschlag";
  const betrag = ", liest den Betrag aber wie vor dem Wechsel.";
  const pruefe = " Prüfe in der Vorschau, ob Ausgänge ein Minus tragen.";

  it("nennt nur den Vorschlag, wenn auch der Betrag daraus kommt", () => {
    const danach = wechseln(spalteWaehlen(zuordnungBeginnen(DATEI, mit({ amount: 4 }, { invertSign: true })), "type", 3));
    expect(danach).toMatchObject({ zurueckgesetzt: true, mapping: { columns: { amount: 1, direction: 2 } } });
    expect(text(danach)).toBe(`${vorschlag}.${pruefe}`);
  });

  it.each<[string, BankCsvMapping, (start: ZuordnungStart) => ZuordnungStart]>([
    ["Soll und Haben", mit({ debit: 4, credit: 1 }), (start) => spalteWaehlen(start, "debit", 5)],
    ["Betrag mit Richtung", mit({ amount: 4, direction: 2 }), (start) => spalteWaehlen(start, "amount", 5)],
    ["ein selbst gesetzter Haken", mit({ amount: 4 }), (start) => hakenSetzen(start, true)],
    ["eine andere Spalte ohne Haken", mit({ amount: 4 }), (start) => spalteWaehlen(start, "amount", 5)],
  ])("sagt auch ohne Haken vom vorigen Konto, dass der Betrag bleibt, und bittet um die Prüfung: %s", (_fall, stored, aendern) => {
    const danach = wechseln(aendern(zuordnungBeginnen(DATEI, stored)));
    expect([danach.zurueckgesetzt, hakenVomVorigenKonto(danach, null)]).toEqual([true, false]);
    expect(text(danach)).toBe(`${vorschlag}${betrag}${pruefe}`);
  });

  it("nennt den Betrag nicht mehr, sobald man daran wieder etwas ändert", () => {
    const danach = wechseln(spalteWaehlen(zuordnungBeginnen(DATEI, mit({ amount: 4 }, { invertSign: true })), "amount", 5));
    // Der Haken kommt vom vorigen Konto: Um die Prüfung bittet der Satz dort
    expect(text(danach)).toBe(`${vorschlag}${betrag}`);
    const andereSpalte = spalteWaehlen(danach, "amount", 1);
    expect(text(andereSpalte)).toBe(`${vorschlag}.`);
    expect(text(hakenSetzen(danach, false))).toBe(`${vorschlag}.${pruefe}`);
    expect(text({ ...danach, mapping: { ...danach.mapping, amountFormat: "en" } })).toBe(`${vorschlag}.`);
    // Zurückgestellt stimmt es wieder; ein anderes Feld ändert daran nichts
    expect(text(spalteWaehlen(andereSpalte, "amount", 5))).toBe(`${vorschlag}${betrag}`);
    expect(text(spalteWaehlen(danach, "purpose", null))).toBe(`${vorschlag}${betrag}`);
    // Der nächste Wechsel behält auch die spätere Änderung
    expect(text(wechseln(hakenSetzen(danach, false), FREMD))).toBe(`${vorschlag}${betrag}${pruefe}`);
  });

  it("vergleicht mit dem Vorschlag für die gezeigte Kopfzeile, auch wenn Haben von selbst eine andere nähme", () => {
    const datei = [
      { line: 1, cells: ["Auszug", "Musterbank", "Girokonto", "EUR"] },
      { line: 2, cells: ["Buchungstag", "Zweck", "Betrag"] },
      { line: 3, cells: ["01.10.2026", "Miete", "-5,00"] },
    ];
    const start = zuordnungBeginnen(datei, { header: datei[1]!.cells, columns: { bookingDate: 0, amount: 2 }, amountFormat: "de" });
    const danach = zuordnungFuerKonto(spalteWaehlen(start, "valueDate", 0), datei, null);
    expect(danach).toMatchObject({ headerRow: 1, zurueckgesetzt: true, mapping: { columns: { amount: 2, purpose: 1 } } });
    expect(text(danach)).toBe(`${vorschlag}.${pruefe}`);
  });

  it("merkt sich, woher Haken und Betrag kommen, neben der Zuordnung: Was an den Server geht, nennt nur deren Felder", () => {
    const danach = wechseln(spalteWaehlen(zuordnungBeginnen(DATEI, mit({ amount: 4 }, { invertSign: true })), "amount", 5));
    expect(danach).toMatchObject({ haken: "voriges Konto", betragBehalten: { columns: { amount: 5 } } });
    const bekannt = ["header", "columns", "amountFormat", "extraPurposeColumns", "invertSign"];
    for (const { mapping } of [danach, hakenSetzen(danach, true), wechseln(hakenSetzen(danach, true), FREMD)]) {
      expect(Object.keys(mapping).filter((key) => !bekannt.includes(key))).toEqual([]);
      expect(Object.keys(mapping.columns).sort()).toEqual(BANK_CSV_FIELDS.map(({ key }) => key).sort());
    }
  });

  it("bittet nicht, wenn die Warnung zu „Soll/Haben-Kennzeichen“ es schon tut", () => {
    const danach = wechseln(spalteWaehlen(zuordnungBeginnen(DATEI, mit({ amount: 4 })), "amount", 5));
    expect(text(danach, "Soll/Haben-Kennzeichen")).toBe(`${vorschlag}${betrag}`);
    const nurVorschlag = wechseln(zuordnungBeginnen(DATEI, mit({ amount: 4 })));
    expect(text(nurVorschlag, "Soll/Haben-Kennzeichen")).toBe(`${vorschlag}.`);
  });

  it("stimmt in jeder Folge von Schritten: Der Betrag ist genannt, solange er wie nach dem letzten Wechsel und nicht aus dem Vorschlag ist", () => {
    /** Alles, was bestimmt, wie Haben den Betrag liest */
    const lesart = ({ columns: c, amountFormat, invertSign }: BankCsvMapping) =>
      JSON.stringify([c.amount ?? null, c.direction ?? null, c.debit ?? null, c.credit ?? null, amountFormat, invertSign ?? false]);
    const ausVorschlag = lesart(zuordnungBeginnen(DATEI, null).mapping);
    type Stand = { start: ZuordnungStart; behalten: string | null };
    const spalte = (key: BankCsvField, index: number | null) => (s: Stand) => ({ ...s, start: spalteWaehlen(s.start, key, index) });
    const zahl = { gesamt: 0, genannt: 0, sonst: 0, falsch: 0, wederNoch: 0 };
    const konto = (stored: BankCsvMapping | null) => (s: Stand) => {
      const start = wechseln(s.start, stored);
      const nachher = lesart(start.mapping);
      const passt = stored !== null && stored !== FREMD;
      // Nach dem Wechsel liest Haben den Betrag wie vorher oder wie vorgeschlagen, nie gemischt
      if (!passt && nachher !== lesart(s.start.mapping) && nachher !== ausVorschlag) zahl.wederNoch++;
      return { start, behalten: !passt && nachher !== ausVorschlag ? nachher : null };
    };
    const schritte: ((s: Stand) => Stand)[] = [
      spalte("amount", 5),
      spalte("amount", 1),
      spalte("amount", null),
      spalte("direction", 2),
      spalte("direction", null),
      spalte("debit", 5),
      spalte("type", 1),
      spalte("purpose", null),
      (s) => ({ ...s, start: hakenSetzen(s.start, !s.start.mapping.invertSign) }),
      (s) => ({ ...s, start: { ...s.start, mapping: { ...s.start.mapping, amountFormat: s.start.mapping.amountFormat === "de" ? "en" : "de" } } }),
      konto(null),
      konto(FREMD),
      konto(mit({ amount: 4 }, { invertSign: true })),
    ];
    const gehe = (stand: Stand, tiefe: number) => {
      zahl.gesamt++;
      if (stand.start.zurueckgesetzt) {
        const soll = stand.behalten !== null && lesart(stand.start.mapping) === stand.behalten;
        const ist = text(stand.start).includes(betrag);
        const bitte = text(stand.start).includes(pruefe) !== hakenVomVorigenKonto(stand.start, null);
        if (ist) zahl.genannt++;
        else zahl.sonst++;
        if (ist !== soll || !bitte) zahl.falsch++;
      }
      if (tiefe > 0) for (const schritt of schritte) gehe(schritt(stand), tiefe - 1);
    };
    for (const stored of [mit({ amount: 4 }, { invertSign: true }), mit({ amount: 4, direction: 2 }), mit({ debit: 4, credit: 1 }), null]) {
      gehe({ start: zuordnungBeginnen(DATEI, stored), behalten: null }, 4);
    }
    expect(zahl.gesamt).toBeGreaterThan(100_000);
    expect(Math.min(zahl.genannt, zahl.sonst)).toBeGreaterThan(1000);
    expect({ falsch: zahl.falsch, wederNoch: zahl.wederNoch }).toEqual({ falsch: 0, wederNoch: 0 });
  });
});

describe("Hinweise zu einer geänderten Zuordnung (#521)", () => {
  const mitDatum = (mapping: BankCsvMapping): BankCsvMapping => ({ ...mapping, columns: { ...mapping.columns, bookingDate: 1 } });
  const mitRichtung = (mapping: BankCsvMapping): BankCsvMapping => ({ ...mapping, columns: { ...mapping.columns, direction: 2, purpose: null } });
  const umgekehrt: BankCsvMapping = { ...STORED, invertSign: true };

  it("ändern sich Vorzeichen und Buchungstag zugleich, gelten beide Hinweise", () => {
    expect(hinweiseZurZuordnung(STORED, mitDatum(umgekehrt))).toEqual({ dubletten: true, vorzeichen: true });
    expect(hinweiseZurZuordnung(umgekehrt, mitDatum(STORED))).toEqual({ dubletten: true, vorzeichen: true });
    expect(hinweiseZurZuordnung(STORED, mitRichtung(STORED))).toEqual({ dubletten: true, vorzeichen: true });
    expect(hinweiseZurZuordnung(STORED, { ...umgekehrt, amountFormat: "en" })).toEqual({ dubletten: true, vorzeichen: true });
  });

  it("gelten beide auch, wenn zum Vorzeichen eine andere Spalte für den Betrag kommt", () => {
    expect(hinweiseZurZuordnung(STORED, { ...umgekehrt, columns: { ...STORED.columns, amount: 2 } })).toEqual({ dubletten: true, vorzeichen: true });
    const getrennt: BankCsvMapping = { ...STORED, columns: { bookingDate: 0, debit: 2, credit: 3 } };
    const betragMitRichtung: BankCsvMapping = { ...STORED, columns: { bookingDate: 0, amount: 2, direction: 3 } };
    expect(hinweiseZurZuordnung(getrennt, betragMitRichtung)).toEqual({ dubletten: true, vorzeichen: true });
  });

  it("ändert sich nur das Vorzeichen, genügt die Warnung dazu: Sie nennt die Dubletten schon", () => {
    expect(hinweiseZurZuordnung(STORED, umgekehrt)).toEqual({ dubletten: false, vorzeichen: true });
    const richtung = { ...STORED, columns: { ...STORED.columns, direction: 2 } };
    expect(hinweiseZurZuordnung(richtung, { ...richtung, columns: { ...richtung.columns, direction: null } })).toEqual({ dubletten: false, vorzeichen: true });
  });

  it("ändert sich nur der Buchungstag, steht nur der allgemeine Hinweis; ohne Änderung keiner", () => {
    expect(hinweiseZurZuordnung(STORED, mitDatum(STORED))).toEqual({ dubletten: true, vorzeichen: false });
    expect(hinweiseZurZuordnung(STORED, { ...STORED, invertSign: false })).toEqual({ dubletten: false, vorzeichen: false });
  });

  it("vergleicht nur mit einer Zuordnung für dieselbe Kopfzeile", () => {
    expect(hinweiseZurZuordnung(null, umgekehrt)).toBeNull();
    expect(hinweiseZurZuordnung({ ...STORED, header: ["Datum", "Wert"] }, umgekehrt)).toBeNull();
  });
});

describe("Vorzeichen umkehren im Dialog (#521)", () => {
  const umgekehrt: BankCsvMapping = { ...STORED, invertSign: true };

  it("steht nur zur Wahl, solange weder Richtung noch Soll oder Haben zugeordnet sind", () => {
    expect(vorzeichenZaehlt(STORED)).toBe(true);
    for (const key of ["direction", "debit", "credit"] as const) {
      expect(vorzeichenZaehlt({ ...STORED, columns: { ...STORED.columns, [key]: 2 } })).toBe(false);
    }
  });

  it("fällt weg, sobald eine Spalte dazukommt, mit der es sich ausschließt, und kommt nicht unbemerkt zurück", () => {
    for (const key of ["direction", "debit", "credit"] as const) {
      const mitSpalteDazu = mitSpalte(umgekehrt, key, 2);
      expect(mitSpalteDazu).toMatchObject({ columns: { [key]: 2 }, invertSign: false });
      expect(mitSpalte(mitSpalteDazu, key, null).invertSign).toBe(false);
    }
  });

  it("bleibt bei jeder anderen Änderung stehen, auch wenn der Betrag kurz ohne Spalte ist", () => {
    expect(mitSpalte(umgekehrt, "purpose", null)).toEqual({ ...umgekehrt, columns: { ...umgekehrt.columns, purpose: null } });
    expect(mitSpalte(mitSpalte(umgekehrt, "amount", null), "amount", 3)).toEqual(umgekehrt);
  });
});

describe("Ansagen zum Vorzeichen im Dialog (#521)", () => {
  const start = { headerRow: 0, mapping: { ...STORED, invertSign: true }, saved: true };

  it("merkt sich, dass ein gesetzter Haken mit der neuen Spalte entfällt, bis das Vorzeichen wieder zählt", () => {
    const mitRichtung = spalteWaehlen(start, "direction", 2);
    expect(mitRichtung).toMatchObject({ saved: false, umkehrenEntfallen: true, mapping: { invertSign: false, columns: { direction: 2 } } });
    // Weitere Änderungen lassen den Hinweis stehen
    expect(spalteWaehlen(mitRichtung, "purpose", null).umkehrenEntfallen).toBe(true);
    expect(spalteWaehlen(mitRichtung, "direction", null).umkehrenEntfallen).toBe(false);
  });

  it("sagt nichts, wenn kein Haken gesetzt war oder er bleibt", () => {
    expect(spalteWaehlen({ ...start, mapping: STORED }, "direction", 2).umkehrenEntfallen).toBe(false);
    expect(spalteWaehlen(start, "purpose", null)).toMatchObject({ umkehrenEntfallen: false, mapping: { invertSign: true } });
  });

  it("nennt Ausgänge und Eingänge, damit ein umgekehrtes Vorzeichen auch ohne Blick auf die Beträge auffällt", () => {
    expect(richtungenText([-100, 200, -300])).toBe("2 Ausgänge, 1 Eingang");
    expect(richtungenText([100, -200, 300])).toBe("1 Ausgang, 2 Eingänge");
    expect(richtungenText([100])).toBe("0 Ausgänge, 1 Eingang");
  });
});

describe("Hinweise unter „Vorzeichen umkehren“ (#521)", () => {
  const html = (props: { geaendert?: boolean; entfallen?: boolean; offen?: string | null; mapping?: BankCsvMapping }) =>
    renderToStaticMarkup(
      createElement(VorzeichenFeld, {
        mapping: STORED,
        geaendert: false,
        entfallen: false,
        vomVorigenKonto: false,
        offen: null,
        onInvertSign: () => {},
        ...props,
      }),
    );

  it("hält die Live-Region leer bereit, damit der Screenreader einen neuen Hinweis ansagt", () => {
    expect(html({})).toContain('aria-live="polite"></div>');
    expect(html({})).toContain("Vorzeichen umkehren");
  });

  it("zeigt den Haken so, wie er in der Zuordnung steht", () => {
    expect(html({})).not.toMatch(/<input[^>]* checked/);
    expect(html({ mapping: { ...STORED, invertSign: true } })).toMatch(/<input[^>]* checked/);
  });

  it("warnt im Warnton, ohne den früheren Import falsch zu nennen, und führt zur Doku", () => {
    const warnung = html({ geaendert: true });
    expect(warnung).toMatch(/aria-live="polite"><div class="banner">/);
    expect(warnung).toContain("Schon importierte Umsätze ändert Haben nicht");
    expect(warnung).toContain("stell die Einstellung wieder zurück");
    expect(warnung).toContain('href="https://haben.app/bank-spaltenzuordnung.html#mit-falschem-vorzeichen-importiert"');
  });

  it("sagt mit Richtung, dass der Haken entfällt, und zeigt ihn nicht mehr", () => {
    const mitRichtung = html({ entfallen: true, mapping: { ...STORED, columns: { ...STORED.columns, direction: 2 } } });
    expect(mitRichtung).not.toContain("checkbox");
    expect(mitRichtung).toContain("„Vorzeichen umkehren“ entfällt: Eine zugeordnete Spalte sagt schon, was ein Ausgang ist.");
  });
});

describe("Spalte „Soll/Haben-Kennzeichen“ im Dialog (#521)", () => {
  const html = (offen: string | null, geaendert = false) =>
    renderToStaticMarkup(
      createElement(VorzeichenFeld, { mapping: STORED, geaendert, entfallen: false, vomVorigenKonto: false, offen, onInvertSign: () => {} }),
    );

  it("warnt mit dem Namen der Spalte, solange sie nicht zugeordnet ist, und führt zur Doku", () => {
    const warnung = html("Soll-/Haben-Kennzeichen");
    expect(warnung).toMatch(/aria-live="polite"><div class="banner">/);
    expect(warnung).toContain("wähle „Soll-/Haben-Kennzeichen“ als Richtung");
    expect(warnung).toContain("DATEV-Buchungsstapel");
    expect(warnung).toContain('href="https://haben.app/bank-spaltenzuordnung.html#richtung-und-vorzeichen"');
    expect(html(null)).not.toContain("DATEV");
  });

  it("nennt zuerst, was zu prüfen ist, und erklärt S", () => {
    expect(html("Soll/Haben-Kennzeichen")).toMatch(/>Prüfe die Vorschau: Ohne Richtung können Ausgänge als Eingänge ankommen\./);
    expect(html("Soll/Haben-Kennzeichen")).toContain("„S“ (Soll) steht dort üblicherweise für einen Ausgang.");
  });

  it("hat eine id für das Feld „Richtung“, ohne den Link", () => {
    expect(html("Soll/Haben-Kennzeichen")).toMatch(/<span id="csv-zuordnung-kennzeichen">Prüfe [^<]*Kontoauszug\.<\/span>/);
  });

  it("rät beim Buchungsstapel zum Kontoauszug und sagt, warum", () => {
    expect(html("Soll/Haben-Kennzeichen")).toContain("In einem DATEV-Buchungsstapel kann „S“ auch ein Eingang sein: Importiere dann lieber den Kontoauszug.");
  });

  it("steht neben der Warnung zum Vorzeichen, etwa wenn man die gespeicherte Richtung wegnimmt", () => {
    const beide = html("Soll/Haben-Kennzeichen", true);
    expect(beide).toContain("wähle „Soll/Haben-Kennzeichen“ als Richtung");
    expect(beide).toContain("Richtung oder Vorzeichen sind anders als beim letzten Import in dieses Konto.");
  });
});

describe("Hinweis zu Dubletten (#521)", () => {
  const html = (vorzeichen: boolean) => renderToStaticMarkup(createElement(DublettenHinweis, { vorzeichen }));

  it("sagt neben der Warnung zum Vorzeichen, dass er etwas anderes meint", () => {
    expect(html(true)).toContain("Außer Richtung oder Vorzeichen ist noch etwas geändert");
    expect(html(true)).toContain("auch wenn du das Vorzeichen zurückstellst");
    expect(html(false)).toContain("Geändert gegenüber der gespeicherten Zuordnung");
    for (const vorzeichen of [true, false]) expect(html(vorzeichen)).toContain("erkennt Haben dann nicht mehr als Dubletten");
  });
});

describe("kontoNachladen", () => {
  it("wählt das Konto nach, sobald die verzögert geladene Kontenliste es enthält", () => {
    const anfang = kontoNachladen("", "konto-1", [], false);
    expect(anfang).toBe("");
    expect(kontoNachladen(anfang, "konto-1", [{ id: "konto-1" }], false)).toBe("konto-1");
  });

  it("überschreibt keine manuell gewählte Kontenauswahl, wenn die Liste eintrifft", () => {
    expect(kontoNachladen("konto-2", "konto-1", [{ id: "konto-1" }, { id: "konto-2" }], true)).toBe("konto-2");
  });

  it("wartet weiter, wenn das gewählte Konto noch nicht in der Liste ist", () => {
    expect(kontoNachladen("", "konto-1", [{ id: "konto-2" }], false)).toBe("");
  });
});
