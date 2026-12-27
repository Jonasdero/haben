import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { withDedupHashes } from "../index.ts";
import {
  type BankCsvFile,
  type BankCsvMapping,
  bankMappingProblem,
  changesDuplicateDetection,
  changesSign,
  initialMapping,
  parseMappedStatement,
  readBankCsv,
  sameMapping,
  suggestBankMapping,
  unassignedDirection,
} from "./index.ts";

/*
 * Richtung in eigener Spalte und umgekehrtes Vorzeichen (#521). Die Dateien sind erfunden; `Amt`, `CdtDbtInd` und `TxDt`
 * heißen die Spalten der Beispieldatei im Issue.
 */

function read(text: string | Uint8Array): BankCsvFile {
  const file = readBankCsv(typeof text === "string" ? new TextEncoder().encode(text) : text);
  if ("error" in file) throw new Error(file.error);
  return file;
}

const zuordnung = (file: BankCsvFile, columns: BankCsvMapping["columns"], extra: Partial<BankCsvMapping> = {}): BankCsvMapping => ({
  header: file.records[0]!.cells,
  columns: { bookingDate: 0, ...columns },
  amountFormat: "de",
  ...extra,
});

const lesen = (file: BankCsvFile, mapping: BankCsvMapping) => parseMappedStatement(file.records, 0, mapping);
const betraege = (file: BankCsvFile, mapping: BankCsvMapping) => lesen(file, mapping).statement?.transactions.map((t) => t.amount) ?? [];

/** Eine Zeile mit Betrag und Richtung */
function zeile(betrag: string, richtung: string) {
  const file = read(`Datum;Betrag;Richtung\n01.10.2026;${betrag};${richtung}\n`);
  return lesen(file, zuordnung(file, { amount: 1, direction: 2 })).rows[0]!;
}

