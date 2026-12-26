import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ABZUG_AUS,
  AMAZON_PORT,
  DURCHLAEUFE,
  MIT_DATEN,
  MIT_DATEN_DATEIEN,
  mitAbhaengigkeiten,
  NACHTLAUF_TEILE,
  portFuer,
  projekteAusAufruf,
  STORES_PORT,
} from "../../e2e/durchlaeufe.ts";
import * as durchlaeufe from "../../e2e/durchlaeufe.ts";
import {
  BUDGET_TEIL,
  FAMILIEN,
  gruppiere,
  type Laufzeiten,
  ladeLaufzeiten,
  phasendauer,
  projekteFuerTeil,
  SERVERSTART,
  schaetzeTeil,
  straenge,
  untergrenze,
  zuschneiden,
} from "../../e2e/zuschnitt.ts";

const ci = readFileSync(new URL("../../../../.github/workflows/ci.yml", import.meta.url), "utf8");
/** Die Teile der Matrix von e2e-teil in ci.yml */
const matrixTeile = () => {
  const job = ci.slice(ci.indexOf("\n  e2e-teil:"));
  return (job.match(/^\s+teil: \[(.*)\]$/m)?.[1] ?? "").split(",").map((teil) => Number(teil.trim()));
};
const anzahl = matrixTeile().length;
const laufzeiten = ladeLaufzeiten();
const { teile, gruppen } = zuschneiden(anzahl, laufzeiten);

