import { sql } from "drizzle-orm";
import { MIGRATION_LOCK } from "../../db/app-lock.ts";
import { fileInUse, fileReferencesMatchSchema, lockFileCleanup, lockFileRemoval, referencedHashes } from "../../db/file-in-use.ts";
import { db } from "../../db/index.ts";
import { entryHash, orphanFiles, removeOrphan, type Speichereintrag } from "../../storage.ts";

type Ergebnis = "gelöscht" | "behalten" | "beschädigt" | "Schema geändert";

/**
 * Das Auflisten ist nur eine Momentaufnahme. Die Sperre gilt vom erneuten Nachsehen bis nach dem Löschen. Eine
 * verschlüsselte Datei nennt ihren Hash erst nach dem Öffnen; eine, die sich nicht öffnen lässt, bleibt liegen.
 */
export async function loescheVerwaiste(eintrag: Speichereintrag): Promise<Ergebnis> {
  const hash = await entryHash(eintrag).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (hash === null) return "behalten";
  if (hash === undefined && eintrag.art === "verschluesselt") return "beschädigt";
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${MIGRATION_LOCK})`);
      // Ein verschlüsselter Rest nennt keinen Hash; die Sperre gegen jedes Ablegen genügt
      await (hash ? lockFileRemoval(tx, hash) : lockFileCleanup(tx, "cleanup"));
      if (!(await fileReferencesMatchSchema(tx))) return "Schema geändert";
      if (eintrag.art !== "rest" && hash && (await fileInUse(tx, hash))) return "behalten";
      return (await removeOrphan(eintrag)) ? "gelöscht" : "behalten";
    },
    // Nach dem Warten muss die Abfrage auch die inzwischen gespeicherten Verweise sehen.
    { isolationLevel: "read committed" },
  );
}

/** Betriebsprotokoll des Befehls, ohne Dateinamen von Belegen oder Angaben aus der Datenbank. */
export async function dateienAufraeumen(loeschen: boolean): Promise<0 | 1> {
  if (!(await fileReferencesMatchSchema(db))) {
    console.error("Die SHA-256-Spalten der Datenbank passen nicht zu den bekannten Dateiverweisen. Nichts gelöscht.");
    return 1;
  }
  const verweise = await referencedHashes(db);
  // let: nur Summen im Speicher halten und jede Löschung sofort ausgeben, auch bei späterem Abbruch
  let anzahl = 0,
    bytes = 0;
  for await (const eintrag of orphanFiles(verweise, new Date())) {
    const name = eintrag.art === "datei" ? eintrag.sha256 : eintrag.name;
    if (loeschen) {
      const ergebnis = await loescheVerwaiste(eintrag);
      if (ergebnis === "Schema geändert") {
        console.error("Die SHA-256-Spalten der Datenbank haben sich geändert. Aufräumen abgebrochen.");
        return 1;
      }
      if (ergebnis === "behalten") continue;
      if (ergebnis === "beschädigt") {
        console.log(`Beschädigt, nicht gelöscht: ${name}`);
        continue;
      }
    }
    console.log(`${loeschen ? "Gelöscht" : "Verwaist"}: ${name} (${eintrag.groesse} Byte)`);
    anzahl++;
    bytes += eintrag.groesse;
  }
  console.log(`${loeschen ? "Gelöscht" : "Vorschau"}: ${anzahl} ${anzahl === 1 ? "Datei" : "Dateien"}, ${bytes} Byte`);
  if (!loeschen && anzahl > 0) console.log("Zum Löschen haben dateien-aufraeumen --loeschen aufrufen.");
  return 0;
}
