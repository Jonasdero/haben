/*
 * Angriffstests der Sicherheitsprüfung zu #2976: Die Finanzamtsliste kommt von außen (download.elster.de) und gelangt
 * in die Ausgabe des Workflows (stdout, dort liest der Runner Workflow-Befehle) und in Issues. Angreifer ist, wer die
 * Antwort der Quelle bestimmt.
 */
import { describe, expect, it } from "vitest";
import { zip } from "../../packages/import/src/sevdesk/export/testzip.ts";
import { FINANZAMTSDATEN_URL } from "../finanzaemter/liste.ts";
import { allgemein, finanzamtsdaten, KOPF } from "../finanzaemter/testdaten.ts";
import type { Ergebnis, Holen } from "./abruf.ts";
import { pruefeFinanzaemter } from "./finanzaemter.ts";
import { nachgestellt } from "./nachgestellt.ts";
import { KONTENRAHMEN } from "./datev.ts";
import { papUrl } from "./lohnsteuer.ts";
import { ausgabe, ohneBefehle, pruefeAlles } from "./pruefen.ts";
import { ausSpiegel } from "./spiegel.ts";

const HINTERLEGT = { stand: "01.09.2026", finanzaemter: { "1010": "Saarlouis" } };
const bytes = (text: string) => new TextEncoder().encode(text);
const ok = (xlsx: Uint8Array) => ({ status: 200, bytes: new Uint8Array(xlsx) });

/**
 * Befehle, die der Runner von GitHub kennt (actions/runner, src/Runner.Worker/ActionCommandManager.cs: `stop-commands`
 * und die Erweiterungen mit `Command => …`); Groß- und Kleinschreibung zählt dort nicht.
 */
const RUNNER_BEFEHLE = [
  "stop-commands",
  "set-env",
  "set-output",
  "save-state",
  "add-mask",
  "add-path",
  "add-matcher",
  "remove-matcher",
  "debug",
  "warning",
  "error",
  "notice",
  "group",
  "endgroup",
  "echo",
];

type RunnerBefehl = { name: string; daten: string };

/**
 * Der Befehl, den der Runner in einer Zeile der Ausgabe liest, nach actions/runner, src/Runner.Common/ActionCommand.cs:
 * erst `::befehl …::daten` am Anfang nach Leerraum (`TryParseV2`), sonst `##[befehl …]daten` an beliebiger Stelle der
 * Zeile (`TryParse`). OutputManager.cs gibt jede Zeile mit `##[` oder `::` an diese Prüfung. Nach `stop-commands` zählt
 * das Stopp-Wort als weiterer Befehl.
 */
function runnerBefehl(zeile: string, bekannt: readonly string[]): RunnerBefehl | undefined {
  const name = (info: string) => {
    const befehl = info.split(" ")[0]!.toLowerCase();
    return bekannt.includes(befehl) ? befehl : undefined;
  };
  const z = zeile.trimStart();
  const ende = z.startsWith("::") ? z.indexOf("::", 2) : -1;
  const v2 = ende < 0 ? undefined : name(z.slice(2, ende));
  if (v2) return { name: v2, daten: z.slice(ende + 2) };
  const anfang = zeile.indexOf("##[");
  const schluss = anfang < 0 ? -1 : zeile.indexOf("]", anfang);
  const v1 = schluss < 0 ? undefined : name(zeile.slice(anfang + 3, schluss));
  return v1 ? { name: v1, daten: zeile.slice(schluss + 1) } : undefined;
}

/**
 * Die Befehle, die der Runner ausführt, während er liest, was pruefen.ts im Workflow auf stdout schreibt; nach
 * `stop-commands` nur noch das Stopp-Wort, das wieder einschaltet (ActionCommandManager.cs, `TryProcessCommand`).
 */
function runnerBefehle(e: Ergebnis): string[] {
  return befehleIn(ausgabe(e, true));
}

/** Wie `runnerBefehle`, für beliebige Zeilen, die pruefen.ts im Workflow mit console.log ausgibt */
function befehleIn(eintraege: string[]): string[] {
  const stand: { ausgefuehrt: string[]; stopp?: string } = { ausgefuehrt: [] };
  for (const zeile of eintraege.flatMap((eintrag) => eintrag.split(/\r\n|\r|\n/))) {
    const befehl = runnerBefehl(zeile, stand.stopp ? [...RUNNER_BEFEHLE, stand.stopp] : RUNNER_BEFEHLE);
    if (!befehl) continue;
    if (stand.stopp) {
      if (befehl.name === stand.stopp) stand.stopp = undefined;
    } else if (befehl.name === "stop-commands") stand.stopp = befehl.daten.toLowerCase();
    else stand.ausgefuehrt.push(befehl.name);
  }
  return stand.ausgefuehrt;
}

