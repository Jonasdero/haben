import { describe, expect, it } from "vitest";
import {
  artZuCode,
  codeZuArt,
  ERSTES_JAHR,
  jahreAufzaehlung,
  jahrSchritt,
  jahrText,
  KALENDERJAHR,
  laufendesJahr,
  stichtagText,
  LETZTES_JAHR,
  nachbarZeitraum,
  naheJahre,
  zeitraumSchritt,
  zeitraumText,
} from "./jahre.ts";

describe("naheJahre", () => {
  it("nennt das laufende Jahr und die zwei davor, neuestes zuerst", () => {
    expect(naheJahre(2026, 2026)).toEqual([2026, 2025, 2024]);
  });

  it("nimmt ein gezeigtes Jahr außerhalb dazu, auch ein künftiges", () => {
    expect(naheJahre(2019, 2026)).toEqual([2026, 2025, 2024, 2019]);
    expect(naheJahre(2027, 2026)).toEqual([2027, 2026, 2025, 2024]);
  });
});

describe("nachbarZeitraum", () => {
  it("blättert Monate über den Jahreswechsel", () => {
    expect(nachbarZeitraum({ jahr: 2026, code: 1 }, -1)).toEqual({ jahr: 2025, code: 12 });
    expect(nachbarZeitraum({ jahr: 2025, code: 12 }, 1)).toEqual({ jahr: 2026, code: 1 });
    expect(nachbarZeitraum({ jahr: 2026, code: 6 }, 1)).toEqual({ jahr: 2026, code: 7 });
  });

  it("blättert Quartale über den Jahreswechsel und Kalenderjahre um ein Jahr", () => {
    expect(nachbarZeitraum({ jahr: 2026, code: 41 }, -1)).toEqual({ jahr: 2025, code: 44 });
    expect(nachbarZeitraum({ jahr: 2026, code: 44 }, 1)).toEqual({ jahr: 2027, code: 41 });
    expect(nachbarZeitraum({ jahr: 2026, code: 42 }, -1)).toEqual({ jahr: 2026, code: 41 });
    expect(nachbarZeitraum({ jahr: 2026, code: KALENDERJAHR }, -1)).toEqual({ jahr: 2025, code: KALENDERJAHR });
  });

  it("endet an den gültigen Jahren", () => {
    expect(nachbarZeitraum({ jahr: ERSTES_JAHR, code: 1 }, -1)).toBeNull();
    expect(nachbarZeitraum({ jahr: ERSTES_JAHR, code: 41 }, -1)).toBeNull();
    expect(nachbarZeitraum({ jahr: LETZTES_JAHR, code: KALENDERJAHR }, 1)).toBeNull();
    expect(nachbarZeitraum({ jahr: LETZTES_JAHR, code: 11 }, 1)).toEqual({ jahr: LETZTES_JAHR, code: 12 });
  });
});

describe("zeitraumSchritt", () => {
  it("nennt Art und Ziel des Pfeils", () => {
    expect(zeitraumSchritt({ jahr: 2026, code: 1 }, -1)?.label).toBe("Vormonat Dezember 2025");
    expect(zeitraumSchritt({ jahr: 2026, code: 44 }, 1)?.label).toBe("Folgequartal 1. Quartal 2027");
    expect(zeitraumSchritt({ jahr: 2026, code: KALENDERJAHR }, -1)?.label).toBe("Vorjahr 2025");
    expect(zeitraumSchritt({ jahr: LETZTES_JAHR, code: 12 }, 1)).toBeNull();
  });
});

describe("artZuCode und codeZuArt", () => {
  it("übersetzen den Zeitraum der Saldenliste hin und zurück", () => {
    for (const art of ["jahr", "q1", "q4", "m1", "m12"]) expect(codeZuArt(artZuCode(art))).toBe(art);
    expect(artZuCode("q3")).toBe(43);
    expect(artZuCode("m9")).toBe(9);
    expect(artZuCode("jahr")).toBe(KALENDERJAHR);
  });
});

describe("jahrSchritt", () => {
  it("nennt Vor- und Folgejahr, an den Grenzen nichts", () => {
    expect(jahrSchritt(2026, -1)).toEqual({ jahr: 2025, label: "Vorjahr 2025" });
    expect(jahrSchritt(2026, 1)).toEqual({ jahr: 2027, label: "Folgejahr 2027" });
    expect(jahrSchritt(ERSTES_JAHR, -1)).toBeNull();
    expect(jahrSchritt(LETZTES_JAHR, 1)).toBeNull();
  });
});

