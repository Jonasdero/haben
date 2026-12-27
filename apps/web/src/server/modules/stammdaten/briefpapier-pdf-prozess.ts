import { execFile, spawn, type ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { BriefpapierPruefung } from "@haben/dokumente";
import type { LetterheadOptions } from "@haben/core";

export const BRIEFPAPIER_PDF_TIMEOUT_MS = 15_000;
export const BRIEFPAPIER_PDF_MAX_MEMORY_BYTES = 512 * 1024 * 1024;
const MAX_WARTENDE_PRUEFUNGEN = 4;
const MESSUNG_MS = 25;
/**
 * So oft in Folge darf der Speicherwert fehlen, rund eine Sekunde. Gezählt statt gestoppt: Steht der App-Prozess selbst
 * eine Weile, ist die Frist danach nicht schon um.
 */
const MAX_MESSUNGEN_OHNE_WERT = 40;
const workerQuelle = fileURLToPath(new URL("./briefpapier-pdf-worker.ts", import.meta.url));
const warteschlange: { aktuell: Promise<void> } = { aktuell: Promise.resolve() };
const wartende = { anzahl: 0 };

/**
 * Belegter Speicher des Prozesses in Bytes, `null` ohne Wert. Endet ein Prozess, gibt der Kern erst den Speicher frei
 * (`exit_mm`) und meldet ihn später als Zombie (`exit_notify`); dazwischen fehlt VmRSS schon, der Zustand ist aber noch
 * nicht Z: https://github.com/torvalds/linux/blob/v6.8/kernel/exit.c#L858-L891
 */
async function speicher(pid: number | undefined): Promise<number | "beendet" | null> {
  if (pid === undefined) return "beendet";
  try {
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    // Ein beendeter Worker (Zombie) hat keine VmRSS-Zeile mehr: nicht abbrechen, sondern IPC-Antwort/close abwarten
    if (/^State:\s+[XZ]/m.test(status)) return "beendet";
    const kib = /^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1];
    return kib ? Number(kib) * 1024 : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "beendet";
    return new Promise((resolve) => {
      execFile("ps", ["-o", "rss=", "-p", String(pid)], (psError, stdout) => {
        if (psError || !/^\s*\d+\s*$/.test(stdout)) {
          try {
            process.kill(pid, 0);
            resolve(null);
          } catch {
            resolve("beendet");
          }
          return;
        }
        resolve(Number(stdout) * 1024);
      });
    });
  }
}

function befehl(): { command: string[]; worker: string } {
  const worker = process.env.BRIEFPAPIER_PDF_WORKER_PATH ?? workerQuelle;
  return { command: [process.execPath, "--no-env-file"], worker };
}

type Auftrag =
  | { aktion: "pruefen"; bytes: string }
  | { aktion: "einbetten"; pdf: string; briefpapier: string; optionen?: Pick<LetterheadOptions, "backgroundPages"> };
type Antwort = BriefpapierPruefung | { pdf: string } | { fehler: string };

