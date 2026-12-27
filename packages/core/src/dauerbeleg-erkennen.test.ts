import { describe, expect, test } from "vitest";
import { dauerbelegPasstZurReihe, erkenneAbbuchungen, gegenparteiSchluessel, type Abbuchung } from "./dauerbeleg-erkennen.ts";

const IBAN = "DE75512108001245126199";

/** Abbuchungen desselben Lieferanten an den genannten Tagen; das Konto ist bis zur letzten eingelesen, wenn nichts anderes dasteht */
function reihe(tage: string[], angaben: Partial<Abbuchung> = {}): Abbuchung[] {
  const eingelesenBis = [...tage].sort().at(-1) ?? "";
  return tage.map((bookingDate) => ({
    id: `${angaben.counterpartyName ?? "tarifwerk"}-${bookingDate}`,
    bookingDate,
    amount: -4_900,
    counterpartyName: "Tarifwerk Software GmbH",
    counterpartyIban: IBAN,
    eingelesenBis,
    ...angaben,
  }));
}

describe("regelmäßige Abbuchungen (#4063)", () => {
  test("drei gleiche monatliche Abgänge ergeben genau eine Reihe, zwei keine", () => {
    const drei = reihe(["2026-10-05", "2026-11-05", "2026-12-05"]);
    expect(erkenneAbbuchungen(drei)).toEqual([
      {
        schluessel: `iban:${IBAN}`,
        counterpartyName: "Tarifwerk Software GmbH",
        counterpartyIban: IBAN,
        amount: 4_900,
        recurrence: "P1M",
        anchorDay: 5,
        nextDate: "2027-01-05",
        transactionIds: ["tarifwerk-2026-12-05", "tarifwerk-2026-11-05", "tarifwerk-2026-10-05"],
      },
    ]);
    expect(erkenneAbbuchungen(drei.slice(1))).toEqual([]);
  });

  test("vierteljährlich ab drei, jährlich ab zwei Abbuchungen", () => {
    expect(erkenneAbbuchungen(reihe(["2026-06-15", "2026-09-15", "2026-12-15"]))).toMatchObject([{ recurrence: "P3M", anchorDay: 15, nextDate: "2027-03-15" }]);
    expect(erkenneAbbuchungen(reihe(["2026-09-15", "2026-12-15"]))).toEqual([]);
    expect(erkenneAbbuchungen(reihe(["2025-12-15", "2026-12-15"]))).toMatchObject([{ recurrence: "P1Y", anchorDay: 15, nextDate: "2027-12-15" }]);
    expect(erkenneAbbuchungen(reihe(["2026-12-15"]))).toEqual([]);
  });

  test.each([
    ["Monatsende, im Februar der 28.", ["2026-01-31", "2026-02-28", "2026-03-31"], 31, "2026-04-30"],
    ["Schaltjahr, im Februar der 29.", ["2027-12-31", "2028-01-31", "2028-02-29"], 31, "2028-03-31"],
    ["Wochenende: der 1. fällt auf Sonntag, gebucht wird Montag", ["2026-10-01", "2026-11-02", "2026-12-01"], 1, "2027-01-01"],
    ["Monatsende am Wochenende: gebucht wird im nächsten Monat", ["2026-02-02", "2026-03-02", "2026-03-31"], 31, "2026-04-30"],
    ["vor dem Wochenende gebucht", ["2026-01-30", "2026-02-27", "2026-03-31"], 30, "2026-04-30"],
    ["über den Jahreswechsel", ["2026-11-03", "2026-12-03", "2027-01-04"], 3, "2027-02-03"],
    ["Neujahr, Wochenende und Februar: vom 04.01. bis 01.03. sind es genau acht Wochen", ["2027-01-04", "2027-02-01", "2027-03-01"], 1, "2027-04-01"],
  ])("%s", (_name, tage, anchorDay, nextDate) => {
    expect(erkenneAbbuchungen(reihe(tage))).toMatchObject([{ recurrence: "P1M", anchorDay, nextDate }]);
  });

  test("Ostern: aus Karfreitag wird der Dienstag danach", () => {
    // 2026-04-03 ist Karfreitag, der nächste Bankarbeitstag der 7. April
    expect(erkenneAbbuchungen(reihe(["2026-02-03", "2026-03-03", "2026-04-07"]))).toMatchObject([{ recurrence: "P1M", anchorDay: 3, nextDate: "2026-05-03" }]);
  });

  // Karten bucht die Bank ein bis drei Tage nach dem Termin; der Abstand liegt dann zufällig nah an vier Wochen
  test.each([
    ["Abstände von 32 und 27 Tagen", ["2026-06-12", "2026-07-14", "2026-08-10"], "2026-09-10"],
    ["zweimal 29 Tage um den Februar", ["2024-02-07", "2024-03-07", "2024-04-05"], "2024-05-05"],
  ])("um denselben Tag im Monat ist monatlich: %s", (_name, tage, nextDate) => {
    const [gefunden] = erkenneAbbuchungen(reihe(tage));
    expect(gefunden).toMatchObject({ recurrence: "P1M" });
    expect(Math.abs(Date.parse(gefunden!.nextDate) - Date.parse(nextDate)) / 86_400_000).toBeLessThanOrEqual(2);
  });

  test("mehr als vier Tage neben dem Termin ist keine Reihe", () => {
    expect(erkenneAbbuchungen(reihe(["2026-10-05", "2026-11-05", "2026-12-14"]))).toEqual([]);
  });

  test.each([
    ["ohne Verschiebung", ["2026-10-01", "2026-10-29", "2026-11-26"]],
    ["ein Tag später dazwischen", ["2026-10-01", "2026-10-30", "2026-11-26"]],
    // Der 25.12.2026 ist ein Freitag, gebucht wird am Montag danach
    ["die letzte nach Weihnachten", ["2026-08-07", "2026-09-04", "2026-10-02", "2026-10-30", "2026-11-27", "2026-12-28"]],
    ["die letzte nach Ostern", ["2026-01-09", "2026-02-06", "2026-03-06", "2026-04-07"]],
  ])("alle vier Wochen ist nicht monatlich: %s", (_name, tage) => {
    expect(erkenneAbbuchungen(reihe(tage))).toEqual([]);
  });

  test("wöchentliche und zufällige Käufe sind keine Reihe, auch wenn einige einen Monat auseinander liegen", () => {
    expect(erkenneAbbuchungen(reihe(["2026-11-13", "2026-11-20", "2026-11-27", "2026-12-04", "2026-12-11"]))).toEqual([]);
    expect(erkenneAbbuchungen(reihe(["2026-10-05", "2026-10-19", "2026-11-05", "2026-11-23", "2026-12-05"]))).toEqual([]);
  });

  test("zwei am selben Tag sind keine Reihe", () => {
    expect(erkenneAbbuchungen(reihe(["2025-12-15", "2025-12-15"]))).toEqual([]);
  });

  test("anderer Betrag, andere Gegenpartei, Eingänge: getrennt gezählt", () => {
    const [a, b, c] = reihe(["2026-10-05", "2026-11-05", "2026-12-05"]) as [Abbuchung, Abbuchung, Abbuchung];
    expect(erkenneAbbuchungen([a, b, { ...c, amount: -5_900 }])).toEqual([]);
    expect(erkenneAbbuchungen([a, b, { ...c, counterpartyIban: "DE12500105170648489890" }])).toEqual([]);
    expect(erkenneAbbuchungen([a, b, c].map((t) => ({ ...t, amount: 4_900 })))).toEqual([]);
  });

  test("dieselbe IBAN zählt auch mit anderem Namen und mit Leerzeichen", () => {
    const [a, b, c] = reihe(["2026-10-05", "2026-11-05", "2026-12-05"]) as [Abbuchung, Abbuchung, Abbuchung];
    const gemischt = [a, { ...b, counterpartyName: "TARIFWERK" }, { ...c, counterpartyIban: "de75 5121 0800 1245 1261 99" }];
    expect(erkenneAbbuchungen(gemischt)).toMatchObject([{ schluessel: `iban:${IBAN}`, counterpartyIban: IBAN }]);
  });

  test("ohne IBAN zählt der Name, ohne beides nichts", () => {
    const ohneIban = reihe(["2026-10-05", "2026-11-05", "2026-12-05"], { counterpartyIban: null });
    expect(erkenneAbbuchungen(ohneIban)).toMatchObject([{ schluessel: "name:tarifwerk software gmbh", counterpartyIban: null }]);
    expect(erkenneAbbuchungen(ohneIban.map((t) => ({ ...t, counterpartyName: " " })))).toEqual([]);
    expect(gegenparteiSchluessel({ counterpartyName: "  Tarifwerk   Software GmbH ", counterpartyIban: "" })).toBe("name:tarifwerk software gmbh");
    // Der Schlüssel steht in einem eindeutigen Index, der lange Werte ablehnt
    const lang = (ende: string) => gegenparteiSchluessel({ counterpartyName: `${"Lange Firma ".repeat(500)}${ende}`, counterpartyIban: null });
    expect(lang("A")).toBe(lang("B"));
    expect(lang("A")!.length).toBeLessThan(300);
  });

  test("nach einer Kündigung kommt nichts mehr, bis zum Ende des Spielraums schon", () => {
    const tage = ["2026-08-05", "2026-09-05", "2026-10-05"];
    expect(erkenneAbbuchungen(reihe(tage, { eingelesenBis: "2026-11-09" }))).toHaveLength(1);
    expect(erkenneAbbuchungen(reihe(tage, { eingelesenBis: "2026-11-10" }))).toEqual([]);
  });

  test("eine lange Reihe ist eine einzige, monatlich geht vor vierteljährlich und jährlich", () => {
    const tage = Array.from({ length: 14 }, (_, i) => `${2025 + Math.floor((10 + i) / 12)}-${String(((10 + i) % 12) + 1).padStart(2, "0")}-20`);
    const gefunden = erkenneAbbuchungen(reihe(tage));
    expect(gefunden).toMatchObject([{ recurrence: "P1M", anchorDay: 20 }]);
    expect(gefunden[0]!.transactionIds).toHaveLength(14);
  });

  test("der Termin folgt den letzten Abbuchungen, wenn der Lieferant den Tag verschoben hat", () => {
    expect(erkenneAbbuchungen(reihe(["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-05", "2026-11-05", "2026-12-05"]))).toMatchObject([
      { anchorDay: 5, nextDate: "2027-01-05" },
    ]);
  });

  test("zwei Beträge bei derselben Gegenpartei sind zwei Reihen, die nächste zuerst", () => {
    const hosting = reihe(["2026-10-20", "2026-11-20", "2026-12-20"], { amount: -1_200 });
    const abo = reihe(["2026-10-05", "2026-11-05", "2026-12-05"]).map((t) => ({ ...t, id: `abo-${t.id}` }));
    expect(erkenneAbbuchungen([...hosting, ...abo]).map((r) => r.amount)).toEqual([4_900, 1_200]);
  });
});

