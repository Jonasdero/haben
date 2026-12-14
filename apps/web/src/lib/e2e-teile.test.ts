import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ABZUG_AUS,
  AMAZON_PORT,
  DURCHLAEUFE,
  HAUPTPROJEKTE,
  MIT_DATEN,
  mitAbhaengigkeiten,
  NACHTLAUF_TEILE,
  portFuer,
  projekteAusAufruf,
  projekteFuerTeil,
  TEILE,
} from "../../e2e/durchlaeufe.ts";
import * as durchlaeufe from "../../e2e/durchlaeufe.ts";

// Feste Verteilung der Ende-zu-Ende-Tests auf die Teile der CI (#1742)
describe("TEILE", () => {
  const zugeordnet: string[] = Object.values(TEILE).flat();
  const config = readFileSync(new URL("../../playwright.config.ts", import.meta.url), "utf8");
  /** Die Dateien der Gruppen von „mit-daten“ unter den Projekten, als Text aus playwright.config.ts */
  const dateienMitDaten = (projekte: readonly string[]) =>
    projekte
      .filter((projekt) => (MIT_DATEN as readonly string[]).includes(projekt))
      .map((gruppe) => config.slice(config.indexOf(`"${gruppe}":`)).split("],")[0])
      .join();

  it("trennt Abschlussserver, Amazonserver und nachgebauten Amazon-Dienst", () => {
    const ports = [portFuer("abschlusskontrollen"), portFuer("amazon-abruf"), AMAZON_PORT];
    expect(new Set(ports).size).toBe(ports.length);
  });

  it("belegt über E2E_PORT nicht mehr Ports, als Skill checks parallelen Agenten zuteilt", () => {
    // Agenten nehmen je ein Hundert ab 4100 und verlassen sich auf die Zahl im Skill: Ein Port darüber trifft den nächsten
    const skill = readFileSync(new URL("../../../../.agents/skills/checks/SKILL.md", import.meta.url), "utf8");
    const bis = Number(skill.match(/`E2E_PORT` belegt bis zu (\d+) Ports darüber/)?.[1]);
    const nachgebaut = Object.entries(durchlaeufe).flatMap(([name, port]) =>
      name.endsWith("_PORT") && typeof port === "number" ? [port - durchlaeufe.PORT] : [],
    );
    expect(nachgebaut.length).toBeGreaterThan(0);
    expect(Math.max(...Object.values(DURCHLAEUFE), ...nachgebaut)).toBe(bis);
    expect(bis).toBeLessThan(100);
  });

  it("ordnet jedes Kernprojekt genau einem Teil zu, „ablauf“ einmal im Vorlauf, „abzug“ im Vorlauf und jedem mit-daten-Teil", () => {
    const alle = [...HAUPTPROJEKTE, ...Object.keys(DURCHLAEUFE)];
    const kern = alle.filter((projekt) => projekt !== "ablauf" && projekt !== "abzug" && projekt !== "handy-webkit");
    const einmal = zugeordnet.filter((projekt) => projekt !== "ablauf" && projekt !== "abzug");
    expect([...einmal].sort()).toEqual(kern.sort());
    expect(zugeordnet.filter((projekt) => projekt === "ablauf")).toHaveLength(1);
    expect(TEILE.vorlauf).toContain("ablauf");
    expect(TEILE.vorlauf).toContain("abzug");
    expect(zugeordnet.filter((projekt) => projekt === "abzug")).toHaveLength(1 + MIT_DATEN.length);
    expect(NACHTLAUF_TEILE["handy-webkit"]).toEqual(["ablauf", "abzug", "handy-webkit"]);
    expect(NACHTLAUF_TEILE["barrierefreiheit-voll"]).toEqual(["ablauf", "abzug", "mit-daten"]);
  });

  it("legt jede Gruppe von „mit-daten“ in einen eigenen Teil mit „abzug“", () => {
    for (const gruppe of MIT_DATEN) {
      const teil = Object.values(TEILE).find((projekte) => (projekte as readonly string[]).includes(gruppe));
      expect(teil, gruppe).toContain("abzug");
      expect(
        teil?.filter((projekt) => (MIT_DATEN as readonly string[]).includes(projekt)),
        gruppe,
      ).toEqual([gruppe]);
    }
  });

  it("legt „ohne-daten“ nie zu „abzug“, das die Datenbank des gemeinsamen Hauptservers ersetzt", () => {
    for (const projekte of Object.values(TEILE) as readonly (readonly string[])[]) if (projekte.includes("ohne-daten")) expect(projekte).not.toContain("abzug");
  });

  it("legt jeden Abschnitt in den Teil des Durchlaufs, aus dessen Abzug er beginnt", () => {
    for (const [abschnitt, quelle] of Object.entries(ABZUG_AUS)) {
      const teil = Object.values(TEILE).find((projekte) => (projekte as readonly string[]).includes(abschnitt));
      expect(teil, abschnitt).toContain(quelle);
    }
  });

  it("deckt sich mit den Jobs in ci.yml, ci-voll.yml und playwright.config.ts", () => {
    const ci = readFileSync(new URL("../../../../.github/workflows/ci.yml", import.meta.url), "utf8");
    const matrixVon = (jobName: string) => {
      const start = ci.indexOf(`\n  ${jobName}:`);
      expect(start, jobName).toBeGreaterThan(-1);
      const zeile = ci.slice(start).match(/^\s+teil: \[(.*)\]$/m)?.[1] ?? "";
      return zeile.split(",").map((teil) => teil.trim());
    };
    expect(ci).toContain("\n  e2e-vorlauf:");
    expect(ci).toContain("E2E_TEIL: vorlauf");
    const ciTeile = ["vorlauf", ...matrixVon("e2e-mit-daten"), ...matrixVon("e2e-teil")];
    expect([...ciTeile].sort()).toEqual([...Object.keys(TEILE)].sort());
    expect(ci).toContain("\n  e2e-sso:");
    expect(ci).toContain("\n  e2e-webkit:");

    const voll = readFileSync(new URL("../../../../.github/workflows/ci-voll.yml", import.meta.url), "utf8");
    for (const teil of Object.keys(NACHTLAUF_TEILE)) expect(voll, teil).toContain(`E2E_TEIL: ${teil}`);
    expect(voll).toContain('E2E_VOLL: "1"');

    // Jedes statische E2E_TEIL in ci.yml und ci-voll.yml muss in TEILE oder NACHTLAUF_TEILE stehen (inkl. vorlauf und e2e-webkit)
    const erlaubt = new Set([...Object.keys(TEILE), ...Object.keys(NACHTLAUF_TEILE)]);
    for (const [datei, text] of [
      ["ci.yml", ci],
      ["ci-voll.yml", voll],
    ] as const) {
      for (const [, wert] of text.matchAll(/^\s+E2E_TEIL:\s*([a-z0-9-]+)\s*$/gm)) {
        expect(erlaubt.has(wert!), `${datei}: unbekanntes E2E_TEIL ${wert}`).toBe(true);
      }
    }

    // barrierefreiheit-voll führt barrierefreiheit.spec.ts nur aus, wenn die Spec im dort gelisteten mit-daten-Projekt liegt
    expect(dateienMitDaten(NACHTLAUF_TEILE["barrierefreiheit-voll"])).toContain('"barrierefreiheit.spec.ts"');
    // mit-daten-Teile ohne „ablauf“ brauchen trotzdem den Hauptserver (reset-db + Server) und E2E_ABZUG=1
    expect(config).toContain("HAUPTPROJEKTE.some(mitServer)");
    expect(config).toContain("const mitServer = (projekt: Projekt) => gewaehlt(projekt) &&");
    expect(config).toContain('gewaehlt("abzug") && !gewaehlt("ablauf") && !ausAbzug');
  });

  it("screenshots.yml nennt einen Teil, der „ablauf“ selbst durchspielt und zz-doku-screenshots.spec.ts enthält", () => {
    // Der Workflow hat keinen Abzug aus einem Vorlauf, und ein unbekannter Teil bricht ab, bevor ein Test läuft.
    // Der Teil steht im Befehl und im Kommentar darüber
    const screenshots = readFileSync(new URL("../../../../.github/workflows/screenshots.yml", import.meta.url), "utf8");
    const teileIn = (text: string) => [...text.matchAll(/\bE2E_TEIL=["']?([a-z0-9-]+)/g)].map(([, teil]) => teil);
    // Die Server wählt nur der Befehl: Ohne die Kommentarzeilen muss ein Teil übrig bleiben, sonst hielte der Kommentar
    // allein den Test grün. Ohne E2E_TEIL starten alle Durchläufe („too many clients already“, #1968)
    expect(teileIn(screenshots.replace(/^\s*#.*$/gm, "")).length).toBeGreaterThan(0);
    for (const teil of teileIn(screenshots)) {
      const projekte: readonly string[] = projekteFuerTeil(teil) ?? [];
      expect(projekte, teil).toContain("ablauf");
      expect(dateienMitDaten(projekte), teil).toContain('"zz-doku-screenshots.spec.ts"');
    }
  });

  it("liest E2E_TEIL: ohne Angabe alle, Nachtlauf-Teile erlaubt, unbekannt bricht ab", () => {
    expect(projekteFuerTeil("")).toBeUndefined();
    expect(projekteFuerTeil("rechnungen")).toEqual([
      "rechnungen",
      "rechnungen-kontakte",
      "rechnungen-artikel",
      "rechnungen-kasse",
      "rechnungen-angebote",
      "rechnungen-verlassen",
    ]);
    expect(projekteFuerTeil("handy-webkit")).toEqual(["ablauf", "abzug", "handy-webkit"]);
    expect(projekteFuerTeil("barrierefreiheit-voll")).toEqual(["ablauf", "abzug", "mit-daten"]);
    expect(() => projekteFuerTeil("gibt-es-nicht")).toThrow("unbekannt");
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
    { name: "ablauf" },
    { name: "abzug", dependencies: ["ablauf"] },
    { name: "mit-daten", dependencies: ["abzug"] },
    { name: "rechnungen", dependencies: [] },
    { name: "rechnungen-kontakte", dependencies: ["rechnungen"] },
    { name: "gmbh" },
  ];

  it("nimmt die Abhängigkeiten mit, aber keine anderen Projekte", () => {
    expect([...mitAbhaengigkeiten(projekte, ["mit-daten"])].sort()).toEqual(["ablauf", "abzug", "mit-daten"]);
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

  it("nur die Server des Durchlaufs und seiner Abhängigkeit", async () => {
    expect(await ports("--project=rechnungen-kontakte")).toEqual([portFuer("rechnungen"), portFuer("rechnungen-kontakte")]);
  });

  it("nur der Hauptserver für mit-daten", async () => {
    expect(await ports("--project", "mit-daten")).toEqual([portFuer()]);
  });
});