describe("Richtung in eigener Spalte (#521)", () => {
  it.each(["DBIT", "D", "Debit", "DR", "S", "Soll", "Ausgang", "dbit", " DBIT ", "SOLL"])("„%s“ ist ein Ausgang", (wert) => {
    expect(zeile("12,50", wert)).toMatchObject({ errors: [], transaction: { amount: -1250 } });
  });

  it.each(["CRDT", "C", "Credit", "CR", "H", "Haben", "Eingang", "crdt", " CRDT ", "HABEN"])("„%s“ ist ein Eingang", (wert) => {
    expect(zeile("12,50", wert)).toMatchObject({ errors: [], transaction: { amount: 1250 } });
  });

  it.each(["X", "Lastschrift", "DBIT/CRDT", "Memo", "RC", "RD", "SH", "0", "+", "-"])("„%s“ kennt Haben nicht: Fehler in der Zeile, kein Eingang", (wert) => {
    expect(zeile("12,50", wert)).toMatchObject({
      errors: [`Richtung „${wert}“ ist weder Ausgang (etwa DBIT, S, Soll) noch Eingang (etwa CRDT, H, Haben).`],
      transaction: null,
    });
  });

  it("eine leere Richtung ist ein Fehler, kein Eingang", () => {
    expect(zeile("12,50", " ")).toMatchObject({ errors: ["Die Richtung fehlt."], transaction: null });
  });

  it.each([
    ["-12,50", "Ausgang"],
    ["-12,50", "CRDT"],
    ["12,50-", "S"],
    ["\u221212,50 €", "S"],
    ["+12,50", "S"],
    ["+12,50", "H"],
    ["EUR +12,50", "H"],
  ])("ein Betrag mit Vorzeichen („%s“) neben „%s“ ist ein Fehler: Es kann ein Storno sein", (betrag, richtung) => {
    expect(zeile(betrag, richtung)).toMatchObject({
      errors: [`Der Betrag „${betrag}“ hat ein Vorzeichen, obwohl eine Richtung zugeordnet ist (Doku: Richtung und Vorzeichen).`],
      transaction: null,
    });
  });

  it("meldet einen fehlenden, kaputten oder leeren Betrag wie ohne Richtung", () => {
    expect(zeile("", "DBIT").errors).toEqual(["Der Betrag fehlt."]);
    expect(zeile("abc", "DBIT").errors).toEqual(["Betrag „abc“ ist kein Betrag."]);
    expect(zeile("0,00", "DBIT").errors).toEqual(["Der Betrag ist 0,00 €."]);
  });

  it("übernimmt die übrigen Zeilen und nennt die fehlerhafte als Hinweis am Import", () => {
    const file = read("Datum;Betrag;Richtung\n01.10.2026;1,00;DBIT\n02.10.2026;2,00;?\n03.10.2026;3,00;CRDT\n");
    const { statement } = lesen(file, zuordnung(file, { amount: 1, direction: 2 }));
    expect(statement!.transactions.map((t) => t.amount)).toEqual([-100, 300]);
    expect(statement!.warnings).toEqual([expect.stringMatching(/^Zeile 3 nicht übernommen: Richtung „\?“ ist weder Ausgang/)]);
  });

  it("rechnet Ausgaben und Eingänge einer Datei zusammen wie von Hand, deutsch und englisch geschrieben", () => {
    // Von Hand: -1.234,56 + 2.000,00 - 0,99 - 12,50 + 7,00 = 758,95
    const deutsch = read("Datum;Betrag;Richtung\n01.10.2026;1.234,56;S\n01.10.2026;2.000,00;H\n02.10.2026;0,99;S\n03.10.2026;12,5;Soll\n04.10.2026;7;Haben\n");
    const englisch = read(
      "Date;Amt;CdtDbtInd\n2026-10-01;1,234.56;DBIT\n2026-10-01;2,000.00;CRDT\n2026-10-02;0.99;DBIT\n2026-10-03;12.5;Debit\n2026-10-04;7;Credit\n",
    );
    for (const [file, amountFormat] of [
      [deutsch, "de"],
      [englisch, "en"],
    ] as const) {
      const gelesen = betraege(file, zuordnung(file, { amount: 1, direction: 2 }, { amountFormat }));
      expect(gelesen).toEqual([-123456, 200000, -99, -1250, 700]);
      expect(gelesen.reduce((a, b) => a + b, 0)).toBe(75895);
    }
  });

  it("schlägt für die Kreditkarten-Datei Betrag und Richtung vor, den Buchungstag wählt man selbst", () => {
    const file = read(new Uint8Array(readFileSync(new URL("../../test-fixtures/kreditkarte-richtung.csv", import.meta.url))));
    const vorschlag = suggestBankMapping(file.records, 0);
    const spalte = (key: string) => (vorschlag.columns[key] == null ? null : vorschlag.header[vorschlag.columns[key]!]);
    expect([spalte("amount"), spalte("direction"), spalte("bookingDate")]).toEqual(["Amt", "CdtDbtInd", null]);
    expect(vorschlag.amountFormat).toBe("en");

    const am = (name: string) => ({ ...vorschlag, columns: { ...vorschlag.columns, bookingDate: vorschlag.header.indexOf(name) } });
    const kartentag = lesen(file, am("TxDt"));
    expect(kartentag.statement!.transactions.map((t) => [t.bookingDate, t.amount])).toEqual([
      ["2025-12-30", -11900],
      ["2026-01-05", 4000],
      ["2026-01-08", -2990],
    ]);
    expect(kartentag.rows.at(-1)).toMatchObject({ errors: ["Die Richtung fehlt."] });
    // Am Jahreswechsel entscheidet die gewählte Spalte über das Jahr
    expect(lesen(file, am("BookgDt")).statement!.transactions[0]!.bookingDate).toBe("2026-01-02");
  });

  it.each(["CdtDbtInd", "Soll/Haben", "S/H", "Debit/Credit", "Richtung"])("schlägt die Spalte „%s“ vor", (name) => {
    const file = read(`Datum;Betrag;${name}\n01.10.2026;1,00;S\n`);
    expect(suggestBankMapping(file.records, 0).columns).toMatchObject({ amount: 1, direction: 2, debit: null, credit: null });
  });

  it("schlägt die Richtung nicht vor, wenn kein Wert eine Richtung ist oder der Betrag in Soll und Haben steht", () => {
    const text = read("Datum;Betrag;Richtung\n01.10.2026;-1,00;Nord\n");
    expect(suggestBankMapping(text.records, 0).columns).toMatchObject({ amount: 1, direction: null });
    const leer = read("Datum;Betrag;Richtung\n01.10.2026;-1,00;\n");
    expect(suggestBankMapping(leer.records, 0).columns).toMatchObject({ amount: 1, direction: null });
    const getrennt = read("Datum;Soll;Haben;S/H\n01.10.2026;1,00;;S\n");
    expect(suggestBankMapping(getrennt.records, 0).columns).toMatchObject({ amount: null, debit: 1, credit: 2, direction: null });
  });

  it.each(["CdtDbtInd", "S/H", "Debit/Credit"])(
    "schlägt „%s“ schon wegen des Namens vor, auch ohne bekannte Angabe: Die Zeilen sind dann Fehler, keine Eingänge",
    (name) => {
      for (const wert of ["Zugang", ""]) {
        const file = read(`Datum;Betrag;${name}\n01.10.2026;1,00;${wert}\n02.10.2026;2,00;${wert}\n`);
        const vorschlag = suggestBankMapping(file.records, 0);
        expect(vorschlag.columns.direction).toBe(2);
        expect(betraege(file, vorschlag)).toEqual([]);
      }
    },
  );

  it("schlägt „Soll/Haben“ und „Richtung“ nur mit einer bekannten Angabe vor: Der Name allein sagt zu wenig", () => {
    for (const name of ["Soll/Haben", "Richtung"]) {
      const file = read(`Datum;Betrag;${name}\n01.10.2026;1,00;Nord\n`);
      expect(suggestBankMapping(file.records, 0).columns.direction).toBeNull();
    }
  });

  it("schlägt die Richtung nicht vor, wenn das Vorzeichen am Betrag dasselbe schon sagt", () => {
    const beides = read("Datum;Betrag;S/H\n01.10.2026;-1,00;S\n02.10.2026;2,00;H\n03.10.2026;-3,00;\n");
    const vorschlag = suggestBankMapping(beides.records, 0);
    expect(vorschlag.columns.direction).toBeNull();
    expect(betraege(beides, vorschlag)).toEqual([-100, 200, -300]);
    const unbekannt = read("Datum;Betrag;S/H\n01.10.2026;-1,00;x\n");
    expect(suggestBankMapping(unbekannt.records, 0).columns.direction).toBeNull();
  });

  it.each(["-3,00;H", "-3,00;S"])("schlägt die Richtung vor, sobald ein Vorzeichen ihr widerspricht oder nur manche Ausgänge eins haben (%s)", (zeile) => {
    // Ohne die Richtung wäre der Ausgang über 1,00 ein Eingang
    const file = read(`Datum;Betrag;S/H\n01.10.2026;1,00;S\n02.10.2026;2,00;H\n03.10.2026;${zeile}\n`);
    const vorschlag = suggestBankMapping(file.records, 0);
    expect(vorschlag.columns.direction).toBe(2);
    expect(betraege(file, vorschlag)).toEqual([-100, 200]);
  });

  it("Einkäufe ohne Minus und Erstattungen mit Minus: ohne Richtung erst mit „Vorzeichen umkehren“ richtig", () => {
    const file = read("Datum;Betrag;S/H\n01.10.2026;119,00;S\n02.10.2026;-40,00;H\n");
    const vorschlag = suggestBankMapping(file.records, 0);
    expect(vorschlag.columns.direction).toBe(2);
    expect(lesen(file, vorschlag).rows.map((r) => r.errors.length)).toEqual([0, 1]);
    const ohneRichtung = { ...vorschlag, columns: { ...vorschlag.columns, direction: null } };
    expect(betraege(file, ohneRichtung)).toEqual([11900, -4000]);
    expect(betraege(file, { ...ohneRichtung, invertSign: true })).toEqual([-11900, 4000]);
  });

  it.each([
    ["eine Zeile über 0,00 €", "01.10.2026;-1,00;S\n02.10.2026;2,00;H\n03.10.2026;0,00;S\n"],
    ["nur Eingänge mit Plus", "01.10.2026;+1,00;H\n02.10.2026;+2,00;H\n"],
    ["Plus hinter der Währung", "01.10.2026;EUR +1,00;H\n02.10.2026;EUR +2,00;H\n"],
  ])("schlägt die Richtung nicht vor, wenn alle Beträge ihr Vorzeichen tragen: %s", (_fall, zeilen) => {
    const file = read(`Datum;Betrag;S/H\n${zeilen}`);
    expect(suggestBankMapping(file.records, 0).columns.direction).toBeNull();
  });

  it.each([
    ["0,00 € mit Plus", "Zweck", "+0,00"],
    ["ein Plus im Zweck", "Telefon +49 941 1", "2,00"],
  ])("schlägt die Richtung vor, wenn kein Betrag ein Vorzeichen trägt: %s zählt nicht", (_fall, zweck, betrag) => {
    const file = read(`Datum;Betrag;S/H;Zweck\n01.10.2026;1,00;H;Zweck\n02.10.2026;${betrag};H;${zweck}\n`);
    expect(suggestBankMapping(file.records, 0).columns.direction).toBe(2);
  });

  it("schlägt die Richtung vor, wenn ein Plus ihr widerspricht: Die Zeilen sind dann Fehler, keine Eingänge", () => {
    const file = read("Datum;Betrag;S/H\n01.10.2026;+1,00;S\n02.10.2026;+2,00;H\n");
    const vorschlag = suggestBankMapping(file.records, 0);
    expect(vorschlag.columns.direction).toBe(2);
    expect(betraege(file, vorschlag)).toEqual([]);
  });

  it("sieht für den Vorschlag alle Zeilen unter der Kopfzeile an, auch weit unten, aber nichts aus dem Kopfblock", () => {
    const viele = Array.from({ length: 250 }, () => "01.10.2026;-1,00;S").join("\n");
    // Erst die letzte Zeile widerspricht dem Vorzeichen
    const spaet = read(`Datum;Betrag;S/H\n${viele}\n02.10.2026;5,00;S\n`);
    expect(suggestBankMapping(spaet.records, 0).columns.direction).toBe(2);
    // „-3,00;H“ steht vor der Kopfzeile und zählt nicht
    const kopfblock = read("Konto;4711;\nUmsätze;-3,00;H\nDatum;Betrag;S/H\n01.10.2026;-1,00;S\n02.10.2026;2,00;H\n");
    expect(suggestBankMapping(kopfblock.records, 2).columns.direction).toBeNull();
  });

  it("vergleicht Vorzeichen und Richtung auch bei englisch geschriebenen Beträgen und mit Leerzeichen um die Angabe", () => {
    const gleich = read("Date;Amt;CdtDbtInd\n2026-10-01;-1.50;DBIT\n2026-10-02;2.50;CRDT\n");
    expect(suggestBankMapping(gleich.records, 0)).toMatchObject({ amountFormat: "en", columns: { amount: 1, direction: null } });
    // Eine Zeile ohne lesbaren Betrag, etwa der Kontostand, sagt nichts über das Vorzeichen
    const kontostand = read("Datum;Betrag;S/H\n01.10.2026;-1,00;S\n02.10.2026;2,00;H\nKontostand;siehe Auszug;S\n");
    expect(suggestBankMapping(kontostand.records, 0).columns.direction).toBeNull();
    const leerzeichen = read("Datum;Betrag;Richtung\n01.10.2026;1,00; S \n");
    expect(suggestBankMapping(leerzeichen.records, 0).columns.direction).toBe(2);
  });

  it.each(["S/H", "Richtung"])("schlägt „%s“ auch vor, wenn nur ein Teil der Werte bekannt ist: Die anderen Zeilen sind Fehler, keine Eingänge", (name) => {
    const file = read(`Datum;Betrag;${name}\n01.10.2026;1,00;S\n02.10.2026;2,00;?\n`);
    const vorschlag = suggestBankMapping(file.records, 0);
    expect(vorschlag.columns.direction).toBe(2);
    expect(betraege(file, vorschlag)).toEqual([-100]);
  });
});

