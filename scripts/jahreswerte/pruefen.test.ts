import { describe, expect, it } from "vitest";
import finanzamtsliste from "../../packages/core/src/finanzaemter.json" with { type: "json" };
import { LOHNSTEUER_JAHRE } from "../../packages/core/src/lohnsteuer/index.ts";
import { SOZIALVERSICHERUNG_JAHRE } from "../../packages/core/src/sozialversicherung/index.ts";
import { FINANZAMTSDATEN_URL } from "../finanzaemter/liste.ts";
import { allgemein, finanzamtsdaten, KOPF } from "../finanzaemter/testdaten.ts";
import { nachgestellt, netzwerkfehler } from "./nachgestellt.ts";
import { ausgabe, pruefeAlles } from "./pruefen.ts";

// Dezember des letzten Jahres mit Werten in Haben: Das nächste fehlt in beiden Listen, gleich welches Jahr dazukommt
const jahr = Math.max(...LOHNSTEUER_JAHRE, ...SOZIALVERSICHERUNG_JAHRE);
const dezember = new Date(Date.UTC(jahr, 11, 1, 8));

describe("pruefeAlles", () => {
  it("meldet im Dezember fehlende Werte des nächsten Jahres, auch wenn keine Quelle etwas veröffentlicht hat", async () => {
    const { ergebnis } = await pruefeAlles(dezember, [], nachgestellt({}));
    const schluessel = ergebnis.befunde.map((b) => b.schluessel);
    expect(schluessel).toContain(`pap-${jahr + 1}-fehlt`);
    expect(schluessel).toContain(`sv-${jahr + 1}-fehlt`);
  });

  it("prüft die Finanzamtsliste gegen finanzaemter.json im Repo", async () => {
    const [entfallen, ...uebrige] = Object.entries(finanzamtsliste.finanzaemter);
    const xlsx = finanzamtsdaten([KOPF, ...uebrige.map(([nummer, name]) => [nummer, name, "KEIN_DELTA"])], allgemein(finanzamtsliste.stand));
    const { ergebnis } = await pruefeAlles(dezember, [], nachgestellt({ [FINANZAMTSDATEN_URL]: { status: 200, bytes: xlsx } }));
    const befund = ergebnis.befunde.find((b) => b.schluessel === "finanzaemter");
    expect(befund?.titel).toBe(`Finanzamtsliste: 1 Finanzamt geändert (Stand ${finanzamtsliste.stand})`);
    expect(befund?.text).toContain(`**Entfallen:**\n\n- ${entfallen![0]} ${entfallen![1]}\n`);
  });

  it("prüft die übrigen Quellen weiter, wenn die Finanzamtsliste nicht erreichbar ist", async () => {
    const { ergebnis } = await pruefeAlles(dezember, [], nachgestellt({ [FINANZAMTSDATEN_URL]: netzwerkfehler }));
    expect(ergebnis.warnungen).toContain(`Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht erreichbar (Connection reset by peer)`);
    expect(ergebnis.befunde.map((b) => b.schluessel)).toEqual(expect.arrayContaining([`pap-${jahr + 1}-fehlt`, `sv-${jahr + 1}-fehlt`]));
  });
});

describe("ausgabe", () => {
  it("maskiert Warnungen im Workflow wie @actions/core, damit eine neue Zeile keinen Befehl beginnt", () => {
    const e = { befunde: [], warnungen: ["50 % von\r\n::error::x"] };
    expect(ausgabe(e, true)[0]).toBe("::warning::50 %25 von%0D%0A::error::x");
    expect(ausgabe(e, false)[0]).toBe("Warnung: 50 % von\r\n::error::x");
  });

  it("schaltet die Befehle im Workflow für die Befunde ab, mit einem neuen Wort je Aufruf", () => {
    const e = { befunde: [{ schluessel: "x", titel: "Titel", text: "Name ##[error]x" }], warnungen: ["kurz weg"] };
    const zeilen = ausgabe(e, true);
    const wort = /^::stop-commands::([0-9a-f-]{36})$/.exec(zeilen[1]!)?.[1];
    expect(zeilen[0]).toBe("::warning::kurz weg");
    expect(wort).toBeDefined();
    expect(zeilen.at(-1)).toBe(`::${wort}::`);
    expect(ausgabe(e, true)[1]).not.toBe(zeilen[1]);
    expect(ausgabe(e, false).join("\n")).not.toContain("::");
  });
});