function starte(auftrag: Auftrag): Promise<Antwort> {
  return new Promise((resolve) => {
    const { command, worker } = befehl();
    const zustand = { settled: false, ohneWert: 0 };
    const child: ChildProcess = spawn("/bin/sh", ["-c", 'ulimit -c 0 && exec "$@"', "sh", ...command, worker], {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "json",
      env: { PATH: process.env.PATH ?? "" },
      cwd: "/",
    });
    const finish = (result: Antwort, kill = false) => {
      if (zustand.settled) return;
      zustand.settled = true;
      clearTimeout(timeout);
      clearInterval(memory);
      if (kill) child.kill("SIGKILL");
      resolve(result);
    };
    const timeout = setTimeout(() => finish({ fehler: "Die PDF-Verarbeitung überschritt ihr Zeitlimit." }, true), BRIEFPAPIER_PDF_TIMEOUT_MS);
    const memory = setInterval(() => {
      void speicher(child.pid).then((bytesUsed) => {
        if (zustand.settled || bytesUsed === "beendet") return;
        zustand.ohneWert = bytesUsed === null ? zustand.ohneWert + 1 : 0;
        // Ein einzelner fehlender Wert heißt meist, dass der Prozess gerade endet; lebt er ohne Wert weiter, wird er beendet
        if (zustand.ohneWert >= MAX_MESSUNGEN_OHNE_WERT) {
          finish({ fehler: "Der Speicherverbrauch der PDF-Verarbeitung ließ sich nicht begrenzen." }, true);
        } else if (bytesUsed !== null && bytesUsed >= BRIEFPAPIER_PDF_MAX_MEMORY_BYTES) {
          finish({ fehler: "Die PDF-Verarbeitung überschritt ihr Speicherlimit." }, true);
        }
      });
    }, MESSUNG_MS);
    child.on("message", (message: Antwort) => finish(message));
    child.on("error", () => finish({ fehler: "Der PDF-Verarbeitungsprozess konnte nicht gestartet werden." }));
    child.on("close", () => finish({ fehler: "Der PDF-Verarbeitungsprozess wurde unerwartet beendet." }));
    child.send(auftrag, (error) => {
      if (error) finish({ fehler: "Die PDF-Verarbeitung konnte nicht gestartet werden." }, true);
    });
  });
}

/** Führt PDF-lib-Prüfungen einzeln in einem kurzlebigen, speicher- und zeitbegrenzten Prozess aus. */
export function pruefeBriefpapierPdfBegrenzt(bytes: Uint8Array): Promise<BriefpapierPruefung> {
  if (wartende.anzahl >= MAX_WARTENDE_PRUEFUNGEN + 1)
    return Promise.resolve({ geeignet: false, gruende: ["Der PDF-Prüfer ist gerade ausgelastet. Bitte später erneut versuchen."] });
  wartende.anzahl++;
  const ergebnis = warteschlange.aktuell
    .then(() => starte({ aktion: "pruefen", bytes: Buffer.from(bytes).toString("base64") }))
    .then((antwort) => ("geeignet" in antwort ? antwort : { geeignet: false, gruende: ["Der PDF-Prüfprozess ist fehlgeschlagen."] }))
    .catch(() => ({ geeignet: false, gruende: ["Der PDF-Prüfprozess ist fehlgeschlagen."] }));
  warteschlange.aktuell = ergebnis.then(
    () => undefined,
    () => undefined,
  );
  return ergebnis.finally(() => wartende.anzahl--);
}

/** Führt auch das Einbetten des nicht vertrauenswürdigen PDF-Briefpapiers außerhalb des App-Prozesses aus. */
export function unterlegeBriefpapierBegrenzt(
  pdf: Uint8Array,
  briefpapier: Uint8Array,
  optionen?: Pick<LetterheadOptions, "backgroundPages">,
): Promise<Uint8Array> {
  if (wartende.anzahl >= MAX_WARTENDE_PRUEFUNGEN + 1) return Promise.reject(new Error("Der PDF-Prüfer ist gerade ausgelastet. Bitte später erneut versuchen."));
  wartende.anzahl++;
  const auftrag: Auftrag = {
    aktion: "einbetten",
    pdf: Buffer.from(pdf).toString("base64"),
    briefpapier: Buffer.from(briefpapier).toString("base64"),
    ...(optionen ? { optionen } : {}),
  };
  const ergebnis = warteschlange.aktuell
    .then(() => starte(auftrag))
    .then((antwort) => {
      if ("pdf" in antwort) return new Uint8Array(Buffer.from(antwort.pdf, "base64"));
      throw new Error("fehler" in antwort ? antwort.fehler : "Das PDF-Briefpapier ließ sich nicht einbetten.");
    });
  warteschlange.aktuell = ergebnis.then(
    () => undefined,
    () => undefined,
  );
  return ergebnis.finally(() => wartende.anzahl--);
}