/*
 * DATEV-Format, Buchungsstapel, Feld 2 „Soll-/Haben-Kennzeichen“: „bezieht sich auf das Feld #7 Konto“
 * (developer.datev.de, Formatbeschreibung). Steht die Bank dort im Konto, ist S ein Eingang; steht sie im Gegenkonto, ein
 * Ausgang. Ein Kontoauszug mit demselben Spaltennamen meint mit S üblicherweise einen Ausgang.
 */
describe("„Soll/Haben-Kennzeichen“ heißt auch das Feld im DATEV-Buchungsstapel (#521)", () => {
  const offen = (file: BankCsvFile, mapping = suggestBankMapping(file.records, 0), headerRow = 0) => unassignedDirection(file.records, headerRow, mapping);
  const auszug = (name: string, zeilen = "01.10.2026;1,00;S\n02.10.2026;2,00;H\n") => read(`Datum;Betrag;${name}\n${zeilen}`);

  it.each(["Soll/Haben-Kennzeichen", "Soll-/Haben-Kennzeichen", "SOLL/HABEN-KENNZEICHEN"])("ordnet „%s“ nicht von selbst zu und nennt die Spalte", (name) => {
    for (const zeilen of ["01.10.2026;1,00;S\n02.10.2026;2,00;H\n", "01.10.2026;1,00;Zugang\n"]) {
      const file = auszug(name, zeilen);
      expect(suggestBankMapping(file.records, 0).columns).toMatchObject({ amount: 1, direction: null });
      expect(offen(file)).toBe(name);
    }
  });

  it("schlägt auch für einen Buchungsstapel keine Richtung vor: S ist dort je nach Konto Eingang oder Ausgang", () => {
    // Dieselbe Einnahme über 119,00 € auf dem Bankkonto 1200, einmal als Konto (S), einmal als Gegenkonto (H)
    const stapel = read("Umsatz;Soll/Haben-Kennzeichen;Konto;Gegenkonto;Datum\n119,00;S;1200;8400;01.10.2026\n119,00;H;8400;1200;01.10.2026\n");
    expect(suggestBankMapping(stapel.records, 0).columns).toMatchObject({ amount: 0, direction: null });
    expect(offen(stapel)).toBe("Soll/Haben-Kennzeichen");
  });

  it("liest die Spalte wie ein Kontoauszug, sobald man sie selbst zuordnet, und nennt sie dann nicht mehr", () => {
    const file = auszug("Soll/Haben-Kennzeichen");
    const zugeordnet = zuordnung(file, { amount: 1, direction: 2 });
    expect(betraege(file, zugeordnet)).toEqual([-100, 200]);
    expect(offen(file, zugeordnet)).toBeNull();
  });

  it("liest eine schon gespeicherte Zuordnung mit dieser Spalte als Richtung wie bisher, ohne Hinweis", () => {
    const file = auszug("Soll/Haben-Kennzeichen");
    const gespeichert = zuordnung(file, { amount: 1, direction: 2 });
    const start = initialMapping(file.records, gespeichert);
    expect(start).toEqual({ headerRow: 0, mapping: gespeichert, saved: true });
    expect(betraege(file, start.mapping)).toEqual([-100, 200]);
    expect(offen(file, start.mapping)).toBeNull();
  });

  it("nennt die Spalte nicht, wenn das Vorzeichen am Betrag schon dasselbe sagt", () => {
    expect(offen(auszug("Soll/Haben-Kennzeichen", "01.10.2026;-1,00;S\n02.10.2026;2,00;H\n"))).toBeNull();
    expect(offen(auszug("Soll/Haben-Kennzeichen", "01.10.2026;-1,00;S\n02.10.2026;2,00;S\n"))).toBe("Soll/Haben-Kennzeichen");
    const englisch = read("Date;Amount;Soll/Haben-Kennzeichen\n2026-10-01;-1.50;S\n2026-10-02;2.50;H\n");
    expect(offen(englisch)).toBeNull();
  });

  it("nennt sie nicht ohne Betrag, neben Soll und Haben oder wenn eine andere Spalte die Richtung angibt", () => {
    const getrennt = read("Datum;Soll;Haben;Soll/Haben-Kennzeichen\n01.10.2026;1,00;;S\n");
    expect(offen(getrennt)).toBeNull();
    const file = auszug("Soll/Haben-Kennzeichen");
    expect(offen(file, zuordnung(file, { amount: null }))).toBeNull();
    const iso = read("Datum;Betrag;Soll/Haben-Kennzeichen;CdtDbtInd\n01.10.2026;1,00;S;DBIT\n");
    expect(suggestBankMapping(iso.records, 0).columns.direction).toBe(3);
    expect(offen(iso)).toBeNull();
  });

  it("nennt sie nicht, wenn sie leer ist: Dann hülfe es nichts, sie zuzuordnen", () => {
    const leer = auszug("Soll/Haben-Kennzeichen", "01.10.2026;1,00;\n02.10.2026;2,00; \n");
    expect(suggestBankMapping(leer.records, 0).columns.direction).toBeNull();
    expect(offen(leer)).toBeNull();
    // Ein einziger Wert weit unten genügt
    const spaet = auszug("Soll/Haben-Kennzeichen", `${"01.10.2026;1,00;\n".repeat(250)}02.10.2026;2,00;S\n`);
    expect(offen(spaet)).toBe("Soll/Haben-Kennzeichen");
  });

  it.each([
    ["Eingänge mit Minus", "01.10.2026;10,00;S\n02.10.2026;-5,00;H\n", [-1000, 500]],
    ["nur Ausgänge", "01.10.2026;10,00;S\n02.10.2026;5,00;S\n", [-1000, -500]],
  ])("nennt sie nicht mehr, sobald „Vorzeichen umkehren“ dasselbe ergibt wie die Spalte: %s", (_fall, zeilen, richtig) => {
    const file = auszug("Soll/Haben-Kennzeichen", zeilen);
    expect(offen(file)).toBe("Soll/Haben-Kennzeichen");
    const umgekehrt = zuordnung(file, { amount: 1 }, { invertSign: true });
    expect(betraege(file, umgekehrt)).toEqual(richtig);
    expect(offen(file, umgekehrt)).toBeNull();
  });

  it("nennt sie auch neben „Vorzeichen umkehren“, wenn die Spalte widerspricht", () => {
    // Umgekehrt wäre auch der Eingang über 2,00 ein Ausgang, und richtige Vorzeichen stünden auf dem Kopf
    for (const zeilen of ["01.10.2026;1,00;S\n02.10.2026;2,00;H\n", "01.10.2026;-1,00;S\n02.10.2026;2,00;H\n"]) {
      const file = auszug("Soll/Haben-Kennzeichen", zeilen);
      expect(offen(file, zuordnung(file, { amount: 1 }, { invertSign: true }))).toBe("Soll/Haben-Kennzeichen");
    }
  });

  it("nennt bei zwei Spalten mit diesem Namen die erste mit Werten", () => {
    const zwei = (zeilen: string) => read(`Datum;Betrag;Soll/Haben-Kennzeichen;Soll-/Haben-Kennzeichen\n${zeilen}`);
    expect(offen(zwei("01.10.2026;1,00;;S\n02.10.2026;2,00;;H\n"))).toBe("Soll-/Haben-Kennzeichen");
    expect(offen(zwei("01.10.2026;1,00;S;S\n02.10.2026;2,00;H;H\n"))).toBe("Soll/Haben-Kennzeichen");
    expect(offen(zwei("01.10.2026;1,00;;\n"))).toBeNull();
  });

  it("nennt sie nicht, solange neben dem Betrag Soll oder Haben zugeordnet ist: Das meldet der Dialog schon als Fehler", () => {
    const file = read("Datum;Betrag;Soll;Haben;Soll/Haben-Kennzeichen\n01.10.2026;1,00;1,00;;S\n02.10.2026;2,00;;2,00;H\n");
    expect(offen(file, zuordnung(file, { amount: 1 }))).toBe("Soll/Haben-Kennzeichen");
    expect(offen(file, zuordnung(file, { amount: 1, debit: 2 }))).toBeNull();
    expect(offen(file, zuordnung(file, { amount: 1, credit: 3 }))).toBeNull();
  });

  it("nennt sie nur für diesen Namen, nicht für „S/H“ oder „Soll/Haben“", () => {
    for (const name of ["S/H", "Soll/Haben", "Richtung"]) {
      const file = auszug(name);
      expect(offen(file, zuordnung(file, { amount: 1 }))).toBeNull();
    }
  });

  it("sieht nur Zeilen unter der Kopfzeile an", () => {
    const kopfblock = read("Konto;4711;\nUmsätze;-3,00;H\nDatum;Betrag;Soll/Haben-Kennzeichen\n01.10.2026;-1,00;S\n02.10.2026;2,00;H\n");
    expect(offen(kopfblock, suggestBankMapping(kopfblock.records, 2), 2)).toBeNull();
    // Ein Wert nur im Kopfblock macht die leere Spalte nicht zu einer mit Angaben
    const leer = read("Konto;4711;S\nDatum;Betrag;Soll/Haben-Kennzeichen\n01.10.2026;1,00;\n");
    expect(offen(leer, suggestBankMapping(leer.records, 1), 1)).toBeNull();
  });
});

