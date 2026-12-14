import { describe, expect, it } from "vitest";
import { zahlungsdauerKunde, zahlungsdauerRechnung } from "./zahlungsdauer.ts";

describe("Zahlungsdauer einer Rechnung", () => {
  it("Rechnung vom 01.03., fällig 15.03., bezahlt am 25.03.: 24 Tage, davon 10 über Fälligkeit", () => {
    const d = zahlungsdauerRechnung({ issueDate: "2026-03-01", dueDate: "2026-03-15", zahlungen: [{ datum: "2026-03-25", betrag: 11_900 }] });
    expect(d).toEqual({ tageBisZahlung: 24, tageUeberFaelligkeit: 10, puenktlich: false, bezahltAm: "2026-03-25" });
  });

  it("Teilzahlungen zählen nach Betrag: 3.000 € nach 10 und 1.000 € nach 30 Tagen über Fälligkeit ergeben 15", () => {
    const d = zahlungsdauerRechnung({
      issueDate: "2026-03-01",
      dueDate: "2026-03-15",
      zahlungen: [
        { datum: "2026-03-25", betrag: 300_000 },
        { datum: "2026-04-14", betrag: 100_000 },
      ],
    });
    expect(d?.tageUeberFaelligkeit).toBe(15);
    expect(d?.tageBisZahlung).toBe(29);
    // Der Rest kam erst 30 Tage nach Fälligkeit: nicht pünktlich
    expect(d?.puenktlich).toBe(false);
    expect(d?.bezahltAm).toBe("2026-04-14");
  });

  it("eine Zahlung vor der Fälligkeit (Skonto) ist pünktlich und liegt vor der Fälligkeit", () => {
    const d = zahlungsdauerRechnung({ issueDate: "2026-03-01", dueDate: "2026-03-15", zahlungen: [{ datum: "2026-03-08", betrag: 11_543 }] });
    expect(d).toEqual({ tageBisZahlung: 7, tageUeberFaelligkeit: -7, puenktlich: true, bezahltAm: "2026-03-08" });
  });

  it("am Fälligkeitstag bezahlt ist pünktlich", () => {
    expect(zahlungsdauerRechnung({ issueDate: "2026-03-01", dueDate: "2026-03-15", zahlungen: [{ datum: "2026-03-15", betrag: 100 }] })?.puenktlich).toBe(true);
  });

  it("rundet den gewichteten Mittelwert auf ganze Tage, halbe weg von null (auch negativ)", () => {
    const zwei = (a: string, b: string) =>
      zahlungsdauerRechnung({
        issueDate: "2026-03-01",
        dueDate: "2026-03-15",
        zahlungen: [
          { datum: a, betrag: 100 },
          { datum: b, betrag: 100 },
        ],
      })?.tageUeberFaelligkeit;
    expect(zwei("2026-03-15", "2026-03-16")).toBe(1);
    expect(zwei("2026-03-14", "2026-03-15")).toBe(-1);
  });

  it("ohne Zahlung gibt es keine Dauer", () => {
    expect(zahlungsdauerRechnung({ issueDate: "2026-03-01", dueDate: "2026-03-15", zahlungen: [] })).toBeNull();
  });

  it("Rückzahlungen und Nullbeträge zählen nicht als Zahlung", () => {
    expect(zahlungsdauerRechnung({ issueDate: "2026-03-01", dueDate: "2026-03-15", zahlungen: [{ datum: "2026-03-20", betrag: -500 }] })).toBeNull();
  });

  it("eine Rücklastschrift entfernt den ersten Eingang; erst die erneute Zahlung zählt", () => {
    expect(
      zahlungsdauerRechnung({
        issueDate: "2026-11-02",
        dueDate: "2026-11-16",
        zahlungen: [
          { datum: "2026-11-30", betrag: 29_750 },
          { datum: "2026-11-16", betrag: 29_750 },
          { datum: "2026-11-20", betrag: -29_750 },
        ],
      }),
    ).toEqual({ tageBisZahlung: 28, tageUeberFaelligkeit: 14, puenktlich: false, bezahltAm: "2026-11-30" });
  });

  it("eine Teilrückzahlung mindert die jüngsten Eingänge zuerst, auch über mehrere Eingänge hinweg", () => {
    const basis = { issueDate: "2026-03-01", dueDate: "2026-03-15" };
    const zahlungen = [
      { datum: "2026-03-11", betrag: 300 },
      { datum: "2026-03-21", betrag: 100 },
      { datum: "2026-03-25", betrag: -200 },
      { datum: "2026-03-31", betrag: 200 },
    ];
    // Verbleibend 200 nach zehn und 200 nach 30 Tagen: 20 Tage, sechs über Fälligkeit.
    expect(zahlungsdauerRechnung({ ...basis, zahlungen })).toEqual({ tageBisZahlung: 20, tageUeberFaelligkeit: 6, puenktlich: false, bezahltAm: "2026-03-31" });
    expect(zahlungsdauerRechnung({ ...basis, zahlungen: [zahlungen[0]!, { datum: "2026-03-25", betrag: -300 }] })).toBeNull();
  });
});

describe("Zahlungsdauer eines Kunden", () => {
  const rechnung = (tageUeberFaelligkeit: number, puenktlich = tageUeberFaelligkeit <= 0, tageBisZahlung = 14 + tageUeberFaelligkeit) => ({
    tageBisZahlung,
    tageUeberFaelligkeit,
    puenktlich,
    bezahltAm: "2026-01-01",
  });

  it("Median und Durchschnitt der Tage über Fälligkeit: 5, 12 und 20 ergeben 12 und 12", () => {
    const k = zahlungsdauerKunde([rechnung(5), rechnung(20), rechnung(12)]);
    expect(k).toMatchObject({ anzahl: 3, medianUeberFaelligkeit: 12, durchschnittUeberFaelligkeit: 12, durchschnittBisZahlung: 26 });
  });

  it("der Median ist bei gerader Anzahl das gerundete Mittel der beiden mittleren, nicht der Durchschnitt", () => {
    const k = zahlungsdauerKunde([rechnung(0), rechnung(1), rechnung(2), rechnung(100)]);
    expect(k?.medianUeberFaelligkeit).toBe(2);
    expect(k?.durchschnittUeberFaelligkeit).toBe(26);
  });

  it("Anteil pünktlich in Basispunkten", () => {
    const k = zahlungsdauerKunde([rechnung(0), rechnung(-3), rechnung(9)]);
    expect(k?.puenktlichBp).toBe(6_667);
  });

  it("ohne Rechnungen gibt es nichts zu berichten", () => {
    expect(zahlungsdauerKunde([])).toBeNull();
  });
});
