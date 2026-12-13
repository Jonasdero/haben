import { describe, expect, it } from "vitest";
import { kuenftigerZahltag, lohnPosten, offenVonNeu, type LohnAnteil, type LohnVorschauEingabe } from "./liquiditaet-lohn.ts";

describe("kuenftigerZahltag", () => {
  it("meint mit einem Lauf am Montag den Montag, nicht das Wochenende davor (TDD-Review #2966)", () => {
    // 09.03.2026 ist ein Montag, der 7. und 8. sind Samstag und Sonntag; der 09.08.2027 ist wieder ein Montag
    expect(kuenftigerZahltag([{ jahr: 2026, monat: 3, zahltag: "2026-03-09" }], 2027, 8, null)).toBe("2027-08-09");
  });

  it("zählt bei einem älteren Lauf mit anderem Abstand die freien Tage nach seinem Zahltag mit (TDD-Review #2966)", () => {
    // März am Freitag, dem 27.03.2026, gezahlt (28. und 29. Wochenende), April am 29.05.2026, dem letzten Werktag im Mai:
    // Beide passen zum 29., nur der April zum Monatsende. Der 29.01.2028 ist ein Samstag
    const laeufe = [
      { jahr: 2026, monat: 4, zahltag: "2026-05-29" },
      { jahr: 2026, monat: 3, zahltag: "2026-03-27" },
    ];
    expect(kuenftigerZahltag(laeufe, 2027, 12, null)).toBe("2028-01-28");
  });

  it("hält den Tag des letzten Laufs und nimmt vor einem Wochenende den Werktag davor", () => {
    const letzter = { jahr: 2026, monat: 10, zahltag: "2026-10-15" };
    // 15.11.2026 ist ein Sonntag
    expect(kuenftigerZahltag([letzter], 2026, 11, "BY")).toBe("2026-11-13");
    expect(kuenftigerZahltag([letzter], 2026, 12, "BY")).toBe("2026-12-15");
  });

  it("bleibt nach einem Zahltag am letzten Werktag am Monatsende, auch im Februar", () => {
    const letzter = { jahr: 2026, monat: 11, zahltag: "2026-11-30" };
    expect(kuenftigerZahltag([letzter], 2026, 12, "BY")).toBe("2026-12-31");
    // 31.01.2027 ist ein Sonntag, 28.02.2027 auch
    expect(kuenftigerZahltag([letzter], 2027, 1, "BY")).toBe("2027-01-29");
    expect(kuenftigerZahltag([letzter], 2027, 2, "BY")).toBe("2027-02-26");
  });

  it("erkennt das Monatsende auch, wenn der letzte Zahltag vor einem Wochenende lag", () => {
    // 28.02.2026 ist ein Samstag: Der Lohn ging am Freitag, dem 27., also am Monatsende
    expect(kuenftigerZahltag([{ jahr: 2026, monat: 2, zahltag: "2026-02-27" }], 2026, 3, "BY")).toBe("2026-03-31");
    // Der 27.11.2026 ist ein Freitag, der 30. ein Montag: ein fester Tag, kein Monatsende; im Dezember fallen der 27. auf
    // einen Sonntag, der 26. und 25. auf Feiertage
    expect(kuenftigerZahltag([{ jahr: 2026, monat: 11, zahltag: "2026-11-27" }], 2026, 12, "BY")).toBe("2026-12-24");
  });

  it("zählt für den festen Tag nur arbeitsfreie Tage im Monat des Laufs", () => {
    // Nach dem 30.04.2027 sind der 1. (Samstag, Feiertag) und 2. Mai arbeitsfrei; sie zählen nicht für den 2. eines Monats
    const laeufe = [
      { jahr: 2027, monat: 4, zahltag: "2027-04-30" },
      { jahr: 2027, monat: 3, zahltag: "2027-03-02" },
    ];
    expect(kuenftigerZahltag(laeufe, 2027, 5, "BY")).toBe("2027-05-31");
  });

  it("folgt der Mehrheit der letzten drei Läufe, auch wenn der letzte abweicht", () => {
    // Lohn am Monatsende, der Dezember vor Weihnachten schon am 18.; der 30.10.2026 ist der letzte Werktag im Oktober,
    // der 31.01.2027 ein Sonntag
    const laeufe = [
      { jahr: 2026, monat: 12, zahltag: "2026-12-18" },
      { jahr: 2026, monat: 11, zahltag: "2026-11-30" },
      { jahr: 2026, monat: 10, zahltag: "2026-10-30" },
    ];
    expect(kuenftigerZahltag(laeufe, 2027, 1, "BY")).toBe("2027-01-29");
  });

  it("nimmt bei drei verschiedenen Tagen den des letzten Laufs", () => {
    const laeufe = [
      { jahr: 2026, monat: 12, zahltag: "2026-12-22" },
      { jahr: 2026, monat: 11, zahltag: "2026-11-25" },
      { jahr: 2026, monat: 10, zahltag: "2026-10-15" },
    ];
    expect(kuenftigerZahltag(laeufe, 2027, 1, "BY")).toBe("2027-01-22");
  });

  it("liest einen Lauf, der über das Monatsende vorgezogen war, als Zahltag im Folgemonat", () => {
    // Lohn zum 1. des Folgemonats (§ 614 Satz 2 BGB): der 01.11.2026 ist ein Sonntag und Allerheiligen, der Oktober ging
    // deshalb am Freitag, dem 30.10.; der 01.12.2026 ist ein Dienstag, der 01.01. Neujahr, der 04.01.2027 ein Montag
    const laeufe = [
      { jahr: 2026, monat: 10, zahltag: "2026-10-30" },
      { jahr: 2026, monat: 9, zahltag: "2026-10-01" },
      { jahr: 2026, monat: 8, zahltag: "2026-09-01" },
    ];
    expect(kuenftigerZahltag(laeufe, 2026, 11, "BY")).toBe("2026-12-01");
    // Nach dem Dezember, der wegen Neujahr am 31.12. ging, bleibt der 1. des Folgemonats
    const nachDezember = [{ jahr: 2026, monat: 12, zahltag: "2026-12-31" }, { jahr: 2026, monat: 11, zahltag: "2026-12-01" }, laeufe[0]!];
    expect(kuenftigerZahltag(nachDezember, 2027, 1, "BY")).toBe("2027-02-01");
  });

  it("liest auch ältere vorgezogene Läufe als Zahltag im Folgemonat", () => {
    // Lohn zum 1.: der 01.02. und der 01.03.2026 sind Sonntage, Januar und Februar gingen am 30.01. und 27.02.; der
    // 01.05.2026 ist ein Feiertag (Freitag)
    const laeufe = [
      { jahr: 2026, monat: 3, zahltag: "2026-04-01" },
      { jahr: 2026, monat: 2, zahltag: "2026-02-27" },
      { jahr: 2026, monat: 1, zahltag: "2026-01-30" },
    ];
    expect(kuenftigerZahltag(laeufe, 2026, 4, "BY")).toBe("2026-04-30");
  });

  it("hält den Abstand zum Folgemonat über den Jahreswechsel", () => {
    const letzter = { jahr: 2026, monat: 10, zahltag: "2026-11-10" };
    expect(kuenftigerZahltag([letzter], 2026, 11, "BY")).toBe("2026-12-10");
    // 10.01.2027 ist ein Sonntag
    expect(kuenftigerZahltag([letzter], 2026, 12, "BY")).toBe("2027-01-08");
  });

  it("weicht einem Feiertag des Bundeslands aus", () => {
    const letzter = { jahr: 2026, monat: 11, zahltag: "2026-11-06" };
    // Heilige Drei Könige: Feiertag in Bayern, nicht in Nordrhein-Westfalen
    expect(kuenftigerZahltag([letzter], 2027, 1, "BY")).toBe("2027-01-05");
    expect(kuenftigerZahltag([letzter], 2027, 1, "NW")).toBe("2027-01-06");
  });
});