describe("schon vorhandener Dauerbeleg (#4063)", () => {
  const termin = { recurrence: "P1M", nextDate: "2027-01-05", anchorDay: 5 } as const;
  const abo = { amount: 4_900, counterpartyName: "TARIFWERK SOFTWARE GMBH", counterpartyIban: IBAN, ...termin };
  /** Derselbe Betrag zu einem ganz anderen Tag */
  const anderswann = { amount: 4_900, namen: ["Zeiterfassung"], iban: null, recurrence: "P1M", nextDate: "2027-01-20", anchorDay: 20 } as const;

  test.each([
    ["dieselbe IBAN, anderer Name", { ...anderswann, iban: "DE75 5121 0800 1245 1261 99" }, true],
    ["gleicher Name, keine IBAN", { ...anderswann, namen: ["Tarifwerk GmbH", ""] }, true],
    ["Name des Kontakts", { ...anderswann, namen: ["Zeiterfassung", "Tarifwerk"], iban: "" }, true],
    ["anderer Betrag", { ...anderswann, ...termin, amount: 5_900, namen: ["Tarifwerk Software GmbH"], iban: IBAN }, false],
    ["nur die Rechtsform gleich", { ...anderswann, namen: ["Hafen Immobilien GmbH"] }, false],
  ])("%s", (_name, vorlage, erwartet) => {
    expect(dauerbelegPasstZurReihe(abo, vorlage)).toBe(erwartet);
  });

  // Auf dem Kontoauszug steht oft der Zahlungsdienstleister, im Dauerbeleg der Lieferant
  test.each([
    ["derselbe Termin", { ...termin }, true],
    ["vier Tage daneben", { ...termin, nextDate: "2027-01-01", anchorDay: 1 }, true],
    ["fünf Tage daneben", { ...termin, nextDate: "2027-01-10", anchorDay: 10 }, false],
    ["schon Monate weiter", { ...termin, nextDate: "2027-06-05" }, true],
    ["pausiert, der Termin liegt zurück", { ...termin, nextDate: "2026-03-05" }, true],
    ["über den Monatswechsel", { ...termin, nextDate: "2027-01-31", anchorDay: 31 }, false],
    ["anderer Abstand", { ...termin, recurrence: "P3M" as const }, false],
    ["wöchentlich", { ...termin, recurrence: "P1W" as const }, false],
  ])("anderer Name, gleicher Betrag und Abstand: %s", (_name, werte, erwartet) => {
    expect(dauerbelegPasstZurReihe({ ...abo, counterpartyName: "ADYEN N.V." }, { ...anderswann, namen: ["Übersetzer SE"], ...werte })).toBe(erwartet);
  });

  test("vierteljährlich zählt auch der Monat, am Monatsende der Tag davor oder danach", () => {
    const quartal = { ...abo, counterpartyName: "ADYEN N.V.", recurrence: "P3M" as const, nextDate: "2027-02-28", anchorDay: 31 };
    const vorlage = { ...anderswann, recurrence: "P3M" as const, anchorDay: 1 };
    expect(dauerbelegPasstZurReihe(quartal, { ...vorlage, nextDate: "2027-06-01" })).toBe(true);
    expect(dauerbelegPasstZurReihe(quartal, { ...vorlage, nextDate: "2027-05-01" })).toBe(false);
  });

  test("kurzer Name ohne eigenes Wort", () => {
    const o2 = { ...abo, amount: 2_999, counterpartyName: "o2", counterpartyIban: null };
    expect(dauerbelegPasstZurReihe(o2, { ...anderswann, amount: 2_999, namen: ["O2"] })).toBe(true);
    expect(dauerbelegPasstZurReihe(o2, { ...anderswann, amount: 2_999, namen: ["1&1", ""] })).toBe(false);
  });
});