describe("jahreAufzaehlung", () => {
  it("fasst drei und mehr aufeinanderfolgende Jahre zu einem Bereich zusammen", () => {
    expect(jahreAufzaehlung([2015, 2012, 2013, 2014, 2018, 2020, 2021])).toBe("2012 bis 2015, 2018, 2020, 2021");
    expect(jahreAufzaehlung([2026])).toBe("2026");
  });
});

describe("Wirtschaftsjahr ab Oktober (#2881)", () => {
  it("Jahr 2026 heißt 2025/26 und läuft seit dem 01.10.2025", () => {
    expect(jahrText(2026, 10)).toBe("2025/26");
    expect(jahrText(2026)).toBe("2026");
    expect(laufendesJahr(10, "2025-09-30")).toBe(2025);
    expect(laufendesJahr(10, "2025-10-01")).toBe(2026);
    expect(laufendesJahr(1, "2025-10-01")).toBe(2025);
    expect(stichtagText(2026, 10)).toBe("30.09.2026");
    expect(stichtagText(2026)).toBe("31.12.2026");
  });

  it("blättert Monate über den Beginn des Wirtschaftsjahres und den Kalenderjahreswechsel darin", () => {
    expect(nachbarZeitraum({ jahr: 2026, code: 9 }, 1, 10)).toEqual({ jahr: 2027, code: 10 });
    expect(nachbarZeitraum({ jahr: 2026, code: 10 }, -1, 10)).toEqual({ jahr: 2025, code: 9 });
    expect(nachbarZeitraum({ jahr: 2026, code: 12 }, 1, 10)).toEqual({ jahr: 2026, code: 1 });
    expect(nachbarZeitraum({ jahr: 2026, code: 1 }, -1, 10)).toEqual({ jahr: 2026, code: 12 });
    expect(nachbarZeitraum({ jahr: 2026, code: 44 }, 1, 10)).toEqual({ jahr: 2027, code: 41 });
    expect(nachbarZeitraum({ jahr: 2026, code: 41 }, -1, 10)).toEqual({ jahr: 2025, code: 44 });
    // Beginn Dezember: 2026 läuft vom 01.12.2025 bis 30.11.2026
    expect(nachbarZeitraum({ jahr: 2026, code: 11 }, 1, 12)).toEqual({ jahr: 2027, code: 12 });
    expect(nachbarZeitraum({ jahr: 2026, code: 12 }, -1, 12)).toEqual({ jahr: 2025, code: 11 });
    expect(nachbarZeitraum({ jahr: 2026, code: 12 }, 1, 12)).toEqual({ jahr: 2026, code: 1 });
    // Beginn Februar: 2026 läuft vom 01.02.2026 bis 31.01.2027
    expect(nachbarZeitraum({ jahr: 2026, code: 1 }, 1, 2)).toEqual({ jahr: 2027, code: 2 });
    expect(nachbarZeitraum({ jahr: 2026, code: 2 }, -1, 2)).toEqual({ jahr: 2025, code: 1 });
    expect(nachbarZeitraum({ jahr: 2026, code: 1 }, -1, 2)).toEqual({ jahr: 2026, code: 12 });
  });

  it("nennt Monate mit ihrem Kalenderjahr, Quartale und Jahre mit dem Wirtschaftsjahr", () => {
    expect(zeitraumText({ jahr: 2026, code: 10 }, 10)).toBe("Oktober 2025");
    expect(zeitraumText({ jahr: 2026, code: 9 }, 10)).toBe("September 2026");
    expect(zeitraumText({ jahr: 2026, code: 41 }, 10)).toBe("1. Quartal 2025/26");
    expect(zeitraumText({ jahr: 2026, code: KALENDERJAHR }, 10)).toBe("2025/26");
    expect(zeitraumSchritt({ jahr: 2026, code: 9 }, 1, 10)?.label).toBe("Folgemonat Oktober 2026");
    expect(jahrSchritt(2026, -1, 10)).toEqual({ jahr: 2025, label: "Vorjahr 2024/25" });
  });
});