describe("Vorzeichen umkehren (#521)", () => {
  const file = read("Datum;Betrag;Zweck\n01.10.2026;12,50;Einkauf\n02.10.2026;-7,00;Erstattung\n03.10.2026;0,00;Null\n");

  it("macht aus Beträgen ohne Minus Ausgänge und aus Beträgen mit Minus Eingänge", () => {
    expect(betraege(file, zuordnung(file, { amount: 1 }))).toEqual([1250, -700]);
    const umgekehrt = lesen(file, zuordnung(file, { amount: 1 }, { invertSign: true }));
    expect(umgekehrt.statement!.transactions.map((t) => t.amount)).toEqual([-1250, 700]);
    expect(umgekehrt.rows[2]!.errors).toEqual(["Der Betrag ist 0,00 €."]);
  });

  it("kehrt auch englisch geschriebene Beträge mit Tausenderzeichen um", () => {
    const englisch = read("Date;Amount;Purpose\n2026-10-01;1,234.56;Rent\n2026-10-02;-34.56;Refund\n");
    expect(betraege(englisch, zuordnung(englisch, { amount: 1 }, { amountFormat: "en", invertSign: true }))).toEqual([-123456, 3456]);
  });

  it("ohne die Angabe oder mit „nein“ bleibt alles wie vorher", () => {
    expect(lesen(file, zuordnung(file, { amount: 1 }, { invertSign: false }))).toEqual(lesen(file, zuordnung(file, { amount: 1 })));
  });
});

