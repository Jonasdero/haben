import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRIEFPAPIER_PDF_MAX_MEMORY_BYTES, BRIEFPAPIER_PDF_TIMEOUT_MS, unterlegeBriefpapierBegrenzt } from "./briefpapier-pdf-prozess.ts";

/** Ersetzt nur `/proc/<pid>/status`, der Prozess ist echt: So gibt es jeden Zustand auch ohne Linux und ohne auf ihn zu warten */
const proc = vi.hoisted(() => ({ status: "", messungen: 0, pid: 0 }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const readFile = (pfad: unknown, ...rest: unknown[]) => {
    const pid = /^\/proc\/(\d+)\/status$/.exec(String(pfad))?.[1];
    if (!pid) return (fs.readFile as (...args: unknown[]) => Promise<unknown>)(pfad, ...rest);
    proc.messungen++;
    proc.pid = Number(pid);
    return Promise.resolve(proc.status);
  };
  return { ...fs, readFile };
});

/** Ohne `kib` fehlen alle Vm-Zeilen, wie beim Kern nach dem Freigeben des Speichers (proc_pid_status(5)) */
const status = (zustand: string, kib?: number) =>
  `Name:\tbun\nUmask:\t0022\nState:\t${zustand}\nTgid:\t42\nPid:\t42\n${kib === undefined ? "" : `VmPeak:\t  900000 kB\nVmRSS:\t${String(kib).padStart(8)} kB\n`}Threads:\t1\n`;
const OHNE_WERT = status("R (running)");
const MIT_WERT = status("S (sleeping)", 80_000);
const ZOMBIE = status("Z (zombie)");

const ANTWORTET = 'process.on("message", () => process.send({ pdf: btoa("%PDF-") }, () => process.exit()));';
const ANTWORTET_NIE = 'process.on("message", () => setInterval(() => {}, 1000)); process.on("disconnect", () => process.exit());';
const STUERZT_AB = 'process.on("message", () => process.exit(1));';

const messen = (anzahl: number) => vi.advanceTimersByTimeAsync(anzahl * 25);

function laeuft(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

describe("Speicherwert des PDF-Prozesses", () => {
  const ordner = { pfad: "" };

  /** Startet statt des echten Workers einen Prozess mit `quelle`; `stand.ergebnis` bleibt „offen“, bis er fertig ist */
  async function starte(quelle: string) {
    const pfad = join(ordner.pfad, `${crypto.randomUUID()}.mjs`);
    await writeFile(pfad, quelle);
    vi.stubEnv("BRIEFPAPIER_PDF_WORKER_PATH", pfad);
    const stand = { ergebnis: "offen" };
    const fertig = unterlegeBriefpapierBegrenzt(new Uint8Array(1), new Uint8Array(1)).then(
      (pdf) => (stand.ergebnis = new TextDecoder().decode(pdf)),
      (error: Error) => (stand.ergebnis = error.message),
    );
    return { stand, fertig };
  }

  beforeAll(async () => {
    ordner.pfad = await mkdtemp(join(tmpdir(), "haben-pdf-prozess-"));
  });
  afterAll(() => rm(ordner.pfad, { recursive: true, force: true }));

  beforeEach(() => {
    Object.assign(proc, { status: MIT_WERT, messungen: 0, pid: 0 });
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  });
  afterEach(async () => {
    // Beendet, was nach einem gescheiterten Test noch läuft; sonst wartete der nächste in der Warteschlange dahinter
    await vi.advanceTimersByTimeAsync(BRIEFPAPIER_PDF_TIMEOUT_MS);
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("wartet auf die Antwort, wenn der Wert kurz fehlt, weil der Prozess gerade endet", async () => {
    proc.status = OHNE_WERT;
    const { fertig } = await starte(ANTWORTET);
    await messen(1);
    expect(await fertig).toBe("%PDF-");
    expect(proc.messungen).toBe(1);
  });

  it("beendet einen Prozess, dessen Wert dauerhaft fehlt", async () => {
    proc.status = OHNE_WERT;
    const { stand } = await starte(ANTWORTET_NIE);
    await messen(39);
    expect(stand.ergebnis).toBe("offen");
    await messen(1);
    expect(stand.ergebnis).toBe("Der Speicherverbrauch der PDF-Verarbeitung ließ sich nicht begrenzen.");
    await vi.waitFor(() => expect(laeuft(proc.pid)).toBe(false), { timeout: 4_000 });
  });

  it("fängt nicht von vorn an zu zählen, wenn der Prozess dazwischen als beendet gilt", async () => {
    proc.status = OHNE_WERT;
    const { stand } = await starte(ANTWORTET_NIE);
    await messen(39);
    proc.status = ZOMBIE;
    await messen(1);
    expect(stand.ergebnis).toBe("offen");
    proc.status = OHNE_WERT;
    await messen(1);
    expect(stand.ergebnis).toBe("Der Speicherverbrauch der PDF-Verarbeitung ließ sich nicht begrenzen.");
  });

  it("zählt nur fehlende Werte in Folge und hält die Speichergrenze auch danach ein", async () => {
    proc.status = OHNE_WERT;
    const { stand } = await starte(ANTWORTET_NIE);
    await messen(39);
    proc.status = MIT_WERT;
    await messen(1);
    proc.status = OHNE_WERT;
    await messen(39);
    expect(stand.ergebnis).toBe("offen");
    proc.status = status("R (running)", BRIEFPAPIER_PDF_MAX_MEMORY_BYTES / 1024);
    await messen(1);
    expect(stand.ergebnis).toBe("Die PDF-Verarbeitung überschritt ihr Speicherlimit.");
  });

  it("meldet einen Prozess, der ohne Antwort endet, während der Wert fehlt", async () => {
    proc.status = OHNE_WERT;
    const { fertig } = await starte(STUERZT_AB);
    await messen(1);
    expect(await fertig).toBe("Der PDF-Verarbeitungsprozess wurde unerwartet beendet.");
  });

  it.each([
    ["läuft", MIT_WERT],
    ["schon als beendet gilt", ZOMBIE],
  ])("hält das Zeitlimit ein, wenn der Prozess %s", async (_, gelesen) => {
    proc.status = gelesen;
    const { stand } = await starte(ANTWORTET_NIE);
    await vi.advanceTimersByTimeAsync(BRIEFPAPIER_PDF_TIMEOUT_MS - 1);
    expect(stand.ergebnis).toBe("offen");
    await vi.advanceTimersByTimeAsync(1);
    expect(stand.ergebnis).toBe("Die PDF-Verarbeitung überschritt ihr Zeitlimit.");
  });
});