describe("offenVonNeu", () => {
  it("rechnet den Saldo den jüngsten Abrechnungen zu", () => {
    expect(offenVonNeu(1000_00, [600_00, 600_00, 600_00])).toEqual({ offen: [600_00, 400_00, 0], rest: 0 });
  });

  it("lässt übrig, was keine Abrechnung deckt", () => {
    expect(offenVonNeu(2000_00, [600_00, 600_00, 600_00])).toEqual({ offen: [600_00, 600_00, 600_00], rest: 200_00 });
  });

  it("lässt bei Überzahlung nichts offen", () => {
    expect(offenVonNeu(-50_00, [600_00, 600_00])).toEqual({ offen: [0, 0], rest: 0 });
  });
});

const anteil = (jahr: number, monat: number, betrag: number, herkunft: LohnAnteil["herkunft"], zahltag?: string): LohnAnteil => ({
  jahr,
  monat,
  betrag,
  herkunft,
  ...(zahltag ? { zahltag } : {}),
  lohnsteuer: 0,
  sozialversicherung: 0,
  einzugsstelle: null,
});

/** Heute Sonntag, 29.11.2026; Oktober und November gebucht, Dezember gerechnet, Januar halb gerechnet, halb fortgeschrieben */
const basis = (anders: Partial<LohnVorschauEingabe> = {}): LohnVorschauEingabe => ({
  heute: "2026-11-29",
  bis: "2027-02-27",
  bundesland: "BY",
  bankdatenAb: "2026-01-05",
  saldo: 1300_00,
  laeufe: [
    { jahr: 2026, monat: 10, zahltag: "2026-10-30" },
    { jahr: 2026, monat: 11, zahltag: "2026-11-30" },
  ],
  anteile: [
    anteil(2026, 10, 500_00, "gebucht", "2026-10-30"),
    anteil(2026, 10, 500_00, "gebucht", "2026-10-30"),
    anteil(2026, 11, 500_00, "gebucht", "2026-11-30"),
    anteil(2026, 11, 500_00, "gebucht", "2026-11-30"),
    anteil(2026, 12, 500_00, "gerechnet"),
    anteil(2026, 12, 500_00, "gerechnet"),
    anteil(2027, 1, 500_00, "gerechnet"),
    anteil(2027, 1, 480_00, "fortgeschrieben"),
  ],
  luecken: [],
  ...anders,
});

