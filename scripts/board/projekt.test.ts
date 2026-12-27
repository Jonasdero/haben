import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projekt } from "./github.ts";
import { boardLink, boardNummer } from "./projekt.ts";
import { STATUS } from "./regel.ts";
import { entscheiden, textZugewiesen } from "./uebernahme.ts";

// Feste Werte statt der echten Datei: Ein Fork trägt dort sein Board ein, und die Tests müssen auch dann grün sein
const HABEN_DATEI = vi.hoisted(() => ({
  board: { owner: "Speicherstadt", nummer: 3 },
  uebernehmen: "https://haben.app/mitwirken.html#etwas-übernehmen",
}));
vi.mock("../../.github/werkbank.json", () => ({ default: HABEN_DATEI }));

const URL_HABEN = "https://github.com/orgs/Speicherstadt/projects/3";
const URL_ANDERES = "https://github.com/orgs/Speicherstadt/projects/7";

/** Beide Antworten, die auf das Board verweisen */
const antworten = () => [
  textZugewiesen("alice", "Geplant"),
  JSON.stringify(entscheiden("übernehmen", { person: "alice", offen: true, status: null, zugewiesen: [] })),
];

beforeEach(() => vi.stubEnv("GITHUB_REPOSITORY", "Speicherstadt/haben"));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Board aus BOARD_NUMMER", () => {
  // Eine nicht gesetzte Variable des Repositorys kommt im Workflow als leerer Text an
  it.each([undefined, "", "  "])("ist ohne Einstellung (%j) das Board von Haben", (wert) => {
    vi.stubEnv("BOARD_NUMMER", wert);
    expect(boardNummer()).toBe(3);
    expect(boardLink()).toBe(`[Board](${URL_HABEN})`);
    for (const text of antworten()) expect(text).toContain(URL_HABEN);
  });

  it("ist mit Einstellung das genannte Board, auch in den Antworten", () => {
    vi.stubEnv("BOARD_NUMMER", "7");
    expect(boardNummer()).toBe(7);
    for (const text of antworten()) {
      expect(text).toContain(URL_ANDERES);
      expect(text).not.toContain(URL_HABEN);
    }
  });

  it("bricht in einem anderen Repository ohne Einstellung ab, statt auf Board 3 zu schreiben", () => {
    vi.stubEnv("BOARD_NUMMER", "");
    vi.stubEnv("GITHUB_REPOSITORY", "Speicherstadt/haben-at");
    expect(() => boardNummer()).toThrow("BOARD_NUMMER");
    vi.stubEnv("BOARD_NUMMER", "7");
    expect(boardNummer()).toBe(7);
  });

  it.each([undefined, "Speicherstadt/haben"])("ist im Repository %j ohne Einstellung Board 3", (repo) => {
    vi.stubEnv("BOARD_NUMMER", undefined);
    vi.stubEnv("GITHUB_REPOSITORY", repo);
    expect(boardNummer()).toBe(3);
  });

  it.each(["0", "-1", "3.5", "7a", "sieben", "0x7", "1e1"])("bricht bei „%s“ ab, statt auf Board 3 zu schreiben", (wert) => {
    vi.stubEnv("BOARD_NUMMER", wert);
    expect(() => boardNummer()).toThrow("BOARD_NUMMER");
  });

  it.each([
    [undefined, 3],
    ["7", 7],
  ])("fragt bei %j das Project %i ab", async (wert, nummer) => {
    vi.stubEnv("BOARD_NUMMER", wert);
    const anfragen: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      anfragen.push(JSON.parse(String(init.body)).variables);
      const options = STATUS.map((name) => ({ id: name, name }));
      return new Response(JSON.stringify({ data: { organization: { projectV2: { id: "p", field: { id: "f", options } } } } }));
    });
    await projekt("token", STATUS);
    expect(anfragen).toEqual([{ owner: "Speicherstadt", number: nummer }]);
  });

  it.each(["board.yml", "uebernehmen.yml"])("bekommen in %s alle Schritte mit PROJECT_TOKEN", async (datei) => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL(`../../.github/workflows/${datei}`, import.meta.url), "utf8");
    const token = text.match(/PROJECT_TOKEN: \$\{\{ secrets\.PROJECT_TOKEN \}\}/g) ?? [];
    const board = text.match(/PROJECT_TOKEN: \$\{\{ secrets\.PROJECT_TOKEN \}\}\n +BOARD_NUMMER: \$\{\{ vars\.BOARD_NUMMER \}\}/g) ?? [];
    expect(token.length).toBeGreaterThan(0);
    expect(board).toHaveLength(token.length);
  });
});

const FORK_ANLEITUNG = "https://example.org/mitmachen.html";
const FORK = { board: { owner: "Beispiel", nummer: 7 }, uebernehmen: FORK_ANLEITUNG };

/** Lädt die Module neu, als stünde `daten` in .github/werkbank.json */
async function mitDatei(daten: unknown) {
  vi.resetModules();
  vi.doMock("../../.github/werkbank.json", () => ({ default: daten }));
  return { ...(await import("./projekt.ts")), ...(await import("./uebernahme.ts")) };
}

