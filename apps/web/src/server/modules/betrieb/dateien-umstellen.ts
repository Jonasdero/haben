import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Key } from "@speicherstadt/secrets";
import { sql } from "drizzle-orm";
import { APP_RUNNING_LOCK } from "../../db/app-lock.ts";
import { db } from "../../db/index.ts";
import { secretsAusDateien } from "../../secret-dateien.ts";
import { currentStorage, type FileStorage, type Speichereintrag, storageWith } from "../../storage.ts";
import { belegVerschluesselung, speicherSchluessel } from "../../storage-verschluesselung.ts";
import { uploadWurzel } from "../../teil-upload-ablage.ts";

/*
 * haben dateien-umstellen (#3434): bringt die Belegdateien in das Schema, das STORAGE_ENCRYPTION_KEY vorgibt:
 * verschlüsseln, entschlüsseln oder den Schlüssel wechseln. Den bisherigen Schlüssel liest der Lauf aus
 * STORAGE_ENCRYPTION_KEY_OLD (auch als _FILE), nur für diesen Lauf. Nur bei angehaltener App: Sonst müsste Haben während
 * des Laufs beide Schemata lesen.
 *
 * Jede Datei liegt erst im neuen Schema und liest sich dort als „ok“, bevor die alte Fassung geht; so fehlt zu keinem
 * Zeitpunkt eine, und ein abgebrochener Lauf macht beim nächsten weiter. Eine Datei, die sich nicht öffnen lässt oder
 * nicht zu ihrem Namen passt, bleibt, wie sie ist; dann endet der Lauf mit 1, und die Prüfung beim Start nennt sie weiter.
 */

const ALT = "STORAGE_ENCRYPTION_KEY_OLD";

/** Der bisherige Schlüssel, `undefined` ohne Angabe; ein ungültiger wirft */
function bisherigerSchluessel(): Key | undefined {
  secretsAusDateien({ namen: [ALT] });
  const wert = process.env[ALT];
  if (!wert) return undefined;
  const schluessel = speicherSchluessel(wert);
  if (!schluessel) throw new Error(`${ALT} muss 32 Byte (base64) sein. Nichts umgestellt.`);
  return schluessel;
}

/** Woher die Dateien kommen: unverschlüsselt und unter dem bisherigen Schlüssel, soweit sie nicht schon im Ziel liegen */
async function quellen(ziel: FileStorage, alt: Key | undefined): Promise<FileStorage[]> {
  const bestand = await ziel.speicher.inhalt();
  const zielId = ziel.verschluesselung?.id;
  const fremd = bestand.verschluesselt.filter((id) => id !== zielId && id !== alt?.id);
  if (fremd.length > 0)
    throw new Error(`Dateien liegen unter dem Schlüssel ${fremd.join(", ")}. Den bisherigen Schlüssel als ${ALT} eintragen. Nichts umgestellt.`);
  const altBelege = alt && alt.id !== zielId && bestand.verschluesselt.includes(alt.id) ? [{ verschluesselung: belegVerschluesselung(alt) }] : [];
  const klarBelege = zielId !== undefined && bestand.unverschluesselt ? [{ verschluesselung: undefined }] : [];
  return [...klarBelege, ...altBelege].map(({ verschluesselung }) => ({ speicher: storageWith(verschluesselung), verschluesselung }));
}

/** Der Klartext einer Datei der Quelle, `undefined`, wenn sie sich nicht öffnen lässt oder nicht zu ihrem Namen passt */
async function klartext(quelle: FileStorage, eintrag: Speichereintrag & { art: "datei" | "verschluesselt" }): Promise<Uint8Array | undefined> {
  try {
    if (eintrag.art === "datei") return await quelle.speicher.laden(eintrag.sha256);
    return quelle.verschluesselung?.entschluesseln(await quelle.speicher.rohLaden(eintrag.name), eintrag.name);
  } catch (error) {
    // Fehler des Dateisystems (nicht lesbar, voll) tragen einen code und brechen den Lauf ab; eine beschädigte Datei nicht
    if ((error as NodeJS.ErrnoException).code) throw error;
    return undefined;
  }
}

type Umzug = { art: "umgestellt"; bytes: number } | { art: "Rest" } | { art: "Befund"; text: string };