describe("Was sich ausschließt (#521)", () => {
  const header = ["Datum", "Betrag", "S/H", "Soll", "Haben"];
  const problem = (columns: BankCsvMapping["columns"], invertSign?: boolean) =>
    bankMappingProblem({ header, columns: { bookingDate: 0, ...columns }, amountFormat: "de", ...(invertSign === undefined ? {} : { invertSign }) });

  it("die Richtung braucht den Betrag und geht nicht mit Soll und Haben", () => {
    expect(problem({ amount: 1, direction: 2 })).toBeNull();
    expect(problem({ direction: 2 })).toBe("Ordne den Betrag zu oder Soll und Haben.");
    expect(problem({ direction: 2, debit: 3, credit: 4 })).toBe("Die Richtung gehört zum Betrag; bei Soll und Haben steht sie schon in der Spalte.");
    expect(problem({ amount: 1, direction: 2, debit: 3 })).toBe("Ordne entweder den Betrag oder Soll und Haben zu, nicht beides.");
    expect(problem({ amount: 1, direction: 2, credit: 4 })).toBe("Ordne entweder den Betrag oder Soll und Haben zu, nicht beides.");
    expect(problem({ amount: 1, direction: 1 })).toBe("Die Spalte „Betrag“ ist Betrag und Richtung zugeordnet");
  });

  it("„Vorzeichen umkehren“ geht nur mit einem Betrag ohne Richtung", () => {
    const meldung = "„Vorzeichen umkehren“ geht nur mit einem Betrag, dessen Vorzeichen zählt, nicht mit Richtung oder Soll und Haben.";
    expect(problem({ amount: 1 }, true)).toBeNull();
    expect(problem({ amount: 1, direction: 2 }, true)).toBe(meldung);
    expect(problem({ debit: 3, credit: 4 }, true)).toBe(meldung);
    expect(problem({ amount: 1, direction: 2 }, false)).toBeNull();
    expect(problem({ debit: 3, credit: 4 }, false)).toBeNull();
  });
});