describe("Finanzamtsliste aus fremder Hand", () => {
  it("schleust über Namen keine Workflow-Befehle in die Ausgabe des Befunds", async () => {
    const xlsx = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis\n::error title=Angriff::eingeschleust", "KEIN_DELTA"], ["1075", "Homburg\r::add-mask::x", "NEU"]],
      allgemein("01.12.2026"),
    );
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(xlsx) }));
    expect(e.befunde).toHaveLength(1);
    expect(runnerBefehle(e)).toEqual([]);
  });

  it("schleust über den Pfad eines Blatts keine Workflow-Befehle in die Ausgabe der Warnung", async () => {
    // workbook.xml.rels nennt ein Blatt, dessen Pfad Zeilenumbrüche mit Workflow-Befehlen enthält und das fehlt
    const xlsx = zip({
      "xl/sharedStrings.xml": bytes("<sst></sst>"),
      "xl/_rels/workbook.xml.rels": bytes(
        '<Relationships><Relationship Id="rId1" Target="worksheets/x\n::error title=Angriff::eingeschleust\n"/></Relationships>',
      ),
    });
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(xlsx) }));
    expect(e.befunde).toEqual([]);
    expect(e.warnungen).toHaveLength(1);
    expect(runnerBefehle(e)).toEqual(["warning"]);
  });

  it("folgt keiner Weiterleitung auf einen anderen Server", async () => {
    // holen verhält sich wie fetch: Ohne redirect: "manual" folgt es der Weiterleitung
    const fremd = "https://angreifer.example/Finanzamtsdaten.xlsx";
    const fremdeListe = finanzamtsdaten([KOPF, ["1010", "Angreifer", "KEIN_DELTA"]], allgemein("01.12.2026"));
    const aufrufe: string[] = [];
    const holen: Holen = async (url, init) => {
      aufrufe.push(url);
      if (url === FINANZAMTSDATEN_URL) {
        const weiter = new Response(null, { status: 302, headers: { location: fremd } });
        return init?.redirect === "manual" ? weiter : holen(fremd, init);
      }
      return new Response(fremdeListe, { status: 200 });
    };
    const e = await pruefeFinanzaemter(HINTERLEGT, holen);
    expect(aufrufe).toEqual([FINANZAMTSDATEN_URL]);
    expect(e.befunde).toEqual([]);
    expect(e.warnungen).toEqual([`Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht erreichbar (HTTP 302)`]);
  });

  it("entpackt keine Zip-Bombe, sondern warnt", async () => {
    // rund 70 KB gepackt, 70 MiB entpackt: über der Grenze von 64 MiB plus dem Zwanzigfachen der Datei
    const bombe = zip({ "xl/sharedStrings.xml": new Uint8Array(70 * 1024 ** 2), "xl/_rels/workbook.xml.rels": bytes("<Relationships/>") });
    expect(bombe.length).toBeLessThan(1024 ** 2);
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(bombe) }));
    expect(e.befunde).toEqual([]);
    expect(e.warnungen).toEqual([expect.stringContaining("entpackt viel größer als gepackt")]);
  });

  it("schleust über Namen keine Workflow-Befehle der Form ##[…] in die Ausgabe des Befunds", async () => {
    const xlsx = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis ##[error title=Angriff]eingeschleust", "KEIN_DELTA"], ["1075", "Homburg ##[add-matcher]/fehlt/matcher.json", "NEU"]],
      allgemein("01.12.2026"),
    );
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(xlsx) }));
    expect(e.befunde).toHaveLength(1);
    expect(e.warnungen).toEqual([]);
    expect(runnerBefehle(e)).toEqual([]);
  });

  it("schleust über den Pfad eines Blatts keinen Befehl der Form ##[…] neben die Warnung", async () => {
    const xlsx = zip({
      "xl/sharedStrings.xml": bytes("<sst></sst>"),
      "xl/_rels/workbook.xml.rels": bytes(
        '<Relationships><Relationship Id="rId1" Target="worksheets/x ##[error title=Angriff]eingeschleust"/></Relationships>',
      ),
    });
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(xlsx) }));
    expect(e.warnungen).toHaveLength(1);
    expect(runnerBefehle(e)).toEqual(["warning"]);
  });
});