/** Führt ein Skript des Workflows gegen ein nachgebautes GitHub aus und sammelt Project-Abfragen und Kommentare */
async function skript(datei: "befehl" | "ereignis", ereignis: string, payload: unknown) {
  const projekte: unknown[] = [];
  const kommentare: string[] = [];
  vi.stubGlobal("fetch", async (eingabe: string, init: RequestInit = {}) => {
    const { pathname } = new URL(eingabe);
    const anfrage = init.body ? JSON.parse(String(init.body)) : {};
    let daten: unknown = { assignees: [] };
    if (anfrage.query?.includes("projectV2(number")) {
      projekte.push(anfrage.variables);
      const options = STATUS.map((name) => ({ id: name, name }));
      daten = { data: { organization: { projectV2: { id: "p", field: { id: "f", options } } } } };
    } else if (anfrage.query?.includes("issueOrPullRequest")) {
      const projectItems = { nodes: [{ id: "karte", project: { id: "p" }, fieldValueByName: { name: "Geplant" } }] };
      daten = { data: { repository: { issueOrPullRequest: { __typename: "Issue", id: "i", state: "OPEN", projectItems } } } };
    } else if (anfrage.query) daten = { data: {} };
    else if (pathname.endsWith("/comments")) kommentare.push(anfrage.body);
    else if (pathname.endsWith("/assignees")) daten = { assignees: [{ login: "alice" }] };
    return new Response(JSON.stringify(daten));
  });
  const ordner = mkdtempSync(join(tmpdir(), "board-"));
  writeFileSync(join(ordner, "ereignis.json"), JSON.stringify(payload));
  vi.stubEnv("GITHUB_EVENT_PATH", join(ordner, "ereignis.json"));
  vi.stubEnv("GITHUB_EVENT_NAME", ereignis);
  vi.stubEnv("GITHUB_TOKEN", "g");
  vi.stubEnv("PROJECT_TOKEN", "p");
  vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await (datei === "befehl" ? import("./befehl.ts") : import("./ereignis.ts"));
  } finally {
    rmSync(ordner, { recursive: true });
  }
  return { projekte, kommentare };
}

describe("Board und Links aus .github/werkbank.json", () => {
  it("sind in Haben Board 3 und haben.app", () => {
    vi.stubEnv("BOARD_NUMMER", undefined);
    const text = textZugewiesen("alice", "Geplant");
    expect(text).toContain(URL_HABEN);
    expect(text).toContain(`[Etwas übernehmen](${HABEN_DATEI.uebernehmen})`);
  });

  it("kommen aus der Datei, wie sie im Repository liegt", async () => {
    vi.stubEnv("BOARD_NUMMER", undefined);
    const { default: datei } = await vi.importActual<{ default: typeof HABEN_DATEI }>("../../.github/werkbank.json");
    const { textZugewiesen } = await mitDatei(datei);
    const text = textZugewiesen("alice", "Geplant");
    expect(text).toContain(`https://github.com/orgs/${datei.board.owner}/projects/${datei.board.nummer}`);
    expect(text).toContain(`[Etwas übernehmen](${datei.uebernehmen})`);
  });

  it("nimmt `/übernehmen` mit anderer Datei Board 7 und verlinkt die andere Anleitung", async () => {
    vi.stubEnv("GITHUB_REPOSITORY", "Beispiel/fork");
    vi.stubEnv("BOARD_NUMMER", "");
    await mitDatei(FORK);
    const payload = { action: "created", issue: { number: 5 }, comment: { body: "/übernehmen", user: { login: "alice" } } };
    const { projekte, kommentare } = await skript("befehl", "issue_comment", payload);
    expect(projekte).toEqual([{ owner: "Beispiel", number: 7 }]);
    expect(kommentare).toHaveLength(1);
    expect(kommentare[0]).toContain("https://github.com/orgs/Beispiel/projects/7");
    expect(kommentare[0]).toContain(`[Etwas übernehmen](${FORK_ANLEITUNG})`);
    expect(kommentare[0]).not.toContain("haben.app");
  });

  it("schiebt der Workflow „Board“ mit anderer Datei auf Board 7", async () => {
    vi.stubEnv("GITHUB_REPOSITORY", "Beispiel/fork");
    vi.stubEnv("BOARD_NUMMER", "");
    await mitDatei(FORK);
    const { projekte } = await skript("ereignis", "issues", { action: "assigned", issue: { number: 5 } });
    expect(projekte).toEqual([{ owner: "Beispiel", number: 7 }]);
  });

  it.each([
    ["Speicherstadt", 7],
    ["Beispiel", 3],
  ])("ist in einem anderen Repository ohne Variable das eigene Board %s/%i", async (owner, nummer) => {
    vi.stubEnv("GITHUB_REPOSITORY", "Speicherstadt/haben-at");
    vi.stubEnv("BOARD_NUMMER", "");
    const { boardLink, boardNummer } = await mitDatei({ ...FORK, board: { owner, nummer } });
    expect(boardNummer()).toBe(nummer);
    expect(boardLink()).toBe(`[Board](https://github.com/orgs/${owner}/projects/${nummer})`);
  });

  it("lässt BOARD_NUMMER vorgehen", async () => {
    vi.stubEnv("BOARD_NUMMER", "9");
    const { boardNummer } = await mitDatei(FORK);
    expect(boardNummer()).toBe(9);
  });

  it("nennt ohne Link in der Datei die Doku", async () => {
    const { textZugewiesen } = await mitDatei({ ...FORK, uebernehmen: null });
    expect(textZugewiesen("alice", "Geplant")).toContain("(„Etwas übernehmen“ in docs/mitwirken.md)");
  });

  it.each([{}, { board: null }])("bricht ohne Board in der Datei (%j) ab", async (daten) => {
    vi.stubEnv("BOARD_NUMMER", "7");
    const { boardNummer } = await mitDatei(daten);
    expect(() => boardNummer()).toThrow("werkbank.json");
  });
});