describe("Gespeicherte Zuordnung und Dubletten (#521)", () => {
  const file = read("Datum;Betrag;S/H;Zweck\n01.10.2026;5,00;S;A\n02.10.2026;6,00;H;B\n");
  const alt = zuordnung(file, { amount: 1, purpose: 3 });
  const mitRichtung = zuordnung(file, { amount: 1, direction: 2, purpose: 3 });
  const umgekehrt: BankCsvMapping = { ...alt, invertSign: true };
  const hashes = (mapping: BankCsvMapping) => withDedupHashes(lesen(file, mapping).statement!.transactions).map((t) => t.dedupHash);

  it("eine Zuordnung ohne die neuen Angaben gilt als gleich mit „keine Richtung, nicht umgekehrt“", () => {
    const neu: BankCsvMapping = { ...alt, columns: { ...alt.columns, direction: null }, invertSign: false };
    expect(sameMapping(alt, neu)).toBe(true);
    expect(changesDuplicateDetection(alt, neu)).toBe(false);
    expect(hashes(alt)).toEqual(hashes(neu));
  });

  it("Richtung und Vorzeichen zählen für Vergleich und Dubletten-Hinweis, in beide Richtungen", () => {
    for (const neu of [mitRichtung, umgekehrt]) {
      expect(sameMapping(alt, neu)).toBe(false);
      expect(changesDuplicateDetection(alt, neu)).toBe(true);
      expect(changesDuplicateDetection(neu, alt)).toBe(true);
      expect(changesDuplicateDetection(neu, { ...neu })).toBe(false);
    }
  });

  it("nur Richtung und „Vorzeichen umkehren“ ändern das Vorzeichen, nicht der Zweck oder das Zahlenformat", () => {
    for (const neu of [mitRichtung, umgekehrt]) {
      expect(changesSign(alt, neu)).toBe(true);
      expect(changesSign(neu, alt)).toBe(true);
      expect(changesSign(neu, { ...neu, amountFormat: "en", columns: { ...neu.columns, purpose: null } })).toBe(false);
    }
    expect(changesSign(alt, { ...alt, columns: { ...alt.columns, direction: null }, invertSign: false })).toBe(false);
  });

  it("nur der Umsatz mit anderem Vorzeichen bekommt einen anderen Hash", () => {
    expect(hashes(mitRichtung)[0]).not.toBe(hashes(alt)[0]);
    expect(hashes(mitRichtung)[1]).toBe(hashes(alt)[1]);
  });
});
