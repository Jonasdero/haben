import { describe, expect, it } from "vitest";
import { type Bundesland, erkenneSteuernummer, finanzamtsnummer, formatiereSteuernummer, SteuernummerError, toElsterSteuernummer } from "./steuernummer.ts";

/** ELSTER, „Prüfung der Steuer- und Steueridentifikationsnummer“, Tabelle 4-1: Bescheid- und ELSTER-Format je Land */
const AMTLICH: [Bundesland, string, string][] = [
  ["BW", "66815/08156", "2866081508156"],
  ["BY", "198/815/08152", "9198081508152"],
  ["BY", "296/815/08153", "9296081508153"],
  ["BE", "97/815/08154", "1197081508154"],
  ["BB", "098/815/08157", "3098081508157"],
  ["HB", "97 123 01233", "2497012301233"],
  ["HH", "93/815/08150", "2293081508150"],
  ["HE", "053 815 08158", "2653081508158"],
  ["MV", "098/815/08157", "4098081508157"],
  ["NI", "88/815/08158", "2388081508158"],
  ["NW", "400/8150/8159", "5400081508159"],
  ["RP", "99/815/08152", "2799081508152"],
  ["SL", "096/815/08187", "1096081508187"],
  ["SN", "248/815/08156", "3248081508156"],
  ["ST", "198/815/08152", "3198081508152"],
  ["SH", "38/815/08154", "2138081508154"],
  ["TH", "198/815/08152", "4198081508152"],
];

describe("erkenneSteuernummer", () => {
  it.each(AMTLICH)("%s %s: beide Formate und Prüfziffer", (land, bescheid, elster) => {
    expect(erkenneSteuernummer(bescheid, land)).toMatchObject({ land, elster, bescheid });
    expect(erkenneSteuernummer(elster, land)).toMatchObject({ land, elster, bescheid });
  });

  it.each(AMTLICH)("%s %s: eine andere letzte Ziffer ist eine falsche Prüfziffer", (land, bescheid) => {
    const falsch = `${bescheid.slice(0, -1)}${(Number(bescheid.at(-1)) + 1) % 10}`;
    expect(erkenneSteuernummer(falsch, land).fehler).toMatch(/Prüfziffer/);
  });

  it("nennt das Finanzamt im Wortlaut der ELSTER-Liste", () => {
    expect(erkenneSteuernummer("60/145/12347", "HB")).toMatchObject({ finanzamt: "Finanzamt Bremen", bescheid: "60 145 12347" });
    expect(erkenneSteuernummer("201/123/12340", "BY")).toMatchObject({ finanzamt: "Finanzamt Amberg" });
  });

  it("meldet ein Finanzamt, das es im Land nicht gibt", () => {
    expect(erkenneSteuernummer("150/815/08152", "BY").fehler).toMatch(/Finanzamt 9150/);
  });

  it("Berlin rechnet je Finanzamt und Bezirk nach Verfahren A oder B", () => {
    // Charlottenburg (1113): Bezirk 100 nach Berlin-A, Bezirk 300 nach Berlin-B
    expect(erkenneSteuernummer("13/100/08153", "BE").fehler).toBeUndefined();
    expect(erkenneSteuernummer("13/100/08156", "BE").fehler).toMatch(/Prüfziffer/);
    expect(erkenneSteuernummer("13/300/08151", "BE").fehler).toBeUndefined();
    expect(erkenneSteuernummer("13/300/08150", "BE").fehler).toMatch(/Prüfziffer/);
  });

  it("Bezirke unter 100 gibt es in Bayern nicht", () => {
    expect(erkenneSteuernummer("198/099/08150", "BY").fehler).toMatch(/vergibt kein Finanzamt/);
  });

  it("findet das Land ohne Auswahl und wechselt es bei einer ELSTER-Nummer eines anderen Landes", () => {
    expect(erkenneSteuernummer("400/8150/8159", null)).toMatchObject({ land: "NW", eindeutig: true });
    expect(erkenneSteuernummer("2653081508158", "BY")).toMatchObject({ land: "HE", bescheid: "053 815 08158", eindeutig: true });
  });

  it("fragt nach dem Land, wenn die Nummer in mehreren gilt, und nimmt sonst das gewählte", () => {
    expect(erkenneSteuernummer("198/815/08152", null).fehler).toBe("Passt zu Finanzämtern in Bayern, Sachsen-Anhalt, Thüringen: Bitte das Bundesland wählen.");
    expect(erkenneSteuernummer("198/815/08152", "TH")).toMatchObject({ land: "TH", eindeutig: false });
  });

  it("wechselt ein gewähltes Land im Bescheid-Format nicht, sondern nennt den Treffer im anderen Land", () => {
    // Berlin mit falscher Prüfziffer gilt zufällig in Niedersachsen (2313)
    expect(erkenneSteuernummer("13/100/08156", "BE").fehler).toMatch(
      /Prüfziffer.*Finanzamt Braunschweig-Helmstedt in Niedersachsen; ist das Bundesland richtig\?/,
    );
    // Die ersten zehn Ziffern einer bayerischen Nummer beim Tippen
    expect(erkenneSteuernummer("1988150815", "BY").fehler).toMatch(/Bayern hat 11 Ziffern/);
  });

  it("ergänzt die führende 0 in Hessen", () => {
    expect(erkenneSteuernummer("53 815 08158", "HE")).toMatchObject({ elster: "2653081508158", bescheid: "053 815 08158" });
  });

  it("nimmt in Hessen vorn nur die 0 an, keine andere Ziffer (0FF BBB UUUUP)", () => {
    expect(erkenneSteuernummer("153 815 08158", "HE").fehler).toBeDefined();
    expect(erkenneSteuernummer("953 815 08158", "HE").fehler).toBeDefined();
  });
});