const kurz = (r: ReturnType<typeof lohnPosten>) => r.posten.map((p) => [p.datum, p.betrag, p.sicherheit, p.text, p.quelle.id, p.ueberfaellig ?? false]);

describe("lohnPosten", () => {
  it("summiert je Zahltag ohne Namen, mit dem offenen Teil der gebuchten Monate und der schwächsten Sicherheit", () => {
    const r = lohnPosten(basis());
    expect(kurz(r)).toEqual([
      // Saldo 1.300 €: November ganz, vom Oktober 300 €, überfällig erst in imHorizont
      ["2026-10-30", 300_00, "fest", "Löhne Oktober 2026", "2026-10", false],
      ["2026-11-30", 1000_00, "fest", "Löhne November 2026", "2026-11", false],
      ["2026-12-31", 1000_00, "erwartet", "Löhne Dezember 2026", "2026-12", false],
      // Jahreswechsel: 31.01.2027 ist ein Sonntag; gerechnet und fortgeschrieben zusammen sind geschätzt
      ["2027-01-29", 980_00, "geschaetzt", "Löhne Januar 2027", "2027-01", false],
    ]);
    expect(r.posten.every((p) => p.richtung === "aus" && p.quelle.art === "lohn" && p.steuer === undefined)).toBe(true);
    expect(r.hinweise).toEqual([]);
  });

  it("zeigt bei überzahltem Saldo keinen gebuchten Monat, die künftigen bleiben", () => {
    expect(kurz(lohnPosten(basis({ saldo: -100_00 }))).map((p) => p[0])).toEqual(["2026-12-31", "2027-01-29"]);
  });

  it("stellt, was der Saldo über die Abrechnungen hinaus offen hat, als überfällig heute", () => {
    const r = lohnPosten(basis({ saldo: 2500_00 }));
    expect(kurz(r)).toContainEqual(["2026-11-29", 500_00, "fest", "Löhne aus früheren Zeiträumen", "", true]);
    expect(kurz(r)[0]).toEqual(["2026-10-30", 1000_00, "fest", "Löhne Oktober 2026", "2026-10", false]);
  });

  it("zählt vergangene Zahltage und den Rest nur nach dem ersten Bankumsatz", () => {
    expect(kurz(lohnPosten(basis({ saldo: 2500_00, bankdatenAb: null }))).map((p) => p[0])).toEqual(["2026-11-30", "2026-12-31", "2027-01-29"]);
    expect(kurz(lohnPosten(basis({ bankdatenAb: "2026-11-01" }))).map((p) => p[0])).toEqual(["2026-11-30", "2026-12-31", "2027-01-29"]);
  });

  it("lässt ungebuchte Monate mit Zahltag vor heute weg und zeigt einen künftigen Entwurf als erwartet", () => {
    const r = lohnPosten(
      basis({
        saldo: 0,
        anteile: [
          anteil(2026, 10, 500_00, "entwurf", "2026-10-30"),
          anteil(2026, 10, 500_00, "festgeschrieben", "2026-10-30"),
          anteil(2026, 11, 700_00, "entwurf", "2026-11-30"),
        ],
      }),
    );
    expect(kurz(r)).toEqual([["2026-11-30", 700_00, "erwartet", "Löhne November 2026", "2026-11", false]]);
  });

  it("zählt eine festgeschriebene Abrechnung ohne Buchung ganz, unabhängig vom Saldo", () => {
    const r = lohnPosten(basis({ saldo: 0, anteile: [anteil(2026, 11, 650_00, "festgeschrieben", "2026-11-30")] }));
    expect(kurz(r)).toEqual([["2026-11-30", 650_00, "fest", "Löhne November 2026", "2026-11", false]]);
  });

  it("nimmt den Zahltag des Laufs im Monat vor dem Muster und eigene Zahltage der Abrechnungen getrennt", () => {
    const r = lohnPosten(
      basis({
        saldo: 0,
        laeufe: [...basis().laeufe, { jahr: 2026, monat: 12, zahltag: "2026-12-18" }],
        anteile: [
          anteil(2026, 12, 500_00, "gerechnet"),
          anteil(2026, 12, 400_00, "entwurf", "2026-12-18"),
          anteil(2026, 12, 300_00, "festgeschrieben", "2026-12-21"),
        ],
      }),
    );
    expect(kurz(r)).toEqual([
      ["2026-12-18", 900_00, "erwartet", "Löhne Dezember 2026", "2026-12", false],
      ["2026-12-21", 300_00, "fest", "Löhne Dezember 2026", "2026-12", false],
    ]);
  });

  it("nimmt für einen Monat mit Lauf dessen Zahltag, auch wenn ein späterer Lauf ein anderes Muster hat", () => {
    const r = lohnPosten(
      basis({
        saldo: 0,
        laeufe: [
          { jahr: 2026, monat: 12, zahltag: "2026-12-18" },
          { jahr: 2027, monat: 1, zahltag: "2027-01-29" },
        ],
        anteile: [anteil(2026, 12, 500_00, "gerechnet")],
      }),
    );
    expect(kurz(r)).toEqual([["2026-12-18", 500_00, "erwartet", "Löhne Dezember 2026", "2026-12", false]]);
  });

  it("erkennt den festen Tag aus den letzten Läufen, wenn der letzte über ein Wochenende verschoben war", () => {
    const gerechnet = (heute: string, bis: string, laeufe: LohnVorschauEingabe["laeufe"], jahr: number, monat: number) =>
      kurz(lohnPosten(basis({ heute, bis, saldo: 0, laeufe, anteile: [anteil(jahr, monat, 500_00, "gerechnet")] }))).map((p) => p[0]);
    // Lohn zum 28.: Der 28.02.2026 ist ein Samstag, gezahlt am Freitag, dem 27., dem letzten Werktag. Der Januar zeigt, dass
    // es kein Monatsende ist; der 28.04.2026 ist ein Dienstag
    const zum28 = [
      { jahr: 2025, monat: 12, zahltag: "2025-12-24" },
      { jahr: 2026, monat: 1, zahltag: "2026-01-28" },
      { jahr: 2026, monat: 2, zahltag: "2026-02-27" },
    ];
    expect(gerechnet("2026-03-02", "2026-05-31", zum28, 2026, 4)).toEqual(["2026-04-28"]);
    // Lohn zum 15.: Der 15.11.2026 ist ein Sonntag, gezahlt am Freitag, dem 13.; der 15.12.2026 ist ein Dienstag
    const zum15 = [
      { jahr: 2026, monat: 9, zahltag: "2026-09-15" },
      { jahr: 2026, monat: 10, zahltag: "2026-10-15" },
      { jahr: 2026, monat: 11, zahltag: "2026-11-13" },
    ];
    expect(gerechnet("2026-11-29", "2027-02-27", zum15, 2026, 12)).toEqual(["2026-12-15"]);
    // Nur die letzten drei Läufe: Bis August ging der Lohn am 30., seit September am Monatsende (der 30.10.2026 ist der
    // letzte Werktag); der 28.08.2026 ist ein Freitag vor dem 30.
    const gewechselt = [
      { jahr: 2026, monat: 7, zahltag: "2026-07-30" },
      { jahr: 2026, monat: 8, zahltag: "2026-08-28" },
      { jahr: 2026, monat: 9, zahltag: "2026-09-30" },
      { jahr: 2026, monat: 10, zahltag: "2026-10-30" },
      { jahr: 2026, monat: 11, zahltag: "2026-11-30" },
    ];
    expect(gerechnet("2026-11-29", "2027-02-27", gewechselt, 2026, 12)).toEqual(["2026-12-31"]);
  });

  it("verliert den Lohn eines Monats nicht, wenn der letzte Lauf über das Monatsende vorgezogen war", () => {
    // Lohn zum 1. des Folgemonats, der Oktober am 30.10.2026 (der 01.11. ist ein Sonntag): Der November kommt am 01.12.
    const { posten } = lohnPosten({
      ...basis(),
      heute: "2026-11-05",
      bis: "2026-12-31",
      saldo: 0,
      laeufe: [
        { jahr: 2026, monat: 10, zahltag: "2026-10-30" },
        { jahr: 2026, monat: 9, zahltag: "2026-10-01" },
        { jahr: 2026, monat: 8, zahltag: "2026-09-01" },
      ],
      anteile: [anteil(2026, 11, 2000_00, "gerechnet")],
      luecken: [],
    });
    expect(posten.map((p) => [p.datum, p.betrag, p.text])).toEqual([["2026-12-01", 2000_00, "Löhne November 2026"]]);
  });

  it("lässt Zahltage nach dem Horizont weg", () => {
    expect(kurz(lohnPosten(basis({ bis: "2026-12-30" }))).map((p) => p[0])).toEqual(["2026-10-30", "2026-11-30"]);
  });

  it("kennt ohne Lauf keinen Zahltag und zeigt nichts Gerechnetes", () => {
    expect(lohnPosten(basis({ laeufe: [], saldo: 0, anteile: [anteil(2026, 12, 500_00, "gerechnet")] })).posten).toEqual([]);
  });

  it("nennt Teilmonate und Monate ohne Betrag im Horizont, einmal je Monat", () => {
    const r = lohnPosten(
      basis({
        luecken: [
          // Oktober: Zahltag vorbei; März 2027: nach dem Horizont
          { jahr: 2026, monat: 10, grund: "teilmonat" },
          { jahr: 2026, monat: 12, grund: "teilmonat" },
          { jahr: 2026, monat: 12, grund: "teilmonat" },
          { jahr: 2027, monat: 1, grund: "unbekannt" },
          { jahr: 2027, monat: 3, grund: "teilmonat" },
          { jahr: 2026, monat: 12, grund: "sonderzahlung" },
          { jahr: 2027, monat: 3, grund: "sonderzahlung" },
        ],
      }),
    );
    expect(r.hinweise).toEqual([
      "Eintritt oder Austritt im Dezember 2026: Lohn, Lohnsteuer und Beiträge dieses Teilmonats kennt die Vorschau erst mit der Abrechnung.",
      "Für Januar 2027 lässt sich ein Lohn weder aus den Stammdaten rechnen noch aus einer früheren Abrechnung fortschreiben; er fehlt mit Lohnsteuer und Beiträgen.",
      "Im Dezember des Vorjahres gab es eine Sonderzahlung; sie ist mit Lohnsteuer und Beiträgen hier nicht eingerechnet.",
    ]);
  });
});
