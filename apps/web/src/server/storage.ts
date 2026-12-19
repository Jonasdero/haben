import { type AuflistbarerDateispeicher, dateispeicher, type Speichereintrag, sha256Of, type Verschluesselung } from "@speicherstadt/gobd-kern/dateispeicher";
import { lockFileCleanup } from "./db/file-in-use.ts";
import type { Tx } from "./db/index.ts";
import { env } from "./env.ts";
import type { Key } from "@speicherstadt/secrets";
import { belegVerschluesselung, speicherSchluessel } from "./storage-verschluesselung.ts";

export { sha256Of, type Speichereintrag } from "@speicherstadt/gobd-kern/dateispeicher";
export { type DocumentKind, sniff } from "@speicherstadt/gobd-kern/dateityp";

/** Der Speicher und, mit STORAGE_ENCRYPTION_KEY, seine Verschlüsselung */
export type FileStorage = { speicher: AuflistbarerDateispeicher; verschluesselung?: Verschluesselung };

// let: einmal gebaut, beim ersten Zugriff wie env(); beim Import steht die Umgebung noch nicht fest
let built: FileStorage | undefined;

/**
 * Belegdateien liegen unveränderlich unter ihrem SHA-256: <DOCUMENTS_DIR>/ab/abcdef…; mit STORAGE_ENCRYPTION_KEY
 * verschlüsselt unter <DOCUMENTS_DIR>/enc/<Schlüssel-ID>/ab/<Name aus dem Hash> (#3434).
 */
function storage(): FileStorage {
  built ??= buildStorage();
  return built;
}

/** Der Schlüssel aus STORAGE_ENCRYPTION_KEY, ohne ihn `undefined`; einen ungültigen lehnt schon `env()` ab */
export function storageKey(): Key | undefined {
  const value = env().STORAGE_ENCRYPTION_KEY;
  return value === undefined ? undefined : speicherSchluessel(value);
}

function buildStorage(): FileStorage {
  const key = storageKey();
  const verschluesselung = key && belegVerschluesselung(key);
  return { speicher: storageWith(verschluesselung), verschluesselung };
}

/** Ein Speicher über demselben Verzeichnis mit einer anderen Verschlüsselung, für haben dateien-umstellen */
export function storageWith(verschluesselung: Verschluesselung | undefined): AuflistbarerDateispeicher {
  return dateispeicher({ verzeichnis: () => env().DOCUMENTS_DIR, bezeichnung: "Belegdatei", verschluesselung });
}

/** Der Speicher der App und seine Verschlüsselung aus STORAGE_ENCRYPTION_KEY */
export const currentStorage = (): FileStorage => storage();

/** Wenn die aufrufende Transaktion nicht bereits den Hash sperrt, hält sie die geteilte Sperre gegen das Aufräumen. */
export async function storeFile(bytes: Uint8Array, tx?: Tx): Promise<string> {
  if (tx) await lockFileCleanup(tx, "store");
  return storage().speicher.speichern(bytes);
}

export const loadFile = (sha256: string) => storage().speicher.laden(sha256);
export const removeFile = (sha256: string) => storage().speicher.entfernen(sha256);
export const checkFiles = (...args: Parameters<AuflistbarerDateispeicher["pruefenAlle"]>) => storage().speicher.pruefenAlle(...args);
/** Was im Verzeichnis liegt, für die Prüfung beim Start: unverschlüsselt und unter welchen Schlüsseln */
export const storageContents = () => storage().speicher.inhalt();
/** Kennung des Schlüssels aus STORAGE_ENCRYPTION_KEY, ohne ihn `undefined` */
export const storageKeyId = () => storage().verschluesselung?.id;

/** Beim Hochladen vergeht zwischen Speichern und Verknüpfen Zeit. Frühestens nach 24 Stunden gilt eine Datei als verwaist. */
const GRACE_PERIOD = 24 * 60 * 60 * 1000;

/** Die Hashes, auf die ein Datensatz verweist, als Set oder als Map mit dem Hash als Schlüssel */
type UsedHashes = { has(sha256: string): boolean; keys(): Iterable<string> };

/**
 * Auf temporäre Dateien verweist nie ein Datensatz, auch wenn der Hash im Namen zu einem Beleg gehört. Verschlüsselt
 * steht der Hash nicht im Namen: Dann zählen die Namen der verwendeten Hashes.
 */
export async function* orphanFiles(used: UsedHashes, now: Date) {
  const { speicher, verschluesselung } = storage();
  const before = now.getTime() - GRACE_PERIOD;
  const usedNames = new Set(verschluesselung ? Array.from(used.keys(), (sha256) => speicher.name(sha256)) : []);
  for await (const entry of speicher.auflisten()) {
    if (entry.geaendert.getTime() >= before) continue;
    if (entry.art === "rest" || (entry.art === "datei" ? !used.has(entry.sha256) : !usedNames.has(entry.name))) yield entry;
  }
}

/**
 * Der SHA-256 des Eintrags, unter dem das Aufräumen ihn sperrt. Verschlüsselt erst nach dem Öffnen: `undefined`, wenn
 * sich die Datei nicht öffnen lässt oder nicht zu ihrem Namen passt. Ein verschlüsselter Rest nennt keinen; er gehört nach
 * der Schonfrist zu keinem laufenden Speichern mehr. Verschwindet die Datei, wirft es mit `code` „ENOENT“.
 */
export async function entryHash(entry: Speichereintrag): Promise<string | undefined> {
  if (entry.art === "datei") return entry.sha256;
  if (entry.art === "rest") return /^([0-9a-f]{64})\./.exec(entry.name)?.[1];
  const { speicher, verschluesselung } = storage();
  try {
    // rohLaden prüft die Datei schon; hier nur noch der Klartext zum Hash
    const klartext = verschluesselung?.entschluesseln(await speicher.rohLaden(entry.name), entry.name);
    return klartext && sha256Of(klartext);
  } catch (error) {
    // Fehler des Dateisystems (fehlt, nicht lesbar) tragen einen code; eine beschädigte Datei nicht
    if ((error as NodeJS.ErrnoException).code) throw error;
    return undefined;
  }
}

/** Unter der Sperre nochmals nachsehen: Seit dem Auflisten kann der Eintrag verschwunden oder neu geschrieben worden sein. */
export async function removeOrphan(entry: Speichereintrag): Promise<boolean> {
  const { speicher } = storage();
  const name = entry.art === "datei" ? speicher.name(entry.sha256) : entry.name;
  const current = await speicher.nachsehen(name);
  if (current?.art !== entry.art || current.geaendert.getTime() !== entry.geaendert.getTime() || current.groesse !== entry.groesse) return false;
  if (entry.art === "rest") await speicher.restEntfernen(entry.name);
  else await speicher.dateiEntfernen(name);
  return true;
}