async function umziehen(quelle: FileStorage, eintrag: Speichereintrag, ziel: FileStorage): Promise<Umzug> {
  if (eintrag.art === "rest") {
    await quelle.speicher.restEntfernen(eintrag.name);
    return { art: "Rest" };
  }
  const name = eintrag.art === "datei" ? eintrag.sha256 : eintrag.name;
  const bytes = await klartext(quelle, eintrag);
  if (!bytes) return { art: "Befund", text: `Beschädigt, nicht umgestellt: ${name}` };
  const sha256 = await ziel.speicher.speichern(bytes);
  if ((await ziel.speicher.pruefen(sha256)) !== "ok") return { art: "Befund", text: `Im neuen Schema nicht lesbar, alte Fassung behalten: ${name}` };
  await (eintrag.art === "datei" ? quelle.speicher.entfernen(sha256) : quelle.speicher.dateiEntfernen(eintrag.name));
  return { art: "umgestellt", bytes: bytes.byteLength };
}

/**
 * Unfertige Uploads können im alten Schema liegen; sie fallen alle weg, der Upload beginnt neu. Gibt ihre Zahl zurück.
 * Fehlt der Ordner, gibt es keine; jeder andere Fehler bricht ab, statt Teile still liegen zu lassen.
 */
async function uploadsVerwerfen(): Promise<number> {
  const uploads = await readdir(uploadWurzel()).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  await Promise.all(uploads.map((name) => rm(join(uploadWurzel(), name), { recursive: true, force: true })));
  return uploads.length;
}

async function umstellen(alle: FileStorage[], ziel: FileStorage): Promise<0 | 1> {
  // let: nur Summen im Speicher halten und jeden Befund sofort ausgeben, auch bei späterem Abbruch
  let anzahl = 0,
    bytes = 0,
    befunde = 0;
  for (const quelle of alle) {
    for await (const eintrag of quelle.speicher.auflisten()) {
      const umzug = await umziehen(quelle, eintrag, ziel);
      if (umzug.art === "Befund") console.log(umzug.text);
      befunde += umzug.art === "Befund" ? 1 : 0;
      anzahl += umzug.art === "umgestellt" ? 1 : 0;
      bytes += umzug.art === "umgestellt" ? umzug.bytes : 0;
    }
  }
  console.log(`Umgestellt: ${anzahl} ${anzahl === 1 ? "Datei" : "Dateien"}, ${bytes} Byte`);
  if (befunde > 0)
    console.log(`Nicht umgestellt: ${befunde}. Diese Dateien aus dem Backup ersetzen und den Befehl noch einmal aufrufen; vorher startet Haben nicht.`);
  console.log(
    "Alte Fassungen bleiben in den Backups, bis deren Aufbewahrung endet; einen bisherigen Schlüssel so lange aufbewahren (Doku: Belegdateien verschlüsseln).",
  );
  return befunde > 0 ? 1 : 0;
}

export async function dateienUmstellen(): Promise<0 | 1> {
  const ziel = currentStorage();
  // async, damit auch ein ungültiger bisheriger Schlüssel als Meldung endet
  const alle = await (async () => quellen(ziel, bisherigerSchluessel()))().catch((error: Error) => error);
  if (alle instanceof Error) {
    console.error(alle.message);
    return 1;
  }
  return db.transaction(async (tx) => {
    const [sperre] = await tx.execute<{ frei: boolean }>(sql`select pg_try_advisory_xact_lock(${APP_RUNNING_LOCK}) as frei`);
    if (!sperre?.frei) {
      console.error("Haben läuft noch. Bitte die Anwendung zuerst stoppen. Nichts umgestellt.");
      return 1;
    }
    // Zuerst, damit kein Teil im alten Schema liegen bleibt, auch nach einem Abbruch hinter der letzten Belegdatei
    console.log(`Unfertige Uploads verworfen: ${await uploadsVerwerfen()}`);
    if (alle.length === 0) {
      console.log("Nichts umzustellen: Die Belegdateien passen schon zu STORAGE_ENCRYPTION_KEY.");
      return 0;
    }
    return umstellen(alle, ziel);
  });
}
