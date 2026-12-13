import { describe, expect, it } from "vitest";
import { FINANZAMTSDATEN_URL } from "../finanzaemter/liste.ts";
import { allgemein, finanzamtsdaten, KOPF } from "../finanzaemter/testdaten.ts";
import { pruefeFinanzaemter, vergleicheFinanzaemter } from "./finanzaemter.ts";
import { antwort, nachgestellt, netzwerkfehler } from "./nachgestellt.ts";

const HINTERLEGT = { stand: "01.09.2026", finanzaemter: { "1010": "Saarlouis", "1020": "Merzig", "1030": "Neunkirchen" } };
const xlsx = (stand: string, ...zeilen: string[][]) => ({
  status: 200,
  bytes: finanzamtsdaten([KOPF, ...zeilen], allgemein(stand)),
  headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
});

describe("Finanzamtsliste", () => {
  it("vergleicht nach Nummer: neu, entfallen, umbenannt", () => {
    expect(
      vergleicheFinanzaemter(
        { "1010": "Saarlouis", "1020": "Merzig", "1030": "Neunkirchen" },
        { "1075": "Homburg", "1030": "Neunkirchen (Saar)", "1010": "Saarlouis" },
      ),
    ).toEqual({
      neu: [["1075", "Homburg"]],
      entfallen: [["1020", "Merzig"]],
      umbenannt: [["1030", "Neunkirchen", "Neunkirchen (Saar)"]],
    });
  });

  it("meldet nichts, wenn nur der Stand ein anderer ist", async () => {
    const holen = nachgestellt({
      [FINANZAMTSDATEN_URL]: xlsx("01.12.2026", ["1010", "Saarlouis", "KEIN_DELTA"], ["1020", "Merzig", "KEIN_DELTA"], ["1030", "Neunkirchen", "KEIN_DELTA"]),
    });
    expect(await pruefeFinanzaemter(HINTERLEGT, holen)).toEqual({ befunde: [], warnungen: [] });
    expect(holen.aufrufe.map((a) => a.url)).toEqual([FINANZAMTSDATEN_URL]);
  });

  it("meldet geänderte Finanzämter mit Stand und Schritten im Skill", async () => {
    const e = await pruefeFinanzaemter(
      HINTERLEGT,
      nachgestellt({
        [FINANZAMTSDATEN_URL]: xlsx(
          "01.12.2026",
          ["1010", "Saarlouis", "KEIN_DELTA"],
          ["1020", "Merzig", "GELOESCHT"],
          ["1030", "Neunkirchen (Saar)", "GEAENDERT"],
          ["1030 (alt)", "Neunkirchen", "GEAENDERT_ALTE_VERSION"],
          ["1075", "Homburg", "NEU"],
        ),
      }),
    );
    expect(e.warnungen).toEqual([]);
    expect(e.befunde.map((b) => [b.schluessel, b.titel])).toEqual([["finanzaemter", "Finanzamtsliste: 3 Finanzämter geändert (Stand 01.12.2026)"]]);
    const text = e.befunde[0]!.text;
    expect(text).toContain(`(Stand 01.12.2026) weicht von \`packages/core/src/finanzaemter.json\` (Stand 01.09.2026) ab: ${FINANZAMTSDATEN_URL}`);
    expect(text).toContain("**Neu:**\n\n- 1075 Homburg\n");
    expect(text).toContain("**Entfallen:**\n\n- 1020 Merzig\n");
    expect(text).toContain("**Umbenannt:**\n\n- 1030 Neunkirchen → Neunkirchen (Saar)\n");
    expect(text).toContain("scripts/finanzaemter/auszug.ts");
    expect(text).toContain("skills/jahreswerte/SKILL.md#finanzamtsliste");
  });

  it("nennt ein einzelnes Finanzamt in der Einzahl und lässt leere Abschnitte weg", async () => {
    const e = await pruefeFinanzaemter(
      HINTERLEGT,
      nachgestellt({
        [FINANZAMTSDATEN_URL]: xlsx(
          "01.09.2026",
          ["1010", "Saarlouis", "KEIN_DELTA"],
          ["1020", "Merzig", "KEIN_DELTA"],
          ["1030", "Neunkirchen", "KEIN_DELTA"],
          ["1075", "Homburg", "NEU"],
        ),
      }),
    );
    expect(e.befunde[0]?.titel).toBe("Finanzamtsliste: 1 Finanzamt geändert (Stand 01.09.2026)");
    expect(e.befunde[0]?.text).not.toContain("Entfallen");
    expect(e.befunde[0]?.text).not.toContain("Umbenannt");
  });

  it("macht aus einer Quelle, die nicht antwortet oder sich nicht lesen lässt, eine Warnung", async () => {
    const pruefe = (a: Parameters<typeof nachgestellt>[0][string]) => pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: a }));
    expect(await pruefe(netzwerkfehler)).toEqual({
      befunde: [],
      warnungen: [`Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht erreichbar (Connection reset by peer)`],
    });
    expect(await pruefe(antwort(404))).toEqual({ befunde: [], warnungen: [`Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht erreichbar (HTTP 404)`] });
    const wartung = await pruefe(antwort(200, "<html>Wartungsarbeiten</html>", { "content-type": "text/html" }));
    expect(wartung.befunde).toEqual([]);
    expect(wartung.warnungen).toEqual([expect.stringMatching(new RegExp(`^Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht lesbar \\(.+\\)$`))]);
    const ohneStand = await pruefe({ status: 200, bytes: finanzamtsdaten([KOPF, ["1010", "Saarlouis", "KEIN_DELTA"]]) });
    expect(ohneStand.warnungen).toEqual([
      `Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht lesbar (Datenstand der Liste nicht gefunden (Blatt „Allg. Information“))`,
    ]);
  });

  it("macht aus einer Liste in anderem Aufbau (eine Spalte davor) eine Warnung, keinen Befund", async () => {
    // Sonst meldete der Befund alle Finanzämter als entfallen, und auszug.ts schriebe nach den Schritten im Befund eine
    // leere finanzaemter.json
    const zeilen = [
      ["Land", ...KOPF],
      ["Saarland", "1010", "Saarlouis", "KEIN_DELTA"],
      ["Saarland", "1020", "Merzig", "KEIN_DELTA"],
      ["Saarland", "1030", "Neunkirchen", "KEIN_DELTA"],
    ];
    const e = await pruefeFinanzaemter(
      HINTERLEGT,
      nachgestellt({ [FINANZAMTSDATEN_URL]: { status: 200, bytes: finanzamtsdaten(zeilen, allgemein("01.12.2026")) } }),
    );
    expect(e.befunde.map((b) => b.titel)).toEqual([]);
    expect(e.warnungen).toEqual([expect.stringMatching(new RegExp(`^Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht lesbar \\(.+\\)$`))]);
  });

  it("macht aus einer Liste mit einer Spalte zwischen Nummer und Name eine Warnung, keinen Befund (Review Runde 2)", async () => {
    // Nummer bleibt vorn, also wird jedes Finanzamt erkannt, aber mit dem Wert der neuen Spalte als Name: Der Befund
    // meldet alle als umbenannt, und auszug.ts schriebe nach den Schritten im Befund diese Namen in finanzaemter.json
    const zeilen = [
      ["Finanzamtsnummer", "Bundesland", "Finanzamtsname", "ÄnderungsInformationen"],
      ["1010", "Saarland", "Saarlouis", "KEIN_DELTA"],
      ["1020", "Saarland", "Merzig", "KEIN_DELTA"],
      ["1030", "Saarland", "Neunkirchen", "KEIN_DELTA"],
    ];
    const e = await pruefeFinanzaemter(
      HINTERLEGT,
      nachgestellt({ [FINANZAMTSDATEN_URL]: { status: 200, bytes: finanzamtsdaten(zeilen, allgemein("01.12.2026")) } }),
    );
    expect(e.befunde.map((b) => b.titel)).toEqual([]);
    expect(e.warnungen).toEqual([expect.stringMatching(new RegExp(`^Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht lesbar \\(.+\\)$`))]);
  });

  it("macht aus einer Liste, in der nur ein Blatt eine Spalte vor der Nummer hat, eine Warnung, keinen Befund (Review Runde 3)", async () => {
    // Sonst meldet der Befund die Finanzämter dieses Blatts als entfallen, und auszug.ts schriebe sie nach den Schritten
    // im Befund aus finanzaemter.json heraus
    const e = await pruefeFinanzaemter(
      HINTERLEGT,
      nachgestellt({
        [FINANZAMTSDATEN_URL]: {
          status: 200,
          bytes: finanzamtsdaten(
            [KOPF, ["1010", "Saarlouis", "KEIN_DELTA"], ["1020", "Merzig", "KEIN_DELTA"]],
            [
              ["Land", ...KOPF],
              ["Saarland", "1030", "Neunkirchen", "KEIN_DELTA"],
            ],
            allgemein("01.12.2026"),
          ),
        },
      }),
    );
    expect(e.befunde.map((b) => b.titel)).toEqual([]);
    expect(e.warnungen).toEqual([expect.stringMatching(new RegExp(`^Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht lesbar \\(.+\\)$`))]);
  });

  it("macht aus einem Blatt ohne Finanzamt eine Warnung, keinen Befund (#2988)", async () => {
    // Sonst meldete der Befund die Finanzämter dieses Blatts als entfallen
    const bytes = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis", "KEIN_DELTA"], ["1020", "Merzig", "KEIN_DELTA"]],
      [["Saarland", "1030", "Neunkirchen", "KEIN_DELTA"]],
      allgemein("01.12.2026"),
    );
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: { status: 200, bytes } }));
    expect(e.befunde.map((b) => b.titel)).toEqual([]);
    expect(e.warnungen).toEqual([
      `Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht lesbar (Keine Finanzämter in xl/worksheets/sheet2.xml gefunden (Finanzamtsnummer in der ersten Spalte))`,
    ]);
  });
});