// Verteilung der Ende-zu-Ende-Tests auf die Teile der CI nach gemessener Dauer (e2e/zuschnitt.ts)
describe("E2E-Teile", () => {
  it("trennt Abschlussserver, Amazonserver und nachgebauten Amazon-Dienst", () => {
    const ports = [portFuer("abschlusskontrollen"), portFuer("amazon-abruf"), AMAZON_PORT];
    expect(new Set(ports).size).toBe(ports.length);
  });

  it("gibt jedem Durchlauf und jedem eigenen Server einen eigenen Port", () => {
    // langsame-anfrage und beenden lagen auf den Ports von moco-import und gbr; im selben Teil fragten sie den falschen Server
    const eigene = Object.entries(durchlaeufe).flatMap(([name, port]) => (name.endsWith("_PORT") && typeof port === "number" ? [port - durchlaeufe.PORT] : []));
    const abstaende = [...Object.values(DURCHLAEUFE), ...eigene];
    expect(abstaende.filter((abstand, i) => abstaende.indexOf(abstand) !== i)).toEqual([]);
    expect(eigene).toEqual(expect.arrayContaining([durchlaeufe.LANGSAME_ANFRAGE_PORT - durchlaeufe.PORT, durchlaeufe.BEENDEN_PORT - durchlaeufe.PORT]));
  });

  it("belegt über E2E_PORT nicht mehr Ports, als Skill checks parallelen Agenten zuteilt", () => {
    // Agenten nehmen 4100, 4300, … und verlassen sich auf die Zahl im Skill. Abstand 116 bis 123 träfe ab dem Standard 3100
    // die festen Ports der SSO-Specs (3216 bis 3223, playwright.sso-only.config.ts), ab 200 den nächsten Agenten
    const skill = readFileSync(new URL("../../../../.agents/skills/checks/SKILL.md", import.meta.url), "utf8");
    const bis = Number(skill.match(/`E2E_PORT` belegt bis zu (\d+) Ports darüber/)?.[1]);
    const nachgebaut = Object.entries(durchlaeufe).flatMap(([name, port]) =>
      name.endsWith("_PORT") && typeof port === "number" ? [port - durchlaeufe.PORT] : [],
    );
    expect(nachgebaut.length).toBeGreaterThan(0);
    const belegt = [...Object.values(DURCHLAEUFE), ...nachgebaut];
    expect(Math.max(...belegt)).toBe(bis);
    expect(bis).toBeLessThan(200);
    expect(belegt.filter((abstand) => abstand >= 116 && abstand <= 123)).toEqual([]);
  });

  it("nimmt jeden Durchlauf und „ohne-daten“ in einen Teil, jede Gruppe von „mit-daten“ in genau einen mit „grundbestand“", () => {
    const zugeordnet = new Set(teile.flat());
    for (const projekt of [...Object.keys(DURCHLAEUFE), "ohne-daten"]) expect(zugeordnet, projekt).toContain(projekt);
    for (const gruppe of MIT_DATEN) {
      const mit = teile.filter((teil) => teil.includes(gruppe));
      expect(mit, gruppe).toHaveLength(1);
      expect(mit[0], gruppe).toContain("grundbestand");
      expect(mit[0]!.filter((projekt) => (MIT_DATEN as readonly string[]).includes(projekt))).toEqual([gruppe]);
    }
    expect(teile.flat().filter((projekt) => projekt === "grundbestand")).toHaveLength(MIT_DATEN.length);
    expect(zugeordnet).not.toContain("handy-webkit");
  });

  it("legt „ohne-daten“ nie zu „grundbestand“, das auf dem gemeinsamen Hauptserver das Konto anlegt", () => {
    for (const teil of teile) if (teil.includes("ohne-daten")) expect(teil).not.toContain("grundbestand");
  });

  it("legt Abschnitte von rechnungen und belege-steuern nur zu denen ihrer Familie, die von gmbh und ablauf zu Durchläufen ohne Abschnitte", () => {
    // Familie: der Durchlauf, aus dessen Abzug ein Abschnitt beginnt; gmbh und ablauf zählen zu den übrigen Durchläufen
    const familie = (projekt: string) => {
      const quelle = ABZUG_AUS[projekt as keyof typeof ABZUG_AUS] ?? projekt;
      return quelle === "rechnungen" || quelle === "belege-steuern" ? quelle : "";
    };
    for (const teil of teile)
      if (teil.some((projekt) => familie(projekt) !== "")) expect(new Set(teil.map(familie)), teil.join(", ")).toHaveProperty("size", 1);
  });

  it("lässt gmbh und ablauf nur einmal laufen, im Teil mit ihren Abschnitten, bei jeder Zahl der Teile und anderen Messungen", () => {
    // Ihre Abschnitte laufen bei den übrigen Durchläufen; die Einrichtung liefe sonst ein zweites Mal in einem anderen Teil.
    // Lange Abschnitte verteilte der Zuschnitt sonst auf mehrere Teile.
    const lang = { arbeit: 100, spanne: 100 };
    const gestreckt = { ...laufzeiten, projekte: { ...laufzeiten.projekte, "ablauf-kette": lang, "ablauf-umzug": lang, "gmbh-lohn": lang } };
    const faelle = [
      { n: anzahl, teile },
      ...[9, 12, 14].map((n) => ({ n, teile: zuschneiden(n, laufzeiten).teile })),
      { n: anzahl, teile: zuschneiden(anzahl, gestreckt).teile },
    ];
    for (const fall of faelle)
      for (const quelle of ["gmbh", "ablauf"] as const) {
        const mit = fall.teile.filter((teil) => teil.includes(quelle));
        expect(mit, `${quelle}, ${fall.n} Teile`).toHaveLength(1);
        for (const [abschnitt, von] of Object.entries(ABZUG_AUS)) if (von === quelle) expect(mit[0], abschnitt).toContain(abschnitt);
      }
  }, 30_000);

  it("legt jeden Abschnitt in einen Teil mit dem Durchlauf, aus dessen Abzug er beginnt", () => {
    for (const teil of teile)
      for (const projekt of teil) {
        const quelle = ABZUG_AUS[projekt as keyof typeof ABZUG_AUS];
        if (quelle) expect(teil, projekt).toContain(quelle);
      }
  });

  it("bleibt in jedem Teil unter dem Budget oder der längsten Einheit allein, sonst braucht ci.yml einen Teil mehr", () => {
    // Geschätzt aus e2e/laufzeiten.json; 5 % Spielraum für die Verteilung
    const grenze = Math.max(BUDGET_TEIL, untergrenze(laufzeiten, gruppen)) * 1.05;
    for (const [index, teil] of teile.entries())
      expect(schaetzeTeil(laufzeiten, gruppen, teil), `Teil ${index + 1}: ${teil.join(", ")}`).toBeLessThanOrEqual(grenze);
  });

  it("verteilt die Dateien von „mit-daten“ ohne Lücke auf die Gruppen, Barrierefreiheit und Bilder der Doku in „mit-daten“", () => {
    expect(Object.values(gruppen).flat().sort()).toEqual([...MIT_DATEN_DATEIEN].sort());
    expect(gruppen["mit-daten"]).toEqual(expect.arrayContaining(["barrierefreiheit.spec.ts", "csp.spec.ts", "zz-doku-screenshots.spec.ts"]));
    for (const datei of MIT_DATEN_DATEIEN) expect(() => readFileSync(new URL(`../../e2e/${datei}`, import.meta.url)), datei).not.toThrow();
  });

  it("deckt sich mit den Jobs in ci.yml und ci-voll.yml", () => {
    // Die Teile 1 bis n, alle in einer Matrix, ohne Job, auf den andere warten (#1742)
    expect(matrixTeile()).toEqual(Array.from({ length: anzahl }, (_, index) => index + 1));
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Ausdruck von GitHub Actions, kein Template
    expect(ci).toContain("E2E_TEIL: ${{ matrix.teil }}/${{ strategy.job-total }}");
    // Auf die Teile wartet nur der Sammel-Check „e2e“
    expect(ci.match(/needs: \[[^\]]*\be2e-teil\b/g)).toHaveLength(1);
    expect(ci).toContain("\n  e2e-sso:");
    expect(ci).toContain("\n  e2e-webkit:");

    const voll = readFileSync(new URL("../../../../.github/workflows/ci-voll.yml", import.meta.url), "utf8");
    for (const teil of Object.keys(NACHTLAUF_TEILE)) expect(voll, teil).toContain(`E2E_TEIL: ${teil}`);
    expect(voll).toContain('E2E_VOLL: "1"');
    // Der vorab übersetzte Server läuft durch dieselben Teile und die SSO-Specs, sonst fielen Projekte still heraus
    expect(voll).toContain(`teil: [${matrixTeile().join(", ")}, sso]`);
    expect(voll).toContain(`format('{0}/${anzahl}', matrix.teil)`);

    // Jedes E2E_TEIL mit Namen in ci.yml und ci-voll.yml muss in NACHTLAUF_TEILE stehen (inkl. e2e-webkit)
    for (const [datei, text] of [
      ["ci.yml", ci],
      ["ci-voll.yml", voll],
    ] as const) {
      for (const [, wert] of text.matchAll(/^\s+E2E_TEIL:\s*([a-z0-9-]+)\s*$/gm)) {
        expect(Object.keys(NACHTLAUF_TEILE), `${datei}: unbekanntes E2E_TEIL ${wert}`).toContain(wert);
      }
    }
    expect(NACHTLAUF_TEILE["handy-webkit"]).toEqual(["grundbestand", "handy-webkit"]);
    expect(NACHTLAUF_TEILE["barrierefreiheit-voll"]).toEqual(["grundbestand", "mit-daten"]);

    // mit-daten-Teile brauchen den Hauptserver (reset-db + Server), auf dem „grundbestand“ anlegt
    const config = readFileSync(new URL("../../playwright.config.ts", import.meta.url), "utf8");
    expect(config).toContain("HAUPTPROJEKTE.some(mitServer)");
    expect(config).toContain("const mitServer = (projekt: Projekt) => gewaehlt(projekt) &&");
  });

  it("screenshots.yml nennt einen Teil, der den Grundbestand selbst anlegt und zz-doku-screenshots.spec.ts enthält", () => {
    // Ein unbekannter Teil bricht ab, bevor ein Test läuft. Der Teil steht im Befehl und im Kommentar darüber
    const screenshots = readFileSync(new URL("../../../../.github/workflows/screenshots.yml", import.meta.url), "utf8");
    const teileIn = (text: string) => [...text.matchAll(/\bE2E_TEIL=["']?([a-z0-9-]+)/g)].map(([, teil]) => teil);
    // Die Server wählt nur der Befehl: Ohne die Kommentarzeilen muss ein Teil übrig bleiben, sonst hielte der Kommentar
    // allein den Test grün. Ohne E2E_TEIL starten alle Durchläufe („too many clients already“, #1968)
    expect(teileIn(screenshots.replace(/^\s*#.*$/gm, "")).length).toBeGreaterThan(0);
    for (const teil of teileIn(screenshots)) {
      const projekte: readonly string[] = projekteFuerTeil(teil) ?? [];
      expect(projekte, teil).toContain("grundbestand");
      expect(
        projekte.flatMap((projekt) => gruppen[projekt as keyof typeof gruppen] ?? []),
        teil,
      ).toContain("zz-doku-screenshots.spec.ts");
    }
  });

  it("liest E2E_TEIL: ohne Angabe alle, <k>/<n> zugeschnitten, Nachtlauf-Teile mit Namen, sonst Abbruch", () => {
    expect(projekteFuerTeil("")).toBeUndefined();
    expect(projekteFuerTeil(`1/${anzahl}`)).toEqual(teile[0]);
    expect(projekteFuerTeil(`${anzahl}/${anzahl}`)).toEqual(teile[anzahl - 1]);
    expect(projekteFuerTeil("handy-webkit")).toEqual(["grundbestand", "handy-webkit"]);
    expect(() => projekteFuerTeil(`${anzahl + 1}/${anzahl}`)).toThrow("außerhalb");
    expect(() => projekteFuerTeil("2/4")).toThrow("Mindestens");
    // Je Familie und für die übrigen Durchläufe mindestens ein Teil neben denen für „mit-daten“
    expect(() => zuschneiden(MIT_DATEN.length + FAMILIEN.length, laufzeiten)).toThrow("Mindestens");
    expect(zuschneiden(MIT_DATEN.length + FAMILIEN.length + 1, laufzeiten).teile).toHaveLength(MIT_DATEN.length + FAMILIEN.length + 1);
    expect(() => projekteFuerTeil("gibt-es-nicht")).toThrow("unbekannt");
    // Geerbte Schlüssel eines Objekts sind kein Teil
    expect(() => projekteFuerTeil("toString")).toThrow("unbekannt");
  });
});

describe("Schätzung eines Teils (e2e/zuschnitt.ts)", () => {
  const messung = (arbeit: number, spanne = arbeit) => ({ arbeit, spanne });
  const zahlen: Laufzeiten = {
    projekte: { rechnungen: messung(20), "rechnungen-kontakte": messung(100), gmbh: messung(50), steuerbefreiung: messung(80), "ohne-daten": messung(80, 40) },
    mitDaten: {},
  };
  const leer = { "mit-daten": [], "mit-daten-2": [], "mit-daten-3": [], "mit-daten-4": [], "mit-daten-5": [] };

  it("teilt eine Messung in so viele Stränge, wie Tests gleichzeitig liefen, höchstens vier", () => {
    expect(straenge(messung(100))).toEqual([100]);
    expect(straenge(messung(80, 40))).toEqual([40, 40]);
    expect(straenge(messung(600, 10))).toEqual([150, 150, 150, 150]);
  });

  it("gibt jede Testgruppe der Reihe nach dem Worker, der als erster frei wird", () => {
    expect(phasendauer([10, 10, 10, 10, 10])).toBe(20);
    // Das lange Projekt zuletzt verlängert die Phase: deshalb ordnet playwright.config.ts das längste zuerst
    expect(phasendauer([10, 10, 10, 10, 40])).toBe(50);
    expect(phasendauer([40, 10, 10, 10, 10])).toBe(40);
  });

  it("lässt Abschnitte warten, bis alle Projekte ohne Abhängigkeit fertig sind, und zählt den Start der Server", () => {
    const start = (server: number) => SERVERSTART.basis + SERVERSTART.jeServer * server;
    expect(schaetzeTeil(zahlen, leer, ["rechnungen", "rechnungen-kontakte"])).toBe(start(2) + 20 + 100);
    // steuerbefreiung läuft neben rechnungen, die Abschnitte erst danach
    expect(schaetzeTeil(zahlen, leer, ["rechnungen", "rechnungen-kontakte", "steuerbefreiung"])).toBe(start(3) + 80 + 100);
    // „ohne-daten“ läuft auf dem Hauptserver, zwei Tests gleichzeitig
    expect(schaetzeTeil(zahlen, leer, ["ohne-daten", "gmbh"])).toBe(start(2) + 50);
  });

  it("verteilt die Dateien von „mit-daten“ so, dass die Gruppen ähnlich lange brauchen", () => {
    const dauern = Object.keys(gruppen).map((gruppe) => schaetzeTeil(laufzeiten, gruppen, ["grundbestand", gruppe]));
    expect(Math.max(...dauern) - Math.min(...dauern)).toBeLessThan(30);
    expect(gruppiere(laufzeiten)).toEqual(gruppen);
  });
});

// Mit `--project` startet Playwright nur die Server der gewählten Projekte und ihrer Abhängigkeiten
describe("projekteAusAufruf", () => {
  const aufruf = (...argumente: string[]) => projekteAusAufruf(["bun", "playwright", "test", ...argumente]);

  it("liest `--project` in allen Schreibweisen, ohne Angabe undefined", () => {
    expect(aufruf()).toBeUndefined();
    expect(aufruf("app.spec.ts")).toBeUndefined();
    expect(aufruf("--project=ablauf")).toEqual(["ablauf"]);
    expect(aufruf("--project", "mit-daten", "rechnungen", "--workers=1")).toEqual(["mit-daten", "rechnungen"]);
    expect(aufruf("--project=gmbh", "--project", "gbr", "-g", "Rechnung")).toEqual(["gmbh", "gbr"]);
  });

  it("im UI-Modus ist `--project` nur die erste Auswahl: alle Server", () => {
    expect(aufruf("--ui", "--project=gmbh")).toBeUndefined();
    expect(aufruf("--project=gmbh", "--ui-port=8080")).toBeUndefined();
    expect(aufruf("--project=gmbh", "--ui-host", "0.0.0.0")).toBeUndefined();
  });
});

describe("mitAbhaengigkeiten", () => {
  const projekte = [
    { name: "grundbestand" },
    { name: "mit-daten", dependencies: ["grundbestand"] },
    { name: "rechnungen", dependencies: [] },
    { name: "rechnungen-kontakte", dependencies: ["rechnungen"] },
    { name: "gmbh" },
  ];

  it("nimmt die Abhängigkeiten mit, aber keine anderen Projekte", () => {
    expect([...mitAbhaengigkeiten(projekte, ["mit-daten"])].sort()).toEqual(["grundbestand", "mit-daten"]);
    expect([...mitAbhaengigkeiten(projekte, ["Rechnungen-Kontakte"])].sort()).toEqual(["rechnungen", "rechnungen-kontakte"]);
  });

  it("versteht `*` als Platzhalter wie Playwright", () => {
    expect([...mitAbhaengigkeiten(projekte, ["rechnungen*"])].sort()).toEqual(["rechnungen", "rechnungen-kontakte"]);
    expect(mitAbhaengigkeiten(projekte, ["rech"]).size).toBe(0);
  });
});

// playwright.config.ts selbst: die Server, die es mit `--project` im Aufruf startet; ohne CI-Teil aus der Umgebung
describe("Webserver aus playwright.config.ts", () => {
  const argv = process.argv;
  beforeEach(() => {
    vi.stubEnv("E2E_TEIL", undefined);
  });
  afterEach(() => {
    process.argv = argv;
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const ports = async (...argumente: string[]) => {
    process.argv = ["bun", "playwright", "test", ...argumente];
    vi.resetModules();
    const { default: config } = await import("../../playwright.config.ts");
    return [config.webServer ?? []].flat().map((server) => Number(new URL(server.url!).port));
  };

  /** Die Umgebungen aller Server eines Laufs ohne `--project` */
  const alleServer = async () => {
    process.argv = ["bun", "playwright", "test"];
    vi.resetModules();
    const { default: config } = await import("../../playwright.config.ts");
    const [erster] = [config.webServer ?? []].flat();
    const server = JSON.parse(erster?.env?.E2E_SERVER ?? "[]") as Record<string, string>[];
    expect(server).toHaveLength(Object.keys(DURCHLAEUFE).length + 1);
    return server;
  };

  it("nur die Server des Durchlaufs und seiner Abhängigkeit", async () => {
    expect(await ports("--project=rechnungen-kontakte")).toEqual([portFuer("rechnungen"), portFuer("rechnungen-kontakte")]);
  });

  it("der erste Server bereitet die Datenbanken aller vor und startet alle gleichzeitig, die übrigen warten nur", async () => {
    process.argv = ["bun", "playwright", "test", "--project=rechnungen-kontakte"];
    vi.resetModules();
    const { default: config } = await import("../../playwright.config.ts");
    const [erster, ...weitere] = [config.webServer ?? []].flat();
    expect(erster?.command).toBe("bun e2e/vorbereiten.ts && bun e2e/server-gleichzeitig.ts");
    expect(erster?.reuseExistingServer).toBe(false);
    const alle = [erster, ...weitere];
    const datenbanken = JSON.parse(erster?.env?.E2E_VORBEREITEN ?? "[]") as { DATABASE_URL: string }[];
    expect(datenbanken.map(({ DATABASE_URL }) => DATABASE_URL)).toEqual(alle.map((server) => server?.env?.DATABASE_URL));
    // Jeder Server bekommt seinen Port, seine Datenbank und seine Adresse, wie sein Eintrag sie nennt
    const server = JSON.parse(erster?.env?.E2E_SERVER ?? "[]") as Record<string, string>[];
    for (const name of ["PORT", "DATABASE_URL", "BETTER_AUTH_URL", "DOCUMENTS_DIR"])
      expect(
        server.map((umgebung) => umgebung[name]),
        name,
      ).toEqual(alle.map((eintrag) => eintrag?.env?.[name]));
    // Die übrigen warten auf ihren Server und merken an der Prozessnummer des ersten, wenn er abstürzt
    for (const eintrag of weitere) {
      expect(eintrag.command).toBe("bun e2e/server-warten.ts");
      expect(eintrag.reuseExistingServer).toBe(true);
      expect(eintrag.env?.E2E_SERVER_PID).toBe(erster?.env?.E2E_SERVER_PID);
    }
    expect(erster?.env?.E2E_SERVER_PID).toBeTruthy();
    // Das Zeitlimit des ersten deckt auch das Vorbereiten aller Datenbanken
    expect(erster?.timeout).toBe(180_000 + datenbanken.length * 5_000);
  });

  it("lenkt Google Play und App Store Connect an jedem Server auf den Nachbau, damit kein Test Google oder Apple fragt (#2099)", async () => {
    for (const umgebung of await alleServer())
      for (const name of ["GOOGLE_PLAY_TOKEN_URL", "GOOGLE_PLAY_STORAGE_URL", "APP_STORE_CONNECT_URL"])
        expect(umgebung[name] && new URL(umgebung[name]).origin, `${name} auf Port ${umgebung.PORT}`).toBe(`http://127.0.0.1:${STORES_PORT}`);
  });

  it("lenkt Enable Banking an jedem Server auf einen Nachbau, „eb-kontenwahl“ und „enablebanking-abruf“ auf je einen eigenen (#2099)", async () => {
    const eigene = new Map([
      [portFuer("eb-kontenwahl"), durchlaeufe.EB_KONTENWAHL_PORT],
      [portFuer("enablebanking-abruf"), durchlaeufe.EB_ABRUF_PORT],
    ]);
    for (const { PORT, ENABLE_BANKING_API_URL } of await alleServer())
      expect(ENABLE_BANKING_API_URL, `Server auf Port ${PORT}`).toBe(`http://127.0.0.1:${eigene.get(Number(PORT)) ?? durchlaeufe.ENABLE_BANKING_PORT}`);
  });

  it("nur der Hauptserver für mit-daten", async () => {
    expect(await ports("--project", "mit-daten")).toEqual([portFuer()]);
  });

  it("„ablauf“ (app.spec.ts) mit eigenem Server, ohne den Hauptserver", async () => {
    expect(await ports("--project=ablauf")).toEqual([portFuer("ablauf")]);
  });
});