describe("formatiereSteuernummer", () => {
  it("setzt die Trennzeichen des Landes beim Tippen", () => {
    expect(formatiereSteuernummer("1988150", "BY")).toBe("198/815/0");
    expect(formatiereSteuernummer("40081508", "NW")).toBe("400/8150/8");
    expect(formatiereSteuernummer("97123", "HB")).toBe("97 123");
    expect(formatiereSteuernummer("668150", "BW")).toBe("66815/0");
  });

  it("schreibt eine ELSTER-Nummer wie auf dem Bescheid und lässt ohne Land die Eingabe stehen", () => {
    expect(formatiereSteuernummer("9198081508152", null)).toBe("198/815/08152");
    expect(formatiereSteuernummer("1988150", null)).toBe("1988150");
  });
});

describe("toElsterSteuernummer", () => {
  it.each([
    ["BY", "198/113/10010", "9198011310010"],
    ["BW", "93815/08152", "2893081508152"],
    ["BE", "21/815/08150", "1121081508150"],
    ["HE", "013 815 08153", "2613081508153"],
    ["NW", "133/8150/8159", "5133081508159"],
    ["SN", "201/123/12340", "3201012312340"],
    ["TH", "151/815/08156", "4151081508156"],
    ["HH", "02/815/08156", "2202081508156"],
  ] as const)("%s %s", (land, input, expected) => {
    expect(toElsterSteuernummer(input, land)).toBe(expected);
  });

  it("lässt das ELSTER-Format unverändert", () => {
    expect(toElsterSteuernummer("9198011310010", "BY")).toBe("9198011310010");
    expect(toElsterSteuernummer("2613081508153", "HE")).toBe("2613081508153");
  });

  it("prüft 13-stellige Eingaben auf Länderpräfix und die 0 an fünfter Stelle", () => {
    expect(() => toElsterSteuernummer("9198011310010", "NW")).toThrow(SteuernummerError);
    expect(() => toElsterSteuernummer("9198111310010", "BY")).toThrow(SteuernummerError);
    expect(() => toElsterSteuernummer("2013081508153", "HE")).toThrow(SteuernummerError);
  });

  it("lässt in Hessen keine andere erste Ziffer als 0 still weg (0FF BBB UUUUP)", () => {
    expect(() => toElsterSteuernummer("153 815 08158", "HE")).toThrow(SteuernummerError);
    expect(() => toElsterSteuernummer("953 815 08158", "HE")).toThrow(SteuernummerError);
    expect(toElsterSteuernummer("053 815 08158", "HE")).toBe("2653081508158");
    expect(toElsterSteuernummer("53 815 08158", "HE")).toBe("2653081508158");
  });

  it("verlangt in Bayern die Finanzamtsnummer, die Bescheide zunehmend weglassen", () => {
    expect(erkenneSteuernummer("815/08152", "BY")).toEqual({ fehler: expect.stringMatching(/dreistellige Nummer des Finanzamts davor/) });
  });

  it("meldet falsche Länge", () => {
    expect(() => toElsterSteuernummer("12/345", "BY")).toThrow(SteuernummerError);
  });

  it("Finanzamtsnummer", () => {
    expect(finanzamtsnummer("9198011310010")).toBe("9198");
  });
});