describe("Alle Quellen des Laufs aus fremder Hand (Sicherheitsprüfung Runde 3)", () => {
  const ANGRIFF = "##[error title=Angriff]eingeschleust";
  const HEUTE = new Date(Date.UTC(2026, 11, 7, 4));
  const URL_13B = "https://www.gesetze-im-internet.de/ustg_1980/__13b.html";
  const ausserBefehlen = (e: Ergebnis) => runnerBefehle(e).filter((befehl) => befehl !== "warning");

  it("schleust über Finanzamtsliste, DATEV-Shop und PAP keine Workflow-Befehle in die Ausgabe des Laufs", async () => {
    const datev = `<span class="attributes-list__table__row--label">Stand</span><span>Januar 2027 ${ANGRIFF} ##[add-mask]Januar</span>`;
    const pap = (jahr: number) => `<PAP name="Lohnsteuer${jahr}" version="1.0"><!-- Stand: ${jahr} ${ANGRIFF} --></PAP>`;
    const xlsx = finanzamtsdaten(
      [KOPF, ["1010", "Saarlouis ##[stop-commands]boese", "KEIN_DELTA"], ["1075", "Homburg ##[boese]", "NEU"], ["1076", `Neu ${ANGRIFF}`, "NEU"]],
      allgemein("01.12.2026"),
    );
    const holen = nachgestellt({
      [FINANZAMTSDATEN_URL]: ok(xlsx),
      ...Object.fromEntries(KONTENRAHMEN.map((k) => [k.url, { status: 200, text: datev, headers: { "content-type": "text/html;charset=UTF-8" } }])),
      [papUrl(2026)]: { status: 200, text: pap(2026) },
      [papUrl(2027)]: { status: 200, text: pap(2027) },
    });
    const { ergebnis } = await pruefeAlles(HEUTE, [], holen);
    expect(ergebnis.befunde.map((b) => b.schluessel)).toEqual(expect.arrayContaining(["finanzaemter", "datev-skr03", "datev-skr04"]));
    expect(ergebnis.befunde.filter((b) => b.schluessel.startsWith("pap-") && b.text.includes(ANGRIFF))).toHaveLength(2);
    expect(ergebnis.befunde.find((b) => b.schluessel === "datev-skr03")?.titel).toContain(ANGRIFF);
    expect(ausserBefehlen(ergebnis)).toEqual([]);
  });

  it("schleust über einen Fehler im Spiegel keinen Befehl neben die Warnung", async () => {
    const norm = { id: "ustg-13b", norm: "§ 13b UStG", url: URL_13B, zweck: "x", stellen: [], sha256: "0" };
    const stand = JSON.stringify({
      version: 1,
      abgerufen: "2026-12-06T04:00:00Z",
      seiten: { [URL_13B]: { fehler: `x\n::error title=Angriff::eingeschleust ${ANGRIFF}\r##[add-mask]y` } },
    });
    const lesen = (pfad: string) => (pfad === "stand.json" ? bytes(stand) : null);
    const { ergebnis } = await pruefeAlles(HEUTE, [norm], ausSpiegel(lesen, HEUTE, nachgestellt({})));
    expect(ergebnis.warnungen.filter((w) => w.includes(ANGRIFF))).toHaveLength(1);
    expect(ausserBefehlen(ergebnis)).toEqual([]);
  });

  // „Allg. Information“ mit dem Datenstand: Ohne es bräche das Lesen schon am fehlenden Stand ab, vor dem Pfad des Blatts
  const ALLG_BEZIEHUNG = '<Relationship Id="rId9" Target="worksheets/allg.xml"/>';
  const ALLG_BLATT = {
    "xl/worksheets/allg.xml": bytes(
      '<worksheet><sheetData><row r="1"><c><v>Dokumentation erzeugt mit Daten vom 01.12.2026</v></c></row></sheetData></worksheet>',
    ),
  };

  it("schleust über den Pfad eines Blatts mit falscher Kopfzeile keinen Befehl neben die Warnung", async () => {
    const pfad = `worksheets/x\n::error title=Angriff::eingeschleust ${ANGRIFF}`;
    const xlsx = zip({
      "xl/sharedStrings.xml": bytes("<sst><si><t>1010</t></si><si><t>Saarlouis</t></si></sst>"),
      "xl/_rels/workbook.xml.rels": bytes(`<Relationships><Relationship Id="rId1" Target="${pfad}"/>${ALLG_BEZIEHUNG}</Relationships>`),
      ...ALLG_BLATT,
      [`xl/${pfad}`]: bytes('<worksheet><sheetData><row r="1"><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row></sheetData></worksheet>'),
    });
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(xlsx) }));
    expect(e.warnungen).toEqual([expect.stringContaining(`Kopfzeile in xl/${pfad}`)]);
    expect(ausserBefehlen(e)).toEqual([]);
  });

  it("schleust über den Pfad eines Blatts ohne Finanzamt keinen Befehl neben die Warnung (#2988)", async () => {
    const pfad = `worksheets/x\n::error title=Angriff::eingeschleust ${ANGRIFF}`;
    const xlsx = zip({
      "xl/sharedStrings.xml": bytes("<sst></sst>"),
      "xl/_rels/workbook.xml.rels": bytes(`<Relationships><Relationship Id="rId1" Target="${pfad}"/>${ALLG_BEZIEHUNG}</Relationships>`),
      ...ALLG_BLATT,
      [`xl/${pfad}`]: bytes("<worksheet><sheetData></sheetData></worksheet>"),
    });
    const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(xlsx) }));
    expect(e.warnungen).toEqual([expect.stringContaining(`Keine Finanzämter in xl/${pfad}`)]);
    expect(ausserBefehlen(e)).toEqual([]);
  });

  describe("Pfad eines Blatts ohne Finanzamt aus fremder Hand (Sicherheitsprüfung #2992, Runde 1)", () => {
    /** Ein Blatt mit dem Pfad `pfad` und einer Zeile ohne Finanzamt, dazu ein gültiges Blatt und der Datenstand */
    const mitLeeremBlatt = (pfad: string) =>
      zip({
        "xl/sharedStrings.xml": bytes(
          "<sst><si><t>Finanzamtsnummer</t></si><si><t>Finanzamtsname</t></si><si><t>ÄnderungsInformationen</t></si><si><t>1010</t></si><si><t>Saarlouis</t></si><si><t>KEIN_DELTA</t></si><si><t>Dokumentation erzeugt mit Daten vom 01.12.2026</t></si></sst>",
        ),
        "xl/_rels/workbook.xml.rels": bytes(
          `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="${pfad}"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>`,
        ),
        "xl/worksheets/sheet1.xml": bytes(
          '<worksheet><sheetData><row r="1"><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c t="s"><v>2</v></c></row><row r="2"><c t="s"><v>3</v></c><c t="s"><v>4</v></c><c t="s"><v>5</v></c></row></sheetData></worksheet>',
        ),
        [`xl/${pfad}`]: bytes('<worksheet><sheetData><row r="1"><c t="inlineStr"><v>Land</v></c></row></sheetData></worksheet>'),
        "xl/worksheets/sheet3.xml": bytes('<worksheet><sheetData><row r="1"><c t="s"><v>6</v></c></row></sheetData></worksheet>'),
      });

    it.each([
      ["CR", `worksheets/x\r::add-mask::Saarlouis\r::stop-commands::weiter\r::error::eingeschleust`],
      ["CRLF", `worksheets/x\r\n::error title=Angriff::eingeschleust\r\n##[add-matcher]/fehlt/matcher.json`],
    ])("schleust über %s im Pfad keinen Befehl neben die Warnung", async (_, pfad) => {
      const e = await pruefeFinanzaemter(HINTERLEGT, nachgestellt({ [FINANZAMTSDATEN_URL]: ok(mitLeeremBlatt(pfad)) }));
      expect(e.befunde).toEqual([]);
      expect(e.warnungen).toEqual([expect.stringContaining("Keine Finanzämter in xl/worksheets/x")]);
      expect(runnerBefehle(e)).toEqual(["warning"]);
      expect(ausgabe(e, true).filter((z) => z.startsWith("::warning::") && /[\r\n]/.test(z))).toEqual([]);
    });

    it("bringt den Pfad nicht in den Titel oder Text eines Issues", async () => {
      const pfad = `worksheets/x\n${ANGRIFF}`;
      const holen = nachgestellt({ [FINANZAMTSDATEN_URL]: ok(mitLeeremBlatt(pfad)) });
      const { ergebnis } = await pruefeAlles(HEUTE, [], holen);
      expect(ergebnis.befunde.map((b) => b.schluessel)).not.toContain("finanzaemter");
      expect(ergebnis.befunde.filter((b) => `${b.titel}\n${b.text}`.includes("worksheets/x"))).toEqual([]);
      expect(ergebnis.warnungen.filter((w) => w.includes("Keine Finanzämter in xl/worksheets/x"))).toHaveLength(1);
      expect(ausserBefehlen(ergebnis)).toEqual([]);
    });
  });

  it("schleust über einen Titel aus dem DATEV-Shop keinen Befehl in die Liste der Issues", () => {
    // So gibt main() die Liste aus (pruefen.ts, nach issuesAbgleichen); main selbst ist nicht exportiert
    const zeilen = [`DATEV-Kontenrahmen SKR03: neue Ausgabe (Januar 2027 ${ANGRIFF}) [jahreswerte:datev-skr03]: Issue angelegt`];
    expect(befehleIn(ohneBefehle(zeilen, true))).toEqual([]);
    expect(befehleIn(zeilen)).toEqual(["error"]);
  });
});
