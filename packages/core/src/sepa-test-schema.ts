import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Technical Validation Subsets der Deutschen Kreditwirtschaft (Anlage 3 des DFÜ-Abkommens, Version 3.9, Stand 01.04.2025;
 * Version 26.11 ab 15.11.2026 behält beide): veröffentlicht auf ebics.de ohne Lizenzangabe, die Nutzungsbedingungen dort
 * (https://www.ebics.de/de/informationen/nutzungsbedingungen) erlauben keine Weitergabe. Deshalb nicht im Repository,
 * sondern von einem festen Commit eines Projekts geladen, das sie unverändert führt (gleicher SHA-256 wie die Dateien im
 * ZIP DK-TVS_SEPA_GBIC_5zzglISO_Originale von ebics.de).
 */
const QUELLE = "https://raw.githubusercontent.com/MeinGrundeinkommen/konfipay/f6e1704d5bc93e77b995f9c0e8ccb75b59baa544/spec/schemas";
const UEBERWEISUNG = {
  url: `${QUELLE}/pain.001.001.09_GBIC_5.xsd`,
  sha256: "d64da6e1553cf8dd38f98818fe3234fb79daec792d0a69483a1ab8e90dec8b8c",
};
const LASTSCHRIFT = {
  url: `${QUELLE}/pain.008.001.08_GBIC_5.xsd`,
  sha256: "f0d9429a114f496d78644a0b734452aa0e33ad4ae082fcbf806923fe138ad754",
};

/** Von Git ignoriert; die CI bewahrt den Ordner zwischen den Läufen auf (Job test-teil in ci.yml) */
export const ZWISCHENSPEICHER = fileURLToPath(new URL("../../../.cache/dk-schemas", import.meta.url));

const ZEITLIMIT_MS = 7_000;
// Vor dem zweiten und dritten Versuch: Nach einem 429 braucht GitHub Sekunden; mit drei Zeitlimits bleibt es unter den
// 30 s der Tests
const PAUSEN_MS = [2_000, 5_000] as const;

type Warte = (ms: number) => Promise<void>;
type SchemaFetch = (url: string, init?: RequestInit) => Promise<Response>;
type Abruf = { bytes: Uint8Array } | { grund: string; nochmal: boolean };

const warten: Warte = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const passt = (bytes: Uint8Array, sha256: string) => createHash("sha256").update(bytes).digest("hex") === sha256;

async function abrufen(url: string, sha256: string, fetcher: SchemaFetch): Promise<Abruf> {
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(ZEITLIMIT_MS) });
    if (!response.ok) return { grund: `HTTP ${response.status}`, nochmal: response.status === 429 || response.status >= 500 };
    const bytes = new Uint8Array(await response.arrayBuffer());
    return passt(bytes, sha256) ? { bytes } : { grund: "falsche Prüfsumme", nochmal: false };
  } catch (fehler) {
    return { grund: fehler instanceof Error ? fehler.message : String(fehler), nochmal: true };
  }
}

async function ausDemNetz(url: string, sha256: string, fetcher: SchemaFetch, pause: Warte, pausen: readonly number[] = PAUSEN_MS): Promise<Uint8Array> {
  const abruf = await abrufen(url, sha256, fetcher);
  if ("bytes" in abruf) return abruf.bytes;
  const [dauer, ...weitere] = pausen;
  if (!abruf.nochmal || dauer === undefined) throw new Error(`Schema der DK nicht geladen (${abruf.grund}): ${url}`);
  await pause(dauer);
  return ausDemNetz(url, sha256, fetcher, pause, weitere);
}

async function gespeichert(datei: string, sha256: string): Promise<Uint8Array | null> {
  const bytes = await readFile(datei).catch(() => null);
  return bytes && passt(bytes, sha256) ? bytes : null;
}

/** Schreibt über eine eigene Datei: Ein Testlauf nebenan liest so nie einen halben Inhalt */
async function speichern(ordner: string, datei: string, bytes: Uint8Array): Promise<void> {
  try {
    await mkdir(ordner, { recursive: true });
    const neu = `${datei}.${randomUUID()}`;
    await writeFile(neu, bytes);
    await rename(neu, datei);
  } catch {
    // Ohne Zwischenspeicher lädt der nächste Lauf neu
  }
}

/**
 * Lädt ein externes Testschema aus dem Zwischenspeicher, sonst begrenzt oft aus dem Netz. Beide Wege nehmen nur den
 * festgeschriebenen Inhalt an.
 */
export async function loadVerifiedSchema(
  url: string,
  sha256: string,
  fetcher: SchemaFetch = fetch,
  pause: Warte = warten,
  ordner: string = ZWISCHENSPEICHER,
): Promise<string> {
  const datei = join(ordner, `${sha256}.xsd`);
  const vorhanden = await gespeichert(datei, sha256);
  if (vorhanden) return new TextDecoder().decode(vorhanden);

  const geladen = await ausDemNetz(url, sha256, fetcher, pause);
  await speichern(ordner, datei, geladen);
  return new TextDecoder().decode(geladen);
}

/**
 * Immer beide Schemas, auch für einen Test, der nur eines braucht: Die SEPA-Tests laufen in der CI oft in verschiedenen
 * Teilen, und einen gespeicherten Cache mit nur einer Datei ergänzt GitHub nicht mehr. In der CI müssen beide da sein.
 * Ohne CI ergibt jeder Fehler null, auch eine falsche Prüfsumme, und die Prüfung wird übersprungen: nach einer Änderung an
 * Adresse oder Prüfsumme .cache/dk-schemas löschen und die SEPA-Tests mit CI=1 laufen lassen.
 */
export async function loadDkSchemas(
  laden: (url: string, sha256: string) => Promise<string> = loadVerifiedSchema,
): Promise<{ ueberweisung: string; lastschrift: string } | null> {
  try {
    const [ueberweisung, lastschrift] = await Promise.all([laden(UEBERWEISUNG.url, UEBERWEISUNG.sha256), laden(LASTSCHRIFT.url, LASTSCHRIFT.sha256)]);
    return { ueberweisung, lastschrift };
  } catch (fehler) {
    if (process.env.CI) throw fehler;
    return null;
  }
}
