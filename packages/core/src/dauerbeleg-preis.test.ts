import { describe, expect, it } from "vitest";
import { belegeMitAnderemBetrag } from "./dauerbeleg-preis.ts";

const IBAN = "DE75512108001245126199";
const beleg = (felder: { id?: string; dauerbelegId?: string; date?: string; open?: number; iban?: string | null } = {}) => ({
  id: felder.id ?? "b1",
  dauerbelegId: felder.dauerbelegId ?? "software",
  item: { date: felder.date ?? "2026-06-12", open: felder.open ?? -49_00, partyIbans: felder.iban === null ? [] : [felder.iban ?? IBAN] },
});
const umsatz = (amount: number, bookingDate = "2026-06-12", counterpartyIban: string | null = IBAN) => ({ amount, bookingDate, counterpartyIban });
const ids = (tx: ReturnType<typeof umsatz>, ...belege: ReturnType<typeof beleg>[]) => belegeMitAnderemBetrag(tx, belege).map((b) => b.id);

describe("Dauerbeleg mit neuem Preis (#4053)", () => {
  // 49,00 € ± 24,50 € (50 %)
  it.each([
    ["höher", -59_00, true],
    ["niedriger", -39_00, true],
    ["genau die Hälfte mehr", -73_50, true],
    ["ein Cent darüber", -73_51, false],
    ["genau die Hälfte weniger", -24_50, true],
    ["ein Cent darunter", -24_49, false],
    ["derselbe Betrag", -49_00, false],
    ["Eingang vom selben Konto", 59_00, false],
  ])("%s: %i Cent", (_fall, amount, hinweis) => {
    expect(ids(umsatz(amount), beleg())).toEqual(hinweis ? ["b1"] : []);
  });

  // Hälfte von 49,01 € sind 24,505 €: 24,50 € Abstand passen noch, 24,51 € nicht mehr
  it.each([
    [-73_51, true],
    [-73_52, false],
    [-24_51, true],
    [-24_50, false],
  ])("Beleg über 49,01 €, abgebucht %i Cent: die Hälfte wird nicht aufgerundet", (amount, hinweis) => {
    expect(ids(umsatz(amount), beleg({ open: -49_01 }))).toEqual(hinweis ? ["b1"] : []);
  });

  it.each([
    ["2026-06-02", true],
    ["2026-06-01", false],
    ["2026-06-22", true],
    ["2026-06-23", false],
  ])("Termin am 12.06., gebucht am %s", (tag, hinweis) => {
    expect(ids(umsatz(-59_00, tag), beleg())).toEqual(hinweis ? ["b1"] : []);
  });

  it("zählt zehn Tage auch über den Jahreswechsel und die Zeitumstellung", () => {
    expect(ids(umsatz(-59_00, "2027-01-04"), beleg({ date: "2026-12-25" }))).toEqual(["b1"]);
    expect(ids(umsatz(-59_00, "2027-01-05"), beleg({ date: "2026-12-25" }))).toEqual([]);
    expect(ids(umsatz(-59_00, "2027-04-02"), beleg({ date: "2027-03-23" }))).toEqual(["b1"]);
    expect(ids(umsatz(-59_00, "2027-04-03"), beleg({ date: "2027-03-23" }))).toEqual([]);
  });

  it("nur bei gleicher IBAN; Leerzeichen und Kleinbuchstaben ändern sie nicht", () => {
    expect(ids(umsatz(-59_00), beleg({ iban: "de75 5121 0800 1245 1261 99" }))).toEqual(["b1"]);
    expect(ids(umsatz(-59_00), beleg({ iban: "DE12500105170648489890" }))).toEqual([]);
    expect(ids(umsatz(-59_00), beleg({ iban: "DE75512108001245126198" }))).toEqual([]);
    expect(ids(umsatz(-59_00), beleg({ iban: null }))).toEqual([]);
    expect(ids(umsatz(-59_00, "2026-06-12", null), beleg({ iban: null }))).toEqual([]);
    expect(ids(umsatz(-59_00, "2026-06-12", ""), beleg({ iban: "" }))).toEqual([]);
  });

  it("zwei Dauerbelege desselben Lieferanten: beide", () => {
    expect(ids(umsatz(-59_00), beleg(), beleg({ id: "b2", dauerbelegId: "hosting", open: -45_00 }))).toEqual(["b1", "b2"]);
  });

  it("passt der Betrag zu einem davon genau, ist nichts neu", () => {
    expect(ids(umsatz(-59_00), beleg(), beleg({ id: "b2", dauerbelegId: "hosting", open: -59_00 }))).toEqual([]);
  });

  it.each([
    ["verspätet bezahlt", "2026-04-12", []],
    ["elf Tage davor", "2026-06-01", []],
    ["zehn Tage danach", "2026-06-22", []],
    ["elf Tage danach", "2026-06-23", ["b1"]],
    ["nächster Termin mit dem neuen Betrag", "2026-07-12", ["b1"]],
  ])("genau passender Beleg, %s (%s): ein späterer verdeckt den alten nicht", (_fall, date, erwartet) => {
    expect(ids(umsatz(-59_00), beleg(), beleg({ id: "genau", dauerbelegId: "hosting", open: -59_00, date }))).toEqual(erwartet);
  });

  it("derselbe Betrag bei einem anderen Lieferanten verdeckt den Hinweis nicht", () => {
    expect(ids(umsatz(-59_00), beleg(), beleg({ id: "b2", dauerbelegId: "miete", open: -59_00, iban: "DE12500105170648489890" }))).toEqual(["b1"]);
  });

  it("wöchentlich: je Dauerbeleg nur der Beleg mit dem nächsten Termin, bei gleichem Abstand der frühere", () => {
    const wochen = [beleg({ id: "w3", date: "2026-06-19" }), beleg({ id: "w1", date: "2026-06-05" }), beleg({ id: "w2", date: "2026-06-12" })];
    expect(ids(umsatz(-59_00, "2026-06-13"), ...wochen)).toEqual(["w2"]);
    expect(ids(umsatz(-59_00, "2026-06-12"), wochen[0]!, wochen[1]!)).toEqual(["w1"]);
  });
});
